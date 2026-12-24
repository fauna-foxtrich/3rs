// probe: Mesh.prototype given onBeforeRender by a profiler, on meshes that were already rendered (tools that watch or link a property do this)
import * as THREE from 'three';
import { stage, field } from '../scenes/_kit.js';
export default ctx => {

	const s = stage( ctx ), f0 = field( s.scene ), ms = f0.ms;
	return { scene: s.scene, camera: s.camera, frames: 12, frame( f ) { f0.move( f ); if ( f === 4 ) { THREE.Mesh.prototype.onBeforeRender = function () { ctx.note( 'draw', this.name ); }; }  s.renderer.render( s.scene, s.camera ); }, dispose() { f0.dispose(); s.light.dispose(); } };

};
