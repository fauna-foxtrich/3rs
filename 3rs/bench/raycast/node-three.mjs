// node --import ./3rs/bench/raycast/node-three.mjs <script>: resolves the bare specifier "three" to this
// worktree's src/Three.js, and forces the raycast organ on for every mesh size (RC_MIN to override).
import { register } from 'node:module';
globalThis.__3RS = { raycastMinTriangles: Number( process.env.RC_MIN || 0 ) };
if ( process.env.RC_OFF ) globalThis.__3RS.off = [ 'raycast' ];
register( 'data:text/javascript,' + encodeURIComponent( `
const target = ${JSON.stringify( new URL( '../../../src/Three.js', import.meta.url ).href )};
export function resolve( s, c, next ) { return s === 'three' ? { url: target, shortCircuit: true } : next( s, c ); }
` ) );
if ( process.env.RC_STATS ) {

	const organ = await import( new URL( '../../../src/wasm/raycast.js', import.meta.url ).href );
	process.on( 'exit', () => process.stderr.write( 'raycast organ: ' + JSON.stringify( organ.raycastStats() ) + '\n' ) );

}
