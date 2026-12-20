// Differential: AnimationMixer, stock JS (`__3RS.off = ['mixer']`) against the kernel.
// Two (or three) identical worlds are built from one seed and driven by the same seeded schedule;
// after every frame every target's position / quaternion / scale / matrixWorldNeedsUpdate (and at
// random frames its Euler and world matrix), every action's state, and the event log must be identical.
//   world A: stock every frame      world B: kernel every frame      world C: switches at random frames
import * as THREE from 'three';
import { stats } from '../../../src/wasm/anim.js';
import { mulberry32 } from './util.js';
import { makeRig, randTRS } from './rig.js';

const MODES = [ THREE.InterpolateLinear, THREE.InterpolateDiscrete, THREE.InterpolateSmooth ];

function randQuat( rand, prev ) {

	let q;
	const r = rand();

	if ( prev && r < 0.35 ) { // close to the previous key: the nlerp branch of slerpFlat

		q = [ prev[ 0 ] + ( rand() - 0.5 ) * 0.02, prev[ 1 ] + ( rand() - 0.5 ) * 0.02, prev[ 2 ] + ( rand() - 0.5 ) * 0.02, prev[ 3 ] + ( rand() - 0.5 ) * 0.02 ];

	} else if ( prev && r < 0.45 ) q = prev.slice(); // identical
	else q = [ rand() - 0.5, rand() - 0.5, rand() - 0.5, rand() - 0.5 ];

	if ( rand() < 0.9 ) {

		const l = Math.hypot( ...q ) || 1; q = q.map( v => v / l );

	} // sometimes left unnormalised

	if ( rand() < 0.2 ) q = q.map( v => - v ); // dot < 0
	return q;

}

function makeClip( rand, index, names, opt ) {

	const tracks = [];

	for ( const name of names ) {

		if ( rand() > opt.density ) continue;

		for ( const prop of [ 'position', 'quaternion', 'scale' ] ) {

			if ( rand() > 0.75 ) continue;

			const n = rand() < 0.12 ? 1 : 2 + Math.floor( rand() * 10 );
			const times = [], values = [];
			let t = rand() < 0.4 ? 0 : rand() * 0.5, prev = null;

			for ( let k = 0; k < n; k ++ ) {

				times.push( t );
				t += rand() < 0.08 ? 0 : 0.02 + rand() * 0.4;

				if ( prop === 'quaternion' ) {

					prev = randQuat( rand, prev ); values.push( ...prev );

				} else if ( prop === 'scale' ) values.push( 0.5 + rand(), 0.5 + rand(), 0.5 + rand() );
				else values.push( rand() * 4 - 2, rand() * 4 - 2, rand() * 4 - 2 );

			}

			if ( prop === 'quaternion' ) {

				tracks.push( new THREE.QuaternionKeyframeTrack( name + '.quaternion', times, values, MODES[ Math.floor( rand() * 2 ) ] ) );

			} else {

				tracks.push( new THREE.VectorKeyframeTrack( name + '.' + prop, times, values, MODES[ Math.floor( rand() * 3 ) ] ) );

			}

		}

		// tracks the kernel must leave to stock JS, some of them writing objects the kernel also writes
		if ( opt.jsTracks && rand() < 0.15 ) tracks.push( new THREE.NumberKeyframeTrack( name + '.position[y]', [ 0, 0.5 + rand() ], [ rand(), rand() ] ) );
		if ( opt.jsTracks && rand() < 0.1 ) tracks.push( new THREE.NumberKeyframeTrack( name + '.rotation[x]', [ 0, 0.5 + rand() ], [ rand(), rand() ] ) );
		if ( opt.jsTracks && rand() < 0.1 ) tracks.push( new THREE.BooleanKeyframeTrack( name + '.visible', [ 0, 0.3 + rand(), 1.5 ], [ true, false, true ] ) );
		if ( opt.jsTracks && rand() < 0.1 ) { // a quaternion driven as a plain 4-vector: lerp mixing into a quaternion

			tracks.push( new THREE.VectorKeyframeTrack( name + '.quaternion', [ 0, 1 ], [ ...randQuat( rand ), ...randQuat( rand ) ] ) );

		}

	}

	if ( opt.jsTracks ) {

		tracks.push( new THREE.NumberKeyframeTrack( 'skin.material.opacity', [ 0, 0.4 + rand(), 2 ], [ rand(), rand(), rand() ] ) );
		tracks.push( new THREE.NumberKeyframeTrack( 'skin.morphTargetInfluences[0]', [ 0, 1 + rand() ], [ 0, 1 ] ) );

	}

	if ( tracks.length === 0 ) tracks.push( new THREE.VectorKeyframeTrack( names[ 0 ] + '.position', [ 0, 1 ], [ 0, 0, 0, 1, 2, 3 ] ) );

	const clip = new THREE.AnimationClip( 'clip' + index, rand() < 0.75 ? - 1 : 0.2 + rand() * 3, tracks, rand() < opt.additive ? THREE.AdditiveAnimationBlendMode : THREE.NormalAnimationBlendMode );
	if ( ! ( clip.duration > 0 ) ) clip.duration = 1;
	return clip;

}

