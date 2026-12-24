// camera-controls, installed with the subset of THREE its README shows, driven by hand, by pointer events and by fitToBox; gsap moves objects beside it
import * as THREE from 'three';
import CameraControls from 'camera-controls';
import gsap from 'gsap';
import { stage, field } from './_kit.js';
CameraControls.install( { THREE: { Vector2: THREE.Vector2, Vector3: THREE.Vector3, Vector4: THREE.Vector4, Quaternion: THREE.Quaternion, Matrix4: THREE.Matrix4, Spherical: THREE.Spherical, Box3: THREE.Box3, Sphere: THREE.Sphere, Raycaster: THREE.Raycaster } } );
export default ctx => {

	const s = stage( ctx ), { scene, camera, renderer } = s, f0 = field( scene );
	const box = new THREE.Mesh( new THREE.BoxGeometry(), new THREE.MeshStandardMaterial() ); box.name = 'box'; scene.add( box );
	const cc = new CameraControls( camera, ctx.canvas ); cc.colliderMeshes = [ f0.ms[ 20 ] ];
	gsap.ticker.lagSmoothing( 0 );
	const tl = gsap.timeline( { repeat: - 1, yoyo: true } ).to( box.position, { x: 2, duration: 0.2 } ).to( box.rotation, { y: 3, duration: 0.2 }, 0 ).to( box.scale, { x: 2, y: 0.5, duration: 0.1 } ).to( f0.mat.color, { r: 0, duration: 0.1 }, 0 );
	gsap.to( f0.ms.slice( 0, 10 ).map( m => m.position ), { z: '+=2', duration: 0.3, stagger: 0.01 } );
	gsap.to( f0.ms[ 12 ], { visible: 0, renderOrder: 3, duration: 0.1 } ); // plain numbers on the object itself
	const pe = ( type, x, y ) => ( type === 'pointerdown' ? ctx.canvas : document ).dispatchEvent( new PointerEvent( type, { clientX: x, clientY: y, buttons: 1, pointerId: 1, pointerType: 'mouse', bubbles: true } ) );
	cc.addEventListener( 'rest', () => ctx.note( 'event', 'rest' ) ); cc.addEventListener( 'update', () => ctx.note( 'event', 'update' ) );
	return { scene, camera, frames: 60, frame( f ) {

		if ( f === 2 ) cc.rotate( 0.5, 0.2, true ); if ( f === 8 ) cc.dollyTo( 6, true ); if ( f === 14 ) cc.fitToBox( box, true ); if ( f === 25 ) cc.setLookAt( 3, 3, 9, 0, 0, 0, true );
		if ( f === 32 ) pe( 'pointerdown', 100, 80 ); if ( f > 32 && f < 38 ) pe( 'pointermove', 100 + ( f - 32 ) * 8, 80 ); if ( f === 38 ) pe( 'pointerup', 148, 80 );
		if ( f === 42 ) cc.fitToSphere( f0.g, true ); if ( f === 50 ) cc.saveState(), cc.reset( true );
		cc.update( 1 / 60 ); renderer.render( scene, camera ); ctx.note( 'cam', camera.position.toArray() );

	}, dispose() { tl.kill(); gsap.globalTimeline.clear(); cc.dispose(); f0.dispose(); box.geometry.dispose(); box.material.dispose(); s.light.dispose(); } };

};
