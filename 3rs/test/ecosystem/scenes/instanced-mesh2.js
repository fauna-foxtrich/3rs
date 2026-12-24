// @three.ez/instanced-mesh (InstancedMesh2): entities, BVH, LOD, shadow LOD, per-instance uniforms, removal
import * as THREE from 'three';
import { InstancedMesh2 } from '@three.ez/instanced-mesh';
import { stage, field } from './_kit.js';
export default ctx => {

	const s = stage( ctx ), { scene, camera, renderer } = s, f0 = field( scene );
	const geo = new THREE.SphereGeometry( 0.25, 16, 12 ), low = new THREE.BoxGeometry( 0.4, 0.4, 0.4 ), mat = new THREE.MeshStandardMaterial();
	const im = new InstancedMesh2( geo, mat, { capacity: 64, createEntities: true, renderer } ); im.name = 'im2'; im.castShadow = true;
	im.addInstances( 60, ( o, i ) => { o.position.set( i % 10 - 4.5, ( i / 10 | 0 ) - 2.5, - ( i % 4 ) * 3 ); o.color = new THREE.Color( i / 60, 0.5, 0.2 ); } );
	im.addLOD( low, mat, 14 ); im.addShadowLOD( low ); im.sortObjects = true; scene.add( im );
	const im2 = new InstancedMesh2( geo, new THREE.MeshBasicMaterial( { transparent: true, opacity: 0.5 } ), { capacity: 8, renderer } ); im2.name = 'grow'; im2.position.y = 3; scene.add( im2 );
	return { scene, camera, frames: 24, frame( f ) {

		f0.move( f ); im.updateInstances( ( o, i ) => { if ( i % 3 === 0 ) o.rotateY( 0.1 ); } );
		im2.addInstances( 3, ( o, i ) => { o.position.x = i * 0.2 - 4; } );
		if ( f === 4 ) im.computeBVH( { margin: 0.1 } ); if ( f === 8 ) im.removeInstances( 3, 4, 5, 20 ); if ( f === 10 ) im.instances[ 7 ].visible = false; if ( f === 14 ) im.addInstances( 10, ( o, i ) => o.position.set( i * 0.1, 0, 1 ) );
		renderer.render( scene, camera ); if ( f === 6 || f === 16 ) ctx.pick( camera, scene );

	}, dispose() { im.dispose(); im2.dispose(); f0.dispose(); geo.dispose(); low.dispose(); mat.dispose(); im2.material.dispose(); s.light.dispose(); } };

};
