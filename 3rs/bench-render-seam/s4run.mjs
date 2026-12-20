// Interleaves s4bench.mjs between two trees: for each case, ROUNDS rounds of (A process, B process) in alternating
// order; each process reports per-rep ns; the round's figure is the median rep. Ratio = B / A per round, then the
// median over rounds and its range.
//   node 3rs/bench-render-seam/s4run.mjs <tree A> <tree B> [rounds] [cases,...] [n]
import { execFileSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
const here = path.dirname( fileURLToPath( import.meta.url ) );
const [ A, B, R = '8', C = 'construct,construct3d,drawJS,drawRust,drawShadow', N = '10000' ] = process.argv.slice( 2 );
const med = a => { const s = [ ...a ].sort( ( x, y ) => x - y ); return ( s[ ( s.length - 1 ) >> 1 ] + s[ s.length >> 1 ] ) / 2; };
const one = ( t, c ) => med( JSON.parse( execFileSync( 'node', [ path.join( here, 's4bench.mjs' ), t, c, N ], { encoding: 'utf8' } ).trim().split( '\n' ).pop() ).ns );
const out = {};
for ( const c of C.split( ',' ) ) {

	const a = [], b = [];
	for ( let r = 0; r < + R; r ++ ) { if ( r & 1 ) { b.push( one( B, c ) ); a.push( one( A, c ) ); } else { a.push( one( A, c ) ); b.push( one( B, c ) ); } }
	const ratios = a.map( ( x, i ) => b[ i ] / x );
	out[ c ] = { a: med( a ), b: med( b ), ratio: med( ratios ), min: Math.min( ...ratios ), max: Math.max( ...ratios ) };
	console.log( `${ c.padEnd( 12 ) } A ${ med( a ).toFixed( 1 ) } ns  B ${ med( b ).toFixed( 1 ) } ns  B/A x${ med( ratios ).toFixed( 3 ) } (rounds ${ Math.min( ...ratios ).toFixed( 3 ) }..${ Math.max( ...ratios ).toFixed( 3 ) })` );

}
console.log( JSON.stringify( { A, B, rounds: + R, n: + N, load: ( await import( 'os' ) ).loadavg(), out } ) );
