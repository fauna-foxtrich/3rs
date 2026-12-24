// three-mesh-bvh, as its README shows it: the three prototype patches, then bounds trees on some geometries
import * as THREE from 'three';
import { computeBoundsTree, disposeBoundsTree, computeBatchedBoundsTree, disposeBatchedBoundsTree, acceleratedRaycast, StaticGeometryGenerator, BVHHelper } from 'three-mesh-bvh';
import { stage, field } from './_kit.js';
export default ctx => {

	const s = stage( ctx ), { scene, camera, renderer } = s, f0 = field( scene );
	const knot = new THREE.TorusKnotGeometry( 1, 0.3, 80, 12 ), mat = new THREE.MeshStandardMaterial();
	const mesh = new THREE.Mesh( knot, mat ); mesh.name = 'knot'; scene.add( mesh );
	const inst = new THREE.InstancedMesh( new THREE.SphereGeometry( 0.3, 12, 8 ), mat, 20 ), m4 = new THREE.Matrix4(); inst.name = 'inst'; scene.add( inst );
	const batch = new THREE.BatchedMesh( 6, 3000, 6000, mat ); batch.name = 'batch'; scene.add( batch );
	const g0 = batch.addGeometry( new THREE.BoxGeometry( 0.5, 0.5, 0.5 ) ), g1 = batch.addGeometry( new THREE.SphereGeometry( 0.3, 10, 8 ) );
	for ( let i = 0; i < 6; i ++ ) batch.setMatrixAt( batch.addInstance( i % 2 ? g0 : g1 ), m4.makeTranslation( i - 2.5, 2, 0 ) );
	ctx.pick( camera, scene ); // before the patches: 3rs's own picking has seen these geometries
	const kept = THREE.Mesh.prototype.raycast;
	const patch = () => {

		THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree; THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree; THREE.Mesh.prototype.raycast = acceleratedRaycast;
		THREE.BatchedMesh.prototype.computeBoundsTree = computeBatchedBoundsTree; THREE.BatchedMesh.prototype.disposeBoundsTree = disposeBatchedBoundsTree; THREE.BatchedMesh.prototype.raycast = acceleratedRaycast;

	};
	const bones = [ new THREE.Bone(), new THREE.Bone() ]; bones[ 1 ].position.y = 1; bones[ 0 ].add( bones[ 1 ] );
	const cyl = new THREE.CylinderGeometry( 0.3, 0.3, 2, 8, 6 ); { const n = cyl.attributes.position.count, si = new Uint16Array( n * 4 ), sw = new Float32Array( n * 4 ); for ( let i = 0; i < n; i ++ ) { si[ i * 4 + 1 ] = 1; const w = cyl.attributes.position.getY( i ) / 2 + 0.5; sw[ i * 4 ] = 1 - w; sw[ i * 4 + 1 ] = w; } cyl.setAttribute( 'skinIndex', new THREE.BufferAttribute( si, 4 ) ); cyl.setAttribute( 'skinWeight', new THREE.BufferAttribute( sw, 4 ) ); }
	const skin = new THREE.SkinnedMesh( cyl, mat ); skin.name = 'skin'; skin.position.set( - 3, 0, 1 ); skin.add( bones[ 0 ] ); skin.bind( new THREE.Skeleton( bones ) ); scene.add( skin );
	const gen = new StaticGeometryGenerator( [ skin ] ), baked = new THREE.Mesh( new THREE.BufferGeometry(), mat ); baked.name = 'baked'; baked.position.x = 6; scene.add( baked );
	let helper;
	return { scene, camera, frames: 24, frame( f ) {

		f0.move( f ); mesh.rotation.x = f * 0.1; bones[ 1 ].rotation.z = Math.sin( f * 0.3 );
		for ( let i = 0; i < 20; i ++ ) inst.setMatrixAt( i, m4.makeTranslation( Math.cos( i + f * 0.05 ) * 3, Math.sin( i + f * 0.05 ) * 2, 0 ) ); inst.instanceMatrix.needsUpdate = true;
		if ( f === 3 ) { patch(); knot.computeBoundsTree(); inst.geometry.computeBoundsTree(); batch.computeBoundsTree(); f0.geo.computeBoundsTree(); helper = new BVHHelper( mesh, 6 ); scene.add( helper ); }
		if ( f > 3 && f % 4 === 0 ) { skin.updateMatrixWorld( true ); gen.generate( baked.geometry ); if ( ! baked.geometry.boundsTree ) baked.geometry.computeBoundsTree(); else baked.geometry.boundsTree.refit(); }
		if ( f === 8 ) { const p = knot.attributes.position; for ( let i = 0; i < p.count; i ++ ) p.setY( i, p.getY( i ) * 1.3 ); p.needsUpdate = true; knot.boundsTree.refit(); helper.update(); }
		renderer.render( scene, camera );
		if ( f % 6 === 1 ) { ctx.pick( camera, scene ); const rc = new THREE.Raycaster(); rc.firstHitOnly = true; rc.setFromCamera( new THREE.Vector2( 0.1, 0.1 ), camera ); ctx.note( 'first', rc.intersectObject( mesh ).map( h => h.distance ) ); }
		if ( f === 18 ) { knot.disposeBoundsTree(); batch.disposeBoundsTree(); THREE.Mesh.prototype.raycast = kept; }

	}, dispose() { f0.dispose(); for ( const g of [ knot, cyl, inst.geometry, baked.geometry ] ) g.dispose(); inst.dispose(); batch.dispose(); skin.skeleton.dispose(); mat.dispose(); helper.dispose(); s.light.dispose(); } };

};
