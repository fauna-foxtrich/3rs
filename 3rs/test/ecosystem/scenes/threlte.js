// Threlte (Svelte 5): the Canvas, T components with dotted props, keyed each blocks, if blocks, objects held in $state
import { mount, unmount } from 'svelte';
import Threlte from './Threlte.svelte';
export default async ctx => {

	ctx.canvas.remove(); const el = document.createElement( 'div' ); el.style.cssText = 'position:absolute;left:0;top:0;width:320px;height:180px'; document.body.appendChild( el );
	const store = {}, app = mount( Threlte, { target: el, props: { store } } );
	await ctx.settle( () => store.scene && store.scene.children.length > 4 ); await ctx.tick( 5, false ); ctx.use( store.renderer );
	const camera = () => store.ctx.camera.current;
	return { scene: store.scene, camera, frames: 40, redraw: () => store.renderer.render( store.scene, camera() ), frame( f ) { if ( f % 6 === 5 ) store.next(); }, async dispose() { await unmount( app ); await ctx.tick( 10, false ); } };

};
