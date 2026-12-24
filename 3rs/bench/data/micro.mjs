// Organ `data`, Node microbenchmark: trunk's code for each loop (`off: ['data', 'image']`; geom stays on, as on trunk) against the kernel path.
//   node 3rs/bench/data/micro.mjs [op,op,..] [size,size,..]      one fresh process per operation, so three's loop keeps clean type feedback
// Kind: array type, n normalised, i / m / w interleaved with a stride of 8 / 12 / 32.
// Each sample is a batch of at least 0.3 ms; sides alternate; medians, in microseconds per call. MIN0=1 ignores the size floors; COLD=1 times the first call only.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const OPS = [ 'apply4-i16n', 'apply4-f32i', 'apply4-i16', 'apply4-f64', 'apply4-u8', 'apply4-half', 'applyN-i8n', 'applyN-i16n', 'applyN-f32i', 'dir-i8ni', 'dir-f64', 'apply3-u8n', 'apply3-f64',
	'box-i16n', 'box-f32i', 'box-i16', 'box-u8', 'box-f64', 'box-half', 'boxarray-f32', 'boxarray-i16', 'boxarray-f64', 'sphere-i16n', 'sphere-f32i', 'sphere-i16', 'sphere-f64', 'sphere-half',
	'normals-i16n', 'normals-f32i', 'normals-i16', 'normals-f64', 'normals-half', 'normals-into-i8n', 'normalize-i8n', 'normalize-i16n', 'normalize-f32i', 'normalize-f64', 'normalize-half', 'tangents-i16n', 'tangents-f32', 'tangents-f64',
	'skinw-u8n', 'skinw-u16n', 'line-f32', 'line-i16', 'line-f64', 'segments-f32', 'segments-i16', 'nonindexed-f32i', 'clone-i16i', 'wire-u16', 'wire-u32', 'wire-none', 'morph-f32', 'morph-i16n', 'morph-i16', 'morph-half', 'srgb-u8',
	'rgbe-half', 'rgbe-float', 'gain-half', 'gain-float', 'probe-u8', 'probe-half', 'probe-f32', 'interleave-f32', 'interleave-i16n', 'deinterleave-i16n', 'deinterleave-f32', 'merge-i16n', 'merge-f32',
	'apply4-i16i', 'apply4-i32', 'apply4-i32i', 'apply4-i32nm', 'applyN-i32', 'normalize-i32', 'normalize-i32nm', 'apply4-f32m', 'applyN-f32m', 'box-f32m', 'sphere-f32m', 'normals-f32m', 'normalize-f32m', 'tangents-f32m', 'line-f32m', 'nonindexed-f32m', 'deinterleave-f32m', 'morph-f32m', 'box-f32w', 'normals-f32w', 'tangents-f32w', 'clone-i16w' ];
const DEFAULT = [ 32, 1000, 100000 ];

if ( process.argv[ 2 ] !== '--child' ) {

	const ops = process.argv[ 2 ] && process.argv[ 2 ] !== 'all' ? process.argv[ 2 ].split( ',' ) : OPS;
	console.log( 'operation'.padEnd( 20 ) + 'n'.padStart( 8 ) + 'trunk us'.padStart( 12 ) + 'rust us'.padStart( 12 ) + 'rust/trunk'.padStart( 12 ) );
	if ( process.env.COLD ) { // the first call of a process, module compile included: medians of nine processes a side

		for ( const op of ops ) for ( const n of ( process.argv[ 3 ] || DEFAULT.join() ).split( ',' ) ) {

			const t = [ [], [] ];
			for ( let k = 0; k < 18; k ++ ) t[ k & 1 ].push( Number( spawnSync( process.execPath, [ fileURLToPath( import.meta.url ), '--child', op, n ], { encoding: 'utf8', env: { ...process.env, COLD: String( k & 1 ) } } ).stdout ) );
			const [ a, b ] = t.map( x => x.sort( ( p, q ) => p - q )[ 4 ] );
			console.log( op.padEnd( 20 ) + n.padStart( 8 ) + a.toFixed( 1 ).padStart( 12 ) + b.toFixed( 1 ).padStart( 12 ) + ( b / a ).toFixed( 2 ).padStart( 12 ) );

		}

		process.exit();

	}

	for ( const op of ops ) {

		const r = spawnSync( process.execPath, [ fileURLToPath( import.meta.url ), '--child', op, process.argv[ 3 ] || DEFAULT.join() ], { encoding: 'utf8' } );
		process.stdout.write( r.stdout + ( r.status ? r.stderr.slice( 0, 600 ) : '' ) );

	}

	process.exit();

}

