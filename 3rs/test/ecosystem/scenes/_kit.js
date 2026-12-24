// what the scenes share: a camera, lights, and a field of plain meshes to give the kernels work beside the library's objects
import * as THREE from 'three';
export function field( scene, n = 48, z = - 4 ) {

	const geo = new THREE.IcosahedronGeometry( 0.35, 1 ), mat = new THREE.MeshStandardMaterial( { color: 0x88aacc } ), ms = [];
	const g = new THREE.Group(); g.name = 'field'; scene.add( g );
	for ( let i = 0; i < n; i ++ ) { const m = new THREE.Mesh( geo, mat ); m.name = 'f' + i; m.position.set( ( i % 12 - 5.5 ), ( i / 12 | 0 ) - 1.5, z ); m.castShadow = m.receiveShadow = true; ( i % 5 ? g : ms.length ? ms[ ms.length - 1 ] : g ).add( m ); ms.push( m ); }
	return { ms, geo, mat, g, move( f ) { edit( f, ms, geo, mat ); for ( let i = 0; i < ms.length; i += 3 ) ms[ i ].rotation.set( f * 0.05, i, 0 ); g.position.y = Math.sin( f * 0.2 ) * 0.2; }, dispose() { geo.dispose(); mat.dispose(); if ( ms[ 4 ].material !== mat ) ms[ 4 ].material.dispose(); g.removeFromParent(); } };

}
export function stage( ctx, { shadows = true, z = 9 } = {} ) {

	const renderer = ctx.renderer(); renderer.shadowMap.enabled = shadows;
	const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera( 50, 320 / 180, 0.1, 200 ); camera.position.z = z;
	const light = new THREE.DirectionalLight( 0xffffff, 2 ); light.position.set( 4, 6, 8 ); light.castShadow = shadows; scene.add( light, new THREE.AmbientLight( 0xffffff, 0.4 ) );
	return { renderer, scene, camera, light };

}

// what an app does to its own meshes meanwhile: shadows off and on, vertices written, an attribute replaced, a material changed
function edit( f, ms, geo, mat ) {

	if ( f === 9 ) for ( let i = 0; i < 12; i += 2 ) ms[ i ].castShadow = false;
	if ( f === 11 ) { const p = geo.attributes.position; for ( let i = 0; i < p.count; i ++ ) p.setX( i, p.getX( i ) * 1.4 ); p.needsUpdate = true; geo.computeBoundingSphere(); geo.computeBoundingBox(); }
	if ( f === 15 ) { const p = geo.attributes.position.clone(); for ( let i = 0; i < p.count; i ++ ) p.setY( i, p.getY( i ) * 1.2 ); geo.setAttribute( 'position', p ); geo.computeBoundingSphere(); }
	if ( f === 17 ) { ms[ 0 ].castShadow = true; mat.color.set( 0x44ff88 ); ms[ 4 ].material = mat.clone(); ms[ 4 ].material.color.set( 0xff0000 ); }

}
