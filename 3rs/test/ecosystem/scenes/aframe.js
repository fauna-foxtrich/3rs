// A-Frame from its sources (it ships bound to its own three, r184): primitives, a component, a system, animation, mixins, light and shadow, cursor rays, attributes changed, entities added and removed, an LOD, pause and play
import AFRAME from 'aframe/src/index.js';
const THREE = AFRAME.THREE;
AFRAME.registerSystem( 'count', { init() { this.n = 0; }, tick() { this.n ++; } } );
AFRAME.registerComponent( 'spin', { schema: { speed: { default: 1 }, axis: { type: 'vec3', default: { x: 0, y: 1, z: 0 } } }, tick( t, d ) { const r = this.el.object3D.rotation; r.y += this.data.speed * d / 1000; r.x += this.data.axis.x * d / 1000; }, remove() { this.el.object3D.rotation.set( 0, 0, 0 ); } } );
const boxes = Array.from( { length: 40 }, ( _, i ) => `<a-box id="b${ i }" position="${ i % 10 - 4.5 } ${ ( i / 10 | 0 ) - 1.5 } -9" scale=".5 .5 .5" shadow ${ i % 4 ? '' : `spin="speed: ${ i / 10 }"` } color="#4CC3D9"></a-box>` ).join( '' );
const html = `<a-scene embedded vr-mode-ui="enabled: false" loading-screen="enabled: false" device-orientation-permission-ui="enabled: false" shadow="type: pcf" background="color: #223" fog="type: linear; color: #223; near: 5; far: 60">
	<a-assets><a-mixin id="red" material="color: red; roughness: .4"></a-mixin><a-mixin id="big" scale="1.4 1.4 1.4"></a-mixin></a-assets>
	<a-entity id="rig" position="0 0 2"><a-entity camera="fov: 60" look-controls="enabled: false" wasd-controls="enabled: false" position="0 0 0"><a-entity cursor="fuse: false" raycaster="objects: .hot; interval: 30" position="0 0 -1" geometry="primitive: ring; radiusInner: .02; radiusOuter: .03" material="shader: flat"></a-entity></a-entity></a-entity>
	<a-entity light="type: directional; castShadow: true; intensity: 2; shadowMapWidth: 256; shadowMapHeight: 256" position="3 5 6"></a-entity><a-entity light="type: ambient; intensity: .5"></a-entity>${ boxes }
	<a-sphere id="s" class="hot" radius=".7" position="0 0 -5" color="#EF2D5E" shadow animation="property: position; to: 1.5 1 -5; dir: alternate; loop: true; dur: 300" animation__c="property: components.material.material.color; type: color; to: blue; dur: 400"></a-sphere>
	<a-cylinder id="c" position="2 -1 -6" radius=".4" height="1" mixin="red" spin><a-torus-knot id="kid" position="0 1.2 0" radius=".3" radius-tubular=".05" material="metalness: .3"></a-torus-knot></a-cylinder>
	<a-plane rotation="-90 0 0" position="0 -2.5 -6" width="14" height="12" color="#7BC8A4" shadow="cast: false"></a-plane><a-ring position="-3 1 -5" radius-inner=".2" radius-outer=".5" material="side: double; transparent: true; opacity: .5"></a-ring><a-entity line="start: -2 0 -4; end: 2 1 -4; color: yellow"></a-entity></a-scene>`;
export default async ctx => {

	const host = document.createElement( 'div' ); host.style.cssText = 'width:320px;height:180px'; host.innerHTML = html; document.body.appendChild( host );
	const el = host.querySelector( 'a-scene' ), $ = id => host.querySelector( '#' + id ); await ctx.settle( () => el.hasLoaded && el.renderStarted ); ctx.use( el.renderer );
	for ( const t of [ 'mouseenter', 'mouseleave' ] ) $( 's' ).addEventListener( t, () => ctx.note( t, 's' ) );
	return { scene: () => el.object3D, camera: () => el.camera, frames: 60, redraw: () => el.renderer.render( el.object3D, el.camera ), frame( f ) {

		if ( f === 10 ) $( 'c' ).setAttribute( 'mixin', 'red big' ); if ( f === 12 ) $( 'b3' ).setAttribute( 'geometry', { primitive: 'dodecahedron', radius: 0.8 } ); if ( f === 14 ) $( 'b5' ).setAttribute( 'visible', false ); if ( f === 16 ) $( 'b8' ).removeAttribute( 'spin' );
		if ( f === 18 ) $( 'b9' ).remove(); if ( f === 20 ) { const e = document.createElement( 'a-cone' ); e.id = 'new'; e.setAttribute( 'position', '-2 0 -5' ); e.setAttribute( 'shadow', '' ); $( 'c' ).appendChild( e ); }
		if ( f === 24 ) $( 'rig' ).setAttribute( 'rotation', '0 8 0' ); if ( f === 26 ) $( 'b10' ).setAttribute( 'material', 'shader: flat; color: lime' ); if ( f === 30 ) el.pause(); if ( f === 34 ) el.play(); if ( f === 40 ) $( 'b11' ).object3D.position.set( 0, 2, - 5 ); if ( f === 44 ) $( 'c' ).remove(); if ( f === 50 ) ctx.note( 'ticks', String( el.systems.count.n ) );

	}, async dispose() { host.remove(); await ctx.tick( 5, false ); } };

};
