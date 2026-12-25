// node ran.mjs rows.jsonl [tree]: did our kernels run in the measured frames of every page? Prints handled / declined per
// frame for each organ and exits 1 if one that has work in a scene did none in any page. The pages wrap nothing of three's.
import fs from 'node:fs';
const tree = process.argv[ 3 ] || 'trunk';
const rows = fs.readFileSync( process.argv[ 2 ], 'utf8' ).trim().split( '\n' ).map( l => JSON.parse( l ) );
// submit declines lists in which every mesh has its own material (render-s5.md), and skinned and morphed meshes, so nothing is asked of it there
// TINY 24 (cull.js, release 11): scenes of 24 nodes or fewer are three's on purpose; bloom:1 is one
const needs = s => s === 'bloom:1' && ! /^r10/.test( tree ) ? [ 'matrix', 'anim' ] : [ 'matrix', 'cull', ...( /^(unique|skin|morph)/.test( s ) ? [] : [ 'submit' ] ), ...( /shadow|^multi/.test( s ) ? [ 'shadow' ] : [] ), ...( /^(gltf|mixers|skin|bloom|morph)/.test( s ) ? [ 'anim' ] : [] ) ];
let bad = 0;
if ( rows.some( r => /^(r18|stock)/.test( r.tree ) && Object.keys( r.ran ).length > 0 ) ) { console.log( 'a stock tree has our kernels in it' ); bad ++; }
console.log( 'kernels per frame: handled (least of the pages) / declined (most), fast: draws replayed from a plan' );
for ( const s of new Set( rows.map( r => r.scene ) ) ) {

	const R = rows.filter( r => r.scene === s && r.tree === tree ), min = ( k, i ) => Math.min( ...R.map( r => r.ran[ k ][ i ] ) ), max = ( k, i ) => Math.max( ...R.map( r => r.ran[ k ][ i ] ) );
	if ( R.length === 0 ) { bad ++; console.log( s, 'no page' ); continue; }
	const none = needs( s ).filter( k => ! ( min( k, 0 ) > 0 ) );
	if ( none.length ) bad ++;
	const calls = new Set( rows.filter( r => r.scene === s ).map( r => r.calls ) );
	console.log( s.padEnd( 28 ), Object.keys( R[ 0 ].ran ).map( k => `${k} ${+ min( k, 0 ).toFixed( 1 )}/${+ max( k, 1 ).toFixed( 1 )}` + ( min( k, 2 ) ? ` ${k === 'cull' ? 'by three' : 'fast'} ${+ min( k, 2 ).toFixed( 0 )}` : '' ) ).join( ', ' ), none.length ? 'DID NOT RUN: ' + none : 'ok', calls.size > 1 ? 'DRAW CALLS DIFFER ' + [ ...calls ] : '' );

}
process.exit( bad ? 1 : 0 );
