// E2 probe: an own accessor defined over geometry, on meshes that were already rendered (tools that watch or link a property do this)
import * as THREE from 'three';
import { stage, field } from '../scenes/_kit.js';
export default ctx => {

	const s = stage( ctx ), f0 = field( s.scene ), ms = f0.ms;
	return { scene: s.scene, camera: s.camera, frames: 12, frame( f ) { f0.move( f ); if ( f === 4 ) { const g = new THREE.BoxGeometry( 1.2, 1.2, 1.2 ); Object.defineProperty( ms[ 7 ], 'geometry', { get: () => g, configurable: true } ); }  s.renderer.render( s.scene, s.camera ); }, dispose() { f0.dispose(); s.light.dispose(); } };

};
