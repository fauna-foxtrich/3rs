// A sculpting stroke: several steps inside one pointer event, each step picks the surface and raises the vertices round the hit;
// position.needsUpdate is set once, after the last step (all that rendering needs).
const T = await import( process.argv[ 2 ] + '/src/Three.js' );
for ( const [ w, h ] of [ [ 20, 20 ], [ 64, 64 ], [ 256, 256 ] ] ) for ( const each of [ false, true ] ) {
	const g = new T.PlaneGeometry( 10, 10, w, h ), m = new T.Mesh( g, new T.MeshBasicMaterial() ), p = g.attributes.position, ray = new T.Raycaster(), out = [];
	for ( let q = 0; q < 30; q ++ ) { ray.set( new T.Vector3( q * 0.1 - 1.5, 1, 9 ), new T.Vector3( 0, 0, - 1 ) ); ray.intersectObject( m ); await new Promise( r => setTimeout( r ) ); } // hovering first
	for ( let e = 0; e < 6; e ++ ) { // pointer events
		for ( let k = 0; k < 4; k ++ ) { // steps of the stroke
			ray.set( new T.Vector3( 0.03 + e * 0.01 + k * 0.01, 0.02, 9 ), new T.Vector3( 0, 0, - 1 ) );
			const hit = ray.intersectObject( m )[ 0 ]; if ( ! hit ) { out.push( null ); continue; } out.push( + hit.point.z.toFixed( 4 ) );
			for ( let i = 0; i < p.count; i ++ ) { const d = Math.hypot( p.getX( i ) - hit.point.x, p.getY( i ) - hit.point.y ); if ( d < 0.6 ) p.setZ( i, p.getZ( i ) + 0.2 * ( 1 - d / 0.6 ) ); }
			if ( each ) p.needsUpdate = true;
		}
		p.needsUpdate = true; await new Promise( r => setTimeout( r ) );
	}
	console.log( w + 'x' + h, each ? 'needsUpdate at each step' : 'needsUpdate once per event', out.join( ' ' ) );
}
