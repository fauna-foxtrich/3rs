// Grow and shrink: play.mjs on pristine three (3rs/stock.mjs; STOCK_TREE) and on this tree, compared line for line: every frame's GL calls
// and every object's world and model-view matrices after it, in two modes (play.mjs). No browser.   node 3rs/test/grow/run.mjs
// Exit 1 on a difference, or when the plays reach cull's organ too few times to test it.
// env TREE: the tree to compare (default this one; 3rs/test/cull/mutate-kinds.mjs gives its mutated copy).
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pristine } from '../../stock.mjs';
const here = path.dirname( fileURLToPath( import.meta.url ) ), tree = process.env.TREE || path.resolve( here, '../../..' );
// the organ's crossings in each mode must not fall well under what they were when set ( 2026-12-24: wasm 163, shipped 41 ): a play
// that stops reaching the organ compares stock with stock
const FLOOR = { wasm: 145, shipped: 33 };
const play = ( dir, mode ) => { const r = spawnSync( process.execPath, [ '--js-float16array', path.join( here, 'play.mjs' ), dir, mode ], { encoding: 'utf8', maxBuffer: 1 << 26 } );
	if ( r.status !== 0 ) { console.log( r.stderr ); process.exit( 1 ); }
	return { lines: r.stdout.trim().split( '\n' ), crossings: Number( /CROSSINGS (\d+)/.exec( r.stderr )?.[ 1 ] ?? NaN ) }; };
let failed = 0;
for ( const mode of [ 'wasm', 'shipped' ] ) {
	const { lines: a } = play( pristine(), mode ), { lines: b, crossings } = play( tree, mode );
	let bad = 0;
	for ( let i = 0; i < Math.max( a.length, b.length ); i ++ ) if ( a[ i ] !== b[ i ] ) { if ( bad ++ < 10 ) console.log( `stock: ${ a[ i ] }\nours:  ${ b[ i ] }` ); }
	const threw = b.filter( l => l.includes( ' threw ' ) ), few = ! ( crossings >= FLOOR[ mode ] );
	console.log( `grow ${ mode }: ${ a.length } frames compared, ${ bad } different, ${ crossings } crossings into cull (floor ${ FLOOR[ mode ] })${ few ? ' TOO FEW' : '' }${ threw.length ? ', threw: ' + threw.join( '; ' ) : '' }` );
	if ( bad || few ) failed ++;
}
process.exit( failed ? 1 : 0 );
