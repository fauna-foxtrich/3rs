// node 3rs/bench-matrix/summarize.mjs [results.json] -- best (min) of per-run medians, ms; ratio vs stock
import fs from 'node:fs';
const r = JSON.parse( fs.readFileSync( process.argv[ 2 ] || new URL( './results.json', import.meta.url ) ) );
const names = Object.keys( r );
const get = ( run, path ) => path.reduce( ( o, k ) => o[ k ], run );
const rows = [];
const first = r[ names[ 0 ] ][ 0 ];
if ( first.error ) throw new Error( first.error );
for ( const t of Object.keys( first.tree ) ) for ( const k of Object.keys( first.tree[ t ] ) ) rows.push( [ `${t} ${k}`, [ 'tree', t, k ] ] );
for ( const k of Object.keys( first.user ) ) if ( k !== 'sink' ) rows.push( [ `user ${k}`, [ 'user', k ] ] );
rows.push( [ 'construct100k', [ 'construct100k' ] ] );
console.log( [ 'ms (min of medians)', ...names ].join( ' | ' ) );
for ( const [ label, path ] of rows ) {

	const best = names.map( n => Math.min( ...r[ n ].map( run => { try { return get( run, path ) ?? NaN; } catch { return NaN; } } ) ) );
	console.log( [ label, ...best.map( ( b, i ) => b.toFixed( 2 ) + ( i ? ` (${( b / best[ 0 ] ).toFixed( 2 )}x)` : '' ) ) ].join( ' | ' ) );

}
