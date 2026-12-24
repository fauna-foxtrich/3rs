// random programs on BatchedMesh and InstancedMesh; a line per step
const T = await import( process.argv[ 2 ] + '/src/Three.js' );
let s = 1; const R = () => ( s = ( s * 1103515245 + 12345 ) % 2147483648 ) / 2147483648, I = n => Math.floor( R() * n );
const A = + process.env.A || 1, B = + process.env.B || 400, V = process.env.V;
const geos = [ new T.SphereGeometry( 1, 8, 6 ), new T.BoxGeometry( 1, 2, 3 ), new T.TorusGeometry( 2, 0.5, 5, 9 ), new T.SphereGeometry( 5, 6, 5 ), new T.PlaneGeometry( 4, 4, 3, 3 ) ].map( g => { g.deleteAttribute( 'uv' ); return g; } );
const f = x => Math.fround( x );
const mat4 = () => new T.Matrix4().compose( new T.Vector3( R() * 40 - 20, R() * 40 - 20, R() * 40 - 20 ), new T.Quaternion().setFromEuler( new T.Euler( R() * 6, R() * 6, 0 ) ), new T.Vector3( I( 9 ) ? 1 + R() : 0, 1, I( 5 ) ? 1 : - 1 ) );
for ( let seed = A; seed <= B; seed ++ ) {
	s = seed * 7919 + 1; const log = [];
	let m = new T.BatchedMesh( 6 + I( 100 ), 600, 3000, new T.MeshBasicMaterial( { transparent: I( 2 ) === 0 } ) ); const all = [ m ];
	const cam = new T.PerspectiveCamera( 40, 1, 1, 60 ); cam.position.set( 0, 0, 30 ); cam.updateMatrixWorld();
	const xr = new T.ArrayCamera( [ cam.clone() ] ); xr.cameras[ 0 ].viewport = new T.Vector4( 0, 0, 1, 1 ); xr.cameras[ 0 ].updateMatrixWorld(); xr.updateMatrixWorld();
	const keep = [];
	for ( let k = 0; k < 45; k ++ ) {
		const op = I( 25 ); let r = '';
		try {
			switch ( op ) {
				case 0: case 1: { const g = geos[ I( 5 ) ]; r = m.addGeometry( g, g.attributes.position.count + I( 20 ), g.index.count + I( 40 ) ); break; }
				case 2: case 3: case 4: case 5: r = m.addInstance( I( m._geometryInfo.length + 1 ) ); m.setMatrixAt( r, mat4() ); if ( ! I( 4 ) ) m.setColorAt( r, new T.Color( R(), 0, 1 ) ); break;
				case 6: m.setMatrixAt( I( m._instanceInfo.length + 1 ), mat4() ); break;
				case 7: m.setVisibleAt( I( m._instanceInfo.length ), I( 2 ) === 0 ); break;
				case 8: m.deleteInstance( I( m._instanceInfo.length ) ); break;
				case 9: m.setGeometryIdAt( I( m._instanceInfo.length ), I( m._geometryInfo.length ) ); break;
				case 10: m.setGeometryAt( I( m._geometryInfo.length ), geos[ I( 5 ) ] ); break;
				case 11: m.deleteGeometry( I( m._geometryInfo.length ) ); break;
				case 12: m.optimize(); break;
				case 13: m.setInstanceCount( m._instanceInfo.length + I( 30 ) - 5 ); break;
				case 14: m.setGeometrySize( 600 + I( 300 ), 3000 + I( 600 ) ); break;
				case 15: if ( process.env.NOCS ) break; m.setCustomSort( I( 2 ) ? null : l => l.sort( ( a, b ) => a.z - b.z || a.index - b.index ) ); break;
				case 16: m.sortObjects = I( 2 ) === 0; m.perObjectFrustumCulled = I( 3 ) > 0; break;
				case 17: { const c = I( 2 ) ? m.clone() : new T.BatchedMesh( 1, 1, 1, m.material ).copy( m ); all.push( c ); m = c; break; }
				case 18: m.computeBoundingSphere(); m.computeBoundingBox(); r = [ m.boundingSphere, m.boundingBox ]; break;
				case 19: r = [ m.getVisibleAt( I( 9 ) ), m.getGeometryIdAt( 0 ), m.getMatrixAt( 0, new T.Matrix4() ).elements ]; break;
				case 20: m = all[ I( all.length ) ]; break;
				case 21: for ( let i = 0; i < 50; i ++ ) keep.push( new T.Object3D() ); break;
				default: {
					m.updateMatrixWorld(); const c = ! process.env.NOCS && ! I( 5 ) ? xr : cam;
					m.onBeforeRender( {}, null, c, m.geometry, m.material );
					const n = m._multiDrawCount; r = [ n, [ ...m._multiDrawStarts.slice( 0, n ) ], [ ...m._multiDrawCounts.slice( 0, n ) ], [ ...m._indirectTexture.image.data.slice( 0, n ) ] ];
					const ray = new T.Raycaster( new T.Vector3( R() * 10, R() * 10, 40 ), new T.Vector3( 0, 0, - 1 ) );
					r.push( ray.intersectObject( m, false ).map( h => [ h.batchId, h.distance, h.faceIndex ] ) );
				}
			}
		} catch ( e ) { r = 'E ' + e.message; if ( op > 21 ) { const z = new T.BatchedMesh( 2, 200, 300, m.material ); z.addInstance( z.addGeometry( geos[ 1 ] ) ); z.updateMatrixWorld(); z.customSort = () => {}; z.onBeforeRender( {}, null, cam, z.geometry, z.material ); } }
		log.push( op + ' ' + JSON.stringify( r ) );
	}
	if ( V ) console.log( log.map( ( l, i ) => seed + '.' + i + ' ' + l ).join( '\n' ) ); else { let h = 0; for ( const c of log.join() ) h = ( h * 31 + c.charCodeAt( 0 ) ) | 0; console.log( seed, h ); }
}