globalThis.__3RS = { off: [] };
const { register } = await import( 'node:module' );
const three = new URL( '../../../src/Three.js', import.meta.url ).href;
register( 'data:text/javascript,' + encodeURIComponent( `export async function resolve( s, c, n ) { return s === 'three' ? { url: '${three}', shortCircuit: true } : n( s, c ); }` ) );
const THREE = await import( three );
const { DATA_MIN } = await import( '../../../src/wasm/data.js' );
if ( process.env.MIN0 ) { for ( const k in DATA_MIN ) DATA_MIN[ k ] = 0; globalThis.__3RS.alwaysWasm = true; } // the image module reads its switch on every call

const [ , , , op, sizes ] = process.argv, [ what, kind = '' ] = op.split( /-(?!into)/ );
const wide = kind.endsWith( 'w' ) ? 32 : ( kind.endsWith( 'm' ) ? 12 : 8 ), inter = wide !== 8 || kind.endsWith( 'i' ), norm = kind.includes( 'n' );
const T = { f32: Float32Array, f64: Float64Array, i8: Int8Array, u8: Uint8Array, i16: Int16Array, u16: Uint16Array, i32: Int32Array, u32: Uint32Array }[ kind.replace( /n?[imw]?$/, '' ) ] || Int16Array;

function values( C, n ) { const a = new C( n ); for ( let i = 0; i < n; i ++ ) a[ i ] = C === Float32Array || C === Float64Array ? Math.random() * 2 - 1 : ( C === Uint8ClampedArray ? Math.random() * 256 - 0.5 : ( Math.random() - 0.5 ) * 4294967296 ); return a; }
function attr( k, n, C = T ) {

	if ( kind === 'half' ) { const a = new THREE.Float16BufferAttribute( new Uint16Array( n * k ), k ); for ( let i = 0; i < n * k; i ++ ) a.array[ i ] = THREE.DataUtils.toHalfFloat( Math.random() ); return a; }
	return inter ? new THREE.InterleavedBufferAttribute( new THREE.InterleavedBuffer( values( C, n * wide ), wide ), k, 1, norm ) : new THREE.BufferAttribute( values( C, n * k ), k, norm );

}

const m4 = new THREE.Matrix4().makeRotationY( 0.01 ), m3 = new THREE.Matrix3().getNormalMatrix( m4 );
const geo = ( n, k = {} ) => { const g = new THREE.BufferGeometry(); g.setAttribute( 'position', attr( 3, n ) ); if ( k.index ) { const m = Math.floor( n * 2 ) * 3; g.setIndex( new THREE.BufferAttribute( new ( n > 65535 ? Uint32Array : Uint16Array )( m ).map( ( _, i ) => ( i / 6 + i % 3 * 7 ) % n | 0 ), 1 ) ); } return g; };

