// After the tree changed and the event loop turned, 3rs has let go of its order and its visibility cache (slab.js dropLapsed):
// is the next frame still r187's?   node after.mjs <tree> <r187>
// Seeded edits (remove, add, regroup, swap a material or geometry, clear and refill, a matrix update without a render), then
// sometimes a turn, then a frame with two shadow maps; every GL call with its numbers and the lists must be the same.
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const trees = [ process.argv[ 3 ], process.argv[ 2 ] ], T = [];
if ( globalThis.self === undefined ) globalThis.self = globalThis;
globalThis.requestAnimationFrame = globalThis.requestAnimationFrame || ( () => 0 );
globalThis.cancelAnimationFrame = globalThis.cancelAnimationFrame || ( () => 0 );
globalThis.__3RS = process.env.SHIPPED ? { smallScenes: true } : { alwaysWasm: true }; // run.mjs plays both; as shipped all through, stock's own code would do most scenes this small ( TINY in cull.js )
await import( '../../gate/pages/kernel-calls.js' ); // before three: counts the calls into wasm
for ( const t of trees ) T.push( await import( pathToFileURL( path.resolve( t, 'src/Three.js' ) ).href ) );
const { fakeGL } = await import( './gl.mjs' );

const plain = v => ArrayBuffer.isView( v ) || Array.isArray( v ) ? Array.from( v ).join( ' ' ) : ( typeof v === 'object' && v !== null ? ( v.name || 'o' ) : String( v ) );

async function play( T, seed ) {

	let x = seed; const rnd = () => ( x = Math.imul( x ^ x >>> 15, 0x2c1b3c6d ) + 0x9e3779b9 | 0, ( x >>> 0 ) / 4294967296 ), int = n => Math.floor( rnd() * n ), pick = a => a[ int( a.length ) ];
	const log = [], gl = fakeGL( ( n, a ) => {

		if ( n.startsWith( 'uniform' ) && a.length > 3 ) { const at = a[ 3 ] || 0; a = [ a[ 0 ], a[ 1 ], a[ 2 ].slice( at, a[ 4 ] ? at + a[ 4 ] : undefined ) ]; } // WebGL2's srcOffset, srcLength
		if ( /^(draw|useProgram|uniform|bindBuffer|bufferData|bufferSub|enable|disable|frontFace|clear)/.test( n ) ) log.push( n + ' ' + a.map( plain ).join( ',' ) );

	} );
	const r = new T.WebGLRenderer( { canvas: gl.canvas, context: gl } ); r.shadowMap.enabled = true;
	const scene = new T.Scene(), camera = new T.PerspectiveCamera( 60, 1, 0.1, 100 ), sun = new T.DirectionalLight(), lamp = new T.PointLight();
	camera.position.z = 14; sun.position.set( 3, 6, 9 ); lamp.position.set( 1, 2, 6 ); sun.castShadow = lamp.castShadow = true;
	const G = [ new T.BoxGeometry(), new T.PlaneGeometry(), new T.BoxGeometry( 2, 1, 1 ) ];
	const M = [ new T.MeshStandardMaterial(), new T.MeshBasicMaterial( { transparent: true } ), new T.MeshLambertMaterial( { side: T.DoubleSide } ) ];
	const lists = [ [ 0, 1, 2, 0, 1, 2 ], [ 2, 2, 0, 1, 0, 1 ] ].map( l => l.map( j => M[ j ] ) ), pool = [], groups = [ scene ];
	for ( let i = 0; i < 30; i ++ ) {

		const k = int( 8 );
		let o;
		if ( k === 0 ) o = new T.Sprite();
		else if ( k === 1 ) o = new T.Mesh( G[ 0 ], lists[ 0 ] );
		else if ( k === 2 ) { o = new T.LOD(); o.addLevel( new T.Mesh( pick( G ), pick( M ) ), 0 ); o.addLevel( new T.Mesh( pick( G ), pick( M ) ), 14 ); }
		else o = new T.Mesh( pick( G ), pick( M ) );
		o.position.set( rnd() * 24 - 12, rnd() * 12 - 6, rnd() * 10 - 5 ); o.castShadow = rnd() < 0.7; o.receiveShadow = rnd() < 0.5;
		o.name = 'n' + i; pool.push( o );

	}

	for ( let i = 0; i < 3; i ++ ) { const g = new T.Group(); groups.push( g ); scene.add( g ); }
	scene.add( sun, lamp );
	for ( const o of pool ) pick( groups ).add( o );

	for ( let f = 0; f < 12; f ++ ) {

		for ( let j = int( 4 ); j >= 0; j -- ) {

			const o = pick( pool ), k = int( 9 );
			if ( k === 0 ) o.removeFromParent();
			else if ( k === 1 ) pick( groups ).add( o );
			else if ( ( k === 2 || k > 6 ) && o.isMesh ) o.material = o.geometry !== G[ 1 ] && rnd() < 0.5 ? pick( lists ) : pick( M );
			else if ( k === 3 && o.isMesh ) o.geometry = pick( G );
			else if ( k === 4 ) { const g = pick( groups ); if ( g !== scene ) { g.clear(); if ( rnd() < 0.5 ) g.add( o ); } }
			else if ( k === 5 ) scene.updateMatrixWorld();
			else o.position.x += 1;
			if ( rnd() < 0.4 ) await null;

		}

		if ( rnd() < 0.7 ) await new Promise( r => setTimeout( r, 0 ) );
		r.render( scene, camera );
		log.push( 'frame ' + f );

	}

	// one record slot after another, and material lists, which have none, in turn at the same position
	const last = new T.Mesh( G[ 0 ] ); scene.add( last );
	for ( const m of [ M[ 0 ], lists[ 0 ], lists[ 1 ], M[ 2 ], lists[ 1 ], lists[ 0 ], M[ 1 ] ] ) { last.material = m; r.render( scene, camera ); }

	return log;

}

let bad = 0, calls = 0;
const seeds = 60;
for ( let s = 1; s <= seeds; s ++ ) {

	const a = await play( T[ 0 ], s * 7919 ), b = await play( T[ 1 ], s * 7919 );
	calls += a.length;
	const at = a.findIndex( ( l, j ) => l !== b[ j ] );
	if ( at >= 0 || a.length !== b.length ) { if ( bad ++ < 3 ) console.log( `FAIL after, seed ${s}: call ${at} of ${a.length} / ${b.length}\n  r187 ${a[ at ]}\n  3rs  ${b[ at ]}` ); }

}

console.log( `${bad === 0 ? 'PASS' : 'FAIL'} after: ${seeds} programs, ${calls} GL calls compared; ${bad} differ from r187` );
const idle = globalThis.__kernelCalls.idle( globalThis.__kernelCalls.take(), [ 'seam', 'cull', 'submit', 'shadow' ] );
if ( idle !== '' ) console.log( 'FAIL after: ' + idle );
process.exit( bad === 0 && idle === '' ? 0 : 1 );