function makeWorld( seed, opt ) {

	const rand = mulberry32( seed );
	const nBones = 3 + Math.floor( rand() * opt.maxBones );
	const { root, bones } = makeRig( rand, nBones );
	const outer = new THREE.Group();
	outer.add( root );
	root.name = 'rigroot';

	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute( 'position', new THREE.Float32BufferAttribute( [ 0, 0, 0, 1, 0, 0, 0, 1, 0 ], 3 ) );
	geometry.morphAttributes.position = [ new THREE.Float32BufferAttribute( [ 0, 0, 1, 1, 0, 1, 0, 1, 1 ], 3 ) ];
	const skin = new THREE.Mesh( geometry, new THREE.MeshBasicMaterial( { transparent: true } ) );
	skin.name = 'skin';
	root.add( skin );

	const names = bones.map( b => b.name );
	names.push( 'rigroot' );

	const nClips = 1 + Math.floor( rand() * opt.maxClips );
	const clips = [];
	for ( let i = 0; i < nClips; i ++ ) clips.push( makeClip( rand, i, names, opt ) );

	const mixer = new THREE.AnimationMixer( outer );
	const actions = [];

	for ( const clip of clips ) {

		actions.push( mixer.clipAction( clip ) );
		// a second action on the same clip under another root: its own PropertyMixers, the same targets
		if ( opt.localRoots && rand() < 0.3 ) actions.push( mixer.clipAction( clip, root ) );
		if ( rand() < 0.15 ) actions.push( mixer.clipAction( clip, undefined, clip.blendMode === THREE.NormalAnimationBlendMode ? THREE.AdditiveAnimationBlendMode : THREE.NormalAnimationBlendMode ) );

	}

	const events = [];
	const world = { rand: mulberry32( seed ^ 0x5bd1e995 ), listenerRand: mulberry32( seed ^ 0x1b873593 ), outer, root, bones, skin, mixer, actions, clips, events, frame: 0, objects: [ outer, root, skin, ...bones ] };

	if ( opt.listeners ) {

		const onEvent = e => {

			events.push( e.type + ':' + actions.indexOf( e.action ) + ':' + ( e.type === 'loop' ? e.loopDelta : e.direction ) + '@' + world.frame );

			if ( opt.listenerOps ) {

				// what applications do in these handlers: switch to another action
				const r = world.listenerRand;
				const other = actions[ Math.floor( r() * actions.length ) ];
				const x = r();
				if ( x < 0.2 ) {

					e.action.stop(); other.play();

				} else if ( x < 0.4 ) {

					other.reset().play(); e.action.crossFadeTo( other, r() * 0.5, r() < 0.5 );

				} else if ( x < 0.5 ) other.stop();
				else if ( x < 0.6 ) other.play();
				else if ( x < 0.65 ) mixer.stopAllAction();
				else if ( x < 0.7 ) randTRS( r, bones[ Math.floor( r() * bones.length ) ], 0.3 );

			}

		};

		mixer.addEventListener( 'loop', onEvent );
		mixer.addEventListener( 'finished', onEvent );

	}

	return world;

}

const LOOPS = [ THREE.LoopOnce, THREE.LoopRepeat, THREE.LoopPingPong ];

