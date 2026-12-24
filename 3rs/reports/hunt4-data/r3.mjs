// picking with an index built after a while: long runs of rays with every kind of edit between them
const T = await import( process.argv[ 2 ] + '/src/Three.js' );
let s = 1; const R = () => ( s = ( s * 1103515245 + 12345 ) % 2147483648 ) / 2147483648, I = n => Math.floor( R() * n );
const A = + process.env.A || 1, B = + process.env.B || 60; let hits = 0;
for ( let seed = A; seed <= B; seed ++ ) {
	s = seed * 7919 + 1; let h = 0, trust = [ undefined, undefined, 'task', true ][ I( 4 ) ];
	const n = 4 + I( 14 ); let g = I( 3 ) ? new T.SphereGeometry( 1, n * 2, n ) : new T.TorusGeometry( 1, 0.4, n, n * 2 ); if ( ! I( 3 ) ) g = g.toNonIndexed();
	const mats = [ new T.MeshBasicMaterial(), new T.MeshBasicMaterial( { side: 2 } ), new T.MeshBasicMaterial( { side: 1 } ) ];
	const m = new T.Mesh( g, mats[ I( 3 ) ] ), other = new T.Mesh( g, mats[ 1 ] ); other.position.x = 0.5; other.updateMatrixWorld();
	const honest = trust !== undefined; // trustVersion asks for needsUpdate at every edit
	const r = new T.Raycaster(); r.params.Mesh.trustVersion = trust;
	for ( let k = 0; k < 40; k ++ ) {
		const p = g.attributes.position, touch = a => { if ( honest || I( 2 ) ) a.needsUpdate = true; };
		switch ( I( 12 ) ) {
			case 0: p.setXYZ( I( p.count ), R() * 2, R() * 2 - 1, R() * 2 ); touch( p ); break;
			case 1: for ( let i = 0; i < p.count; i ++ ) p.setX( i, p.getX( i ) * 1.05 ); touch( p ); break;
			case 2: if ( g.index ) { g.index.setX( I( g.index.count ), I( p.count ) ); touch( g.index ); } break;
			case 3: g.setDrawRange( I( 30 ), I( 2 ) ? Infinity : I( 300 ) ); break;
			case 4: g.clearGroups(); if ( I( 2 ) ) { g.addGroup( 0, 60, 0 ); g.addGroup( 60, 90 + I( 99 ), 1 ); g.addGroup( I( 100 ), 60, 2 ); m.material = mats; } else m.material = mats[ I( 3 ) ]; break;
			case 5: g.dispose(); break; case 6: if ( ! I( 2 ) ) g.setAttribute( 'position', p.clone() ); break;
			case 7: if ( g.index && ! I( 2 ) ) g.setIndex( g.index.clone() ); break; case 8: mats[ 0 ].side = I( 3 ); break;
			case 9: if ( Array.isArray( m.material ) && g.groups.length ) { const q = g.groups[ I( g.groups.length ) ]; q.materialIndex = I( 3 ); q.count = 3 * I( 60 ); } break;
			case 10: new Float32Array( 4 ); if ( ! I( 4 ) ) await 0; break; case 11: { const q = new T.BatchedMesh( 2, 4000, 9000 ); q.dispose(); break; }
		}
		if ( ! I( 3 ) ) { g.boundingSphere = null; }
		for ( let q = [ 1, 3, 20, 120 ][ I( 4 ) ]; q --; ) {
			r.ray.origin.set( R() * 3 - 1.5, R() * 3 - 1.5, 4 ); r.ray.direction.set( R() * 0.2 - 0.1, R() * 0.2 - 0.1, - 1 ).normalize();
			const l = r.intersectObjects( I( 3 ) ? [ m ] : [ m, other ] ); hits += l.length;
			for ( const x of l ) for ( const c of JSON.stringify( [ x.distance, x.faceIndex, x.face, x.uv, x.normal, x.object === m ] ) ) h = h * 31 + c.charCodeAt( 0 ) | 0;
			if ( honest ) await 0;
		}
	}
	console.log( seed, trust, h, hits );
}
if ( process.env.ST ) { const x = await import( process.argv[ 2 ] + '/src/wasm/raycast.js' ); console.log( JSON.stringify( x.raycastStats() ) ); }
