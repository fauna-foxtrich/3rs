// picks on an indexed-by-the-kernel mesh, edited in place between picks: with and without needsUpdate, same task or later
const T = await import( process.argv[ 2 ] + '/src/Three.js' );
const edits = { position: g => { g.attributes.position.array.forEach( ( v, i, a ) => { if ( i % 3 === 2 ) a[ i ] = v + 0.5; } ); }, onePart: g => { const p = g.attributes.position; for ( let i = 0; i < p.count; i ++ ) if ( Math.abs( p.getX( i ) ) < 0.2 ) p.setZ( i, p.getZ( i ) + 0.3 ); }, index: g => { g.index.array.fill( 0, 0, g.index.count >> 1 ); }, range: g => g.setDrawRange( 0, 3000 ), groups: g => { g.addGroup( 0, 600, 0 ); }, swapArray: g => { const p = g.attributes.position; p.array = p.array.map( x => x * 0.5 ); }, setIndex: g => g.setIndex( [ ...g.index.array ].reverse() ) };
for ( const [ n, f ] of Object.entries( edits ) ) for ( const flag of [ false, true ] ) for ( const later of [ false, true ] ) for ( const warm of [ 1, 6, 40 ] ) {
	const g = new T.SphereGeometry( 1, 120, 90 ), m = new T.Mesh( g, new T.MeshBasicMaterial( { side: 2 } ) ); const ray = new T.Raycaster( new T.Vector3( 0.03, 0.04, 5 ), new T.Vector3( 0, 0, - 1 ) ), cast = () => ray.intersectObject( m ).map( h => [ h.distance, h.faceIndex ] );
	for ( let i = 0; i < warm; i ++ ) { cast(); if ( i % 5 === 4 ) await 0; } const out = [];
	for ( let k = 0; k < 3; k ++ ) { f( g ); if ( flag ) { g.attributes.position.needsUpdate = true; g.index.needsUpdate = true; } if ( later ) await new Promise( r => setTimeout( r ) ); out.push( cast(), cast() ); } console.log( n, flag, later, warm, JSON.stringify( out ) );
}