function op( w ) {

	const r = w.rand, actions = w.actions, mixer = w.mixer;
	const a = actions[ Math.floor( r() * actions.length ) ], b = actions[ Math.floor( r() * actions.length ) ];
	const x = Math.floor( r() * 30 );

	switch ( x ) {

		case 0: case 1: case 2: case 3: a.play(); break;
		case 4: a.stop(); break;
		case 5: a.reset(); break;
		case 6: a.fadeIn( r() * 0.6 ); break;
		case 7: a.fadeOut( r() * 0.6 ); break;
		case 8: case 9: b.reset().play(); a.crossFadeTo( b, r() * 0.8, r() < 0.5 ); break;
		case 10: a.warp( r() * 2, r() * 2 - 0.5, r() * 0.5 ); break;
		case 11: case 12: a.setLoop( LOOPS[ Math.floor( r() * 3 ) ], r() < 0.5 ? Infinity : Math.floor( r() * 4 ) ); break;
		case 13: a.clampWhenFinished = r() < 0.5; break;
		case 14: a.setEffectiveWeight( r() < 0.2 ? 0 : r() * 1.5 ); break;
		case 15: a.setEffectiveTimeScale( r() * 4 - 2 ); break;
		case 16: a.paused = r() < 0.5; break;
		case 17: a.enabled = r() < 0.6; break;
		case 18: a.startAt( mixer.time + r() * 0.3 ); break;
		case 19: a.halt( r() * 0.4 ); break;
		case 20: a.zeroSlopeAtStart = r() < 0.5; a.zeroSlopeAtEnd = r() < 0.5; break;
		case 21: a.time = r() * 2; break;
		case 22: mixer.timeScale = r() < 0.2 ? 0 : r() * 3 - 1; break;
		case 23: a.syncWith( b ); break;
		case 24: randTRS( r, w.bones[ Math.floor( r() * w.bones.length ) ], 0.3 ); break; // user code moves a bone
		case 25: if ( r() < 0.3 ) mixer.stopAllAction(); else a.stopFading().stopWarping(); break;
		case 26:

			if ( r() < 0.3 ) {

				// uncache, then ask for the action again (stock three crashes if the stale action object is replayed)
				const i = actions.indexOf( a ), root = a.getRoot() === w.outer ? undefined : a.getRoot(), mode = a.blendMode;
				mixer.uncacheAction( a.getClip(), root );
				actions[ i ] = mixer.clipAction( a.getClip(), root, mode );
				for ( let k = 0; k < actions.length; k ++ ) if ( k !== i && actions[ k ] === a ) actions[ k ] = actions[ i ];

			} else a.setDuration( 0.2 + r() * 2 );

			break;
		case 27: if ( r() < 0.2 ) mixer.setTime( r() * 3 ); else a.play(); break;
		case 28: {

			const o = w.bones[ Math.floor( r() * w.bones.length ) ]; if ( r() < 0.5 ) o.rotation.x = r(); else o.rotation.order = r() < 0.5 ? 'YXZ' : 'XYZ'; break;

		} // user code through the Euler

		case 29: if ( r() < 0.3 && a._propertyBindings[ 0 ] ) a._propertyBindings[ 0 ].binding.unbind(); else b.play(); break;

	}

}

function delta( r ) {

	const x = r();
	if ( x < 0.05 ) return 0;
	if ( x < 0.1 ) return - r() * 0.1;
	if ( x < 0.13 ) return r() * 5;
	return r() * 0.07;

}

// everything a user could observe after a frame
function snapshot( w, deep ) {

	const out = [];

	for ( const o of w.objects ) {

		out.push( o.position.x, o.position.y, o.position.z, o.quaternion.x, o.quaternion.y, o.quaternion.z, o.quaternion.w, o.scale.x, o.scale.y, o.scale.z, o.matrixWorldNeedsUpdate, o.visible );
		if ( deep ) out.push( o.rotation.x, o.rotation.y, o.rotation.z, o.rotation.order );

	}

	out.push( w.skin.material.opacity, w.skin.morphTargetInfluences[ 0 ], w.mixer.time );
	for ( const a of w.actions ) out.push( a.time, a.enabled, a.paused, a.weight, a.timeScale, a._loopCount, a.getEffectiveWeight(), a.getEffectiveTimeScale(), a.isRunning() );

	if ( deep ) {

		w.outer.updateMatrixWorld();
		for ( const o of w.objects ) out.push( ...o.matrixWorld.elements );

	}

	return out;

}

