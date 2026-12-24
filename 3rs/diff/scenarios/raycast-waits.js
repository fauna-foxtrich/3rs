// The raycast organ changes its method between two rays: every triangle first, the BVH once those rays have cost as much as
// a build (raycast.js, "When to build"). Hits, their order and their ties must not show it. Rays come one by one, at
// vertices and edges, on meshes with every triangle there twice or four times, one inside the other, several in one scene; between them
// edits with and without needsUpdate, disposal, and now and then a raycaster that asks for the BVH.
import { raycastConfig, raycastStats, coverage } from '../../../src/wasm/raycast.js';
import { coverage as every } from '../../../src/wasm/pickrays.js';

export const name = 'raycast-waits';

export function run( { THREE: T, rng: r, record, int, pick, side } ) {

	const was = raycastConfig( { minTriangles: 0, buildAfter: 6 } ); // a build every few rays
	const rv = s => ( r() * 2 - 1 ) * s, before = [ raycastStats().builds, coverage.handled, every.handled ];
	const mat = () => new T.MeshBasicMaterial( { side: pick( [ T.FrontSide, T.BackSide, T.DoubleSide, T.DoubleSide ] ) } );
	const make = () => {

		let g = pick( [ () => new T.PlaneGeometry( 2, 2, 12, 12 ), () => new T.SphereGeometry( 1, 20, 12 ), () => new T.BoxGeometry( 2, 2, 2, 5, 5, 5 ), () => new T.TorusKnotGeometry( 0.8, 0.3, 60, 8 ) ] )();
		if ( r() < 0.6 ) { // the same triangles again: every hit is a tie
			const a = g.index.array, twice = new Uint16Array( a.length * 2 ); twice.set( a ); twice.set( a, a.length ); g.setIndex( new T.BufferAttribute( twice, 1 ) );
		}
		if ( r() < 0.3 ) g = g.toNonIndexed();
		return g;

	};
	const scene = new T.Group(), meshes = [];
	for ( let i = 0; i < 8; i ++ ) {

		const g = i % 4 === 3 ? meshes[ i - 1 ].geometry : make(), n = ( g.index || g.attributes.position ).count, parts = i % 3 === 0 && i % 4 !== 3;
		if ( parts ) { g.clearGroups(); for ( let s = 0; s < n; s += 90 ) g.addGroup( s, 90, int( 3 ) ); g.addGroup( 30, 120, 1 ); } // (one part twice)
		const o = new T.Mesh( g, parts ? [ mat(), mat(), mat() ] : mat() );
		if ( r() < 0.4 ) o.position.set( rv( 1 ), rv( 1 ), rv( 1 ) );
		scene.add( o ); meshes.push( o );

	}

	scene.updateMatrixWorld();
	const v = new T.Vector3(), flat = x => x ? x.toArray() : [ - 9 ];
	const dump = list => [ list.length, ...list.flatMap( h => [ meshes.indexOf( h.object ), h.distance, h.faceIndex, h.face.a, h.face.b, h.face.c, h.face.materialIndex, ...flat( h.point ), ...flat( h.face.normal ), ...flat( h.uv ), ...flat( h.normal ), ...flat( h.barycoord ) ] ) ];

	for ( let i = 0; i < 1500; i ++ ) {

		const o = pick( meshes ), p = o.geometry.attributes.position, c = new T.Raycaster(), k = r();
		v.fromBufferAttribute( p, int( p.count ) );
		if ( k < 0.3 ) v.add( new T.Vector3( rv( 0.3 ), rv( 0.3 ), rv( 0.3 ) ) );
		else if ( k < 0.6 ) v.lerp( new T.Vector3().fromBufferAttribute( p, int( p.count ) ), 0.5 );
		c.ray.direction.set( rv( 1 ), rv( 1 ), 0.3 + r() ).normalize();
		c.ray.origin.copy( v ).applyMatrix4( o.matrixWorld ).addScaledVector( c.ray.direction, - 6 * r() - 1 );
		if ( r() < 0.03 ) c.params.Mesh.trustVersion = 'task';
		record( 'ray ' + i, dump( r() < 0.25 ? c.intersectObject( scene ) : c.intersectObject( o ) ) );
		const raw = []; o.raycast( c, raw ); record( 'raw ' + i, dump( raw ) );

		if ( r() < 0.04 ) { // an edit

			const g = o.geometry, e = int( 5 );
			if ( e === 0 ) { p.setXYZ( int( p.count ), rv( 1 ), rv( 1 ), rv( 1 ) ); p.needsUpdate = true; g.computeBoundingSphere(); }
			else if ( e === 1 ) p.array[ int( p.array.length ) ] = rv( 1 ); // no flag
			else if ( e === 2 ) g.setDrawRange( 3 * int( 20 ), 3 * ( 40 + int( 400 ) ) );
			else if ( e === 3 ) g.dispose();
			else if ( g.index !== null ) { const a = g.index.array, x = 3 * int( a.length / 3 ); [ a[ x ], a[ x + 1 ] ] = [ a[ x + 1 ], a[ x ] ]; }

		}

	}

	raycastConfig( was );
	if ( side === 'B' ) {

		const bvh = coverage.handled - before[ 1 ], all = every.handled - before[ 2 ], builds = raycastStats().builds - before[ 0 ];
		if ( ! ( builds > 20 && bvh > 300 && all > 300 ) ) throw new Error( `raycast-waits: ${builds} builds, ${bvh} rays through the BVH, ${all} without` );

	}

}
