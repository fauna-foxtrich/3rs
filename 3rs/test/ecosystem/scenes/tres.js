// TresJS (Vue): its canvas and custom renderer, reactive props, v-if and v-for changes, events; and what Vue users do by hand, a mesh inside ref() and reactive()
import * as THREE from 'three';
import { createApp, h, ref, reactive, shallowRef, toRaw, defineComponent, nextTick, onMounted, markRaw } from 'vue';
import { TresCanvas, useTres, useLoop, extend } from '@tresjs/core';
extend( THREE );
export default async ctx => {

	ctx.canvas.remove(); const el = document.createElement( 'div' ); el.style.cssText = 'position:absolute;left:0;top:0;width:320px;height:180px'; document.body.appendChild( el );
	const st = reactive( { step: 0, x: 0, color: 'orange', show: true, items: [ 0, 1, 2, 3, 4, 5, 6 ] } ), store = {};
	const C = name => ( p, s ) => h( name, p, s );
	const Inner = defineComponent( { setup() {

		const t = useTres(); store.t = t; const box = shallowRef(), deep = ref( null );
		useLoop().onBeforeRender( ( { elapsed } ) => { if ( box.value ) box.value.rotation.y = elapsed; if ( deep.value ) deep.value.position.y = Math.sin( elapsed ) - 1; } ); // the second writes through Vue's deep proxy
		const raw = markRaw( new THREE.Mesh( new THREE.TorusGeometry( 0.4, 0.15, 8, 16 ), new THREE.MeshNormalMaterial() ) ); raw.name = 'raw';
		return () => [
			h( 'TresPerspectiveCamera', { position: [ 0, 0, 9 ], fov: 50, lookAt: [ 0, 0, 0 ] } ), h( 'TresAmbientLight', { intensity: 0.5 } ), h( 'TresDirectionalLight', { position: [ 3, 5, 8 ], castShadow: true, 'shadow-camera-far': 40 } ),
			h( 'TresGroup', { name: 'row', 'position-x': st.x, rotation: st.step > 3 ? new THREE.Euler( 0, 0.2, 0 ) : [ 0, 0, 0 ] }, st.items.map( i => h( 'TresMesh', { key: i, name: 'm' + i, position: [ i - 3, 0, 0 ], castShadow: true, receiveShadow: true, scale: st.step > i ? 1.3 : 1, onClick: e => ctx.note( 'click', i ), onPointerenter: () => ctx.note( 'enter', i ) }, [ h( 'TresBoxGeometry', { args: [ 0.6, 0.6, 0.6 + ( st.step % 2 ) * 0.3 ] } ), h( st.step < 4 ? 'TresMeshStandardMaterial' : 'TresMeshPhongMaterial', { color: st.color } ) ] ) ) ),
			h( 'TresMesh', { ref: box, name: 'box', position: [ 0, 2, 0 ], visible: st.step !== 2 }, [ h( 'TresSphereGeometry' ), h( 'TresMeshStandardMaterial', { color: '#0f8', transparent: true, opacity: 0.6 } ) ] ),
			h( 'TresMesh', { ref: deep, name: 'deep' }, [ h( 'TresBoxGeometry', { args: [ 0.4, 0.4, 0.4 ] } ), h( 'TresMeshBasicMaterial', { color: 'red' } ) ] ),
			st.show ? h( 'primitive', { object: raw, position: [ - 3, 2, 0 ] } ) : null,
			h( 'TresPoints', { name: 'pts' }, [ h( 'TresBufferGeometry', { position: [ new Float32Array( 60 ).map( ( _, i ) => Math.sin( i * 5 ) * 3 ), 3 ] } ), h( 'TresPointsMaterial', { size: 0.1 } ) ] )
		];

	} } );
	const app = createApp( { render: () => h( TresCanvas, { clearColor: '#112', shadows: true, windowSize: false, dpr: 1, antialias: false, preserveDrawingBuffer: true }, { default: () => h( Inner ) } ) } ); app.config.compilerOptions.isCustomElement = t => t.startsWith( 'Tres' ); app.mount( el );
	const u = x => toRaw( x && x.isRef !== undefined || x && x.__v_isRef ? x.value : x );
	await ctx.settle( () => store.t && u( store.t.camera && store.t.camera.activeCamera || store.t.camera ) ); await ctx.tick( 5, false );
	const renderer = u( store.t.renderer.instance || store.t.renderer ), scene = u( store.t.scene ), cam = () => u( store.t.camera.activeCamera || store.t.camera ); ctx.use( renderer );
	// the classic: a mesh the user keeps in ref(), changed only through the proxy, in a tree with plain ones
	const mine = ref( new THREE.Group() ), many = reactive( [] ); mine.value.name = 'mine'; scene.add( toRaw( mine.value ) ); for ( let i = 0; i < 20; i ++ ) { const m = new THREE.Mesh( raw2(), mat2() ); m.name = 'u' + i; m.castShadow = true; many.push( m ); toRaw( mine.value ).add( toRaw( many[ i ] ) ); }
	const cv = () => el.querySelector( 'canvas' ), ev = ( T, t, x, y ) => cv().dispatchEvent( new T( t, { clientX: x, clientY: y, bubbles: true, pointerId: 1, pointerType: 'mouse' } ) );
	return { scene, camera: cam, frames: 40, frame( f ) {

		many.forEach( ( m, i ) => { m.position.set( i % 10 - 4.5, - 2 + ( i / 10 | 0 ) * 0.4, Math.sin( f * 0.1 + i ) ); m.rotation.x += 0.1; if ( f === 12 && i === 4 ) m.visible = false; if ( f === 20 && i === 5 ) m.scale.setScalar( 2 ); } ); mine.value.position.x = f * 0.01;
		if ( f === 25 ) mine.value.remove( many[ 7 ] );
		if ( f % 6 === 5 ) { st.step ++; st.x += 0.1; st.color = st.step % 2 ? 'hotpink' : 'orange'; } if ( f === 14 ) st.show = false; if ( f === 26 ) st.show = true; if ( f === 18 ) st.items.splice( 2, 1 ); if ( f === 30 ) st.items.reverse(); if ( f === 33 ) st.items.push( 9 );
		if ( f % 4 === 1 ) ev( PointerEvent, 'pointermove', 40 + f * 6, 90 ); if ( f % 10 === 3 ) { ev( PointerEvent, 'pointerdown', 160, 90 ); ev( PointerEvent, 'pointerup', 160, 90 ); ev( MouseEvent, 'click', 160, 90 ); }

	}, redraw: () => renderer.render( scene, cam() ), async dispose() { app.unmount(); await ctx.tick( 10, false ); } };

};
let _g, _m; const raw2 = () => _g || ( _g = new THREE.SphereGeometry( 0.2, 10, 8 ) ), mat2 = () => _m || ( _m = new THREE.MeshStandardMaterial() );