const make = {
	apply4: n => { const a = attr( 3, n ); return () => a.applyMatrix4( m4 ); },
	applyN: n => { const a = attr( 3, n ); return () => a.applyNormalMatrix( m3 ); },
	dir: n => { const a = attr( 3, n ); return () => a.transformDirection( m4 ); },
	apply3: n => { const a = attr( 3, n ); return () => a.applyMatrix3( m3 ); },
	box: n => { const a = attr( 3, n ), b = new THREE.Box3(); return () => b.setFromBufferAttribute( a ); },
	boxarray: n => { const a = values( T, n * 3 ), b = new THREE.Box3(); return () => b.setFromArray( a ); },
	sphere: n => { const g = geo( n ); g.computeBoundingSphere(); return () => g.computeBoundingSphere(); },
	normals: n => { const g = geo( n, { index: true } ); return () => g.computeVertexNormals(); },
	'normals-into': n => { const g = geo( n, { index: true } ); g.setAttribute( 'normal', new THREE.BufferAttribute( new Int8Array( n * 3 ), 3, true ) ); return () => g.computeVertexNormals(); },
	normalize: n => { const g = geo( n ); g.setAttribute( 'normal', attr( 3, n ) ); return () => g.normalizeNormals(); },
	tangents: n => { const g = geo( n, { index: true } ); g.setAttribute( 'normal', attr( 3, n ) ); g.setAttribute( 'uv', attr( 2, n ) ); return () => g.computeTangents(); },
	skinw: n => { const g = new THREE.BufferGeometry(); g.setAttribute( 'skinWeight', attr( 4, n ) ); const m = new THREE.SkinnedMesh( g ); return () => m.normalizeSkinWeights(); },
	line: n => { const l = new THREE.Line( geo( n ) ); return () => l.computeLineDistances(); },
	segments: n => { const l = new THREE.LineSegments( geo( n ) ); return () => l.computeLineDistances(); },
	nonindexed: n => { const g = geo( n, { index: true } ); return () => g.toNonIndexed(); },
	clone: n => { const a = new THREE.InterleavedBufferAttribute( new THREE.InterleavedBuffer( values( Int16Array, n * wide ), wide ), 3, 1 ); return () => a.clone(); },
	wire: async n => {

		const { WebGLGeometries } = await import( '../../../src/renderers/webgl/WebGLGeometries.js' );
		const gs = new WebGLGeometries( {}, { remove() {} }, { memory: {} }, {} ), g = new THREE.BufferGeometry();
		g.setAttribute( 'position', new THREE.BufferAttribute( new Float32Array( ( kind === 'none' ? n * 3 : 10 ) * 3 ), 3 ) );
		if ( kind === 'none' ) return () => { const h = new THREE.BufferGeometry(); h.setAttribute( 'position', g.attributes.position ); gs.getWireframeAttribute( h ); };
		g.setIndex( new THREE.BufferAttribute( values( T, n * 3 ), 1 ) );
		if ( kind === 'u32' ) g.attributes.position.count = 70000;
		return () => { g.index.version ++; gs.getWireframeAttribute( g ); };

	},
	morph: async n => {

		const { WebGLMorphtargets } = await import( '../../../src/renderers/webgl/WebGLMorphtargets.js' );
		const program = { getUniforms: () => ( { setValue() {} } ) }, info = { morphTargetInfluences: [ 0 ] }, g = geo( n );
		g.morphAttributes.position = Array.from( { length: 8 }, () => attr( 3, n ) ); g.morphAttributes.normal = Array.from( { length: 8 }, () => attr( 3, n ) );
		return () => new WebGLMorphtargets( {}, { maxTextureSize: 16384 }, {} ).update( info, g, program );

	},
	srgb: n => { new THREE.BufferAttribute( new Float32Array( 3 ), 3 ); const image = { data: kind === 'u8' ? values( Uint8Array, n * 4 ) : values( Float32Array, n * 4 ).map( Math.abs ), width: n, height: 1 }; return () => THREE.ImageUtils.sRGBToLinear( image ); },
	rgbe: async n => {

		const { HDRLoader } = await import( '../../../examples/jsm/loaders/HDRLoader.js' ), head = [ ...new TextEncoder().encode( `#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${n} +X 1\n` ) ];
		const bytes = new Uint8Array( head.length + n * 4 ); bytes.set( head ); bytes.set( values( Uint8Array, n * 4 ), head.length );
		const l = new HDRLoader(); l.type = kind === 'half' ? THREE.HalfFloatType : THREE.FloatType;
		return () => l.parse( bytes.buffer );

	},
	probe: async n => {

		const { LightProbeGenerator } = await import( '../../../examples/jsm/lights/LightProbeGenerator.js' ), w = Math.max( 1, Math.round( Math.sqrt( n ) ) );
		const px = kind === 'f32' ? values( Float32Array, w * w * 4 ).map( Math.abs ) : kind === 'u8' ? values( Uint8Array, w * w * 4 ) : new Uint16Array( w * w * 4 ).fill( 0x3800 );
		const r = { isWebGLRenderer: true, coordinateSystem: THREE.WebGLCoordinateSystem, readRenderTargetPixelsAsync: async ( a, b, c, d, e, out ) => out.set( px ) };
		return () => LightProbeGenerator.fromCubeRenderTarget( r, { width: w, texture: { type: { u8: THREE.UnsignedByteType, f32: THREE.FloatType, half: THREE.HalfFloatType }[ kind ], colorSpace: kind !== 'half' ? THREE.SRGBColorSpace : THREE.LinearSRGBColorSpace } } );

	},
	gain: async n => {

		const { UltraHDRLoader } = await import( '../../../examples/jsm/loaders/UltraHDRLoader.js' ), a = values( Uint8ClampedArray, n * 4 ), b = values( Uint8ClampedArray, n * 4 );
		globalThis.createImageBitmap = async () => ( { width: n, height: 1 } );
		let k = 0; globalThis.document = { createElement: () => ( { getContext: () => ( { drawImage() {}, getImageData: () => ( { data: k ++ & 1 ? a : b } ) } ) } ) };
		const l = new UltraHDRLoader(); l.type = kind === 'half' ? THREE.HalfFloatType : THREE.FloatType; const meta = { gainMapMin: 0, gainMapMax: 2.3, gamma: 1.6, offsetSDR: 1 / 64, offsetHDR: 1 / 64, hdrCapacityMin: 0, hdrCapacityMax: 2.3 };
		return () => new Promise( ok => l._applyGainmapToSDR( meta, null, null, ok, ok ) );

	},
	interleave: async n => { const { interleaveAttributes } = await import( '../../../examples/jsm/utils/BufferGeometryUtils.js' ), l = [ attr( 3, n ), attr( 3, n ), attr( 2, n ) ]; return () => interleaveAttributes( l ); },
	deinterleave: async n => { const { deinterleaveAttribute } = await import( '../../../examples/jsm/utils/BufferGeometryUtils.js' ), a = new THREE.InterleavedBufferAttribute( new THREE.InterleavedBuffer( values( T, n * wide ), wide ), 3, 1, norm ); return () => deinterleaveAttribute( a ); },
	merge: async n => { const { mergeAttributes } = await import( '../../../examples/jsm/utils/BufferGeometryUtils.js' ), l = [ 0, 1 ].map( () => new THREE.InterleavedBufferAttribute( new THREE.InterleavedBuffer( values( T, n * 4 ), 8 ), 3, 1, norm ) ); return () => mergeAttributes( l ); }
};

