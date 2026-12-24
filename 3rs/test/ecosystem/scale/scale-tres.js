// the same n meshes in TresJS. ?mat= as scale-plain; ?keep=ref: each held in a deep ref(), moved through Vue's proxy
import * as THREE from 'three';
import { createApp, h, shallowRef, ref, toRaw, markRaw, defineComponent } from 'vue';
import { TresCanvas, useTres, useLoop, extend } from '@tresjs/core';
extend( THREE );
export default async ctx => {

	ctx.canvas.remove(); const el = document.createElement( 'div' ); el.style.cssText = 'position:absolute;left:0;top:0;width:320px;height:180px'; document.body.appendChild( el );
	const n = + ctx.q.get( 'n' ), mat = ctx.q.get( 'mat' ), keep = ctx.q.get( 'keep' ), store = {}, g = markRaw( new THREE.BoxGeometry() ), m = markRaw( new THREE.MeshStandardMaterial() ), refs = [];
	const Inner = defineComponent( { setup() { store.t = useTres(); useLoop().onBeforeRender( ( { elapsed } ) => { for ( let i = 0; i < n; i += 10 ) if ( refs[ i ].value ) refs[ i ].value.rotation.y = elapsed; } ); for ( let i = 0; i < n; i ++ ) refs.push( keep === 'ref' ? ref() : shallowRef() );
		return () => [ h( 'TresPerspectiveCamera', { position: [ 0, 0, 60 ], fov: 60, far: 500 } ), h( 'TresDirectionalLight', { position: [ 3, 5, 8 ], castShadow: true } ), refs.map( ( r, i ) => h( 'TresMesh', { key: i, ref: x => { r.value = x; }, position: [ i % 100 - 50, ( i / 100 | 0 ) % 60 - 30, - ( i / 6000 | 0 ) * 2 ], castShadow: i % 2 === 0, onClick: ctx.q.has( 'events' ) ? () => {} : undefined, ...( mat === 'shared' ? { geometry: g, material: m } : mat === 'own' ? { geometry: g } : {} ) }, mat === 'shared' ? [] : mat === 'own' ? [ h( 'TresMeshStandardMaterial' ) ] : [ h( 'TresBoxGeometry' ), h( 'TresMeshStandardMaterial' ) ] ) ) ]; } } );
	const app = createApp( { render: () => h( TresCanvas, { shadows: true, dpr: 1, antialias: false }, { default: () => h( Inner ) } ) } ); app.config.compilerOptions.isCustomElement = t => t.startsWith( 'Tres' ); app.config.warnHandler = () => {}; app.mount( el );
	const u = x => toRaw( x && x.__v_isRef ? x.value : x ); await ctx.settle( () => store.t && u( store.t.camera.activeCamera || store.t.camera ) ); await ctx.tick( 5, false ); ctx.use( u( store.t.renderer.instance || store.t.renderer ) );
	return { scene: u( store.t.scene ), camera: () => u( store.t.camera.activeCamera || store.t.camera ), frames: 8 };

};
