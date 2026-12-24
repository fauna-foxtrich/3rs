// Two trees against each other in one process: computeVertexNormals and normalizeNormals on small geometries.
// usage: node 3rs/geom-test/bench-normals-guard.mjs <other tree> [samples]     (the table shows this tree / the other)
import { pathToFileURL } from 'node:url';
import path from 'node:path';
const A = await import( pathToFileURL( path.resolve( process.argv[ 2 ], 'src/Three.Core.js' ) ) ), B = await import( '../../src/Three.Core.js' );
const SAMPLES = + ( process.argv[ 3 ] || 41 ), med = a => a.slice().sort( ( x, y ) => x - y )[ a.length >> 1 ];

function geometry( T, n, indexed ) {

	const g = new T.BufferGeometry(), a = Float32Array.from( { length: n * 3 }, ( _, i ) => Math.sin( i * 7.3 ) );
	g.setAttribute( 'position', new T.BufferAttribute( a, 3 ) ); g.setAttribute( 'normal', new T.BufferAttribute( a.slice(), 3 ) );
	if ( indexed ) g.setIndex( new T.BufferAttribute( Uint16Array.from( { length: n * 3 }, ( _, i ) => ( i * 5 + ( i >> 2 ) ) % n ), 1 ) );
	return g;

}

function time( g, m, n ) { const t = performance.now(); for ( let i = 0; i < n; i ++ ) g[ m ](); return ( performance.now() - t ) / n; }

for ( const m of [ 'computeVertexNormals', 'normalizeNormals' ] ) for ( const indexed of m === 'normalizeNormals' ? [ false ] : [ false, true ] ) for ( const n of [ 3, 9, 12, 24, 48, 96, 300, 3000 ] ) {

	const g = [ geometry( A, n, indexed ), geometry( B, n, indexed ) ], t = [ [], [] ], ratio = [];
	const reps = Math.max( 1, Math.ceil( 4 / Math.max( time( g[ 0 ], m, 2000 ), 1e-5 ) ) );
	for ( let s = - 4; s < SAMPLES; s ++ ) { const r = [ 0, 0 ]; for ( const k of s & 1 ? [ 0, 1 ] : [ 1, 0 ] ) r[ k ] = time( g[ k ], m, reps ); if ( s >= 0 ) { t[ 0 ].push( r[ 0 ] ); t[ 1 ].push( r[ 1 ] ); ratio.push( r[ 1 ] / r[ 0 ] ); } }
	console.log( `${m} ${n}${indexed ? ' indexed' : ''}`.padEnd( 36 ), ( med( t[ 0 ] ) * 1e6 ).toFixed( 0 ).padStart( 8 ), 'ns ->', ( med( t[ 1 ] ) * 1e6 ).toFixed( 0 ).padStart( 8 ), 'ns  x' + med( ratio ).toFixed( 3 ) );

}
