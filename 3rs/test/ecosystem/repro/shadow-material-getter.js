// E1, found by troika-three-text: a Mesh subclass that answers `material` with an accessor of its own, casting a shadow.
// Stock draws it. 3rs's shadow walk reads object[ kMaterial ], which only Mesh.prototype's setter fills, and throws
// "Cannot read properties of undefined (reading 'visible')" out of every renderer.render(). Main pass and picking are right.
import * as THREE from 'three';
class Label extends THREE.Mesh { get material() { return this._mine || ( this._mine = new THREE.MeshStandardMaterial() ); } set material( m ) { /* derives its own */ } }
export default ctx => {

	const renderer = ctx.renderer(); renderer.shadowMap.enabled = true;
	const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera( 50, 16 / 9, 0.1, 100 ); camera.position.z = 8;
	const light = new THREE.DirectionalLight(); light.castShadow = true; light.position.z = 5; scene.add( light );
	const geo = new THREE.BoxGeometry(); for ( let i = 0; i < 6; i ++ ) { const m = new ( i === 3 ? Label : THREE.Mesh )( geo, new THREE.MeshStandardMaterial() ); m.position.x = i * 1.5 - 4; m.castShadow = true; scene.add( m ); }
	return { scene, camera, frames: 12, frame() { renderer.render( scene, camera ); }, dispose() { geo.dispose(); light.dispose(); } };

};
