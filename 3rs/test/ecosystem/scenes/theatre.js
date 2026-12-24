// Theatre.js core: a saved sheet drives transforms, material, light and camera through onValuesChange, as its three.js guide does (no studio)
import * as THREE from 'three';
import { getProject, types, onChange } from '@theatre/core';
import { stage, field } from './_kit.js';
const kf = ( id, pts ) => ( { type: 'BasicKeyframedTrack', __debugName: id, keyframes: pts.map( ( [ position, value ], i ) => ( { id: id + i, position, connectedRight: true, handles: [ 0.5, 1, 0.5, 0 ], type: 'bezier', value } ) ) } );
const track = ( o ) => { const trackData = {}, trackIdByPropPath = {}; let n = 0; for ( const p in o ) { const id = 't' + n ++ + p.replace( /\W/g, '' ); trackData[ id ] = kf( id, o[ p ] ); trackIdByPropPath[ JSON.stringify( p.split( '.' ) ) ] = id; } return { trackData, trackIdByPropPath }; };
const state = { sheetsById: { S: { staticOverrides: { byObject: { Box: { color: { r: 0.2, g: 0.9, b: 0.4, a: 1 } } } }, sequence: { subUnitsPerUnit: 60, length: 2, type: 'PositionalSequence', tracksByObject: {
	Box: track( { 'position.x': [ [ 0, - 3 ], [ 0.5, 2 ], [ 1.2, 0 ] ], 'position.y': [ [ 0, 0 ], [ 1, 2 ] ], 'rotation.y': [ [ 0, 0 ], [ 1.5, 6 ] ], scale: [ [ 0.2, 1 ], [ 0.8, 2 ] ] } ),
	Light: track( { intensity: [ [ 0, 0.2 ], [ 1, 4 ] ] } ), Camera: track( { 'position.z': [ [ 0, 9 ], [ 1, 6 ] ], fov: [ [ 0, 50 ], [ 1, 35 ] ] } ) } } } }, definitionVersion: '0.4.0', revisionHistory: [ 'r1' ] };
export default async ctx => {

	const s = stage( ctx ), { scene, camera, renderer, light } = s, f0 = field( scene ), project = getProject( 'P', { state } ); await ctx.settle( () => project.isReady );
	const sheet = project.sheet( 'S' ), g = new THREE.BoxGeometry(), m = new THREE.MeshStandardMaterial(), box = new THREE.Mesh( g, m ), kid = new THREE.Mesh( g, m ); box.name = 'box'; box.castShadow = true; kid.name = 'kid'; kid.position.x = 1.5; box.add( kid ); scene.add( box );
	const n = ( v, o ) => types.number( v, o ), xyz = v => types.compound( { x: n( v ), y: n( v ), z: n( v ) } );
	const un = [ sheet.object( 'Box', { position: xyz( 0 ), rotation: xyz( 0 ), scale: n( 1 ), color: types.rgba( { r: 1, g: 1, b: 1, a: 1 } ), visible: types.boolean( true ) } ).onValuesChange( v => { box.position.set( v.position.x, v.position.y, v.position.z ); box.rotation.set( v.rotation.x, v.rotation.y, v.rotation.z ); box.scale.setScalar( v.scale ); m.color.setRGB( v.color.r, v.color.g, v.color.b ); box.visible = v.visible; } ),
		sheet.object( 'Light', { intensity: n( 1 ) } ).onValuesChange( v => { light.intensity = v.intensity; } ), sheet.object( 'Camera', { position: xyz( 0 ), fov: n( 50 ) } ).onValuesChange( v => { camera.position.copy( v.position ); camera.fov = v.fov; camera.updateProjectionMatrix(); } ),
		onChange( sheet.sequence.pointer.playing, p => ctx.note( 'playing', String( p ) ) ) ];
	return { scene, camera, frames: 90, frame( f ) { f0.move( f ); if ( f === 2 ) sheet.sequence.play( { iterationCount: 2, range: [ 0, 1 ], direction: 'alternate' } ); if ( f === 70 ) sheet.sequence.pause(); if ( f === 75 ) sheet.sequence.position = 0.37; renderer.render( scene, camera ); if ( f % 10 === 0 ) ctx.note( 'box', box.position.toArray() ); }, dispose() { un.forEach( u => u() ); f0.dispose(); g.dispose(); m.dispose(); light.dispose(); } };

};
