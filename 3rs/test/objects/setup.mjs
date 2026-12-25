// What cases.mjs needs: T, the three.js under test (argv[2]); U, a second copy of three.js loaded beside it (argv[3]: a tree;
// the same tree gives a second instance of the same files, as a plugin with a bundled three does); a renderer over the
// recording WebGL2 stand-in of the first-touch test.
import path from 'node:path';
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';
import { makeGL } from '../first-touch/gl.mjs';

const hook = `export async function resolve( spec, ctx, next ) {
	const r = await next( spec, ctx );
	if ( ctx.parentURL && ctx.parentURL.includes( 'copy=2' ) && r.url.startsWith( 'file:' ) ) { const u = new URL( r.url ); u.searchParams.set( 'copy', '2' ); r.url = u.href; }
	return r;
}`;
register( 'data:text/javascript,' + encodeURIComponent( hook ) );
globalThis.__3RS = process.env.SHIPPED ? { smallScenes: true } : { alwaysWasm: true }; // run.mjs plays both; as shipped all through, stock's own code would do most scenes this small ( TINY in cull.js )
await import( '../../gate/pages/kernel-calls.js' ); // before three: counts the calls into wasm
const load = ( tree, q ) => import( pathToFileURL( path.join( tree, 'src/Three.js' ) ).href + q );
globalThis.self ??= globalThis;

const warn = console.warn; console.warn = ( ...a ) => String( a[ 0 ] ).includes( 'Multiple instances' ) || warn( ...a );
export const T = await load( process.argv[ 2 ], '' );
export const U = process.argv[ 3 ] === '-' ? null : await load( process.argv[ 3 ], '?copy=2' );

export function renderer( opts = {}, L = T ) {

	const log = [], canvas = { width: 320, height: 200, clientWidth: 320, clientHeight: 200, style: {}, getContext() { return null; }, addEventListener() {}, removeEventListener() {} };
	const gl = makeGL( log, canvas );
	const r = new L.WebGLRenderer( { canvas, context: gl, ...opts } );
	return { r, log, gl };

}