console.log = ( l => s => { if ( ! /de-interleave/.test( s ) ) l( s ); } )( console.log );
const med = a => a.sort( ( x, y ) => x - y )[ a.length >> 1 ];
const wait = r => r !== undefined && r !== null && typeof r.then === 'function';

if ( process.env.COLD ) {

	const fn = await make[ what ]( Number( sizes ) );
	globalThis.__3RS.off = process.env.COLD === '1' ? [] : [ 'data', 'image' ];
	const s = performance.now(), r = fn();
	if ( wait( r ) ) await r;
	console.log( ( performance.now() - s ) * 1000 );
	process.exit();

}

for ( const n of sizes.split( ',' ).map( Number ) ) {

	const fn = await make[ what ]( n ), t = [ [], [] ], reps = [ 1, 1 ];
	const budget = Number( process.env.BUDGET || 700 ), t0 = performance.now();
	for ( let k = 0; performance.now() - t0 < budget || k < 14; k ++ ) {

		const side = k & 1;
		globalThis.__3RS.off = side ? [] : [ 'data', 'image' ];
		const s = performance.now();
		for ( let i = 0; i < reps[ side ]; i ++ ) { const r = fn(); if ( wait( r ) ) await r; }
		const d = performance.now() - s;
		if ( k > 7 || d > 20 ) t[ side ].push( d / reps[ side ] );
		if ( d < 0.3 ) reps[ side ] = Math.min( 1e5, Math.ceil( reps[ side ] * Math.min( 8, 0.4 / Math.max( d, 0.001 ) ) ) );

	}

	const half = a => med( a.slice( a.length >> 1 ) ); // the second half: warm
	const a = half( t[ 0 ] ) * 1000, b = half( t[ 1 ] ) * 1000;
	console.log( op.padEnd( 20 ) + String( n ).padStart( 8 ) + a.toFixed( 2 ).padStart( 12 ) + b.toFixed( 2 ).padStart( 12 ) + ( b / a ).toFixed( 2 ).padStart( 12 ) );

}
