// rapier (its own wasm beside 3rs's): plain and instanced bodies, plus the three.js addon wrapper pattern
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { stage, field } from './_kit.js';
export default async ctx => {

	await RAPIER.init();
	const s = stage( ctx ), { scene, camera, renderer } = s, f0 = field( scene ), w = new RAPIER.World( { x: 0, y: - 9.81, z: 0 } ); w.createCollider( RAPIER.ColliderDesc.cuboid( 10, 0.1, 10 ).setTranslation( 0, - 2, 0 ) );
	const mat = new THREE.MeshStandardMaterial(), geo = new THREE.BoxGeometry( 0.5, 0.5, 0.5 ), ps = [], im = new THREE.InstancedMesh( geo, mat, 30 ), ib = []; im.name = 'im'; im.castShadow = true; scene.add( im );
	const body = ( x, y, z ) => { const b = w.createRigidBody( RAPIER.RigidBodyDesc.dynamic().setTranslation( x, y, z ) ); w.createCollider( RAPIER.ColliderDesc.cuboid( 0.25, 0.25, 0.25 ), b ); return b; };
	for ( let i = 0; i < 20; i ++ ) { const m = new THREE.Mesh( geo, mat ); m.name = 'r' + i; m.castShadow = true; scene.add( m ); ps.push( [ m, body( i % 6 * 0.6 - 1.5, i * 0.3, 0.02 * i ) ] ); } for ( let i = 0; i < 30; i ++ ) ib.push( body( i % 6 * 0.6 - 1.5, 3 + i * 0.2, 1 ) );
	const m4 = new THREE.Matrix4(), one = new THREE.Vector3( 1, 1, 1 ), q = new THREE.Quaternion(), v = new THREE.Vector3();
	return { scene, camera, frames: 50, frame( f ) { f0.move( f ); w.step(); for ( const [ m, b ] of ps ) { m.position.copy( b.translation() ); m.quaternion.copy( b.rotation() ); } ib.forEach( ( b, i ) => im.setMatrixAt( i, m4.compose( v.copy( b.translation() ), q.copy( b.rotation() ), one ) ) ); im.instanceMatrix.needsUpdate = true; if ( f % 10 === 0 ) im.computeBoundingSphere(); renderer.render( scene, camera ); if ( f === 30 ) ctx.pick( camera, scene ); }, dispose() { f0.dispose(); geo.dispose(); mat.dispose(); im.dispose(); s.light.dispose(); w.free(); } };

};
