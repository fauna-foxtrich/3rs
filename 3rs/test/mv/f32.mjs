// organ/mv: the kernel's f32 output (mvEmitF32) is exactly Math.fround of its f64 output, and the f64 output is
// bit-identical to three's own Matrix4.multiplyMatrices / Matrix3.getNormalMatrix.   node 3rs/test/mv/f32.mjs
globalThis.__3RS = { mvF32: true };
const T = await import( '../../../src/Three.Core.js' );
const { slab } = await import( '../../../src/wasm/slab.js' );
const mv = await import( '../../../src/wasm/mv.js' );

let seed = 12345;
const rnd = () => ( seed = ( seed * 1664525 + 1013904223 ) >>> 0 ) / 4294967296;
const SPECIAL = [ 0, - 0, 1e200, - 1e200, 1e-200, 1e-320, Infinity, - Infinity, NaN, 3.4028235e38, 3.4028236e38, 1e-45, 7e-46, 1 + 2 ** - 24, 1 + 2 ** - 23 ];
const f = new Float64Array( 1 ), u = new BigUint64Array( f.buffer );
const bits = v => { f[ 0 ] = v; return v !== v ? 'nan' : u[ 0 ]; };

const N = 20000, objs = [], mat = new T.Material();
const scene = new T.Scene();
for ( let i = 0; i < N; i ++ ) {

	const o = new T.Mesh( undefined, mat );
	o.position.set( rnd() * 200 - 100, rnd() * 200 - 100, rnd() * 200 - 100 );
	o.rotation.set( rnd() * 6, rnd() * 6, rnd() * 6 );
	const r = rnd();
	if ( r < 0.3 ) o.scale.set( SPECIAL[ i % SPECIAL.length ], 0.5 + rnd(), SPECIAL[ ( i * 7 ) % SPECIAL.length ] );
	else o.scale.set( rnd() * 3, rnd() * 3, rnd() * 3 );
	scene.add( o ); objs.push( o );

}

scene.updateMatrixWorld();
const cam = new T.PerspectiveCamera(); cam.position.set( 3, 4, 50 ); cam.rotation.set( 0.1, 0.2, 0.3 ); cam.updateMatrixWorld(); cam.matrixWorldInverse.copy( cam.matrixWorld ).invert();
const list = objs.map( o => ( { object: o, material: mat } ) );
const m4 = new T.Matrix4(), m3 = new T.Matrix3();
let i = 0, bad32 = 0, bad64 = 0, n = 0, runs = 0;

while ( i < N ) {

	const end = mv.mvRun( list, i, N, cam, null );
	if ( mv.mvComputed !== true ) throw new Error( 'run not computed at ' + i );
	runs ++;
	const F64 = slab.F64, F32 = slab.F32, out = mv.mvScratch.out >> 3, out32 = mv.mvScratch.out32 >> 2;

	for ( let k = 0; i < end; i ++, k ++ ) {

		const o = objs[ i ];
		m4.multiplyMatrices( cam.matrixWorldInverse, o.matrixWorld ); m3.getNormalMatrix( m4 );
		for ( let e = 0; e < 25; e ++ ) {

			const want = e < 16 ? m4.elements[ e ] : m3.elements[ e - 16 ], got = F64[ out + k * 25 + e ];
			if ( bits( want ) !== bits( got ) ) bad64 ++;
			if ( ! Object.is( F32[ out32 + k * 25 + e ], Math.fround( got ) ) ) bad32 ++;
			n ++;

		}

		mv.mvPublish( o );
		for ( let e = 0; e < 16; e ++ ) if ( bits( o.modelViewMatrix.elements[ e ] ) !== bits( m4.elements[ e ] ) ) bad64 ++;
		for ( let e = 0; e < 9; e ++ ) if ( bits( o.normalMatrix.elements[ e ] ) !== bits( m3.elements[ e ] ) ) bad64 ++;

	}

}

console.log( `${ N } objects, ${ runs } runs, ${ n } numbers: f64 vs three ${ bad64 } mismatches, f32 vs Math.fround( f64 ) ${ bad32 } mismatches` );
process.exit( bad64 + bad32 === 0 ? 0 : 1 );
