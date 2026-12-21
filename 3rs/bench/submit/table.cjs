// node 3rs/bench/submit/table.cjs out/full1.json [base=stock]: medians of the per-round / per-block figures, ratios to base
const r = require( require( 'path' ).resolve( process.argv[ 2 ] ) );
const base = process.argv[ 3 ] || 'stock';
const med = a => { const s = Float64Array.from( a ).sort(); return s.length ? ( s[ ( s.length - 1 ) >> 1 ] + s[ s.length >> 1 ] ) / 2 : NaN; };
const vs = r.variants;
// full1 predates the 'shadowed' field: the scenes ran in run.mjs's ALL order
const ALLSH = [ 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 0, 0, 0 ]; r.scenes.forEach( ( s, i ) => { if ( s.shadowed === undefined ) s.shadowFlag = ALLSH[ i ] === 1; } );
console.log( `| scene | ${ vs.map( v => v + ' render() ms' ).join( ' | ' ) } | ${ vs.filter( v => v !== base ).map( v => v + '/' + base ).join( ' | ' ) } | ${ vs.map( v => v + ' frame ms' ).join( ' | ' ) } | ${ vs.filter( v => v !== base ).map( v => v + '/' + base + ' frame' ).join( ' | ' ) } | FAST share |` );
console.log( '|' + '---|'.repeat( 2 + vs.length * 2 + ( vs.length - 1 ) * 2 ) );
for ( const s of r.scenes ) {

	if ( s.error ) { console.log( `| ${ s.scene }:${ s.n }${ ( s.shadowed !== undefined ? s.shadowed : s.shadowFlag ) ? '+shadow' : '' } | error ${ s.error.slice( 0, 80 ) } |` ); continue; }
	const c = {}, f = {};
	for ( const v of vs ) { c[ v ] = med( s.cpu[ v ] ); f[ v ] = med( s.frame[ v ] ); }
	const share = s.submit ? ( s.submit.fast / ( s.submit.fast + s.submit.stock || 1 ) ).toFixed( 2 ) + ( s.submit.declinedLists ? ` (${ s.submit.declinedLists } lists declined)` : '' ) : '';
	console.log( `| ${ s.scene }:${ s.n }${ ( s.shadowed !== undefined ? s.shadowed : s.shadowFlag ) ? '+shadow' : '' } | ${ vs.map( v => c[ v ].toFixed( 2 ) ).join( ' | ' ) } | ${ vs.filter( v => v !== base ).map( v => 'x' + ( c[ v ] / c[ base ] ).toFixed( 2 ) ).join( ' | ' ) } | ${ vs.map( v => f[ v ].toFixed( 2 ) ).join( ' | ' ) } | ${ vs.filter( v => v !== base ).map( v => 'x' + ( f[ v ] / f[ base ] ).toFixed( 2 ) ).join( ' | ' ) } | ${ share } |` );

}
