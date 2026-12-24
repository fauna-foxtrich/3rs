// three-stdlib, part 1: controls and helpers (their own older copies of three's addons, ES5-style classes among them)
import * as THREE from 'three';
import { OrbitControls, TransformControls, DragControls, TrackballControls, FlyControls, RoundedBoxGeometry, SkeletonUtils, mergeBufferGeometries, mergeVertices, Line2, LineGeometry, LineMaterial, LineSegments2, Sky, Reflector, MarchingCubes, ParametricGeometry, ConvexGeometry, DecalGeometry, TextGeometry, VertexNormalsHelper, PositionalAudioHelper, ShadowMesh, SimplifyModifier, TessellateModifier, Flow, Octree, Capsule, OBB, MeshSurfaceSampler, GroundProjectedEnv, Refractor, LightProbeHelper, RectAreaLightHelper } from 'three-stdlib';
import { stage, field } from './_kit.js';
export default ctx => {

	const s = stage( ctx ), { scene, camera, renderer } = s, f0 = field( scene ), el = ctx.canvas;
	const orbit = new OrbitControls( camera, el ); orbit.enableDamping = true; orbit.autoRotate = true;
	const mat = new THREE.MeshStandardMaterial(), box = new THREE.Mesh( new RoundedBoxGeometry( 1, 1, 1, 3, 0.1 ), mat ); box.name = 'box'; box.castShadow = true; scene.add( box );
	const tc = new TransformControls( camera, el ); tc.attach( box ); tc.addEventListener( 'dragging-changed', e => { orbit.enabled = ! e.value; ctx.note( 'drag', String( e.value ) ); } ); scene.add( tc );
	const drag = new DragControls( f0.ms.slice( 0, 24 ), camera, el ); drag.addEventListener( 'dragstart', e => ctx.note( 'dragstart', e.object.name ) );
	const lg = new LineGeometry(); lg.setPositions( Array.from( { length: 30 }, ( _, i ) => i % 3 ? Math.sin( i ) : i / 5 - 3 ) ); const line = new Line2( lg, new LineMaterial( { color: 0xff8800, linewidth: 4, resolution: new THREE.Vector2( 320, 180 ) } ) ); line.computeLineDistances(); line.name = 'line'; scene.add( line );
	const refl = new Reflector( new THREE.PlaneGeometry( 8, 4 ), { textureWidth: 64, textureHeight: 64 } ); refl.name = 'refl'; refl.rotation.x = - 1.2; refl.position.y = - 2; scene.add( refl );
	const sky = new Sky(); sky.scale.setScalar( 90 ); sky.material.uniforms.sunPosition.value.set( 1, 0.3, 0 ); scene.add( sky );
	// its Lensflare is left out: on r187 it throws in every frame (copyFramebufferToTexture took its arguments in the old order), on both sides
	const mc = new MarchingCubes( 16, mat, true, true ); mc.name = 'mc'; mc.position.set( - 2, 1.5, 0 ); scene.add( mc );
	const merged = new THREE.Mesh( mergeVertices( mergeBufferGeometries( [ new THREE.BoxGeometry(), new THREE.SphereGeometry( 0.7, 12, 8 ) ] ) ), mat ); merged.name = 'merged'; merged.position.x = 2.5; scene.add( merged );
	const conv = new THREE.Mesh( new ConvexGeometry( Array.from( { length: 20 }, ( _, i ) => new THREE.Vector3( Math.sin( i ), Math.cos( i * 2 ), Math.sin( i * 3 ) ) ) ), mat ); conv.name = 'conv'; conv.position.set( 2.5, 2, 0 ); scene.add( conv );
	merged.updateMatrixWorld(); const decal = new THREE.Mesh( new DecalGeometry( merged, new THREE.Vector3( 2.5, 0, 0.5 ), new THREE.Euler(), new THREE.Vector3( 1, 1, 1 ) ), new THREE.MeshBasicMaterial( { color: 0xff0000, polygonOffset: true, polygonOffsetFactor: - 4 } ) ); decal.name = 'decal'; scene.add( decal );
	const small = new THREE.Mesh( new SimplifyModifier().modify( new THREE.SphereGeometry( 0.8, 12, 10 ), 40 ), mat ); small.geometry.computeVertexNormals(); small.name = 'small'; small.position.set( - 2.5, - 0.5, 0 ); scene.add( small );
	const nh = new VertexNormalsHelper( small, 0.3 ); scene.add( nh ); const sh = new ShadowMesh( box ); scene.add( sh );
	const samp = new MeshSurfaceSampler( box ).build(), pt = new THREE.Vector3(); for ( let i = 0; i < 5; i ++ ) { samp.sample( pt ); ctx.note( 'sample', pt.toArray() ); }
	const oct = new Octree(); oct.fromGraphNode( merged ); ctx.note( 'oct', JSON.stringify( oct.capsuleIntersect( new Capsule( new THREE.Vector3( 2.5, 0, 0 ), new THREE.Vector3( 2.5, 1, 0 ), 0.35 ) ) ) );
	const pe = ( T, x, y ) => { for ( const t of [ el, document ] ) t.dispatchEvent( new PointerEvent( T, { clientX: x, clientY: y, button: 0, buttons: 1, pointerId: 1, pointerType: 'mouse' } ) ); };
	el.setPointerCapture = el.releasePointerCapture = () => {};
	return { scene, camera, frames: 40, frame( f ) {

		f0.move( f ); orbit.update(); if ( f === 10 ) tc.setMode( 'rotate' ); if ( f === 20 ) tc.setMode( 'scale' ); if ( f === 30 ) tc.detach(); if ( f % 10 === 3 ) pe( 'pointerdown', 172, 88 ); if ( f % 10 > 3 && f % 10 < 8 ) pe( 'pointermove', 172 + ( f % 10 ) * 5, 88 ); if ( f % 10 === 8 ) pe( 'pointerup', 200, 88 );
		mc.reset(); for ( let i = 0; i < 4; i ++ ) mc.addBall( 0.5 + 0.25 * Math.sin( i + f * 0.1 ), 0.5, 0.5, 0.5, 12 ); if ( mc.update ) mc.update(); small.rotation.y = f * 0.05; nh.update(); sh.update( new THREE.Plane( new THREE.Vector3( 0, 1, 0 ), 1.9 ), new THREE.Vector4( 4, 6, 8, 0.001 ) );
		renderer.render( scene, camera ); if ( f === 25 ) ctx.pick( camera, scene );

	}, dispose() { orbit.dispose(); tc.dispose(); drag.dispose(); f0.dispose(); refl.dispose && refl.dispose(); scene.traverse( o => { if ( o.geometry ) o.geometry.dispose(); if ( o.material ) [ o.material ].flat().forEach( m => m.dispose() ); } ); s.light.dispose(); } };

};
