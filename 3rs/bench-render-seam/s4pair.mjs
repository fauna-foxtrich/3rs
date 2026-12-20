// render seam S4: the same micro-benchmarks as s4bench.mjs, both trees loaded into ONE process (two module graphs,
// two slabs) and run alternately rep by rep, so that machine load and JIT state hit both alike. Per case: the
// median over reps of B's time / A's time in the same rep pair.
//   node 3rs/bench-render-seam/s4pair.mjs <tree A> <tree B> [reps] [cases,...] [n]
const [ A, B, R = '40', C = 'construct,construct3d,drawJS,drawRust,drawShadow', N = '10000' ] = process.argv.slice( 2 );
const n = + N, reps = + R;
globalThis.__3RS = { mvMain: true };
const med = a => { const s = [ ...a ].sort( ( x, y ) => x - y ); return ( s[ ( s.length - 1 ) >> 1 ] + s[ s.length >> 1 ] ) / 2; };
const now = () => process.hrtime.bigint();
let sink = 0;

// The draw loops are generated per tree as modules with static imports, so that they read the glue's exported
// bindings as WebGLRenderer does (an import binding, not a namespace property).
import fs from 'fs';
import os from 'os';
import path from 'path';
const tmp = fs.mkdtempSync( path.join( os.tmpdir(), 's4pair-' ) );
function loopModule( root, s4 ) {

	const src = s4 ? `
import { mvBoth, mvNormal, mvSync, mvCurrent, nmCurrent, mvPublish, mvPublishShadow, mvRun, mvShadowFlush } from '${ root }/src/wasm/mv.js';
import { worldOf } from '${ root }/src/wasm/slab.js';
export function drawJS( objs, n, camera, up, c16, f16, c9, f9 ) {
	for ( let i = 0; i < n; i ++ ) {
		const object = objs[ i ];
		const modelViewMatrix = mvBoth( object );
		modelViewMatrix.multiplyMatrices( camera.matrixWorldInverse, worldOf( object ) );
		mvNormal.getNormalMatrix( modelViewMatrix );
		mvSync( object ); up( mvCurrent, c16, f16 ); up( nmCurrent, c9, f9 );
	}
}
export function drawRust( objs, list, n, camera, up, c16, f16, c9, f9 ) {
	for ( let i = 0; i < n; ) {
		const end = mvRun( list, i, n, camera, null );
		for ( let k = i; k < end; k ++ ) { const object = objs[ k ]; mvPublish( object ); mvSync( object ); up( mvCurrent, c16, f16 ); up( nmCurrent, c9, f9 ); }
		i = end;
	}
}
export function drawShadow( objs, n, light, cap, up, c16, f16, c9, f9 ) {
	for ( let i = 0; i < n; i += cap ) {
		const c = Math.min( cap, n - i ), q = objs.slice( i, i + c );
		mvShadowFlush( q, c, light );
		for ( let k = 0; k < c; k ++ ) { const object = q[ k ]; mvPublishShadow( object ); mvSync( object ); up( mvCurrent, c16, f16 ); up( nmCurrent, c9, f9 ); }
	}
}` : `
import { mvPublish, mvPublishShadow, mvRun, mvShadowFlush } from '${ root }/src/wasm/mv.js';
import { worldOf } from '${ root }/src/wasm/slab.js';
export function drawJS( objs, n, camera, up, c16, f16, c9, f9 ) {
	for ( let i = 0; i < n; i ++ ) {
		const object = objs[ i ];
		object.modelViewMatrix.multiplyMatrices( camera.matrixWorldInverse, worldOf( object ) );
		object.normalMatrix.getNormalMatrix( object.modelViewMatrix );
		up( object.modelViewMatrix, c16, f16 ); up( object.normalMatrix, c9, f9 );
	}
}
export function drawRust( objs, list, n, camera, up, c16, f16, c9, f9 ) {
	for ( let i = 0; i < n; ) {
		const end = mvRun( list, i, n, camera, null );
		for ( let k = i; k < end; k ++ ) { const object = objs[ k ]; mvPublish( object ); up( object.modelViewMatrix, c16, f16 ); up( object.normalMatrix, c9, f9 ); }
		i = end;
	}
}
export function drawShadow( objs, n, light, cap, up, c16, f16, c9, f9 ) {
	for ( let i = 0; i < n; i += cap ) {
		const c = Math.min( cap, n - i ), q = objs.slice( i, i + c );
		mvShadowFlush( q, c, light );
		for ( let k = 0; k < c; k ++ ) { const object = q[ k ]; mvPublishShadow( object ); up( object.modelViewMatrix, c16, f16 ); up( object.normalMatrix, c9, f9 ); }
	}
}`;
	const f = path.join( tmp, ( s4 ? 's4' : 'ref' ) + '-' + path.basename( root ) + '.mjs' );
	fs.writeFileSync( f, src );
	return import( f );

}

