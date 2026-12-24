// @pixiv/three-vrm: r187's own Xbot.glb dressed as a VRM 1.0 file (humanoid, expressions, look-at, spring bones, node constraint, MToon), loaded through the plugin and posed
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { stage, field } from './_kit.js';
const BONES = { hips: 'Hips', spine: 'Spine', chest: 'Spine1', upperChest: 'Spine2', neck: 'Neck', head: 'Head', leftShoulder: 'LeftShoulder', leftUpperArm: 'LeftArm', leftLowerArm: 'LeftForeArm', leftHand: 'LeftHand', rightShoulder: 'RightShoulder', rightUpperArm: 'RightArm', rightLowerArm: 'RightForeArm', rightHand: 'RightHand', leftUpperLeg: 'LeftUpLeg', leftLowerLeg: 'LeftLeg', leftFoot: 'LeftFoot', rightUpperLeg: 'RightUpLeg', rightLowerLeg: 'RightLeg', rightFoot: 'RightFoot', leftEye: 'LeftEye', rightEye: 'RightEye' };
function dress( buf ) {

	const dv = new DataView( buf ), n = dv.getUint32( 12, true ), j = JSON.parse( new TextDecoder().decode( new Uint8Array( buf, 20, n ) ) );
	const at = name => j.nodes.findIndex( x => x.name === 'mixamorig:' + name ), humanBones = {}; for ( const k in BONES ) humanBones[ k ] = { node: at( BONES[ k ] ) };
	j.extensionsUsed = [ 'VRMC_vrm', 'VRMC_springBone', 'VRMC_node_constraint', 'VRMC_materials_mtoon' ];
	const chain = s => [ 1, 2, 3, 4 ].map( i => ( { node: at( s + 'HandMiddle' + i ), hitRadius: 0.01, stiffness: 0.5, gravityPower: 1, gravityDir: [ 0, - 1, 0 ], dragForce: 0.2 } ) );
	j.extensions = { VRMC_vrm: { specVersion: '1.0', meta: { name: 'x', authors: [ 'x' ], licenseUrl: 'https://vrm.dev/licenses/1.0/' }, humanoid: { humanBones }, lookAt: { type: 'bone', offsetFromHeadBone: [ 0, 0.06, 0 ], rangeMapHorizontalInner: { inputMaxValue: 90, outputScale: 10 }, rangeMapHorizontalOuter: { inputMaxValue: 90, outputScale: 10 }, rangeMapVerticalDown: { inputMaxValue: 90, outputScale: 10 }, rangeMapVerticalUp: { inputMaxValue: 90, outputScale: 10 } }, expressions: { preset: { happy: { materialColorBinds: [ { material: 0, type: 'color', targetValue: [ 1, 0, 0, 1 ] } ] }, blink: {} } } },
		VRMC_springBone: { specVersion: '1.0', colliders: [ { node: at( 'Hips' ), shape: { sphere: { offset: [ 0, 0, 0 ], radius: 0.2 } } } ], colliderGroups: [ { colliders: [ 0 ] } ], springs: [ { joints: chain( 'Left' ), colliderGroups: [ 0 ] }, { joints: chain( 'Right' ), center: at( 'Hips' ) } ] } };
	j.nodes[ at( 'LeftHandThumb2' ) ].extensions = { VRMC_node_constraint: { specVersion: '1.0', constraint: { rotation: { source: at( 'RightHandThumb2' ), weight: 0.5 } } } };
	j.materials.forEach( m => { m.extensions = { VRMC_materials_mtoon: { specVersion: '1.0', shadeColorFactor: [ 0.3, 0.2, 0.4 ], shadingToonyFactor: 0.9, outlineWidthMode: 'worldCoordinates', outlineWidthFactor: 0.005 } }; } );
	let s = new TextEncoder().encode( JSON.stringify( j ) ); const pad = ( 4 - s.length % 4 ) % 4, rest = new Uint8Array( buf, 20 + n ), out = new Uint8Array( 20 + s.length + pad + rest.length ).fill( 32 ); out.set( new Uint8Array( buf, 0, 20 ) ); out.set( s, 20 ); out.set( rest, 20 + s.length + pad );
	const o = new DataView( out.buffer ); o.setUint32( 8, out.length, true ); o.setUint32( 12, s.length + pad, true ); return out.buffer;

}
export default async ctx => {

	const s = stage( ctx, { z: 3 } ), { scene, camera, renderer } = s, f0 = field( scene, 36 ); camera.position.y = 1; s.light.shadow.camera.updateProjectionMatrix();
	const file = dress( await ( await fetch( '/assets/models/gltf/Xbot.glb' ) ).arrayBuffer() ), load = () => { const l = new GLTFLoader(); l.register( p => new VRMLoaderPlugin( p, { helperRoot: null } ) ); return l.parseAsync( file.slice( 0 ), '' ); };
	const g = await load(), vrm = g.userData.vrm; if ( ! vrm ) throw new Error( 'no vrm' );
	VRMUtils.removeUnnecessaryVertices( g.scene ); VRMUtils.combineSkeletons( g.scene ); vrm.scene.traverse( o => { o.frustumCulled = false; o.castShadow = true; } ); scene.add( vrm.scene ); const target = new THREE.Object3D(); target.name = 'target'; camera.add( target ); scene.add( camera ); vrm.lookAt.target = target;
	// normalised humanoid tracks through a mixer, as its animation examples do
	const node = b => vrm.humanoid.getNormalizedBoneNode( b ), q = ( x, y, z ) => new THREE.Quaternion().setFromEuler( new THREE.Euler( x, y, z ) ).toArray();
	const clip = new THREE.AnimationClip( 'c', 0.5, [ new THREE.QuaternionKeyframeTrack( node( 'leftUpperArm' ).name + '.quaternion', [ 0, 0.25, 0.5 ], [ ...q( 0, 0, 0 ), ...q( 0, 0, 1.2 ), ...q( 0, 0, 0 ) ] ), new THREE.QuaternionKeyframeTrack( node( 'rightLowerArm' ).name + '.quaternion', [ 0, 0.5 ], [ ...q( 0, 0, 0 ), ...q( 1, 0, 0 ) ] ), new THREE.VectorKeyframeTrack( node( 'hips' ).name + '.position', [ 0, 0.5 ], [ 0, 1, 0, 0.3, 1, 0 ] ), new THREE.NumberKeyframeTrack( vrm.expressionManager.getExpressionTrackName( 'happy' ), [ 0, 0.5 ], [ 0, 1 ] ) ] );
	const mixer = new THREE.AnimationMixer( vrm.scene ); mixer.clipAction( clip ).play();
	return { scene, camera, frames: 40, frame( f ) { f0.move( f ); target.position.set( Math.sin( f * 0.1 ), 0, 0 ); node( 'neck' ).rotation.y = Math.sin( f * 0.2 ) * 0.4; if ( f === 25 ) vrm.scene.rotation.y = 0.6; if ( f === 30 ) vrm.springBoneManager.reset(); mixer.update( 1 / 60 ); vrm.update( 1 / 60 ); renderer.render( scene, camera ); if ( f === 20 ) { ctx.pick( camera, vrm.scene ); ctx.note( 'pose', JSON.stringify( vrm.humanoid.getNormalizedPose() ) ); } }, dispose() { mixer.stopAllAction(); mixer.uncacheRoot( vrm.scene ); VRMUtils.deepDispose( vrm.scene ); f0.dispose(); s.light.dispose(); } };

};
