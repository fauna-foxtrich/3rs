// drei, the helpers its docs and examples lean on: Instances, Merged, Text (troika), Line, Html, Bvh, Float, Billboard, Edges, Outlines, OrbitControls, TransformControls, Detailed, RoundedBox, Center, MeshTransmission, MeshReflector, ContactShadows, Environment by lightformers, RenderTexture, Clone, Trail, Sparkles, Stars, Decal
import * as THREE from 'three';
import * as React from 'react';
import { createRoot, extend, advance, useThree, events } from '@react-three/fiber';
import { Instances, Instance, Merged, Text, Line, Bvh, Float, Billboard, Edges, Outlines, OrbitControls, TransformControls, Detailed, RoundedBox, Center, MeshTransmissionMaterial, MeshReflectorMaterial, ContactShadows, Environment, Lightformer, RenderTexture, PerspectiveCamera, Clone, Trail, Sparkles, Stars, Decal, MeshWobbleMaterial, Grid, SoftShadows, AccumulativeShadows, RandomizedLight, useFBO, Segments, Segment, Points, Point, ScrollControls, PivotControls } from '@react-three/drei';
import { preloadFont, configureTextBuilder } from 'troika-three-text';
extend( THREE );
configureTextBuilder( { useWorker: false } );
const store = {}, q = new URLSearchParams( location.search );
const mat = new THREE.MeshStandardMaterial( { color: 'teal' } ), A = new THREE.Mesh( new THREE.BoxGeometry( 0.4, 0.4, 0.4 ), mat ), B = new THREE.Mesh( new THREE.SphereGeometry( 0.3, 10, 8 ), mat );
const proto = new THREE.Group(); proto.name = 'proto'; proto.add( new THREE.Mesh( A.geometry, mat ), new THREE.Mesh( B.geometry, mat ) ); proto.children[ 1 ].position.y = 0.5;
const tex = new THREE.DataTexture( new Uint8Array( 64 ).fill( 180 ), 4, 4 ); tex.needsUpdate = true;
const GROUPS = [
	step => <><Instances limit={ 20 } range={ 15 } name="insts" castShadow><boxGeometry args={ [ 0.3, 0.3, 0.3 ] } /><meshStandardMaterial />{ Array.from( { length: 12 - step }, ( _, i ) => <Instance key={ i } color={ i % 2 ? 'red' : 'blue' } position={ [ i * 0.5 - 3, 2, 0 ] } rotation={ [ i, step, 0 ] } scale={ i === 2 ? 2 : 1 } onPointerOver={ () => store.ctx.note( 'inst', i ) } /> ) }</Instances>
		<Merged meshes={ [ A, B ] }>{ ( X, Y ) => <><X position={ [ - 3, 0, 0 ] } /><X position={ [ - 3, 1, step * 0.1 ] } /><Y position={ [ - 2, 0, 0 ] } color="red" /></> }</Merged>
		<Segments limit={ 10 } lineWidth={ 2 }>{ [ 0, 1, 2 ].map( i => <Segment key={ i } start={ [ i, 0, 0 ] } end={ [ i, 1 + step * 0.1, 0 ] } color="yellow" /> ) }</Segments><Points limit={ 10 }><pointsMaterial vertexColors size={ 0.2 } />{ [ 0, 1, 2, 3 ].map( i => <Point key={ i } position={ [ i, - 1, 0 ] } color="lime" /> ) }</Points></>,
	step => <><Bvh firstHitOnly enabled={ step !== 4 }><mesh name="knot"><torusKnotGeometry args={ [ 0.6, 0.2, 64, 8 ] } /><meshStandardMaterial /><Edges threshold={ 20 } color="white" /><Outlines thickness={ 0.05 } color="red" /></mesh></Bvh>
		<Float speed={ 4 } floatIntensity={ 2 }><Text name="text" castShadow receiveShadow font="/assets/fonts/ttf/kenpixel.ttf" fontSize={ 0.5 } position={ [ 0, 1.6, 0 ] } outlineWidth={ step > 2 ? 0.03 : 0 }>{ 'step ' + step }</Text></Float>
		<Billboard position={ [ - 2, 0, 0 ] }><mesh><planeGeometry /><meshBasicMaterial color="purple" side={ THREE.DoubleSide } /></mesh></Billboard>
		<Line points={ [ [ - 3, - 1, 0 ], [ 0, - 2, 0 ], [ 3, - 1, step * 0.2 ] ] } color="orange" lineWidth={ 3 } /><Center top><RoundedBox args={ [ 0.6, 0.6, 0.6 ] } radius={ 0.1 }><meshStandardMaterial color="gold" /></RoundedBox></Center></>,
	step => <><Detailed distances={ [ 0, 9, 14 ] } position={ [ - 2, 1, step - 3 ] }><mesh><sphereGeometry args={ [ 0.5, 24, 16 ] } /><meshNormalMaterial /></mesh><mesh><sphereGeometry args={ [ 0.5, 8, 6 ] } /><meshNormalMaterial /></mesh><mesh><boxGeometry /><meshNormalMaterial /></mesh></Detailed>
		<Clone object={ proto } position={ [ 1, 1, 0 ] } castShadow inject={ step > 3 ? <meshNormalMaterial /> : null } /><Clone object={ proto } position={ [ 2, 1, 0 ] } deep />
		<Trail width={ 1 } length={ 4 } color="cyan" attenuation={ t => t * t }><mesh position={ [ step * 0.5 - 1, - 1, 0 ] }><sphereGeometry args={ [ 0.1 ] } /><meshBasicMaterial /></mesh></Trail>
		<Sparkles count={ 10 } scale={ 3 } size={ 4 } /><Stars count={ 50 } radius={ 20 } /><Grid args={ [ 10, 10 ] } position={ [ 0, - 1.5, 0 ] } />
		<mesh name="decaled" position={ [ 0, 1, 0 ] }><boxGeometry /><meshStandardMaterial /><Decal position={ [ 0, 0, 0.5 ] } scale={ 0.5 } map={ tex } /></mesh></>,
	step => <><TransformControls position={ [ - 1, 0, 0 ] } mode={ step % 2 ? 'rotate' : 'translate' }><mesh name="held"><boxGeometry /><meshStandardMaterial /></mesh></TransformControls><PivotControls anchor={ [ 0, 0, 0 ] } depthTest={ false } scale={ 0.8 }><mesh name="pivoted" position={ [ 2, 0, 0 ] }><boxGeometry args={ [ 0.5, 0.5, 0.5 ] } /><meshStandardMaterial /></mesh></PivotControls></>,
	step => <><Environment resolution={ 32 } frames={ 1 }><Lightformer position={ [ 0, 5, 0 ] } scale={ 5 } intensity={ 2 } /><Lightformer form="ring" position={ [ 4, 0, 0 ] } color="red" /></Environment>
		<mesh name="glass"><sphereGeometry args={ [ 0.8, 24, 16 ] } /><MeshTransmissionMaterial samples={ 2 } resolution={ 32 } thickness={ 0.3 } backside={ step > 3 } /></mesh>
		<mesh rotation-x={ - Math.PI / 2 } position-y={ - 1 }><planeGeometry args={ [ 8, 8 ] } /><MeshReflectorMaterial resolution={ 64 } mirror={ 0.7 } blur={ [ 20, 10 ] } mixBlur={ 1 } /></mesh>
		<ContactShadows resolution={ 64 } position={ [ 0, - 0.9, 0 ] } frames={ step < 4 ? Infinity : 1 } /><mesh name="screen" position={ [ 2, 1, 0 ] }><boxGeometry /><meshStandardMaterial><RenderTexture attach="map" width={ 64 } height={ 64 }><PerspectiveCamera makeDefault position={ [ 0, 0, 4 ] } /><mesh rotation={ [ 0, step, 0 ] }><boxGeometry /><meshNormalMaterial /></mesh></RenderTexture></meshStandardMaterial></mesh></>
];
function App( { step, k } ) { store.three = useThree(); return <><ambientLight /><directionalLight castShadow position={ [ 3, 5, 8 ] } /><group name="field">{ Array.from( { length: 30 }, ( _, i ) => <mesh key={ i } geometry={ B.geometry } material={ mat } position={ [ i % 10 - 4.5, i / 10 | 0, - 4 ] } castShadow receiveShadow /> ) }</group>{ GROUPS[ k ]( step ) }<OrbitControls makeDefault autoRotate enableDamping /></>; }
export async function drei( ctx, k ) {

	store.ctx = ctx; const renderer = ctx.renderer(), root = createRoot( ctx.canvas );
	await root.configure( { gl: renderer, frameloop: 'never', events, size: { width: 320, height: 180, top: 0, left: 0 }, dpr: 1, shadows: true, camera: { position: [ 0, 0, 9 ], fov: 50 } } );
	if ( k === 1 ) { let ok = false; preloadFont( { font: '/assets/fonts/ttf/kenpixel.ttf', characters: 'step 0123456789' }, () => { ok = true; } ); await ctx.settle( () => ok ); }
	let step = 0; root.render( <App step={ 0 } k={ k } /> ); await ctx.settle( () => store.three !== undefined ); await ctx.tick( 20, false ); store.three.events.connect?.( ctx.canvas );
	const ev = ( t, x, y ) => ctx.canvas.dispatchEvent( new PointerEvent( t, { clientX: x, clientY: y, bubbles: true, pointerId: 1, pointerType: 'mouse', button: 0 } ) );
	return { scene: () => store.three.scene, camera: () => store.three.camera, frames: 36, redraw: () => renderer.render( store.three.scene, store.three.camera ), frame( f ) { if ( f % 6 === 5 ) root.render( <App step={ ++ step } k={ k } /> ); if ( f % 4 === 1 ) ev( 'pointermove', 60 + f * 5, 50 + f ); advance( f / 60, true ); }, async dispose() { root.unmount(); await ctx.tick( 60, false ); delete store.three; } };

}
