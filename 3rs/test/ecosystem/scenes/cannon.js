// cannon-es with its debugger: bodies copied to meshes each frame, as every cannon-es example does ( position.copy( body.position ) )
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import CannonDebugger from 'cannon-es-debugger';
import { stage, field } from './_kit.js';
export default ctx => {

	const s = stage( ctx ), { scene, camera, renderer } = s, f0 = field( scene ), w = new CANNON.World( { gravity: new CANNON.Vec3( 0, - 9.8, 0 ) } );
	const ground = new CANNON.Body( { type: CANNON.Body.STATIC, shape: new CANNON.Plane() } ); ground.quaternion.setFromEuler( - Math.PI / 2, 0, 0 ); ground.position.y = - 2; w.addBody( ground );
	const pairs = [], mat = new THREE.MeshStandardMaterial(), bg = new THREE.BoxGeometry( 0.6, 0.6, 0.6 ), sg = new THREE.SphereGeometry( 0.35 );
	const add = i => { const box = i % 2, b = new CANNON.Body( { mass: 1, shape: box ? new CANNON.Box( new CANNON.Vec3( 0.3, 0.3, 0.3 ) ) : new CANNON.Sphere( 0.35 ) } ); b.position.set( ( i % 5 ) * 0.7 - 1.5, 1 + ( i / 5 | 0 ) * 0.7, i * 0.01 ); w.addBody( b ); const m = new THREE.Mesh( box ? bg : sg, mat ); m.name = 'b' + i; m.castShadow = m.receiveShadow = true; scene.add( m ); pairs.push( [ m, b ] ); };
	for ( let i = 0; i < 20; i ++ ) add( i );
	const dbg = new CannonDebugger( scene, w, {} );
	return { scene, camera, frames: 60, frame( f ) { f0.move( f ); w.fixedStep(); for ( const [ m, b ] of pairs ) { m.position.copy( b.position ); m.quaternion.copy( b.quaternion ); } dbg.update(); if ( f === 20 ) { const [ m, b ] = pairs.splice( 3, 1 )[ 0 ]; scene.remove( m ); w.removeBody( b ); } if ( f === 25 ) add( 21 ); renderer.render( scene, camera ); if ( f === 40 ) ctx.pick( camera, scene ); }, dispose() { f0.dispose(); bg.dispose(); sg.dispose(); mat.dispose(); s.light.dispose(); } };

};
