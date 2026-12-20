// Speed: N animated skinned characters of `bones` bones, 1 or 3 blended clips each.
// A frame is: every mixer.update( dt ) [timed: mixer], scene.updateMatrixWorld() [timed: world, the seam's],
// every skeleton.update() [timed: skeleton]. Same page, alternating blocks, three variants:
//   stock     characters constructed with `__3RS.off = true`: stock three objects, stock code, nothing in wasm
//   switched  slab-backed characters with the three anim organs switched off (stock anim code on the seam's objects)
//   kernel    slab-backed characters, everything on
// Clips are shaped like glTF exports: position + quaternion + scale tracks for every bone, linear, 30 keys/s.
import * as THREE from 'three';
// with ?three=r187 nothing of this tree's src/ is loaded into the page (stub counters), so pristine runs in its own module graph
const pristinePage = new URLSearchParams( location.search ).get( 'three' ) === 'r187';
const { stats } = pristinePage ? { stats: { mixerWasmTracks: 0 } } : await import( '../../../src/wasm/anim.js' );
const { slab } = pristinePage ? { slab: { crossings: 0, buffer: { byteLength: 0 } } } : await import( '../../../src/wasm/slab.js' );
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
	const modes = ( q.get( 'modes' ) || 'stock,switched,kernel' ).split( ',' );
	const out = { rows: [] };

	const OFF = { stock: true, switched: [ 'mixer', 'skeleton', 'skinning' ], kernel: undefined };

	for ( const N of sizes ) for ( const nClips of blends ) {

		const names = makeRig( mulberry32( 11 ), nBones ).bones.map( b => b.name );
		const sets = {};

		// stock-born and slab-born copies of the same cast (an object stays on the path it was constructed on)
		for ( const born of [ 'stock', 'slab' ] ) {

			if ( born === 'stock' && ! modes.includes( 'stock' ) ) continue;
			if ( born === 'slab' && ! modes.includes( 'kernel' ) && ! modes.includes( 'switched' ) ) continue;
			globalThis.__3RS.off = born === 'stock' ? true : undefined;

			const rand = mulberry32( 12 );
			const clips = makeClips( rand, names, nClips );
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

			sets[ born ] = { scene, chars };

		}

		globalThis.__3RS.off = undefined;

		const reps = Math.max( 1, Math.round( 400 / N ) ); // frames per sample
		const dt = 1 / 60;
		let tMixer = 0, tWorld = 0, tSkel = 0;

		function frames( count, set ) {

			const chars = set.chars, scene = set.scene;
			tMixer = 0; tWorld = 0; tSkel = 0;

			for ( let f = 0; f < count; f ++ ) {

				const t0 = performance.now();
				for ( let i = 0; i < N; i ++ ) chars[ i ].mixer.update( dt );
				const t1 = performance.now();
				scene.updateMatrixWorld();
				const t2 = performance.now();
				for ( let i = 0; i < N; i ++ ) chars[ i ].rig.skeleton.update();
				const t3 = performance.now();
				tMixer += t1 - t0; tWorld += t2 - t1; tSkel += t3 - t2;

			}

			tMixer /= count; tWorld /= count; tSkel /= count;

		}

		const res = {};
		for ( const mode of modes ) res[ mode ] = { mixer: [], world: [], skel: [] };
		let crossings = 0, rebuilt = 0;

		for ( let round = 0; round < rounds; round ++ ) for ( const mode of modes ) {

			const set = mode === 'stock' ? sets.stock : sets.slab;
			globalThis.__3RS.off = OFF[ mode ];
			frames( Math.max( 20, Math.round( 20000 / ( N * nClips ) ) ), set ); // JIT warm
			const c0 = slab.crossings, b0 = stats.mixerWasmTracks;
			const m = [], w = [], s = [];
			for ( let k = 0; k < samples; k ++ ) {

				frames( reps, set ); m.push( tMixer ); w.push( tWorld ); s.push( tSkel );

			}

			res[ mode ].mixer.push( median( m ) ); res[ mode ].world.push( median( w ) ); res[ mode ].skel.push( median( s ) );
			if ( mode === 'kernel' ) {

				crossings = ( slab.crossings - c0 ) / ( samples * reps ); rebuilt = stats.mixerWasmTracks - b0;

			}

		}

		globalThis.__3RS.off = undefined;

		const row = { characters: N, bones: nBones, clips: nClips, tracksPerFrame: N * nClips * nBones * 3 };

		for ( const mode of modes ) {

			row[ mode ] = { mixerMs: median( res[ mode ].mixer ), worldMs: median( res[ mode ].world ), skeletonMs: median( res[ mode ].skel ), mixerRounds: res[ mode ].mixer };
			row[ mode ].totalMs = row[ mode ].mixerMs + row[ mode ].worldMs + row[ mode ].skeletonMs;

		}

		row.crossingsPerFrame = crossings; row.tracksRebuiltWhileTimed = rebuilt; row.memoryMB = slab.buffer.byteLength / 1048576;
		out.rows.push( row );
		console.log( JSON.stringify( row ) );

		for ( const born in sets ) {

			for ( const c of sets[ born ].chars ) { c.mixer.stopAllAction(); sets[ born ].scene.remove( c.rig.root ); }
			sets[ born ].chars.length = 0;

		}

		if ( globalThis.gc ) globalThis.gc();
		await new Promise( r => setTimeout( r, 50 ) );

	}

	return out;

}
