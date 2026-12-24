// @react-spring/three: springs on vectors, scalars, quaternion parts, colours and uniforms, a trail, transitions that mount and unmount, an imperative api
import * as THREE from 'three';
import * as React from 'react';
import { createRoot, extend, advance, useThree, events } from '@react-three/fiber';
import { animated, useSpring, useSprings, useTransition, useTrail, to } from '@react-spring/three';
extend( THREE );
const store = {}, box = new THREE.BoxGeometry( 0.5, 0.5, 0.5 ), Fancy = animated( React.forwardRef( ( { glow, ...p }, r ) => <mesh ref={ r } { ...p }><planeGeometry /><meshBasicMaterial color={ [ glow, 0.2, 1 - glow ] } /></mesh> ) );
function App( { step } ) {

	store.three = useThree();
	const a = useSpring( { position: step % 2 ? [ 2, 1, 0 ] : [ - 2, - 1, 0 ], scale: step % 2 ? 1.6 : 1, color: step % 2 ? '#ff6d6d' : '#569aff', r: step, config: { tension: 200, friction: 12 } } );
	const [ many ] = useSprings( 12, i => ( { 'position-y': step % 3 - 1, opacity: step % 2 ? 0.3 : 1, delay: i * 15 } ), [ step ] );
	const trail = useTrail( 5, { x: step % 2 ? 1 : 0 } ), tr = useTransition( step % 2 ? [ 1, 2, 3 ] : [ 2, 4 ], { keys: x => x, from: { scale: 0.01 }, enter: { scale: 1 }, leave: { scale: 0.01 }, config: { duration: 80 } } );
	const [ m, api ] = useSpring( () => ( { rotation: [ 0, 0, 0 ], glow: 0 } ) ); store.api = api;
	return <><ambientLight intensity={ 0.5 } /><animated.directionalLight castShadow position={ [ 3, 5, 8 ] } intensity={ a.scale } />
		<animated.mesh name="main" castShadow position={ a.position } scale={ a.scale } rotation-y={ a.r } geometry={ box }><animated.meshStandardMaterial color={ a.color } /></animated.mesh>
		{ many.map( ( s, i ) => <animated.mesh key={ i } name={ 'm' + i } castShadow geometry={ box } position-x={ i * 0.6 - 3.3 } { ...{ 'position-y': s[ 'position-y' ] } }><animated.meshStandardMaterial transparent opacity={ s.opacity } /></animated.mesh> ) }
		<animated.group name="trail" position-z={ a.r.to( v => - v ) }>{ trail.map( ( s, i ) => <animated.mesh key={ i } geometry={ box } position={ to( [ s.x ], x => [ i - 2, x * 2, - 1 ] ) } visible={ s.x.to( x => x > 0.05 || i % 2 === 0 ) }><meshNormalMaterial /></animated.mesh> ) }</animated.group>
		{ tr( ( s, item ) => <animated.mesh name={ 't' + item } position={ [ item - 2.5, 1.8, 0 ] } scale={ s.scale }><sphereGeometry args={ [ 0.3, 8, 6 ] } /><meshStandardMaterial /></animated.mesh> ) }
		<Fancy name="fancy" position={ [ 0, - 2, 0 ] } { ...m } /></>;

}
export default async ctx => {

	const renderer = ctx.renderer(), root = createRoot( ctx.canvas ); let step = 0;
	await root.configure( { gl: renderer, frameloop: 'never', events, size: { width: 320, height: 180, top: 0, left: 0 }, dpr: 1, shadows: 'percentage', camera: { position: [ 0, 0, 7 ], fov: 50 } } );
	root.render( <App step={ 0 } /> ); await ctx.settle( () => store.three !== undefined && store.api !== undefined ); await ctx.tick( 3, false );
	return { scene: () => store.three.scene, camera: () => store.three.camera, frames: 70, redraw: () => renderer.render( store.three.scene, store.three.camera ), frame( f ) { if ( f % 12 === 11 ) root.render( <App step={ ++ step } /> ); if ( f === 5 ) store.api.start( { rotation: [ 1, 0.5, 0 ], glow: 1 } ); if ( f === 30 ) store.api.stop(); if ( f === 33 ) store.api.set( { rotation: [ 0, 0, 0.4 ] } ); advance( f / 60, true ); }, async dispose() { root.unmount(); await ctx.tick( 60, false ); delete store.three; delete store.api; } };

};
