// Plays one command-line test (parent[ id ]: { file, argv, env, out, done }) in this document. See node-shim.js.
const job = window.__job = parent[ location.search.slice( 1 ) ]; globalThis.__runNode = job.runNode;
const text = a => a.map( x => typeof x === 'string' ? x : x instanceof Error ? x.stack : typeof x === 'object' ? JSON.stringify( x ) : String( x ) ).join( ' ' );
class Exit extends Error {}
let over = false;
const end = ( code, error ) => { if ( over ) return; over = true; job.done( { code, error } ); };
globalThis.process = { argv: [ 'node', job.file, ...job.argv ], env: { STOCK_TREE: '/@stock', ...job.env }, execPath: 'node', execArgv: [], pid: 0, platform: 'page', version: 'page', exitCode: 0,
	exit( code ) { end( code === undefined ? process.exitCode : code ); throw new Exit( 'exit' ); }, stdout: { write: s => { job.out( String( s ) ); return true; } }, stderr: { write: s => job.out( String( s ) ) }, on() {}, memoryUsage: () => ( { rss: 0, heapUsed: 0 } ) };
globalThis.Buffer = { concat: l => ( { toString: () => l.join( '' ) } ) };
globalThis.setImmediate = f => setTimeout( f, 0 );
globalThis.SharedArrayBuffer ??= ArrayBuffer;
console.log = ( ...a ) => job.out( text( a ) + '\n' );
const wrong = e => { if ( ! ( e instanceof Exit ) ) end( 99, String( e && e.message ) + '\n' + String( e && e.stack ) ); };
addEventListener( 'error', e => { wrong( e.error || e ); } ); addEventListener( 'unhandledrejection', e => { wrong( e.reason ); e.preventDefault(); } );
import( job.file ).then( () => end( process.exitCode ), wrong );
