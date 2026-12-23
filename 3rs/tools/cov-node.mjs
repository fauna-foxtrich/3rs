// Runs the gate's coverage workload (3rs/gate/pages/coverage.js) in Node, for diagnosis: prints each organ's
// { handled, declined } and, where an organ keeps them, its decline reasons. The render steps need a DOM and are
// reported as errors here; the gate itself runs the page in Chrome.
//   node 3rs/tools/cov-node.mjs [tree] [--real]   (--real: 3rs/tools/cov-real.js, the example-shaped workload, instead)
// The tree's own modules are read, so run each workload in its own process (counters are per process).
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const args = process.argv.slice( 2 ), real = args.includes( '--real' );
const tree = path.resolve( args.find( a => ! a.startsWith( '--' ) ) || '.' ) + '/';
const t = pathToFileURL( tree ).href;
const names = { raycast: 'src/wasm/raycast.js', anim: 'src/wasm/anim.js', parse: 'examples/jsm/wasm/parse.js' };
const modules = Object.fromEntries( Object.entries( names ).map( ( [ k, f ] ) => [ k, t + f ] ) );
const { run } = await import( real ? pathToFileURL( path.resolve( import.meta.dirname, 'cov-real.js' ) ).href : t + '3rs/gate/pages/coverage.js' );
const res = await run( t, modules );
for ( const [ k, c ] of Object.entries( res.organs ) ) {
	const share = c ? ( 100 * c.handled / ( c.handled + c.declined ) ).toFixed( 1 ) : '-';
	console.log( k.padEnd( 8 ), JSON.stringify( c ), share + '%' );
	const m = await import( modules[ k ] );
	if ( m.declineReasons ) console.log( '   reasons', JSON.stringify( m.declineReasons ) );
}
console.log( 'errors', res.errors.map( e => e.slice( 0, 80 ) ) );
