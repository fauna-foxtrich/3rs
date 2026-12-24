// Organ `data` under the gate: every loop it takes over, on seeded inputs of every typed-array kind, normalized or not,
// half float, plain and interleaved, with NaN, infinities, signed zeros and out-of-range values; then the inputs that must
// stay with three's own JS (overridden accessors, patched prototypes, shared arrays, reads past the end), and the order in
// which user code sees things happen. Side A is stock, side B the kernel; ../lib.js compares every record bit for bit.
// On side B each case also states whether the kernel must have taken it ('wasm') or must not have ('stock').
export const name = 'data-ops';

const root = new URL( '../../../', import.meta.url ).href;
const addons = {};

// examples/jsm imports the bare specifier 'three'. In a page it is rewritten to this tree; Node needs a resolver (3rs/diff/data-node.mjs).
async function addon( path ) {

	const url = root + 'examples/jsm/' + path;
	if ( typeof window === 'undefined' ) return import( url );
	if ( addons[ path ] === undefined ) {

		const src = ( await ( await fetch( url ) ).text() ).replace( /from 'three';/, `from '${root}src/Three.js';` ).replace( /from '(\.[^']*)';/g, ( _, rel ) => `from '${new URL( rel, url ).href}';` );
		const blob = URL.createObjectURL( new Blob( [ src ], { type: 'text/javascript' } ) );
		addons[ path ] = await import( blob );
		URL.revokeObjectURL( blob );

	}

	return addons[ path ];

}

const TYPES = [ Float32Array, Float64Array, Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array ];
const SPECIAL = [ 0, - 0, NaN, Infinity, - Infinity, 1e-45, 3.4e38, 1, - 1, 0.5, 5e9, - 5e9, 1e25, 70000, - 70000 ];

