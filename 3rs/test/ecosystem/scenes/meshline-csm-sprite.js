// three small, very common ones in a scene: meshline, three-custom-shader-material, three-spritetext
import * as THREE from 'three';
import { MeshLineGeometry, MeshLineMaterial, raycast } from 'meshline';
import CSM from 'three-custom-shader-material/vanilla';
import SpriteText from 'three-spritetext';
import { stage, field } from './_kit.js';
export default ctx => {

	const s = stage( ctx ), { scene, camera, renderer } = s, f0 = field( scene );
	const pts = f => Array.from( { length: 40 }, ( _, i ) => new THREE.Vector3( i / 5 - 4, Math.sin( i * 0.4 + f * 0.2 ), 1 ) );
	const lg = new MeshLineGeometry(); lg.setPoints( pts( 0 ), p => 1 - p ); const lm = new MeshLineMaterial( { color: 0xff00ff, lineWidth: 0.2, resolution: new THREE.Vector2( 320, 180 ) } ), line = new THREE.Mesh( lg, lm ); line.name = 'line'; line.raycast = raycast; scene.add( line );
	const csm = new CSM( { baseMaterial: THREE.MeshPhysicalMaterial, vertexShader: 'uniform float t; void main(){ csm_Position = position * ( 1. + .2 * sin( t + position.y * 5. ) ); }', fragmentShader: 'void main(){ csm_DiffuseColor = vec4( 1., .5, .1, 1. ); }', uniforms: { t: { value: 0 } }, roughness: 0.3 } );
	const ball = new THREE.Mesh( new THREE.SphereGeometry( 0.8, 24, 16 ), csm ); ball.name = 'csm'; ball.castShadow = true; ball.customDepthMaterial = new CSM( { baseMaterial: THREE.MeshDepthMaterial, vertexShader: csm.vertexShader || 'void main(){}', depthPacking: THREE.RGBADepthPacking } ); scene.add( ball );
	const text = new SpriteText( 'hello', 0.8, 'white' ); text.name = 'text'; text.position.set( - 2, - 1.5, 1 ); scene.add( text );
	return { scene, camera, frames: 20, frame( f ) { f0.move( f ); lg.setPoints( pts( f ), p => 1 - p ); csm.uniforms.t.value = f * 0.1; if ( f === 5 ) { text.text = 'goodbye'; text.color = 'red'; } if ( f === 9 ) { const c = csm.clone(); ball.material = c; } if ( f === 12 ) { const c = text.clone(); c.position.x = 2; scene.add( c ); } renderer.render( scene, camera ); if ( f === 10 ) ctx.pick( camera, scene ); }, dispose() { f0.dispose(); lg.dispose(); lm.dispose(); csm.dispose(); ball.material.dispose(); ball.customDepthMaterial.dispose(); ball.geometry.dispose(); text.material.map.dispose(); text.material.dispose(); s.light.dispose(); } };

};
