import { register } from 'node:module'; import { pathToFileURL } from 'node:url';
const u = pathToFileURL( process.argv[ 2 ] + '/src/Three.js' ).href;
register( 'data:text/javascript,' + encodeURIComponent( `export async function resolve( s, c, n ) { return s === 'three' ? { url: ${ JSON.stringify( u ) }, shortCircuit: true } : n( s, c ); }` ) );
