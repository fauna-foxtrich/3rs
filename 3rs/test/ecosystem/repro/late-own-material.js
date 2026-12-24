// E2 probe: an own accessor defined over material, on meshes that were already rendered (tools that watch or link a property do this)
import * as THREE from 'three';
import { stage, field } from '../scenes/_kit.js';
export default ctx => {

	const s = stage( ctx ), f0 = field( s.scene ), ms = f0.ms;
	return { scene: s.scene, camera: s.camera, frames: 12, frame( f ) { f0.move( f ); if ( f === 4 ) { const m = new THREE.MeshBasicMaterial( { color: 0xff00ff } ); Object.defineProperty( ms[ 7 ], 'material', { get: () => m, configurable: true } ); }  s.renderer.render( s.scene, s.camera ); }, dispose() { f0.dispose(); s.light.dispose(); } };

};
