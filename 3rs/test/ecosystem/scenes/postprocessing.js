// postprocessing: composer with merged effects, selective bloom, outline and SSAO's normal pass
import * as THREE from 'three';
import { EffectComposer, RenderPass, EffectPass, BloomEffect, SMAAEffect, VignetteEffect, DepthOfFieldEffect, NormalPass, SSAOEffect, OutlineEffect, SelectiveBloomEffect, GodRaysEffect, ToneMappingEffect, BlendFunction, DepthCopyPass } from 'postprocessing';
import { stage, field } from './_kit.js';
export default ctx => {

	const s = stage( ctx ), { scene, camera, renderer } = s, f0 = field( scene ); renderer.autoClear = false;
	const box = new THREE.Mesh( new THREE.BoxGeometry(), new THREE.MeshStandardMaterial( { emissive: 0xff2200 } ) ); box.name = 'box'; scene.add( box );
	const sun = new THREE.Mesh( new THREE.SphereGeometry( 0.6 ), new THREE.MeshBasicMaterial( { transparent: true, depthWrite: false } ) ); sun.position.set( 2, 1.5, - 2 ); sun.updateMatrix(); sun.frustumCulled = false; sun.matrixAutoUpdate = false; // as its god rays demo does
	const c = new EffectComposer( renderer, { frameBufferType: THREE.HalfFloatType, multisampling: 0 } ); c.setSize( 320, 180, false );
	c.addPass( new RenderPass( scene, camera ) );
	const np = new NormalPass( scene, camera ); c.addPass( np );
	const outline = new OutlineEffect( scene, camera, { blur: true, edgeStrength: 3 } ), sel = new SelectiveBloomEffect( scene, camera, { luminanceThreshold: 0.1, mipmapBlur: true } );
	const god = new GodRaysEffect( camera, sun, { samples: 16 } );
	c.addPass( new EffectPass( camera, new BloomEffect( { luminanceThreshold: 0.2 } ), new VignetteEffect(), new SSAOEffect( camera, np.texture, { samples: 4 } ) ) );
	c.addPass( new EffectPass( camera, outline ) ); c.addPass( new EffectPass( camera, sel ) ); c.addPass( new EffectPass( camera, god ) );
	c.addPass( new EffectPass( camera, new DepthOfFieldEffect( camera, { focusDistance: 0.02, bokehScale: 2 } ) ) );
	const last = new EffectPass( camera, new SMAAEffect(), new ToneMappingEffect() ); c.addPass( last );
	return { scene, camera, frames: 16, redraw: () => c.render( 0.016 ), frame( f ) {

		f0.move( f ); box.rotation.set( f * 0.1, f * 0.2, 0 );
		if ( f === 3 ) outline.selection.set( [ box, f0.ms[ 14 ], f0.ms[ 15 ] ] ); if ( f === 5 ) sel.selection.set( f0.ms.slice( 0, 12 ) );
		if ( f === 8 ) { sel.inverted = true; outline.selection.delete( box ); } if ( f === 10 ) scene.remove( f0.ms[ 14 ] ); if ( f === 12 ) c.setSize( 200, 120, false );
		c.render( 0.016 );

	}, dispose() { c.dispose(); f0.dispose(); box.geometry.dispose(); box.material.dispose(); sun.geometry.dispose(); sun.material.dispose(); s.light.dispose(); } };

};
