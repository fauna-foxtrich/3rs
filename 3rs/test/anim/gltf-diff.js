// Differential on real rigged glTF models: three instances of the model (stock / kernel / switching),
// a seeded schedule of plays, crossfades and additive poses, irregular deltas. Compared every frame:
// TRS and matrixWorldNeedsUpdate of every node, the world matrices, and every skeleton's boneMatrices.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { stats } from '../../../src/wasm/anim.js';
import { mulberry32 } from './util.js';

function instance( gltf, clips ) {

	const scene = SkeletonUtils.clone( gltf.scene );
	const mixer = new THREE.AnimationMixer( scene );
	const actions = clips.map( c => mixer.clipAction( c ) );
	const nodes = [], skeletons = [];
	scene.traverse( o => {

		nodes.push( o ); if ( o.isSkinnedMesh && skeletons.indexOf( o.skeleton ) === - 1 ) skeletons.push( o.skeleton );

	} );
	const events = [];
	mixer.addEventListener( 'loop', e => events.push( 'loop:' + actions.indexOf( e.action ) ) );
	mixer.addEventListener( 'finished', e => events.push( 'finished:' + actions.indexOf( e.action ) ) );
	return { scene, mixer, actions, nodes, skeletons, events };

}

function step( w, r, f, dt, organsOff ) {

	const { actions, mixer } = w;
	globalThis.__3RS.off = organsOff ? [ 'mixer', 'skeleton' ] : undefined;

	if ( f === 0 ) {

		actions[ 0 ].play();

	}

	if ( r() < 0.08 ) {

		const a = actions[ Math.floor( r() * actions.length ) ], b = actions[ Math.floor( r() * actions.length ) ];
		const x = r();
		if ( x < 0.4 ) {

			b.reset().play(); if ( a !== b ) a.crossFadeTo( b, 0.1 + r() * 0.5, r() < 0.5 );

		} else if ( x < 0.55 ) {

			a.reset().setEffectiveWeight( r() ).fadeIn( r() * 0.3 ).play();

		} else if ( x < 0.65 ) a.fadeOut( r() * 0.4 );
		else if ( x < 0.75 ) a.setLoop( [ THREE.LoopOnce, THREE.LoopRepeat, THREE.LoopPingPong ][ Math.floor( r() * 3 ) ], 1 + Math.floor( r() * 3 ) );
		else if ( x < 0.85 ) a.setEffectiveTimeScale( r() * 3 - 1 );
		else if ( x < 0.9 ) a.stop();
		else mixer.timeScale = 0.25 + r() * 2;

	}

	mixer.update( dt );
	w.scene.updateMatrixWorld();
	for ( const s of w.skeletons ) s.update();
	globalThis.__3RS.off = undefined;

}

function snapshot( w ) {

	const out = [];

	for ( const o of w.nodes ) {

		out.push( o.position.x, o.position.y, o.position.z, o.quaternion.x, o.quaternion.y, o.quaternion.z, o.quaternion.w, o.scale.x, o.scale.y, o.scale.z );
		const e = o.matrixWorld.elements;
		for ( let i = 0; i < 16; i ++ ) out.push( e[ i ] );
		if ( o.morphTargetInfluences ) out.push( ...o.morphTargetInfluences );

	}

	for ( const s of w.skeletons ) {

		const bits = new Uint32Array( s.boneMatrices.buffer, s.boneMatrices.byteOffset, s.boneMatrices.length ); for ( let i = 0; i < bits.length; i ++ ) out.push( bits[ i ] );

	}

	for ( const a of w.actions ) out.push( a.time, a.enabled, a.getEffectiveWeight() );
	return out;

}

export default async function ( q ) {

	const frames = Number( q.get( 'frames' ) || 600 );
	const out = { cases: [], fail: false };
	const models = ( q.get( 'models' ) || 'Soldier,Xbot,Michelle,Horse,RobotExpressive/RobotExpressive' ).split( ',' );

	for ( const name of models ) {

		const gltf = await new GLTFLoader().loadAsync( '../../../examples/models/gltf/' + name + '.glb' );
		let clips = gltf.animations.slice();
		// the additive poses of webgl_animation_skinning_additive_blending
		if ( name === 'Xbot' ) clips = clips.map( c => /pose|agree|headShake/.test( c.name ) ? THREE.AnimationUtils.makeClipAdditive( c.clone() ) : c );

		const s0 = { ...stats };
		const A = instance( gltf, clips ), B = instance( gltf, clips ), C = instance( gltf, clips );
		const res = { model: name, clips: clips.length, tracks: clips.reduce( ( n, c ) => n + c.tracks.length, 0 ), nodes: A.nodes.length, bones: A.skeletons.reduce( ( n, s ) => n + s.bones.length, 0 ), frames, valuesCompared: 0, events: 0, mismatches: 0, first: null };

		for ( let seed = 1; seed <= 3 && res.first === null; seed ++ ) {

			const rs = [ mulberry32( seed ), mulberry32( seed ), mulberry32( seed ) ], sched = mulberry32( seed * 977 );

			for ( let f = 0; f < frames; f ++ ) {

				const x = sched();
				const dt = x < 0.05 ? 0 : x < 0.08 ? 0.5 + sched() * 2 : x < 0.1 ? - sched() * 0.05 : 0.004 + sched() * 0.04;
				const cOff = sched() < 0.3;
				step( A, rs[ 0 ], f, dt, true );
				step( B, rs[ 1 ], f, dt, false );
				step( C, rs[ 2 ], f, dt, cOff );

				const a = snapshot( A ), b = snapshot( B ), c = snapshot( C );
				res.valuesCompared += a.length * 2;

				for ( let i = 0; i < a.length; i ++ ) {

					if ( ! Object.is( a[ i ], b[ i ] ) || ! Object.is( a[ i ], c[ i ] ) ) {

						res.mismatches ++;
						if ( res.first === null ) res.first = 'seed ' + seed + ' frame ' + f + ' index ' + i + ': ' + a[ i ] + ' / ' + b[ i ] + ' / ' + c[ i ];

					}

				}

				if ( A.events.join() !== B.events.join() || A.events.join() !== C.events.join() ) {

					res.mismatches ++; if ( res.first === null ) res.first = 'events differ at frame ' + f;

				}

				if ( res.first !== null ) break;

			}

		}

		res.events = A.events.length;
		res.kernelTracks = stats.mixerWasmTracks - s0.mixerWasmTracks;
		res.jsTracks = stats.mixerJSTracks - s0.mixerJSTracks;
		res.skeletonKernel = stats.skeletonWasm - s0.skeletonWasm;
		res.skeletonJS = stats.skeletonJS - s0.skeletonJS;
		res.conflicts = stats.mixerConflicts - s0.mixerConflicts;
		if ( res.mismatches > 0 || res.kernelTracks === 0 ) out.fail = true;
		out.cases.push( res );
		console.log( JSON.stringify( res ) );

	}

	console.log( out.fail ? 'FAIL' : 'all identical' );
	return out;

}
