// What does it cost to compare the live children arrays with a cached order? Node, no edits to three needed.
// node ceiling.mjs [tree] ; us per check, median of 200, L2 flushed by a 24 MB walk before each check ("cold") or not ("warm")
import path from 'node:path';
const TREE = path.resolve( process.argv[ 2 ] || new URL( '../../..', import.meta.url ).pathname );
const T = await import( TREE + '/build/three.module.js' ).catch( () => import( TREE + '/src/Three.js' ) );
class Mine extends T.Mesh {} class Mine2 extends T.Group { constructor() { super(); this.x1 = 1; } }
const g = new T.BufferGeometry(), m = new T.MeshBasicMaterial();
const leaf = i => i % 3 === 0 ? new Mine( g, m ) : new T.Mesh( g, m );
function flat( n ) { const s = new T.Scene(); for ( let i = 0; i < n; i ++ ) s.add( leaf( i ) ); return s; }
function many( n ) { const s = new T.Scene(); for ( let i = 0; i < n / 5; i ++ ) { const a = i % 2 ? new Mine2() : new T.Group(); for ( let j = 0; j < 4; j ++ ) a.add( leaf( j ) ); s.add( a ); } return s; }
const list = s => { const o = [], par = []; s.traverse( x => { o.push( x ); if ( x.children.length > 0 ) par.push( x ); } ); return { o, par, arr: par.map( p => p.children ), snap: par.map( p => p.children.slice() ) }; };
// only objects that have children: read the object, its array, each element
function parents( L ) { const { par, arr, snap } = L; let bad = 0; for ( let j = 0; j < par.length; j ++ ) { const a = par[ j ].children, b = snap[ j ]; if ( a !== arr[ j ] || a.length !== b.length ) bad ++; for ( let i = 0; i < b.length; i ++ ) if ( a[ i ] !== b[ i ] ) bad ++; } return bad; }
// exact without help: leaves too ( leaf.children.push( x ) )
function all( L ) { let bad = parents( L ); const o = L.o; let n = 0; for ( let j = 0; j < o.length; j ++ ) n += o[ j ].children.length; return bad + n; }
// arrays only: an array user code never held cannot have been edited, one it holds is compared, the object is not touched
function held( L ) { const { arr, snap } = L; let bad = 0; for ( let j = 0; j < arr.length; j ++ ) { const a = arr[ j ], b = snap[ j ]; if ( a.length !== b.length ) bad ++; for ( let i = 0; i < b.length; i ++ ) if ( a[ i ] !== b[ i ] ) bad ++; } return bad; }
const junk = new Float64Array( 3 << 20 ); let sink = 0;
const flush = () => { for ( let i = 0; i < junk.length; i += 8 ) sink += junk[ i ] ++; };
const med = a => a.sort( ( x, y ) => x - y )[ a.length >> 1 ];
for ( const [ name, s ] of [ [ 'flat 10000', flat( 10000 ) ], [ 'flat 50000', flat( 50000 ) ], [ 'groups of 4, 10000', many( 10000 ) ], [ 'groups of 4, 50000', many( 50000 ) ] ] ) {

	const L = list( s ), row = [];
	for ( const f of [ parents, all, held ] ) for ( const cold of [ false, true ] ) { const t = []; for ( let r = 0; r < 200; r ++ ) { if ( cold ) flush(); const a = performance.now(); sink += f( L ); t.push( performance.now() - a ); } row.push( f.name + ( cold ? ' cold ' : ' warm ' ) + ( med( t ) * 1000 ).toFixed( 1 ) ); }
	console.log( name.padEnd( 20 ), row.join( ' | ' ) );

}
