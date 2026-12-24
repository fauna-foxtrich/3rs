// node table.mjs rows.jsonl [...]   per scene and tree: the best page of cpu20 (render(), 20th percentile of its frames), the median page, the ratio to the
// first tree paired by round, and the phases of the best pages. On a shared box the best page is the one least disturbed.
import fs from 'node:fs';
const rows = process.argv.slice( 2 ).flatMap( f => fs.readFileSync( f, 'utf8' ).trim().split( '\n' ).map( l => JSON.parse( l ) ) );
const med = a => { a = a.filter( v => v !== undefined ).sort( ( x, y ) => x - y ); return a.length ? ( a[ ( a.length - 1 ) >> 1 ] + a[ a.length >> 1 ] ) / 2 : NaN; };
const f = ( v, d = 2 ) => ( v === undefined || isNaN( v ) ? '-' : v.toFixed( d ) ).padStart( 6 );
for ( const k of new Set( rows.map( r => r.device + ' ' + r.scene ) ) ) {

	const of = rows.filter( r => r.device + ' ' + r.scene === k ), ids = [ ...new Set( of.map( r => r.tree ) ) ], base = ids.includes( 'stock' ) ? 'stock' : ids[ 0 ];
	console.log( '\n' + k );
	for ( const id of ids.sort( ( a, b ) => ( b === base ) - ( a === base ) ) ) {

		const rs = of.filter( r => r.tree === id ), rat = rs.map( r => { const s = of.find( x => x.tree === base && x.round === r.round ); return s && r.cpu20 / s.cpu20; } ).filter( v => v );
		// phases: each page's own times, the lowest third of pages, median
		const low = ( g, key ) => { const a = rs.map( r => r[ g ] && r[ g ][ key ] ).filter( v => v !== undefined ).sort( ( x, y ) => x - y ); return med( a.slice( 0, Math.ceil( a.length / 2 ) ) ); };
		console.log( id.padEnd( 7 ), 'pages', rs.length, 'best', f( Math.min( ...rs.map( r => r.cpu20 ) ) ), 'median', f( med( rs.map( r => r.cpu20 ) ) ), 'thread', f( Math.min( ...rs.map( r => r.thread ) ) ), 'ratio', f( med( rat ), 3 ), `[${f( Math.min( ...rat ), 3 ).trim()}-${f( Math.max( ...rat ), 3 ).trim()}]`,
			'| tree', f( low( 'split', 'tree' ) ), 'project', f( low( 'split', 'project' ) ), 'sort', f( low( 'split', 'sort' ) ), 'items', f( low( 'split', 'items' ) ), 'shadow', f( low( 'split', 'shadow' ) ),
			'| ' + [ 'objects', 'refresh', 'geometries', 'nodes', 'bindings', 'pipelines', 'draw', 'sum' ].map( x => x + ' ' + f( low( 'loops', x ) ).trim() ).join( ' ' ) );

	}

}
