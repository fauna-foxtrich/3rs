// E2 probe: an own accessor defined over renderOrder, on meshes that were already rendered (tools that watch or link a property do this)
// (The scene also outlives the page's references here on 3rs. That is V8: a hidden class shared with another Mesh keeps the getter's closure; 3rs holds nothing.)
import * as THREE from 'three';
import { stage, field } from '../scenes/_kit.js';
export default ctx => {

	const s = stage( ctx ), f0 = field( s.scene ), ms = f0.ms;
	return { scene: s.scene, camera: s.camera, frames: 12, frame( f ) { f0.move( f ); if ( f === 4 ) { let v = 0; Object.defineProperty( ms[ 7 ], 'renderOrder', { get: () => v, set: x => { v = x; }, configurable: true } ); } if ( f === 6 ) ms[ 7 ].renderOrder = 5; s.renderer.render( s.scene, s.camera ); }, dispose() { f0.dispose(); s.light.dispose(); } };

};
