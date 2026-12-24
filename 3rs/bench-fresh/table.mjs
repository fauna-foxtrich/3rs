// node table.mjs out.json base [--metric cpu|frame|app|buildMs]: per scene, per tree, median of page medians, and
// the ratio tree / base with a 95% bootstrap interval ( ratio of medians over pages, pages resampled, seeded ).
import fs from 'node:fs';
const [ files, base, ...rest ] = process.argv.slice( 2 );
const metrics = rest.includes( '--metric' ) ? rest[ rest.indexOf( '--metric' ) + 1 ].split( ',' ) : [ 'cpu', 'frame' ];
const rows = files.split( ',' ).flatMap( f => fs.readFileSync( f, 'utf8' ).trim().split( '\n' ).map( l => JSON.parse( l ) ) );
const med = a => { const s = [ ...a ].sort( ( x, y ) => x - y ); return ( s[ ( s.length - 1 ) >> 1 ] + s[ s.length >> 1 ] ) / 2; };
let seed = 1; const rnd = () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul( seed ^ seed >>> 15, 1 | seed ); t = t + Math.imul( t ^ t >>> 7, 61 | t ) ^ t; return ( ( t ^ t >>> 14 ) >>> 0 ) / 4294967296; }; // mulberry32
const pick = a => a.map( () => a[ Math.floor( rnd() * a.length ) ] );
const q = ( a, p ) => { const s = [ ...a ].sort( ( x, y ) => x - y ); return s[ Math.min( s.length - 1, Math.floor( p * s.length ) ) ]; };
const scenes = [ ...new Set( rows.map( r => r.scene ) ) ], trees = [ ...new Set( rows.map( r => r.tree ) ) ].sort( ( a, b ) => ( b === base ) - ( a === base ) );
for ( const m of metrics ) {

	console.log( `\n${m} (ms, median of page medians [min-max]); ratio to ${base} [95% bootstrap]\n` );
	console.log( '| scene | ' + trees.join( ' | ' ) + ' | ' + trees.filter( t => t !== base ).map( t => t + '/' + base ).join( ' | ' ) + ' | pages |' );
	console.log( '|---|' + trees.map( () => '---:|' ).join( '' ) + trees.slice( 1 ).map( () => '---|' ).join( '' ) + '---|' );
	const logs = {};
	const boots = {};
	for ( const s of scenes ) {

		const v = {}; for ( const t of trees ) v[ t ] = rows.filter( r => r.scene === s && r.tree === t ).map( r => r[ m ] );
		if ( trees.some( t => v[ t ].length === 0 ) ) { console.log( `| ${s} | incomplete |` ); continue; }
		const cells = trees.map( t => `${med( v[ t ] ).toFixed( 3 )} [${Math.min( ...v[ t ] ).toFixed( 3 )}-${Math.max( ...v[ t ] ).toFixed( 3 )}]` );
		const rs = trees.filter( t => t !== base ).map( t => {

			const r = med( v[ t ] ) / med( v[ base ] ), bs = [];
			for ( let i = 0; i < 4000; i ++ ) bs.push( med( pick( v[ t ] ) ) / med( pick( v[ base ] ) ) );
			if ( ! /(read|readall|sort|own)$/.test( s ) ) { // beside the mean, not in it: the 15 scenes stay comparable between releases

				( logs[ t ] = logs[ t ] || [] ).push( Math.log( r ) ); ( boots[ t ] = boots[ t ] || [] ).push( bs );

			}

			return `${r.toFixed( 3 )} [${q( bs, 0.025 ).toFixed( 3 )}-${q( bs, 0.975 ).toFixed( 3 )}]`;

		} );
		console.log( `| ${s} | ${cells.join( ' | ' )} | ${rs.join( ' | ' )} | ${trees.map( t => v[ t ].length ).join( '/' )} |` );

	}

	const names = scenes.filter( s => ! /(read|readall|sort|own)$/.test( s ) && trees.every( t => rows.some( r => r.scene === s && r.tree === t ) ) );
	for ( const t of Object.keys( logs ) ) for ( const gltf of names.some( s => /^gltf/.test( s ) ) && names.length > 1 ? [ true, false ] : [ true ] ) { // gltf: frames of 0.7 ms, mostly noise

		const keep = ( _, i ) => gltf || ! /^gltf/.test( names[ i ] ), L = logs[ t ].filter( keep ), B = boots[ t ].filter( keep );

		const g = Math.exp( L.reduce( ( a, b ) => a + b, 0 ) / L.length ), gs = [];
		for ( let i = 0; i < 4000; i ++ ) gs.push( Math.exp( B.reduce( ( a, b ) => a + Math.log( b[ i ] ), 0 ) / B.length ) );
		console.log( `\ngeometric mean ${t}/${base}, ${L.length} scenes${gltf ? '' : ', without gltf'}: ${g.toFixed( 4 )} [${q( gs, 0.025 ).toFixed( 4 )}-${q( gs, 0.975 ).toFixed( 4 )}]` );

	}

}
