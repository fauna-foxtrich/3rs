// what the scenes share: a camera, lights, and a field of plain meshes to give the kernels work beside the library's objects
import * as THREE from 'three';
export function field( scene, n = 48, z = - 4 ) {

	const geo = new THREE.IcosahedronGeometry( 0.35, 1 ), mat = new THREE.MeshStandardMaterial( { color: 0x88aacc } ), ms = [];
	const g = new THREE.Group(); g.name = 'field'; scene.add( g );
	for ( let i = 0; i < n; i ++ ) { const m = new THREE.Mesh( geo, mat ); m.name = 'f' + i; m.position.set( ( i % 12 - 5.5 ), ( i / 12 | 0 ) - 1.5, z ); m.castShadow = m.receiveShadow = true; ( i % 5 ? g : ms.length ? ms[ ms.length - 1 ] : g ).add( m ); ms.push( m ); }
	return { ms, geo, mat, g, move( f ) { for ( let i = 0; i < ms.length; i += 3 ) ms[ i ].rotation.set( f * 0.05, i, 0 ); g.position.y = Math.sin( f * 0.2 ) * 0.2; }, dispose() { geo.dispose(); mat.dispose(); g.removeFromParent(); } };

}
export function stage( ctx, { shadows = true, z = 9 } = {} ) {

	const renderer = ctx.renderer(); renderer.shadowMap.enabled = shadows;
	const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera( 50, 320 / 180, 0.1, 200 ); camera.position.z = z;
	const light = new THREE.DirectionalLight( 0xffffff, 2 ); light.position.set( 4, 6, 8 ); light.castShadow = shadows; scene.add( light, new THREE.AmbientLight( 0xffffff, 0.4 ) );
	return { renderer, scene, camera, light };

}
