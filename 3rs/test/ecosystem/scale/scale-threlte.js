// the same n meshes in Threlte. ?mat=shared|jsx
import { mount } from 'svelte';
import Many from './Many.svelte';
export default async ctx => {

	ctx.canvas.remove(); const el = document.createElement( 'div' ); el.style.cssText = 'position:absolute;left:0;top:0;width:320px;height:180px'; document.body.appendChild( el );
	const store = {}, n = + ctx.q.get( 'n' ); mount( Many, { target: el, props: { store, n, mat: ctx.q.get( 'mat' ) } } ); await ctx.settle( () => store.scene && store.scene.children.length >= n ); await ctx.tick( 5, false ); ctx.use( store.renderer );
	return { scene: store.scene, camera: () => store.ctx.camera.current, frames: 8 };

};
