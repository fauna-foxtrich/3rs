// 3d-force-graph as its README shows it, then data changed, nodes with custom objects, and picking through its own raycaster
import * as THREE from 'three';
import ForceGraph3D from '3d-force-graph';
import SpriteText from 'three-spritetext';
export default async ctx => {

	ctx.canvas.remove();
	const el = document.createElement( 'div' ); el.style.cssText = 'position:absolute;left:0;top:0;width:320px;height:180px'; document.body.appendChild( el );
	const data = n => ( { nodes: Array.from( { length: n }, ( _, i ) => ( { id: i, group: i % 4 } ) ), links: Array.from( { length: n - 1 }, ( _, i ) => ( { source: i + 1, target: Math.floor( i / 2 ) } ) ) } );
	const g = new ForceGraph3D( el, { controlType: 'orbit' } ).width( 320 ).height( 180 ).graphData( data( 60 ) ).nodeAutoColorBy( 'group' ).linkDirectionalArrowLength( 3 ).linkDirectionalParticles( 2 ).onNodeHover( n => ctx.note( 'hover', n ? n.id : 'none' ) ).onNodeClick( n => ctx.note( 'click', n.id ) );
	ctx.use( g.renderer() ); const d = data( 60 ), ev = ( t, x, y ) => el.querySelector( 'canvas' ).dispatchEvent( new PointerEvent( t, { clientX: x, clientY: y, bubbles: true, pointerId: 1, pointerType: 'mouse', button: 0 } ) );
	return { scene: () => g.scene(), camera: () => g.camera(), frames: 50, redraw: () => g.renderer().render( g.scene(), g.camera() ), frame( f ) {

		if ( f === 10 ) g.graphData( { nodes: g.graphData().nodes.slice( 0, 40 ), links: g.graphData().links.filter( l => l.source.id < 40 && l.target.id < 40 ) } );
		if ( f === 15 ) g.nodeThreeObject( n => { const s = new SpriteText( 'n' + n.id ); s.textHeight = 8; return s; } ).nodeThreeObjectExtend( true ); if ( f === 22 ) g.cameraPosition( { z: 200 }, { x: 0, y: 0, z: 0 }, 100 ); if ( f === 30 ) g.linkWidth( 2 ).nodeRelSize( 6 );
		if ( f > 10 && f % 6 === 0 ) ev( 'pointermove', 40 + f * 4, 90 ); if ( f === 40 ) { ev( 'pointerdown', 160, 90 ); ev( 'pointerup', 160, 90 ); }

	}, dispose() { g._destructor(); } };

};
