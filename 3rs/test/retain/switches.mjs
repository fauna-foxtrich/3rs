// An app that gives an object one of two arrays it keeps ( object.children = listA, next listB ), again and again: does it stay as fast, does
// anything grow, and does anything stay behind after a pass in which user code threw?   node --expose-gc switches.mjs <tree>   ( run.mjs plays it )
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fakeGL } from './gl.mjs';

globalThis.self ??= globalThis;
globalThis.requestAnimationFrame ??= () => 0; globalThis.cancelAnimationFrame ??= () => 0;
globalThis.__3RS = { alwaysWasm: true };
const at = f => import( pathToFileURL( path.resolve( process.argv[ 2 ], f ) ).href );
const T = await at( 'src/Three.js' ), slab = await at( 'src/wasm/slab.js' );
let bad = 0;
const say = ( ok, l ) => { if ( ! ok ) bad ++; console.log( `${ok ? 'PASS' : 'FAIL'} switches: ${l}` ); };
const heap = async () => { for ( let i = 0; i < 4; i ++ ) { globalThis.gc(); await new Promise( f => setTimeout( f, 0 ) ); } return process.memoryUsage().heapUsed; };

function world() {

	const scene = new T.Scene(), group = new T.Group(), child = new T.Mesh( new T.BoxGeometry(), new T.MeshBasicMaterial() ), lists = [ 0, 1 ].map( () => { const l = []; for ( let i = 0; i < 3; i ++ ) { const m = new T.Mesh( child.geometry, child.material ); m.parent = group; l.push( m ); } return l; } );
	scene.add( new T.Mesh(), group, child );
	const gl = fakeGL( () => {} ), r = new T.WebGLRenderer( { canvas: gl.canvas, context: gl } ), camera = new T.PerspectiveCamera(); camera.position.z = 9;
	return { scene, group, child, lists, frame: () => r.render( scene, camera ), r };

}

// n steps in ten parts: the last part against the second ( the fastest of its slices, so that a busy machine does not matter )
async function flat( name, n, step ) {

	const w = world(), time = []; w.frame(); for ( let i = 0; i < 200; i ++ ) step( w, i );
	const m0 = await heap(), t0 = performance.now();
	for ( let p = 0; p < 10; p ++ ) {

		let best = Infinity;
		for ( let s = 0; s < 10; s ++ ) { const t = performance.now(); for ( let i = 0; i < n / 100; i ++ ) step( w, i ); best = Math.min( best, performance.now() - t ); }
		time.push( best );
		if ( performance.now() - t0 > 20000 ) break;

	}

	const grown = ( await heap() ) - m0, slower = time.at( - 1 ) / Math.max( time[ 1 ] || time[ 0 ], 0.02 );
	say( time.length === 10 && slower < 3 && grown < 1e6, `${n} ${name}: ${time.length * 10}% done in ${( performance.now() - t0 ).toFixed( 0 )} ms, the last tenth ${slower.toFixed( 1 )} times the second, heap ${( grown / 1024 ).toFixed( 0 )} KiB more` );
	return w;

}

await flat( 'switches', 100000, ( w, i ) => { w.group.children = w.lists[ i & 1 ]; } );
await flat( 'switches with a render between', 5000, ( w, i ) => { w.group.children = w.lists[ i & 1 ]; w.frame(); } );
await flat( 'switches in passes, a hundred in each', 100000, ( w, i ) => {

	w.group.children = w.lists[ i & 1 ]; // ( by itself, for the first of each hundred )
	if ( i % 100 === 0 ) { w.child.updateMatrixWorld = () => { for ( let k = 0; k < 100; k ++ ) w.group.children = w.lists[ k & 1 ]; }; w.scene.updateMatrixWorld(); }

} );
const w = await flat( 'switches, the pass throwing each time', 5000, ( w, i ) => {

	w.child.updateMatrixWorld = () => { w.group.children = w.lists[ i & 1 ]; throw new Error( 'mine' ); };
	try { w.scene.updateMatrixWorld(); } catch ( e ) { if ( e.message !== 'mine' ) throw e; }

} );
let records = 0, busy = 0;
for ( let c = w.scene[ slab.kOrder ]; c; c = c.prev ) { records ++; busy += c.busy; }
say( records === 1 && busy === 0 && slab.pass.depth === 0, `after passes that threw: ${records} order kept, ${busy} marked as in use, ${slab.pass.depth} passes under way` );
w.child.onBeforeRender = () => { throw new Error( 'mine' ); }; w.child.updateMatrixWorld = T.Object3D.prototype.updateMatrixWorld;
for ( const k of [ 'onBeforeRender', 'intersectsFrustum' ] ) { w.child[ k ] = () => { throw new Error( 'mine' ); }; try { w.frame(); } catch { /* as meant */ } delete w.child[ k ]; }
new T.Raycaster().intersectObject( w.scene ); w.child.raycast = () => { throw new Error( 'mine' ); }; try { new T.Raycaster().intersectObject( w.scene ); } catch { /* as meant */ }
say( slab.pass.depth === 0, `after renders and rays that threw: ${slab.pass.depth} passes under way` );
process.exit( bad > 0 ? 1 : 0 );
