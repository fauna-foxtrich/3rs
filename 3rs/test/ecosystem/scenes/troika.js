// troika-three-text: SDF text with a derived material, changed, outlined, batched, cloned
import * as THREE from 'three';
import { Text, BatchedText, configureTextBuilder, preloadFont } from 'troika-three-text';
import { stage, field } from './_kit.js';
export default async ctx => {

	configureTextBuilder( { useWorker: false, defaultFontURL: '/assets/fonts/ttf/kenpixel.ttf', sdfGlyphSize: 32 } );
	const s = stage( ctx ), { scene, camera, renderer } = s, f0 = field( scene );
	let ready = false; preloadFont( { font: '/assets/fonts/ttf/kenpixel.ttf', characters: 'Helo Wrdstxbachn0123456789' }, () => { ready = true; } ); await ctx.settle( () => ready );
	const mk = ( t, x, y, mat ) => { const o = new Text(); o.name = t; o.text = t; o.fontSize = 0.6; o.position.set( x, y, 1 ); o.anchorX = 'center'; if ( mat ) o.material = mat; o.sync(); return o; };
	const a = mk( 'Hello World', 0, 1 ), b = mk( 'test text', 0, - 1, new THREE.MeshStandardMaterial( { color: 0xff8800, side: THREE.DoubleSide } ) ); b.castShadow = b.receiveShadow = true; b.outlineWidth = 0.05; scene.add( a, b );
	const batch = new BatchedText(); batch.name = 'batch'; const parts = []; for ( let i = 0; i < 8; i ++ ) { const t = mk( 'n' + i, i - 3.5, 2 ); t.color = i * 0x111111; batch.addText( t ); parts.push( t ); } batch.sync(); scene.add( batch );
	return { scene, camera, frames: 24, frame( f ) {

		f0.move( f ); b.rotation.y = Math.sin( f * 0.1 ); parts[ 2 ].position.y = 2 + f * 0.02;
		if ( f === 5 ) { a.text = 'Hello ' + 12345; a.curveRadius = 4; a.color = 'red'; } if ( f === 8 ) { b.clipRect = [ - 1, - 1, 1, 1 ]; b.fillOpacity = 0.5; } if ( f === 11 ) batch.removeText( parts[ 5 ] ); if ( f === 14 ) { b.material = new THREE.MeshBasicMaterial(); }
		renderer.render( scene, camera ); if ( f === 10 || f === 20 ) ctx.pick( camera, scene ); if ( f === 10 ) ctx.note( 'info', a.textRenderInfo ? Array.from( a.textRenderInfo.blockBounds ) : 'none' );

	}, dispose() { a.dispose(); b.dispose(); parts.forEach( p => p.dispose() ); batch.dispose(); f0.dispose(); s.light.dispose(); } };

};
