// n8ao's composer pass: renders the scene itself, swaps materials on transparent objects
import * as THREE from 'three';
import { N8AOPass } from 'n8ao';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { stage, field } from './_kit.js';
export default ctx => {

	const s = stage( ctx ), { scene, camera, renderer } = s, f0 = field( scene );
	const glass = new THREE.Mesh( new THREE.BoxGeometry( 2, 2, 0.2 ), new THREE.MeshStandardMaterial( { transparent: true, opacity: 0.4 } ) ); glass.name = 'glass'; scene.add( glass );
	const c = new EffectComposer( renderer ), ao = new N8AOPass( scene, camera, 320, 180 ); ao.configuration.aoSamples = 4; ao.configuration.denoiseSamples = 2; ao.configuration.transparencyAware = true; ao.configuration.halfRes = true;
	c.addPass( ao ); c.addPass( new OutputPass() );
	return { scene, camera, frames: 12, redraw: () => c.render(), frame( f ) { f0.move( f ); glass.rotation.y = f * 0.1; if ( f === 6 ) glass.removeFromParent(); if ( f === 9 ) ao.configuration.halfRes = false; c.render(); }, dispose() { ao.dispose(); c.dispose(); f0.dispose(); glass.geometry.dispose(); glass.material.dispose(); s.light.dispose(); } };

};
