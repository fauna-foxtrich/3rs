// Programs for pixels.mjs --both: a WebGLRenderer ( gl ) and the WebGPURenderer draw the same scene in turn, and here one also inside the other, from a callback.
import { base } from './cases.mjs';

const more = ( T, b ) => { // what the two sort and list by rules of their own

	const lod = new T.LOD(); for ( const [ k, d ] of [ 0, 12, 16 ].entries() ) lod.addLevel( new T.Mesh( b.geo, new T.MeshBasicMaterial( { color: [ 0xff0000, 0x00ff00, 0x0000ff ][ k ] } ) ), d ); lod.position.y = 2;
	const line = new T.Line( b.geo, new T.LineBasicMaterial( { color: 0xffff00 } ) ), points = new T.Points( b.geo, new T.PointsMaterial( { size: 1 } ) ), sprite = new T.Sprite( new T.SpriteMaterial( { color: 0xff00ff } ) ); line.position.set( 2, 2, 0 ); points.position.set( - 2, 2, 0 ); sprite.position.set( 4, 2, 0 );
	const glass = [ 0, 1, 2 ].map( i => { const o = new T.Mesh( b.geo, new T.MeshStandardMaterial( { color: 0xffffff >> i * 8, transparent: true, opacity: 0.5, side: i === 1 ? 2 : 0 } ) ); o.position.set( i * 0.5 - 4, - 2, i ); return o; } );
	const group = new T.Group(); group.renderOrder = - 1; group.add( ...glass ); b.scene.add( lod, line, points, sprite, group );
	return { lod, glass, group };

};

// Stock's two renderers cannot share one light's shadow map ( the second throws; the cases of cases.mjs with shadows show it ), so WebGL gets a shadow of its own
const lit = ( T, gl ) => { const b = base( T, 6, { shadow: true } ), light = b.light, mine = light.shadow, its = mine.clone(), draw = gl.render; gl.render = function ( ...a ) { const was = light.shadow; light.shadow = its; try { draw.apply( gl, a ); } finally { light.shadow = was; } }; return b; };

const turn = ( b, x, f ) => { b.m[ f % 6 ].position.y += 0.4; b.camera.position.z = 14 + ( f % 3 - 1 ) * 3; b.camera.position.x = f * 0.2; x.glass[ f % 3 ].position.z += 2; b.m[ ( f + 2 ) % 6 ].visible = f % 2 === 0; };
const other = T => { const o = base( T, 5 ); o.m.forEach( x => { x.position.y -= 3; } ); return o; };

// Cases of cases.mjs whose WebGL picture is another than stock's in trunk too, without the WebGPU organs; WebGPU's is the same. 3rs/TEST-DEVIATIONS.md: a property
// put in with defineProperty ( or, the same reading, answered otherwise by a Proxy ) after the first render; modelViewMatrix behind a Proxy, where stock throws
export const webglDiffers = [ 'ownMatrixWorldLate', 'proxyChanges', 'reactive' ];

export const bothCases = {

	bothKinds( T, { gl } ) { const b = lit( T, gl ), x = more( T, b ); return { ...b, frame( f ) { turn( b, x, f ); } }; },
	bothTwice( T, { gl, renderer } ) { const b = lit( T, gl ), x = more( T, b ), c = b.camera.clone(); c.position.set( 5, 3, 9 ); c.lookAt( 0, 0, 0 ); return { ...b, frame( f ) { turn( b, x, f ); ( f % 2 ? gl : renderer ).render( b.scene, c ); } }; },
	bothChanges( T, { gl } ) { const b = lit( T, gl ), x = more( T, b ); return { ...b, between( f ) { b.m[ f % 6 ].position.y -= 0.7; x.glass[ f % 3 ].material.transparent = f % 2 === 0; x.glass[ f % 3 ].material.needsUpdate = true; b.m[ ( f + 3 ) % 6 ].renderOrder = f; if ( f === 3 ) b.scene.remove( b.m[ 1 ] ); if ( f === 4 ) { b.scene.add( b.m[ 1 ] ); x.group.add( b.m[ 2 ] ); } }, frame( f ) { turn( b, x, f ); } }; },
	glInside( T, { gl, renderer } ) { const b = lit( T, gl ), x = more( T, b ), o = other( T ); let in_ = false; b.m[ 2 ].onBeforeRender = r => { if ( r === renderer && ! in_ ) { in_ = true; gl.render( o.scene, o.camera ); in_ = false; } }; return { ...b, frame( f ) { turn( b, x, f ); o.m[ f % 5 ].position.y += 0.5; } }; },
	// ( not in the shadow pass: its override material is of nodes, and stock's WebGLRenderer throws )
	glInsideSame( T, { gl, renderer } ) { const b = lit( T, gl ), x = more( T, b ); let in_ = false; b.scene.onBeforeRender = r => { if ( r === renderer && ! in_ && b.scene.overrideMaterial === null ) { in_ = true; gl.render( b.scene, b.camera ); in_ = false; } }; b.m[ 3 ].onBeforeRender = r => { if ( r === renderer && ! in_ && b.scene.overrideMaterial === null ) { in_ = true; b.m[ 4 ].position.y += 0.2; gl.render( b.scene, b.camera ); in_ = false; } }; return { ...b, frame( f ) { turn( b, x, f ); } }; },
	gpuInside( T, { gl, renderer } ) { const b = lit( T, gl ), x = more( T, b ), o = other( T ), rt = new T.RenderTarget( 64, 64 ); let in_ = false; b.m[ 2 ].onBeforeRender = r => { if ( r === gl && ! in_ ) { in_ = true; renderer.setRenderTarget( rt ); renderer.render( o.scene, o.camera ); renderer.setRenderTarget( null ); in_ = false; } }; return { ...b, frame( f ) { turn( b, x, f ); o.m[ f % 5 ].position.y += 0.5; } }; },
	gpuInsideSame( T, { gl, renderer } ) { const b = base( T, 6 ), x = more( T, b ), rt = new T.RenderTarget( 64, 64 ); let in_ = false; b.scene.onBeforeRender = b.m[ 3 ].onBeforeRender = r => { if ( r === gl && ! in_ ) { in_ = true; b.m[ 4 ].position.y += 0.2; renderer.setRenderTarget( rt ); renderer.render( b.scene, b.camera ); renderer.setRenderTarget( null ); in_ = false; } }; return { ...b, frame( f ) { turn( b, x, f ); } }; },

};
