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

	const data = await import( root + 'src/wasm/data.js' );
	const DU = THREE.DataUtils, V3 = THREE.Vector3;
	const seen = new Map();

	// runs `fn`, and on side B checks who did the work
	function on( who, label, fn ) {

		const c = data.coverage, h = c.handled, d = c.declined;
		let result;
		try { result = fn(); } catch ( e ) { record( label + ' threw', e.constructor.name ); return; }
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
			else a[ i ] = Math.floor( rng() * 4294967296 );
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
		record( label, a.array );

	}

	const variants = [];
	for ( const T of TYPES ) for ( const layout of [ 'plain', 'inter' ] ) for ( const normalized of [ false, true ] ) if ( ! ( T === Float64Array && normalized ) ) variants.push( [ T, layout, normalized ] );
	variants.push( [ Uint16Array, 'half', false ] );
	const tag = ( [ T, layout, n ] ) => `${T.name} ${layout}${n ? ' norm' : ''}`;

	const m4 = new THREE.Matrix4().compose( new V3( 1.5, - 2, 0.25 ), new THREE.Quaternion( rng(), rng(), rng(), rng() ).normalize(), new V3( 1.1, 0.7, - 2 ) );
	const persp = new THREE.Matrix4().makePerspective( - 1, 1, 1, - 1, 0.5, 20 );
	const m3 = new THREE.Matrix3().getNormalMatrix( m4 );

	try {

		// ---- applyMatrix*, over a count that crosses the kernel's chunks ----
		for ( const v of variants ) for ( const special of [ false, true ] ) for ( const n of [ 1, 255, 700 ] ) {

			const [ T, layout, norm ] = v, small = layout === 'half' || norm ? 0.4 : 3;
			const who = layout === 'half' && special ? 'any' : 'wasm';
			const make = ( k = 3 ) => attribute( T, layout, norm, k, n, special, small );
			const geomTakes = T === Float32Array && layout === 'plain' && norm === false;
			for ( const [ op, m ] of [ [ 'applyMatrix4', m4 ], [ 'applyMatrix4', persp ], [ 'applyNormalMatrix', m3 ], [ 'transformDirection', m4 ], [ 'applyMatrix3', m3 ] ] ) {

				const a = make();
				if ( a[ op ] === undefined ) continue;
				const r = on( geomTakes ? 'any' : ( m === persp && layout === 'half' ? 'any' : who ), `${op} ${tag( v )} ${special} ${n}`, () => a[ op ]( m ) );
				record( 'returns itself', r === a );
				put( op, a );

			}

			if ( layout !== 'inter' ) {

				const a = make( 2 );
				on( geomTakes ? 'any' : who, `applyMatrix3-2 ${tag( v )} ${special} ${n}`, () => a.applyMatrix3( m3 ) );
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
				on( 'any', `morphs ${tag( v )} ${special} ${n}`, () => { g.computeBoundingBox(); g.computeBoundingSphere(); } );
				record( 'morph bounds', [ g.boundingBox.min, g.boundingBox.max, g.boundingSphere.center, g.boundingSphere.radius ] );

			}

			g.morphAttributes = {};

			const w = make( 4 );
			g.setAttribute( 'skinWeight', w );
			if ( rng() < 0.5 && layout !== 'half' ) for ( let c = 0; c < 4; c ++ ) w.setComponent( 0, c, 0 );
			const mesh = new THREE.SkinnedMesh( g );
			on( who, `normalizeSkinWeights ${tag( v )} ${special} ${n}`, () => mesh.normalizeSkinWeights() );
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
			on( 'any', 'computeVertexNormals ' + label, () => g.computeVertexNormals() );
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

			let d = fill( T === Array ? Float32Array : T, 5000, true, 1.2 );
			if ( T === Array ) d = Array.from( d );
			const image = { data: d, width: 50, height: 25 };
			const out = on( T === Array ? 'stock' : 'wasm', `sRGBToLinear ${T.name}`, () => THREE.ImageUtils.sRGBToLinear( image ) );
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

					const size = pick( [ 8, 95 ] ), before = data.coverage.handled;
					const renderer = { isWebGLRenderer: true, coordinateSystem, readRenderTargetPixelsAsync: async ( t, x, y, w, h, out ) => { out.set( fill( out.constructor, out.length, special, 1.5 ) ); if ( type === THREE.HalfFloatType && ! special ) for ( let i = 0; i < out.length; i ++ ) out[ i ] = DU.toHalfFloat( rng() * 2 ); } };
					const p = await LightProbeGenerator.fromCubeRenderTarget( renderer, { width: size, texture: { type, colorSpace } } );
					record( `probe ${type} ${coordinateSystem} ${special}`, p.sh.coefficients );
					if ( side === 'B' && colorSpace !== 'display-p3' && data.coverage.handled !== before + 6 ) throw new Error( 'data-ops: fromCubeRenderTarget stayed with stock' );

				}

			}

			// ---- UltraHDRLoader ----
			const { UltraHDRLoader } = await addon( 'loaders/UltraHDRLoader.js' );

			for ( const type of [ THREE.HalfFloatType, THREE.FloatType ] ) for ( const gamma of [ 1, 1.6 ] ) for ( const odd of [ 0, 1, 2 ] ) {

				globalThis.createImageBitmap = async () => ( { width: 100, height: 97 } );
				nextPixels = [ fill( Uint8ClampedArray, 38800, false ), fill( Uint8ClampedArray, 38800, false ) ];
				const loader = new UltraHDRLoader();
				loader.type = type;
				if ( odd === 2 ) loader._srgbToLinear = v => v * 0.5; // replaced: three's loop must call it
				const meta = { gainMapMin: odd === 1 ? - 30 : 0, gainMapMax: odd === 1 ? 40 : 2.3, gamma, offsetSDR: 1 / 64, offsetHDR: 1 / 64, hdrCapacityMin: 0, hdrCapacityMax: 2.3 };
				const before = data.coverage.handled;
				const out = await new Promise( ( ok, bad ) => loader._applyGainmapToSDR( meta, null, null, ( b, w, h ) => ok( [ b, w, h ] ), bad ) );
				if ( side === 'B' && data.coverage.handled !== before + ( odd === 2 ? 0 : 1 ) ) throw new Error( 'data-ops: UltraHDRLoader: wrong side did the work' );
				record( `ultrahdr ${type} ${gamma} ${odd} ${out[ 0 ].constructor.name}`, out[ 0 ] );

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

		// ---- DataUtils over arrays ----
		const { IESLoader } = await addon( 'loaders/IESLoader.js' );
		record( 'IESLoader', typeof IESLoader );
		const { RectAreaLightTexturesLib } = await addon( 'lights/RectAreaLightTexturesLib.js' );
		on( 'wasm', 'RectAreaLightTexturesLib', () => RectAreaLightTexturesLib.init() );
		record( 'ltc 1', RectAreaLightTexturesLib.LTC_HALF_1.image.data ); record( 'ltc 2', RectAreaLightTexturesLib.LTC_HALF_2.image.data );

		// every exponent, both signs, and the mantissa's edges, against three's own conversion
		const f = new Float32Array( 512 * 40 ), u = new Uint32Array( f.buffer );
		for ( let i = 0; i < u.length; i ++ ) { const k = i % 40; u[ i ] = ( ( ( i / 40 | 0 ) << 23 ) | ( k < 14 ? 1 << k + 9 : ( k < 27 ? ( 1 << k - 4 ) - 1 : int( 1 << 23 ) ) ) ) >>> 0; }
		const fine = Array.from( f ).filter( v => Math.abs( v ) <= 65504 );
		const viaOrgan = side === 'B' ? data.dataToHalf( fine ) : null;
		record( 'toHalfFloat', viaOrgan !== null ? viaOrgan : Uint16Array.from( fine, v => DU.toHalfFloat( v ) ) );
		if ( side === 'B' && ( viaOrgan === null || data.dataToHalf( [ ...fine, 65505 ] ) !== null || data.dataToHalf( [ ...fine, NaN ] ) !== null ) ) throw new Error( 'data-ops: toHalf took what three warns about' );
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

		if ( side === 'B' ) for ( const op of [ 'applyMatrix4', 'applyNormalMatrix', 'transformDirection', 'applyMatrix3', 'applyMatrix3-2', 'computeBoundingBox', 'computeBoundingSphere', 'normalizeSkinWeights', 'computeLineDistances',
			'computeVertexNormals', 'computeVertexNormals-reuse', 'normalizeNormals', 'computeTangents', 'computeTangents-lanes', 'toNonIndexed-lanes', 'setFromArray', 'clone', 'wireframe', 'morphtargets', 'sRGBToLinear', 'fromCubeTexture',
			'HDRLoader', 'RectAreaLightTexturesLib', 'interleaveAttributes', 'deinterleaveAttribute', 'mergeAttributes' ] ) if ( ! seen.has( op ) && ! ( op === 'toNonIndexed-lanes' && THREE.BufferAttribute.prototype[ Symbol.for( '3rs.geom' ) ].on() === false ) ) throw new Error( 'data-ops: the kernel never ran ' + op );

	} finally {

		console.warn = warn; console.error = error; console.log = log;

	}

}
