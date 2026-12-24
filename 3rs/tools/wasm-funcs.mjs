// node 3rs/tools/wasm-funcs.mjs <file.wasm>   code size of each exported function (shared helpers show as "-")
import fs from 'node:fs';
const b = fs.readFileSync( process.argv[ 2 ] ); let p = 8, imports = 0; const names = {}, sizes = [];
const u = () => { let r = 0, s = 0, x; do { x = b[ p ++ ]; r += ( x & 127 ) * 2 ** s; s += 7; } while ( x & 128 ); return r; };
const str = () => { const n = u(); p += n; return b.toString( 'utf8', p - n, p ); };
while ( p < b.length ) {

	const id = b[ p ++ ], n = u(), end = p + n;
	if ( id === 2 ) for ( let c = u(); c > 0; c -- ) { str(); str(); const k = b[ p ++ ]; if ( k === 0 ) { u(); imports ++; } else if ( k === 2 ) { const f = u(); u(); if ( f & 1 ) u(); } else throw new Error( 'import kind ' + k ); }
	if ( id === 7 ) for ( let c = u(); c > 0; c -- ) { const s = str(), k = b[ p ++ ], i = u(); if ( k === 0 ) names[ i ] = s; }
	if ( id === 10 ) for ( let c = u(); c > 0; c -- ) { const z = u(); sizes.push( z ); p += z; }
	p = end;

}
sizes.map( ( z, i ) => [ z, names[ i + imports ] || '-' ] ).sort( ( a, c ) => c[ 0 ] - a[ 0 ] ).forEach( x => console.log( String( x[ 0 ] ).padStart( 6 ), x[ 1 ] ) );