function firstDiff( a, b ) {

	if ( a.length !== b.length ) return 'length ' + a.length + ' vs ' + b.length;
	for ( let i = 0; i < a.length; i ++ ) if ( ! Object.is( a[ i ], b[ i ] ) ) return 'index ' + i + ': ' + a[ i ] + ' vs ' + b[ i ];
	return null;

}

export default async function ( q ) {

	const seeds = Number( q.get( 'seeds' ) || 200 ), frames = Number( q.get( 'frames' ) || 160 ), seed0 = Number( q.get( 'seed0' ) || 1 );
	const out = { cases: [], fail: false };

	const suites = [
		{ name: 'TRS clips only, no listeners', opt: { maxBones: 30, maxClips: 5, density: 0.8, additive: 0.25, jsTracks: false, localRoots: false, listeners: false, listenerOps: false } },
		{ name: 'TRS clips, loop/finished listeners that log', opt: { maxBones: 30, maxClips: 5, density: 0.8, additive: 0.25, jsTracks: false, localRoots: true, listeners: true, listenerOps: false } },
		{ name: 'TRS clips, listeners that start/stop/crossfade actions', opt: { maxBones: 20, maxClips: 6, density: 0.7, additive: 0.25, jsTracks: false, localRoots: true, listeners: true, listenerOps: true } },
		{ name: 'mixed: property-element, Euler, bool, material, morph tracks beside TRS; second roots; listeners with ops', opt: { maxBones: 12, maxClips: 5, density: 0.8, additive: 0.25, jsTracks: true, localRoots: true, listeners: true, listenerOps: true } },
	];

	const only = q.get( 'suite' );

	for ( let si = 0; si < suites.length; si ++ ) {

		if ( only !== null && Number( only ) !== si ) continue;

		const suite = suites[ si ];
		const res = { name: suite.name, seeds, frames, valuesCompared: 0, events: 0, mismatches: 0, first: null, kernelTracks: 0, jsTracks: 0, crossings: 0, conflicts: 0 };
		const s0 = { ...stats };

		for ( let s = 0; s < seeds; s ++ ) {

			const seed = seed0 * 100000 + si * 10000 + s;
			const A = makeWorld( seed, suite.opt ), B = makeWorld( seed, suite.opt ), C = makeWorld( seed, suite.opt );
			const sched = mulberry32( seed ^ 0xdeadbeef );
			let bad = null;

			for ( let f = 0; f < frames && bad === null; f ++ ) {

				const nOps = f === 0 ? 3 : ( sched() < 0.3 ? 1 + Math.floor( sched() * 3 ) : 0 );
				const dt = delta( sched );
				const deep = sched() < 0.15;
				const cKernel = sched() < 0.7;

				for ( const [ w, off ] of [[ A, true ], [ B, false ], [ C, ! cKernel ]] ) {

					globalThis.__3RS.off = off ? [ 'mixer' ] : undefined;
					w.frame = f;
					for ( let k = 0; k < nOps; k ++ ) op( w );
					w.mixer.update( dt );

				}

				globalThis.__3RS.off = undefined;

				const a = snapshot( A, deep ), b = snapshot( B, deep ), c = snapshot( C, deep );
				res.valuesCompared += a.length * 2;
				const d = firstDiff( a, b ) || firstDiff( a, c ) && ( 'world C ' + firstDiff( a, c ) );
				const e = firstDiff( A.events, B.events ) || firstDiff( A.events, C.events );
				if ( d !== null ) bad = 'seed ' + seed + ' frame ' + f + ' ' + d;
				else if ( e !== null ) bad = 'seed ' + seed + ' frame ' + f + ' events ' + e;

			}

			res.events += A.events.length;

			if ( bad !== null ) {

				res.mismatches ++;
				if ( res.first === null ) res.first = bad;

			}

		}

		res.kernelTracks = stats.mixerWasmTracks - s0.mixerWasmTracks;
		res.jsTracks = stats.mixerJSTracks - s0.mixerJSTracks;
		res.crossings = stats.crossings - s0.crossings;
		res.conflicts = stats.mixerConflicts - s0.mixerConflicts;
		if ( res.mismatches > 0 || res.kernelTracks === 0 ) out.fail = true;
		out.cases.push( res );
		console.log( JSON.stringify( res ) );

	}

	console.log( out.fail ? 'FAIL' : 'all identical' );
	return out;

}
