// @react-three/fiber on its own root: props of every shape, removed props, attach, keyed lists, reparenting, primitives, portals, events, unmount
import * as THREE from 'three';
import * as React from 'react';
import { createRoot, extend, advance, useFrame, useThree, createPortal, events, act } from '@react-three/fiber';
extend( THREE );
class Marker extends THREE.Mesh { tag = 1; } // class fields, as extend()ed elements usually have
extend( { Marker } );
const V = new THREE.Vector3( 0, 2, 0 ), other = new THREE.Object3D(); other.position.set( 1, 2, 3 ); other.rotation.set( 0.1, 0.2, 0.3 );
const store = {};
function Box( { ctx, i, on, step } ) {

	const ref = React.useRef(), [ hot, setHot ] = React.useState( false );
	useFrame( ( s, d ) => { ref.current.rotation.x += d; ref.current.position.y = Math.sin( s.clock.elapsedTime + i ) * 0.3; } );
	return <mesh ref={ ref } name={ 'box' + i } position-x={ i - 3 } scale={ hot ? 1.5 : 1 } castShadow={ step !== 5 || i > 2 } receiveShadow onPointerOver={ () => { ctx.note( 'over', i ); setHot( true ); } } onPointerOut={ () => setHot( false ) } onClick={ e => { e.stopPropagation(); ctx.note( 'click', i ); } }>
		<boxGeometry args={ [ 0.7, 0.7, 0.7 ] } />{ on ? <meshStandardMaterial color={ hot ? 'hotpink' : 'orange' } /> : <meshBasicMaterial color="blue" /> }
	</mesh>;

}
function App( { ctx, step } ) {

	store.three = useThree();
	const prim = React.useMemo( () => { const g = new THREE.Group(); g.name = 'prim'; g.add( new THREE.Mesh( new THREE.SphereGeometry( 0.3 ), new THREE.MeshNormalMaterial() ) ); return g; }, [] );
	const hud = React.useMemo( () => { const g = new THREE.Group(); g.name = 'hud'; return g; }, [] );
	const list = Array.from( { length: 7 }, ( _, i ) => step >= 3 ? ( i * 3 ) % 7 : i ).filter( i => step < 4 || i !== 2 );
	return <>
		<ambientLight intensity={ 0.5 } /><directionalLight position={ [ 3, 5, 8 ] } castShadow shadow-mapSize={ [ 256, 256 ] } shadow-camera-far={ 40 }><orthographicCamera attach="shadow-camera" args={ [ - 8, 8, 8, - 8, 0.1, 50 ] } /></directionalLight>
		<fog attach="fog" args={ [ 'black', 5, 40 ] } />{ step > 1 && <color attach="background" args={ [ '#223' ] } /> }
		<group name="row" position={ step === 1 ? V : undefined } { ...( step === 2 ? { rotation: other.rotation, quaternion: undefined } : {} ) }>{ list.map( i => <Box key={ i } i={ i } ctx={ ctx } step={ step } on={ step % 2 === 0 } /> ) }</group>
		<mesh name="shapes" position={ step < 5 ? other.position : [ - 1, - 1, 0 ] } quaternion={ other.quaternion } { ...( step < 4 ? { renderOrder: 2, visible: true, layers: new THREE.Layers(), 'frustumCulled': false, up: [ 0, 0, 1 ], scale: new THREE.Vector3( 2, 1, 1 ) } : {} ) }>
			<torusGeometry args={ [ 0.5, 0.2, 8, 12 + step ] } />{ step < 3 ? <><meshBasicMaterial attach="material-0" color="red" /><meshBasicMaterial attach="material-1" color="lime" /></> : <meshStandardMaterial transparent opacity={ 0.5 } /> }
		</mesh>
		{ step % 3 !== 1 && <primitive object={ prim } position={ [ step - 3, 2, 0 ] } /> }
		<marker name="marker" tag={ step } position={ [ 0, - 2, step * 0.1 ] } matrixAutoUpdate={ step < 3 }><planeGeometry args={ [ 6, 0.2, 40, 1 ] } /><meshStandardMaterial side={ THREE.DoubleSide } /></marker>
		<instancedMesh name="inst" args={ [ null, null, 10 ] } ref={ m => { if ( m ) { for ( let i = 0; i < 10; i ++ ) m.setMatrixAt( i, new THREE.Matrix4().makeTranslation( i * 0.5 - 2, - 1.5, 0 ) ); m.instanceMatrix.needsUpdate = true; } } }><sphereGeometry args={ [ 0.15, 8, 6 ] } /><meshStandardMaterial /></instancedMesh>
		<points name="pts"><bufferGeometry><bufferAttribute attach="attributes-position" args={ [ new Float32Array( 90 ).map( ( _, i ) => Math.sin( i * 7 ) * 3 ), 3 ] } /></bufferGeometry><pointsMaterial size={ 0.1 } /></points>
		<primitive object={ hud } />{ createPortal( <mesh name="ported" position={ [ 2, 2, 0 ] }><octahedronGeometry args={ [ 0.4 ] } /><meshNormalMaterial /></mesh>, hud ) }
		<React.Suspense fallback={ null }>{ step === 6 && <Late /> }<mesh name="hidden" position={ [ - 3, 2, 0 ] }><boxGeometry /><meshNormalMaterial /></mesh></React.Suspense>
	</>;

}
let late = null;
function Late() { if ( ! late ) { let done; late = { p: new Promise( r => { done = r; } ), ok: false }; setTimeout( () => { late.ok = true; done(); }, 60 ); } if ( ! late.ok ) throw late.p; return <mesh name="late" position={ [ 0, 1, 1 ] }><boxGeometry /><meshNormalMaterial /></mesh>; }
export default async ctx => {

	const renderer = ctx.renderer(), root = createRoot( ctx.canvas );
	await root.configure( { gl: renderer, frameloop: 'never', events, size: { width: 320, height: 180, top: 0, left: 0 }, dpr: 1, shadows: true, camera: { position: [ 0, 0, 9 ], fov: 50 } } );
	let step = 0; root.render( <App ctx={ ctx } step={ 0 } /> ); await ctx.settle( () => store.three !== undefined ); await ctx.tick( 3, false );
	const ev = ( t, x, y ) => ctx.canvas.dispatchEvent( new PointerEvent( t, { clientX: x, clientY: y, bubbles: true, pointerId: 1, pointerType: 'mouse', button: 0 } ) );
	store.three.events.connect?.( ctx.canvas );
	return { scene: () => store.three.scene, camera: () => store.three.camera, frames: 50, redraw: () => renderer.render( store.three.scene, store.three.camera ), frame( f ) {

		if ( f % 6 === 5 ) root.render( <App ctx={ ctx } step={ ++ step } /> );
		if ( f % 4 === 2 ) ev( 'pointermove', 40 + f * 5, 90 ); if ( f % 10 === 3 ) { ev( 'pointerdown', 160, 90 ); ev( 'pointerup', 160, 90 ); ctx.canvas.dispatchEvent( new MouseEvent( 'click', { clientX: 160, clientY: 90, bubbles: true } ) ); }
		advance( f / 60, true );

	}, async dispose() { root.unmount(); await ctx.tick( 60, false ); delete store.three; } };

};
