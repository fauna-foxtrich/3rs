// @react-three/rapier: bodies of each kind, colliders, an instanced body, a joint, a sensor, impulses, bodies added and removed, the debug lines
import * as THREE from 'three';
import * as React from 'react';
import { createRoot, extend, advance, useThree, useFrame } from '@react-three/fiber';
import { Physics, RigidBody, CuboidCollider, BallCollider, InstancedRigidBodies, useSphericalJoint, useRapier } from '@react-three/rapier';
extend( THREE );
const store = {}, box = new THREE.BoxGeometry( 0.5, 0.5, 0.5 ), mat = new THREE.MeshStandardMaterial();
const inst = Array.from( { length: 12 }, ( _, i ) => ( { key: 'i' + i, position: [ i % 4 * 0.7 - 1, 3 + ( i / 4 | 0 ) * 0.8, 1 ], rotation: [ 0, i, 0 ] } ) );
function Joint() { const a = React.useRef( null ), b = React.useRef( null ); useSphericalJoint( a, b, [ [ 0, - 0.5, 0 ], [ 0, 0.5, 0 ] ] ); return <><RigidBody ref={ a } type="fixed" position={ [ - 3, 2, 0 ] }><mesh name="ja" geometry={ box } material={ mat } /></RigidBody><RigidBody ref={ b } position={ [ - 3, 1, 0.2 ] } linearVelocity={ [ 1, 0, 0 ] }><mesh name="jb" castShadow geometry={ box } material={ mat } /></RigidBody></>; }
function Kinematic() { const r = React.useRef(); useFrame( s => r.current?.setNextKinematicTranslation( { x: Math.sin( s.clock.elapsedTime * 2 ), y: - 0.8, z: 0 } ) ); return <RigidBody ref={ r } type="kinematicPosition" colliders="cuboid"><mesh name="kin" receiveShadow scale={ [ 2, 0.3, 1 ] }><boxGeometry /><meshStandardMaterial color="teal" /></mesh></RigidBody>; }
function App( { step, ctx } ) {

	store.three = useThree(); const kick = React.useRef();
	React.useEffect( () => { if ( step === 3 ) kick.current?.applyImpulse( { x: 0.2, y: 0.8, z: 0 }, true ); }, [ step ] );
	return <><ambientLight intensity={ 0.4 } /><directionalLight castShadow position={ [ 4, 6, 8 ] } />
		<React.Suspense fallback={ null }><Physics timeStep={ 1 / 60 } debug={ step === 4 } paused={ step === 6 } interpolate={ step < 5 }><Ready />
			{ Array.from( { length: 14 }, ( _, i ) => i ).filter( i => step < 2 || i % 5 !== 2 ).map( i => <RigidBody key={ i } ref={ i === 0 ? kick : undefined } name={ 'rb' + i } colliders={ i % 3 ? 'cuboid' : 'ball' } restitution={ 0.4 } position={ [ i % 5 * 0.62 - 1.3, 0.5 + ( i / 5 | 0 ) * 0.8, 0.03 * i ] } onCollisionEnter={ i === 1 ? () => ctx.note( 'hit', i ) : undefined }><mesh name={ 'b' + i } castShadow receiveShadow geometry={ box } material={ mat } /></RigidBody> ) }
			{ step >= 3 && <RigidBody colliders="hull" position={ [ 0, 4, 0 ] } scale={ 0.8 }><mesh name="late" castShadow><icosahedronGeometry args={ [ 0.4 ] } /><meshNormalMaterial /></mesh></RigidBody> }
			<group position={ [ 0.5, 0, 0 ] } rotation={ [ 0, 0.3, 0 ] }><RigidBody colliders="trimesh" type="fixed" position={ [ 2, - 1, 0 ] }><mesh name="tri" receiveShadow><torusGeometry args={ [ 0.6, 0.2, 6, 10 ] } /><meshStandardMaterial /></mesh></RigidBody></group>
			<InstancedRigidBodies instances={ inst } colliders="ball"><instancedMesh name="inst" args={ [ undefined, undefined, 12 ] } castShadow count={ 12 }><sphereGeometry args={ [ 0.25, 8, 6 ] } /><meshStandardMaterial /></instancedMesh></InstancedRigidBodies>
			<Joint /><Kinematic /><CuboidCollider name="floor" position={ [ 0, - 2, 0 ] } args={ [ 10, 0.2, 10 ] } /><BallCollider args={ [ 1 ] } position={ [ 0, 0, 3 ] } sensor onIntersectionEnter={ () => ctx.note( 'sensor', step ) } />
		</Physics></React.Suspense></>;

}
function Ready() { useRapier(); React.useEffect( () => { store.ready = true; }, [] ); return null; }
export default async ctx => {

	const renderer = ctx.renderer(), root = createRoot( ctx.canvas ); let step = 0;
	await root.configure( { gl: renderer, frameloop: 'never', size: { width: 320, height: 180, top: 0, left: 0 }, dpr: 1, shadows: 'percentage', camera: { position: [ 0, 0.5, 8 ], fov: 50 } } );
	root.render( <App step={ 0 } ctx={ ctx } /> ); await ctx.settle( () => store.ready === true ); await ctx.tick( 3, false );
	return { scene: () => store.three.scene, camera: () => store.three.camera, frames: 60, redraw: () => renderer.render( store.three.scene, store.three.camera ), frame( f ) { if ( f % 8 === 7 ) root.render( <App step={ ++ step } ctx={ ctx } /> ); advance( f / 60, true ); }, async dispose() { root.unmount(); await ctx.tick( 60, false ); delete store.three; } };

};
