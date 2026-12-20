// Speed: N animated skinned characters of `bones` bones, 1 or 3 blended clips each.
// A frame is: every mixer.update( dt ) [timed: mixer], scene.updateMatrixWorld() [not timed, trunk's],
// every skeleton.update() [timed: skeleton]. Stock = `__3RS.off`, same page, alternating blocks.
// Clips are shaped like glTF exports: position + quaternion + scale tracks for every bone, linear, 30 keys/s.
import * as THREE from 'three';
import { stats } from '../../../src/wasm/anim.js';
import { mulberry32, median } from './util.js';
import { makeRig } from './rig.js';

function makeClips( rand, names, count ) {

	const clips = [];

	for ( let c = 0; c < count; c ++ ) {

		const tracks = [], keys = 31, duration = 1 + c * 0.13;

		for ( const name of names ) {

			const times = [], p = [], q = [], s = [];
			const base = new THREE.Quaternion( rand() - 0.5, rand() - 0.5, rand() - 0.5, rand() - 0.5 ).normalize();
			const axis = new THREE.Vector3( rand() - 0.5, rand() - 0.5, rand() - 0.5 ).normalize();
			const amp = 0.2 + rand() * 0.6, phase = rand() * 6.28, px = rand(), py = rand(), pz = rand();
			const tmp = new THREE.Quaternion();

			for ( let k = 0; k < keys; k ++ ) {

				const t = k / ( keys - 1 ), w = Math.sin( t * 6.2832 + phase );
				times.push( t * duration );
				tmp.setFromAxisAngle( axis, amp * w ).multiply( base );
				q.push( tmp.x, tmp.y, tmp.z, tmp.w );
				p.push( px + 0.1 * w, py + 0.1 * w, pz );
				s.push( 1, 1 + 0.05 * w, 1 );

			}

			tracks.push( new THREE.VectorKeyframeTrack( name + '.position', times, p ) );
			tracks.push( new THREE.QuaternionKeyframeTrack( name + '.quaternion', times, q ) );
			tracks.push( new THREE.VectorKeyframeTrack( name + '.scale', times, s ) );

		}

		clips.push( new THREE.AnimationClip( 'clip' + c, - 1, tracks ) );

	}

	return clips;

}

export default async function ( q ) {

	const nBones = Number( q.get( 'bones' ) || 60 );
	const sizes = ( q.get( 'n' ) || '1,100,1000' ).split( ',' ).map( Number );
	const blends = ( q.get( 'clips' ) || '1,3' ).split( ',' ).map( Number );
	const samples = Number( q.get( 'samples' ) || 60 ), rounds = Number( q.get( 'rounds' ) || 3 );
	const modes = ( q.get( 'modes' ) || 'stock,kernel' ).split( ',' ); // `modes=stock`: never let the kernel touch the scene
	const out = { rows: [] };

	for ( const N of sizes ) for ( const nClips of blends ) {

		const rand = mulberry32( 11 );
		const proto = makeRig( rand, nBones );
		const clips = makeClips( rand, proto.bones.map( b => b.name ), nClips );
		const scene = new THREE.Scene();
		const chars = [];

		for ( let i = 0; i < N; i ++ ) {

			// same bone names in every character, so the clips (and their keyframe arrays) are shared, as with SkeletonUtils.clone
			const rig = makeRig( mulberry32( 11 ), nBones );
			rig.skeleton.computeBoneTexture();
			scene.add( rig.root );
			const mixer = new THREE.AnimationMixer( rig.root );
			const weights = nClips === 1 ? [ 1 ] : [ 0.5, 0.3, 0.2 ];
			clips.forEach( ( c, k ) => {

				const a = mixer.clipAction( c ); a.setEffectiveWeight( weights[ k ] ); a.time = rand() * c.duration; a.play();

			} );
			chars.push( { rig, mixer } );

		}

		const reps = Math.max( 1, Math.round( 400 / N ) ); // frames per sample
		const dt = 1 / 60;
		let tMixer = 0, tSkel = 0;

		function frames( count ) {

			tMixer = 0; tSkel = 0;

			for ( let f = 0; f < count; f ++ ) {

				const t0 = performance.now();
				for ( let i = 0; i < N; i ++ ) chars[ i ].mixer.update( dt );
				const t1 = performance.now();
				scene.updateMatrixWorld();
				const t2 = performance.now();
				for ( let i = 0; i < N; i ++ ) chars[ i ].rig.skeleton.update();
				tMixer += t1 - t0; tSkel += performance.now() - t2;

			}

			tMixer /= count; tSkel /= count;

		}

		const res = { stock: { mixer: [], skel: [] }, kernel: { mixer: [], skel: [] } };
		let crossings = 0, rebuilt = 0;

		for ( let round = 0; round < rounds; round ++ ) for ( const mode of modes ) {

			globalThis.__3RS.off = mode === 'stock' ? true : undefined;
			frames( Math.max( 20, Math.round( 20000 / ( N * nClips ) ) ) ); // JIT warm
			const c0 = stats.crossings, b0 = stats.mixerWasmTracks;
			const m = [], s = [];
			for ( let k = 0; k < samples; k ++ ) {

				frames( reps ); m.push( tMixer ); s.push( tSkel );

			}

			res[ mode ].mixer.push( median( m ) ); res[ mode ].skel.push( median( s ) );
			if ( mode === 'kernel' ) {

				crossings = ( stats.crossings - c0 ) / ( samples * reps ); rebuilt = stats.mixerWasmTracks - b0;

			}

		}

		globalThis.__3RS.off = undefined;

		const row = {
			characters: N, bones: nBones, clips: nClips, tracksPerFrame: N * nClips * nBones * 3,
			mixerStockMs: median( res.stock.mixer ), mixerKernelMs: median( res.kernel.mixer ),
			skeletonStockMs: median( res.stock.skel ), skeletonKernelMs: median( res.kernel.skel ),
			mixerStockRounds: res.stock.mixer, mixerKernelRounds: res.kernel.mixer,
			crossingsPerFrame: crossings, tracksRebuiltWhileTimed: rebuilt, heapMB: stats.heapUsed / 1048576
		};
		row.mixerSpeedup = row.mixerStockMs / row.mixerKernelMs;
		row.skeletonSpeedup = row.skeletonStockMs / row.skeletonKernelMs;
		out.rows.push( row );
		console.log( JSON.stringify( row ) );

		for ( const c of chars ) {

			c.mixer.stopAllAction(); scene.remove( c.rig.root );

		}

		chars.length = 0;
		if ( globalThis.gc ) globalThis.gc();
		await new Promise( r => setTimeout( r, 50 ) );

	}

	return out;

}
