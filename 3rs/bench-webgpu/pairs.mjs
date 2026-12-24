// Runs of run.mjs --pace against the first tree, page by page:   node pairs.mjs a.jsonl b.jsonl ...
import fs from 'node:fs';
const rows = process.argv.slice( 2 ).flatMap( f => fs.readFileSync( f, 'utf8' ).trim().split( '\n' ).map( l => ( { f, ...JSON.parse( l ) } ) ) ).filter( r => r.pace && ! r.alone && ! r.replay );
const med = a => { a = [ ...a ].sort( ( x, y ) => x - y ); return ( a[ ( a.length - 1 ) >> 1 ] + a[ a.length >> 1 ] ) / 2; }, show = ( a, d ) => `${med( a ).toFixed( d )} [${Math.min( ...a ).toFixed( d )}-${Math.max( ...a ).toFixed( d )}]`;
const trees = [ ...new Set( rows.map( r => r.tree ) ) ];
for ( const scene of new Set( rows.map( r => r.scene ) ) ) for ( const t of trees ) {

	const r = rows.filter( x => x.scene === scene && x.tree === t ), base = x => rows.find( y => y.f === x.f && y.round === x.round && y.scene === scene && y.tree === trees[ 0 ] && y.spin === x.spin );
	console.log( scene.padEnd( 24 ), t.padEnd( 6 ), 'pages', r.length, ...[ 'frame', 'js', 'pageProc', 'gpuProc' ].map( k => `| ${k} ${show( r.map( x => x[ k ] ), 1 )} ×${show( r.map( x => x[ k ] / base( x )[ k ] ), 3 )}` ) );

}