async function load( root ) {

	const T = await import( root + '/src/Three.js' );
	const MV = await import( root + '/src/wasm/mv.js' );
	const { worldOf } = await import( root + '/src/wasm/slab.js' );
	const S4 = typeof MV.mvR === 'function';
	const t = { T, MV, worldOf, S4,
		mvRead: S4 ? MV.mvR : o => o.modelViewMatrix, nmRead: S4 ? MV.nmR : o => o.normalMatrix,
		mvWrite: S4 ? MV.mvW : o => o.modelViewMatrix, nmWrite: S4 ? MV.nmW : o => o.normalMatrix };
	const geo = new T.BoxGeometry(), mat = new T.MeshBasicMaterial();
	t.geo = geo; t.mat = mat;
	const scene = new T.Scene(), objs = [];
	for ( let i = 0; i < n; i ++ ) { const m = new T.Mesh( geo, mat ); m.position.set( ( i % 100 ) - 50, ( i / 100 | 0 ) - 50, - 20 - i % 7 ); m.rotation.set( i, i * 0.5, 0 ); scene.add( m ); objs.push( m ); }
	t.camera = new T.PerspectiveCamera( 50, 1.5, 0.1, 1000 );
	t.light = new T.OrthographicCamera( - 60, 60, 60, - 60, 0.1, 200 );
	t.light.position.set( 10, 50, 10 ); t.light.lookAt( 0, 0, - 20 );
	scene.updateMatrixWorld(); t.light.updateMatrixWorld();
	t.objs = objs; t.list = objs.map( object => ( { object, material: mat } ) );
	MV.mvOff( 'mv-main' );
	t.L = await loopModule( root, typeof MV.mvSync === 'function' );
	t.c16 = new Array( 16 ).fill( 0 ); t.f16 = new Float32Array( 16 ); t.c9 = new Array( 9 ).fill( 0 ); t.f9 = new Float32Array( 9 );
	return t;

}

function upload( m, cache, f32 ) {

	const e = m.elements;
	let eq = true;
	for ( let i = 0, l = e.length; i < l; i ++ ) if ( cache[ i ] !== e[ i ] ) { eq = false; break; }
	if ( eq ) return;
	f32.set( e ); sink += f32[ 0 ];
	for ( let i = 0, l = e.length; i < l; i ++ ) cache[ i ] = e[ i ];

}

const cases = {
	construct( t ) { const keep = []; for ( let i = 0; i < n; i ++ ) keep.push( new t.T.Mesh( t.geo, t.mat ) ); sink += keep.length; },
	construct3d( t ) { const keep = [], parent = new t.T.Object3D(); for ( let i = 0; i < n; i ++ ) { const o = new t.T.Object3D(); o.position.x = i; parent.add( o ); keep.push( o ); } parent.updateMatrixWorld(); sink += keep.length; },
	drawJS( t, r ) {

		t.camera.position.set( r * 0.01, 0, 5 ); t.camera.updateMatrixWorld();
		t.L.drawJS( t.objs, n, t.camera, upload, t.c16, t.f16, t.c9, t.f9 );

	},
	drawRust( t, r ) {

		t.camera.position.set( r * 0.01, 0, 5 ); t.camera.updateMatrixWorld();
		t.L.drawRust( t.objs, t.list, n, t.camera, upload, t.c16, t.f16, t.c9, t.f9 );

	},
	drawShadow( t, r ) {

		t.light.position.x = 10 + r * 0.01; t.light.updateMatrixWorld();
		t.L.drawShadow( t.objs, n, t.light, t.MV.MV_SHADOW_CAP, upload, t.c16, t.f16, t.c9, t.f9 );

	}
};

const ta = await load( A ), tb = await load( B );
const out = {};
for ( const c of C.split( ',' ) ) {

	const fa = [], fb = [], ratios = [];
	for ( let r = 0; r < reps + 5; r ++ ) {

		const order = r & 1 ? [ tb, ta ] : [ ta, tb ], ns = new Map();
		for ( const t of order ) { const t0 = now(); cases[ c ]( t, r ); ns.set( t, Number( now() - t0 ) / n ); }
		if ( r < 5 ) continue;
		fa.push( ns.get( ta ) ); fb.push( ns.get( tb ) ); ratios.push( ns.get( tb ) / ns.get( ta ) );

	}

	const rs = [ ...ratios ].sort( ( x, y ) => x - y ), lo = rs[ Math.floor( rs.length * 0.25 ) ], hi = rs[ Math.floor( rs.length * 0.75 ) ];
	out[ c ] = { a: med( fa ), b: med( fb ), ratio: med( ratios ), q1: lo, q3: hi };
	console.log( `${ c.padEnd( 12 ) } A ${ med( fa ).toFixed( 1 ) } ns  B ${ med( fb ).toFixed( 1 ) } ns  B/A x${ med( ratios ).toFixed( 3 ) } (quartiles ${ lo.toFixed( 3 ) }..${ hi.toFixed( 3 ) })` );

}
fs.rmSync( tmp, { recursive: true } );
console.log( JSON.stringify( { A, B, reps, n, load: ( await import( 'os' ) ).loadavg(), out, sink: sink !== 0 } ) );
