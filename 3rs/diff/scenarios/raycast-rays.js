// Raycast organ against stock, with the meshes born on opposite paths (side A: everything stock, side B: slab-backed
// transforms + the Rust triangle stage). A small tree of meshes over assorted geometries (indexed and not, groups with
// material arrays, draw ranges, all three sides, mirrored and non-uniform transforms, an InstancedMesh), rays aimed at
// random points, exactly at vertices and along edges, with near/far windows; then rounds of edits between rays:
// moved objects, positions and indices rewritten WITH and WITHOUT needsUpdate, draw ranges, sides, geometry swaps.
// Every field of every intersection is recorded, in the order Raycaster returns them, plus Mesh.raycast's raw order.
// Not included: rays built exactly inside a triangle's plane (the accepted deviation, 3rs/TEST-DEVIATIONS.md).
export const name = 'raycast-rays';

export function run( { THREE, rng: r, record, int, pick } ) {

	const { Mesh, InstancedMesh, Group, Object3D, Raycaster, Vector3, Matrix4, Quaternion, MeshBasicMaterial, BufferAttribute,
		BoxGeometry, SphereGeometry, TorusKnotGeometry, PlaneGeometry, IcosahedronGeometry, CylinderGeometry, FrontSide, BackSide, DoubleSide } = THREE;

	const sides = [ FrontSide, BackSide, DoubleSide ];
	const mat = () => new MeshBasicMaterial( { side: pick( sides ) } );
	const rv = s => ( r() * 2 - 1 ) * s;

	function geometry() {

		const k = int( 8 );
		let g = k === 0 ? new BoxGeometry( 1 + r(), 1 + r(), 1 + r(), 1 + int( 4 ), 1 + int( 4 ), 1 + int( 4 ) )
			: k === 1 ? new SphereGeometry( 0.5 + r(), 4 + int( 20 ), 3 + int( 14 ) )
				: k === 2 ? new TorusKnotGeometry( 0.6 + r() * 0.4, 0.15 + r() * 0.2, 16 + int( 80 ), 4 + int( 8 ) )
					: k === 3 ? new PlaneGeometry( 1 + r(), 1 + r(), 1 + int( 12 ), 1 + int( 12 ) )
						: k === 4 ? new IcosahedronGeometry( 0.5 + r(), int( 4 ) )
							: k === 5 ? new CylinderGeometry( 0.3 + r(), 0.3 + r(), 1 + r(), 3 + int( 16 ), 1 + int( 5 ), r() < 0.5 )
								: k === 6 ? new BoxGeometry( 1, 1, 1 ) : new TorusKnotGeometry( 1, 0.3, 200, 12 );
		if ( r() < 0.25 && g.index !== null ) g = g.toNonIndexed();
		if ( r() < 0.2 && g.index !== null ) g.setIndex( new BufferAttribute( new Uint32Array( g.index.array ), 1 ) );
		if ( r() < 0.25 ) { const n = ( g.index !== null ? g.index.count : g.attributes.position.count ); const s = 3 * int( n / 6 ); g.setDrawRange( s, 3 * ( 1 + int( n / 3 ) ) ); }
		return g;

	}

	function regroup( g, nMat ) {

		g.clearGroups();
		const n = g.index !== null ? g.index.count : g.attributes.position.count;
		let s = 0;
		while ( s < n ) { const c = 3 * ( 1 + int( Math.max( 1, n / 9 ) ) ); if ( r() < 0.85 ) g.addGroup( s, Math.min( c, n - s ) + ( r() < 0.1 ? 6 : 0 ), int( nMat ) ); s += c; }

	}

	const scene = new Group(), meshes = [];
	const nodes = [ scene ];

	for ( let i = 0; i < 28; i ++ ) {

		let o;
		const k = r();

		if ( k < 0.12 ) o = new Object3D();
		else if ( k < 0.2 ) {

			o = new InstancedMesh( geometry(), mat(), 6 );
			for ( let j = 0; j < 6; j ++ ) o.setMatrixAt( j, new Matrix4().compose( new Vector3( rv( 3 ), rv( 3 ), rv( 3 ) ), new Quaternion( rv( 1 ), rv( 1 ), rv( 1 ), rv( 1 ) ).normalize(), new Vector3( 0.5 + r(), 0.5 + r(), 0.5 + r() ) ) );
			meshes.push( o );

		} else {

			const g = geometry();
			if ( r() < 0.3 ) { regroup( g, 3 ); o = new Mesh( g, [ mat(), mat(), mat() ] ); } else o = new Mesh( g, mat() );
			meshes.push( o );

		}

		o.position.set( rv( 4 ), rv( 4 ), rv( 4 ) );
		o.rotation.set( rv( 3 ), rv( 3 ), rv( 3 ) );
		o.scale.set( 0.4 + r() * 1.6, 0.4 + r() * 1.6, ( r() < 0.2 ? - 1 : 1 ) * ( 0.4 + r() * 1.6 ) );
		( r() < 0.5 ? scene : pick( nodes ) ).add( o );
		nodes.push( o );

	}

	const rcs = [ new Raycaster(), new Raycaster(), new Raycaster() ];
	rcs[ 1 ].params.Mesh.trustVersion = 'task';
	rcs[ 2 ].params.Mesh.trustVersion = true;
	const unflagged = new Set(); // geometries written without needsUpdate: only the default raycaster may look at them afterwards
	const id = new Map( nodes.map( ( o, i ) => [ o, i ] ) );
	const v = new Vector3(), w = new Vector3(), d = new Vector3();
	let nRay = 0;

	function dump( hits, out ) {

		out.push( hits.length );

		for ( const h of hits ) {

			out.push( id.get( h.object ), h.distance, h.point.x, h.point.y, h.point.z, h.faceIndex, h.instanceId === undefined ? - 1 : h.instanceId );
			out.push( h.face.a, h.face.b, h.face.c, h.face.normal.x, h.face.normal.y, h.face.normal.z, h.face.materialIndex );
			if ( h.uv ) out.push( h.uv.x, h.uv.y ); else out.push( - 9 );
			if ( h.uv1 ) out.push( h.uv1.x, h.uv1.y ); else out.push( - 9 );
			if ( h.normal ) out.push( h.normal.x, h.normal.y, h.normal.z ); else out.push( - 9 );
			if ( h.barycoord ) out.push( h.barycoord.x, h.barycoord.y, h.barycoord.z ); else out.push( - 9 );

		}

	}

	function vertexWorld( m, out ) {

		const p = m.geometry.attributes.position;
		out.fromBufferAttribute( p, int( p.count ) );
		if ( m.isInstancedMesh ) { const im = new Matrix4(); m.getMatrixAt( int( m.count ), im ); out.applyMatrix4( im ); }
		return out.applyMatrix4( m.matrixWorld );

	}

	function shoot( m ) {

		const k = r();
		vertexWorld( m, v );
		if ( k < 0.45 ) v.add( w.set( rv( 0.6 ), rv( 0.6 ), rv( 0.6 ) ) ); // near the surface
		else if ( k < 0.6 ) { vertexWorld( m, w ); v.lerp( w, r() ); } // on a chord, often an edge
		// else: exactly at a vertex
		d.set( rv( 1 ), rv( 1 ), rv( 1 ) ); if ( d.lengthSq() < 1e-3 ) d.set( 0, 0, 1 );
		d.normalize();
		const target = r() < 0.2 ? scene : m;
		// the trusting raycasters only look at data that was never written behind their back
		const rc = ( target === scene ? unflagged.size > 0 : unflagged.has( m.geometry ) ) ? rcs[ 0 ] : pick( rcs );
		rc.ray.origin.copy( v ).addScaledVector( d, - ( 2 + r() * 8 ) );
		rc.ray.direction.copy( d );
		rc.near = r() < 0.15 ? r() * 6 : 0; rc.far = r() < 0.15 ? 2 + r() * 8 : Infinity;
		const out = [];
		dump( rc.intersectObject( target, true ), out );
		if ( target !== scene ) { const raw = []; m.raycast( rc, raw ); dump( raw, out ); }
		record( 'ray' + ( nRay ++ ), out );

	}

	const sweep = n => { for ( let i = 0; i < n; i ++ ) shoot( pick( meshes ) ); };

	scene.updateMatrixWorld( true );
	sweep( 500 );

	for ( let round = 0; round < 24; round ++ ) {

		const m = pick( meshes ), g = m.geometry, p = g.attributes.position, k = int( 9 );

		if ( k === 0 ) { pick( nodes ).position.x += rv( 1 ); pick( nodes ).rotation.y += rv( 1 ); scene.updateMatrixWorld(); }
		else if ( k === 1 ) { for ( let i = 0; i < p.count; i ++ ) if ( r() < 0.2 ) p.setXYZ( i, p.getX( i ) + rv( 0.2 ), p.getY( i ) + rv( 0.2 ), p.getZ( i ) + rv( 0.2 ) ); p.needsUpdate = true; g.computeBoundingSphere(); g.computeBoundingBox(); }
		else if ( k === 2 ) { const i = int( p.count ); p.array[ 3 * i + 1 ] += 0.25; unflagged.add( g ); } // one vertex, no flag, stale bounds
		else if ( k === 3 ) { for ( let i = 0; i < p.array.length; i ++ ) p.array[ i ] *= 1.2; unflagged.add( g ); g.computeBoundingSphere(); g.computeBoundingBox(); }
		else if ( k === 4 && g.index !== null ) { const a = g.index.array, i = 3 * int( a.length / 3 ), j = 3 * int( a.length / 3 ); for ( let c = 0; c < 3; c ++ ) { const t = a[ i + c ]; a[ i + c ] = a[ j + 2 - c ]; a[ j + 2 - c ] = t; } unflagged.add( g ); }
		else if ( k === 5 ) { const n = g.index !== null ? g.index.count : p.count; g.setDrawRange( 3 * int( n / 6 ), 3 * ( 1 + int( n / 3 ) ) ); }
		else if ( k === 6 ) { const mm = Array.isArray( m.material ) ? pick( m.material ) : m.material; mm.side = pick( sides ); }
		else if ( k === 7 && ! m.isInstancedMesh ) { const other = pick( meshes ); if ( ! Array.isArray( m.material ) || ( Array.isArray( other.material ) && ! other.isInstancedMesh ) ) m.geometry = other.geometry; }
		else if ( k === 8 && Array.isArray( m.material ) ) regroup( g, 3 );

		for ( let i = 0; i < 12; i ++ ) shoot( m );
		sweep( 60 );

	}

	record( 'rays', nRay );

}
