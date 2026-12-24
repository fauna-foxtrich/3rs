// 3d-tiles-renderer: a small tileset served from memory, refined as the camera approaches, tiles added and disposed as they come and go
import * as THREE from 'three';
import { TilesRenderer } from '3d-tiles-renderer';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { stage, field } from './_kit.js';
export default async ctx => {

	ctx.E.slow = 20; // tiles are fetched and parsed in real tasks
	const s = stage( ctx, { z: 60 } ), { scene, camera, renderer } = s, f0 = field( scene ), files = {};
	const glb = async ( n, seg, col ) => { const m = new THREE.Mesh( new THREE.SphereGeometry( n, seg, seg ), new THREE.MeshStandardMaterial( { color: col } ) ); files[ `t${ n }-${ seg }.glb` ] = await new GLTFExporter().parseAsync( m, { binary: true } ); return `t${ n }-${ seg }.glb`; };
	const box = r => ( { box: [ 0, 0, 0, r, 0, 0, 0, r, 0, 0, 0, r ] } ), a = await glb( 4, 6, 0xff0000 ), b = await glb( 4, 16, 0x00ff00 ), c = await glb( 2, 24, 0x0000ff );
	files[ 'tileset.json' ] = { asset: { version: '1.1' }, geometricError: 60, root: { boundingVolume: box( 5 ), geometricError: 10, refine: 'REPLACE', content: { uri: a }, children: [ { boundingVolume: box( 5 ), geometricError: 2, content: { uri: b }, children: [ { boundingVolume: box( 3 ), geometricError: 0, refine: 'ADD', content: { uri: c } } ] } ] } };
	const real = fetch; globalThis.fetch = async ( u, o ) => { const k = String( u.url || u ).split( '/' ).pop(); return files[ k ] === undefined ? real( u, o ) : new Response( k.endsWith( 'json' ) ? JSON.stringify( files[ k ] ) : files[ k ] ); };
	const t = new TilesRenderer( location.origin + '/tiles/tileset.json' ); t.setCamera( camera ); t.setResolution( camera, 320, 180 ); t.errorTarget = 4; t.group.name = 'tiles'; scene.add( t.group ); t.addEventListener( 'load-model', e => { e.scene.traverse( o => { o.castShadow = o.receiveShadow = true; } ); ctx.note( 'load', 1 ); } );
	return { scene, camera, frames: 60, frame( f ) { f0.move( f ); camera.position.z = f < 30 ? 60 - f * 1.5 : 15 + ( f - 30 ) * 2; camera.updateMatrixWorld(); t.update(); renderer.render( scene, camera ); if ( f === 32 || f === 50 ) ctx.pick( camera, scene ); }, dispose() { t.dispose(); f0.dispose(); s.light.dispose(); globalThis.fetch = real; } };

};
