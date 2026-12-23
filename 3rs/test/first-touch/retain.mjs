// node --expose-gc 3rs/test/first-touch/retain.mjs [tree]: are meshes collected when their material or geometry leads back
// to them? r187: always. 3rs: not yet (3rs/reports/first-touch.md, L1). Exit 1 while any way keeps them alive.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const tree = path.resolve( process.argv[ 2 ] || fileURLToPath( new URL( '../../..', import.meta.url ) ) );
const T = await import( pathToFileURL( path.join( tree, 'src/Three.js' ) ).href );
const ways = {
	'none': () => {},
	'material.onBeforeCompile': o => { o.material.onBeforeCompile = s => { o.userData.shader = s; }; },
	'material.userData': o => { o.material.userData.owner = o; },
	'geometry.userData': o => { o.geometry.userData.owner = o; },
	'dispose listener': o => { o.material.addEventListener( 'dispose', () => o.removeFromParent() ); },
	'class of its own': ( o, C ) => new C( o.geometry, o.material )
};
let bad = 0;
for ( const [ name, f ] of Object.entries( ways ) ) {

	const refs = [];
	( () => { for ( let i = 0; i < 200; i ++ ) { const s = new T.Scene(), o = new T.Mesh( new T.BoxGeometry(), new T.MeshBasicMaterial() ); s.add( o ); f( o, class extends T.Mesh {} ); s.updateMatrixWorld(); refs.push( new WeakRef( o ) ); } } )();
	for ( let j = 0; j < 5; j ++ ) { await new Promise( r => setTimeout( r, 20 ) ); globalThis.gc(); }
	const n = refs.filter( r => r.deref() !== undefined ).length;
	if ( n > 2 ) bad ++;
	console.log( `${name.padEnd( 26 )} ${n} of 200 still alive` );

}

process.exit( bad > 0 ? 1 : 0 );
