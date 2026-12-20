// node 3rs/bench-matrix/summarize.mjs [results.json] [min|median]  -- ms per benchmark; ratio against the first variant
import fs from 'node:fs';
const r = JSON.parse( fs.readFileSync( process.argv[ 2 ] || new URL( './results.json', import.meta.url ) ) );
const stat = process.argv[ 3 ] || 'min';
const names = r.variants.map( v => v.name );
console.log( [ `ms (${stat} over ${r.rounds} interleaved rounds)`, ...names ].join( ' | ' ) );
console.log( [ '---', ...names.map( () => '---' ) ].join( ' | ' ) );
for ( const [ label, cells ] of Object.entries( r.rows ) ) {

	const base = cells[ 0 ][ stat ];
	console.log( [ label, ...cells.map( ( c, i ) => c[ stat ].toFixed( c[ stat ] < 0.1 ? 4 : 2 ) + ( i ? ` (${( c[ stat ] / base ).toFixed( 2 )}x)` : '' ) + ( c.crossings ? ` [${+ c.crossings.toFixed( 2 )} cr]` : '' ) ) ].join( ' | ' ) );

}
