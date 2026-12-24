// @react-three/postprocessing over drei's <Select> and <Outline>, as its docs show; effects come and go
import * as THREE from 'three';
import * as React from 'react';
import { createRoot, extend, advance, useThree, events } from '@react-three/fiber';
import { EffectComposer, Bloom, Vignette, DepthOfField, Outline, Selection, Select, N8AO, SMAA } from '@react-three/postprocessing';
extend( THREE ); const store = {};
const App = ( { step } ) => { store.three = useThree(); return <><ambientLight /><directionalLight castShadow position={ [ 3, 5, 8 ] } /><Selection><EffectComposer multisampling={ 0 } autoClear={ false } enableNormalPass={ step > 1 }>{ step > 2 && <N8AO aoSamples={ 4 } denoiseSamples={ 2 } /> }<Outline blur edgeStrength={ 4 } />{ step !== 3 && <Bloom luminanceThreshold={ 0.3 } mipmapBlur /> }<DepthOfField focusDistance={ 0.02 } bokehScale={ step } /><Vignette /><SMAA /></EffectComposer>{ Array.from( { length: 24 }, ( _, i ) => <Select key={ i } enabled={ i % 4 === step }><mesh name={ 'm' + i } position={ [ i % 8 - 3.5, ( i / 8 | 0 ) - 1, 0 ] } rotation-y={ step * 0.3 } castShadow receiveShadow><boxGeometry args={ [ 0.5, 0.5, 0.5 ] } /><meshStandardMaterial emissive={ i % 3 ? 'black' : 'red' } /></mesh></Select> ) }</Selection></>; };
export default async ctx => {

	ctx.E.slow = 60; // SMAA's lookup images load on their own time
	const renderer = ctx.renderer(), root = createRoot( ctx.canvas ); await root.configure( { gl: renderer, frameloop: 'never', events, size: { width: 320, height: 180, top: 0, left: 0 }, dpr: 1, shadows: true, camera: { position: [ 0, 0, 9 ], fov: 50 } } );
	let step = 0; root.render( <App step={ 0 } /> ); await ctx.settle( () => store.three !== undefined ); await ctx.tick( 5, false );
	return { scene: () => store.three.scene, camera: () => store.three.camera, frames: 30, frame( f ) { if ( f % 6 === 5 ) root.render( <App step={ ++ step } /> ); advance( f / 60, true ); }, async dispose() { root.unmount(); await ctx.tick( 60, false ); delete store.three; } };

};
