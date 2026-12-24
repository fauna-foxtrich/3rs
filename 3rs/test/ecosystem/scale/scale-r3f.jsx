// the same n meshes written the R3F way. ?mat= as scale-plain; &with=events,frame,orbit,composer,bvh,env,text,... adds what apps add
// mat=geo: a geometry each, one material (drei <Bvh> gives only the first mesh of a shared geometry its raycast);
// &with=ray casts the scene once at frame 2 (as a pointer would); &with=rapier puts each mesh in a RigidBody (no gravity)
import * as THREE from 'three';
import * as React from 'react';
import { createRoot, extend, advance, useThree, useFrame, events } from '@react-three/fiber';
import * as D from '@react-three/drei';
import { Physics, RigidBody } from '@react-three/rapier';
import { InstancedMesh2 } from '@three.ez/instanced-mesh';
import { EffectComposer, Bloom, Vignette, N8AO, Outline, Selection, Select } from '@react-three/postprocessing';
extend( THREE ); const store = {}, g = new THREE.BoxGeometry(), m = new THREE.MeshStandardMaterial();
const proto = new THREE.Group(); proto.add( new THREE.Mesh( g, m ) );
function Ready() { React.useEffect( () => { store.ready = true; }, [] ); return null; }
const pos = i => [ i % 100 - 50, ( i / 100 | 0 ) % 60 - 30, - ( i / 6000 | 0 ) * 2 ];
const Mesh = ( { i, mat, on, move } ) => { const r = React.useRef(); useFrame( s => { if ( move && i % 10 === 0 ) r.current.rotation.y = s.clock.elapsedTime; } ); const p = { ref: r, position: pos( i ), castShadow: i % 2 === 0, ...( on ? { onClick: () => {}, onPointerOver: () => {} } : {} ) }; return mat === 'shared' ? <mesh { ...p } geometry={ g } material={ m } /> : mat === 'geo' ? <mesh { ...p } material={ m }><boxGeometry /></mesh> : mat === 'own' ? <mesh { ...p } geometry={ g }><meshStandardMaterial /></mesh> : <mesh { ...p }><boxGeometry /><meshStandardMaterial /></mesh>; };
const EXTRA = {
	im2: () => { const o = React.useMemo( () => { const x = new InstancedMesh2( new THREE.SphereGeometry( 0.2, 8, 6 ), m, { capacity: 8 } ); x.addInstances( 5, ( e, i ) => e.position.set( i, 0, 1 ) ); return x; }, [] ); return <primitive object={ o } />; }, im2lod: () => { const o = React.useMemo( () => { const x = new InstancedMesh2( new THREE.SphereGeometry( 0.2, 8, 6 ), m, { capacity: 8 } ); x.addInstances( 5, ( e, i ) => e.position.set( i, 0, 1 ) ); x.addLOD( new THREE.BoxGeometry(), m, 14 ); return x; }, [] ); return <primitive object={ o } />; },
	orbit: () => <D.OrbitControls makeDefault />, camera: () => <D.PerspectiveCamera makeDefault position={ [ 0, 0, 60 ] } far={ 500 } />, env: () => <D.Environment resolution={ 16 }><D.Lightformer /></D.Environment>, contact: () => <D.ContactShadows resolution={ 64 } />, text: () => <D.Billboard><mesh geometry={ g } material={ m } /></D.Billboard>,
	float: () => <D.Float><mesh geometry={ g } material={ m } /></D.Float>, line: () => <D.Line points={ [ [ 0, 0, 0 ], [ 9, 9, 9 ] ] } />, instances: () => <D.Instances limit={ 9 }><boxGeometry /><meshStandardMaterial /><D.Instance /><D.Instance position={ [ 1, 1, 1 ] } /></D.Instances>, merged: () => <D.Merged meshes={ [ proto.children[ 0 ] ] }>{ X => <X position={ [ 1, 2, 3 ] } /> }</D.Merged>,
	transform: () => <D.TransformControls><mesh geometry={ g } material={ m } /></D.TransformControls>, pivot: () => <D.PivotControls><mesh geometry={ g } material={ m } /></D.PivotControls>, detailed: () => <D.Detailed distances={ [ 0, 50 ] }><mesh geometry={ g } material={ m } /><mesh geometry={ g } material={ m } /></D.Detailed>, clone: () => <D.Clone object={ proto } />, edges: () => <mesh geometry={ g } material={ m }><D.Edges /></mesh>, outlines: () => <mesh geometry={ g } material={ m }><D.Outlines /></mesh>,
	sparkles: () => <D.Sparkles />, stars: () => <D.Stars count={ 50 } />, grid: () => <D.Grid />, center: () => <D.Center><mesh geometry={ g } material={ m } /></D.Center>, transmission: () => <mesh geometry={ g }><D.MeshTransmissionMaterial samples={ 2 } resolution={ 32 } /></mesh>, reflector: () => <mesh><planeGeometry /><D.MeshReflectorMaterial resolution={ 32 } mirror={ 1 } /></mesh>, trail: () => <D.Trail><mesh geometry={ g } material={ m } /></D.Trail>, gizmo: () => <D.GizmoHelper><D.GizmoViewport /></D.GizmoHelper>, html: () => <group><D.Html>x</D.Html></group>, softshadows: () => <D.SoftShadows />, bounds: () => <D.Bounds><mesh geometry={ g } material={ m } /></D.Bounds>, sky: () => <D.Sky />,
	composer: () => <EffectComposer multisampling={ 0 }><Bloom mipmapBlur /><Vignette /></EffectComposer>, normal: () => <EffectComposer multisampling={ 0 } enableNormalPass><Vignette /></EffectComposer>, n8ao: () => <EffectComposer multisampling={ 0 }><N8AO aoSamples={ 2 } denoiseSamples={ 2 } /></EffectComposer>, outline: () => <Selection><EffectComposer multisampling={ 0 } autoClear={ false }><Outline /></EffectComposer><Select enabled><mesh geometry={ g } material={ m } /></Select></Selection>
};
export default async ctx => {

	const n = + ctx.q.get( 'n' ), mat = ctx.q.get( 'mat' ), w = ( ctx.q.get( 'with' ) || '' ).split( ',' ).filter( Boolean ), renderer = ctx.renderer(), root = createRoot( ctx.canvas );
	await root.configure( { gl: renderer, frameloop: 'never', events, size: { width: 320, height: 180, top: 0, left: 0 }, dpr: 1, shadows: 'percentage', camera: { position: [ 0, 0, 60 ], far: 500, fov: 60 } } );
	const App = () => { store.three = useThree(); const f = <>{ Array.from( { length: n }, ( _, i ) => <Mesh key={ i } i={ i } mat={ mat } on={ w.includes( 'events' ) } move={ ! w.includes( 'still' ) } /> ) }</>; const f1 = w.includes( 'rapier' ) ? <React.Suspense fallback={ null }><Physics gravity={ [ 0, 0, 0 ] } timeStep={ 1 / 60 }><Ready />{ Array.from( { length: n }, ( _, i ) => <RigidBody key={ i } colliders="cuboid" position={ pos( i ) }><mesh castShadow={ i % 2 === 0 } geometry={ g } material={ m } /></RigidBody> ) }</Physics></React.Suspense> : f;
		return <><directionalLight castShadow position={ [ 3, 5, 8 ] } />{ w.includes( 'bvh' ) ? <D.Bvh firstHitOnly>{ f1 }</D.Bvh> : f1 }{ w.filter( k => EXTRA[ k ] ).map( k => <React.Fragment key={ k }>{ EXTRA[ k ]() }</React.Fragment> ) }</>; };
	root.render( <App /> ); await ctx.settle( () => store.three !== undefined && ( ! w.includes( 'rapier' ) || store.ready === true ) ); await ctx.tick( 5, false );
	if ( w.includes( 'events' ) ) store.three.events.connect?.( ctx.canvas );
	return { scene: () => store.three.scene, camera: () => store.three.camera, frames: 8, frame( f ) { if ( f === 2 && w.includes( 'ray' ) ) { const r = new THREE.Raycaster(); r.firstHitOnly = true; for ( let i = 0; i < 40; i ++ ) { r.setFromCamera( new THREE.Vector2( Math.sin( i ) * 0.8, Math.cos( i ) * 0.8 ), store.three.camera ); r.intersectObject( store.three.scene, true ); } } advance( f / 60 + 1, true ); } };

};
