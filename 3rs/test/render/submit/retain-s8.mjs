// node --expose-gc 3rs/test/render/submit/retain-s8.mjs <first-touch dir> <tree>: things a renderer drew, then dropped without
// dispose(): what is still alive after gc, and how many geometry slots are taken? Run it on stock too: the counts must be equal.
// <first-touch dir> holds gl.mjs, the fake context of 3rs/test/first-touch.
import { pathToFileURL } from 'node:url'; import path from 'node:path';
const [ ft, tree ] = process.argv.slice( 2 ), u = f => pathToFileURL( path.resolve( f ) ).href;
globalThis.__3RS = { alwaysWasm: true, submitDecline: false };
const { makeGL, makeCanvas } = await import( u( ft + '/gl.mjs' ) ), T = await import( u( tree + '/src/Three.js' ) );
const log = [], canvas = makeCanvas(), r = new T.WebGLRenderer( { canvas, context: makeGL( log, canvas ) } );
const N = 300, cam = new T.PerspectiveCamera( 60, 1, 0.1, 100 ); cam.position.z = 10;
const refs = { mesh: [], geometry: [], position: [], index: [], replaced: [], 'replaced, geometry kept': [] };
const kept = [], keepScene = new T.Scene(), mats = [ new T.MeshBasicMaterial(), new T.MeshLambertMaterial() ];
const space = () => { const s = B && B.space; return s ? s.live : - 1; };
let B = null; try { B = ( await import( u( tree + '/src/wasm/render.js' ) ) ).G; } catch ( e ) {}
( () => {
	const s = new T.Scene();
	for ( let i = 0; i < N; i ++ ) { const g = new T.BoxGeometry(), m = new T.Mesh( g, mats[ i & 1 ] ); m.position.x = i % 5; s.add( m ); refs.mesh.push( new WeakRef( m ) ); refs.geometry.push( new WeakRef( g ) ); refs.position.push( new WeakRef( g.attributes.position ) ); refs.index.push( new WeakRef( g.index ) ); }
	for ( let i = 0; i < N; i ++ ) { const g = new T.BoxGeometry(), m = new T.Mesh( g, mats[ i & 1 ] ); keepScene.add( m ); kept.push( m ); }
	r.render( s, cam ); r.render( s, cam ); r.render( keepScene, cam );
	for ( const m of s.children ) { refs.replaced.push( new WeakRef( m.geometry.attributes.normal ) ); m.geometry.setAttribute( 'normal', m.geometry.attributes.normal.clone() ); }
	for ( const m of kept ) { refs[ 'replaced, geometry kept' ].push( new WeakRef( m.geometry.attributes.position ) ); m.geometry.setAttribute( 'position', m.geometry.attributes.position.clone() ); }
	r.render( s, cam ); r.render( keepScene, cam );
	for ( const m of [ ...s.children ] ) s.remove( m );
	r.render( s, cam );
} )();
const l0 = space();
for ( let j = 0; j < 6; j ++ ) { await new Promise( f => setTimeout( f, 30 ) ); globalThis.gc(); r.render( keepScene, cam ); log.length = 0; }
console.log( Object.entries( refs ).map( ( [ k, a ] ) => `${k} ${a.filter( x => x.deref() !== undefined ).length}` ).join( ', ' ), `of ${N}; geometry slots ${l0} -> ${space()}`, JSON.stringify( globalThis.__3RS.bindStats || {} ) );
process.exit( 0 );
