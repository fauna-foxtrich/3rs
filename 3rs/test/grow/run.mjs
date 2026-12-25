// Grow and shrink: play.mjs on pristine three (3rs/stock.mjs; STOCK_TREE) and on this tree, compared line for line: every frame's GL calls
// and every object's world and model-view matrices after it. No browser.   node 3rs/test/grow/run.mjs   Exit 1 on a difference.
// env TREE: the tree to compare (default this one; 3rs/test/cull/mutate-kinds.mjs gives its mutated copy).
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pristine } from '../../stock.mjs';
const here = path.dirname( fileURLToPath( import.meta.url ) ), tree = process.env.TREE || path.resolve( here, '../../..' );
const play = dir => execFileSync( process.execPath, [ '--js-float16array', path.join( here, 'play.mjs' ), dir ], { encoding: 'utf8', maxBuffer: 1 << 26 } ).trim().split( '\n' );
const a = play( pristine() ), b = play( tree );
let bad = 0;
for ( let i = 0; i < Math.max( a.length, b.length ); i ++ ) if ( a[ i ] !== b[ i ] ) { if ( bad ++ < 10 ) console.log( `stock: ${ a[ i ] }\nours:  ${ b[ i ] }` ); }
const threw = b.filter( l => l.includes( ' threw ' ) );
console.log( `grow: ${ a.length } frames compared, ${ bad } different${ threw.length ? ', threw: ' + threw.join( '; ' ) : '' }` );
process.exit( bad ? 1 : 0 );
