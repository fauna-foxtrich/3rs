// probe: Object3D.prototype patched by a tool: add, remove and updateMatrixWorld counted, on meshes that were already rendered (tools that watch or link a property do this)
import * as THREE from 'three';
import { stage, field } from '../scenes/_kit.js';
export default ctx => {

	const s = stage( ctx ), f0 = field( s.scene ), ms = f0.ms;
	return { scene: s.scene, camera: s.camera, frames: 12, frame( f ) { f0.move( f ); if ( f === 4 ) { const P = THREE.Object3D.prototype; for ( const k of [ 'add', 'remove', 'updateMatrixWorld' ] ) { const o = P[ k ]; let n = 0; P[ k ] = function ( ...a ) { n ++; if ( n % 50 === 1 ) ctx.note( k, n ); return o.apply( this, a ); }; } } if ( f === 6 ) { const m = new THREE.Mesh( f0.geo, f0.mat ); m.name = 'new'; m.position.y = 3; s.scene.add( m ); } if ( f === 8 ) s.scene.remove( ms[ 20 ] ); s.renderer.render( s.scene, s.camera ); }, dispose() { f0.dispose(); s.light.dispose(); } };

};
