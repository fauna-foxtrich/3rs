const T = await import( process.argv[ 2 ] + '/src/Three.js' );
const small = new T.SphereGeometry( 1, 8, 6 ), big = new T.SphereGeometry( 5, 16, 12 );
const cam = new T.PerspectiveCamera(); cam.position.z = 50; cam.updateMatrixWorld();
const xr = new T.ArrayCamera( [ cam.clone(), cam.clone() ] ); xr.position.z = 50; xr.updateMatrixWorld(); xr.cameras.forEach( c => { c.updateMatrixWorld(); c.viewport = new T.Vector4( 0, 0, 1, 1 ); } );
for ( const way of [ 'customSort', 'xr' ] ) {
	const m = new T.BatchedMesh( 10, 5000, 10000, new T.MeshBasicMaterial() );
	const g = m.addGeometry( small, 500, 2000 ); m.addInstance( g ); m.updateMatrixWorld();
	const draw = c => { m.onBeforeRender( {}, null, c, m.geometry, m.material ); return [ ...m._multiDrawStarts.slice( 0, m._multiDrawCount ), ...m._multiDrawCounts.slice( 0, m._multiDrawCount ) ]; };
	console.log( way, 'plain', draw( cam ) );
	if ( way === 'customSort' ) m.setCustomSort( l => l.sort( ( a, b ) => a.z - b.z ) );
	const special = way === 'xr' ? xr : cam;
	console.log( way, 'special', draw( special ) );
	m.setGeometryAt( g, big );
	console.log( way, 'special, new geometry', draw( special ) );
	if ( way === 'customSort' ) m.setCustomSort( null );
	console.log( way, 'plain again', draw( cam ), draw( cam ) );
}
