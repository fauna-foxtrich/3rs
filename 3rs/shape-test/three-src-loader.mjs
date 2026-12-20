// node --import ./3rs/shape-test/three-src-loader.mjs <script>: resolves the bare specifier 'three'
// to this tree's src/Three.js, so 3rs/oracle/verify.mjs replays its fixtures against this branch.
import { register } from 'node:module';
register( 'data:text/javascript,' + encodeURIComponent( `
export async function resolve( specifier, context, next ) {
	if ( specifier === 'three' ) return { url: new URL( '../../src/Three.js', ${JSON.stringify( import.meta.url )} ).href, shortCircuit: true };
	return next( specifier, context );
}` ) );