export async function run( { THREE, rng, record, int, pick, side } ) {

	const data = await import( root + 'src/wasm/data.js' ), image = await import( root + 'examples/jsm/wasm/image.js' );
	const total = () => ( { handled: data.coverage.handled + image.coverage.handled, declined: data.coverage.declined + image.coverage.declined } );
	const DU = THREE.DataUtils, V3 = THREE.Vector3;
	const seen = new Map();

	// runs `fn`, and on side B checks who did the work
	function on( who, label, fn ) {

		const { handled: h, declined: d } = total();
		let result;
		try { result = fn(); } catch ( e ) { record( label + ' threw', e.constructor.name ); return; }
		const c = total();
		if ( side === 'B' && who !== 'any' ) {

			const did = c.handled > h && c.declined === d ? 'wasm' : ( c.handled === h ? 'stock' : 'mixed' );
			if ( did !== who ) throw new Error( `data-ops: ${label}: expected ${who}, was ${did}` );

		}

		const op = label.split( ' ' )[ 0 ];
		if ( side === 'B' && c.handled > h ) seen.set( op, ( seen.get( op ) || 0 ) + 1 );
		return result;

	}

	const messages = [];
	const warn = console.warn, error = console.error, log = console.log;
	console.warn = ( ...a ) => { messages.push( 'warn ' + a.filter( x => typeof x === 'string' ).join( ' ' ) ); };
	console.error = ( ...a ) => { messages.push( 'error ' + a.filter( x => typeof x === 'string' ).join( ' ' ) ); };
	console.log = ( ...a ) => { messages.push( 'log ' + a.filter( x => typeof x === 'string' ).join( ' ' ) ); };

	// ---- input makers ----

	function fill( T, n, special, range = 3 ) {

		const a = new T( n );
		for ( let i = 0; i < n; i ++ ) {

			if ( T === Float32Array || T === Float64Array ) a[ i ] = ( rng() * 2 - 1 ) * range;
			else a[ i ] = Math.floor( rng() * ( T === Uint8ClampedArray ? 256 : 4294967296 ) ); // a clamped array would hold nothing but 255
			if ( special && rng() < 0.02 ) a[ i ] = pick( SPECIAL );

		}

		return a;

	}

	// layout: 'plain', 'inter' (stride + 1 .. 3 wider, offset), 'half', 'halfinter' does not exist in three
	function attribute( T, layout, normalized, itemSize, count, special = false, range = 3 ) {

		if ( layout === 'half' ) {

			const a = new THREE.Float16BufferAttribute( new Uint16Array( count * itemSize ), itemSize, normalized );
			for ( let i = 0; i < a.array.length; i ++ ) a.array[ i ] = special ? int( 65536 ) : DU.toHalfFloat( ( rng() * 2 - 1 ) * range );
			return a;

		}

		if ( layout === 'plain' ) return new THREE.BufferAttribute( fill( T, count * itemSize, special, range ), itemSize, normalized );
		const offset = int( 3 ), stride = itemSize + offset + int( 3 );
		return new THREE.InterleavedBufferAttribute( new THREE.InterleavedBuffer( fill( T, count * stride, special, range ), stride ), itemSize, offset, normalized );

	}

	function put( label, a ) {

		if ( a === undefined || a === null ) { record( label, String( a ) ); return; }
		record( label, `${a.constructor.name} ${a.array.constructor.name} ${a.itemSize} ${a.count} ${a.normalized} v${a.version ?? a.data?.version} ${a.array.buffer.byteLength}` );
		// which NaN three stores in a half float (sign, payload) depends on the host's compiler tier: any NaN is one NaN here
		record( label, a.isFloat16BufferAttribute === true ? nans( a.array ) : a.array );

	}

	function nans( halves ) { return Uint16Array.from( halves, h => ( h & 0x7fff ) > 0x7c00 ? 0x7e00 : h ); }

	const variants = [];
	for ( const T of TYPES ) for ( const layout of [ 'plain', 'inter' ] ) for ( const normalized of [ false, true ] ) if ( ! ( T === Float64Array && normalized ) ) variants.push( [ T, layout, normalized ] );
	variants.push( [ Uint16Array, 'half', false ] );
	const tag = ( [ T, layout, n ] ) => `${T.name} ${layout}${n ? ' norm' : ''}`;

	const m4 = new THREE.Matrix4().compose( new V3( 1.5, - 2, 0.25 ), new THREE.Quaternion( rng(), rng(), rng(), rng() ).normalize(), new V3( 1.1, 0.7, - 2 ) );
	const persp = new THREE.Matrix4().makePerspective( - 1, 1, 1, - 1, 0.5, 20 );
	const full = new THREE.Matrix4().set( 1.1, 0.2, - 0.3, 0.4, 0.5, 0.9, 0.7, - 0.8, 0.15, - 0.25, 1.2, 0.35, 0.11, 0.23, - 0.17, 3 );
	const m3 = new THREE.Matrix3().getNormalMatrix( m4 );

	try {

		// ---- applyMatrix*, over a count that crosses the kernel's chunks ----
		for ( const v of variants ) for ( const special of [ false, true ] ) for ( const n of [ 1, 255, 700 ] ) {

			const [ T, layout, norm ] = v, small = layout === 'half' || norm ? 0.4 : 3;
			const who = layout === 'half' && special ? 'any' : 'wasm';
			const make = ( k = 3 ) => attribute( T, layout, norm, k, n, special, small );
			const geomTakes = T === Float32Array && layout === 'plain' && norm === false;
			for ( const [ op, m ] of [ [ 'applyMatrix4', m4 ], [ 'applyMatrix4', persp ], [ 'applyMatrix4', full ], [ 'applyNormalMatrix', m3 ], [ 'transformDirection', m4 ], [ 'applyMatrix3', m3 ] ] ) {

				const a = make();
				if ( a[ op ] === undefined ) continue;
				const r = on( geomTakes ? 'any' : ( m === persp && layout === 'half' ? 'any' : who ), `${op} ${tag( v )} ${special} ${n}`, () => a[ op ]( m ) );
				record( 'returns itself', r === a );
				put( op, a );

			}

			if ( layout !== 'inter' ) {

				const a = make( 2 );
				on( geomTakes ? 'any' : 'stock', `applyMatrix3-2 ${tag( v )} ${special} ${n}`, () => a.applyMatrix3( m3 ) );
				put( 'applyMatrix3 of two', a );

			}

			// ---- bounds, normals, tangents, lines, skin weights ----
			const g = new THREE.BufferGeometry();
			g.setAttribute( 'position', make() );
			on( geomTakes ? 'any' : 'wasm', `computeBoundingBox ${tag( v )} ${special} ${n}`, () => g.computeBoundingBox() );
			record( 'box', [ g.boundingBox.min, g.boundingBox.max ] );
			on( geomTakes ? 'any' : 'wasm', `computeBoundingSphere ${tag( v )} ${special} ${n}`, () => g.computeBoundingSphere() );
			record( 'sphere', [ g.boundingSphere.center, g.boundingSphere.radius ] );

			for ( const relative of [ false, true ] ) {

				g.morphTargetsRelative = relative;
				g.morphAttributes.position = [ make(), attribute( ...pick( variants.slice( 0, 8 ) ), 3, n, special ) ];
				on( geomTakes ? 'any' : 'wasm', `morphs ${tag( v )} ${special} ${n}`, () => { g.computeBoundingBox(); g.computeBoundingSphere(); } );
				record( 'morph bounds', [ g.boundingBox.min, g.boundingBox.max, g.boundingSphere.center, g.boundingSphere.radius ] );

			}

			g.morphAttributes = {};

			const w = make( 4 );
			g.setAttribute( 'skinWeight', w );
			if ( rng() < 0.5 && layout !== 'half' ) for ( let c = 0; c < 4; c ++ ) w.setComponent( 0, c, 0 );
			const mesh = new THREE.SkinnedMesh( g );
			on( v[ 0 ] === Float32Array || v[ 0 ] === Float64Array ? 'stock' : who, `normalizeSkinWeights ${tag( v )} ${special} ${n}`, () => mesh.normalizeSkinWeights() );
			put( 'skinWeight', w );

			const nl = n + n % 2;
			for ( const C of [ THREE.Line, THREE.LineSegments ] ) {

				const lg = new THREE.BufferGeometry();
				lg.setAttribute( 'position', attribute( T, layout, norm, 3, nl, special, small ) );
				const line = new C( lg );
				const r = on( 'wasm', `computeLineDistances ${tag( v )} ${special} ${n}`, () => line.computeLineDistances() );
				record( 'returns itself', r === line );
				put( 'lineDistance', lg.attributes.lineDistance );

			}

		}

		// longer than one scratch chunk, with a tail
		for ( const v of variants ) {

			const a = attribute( ...v, 3, 40001, false, 0.4 );
			on( 'any', `applyMatrix4-long ${tag( v )}`, () => a.applyMatrix4( m4 ) );
			put( 'long', a );
			if ( v[ 1 ] === 'half' ) { a.array[ 3 * 40000 ] = 0x7bff; on( 'stock', 'applyMatrix4-refused', () => a.applyMatrix4( new THREE.Matrix4().makeScale( 2, 2, 2 ) ) ); put( 'refused at the end', a ); }

		}

		// a lane that begins beyond the first stride
		{ const a = new THREE.InterleavedBufferAttribute( new THREE.InterleavedBuffer( fill( Int16Array, 60 * 5, false ), 5 ), 3, 7, true ); a.data.count = 58; on( 'wasm', 'applyMatrix4 far offset', () => a.applyMatrix4( m4 ) ); put( 'far offset', a ); }

		// normals and tangents: the position in any kind, the normal new, or present in any kind
		for ( const v of variants ) for ( const special of [ false, true ] ) for ( const indexType of [ null, Uint8Array, Uint16Array, Uint32Array ] ) {

			const n = 240, [ T, layout, norm ] = v;
			const g = new THREE.BufferGeometry();
			g.setAttribute( 'position', attribute( T, layout, norm, 3, n, special, 0.5 ) );
			if ( indexType !== null ) {

				const index = new indexType( 900 );
				for ( let i = 0; i < 900; i ++ ) index[ i ] = i % 3 > 0 && rng() < 0.2 ? index[ i - 1 ] : int( n );
				g.setIndex( new THREE.BufferAttribute( index, 1 ) );

			}

			const label = `${tag( v )} ${special} ${indexType && indexType.name}`;
			on( special || layout === 'half' || indexType === Uint8Array || ( T === Float32Array && layout === 'plain' ) ? 'any' : 'wasm', 'computeVertexNormals ' + label, () => g.computeVertexNormals() );
			put( 'normal', g.attributes.normal );

			const v2 = pick( variants );
			g.setAttribute( 'normal', attribute( v2[ 0 ], v2[ 1 ], v2[ 2 ], 3, n, special, 0.5 ) );
			on( 'any', `computeVertexNormals-reuse ${label} into ${tag( v2 )}`, () => g.computeVertexNormals() );
			put( 'normal again ' + tag( v2 ), g.attributes.normal );
			on( 'any', `normalizeNormals ${label} ${tag( v2 )}`, () => g.normalizeNormals() );
			put( 'normalized', g.attributes.normal );

			if ( indexType !== null ) {

				const v3 = pick( variants ), v4 = pick( variants );
				g.setAttribute( 'uv', attribute( v3[ 0 ], v3[ 1 ], v3[ 2 ], 2, n, special, 1 ) );
				if ( rng() < 0.5 ) g.setAttribute( 'tangent', attribute( v4[ 0 ], v4[ 1 ], v4[ 2 ], 4, n, special, 1 ) );
				if ( rng() < 0.5 ) { g.addGroup( 0, 300, 0 ); g.addGroup( 303, 301, 1 ); }
				on( 'any', `computeTangents ${label}`, () => g.computeTangents() );
				put( `tangent ${tag( v3 )} ${tag( v4 )}`, g.attributes.tangent );

			}

		}

		// position, normal, uv and tangent as lanes of one interleaved buffer
		for ( const T of TYPES ) {

			const ib = new THREE.InterleavedBuffer( fill( T, 120 * 13, false ), 13 ), g = new THREE.BufferGeometry(), norm = T !== Float64Array && rng() < 0.5;
			const at = ( k, o ) => new THREE.InterleavedBufferAttribute( ib, k, o, norm );
			g.setAttribute( 'position', at( 3, 0 ) ); g.setAttribute( 'normal', at( 3, 3 ) ); g.setAttribute( 'uv', at( 2, 6 ) ); g.setAttribute( 'tangent', at( 4, 9 ) );
			g.setIndex( Array.from( { length: 600 }, () => int( 120 ) ) );
			on( 'wasm', `computeVertexNormals-lanes ${T.name}`, () => g.computeVertexNormals() );
			record( 'lanes', ib.array );
			on( 'wasm', `computeTangents-lanes ${T.name}`, () => g.computeTangents() );
			record( 'lanes', ib.array );
			const flat = on( 'any', `toNonIndexed-lanes ${T.name}`, () => g.toNonIndexed() );
			for ( const k in flat.attributes ) put( 'flat ' + k, flat.attributes[ k ] );
			g.setAttribute( 'normal', at( 3, 2 ) ); // overlaps the position: three reads what it has written
			on( 'any', `computeVertexNormals-overlap ${T.name}`, () => g.computeVertexNormals() );
			record( 'overlap', ib.array );

		}

		// ---- Box3.setFromArray ----
		for ( const T of [ ...TYPES, Array ] ) for ( const special of [ false, true ] ) for ( const n of [ 0, 3, 900, 901 ] ) {

			const a = T === Array ? Array.from( fill( Float64Array, n, special ) ) : fill( T, n, special );
			const box = on( T === Array || n % 3 ? 'stock' : 'wasm', `setFromArray ${T.name} ${n}`, () => new THREE.Box3( new V3(), new V3() ).setFromArray( a ) );
			record( 'box', [ box.min, box.max ] );

		}

		// ---- interleaved clone ----
		for ( const T of TYPES ) for ( const k of [ 1, 2, 3, 4, 5 ] ) {

			const a = attribute( T, 'inter', T !== Float64Array, k, 300, true );
			const c = on( 'wasm', `clone ${T.name}`, () => a.clone() );
			put( 'clone', c );
			record( 'its own buffer', c.array.buffer !== a.array.buffer && c.array.byteLength === c.array.buffer.byteLength );

		}

		// ---- WebGLGeometries ----
		const { WebGLGeometries } = await import( root + 'src/renderers/webgl/WebGLGeometries.js' );
		const geometries = new WebGLGeometries( {}, { remove: () => {} }, { memory: { geometries: 0 } }, {} );

		for ( const T of [ null, Uint8Array, Uint16Array, Uint32Array, Int32Array ] ) for ( const n of [ 0, 3, 601, 30000, 65536, 70001 ] ) {

			const g = new THREE.BufferGeometry();
			g.setAttribute( 'position', new THREE.BufferAttribute( new Float32Array( n * 3 ), 3 ) );
			if ( T !== null ) { g.setIndex( new THREE.BufferAttribute( fill( T, n, false ), 1 ) ); g.index.version = 3; } else g.attributes.position.version = 5;
			const w = on( T === Int32Array || ( T !== null && n % 3 ) ? 'stock' : 'wasm', `wireframe ${T && T.name} ${n}`, () => geometries.getWireframeAttribute( g ) );
			put( 'wireframe', w );
			record( 'cached', geometries.getWireframeAttribute( g ) === w );

		}

		// ---- WebGLMorphtargets ----
		const { WebGLMorphtargets } = await import( root + 'src/renderers/webgl/WebGLMorphtargets.js' );

		for ( const v of variants ) for ( const kinds of [ 'p', 'pn', 'pc', 'pnc', 'n' ] ) for ( const special of [ false, true ] ) {

			const n = 300, targets = 1 + int( 4 ), g = new THREE.BufferGeometry();
			g.setAttribute( 'position', new THREE.BufferAttribute( new Float32Array( n * 3 ), 3 ) );
			const make = k => Array.from( { length: targets }, ( _, i ) => attribute( ...( i % 2 ? pick( variants ) : v ), k, n, special ) );
			if ( kinds.includes( 'p' ) ) g.morphAttributes.position = make( 3 );
			if ( kinds.includes( 'n' ) ) g.morphAttributes.normal = make( 3 );
			if ( kinds.includes( 'c' ) ) g.morphAttributes.color = make( 3 + int( 2 ) );
			const values = {};
			const program = { getUniforms: () => ( { setValue: ( gl, k, value ) => { values[ k ] = value; } } ) };
			const targetsOf = new WebGLMorphtargets( {}, { maxTextureSize: pick( [ 256, 16384 ] ) }, {} );
			on( kinds === 'n' ? 'stock' : 'wasm', `morphtargets ${tag( v )} ${kinds} ${special}`, () => targetsOf.update( { morphTargetInfluences: [ 0.5 ] }, g, program ) );
			const t = values.morphTargetsTexture;
			if ( t === undefined ) continue;
			record( 'size', [ t.image.width, t.image.height, t.image.depth, t.version ] );
			record( 'texture', t.image.data );
			record( 'its own buffer', t.image.data.byteLength === t.image.data.buffer.byteLength );

		}

		// ---- images ----
		for ( const T of [ ...TYPES, Array ] ) {

			let d = fill( T === Array ? Float32Array : T, T === Uint8Array ? 140000 : 5000, true, 1.2 ); // the bytes cross a chunk
			if ( T === Array ) d = Array.from( d );
			const image = { data: d, width: 50, height: d.length / 200 };
			const out = on( T === Uint8Array || T === Uint8ClampedArray ? 'wasm' : 'stock', `sRGBToLinear ${T.name}`, () => THREE.ImageUtils.sRGBToLinear( image ) );
			record( 'type', out.data.constructor.name + ' ' + out.width + ' ' + ( out.data !== d ) );
			record( 'data', out.data ); record( 'source', d );

		}

		// every byte value, on both 8-bit paths
		const every = new Uint8Array( 1024 ).map( ( _, i ) => i & 255 );
		record( 'every byte', on( 'wasm', 'sRGBToLinear every', () => THREE.ImageUtils.sRGBToLinear( { data: every, width: 16, height: 16 } ) ).data );

		// canvases: stand-ins, so that the pixels are ours and the scenario also runs where there is no DOM
		const had = { document: Object.getOwnPropertyDescriptor( globalThis, 'document' ), HTMLCanvasElement: globalThis.HTMLCanvasElement, createImageBitmap: globalThis.createImageBitmap };
		let nextPixels = [];
		class Canvas {

			getContext() {

				return { drawImage() {}, putImageData: d => { this.put = d.data; }, getImageData: ( x, y, w, h ) => ( { width: w, height: h, data: nextPixels.length > 0 ? nextPixels.shift() : fill( Uint8ClampedArray, w * h * 4, false ) } ) };

			}

		}

		const fake = { createElement: () => new Canvas(), createElementNS: () => new Canvas() };
		const own = typeof document !== 'undefined' ? { createElement: document.createElement, createElementNS: document.createElementNS } : null;
		if ( own !== null ) Object.assign( document, fake ); else globalThis.document = fake;
		globalThis.HTMLCanvasElement = Canvas;

		try {

			const source = new Canvas(); source.width = source.height = 16;
			nextPixels = [ new Uint8ClampedArray( every ) ];
			record( 'canvas', on( 'wasm', 'sRGBToLinear canvas', () => THREE.ImageUtils.sRGBToLinear( source ) ).put );

			// ---- LightProbeGenerator ----
			const { LightProbeGenerator } = await addon( 'lights/LightProbeGenerator.js' );

			for ( const colorSpace of [ THREE.SRGBColorSpace, THREE.LinearSRGBColorSpace, THREE.NoColorSpace, 'display-p3' ] ) {

				const cube = { colorSpace, image: Array.from( { length: 6 }, () => ( { width: 23, height: 23 } ) ) };
				nextPixels = [];
				const probe = on( colorSpace === 'display-p3' ? 'any' : 'wasm', `fromCubeTexture ${colorSpace}`, () => LightProbeGenerator.fromCubeTexture( cube ) );
				record( 'probe', probe.sh.coefficients );

				for ( const type of [ THREE.UnsignedByteType, THREE.HalfFloatType, THREE.FloatType ] ) for ( const coordinateSystem of [ THREE.WebGLCoordinateSystem, THREE.WebGPUCoordinateSystem ] ) for ( const special of [ false, true ] ) {

					const size = pick( [ 8, 95 ] ), before = total().handled;
					const renderer = { isWebGLRenderer: true, coordinateSystem, readRenderTargetPixelsAsync: async ( t, x, y, w, h, out ) => { out.set( fill( out.constructor, out.length, special, 1.5 ) ); if ( type === THREE.HalfFloatType && ! special ) for ( let i = 0; i < out.length; i ++ ) out[ i ] = DU.toHalfFloat( rng() * 2 ); } };
					const p = await LightProbeGenerator.fromCubeRenderTarget( renderer, { width: size, texture: { type, colorSpace } } );
					record( `probe ${type} ${coordinateSystem} ${special}`, p.sh.coefficients );
					const ours = colorSpace !== 'display-p3' && ( colorSpace !== THREE.SRGBColorSpace || type === THREE.UnsignedByteType );
					if ( side === 'B' && total().handled !== before + ( ours ? 6 : 0 ) ) throw new Error( 'data-ops: fromCubeRenderTarget: wrong side did the work' );

				}

			}

			// ---- UltraHDRLoader ----
			const { UltraHDRLoader } = await addon( 'loaders/UltraHDRLoader.js' );

			for ( const type of [ THREE.HalfFloatType, THREE.FloatType ] ) for ( const gamma of [ 1, 1.6 ] ) for ( const odd of [ 0, 1, 2, 3 ] ) { // 1: extreme boosts, 2: a replaced method, 3: NaN from the second chunk's metadata on

				globalThis.createImageBitmap = async () => ( { width: 100, height: 97 } );
				nextPixels = [ fill( Uint8ClampedArray, 38800, false ), fill( Uint8ClampedArray, 38800, false ) ];
				const loader = new UltraHDRLoader();
				loader.type = type;
				if ( odd === 2 ) loader._srgbToLinear = v => v * 0.5; // replaced: three's loop must call it
				const meta = { gainMapMin: odd === 1 ? - 30 : 0, gainMapMax: odd === 1 ? 40 : 2.3, gamma, offsetSDR: odd === 3 ? NaN : 1 / 64, offsetHDR: 1 / 64, hdrCapacityMin: 0, hdrCapacityMax: 2.3 };
				const before = total().handled;
				const out = await new Promise( ( ok, bad ) => loader._applyGainmapToSDR( meta, null, null, ( b, w, h ) => ok( [ b, w, h ] ), bad ) );
				if ( side === 'B' && total().handled !== before + ( odd === 2 || ( odd === 3 && type === THREE.HalfFloatType ) ? 0 : 1 ) ) throw new Error( 'data-ops: UltraHDRLoader: wrong side did the work' );
				record( `ultrahdr ${type} ${gamma} ${odd} ${out[ 0 ].constructor.name}`, out[ 0 ].constructor === Uint16Array ? nans( out[ 0 ] ) : out[ 0 ] );

			}

		} finally {

			if ( own !== null ) { delete document.createElement; delete document.createElementNS; } else if ( had.document === undefined ) delete globalThis.document;
			if ( had.HTMLCanvasElement === undefined ) delete globalThis.HTMLCanvasElement; else globalThis.HTMLCanvasElement = had.HTMLCanvasElement;
			if ( had.createImageBitmap === undefined ) delete globalThis.createImageBitmap; else globalThis.createImageBitmap = had.createImageBitmap;

		}

		// ---- HDRLoader ----
		const { HDRLoader } = await addon( 'loaders/HDRLoader.js' );

		for ( const type of [ THREE.HalfFloatType, THREE.FloatType ] ) for ( const [ w, h ] of [ [ 4, 5 ], [ 100, 97 ] ] ) {

			// scanlines narrower than 8 are flat; wider ones here are literal runs, one per channel
			const head = new TextEncoder().encode( `#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${h} +X ${w}\n` ), bytes = [ ...head ];
			if ( w < 8 ) for ( let i = 0; i < w * h * 4; i ++ ) bytes.push( i < 2 ? 1 : int( 256 ) );
			else for ( let y = 0; y < h; y ++ ) { bytes.push( 2, 2, w >> 8, w & 255 ); for ( let c = 0; c < 4; c ++ ) { bytes.push( w ); for ( let x = 0; x < w; x ++ ) bytes.push( int( 256 ) ); } }
			const loader = new HDRLoader(); loader.type = type;
			const out = on( 'wasm', `HDRLoader ${type} ${w}`, () => loader.parse( new Uint8Array( bytes ).buffer ) );
			record( `hdr ${out.data.constructor.name} ${out.width} ${out.height}`, out.data );

		}

		const all = new THREE.Float16BufferAttribute( new Uint16Array( 65538 ).map( ( _, i ) => i ), 3 ); // every half float, read by the kernel through the morph target path
		{

			const g = new THREE.BufferGeometry(); g.setAttribute( 'position', all ); g.morphAttributes.position = [ all ];
			let texture;
			on( 'wasm', 'morphtargets every half', () => new WebGLMorphtargets( {}, { maxTextureSize: 65536 }, {} ).update( { morphTargetInfluences: [ 1 ] }, g, { getUniforms: () => ( { setValue: ( gl, k, value ) => { if ( k === 'morphTargetsTexture' ) texture = value; } } ) } ) );
			record( 'every half', texture.image.data );

		}

		// ---- BufferGeometryUtils ----
		const BGU = await addon( 'utils/BufferGeometryUtils.js' );

		for ( const T of TYPES ) for ( const norm of T === Float64Array ? [ false ] : [ false, true ] ) for ( const special of [ false, true ] ) {

			const label = `${T.name} ${norm} ${special}`;
			const parts = [ 3, 1, 2, 4 ].map( k => attribute( T, rng() < 0.4 ? 'inter' : 'plain', norm, k, 300, special ) );
			const res = on( parts.some( p => p.isInterleavedBufferAttribute ) ? 'any' : 'wasm', `interleaveAttributes ${label}`, () => BGU.interleaveAttributes( parts ) );
			if ( res ) record( 'interleaved', res[ 0 ].data.array );
			const one = attribute( T, 'inter', norm, 1 + int( 4 ), 300, special );
			put( 'deinterleaved', on( 'wasm', `deinterleaveAttribute ${label}`, () => BGU.deinterleaveAttribute( one ) ) );
			const k = pick( [ 1, 2, 3, 4, 16 ] );
			const mix = [ attribute( T, 'inter', norm, k, 300, special ), attribute( T, 'inter', norm, k, 7, special ), attribute( T, 'inter', norm, k, 280, special ) ];
			put( 'merged', on( 'wasm', `mergeAttributes ${label}`, () => BGU.mergeAttributes( mix ) ) );

		}

		{

			const h = attribute( null, 'half', false, 3, 300 ), h2 = attribute( null, 'half', false, 1, 300 );
			const res = on( 'wasm', 'interleaveAttributes half', () => BGU.interleaveAttributes( [ h, h2 ] ) ); // reads half floats, stores numbers into Uint16Array
			record( 'half interleaved', res[ 0 ].data.array );

		}

		// ---- what must stay with three ----
		const Q = ( n = 90 ) => attribute( Int16Array, 'plain', true, 3, n );
		const IB = ( n = 90 ) => attribute( Int16Array, 'inter', true, 3, n );
		const calls = [];

		class Doubling extends THREE.BufferAttribute { getX( i ) { calls.push( i ); return super.getX( i ) * 2; } }
		class Counting extends THREE.BufferAttribute { setXYZ( i, x, y, z ) { calls.push( - i ); return super.setXYZ( i, x, y, z ); } }
		class Rounding extends THREE.BufferAttribute { _denormalize( v ) { calls.push( v ); return super._denormalize( v ); } }
		class Plain extends THREE.BufferAttribute {} // no override: the kernel may take it

		for ( const [ C, who ] of [ [ Doubling, 'stock' ], [ Counting, 'stock' ], [ Rounding, 'stock' ], [ Plain, 'wasm' ] ] ) {

			const a = new C( fill( Int16Array, 270, false ), 3, true );
			on( who, `override ${C.name}`, () => a.applyMatrix4( m4 ) ); put( C.name, a );
			const g = new THREE.BufferGeometry(); g.setAttribute( 'position', a );
			on( C === Counting ? 'wasm' : who, `override-box ${C.name}`, () => g.computeBoundingBox() ); record( 'box', [ g.boundingBox.min, g.boundingBox.max ] );

		}

		{ const a = Q(); a.getZ = function ( i ) { calls.push( i ); return 0.25; }; on( 'stock', 'instance-getZ', () => a.applyMatrix4( m4 ) ); put( 'instance', a ); }
		{ const a = IB(); a.setXYZ = function ( i ) { calls.push( i ); return this; }; on( 'stock', 'instance-setXYZ', () => a.applyMatrix4( m4 ) ); put( 'instance', a ); }

		// a patched prototype, taken back afterwards; the kernel returns with it
		for ( const [ proto, key ] of [ [ THREE.BufferAttribute.prototype, 'getY' ], [ THREE.InterleavedBufferAttribute.prototype, 'getY' ], [ THREE.BufferAttribute.prototype, '_normalize' ], [ V3.prototype, 'applyMatrix4' ], [ V3.prototype, 'fromBufferAttribute' ] ] ) {

			const was = proto[ key ];
			proto[ key ] = function ( ...a ) { calls.push( a.length ); return was.apply( this, a ); };
			try {

				const a = proto === THREE.InterleavedBufferAttribute.prototype ? IB() : Q();
				on( 'stock', `patched ${key}`, () => a.applyMatrix4( m4 ) ); put( 'patched ' + key, a );

			} finally { proto[ key ] = was; }

			const a = Q(); on( 'wasm', `restored ${key}`, () => a.applyMatrix4( m4 ) ); put( 'restored', a );

		}

		{

			class Box extends THREE.Box3 { expandByPoint( p ) { calls.push( p.x ); return super.expandByPoint( p ); } }
			const b = on( 'stock', 'Box3-subclass', () => new Box().setFromBufferAttribute( Q() ) ); record( 'box', [ b.min, b.max ] );

		}

		for ( const key of [ 'expandByPoint', 'setFromBufferAttribute', 'getCenter' ] ) { // Box3 patched: the bounding sphere is made with one

			const was = THREE.Box3.prototype[ key ], g = new THREE.BufferGeometry(); g.setAttribute( 'position', Q() );
			THREE.Box3.prototype[ key ] = function ( p ) { calls.push( 1 ); const r = was.call( this, p ); if ( key === 'getCenter' ) p.x += 1; return r; };
			try { on( key === 'expandByPoint' ? 'stock' : 'any', 'Box3-patched ' + key, () => g.computeBoundingSphere() ); } finally { THREE.Box3.prototype[ key ] = was; }
			record( 'sphere', [ g.boundingSphere.center, g.boundingSphere.radius ] );
			on( 'wasm', 'Box3-restored ' + key, () => g.computeBoundingSphere() ); record( 'sphere', [ g.boundingSphere.center, g.boundingSphere.radius ] );

		}

		// a user's code calling back in while three's loop runs
		{

			const inner = Q();
			class Nested extends THREE.BufferAttribute { getX( i ) { if ( i % 30 === 0 ) { inner.applyMatrix4( m4 ); new THREE.Box3().setFromBufferAttribute( inner ); } return super.getX( i ); } }
			const g = new THREE.BufferGeometry();
			g.setAttribute( 'position', new Nested( fill( Int16Array, 270, false ), 3, true ) );
			g.setIndex( new THREE.BufferAttribute( new Uint16Array( 300 ).map( () => int( 90 ) ), 1 ) );
			on( 'any', 'nested', () => { g.computeVertexNormals(); g.computeBoundingSphere(); } );
			put( 'nested normal', g.attributes.normal ); put( 'nested inner', inner );

		}

		// shapes that read or write past an element, past the end, or a changed array
		for ( const [ label, make ] of [
			[ 'itemSize 2 as vec3', () => new THREE.BufferAttribute( fill( Int16Array, 180, false ), 2, true ) ],
			[ 'fractional count', () => new THREE.BufferAttribute( fill( Int16Array, 181, false ), 3, true ) ],
			[ 'count raised', () => { const a = Q(); a.count += 4; return a; } ],
			[ 'interleaved past the end', () => new THREE.InterleavedBufferAttribute( new THREE.InterleavedBuffer( fill( Int16Array, 400, false ), 4 ), 3, 2, true ) ],
			[ 'stride 2', () => new THREE.InterleavedBufferAttribute( new THREE.InterleavedBuffer( fill( Int16Array, 400, false ), 2 ), 2, 0, true ) ],
			[ 'array replaced by floats', () => { const a = Q(); a.array = fill( Float32Array, 270, false ); return a; } ],
			[ 'normalized doubles', () => new THREE.BufferAttribute( fill( Float64Array, 270, false ), 3, true ) ]
		] ) { const a = make(); on( 'stock', 'odd ' + label, () => a.applyMatrix4( m4 ) ); put( label, a ); }

		// lanes whose numbers make no sense, or that run into the next row: whatever three does, throw included
		for ( const [ label, k, stride, offset ] of [ [ 'fractional offset', 3, 8, 0.5 ], [ 'fractional stride', 3, 8.5, 0 ], [ 'negative offset', 3, 8, - 1 ], [ 'itemSize 0', 0, 8, 0 ], [ 'itemSize 2.5', 2.5, 8, 0 ], [ 'into the next row', 3, 8, 6 ], [ 'past the end', 3, 8, 9 ], [ 'itemSize 17', 17, 20, 1 ] ] ) {

			const ib = new THREE.InterleavedBuffer( fill( Int16Array, 720, false ), stride ), a = new THREE.InterleavedBufferAttribute( ib, k, offset, true );
			on( 'any', 'lane-clone ' + label, () => { put( 'clone', a.clone() ); } );
			on( 'any', 'lane-apply ' + label, () => a.applyMatrix4( m4 ) ); record( label, ib.array );
			on( 'any', 'lane-deinterleave ' + label, () => { put( 'deinterleaved', BGU.deinterleaveAttribute( a ) ); } );
			const g = new THREE.BufferGeometry(); g.setAttribute( 'position', a ); g.setAttribute( 'normal', new THREE.InterleavedBufferAttribute( ib, 3, 0, true ) );
			on( 'any', 'lane-normals ' + label, () => g.computeVertexNormals() ); record( label, ib.array );
			g.setIndex( Array.from( { length: 60 }, () => int( 60 ) ) );
			on( 'any', 'lane-nonindexed ' + label, () => { const h = g.toNonIndexed(); for ( const key in h.attributes ) put( key, h.attributes[ key ] ); } );

		}

		{ // an interleaved buffer that holds a plain array

			const a = new THREE.InterleavedBufferAttribute( { array: Array.from( { length: 800 }, () => rng() ), stride: 8, count: 100, isInterleavedBuffer: true }, 3, 1, false );
			on( 'stock', 'plain array clone', () => { const c = a.clone(); record( 'plain', c.array ); } );
			on( 'stock', 'plain array apply', () => a.applyMatrix4( m4 ) ); record( 'plain', a.data.array );

		}

		// computeTangents: arrays shared between the tangent and what it is made from, odd groups, an overridden normal, a longer one
		for ( const odd of [ 'position', 'normal', 'uv', 'index', 'group -3', 'group 1.5', 'group past the end', 'group count 0', 'group count NaN', 'group count -3', 'group count 28.5', 'override', 'longer', 'shorter' ] ) {

			const g = new THREE.BufferGeometry(), n = 90, b = new ArrayBuffer( n * 8 + 600 ), shared = ( T, k, at ) => new THREE.BufferAttribute( new T( b, at, n * k ), k, true );
			new Uint8Array( b ).set( fill( Uint8Array, b.byteLength, false ) );
			g.setAttribute( 'position', odd === 'position' ? shared( Int16Array, 3, 20 ) : Q( n ) );
			g.setAttribute( 'normal', odd === 'normal' ? shared( Int16Array, 3, 40 ) : ( odd === 'longer' ? Q( n + 5 ) : ( odd === 'shorter' ? Q( n - 5 ) : Q( n ) ) ) );
			g.setAttribute( 'uv', odd === 'uv' ? shared( Uint16Array, 2, 60 ) : attribute( Uint16Array, 'plain', true, 2, n ) );
			if ( odd === 'override' ) g.attributes.normal.getX = function ( i ) { calls.push( i ); return 0.5; };
			g.setAttribute( 'tangent', shared( Int16Array, 4, 0 ) );
			if ( odd === 'index' ) { const ix = new Uint16Array( b, 300, 120 ).map( () => int( n ) ); new Uint16Array( b, 300, 120 ).set( ix ); g.setIndex( new THREE.BufferAttribute( new Uint16Array( b, 300, 120 ), 1 ) ); } else g.setIndex( Array.from( { length: 120 }, () => int( n ) ) );
			const group = { 'group -3': [ - 3, 30 ], 'group 1.5': [ 1.5, 30 ], 'group past the end': [ 90, 60 ], 'group count 0': [ 30, 0 ], 'group count NaN': [ 0, NaN ], 'group count -3': [ 6, - 3 ], 'group count 28.5': [ 0, 28.5 ] }[ odd ];
			if ( group ) { g.addGroup( 0, 30, 0 ); g.addGroup( group[ 0 ], group[ 1 ], 1 ); }
			on( 'any', 'tangents-odd ' + odd, () => g.computeTangents() );
			record( 'shared bytes ' + odd, new Uint8Array( b ) );

			const h = new THREE.BufferGeometry(); // normals written over what they are made from
			h.setAttribute( 'position', shared( Int16Array, 3, 0 ) ); h.setAttribute( 'normal', odd === 'longer' ? Q( n + 6 ) : ( odd === 'shorter' ? Q( n - 6 ) : shared( Int16Array, 3, odd === 'position' ? 120 : 0 ) ) );
			if ( odd === 'index' ) { const ix = new Uint16Array( b, 300, 120 ); ix.set( ix.map( () => int( n ) ) ); h.setIndex( new THREE.BufferAttribute( ix, 1 ) ); }
			on( 'any', 'normals-odd ' + odd, () => h.computeVertexNormals() );
			record( 'shared bytes ' + odd, new Uint8Array( b ) ); put( 'normals-odd', h.attributes.normal );

		}

		// what the loops over whole geometries must leave to three
		for ( const odd of [ 'override', 'instance setter', 'normalised index', 'float index', 'interleaved index', 'no index, 91', 'one empty axis', 'all NaN' ] ) {

			const n = odd === 'no index, 91' ? 91 : 90, g = new THREE.BufferGeometry(), position = odd === 'override' ? new Doubling( fill( Int16Array, 270, false ), 3, true ) : ( odd === 'one empty axis' || odd === 'all NaN' ? attribute( Float64Array, 'inter', false, 3, n ) : Q( n ) );
			if ( odd === 'one empty axis' || odd === 'all NaN' ) for ( let i = 0; i < n; i ++ ) { position.setY( i, NaN ); if ( odd === 'all NaN' ) { position.setX( i, NaN ); position.setZ( i, NaN ); } }
			g.setAttribute( 'position', position );
			if ( odd === 'instance setter' ) { const normal = Q( n ); normal.setXYZ = function ( i ) { calls.push( i ); return this; }; g.setAttribute( 'normal', normal ); }
			if ( odd === 'normalised index' ) g.setIndex( new THREE.BufferAttribute( new Uint16Array( 60 ).map( () => pick( [ 0, 65535 ] ) ), 1, true ) );
			if ( odd === 'float index' ) g.setIndex( new THREE.BufferAttribute( new Float32Array( 60 ).map( () => int( 90 ) + pick( [ 0, 0, 0.5 ] ) ), 1 ) );
			if ( odd === 'interleaved index' ) g.setIndex( new THREE.InterleavedBufferAttribute( new THREE.InterleavedBuffer( new Uint16Array( 120 ).map( () => int( 90 ) ), 2 ), 1, 1 ) );
			const sphere = ! /empty|NaN/.test( odd );
			on( odd === 'override' ? 'stock' : 'any', 'whole-bounds ' + odd, () => { g.computeBoundingBox(); g.computeBoundingSphere(); } );
			record( odd, [ g.boundingBox.min, g.boundingBox.max, g.boundingSphere.center, g.boundingSphere.radius ] );
			if ( sphere ) { on( 'stock', 'whole-normals ' + odd, () => g.computeVertexNormals() ); if ( g.attributes.normal ) put( odd, g.attributes.normal ); }
			g.setIndex( null );

			for ( const L of [ THREE.Line, THREE.LineSegments ] ) {

				on( odd === 'override' || ( n % 2 && L === THREE.LineSegments ) ? 'stock' : 'wasm', 'whole-line ' + odd, () => new L( g ).computeLineDistances() );
				if ( g.attributes.lineDistance ) put( odd, g.attributes.lineDistance );

			}

		}

		for ( const T of [ Float32Array, Int16Array ] ) {

			// a normal lane that starts its row, beside other data, and one the position runs into from the row before
			for ( const offset of [ 0, 6 ] ) {

				const g = new THREE.BufferGeometry(), ib = new THREE.InterleavedBuffer( fill( T, 8 * 91, false ), 8 ); ib.count = 90;
				g.setAttribute( 'position', offset === 0 ? attribute( T, 'inter', true, 3, 90 ) : new THREE.InterleavedBufferAttribute( ib, 3, offset, true ) );
				g.setAttribute( 'normal', new THREE.InterleavedBufferAttribute( ib, 3, 0, true ) );
				on( offset === 0 ? 'wasm' : 'any', `normal lane ${T.name} ${offset}`, () => g.computeVertexNormals() ); record( 'lane', ib.array );

			}

			const g = new THREE.BufferGeometry(); // a relative morph target longer than the position
			g.setAttribute( 'position', attribute( T, 'inter', true, 3, 90 ) );
			g.morphAttributes.position = [ attribute( T, 'inter', true, 3, 97 ) ]; g.morphTargetsRelative = true;
			on( 'any', 'long morph', () => g.computeBoundingSphere() ); record( 'long morph', [ g.boundingSphere.center, g.boundingSphere.radius ] );

		}

		for ( const key of [ 'distanceTo', 'distanceToSquared' ] ) { // Vector3 patched, under lines and spheres

			const was = V3.prototype[ key ], g = new THREE.BufferGeometry(); g.setAttribute( 'position', Q() ); g.boundingBox = null;
			V3.prototype[ key ] = function ( v ) { calls.push( 1 ); return was.call( this, v ) + 1; };
			try {

				on( key === 'distanceTo' ? 'stock' : 'any', 'patched-line ' + key, () => new THREE.Line( g ).computeLineDistances() ); put( 'line', g.attributes.lineDistance );
				on( 'any', 'patched-sphere ' + key, () => g.computeBoundingSphere() ); record( 'sphere', [ g.boundingSphere.center, g.boundingSphere.radius ] );

			} finally { V3.prototype[ key ] = was; }

		}

		// the switches: every value of __3RS.off that names an organ, read on each call
		if ( side === 'B' ) {

			const cfg = globalThis.__3RS, off = cfg.off, bytes = new Uint8Array( 32 );
			try {

				const { imageRGBE } = await import( root + 'examples/jsm/wasm/image.js' );
				for ( const [ value, attributes, pixels ] of [ [ [ 'data' ], 'stock', true ], [ [ 'image' ], 'wasm', false ], [ true, 'stock', false ], [ [], 'wasm', true ] ] ) {

					cfg.off = value;
					on( attributes, `switch ${value}`, () => Q().applyMatrix4( m4 ) );
					if ( imageRGBE( bytes, new Float32Array( 32 ) ) !== pixels ) throw new Error( `data-ops: the image switch at ${value}` );

				}

			} finally { cfg.off = off; }

		} else for ( let i = 0; i < 4; i ++ ) Q(); // the same draws from the generator

		{ const a = Q(); a.count = 40; on( 'wasm', 'count lowered', () => a.applyMatrix4( m4 ) ); put( 'count lowered', a ); }
		{ const a = Q(); a.normalized = false; on( 'wasm', 'flag cleared', () => a.applyMatrix4( m4 ) ); put( 'flag cleared', a ); }
		{ const b = new ArrayBuffer( 2000 ), a = new THREE.BufferAttribute( new Int16Array( b, 6, 270 ).map( () => int( 65536 ) ), 3, true ), o = new THREE.BufferAttribute( new Int16Array( b, 6, 270 ), 3, true ); o.array.set( a.array ); on( 'wasm', 'offset view', () => o.applyMatrix4( m4 ) ); record( 'offset view', new Uint8Array( b ) ); }
		{ const a = Q(); a.usage = THREE.DynamicDrawUsage; a.addUpdateRange( 3, 6 ); const array = a.array; a.applyMatrix4( m4 ); record( 'left alone', [ a.usage, a.updateRanges.length, a.version, a.array === array ] ); }

		// computeVertexNormals: an index past the end, a count that is no multiple of 3
		for ( const [ label, index ] of [ [ 'index past the end', [ 0, 1, 2, 3, 95, 4 ] ], [ 'index of 4', [ 0, 1, 2, 3 ] ] ] ) {

			const g = new THREE.BufferGeometry(); g.setAttribute( 'position', Q() ); g.setIndex( index );
			on( 'any', 'normals ' + label, () => g.computeVertexNormals() ); put( label, g.attributes.normal );

		}

		record( 'user calls', calls );
		record( 'console', messages.join( '\n' ) );

		if ( side === 'B' ) for ( const op of [ 'applyMatrix4', 'applyNormalMatrix', 'transformDirection', 'applyMatrix3', 'computeBoundingBox', 'computeBoundingSphere', 'normalizeSkinWeights', 'computeLineDistances',
			'computeVertexNormals', 'computeVertexNormals-reuse', 'normalizeNormals', 'computeTangents', 'computeTangents-lanes', 'toNonIndexed-lanes', 'setFromArray', 'clone', 'wireframe', 'morphtargets', 'sRGBToLinear', 'fromCubeTexture',
			'HDRLoader', 'interleaveAttributes', 'deinterleaveAttribute', 'mergeAttributes' ] ) if ( ! seen.has( op ) && ! ( op === 'toNonIndexed-lanes' && THREE.BufferAttribute.prototype[ Symbol.for( '3rs.geom' ) ].on() === false ) ) throw new Error( 'data-ops: the kernel never ran ' + op );

	} finally {

		console.warn = warn; console.error = error; console.log = log;

	}

}
