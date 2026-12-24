// n meshes in plain three.js: what the framework scenes beside it are measured against. ?n= &mat=shared|own|jsx (jsx: a geometry and a material each)
import * as THREE from 'three';
import { computeBoundsTree, acceleratedRaycast } from 'three-mesh-bvh';
import CameraControls from 'camera-controls';
CameraControls.install( { THREE } );
// ?touch=: (fit: camera-controls fitToSphere over the scene) what an app or a library does to every mesh ONCE, before frame 2
const V = new THREE.Vector3(), M4 = new THREE.Matrix4(), TOUCH = {
	world: ms => ms.forEach( o => M4.copy( o.matrixWorld ) ), local: ms => ms.forEach( o => M4.copy( o.matrix ) ), applyMatrix4: ms => ms.forEach( o => V.set( 0, 0, 0 ).applyMatrix4( o.matrixWorld ) ), getWorldPosition: ms => ms.forEach( o => o.getWorldPosition( V ) ), localToWorld: ms => ms.forEach( o => o.localToWorld( V.set( 0, 0, 0 ) ) ),
	box3: ( ms, s ) => new THREE.Box3().setFromObject( s ), clone: ( ms, s ) => s.clone(), json: ( ms, s ) => s.toJSON(), distance: ms => ms.forEach( o => V.setFromMatrixPosition( o.matrixWorld ) ), modelView: ms => ms.forEach( o => M4.copy( o.modelViewMatrix ) ),
	raycast: ( ms, s, c ) => { const r = new THREE.Raycaster(); for ( let i = 0; i < 40; i ++ ) { r.setFromCamera( new THREE.Vector2( Math.sin( i ) * 0.8, Math.cos( i ) * 0.8 ), c ); r.intersectObject( s, true ); } },
	bvh: ( ms, s, c ) => { for ( const o of ms ) { o.raycast = acceleratedRaycast; o.geometry.boundsTree || computeBoundsTree.call( o.geometry ); } TOUCH.raycast( ms, s, c ); }, fit: ( ms, s, c, canvas ) => new CameraControls( c, canvas ).fitToSphere( s, false ), attach: ( ms, s ) => { const g = new THREE.Group(); s.add( g ); ms.forEach( o => g.attach( o ) ); }
};
export default ctx => {

	const n = + ctx.q.get( 'n' ), own = ctx.q.get( 'mat' ), r = ctx.renderer(); r.shadowMap.enabled = true;
	const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera( 60, 16 / 9, 0.1, 500 ); camera.position.z = 60; const l = new THREE.DirectionalLight(); l.position.set( 3, 5, 8 ); l.castShadow = true; scene.add( l );
	const g = new THREE.BoxGeometry(), m = new THREE.MeshStandardMaterial(), ms = []; for ( let i = 0; i < n; i ++ ) { const o = new THREE.Mesh( own === 'jsx' ? new THREE.BoxGeometry() : g, own === 'shared' ? m : new THREE.MeshStandardMaterial() ); o.position.set( i % 100 - 50, ( i / 100 | 0 ) % 60 - 30, - ( i / 6000 | 0 ) * 2 ); o.castShadow = i % 2 === 0; ms.push( o ); scene.add( o ); }
	return { scene, camera, frames: + ( ctx.q.get( 'frames' ) || 8 ), frame( f ) { if ( f === 2 && ctx.q.get( 'touch' ) ) TOUCH[ ctx.q.get( 'touch' ) ]( ms, scene, camera, ctx.canvas ); for ( let i = 0; i < n; i += 10 ) ms[ i ].rotation.y = f; r.render( scene, camera ); } };

};
