// Differential: AnimationMixer, stock JS (`__3RS.off = ['mixer']`) against the kernel.
// Two (or three) identical worlds are built from one seed and driven by the same seeded schedule;
// after every frame every target's position / quaternion / scale / matrixWorldNeedsUpdate (and at
// random frames its Euler and world matrix), every action's state, and the event log must be identical.
//   world A: stock every frame      world B: kernel every frame      world C: switches at random frames
import * as THREE from 'three';
import { stats } from '../../../src/wasm/anim.js';
import { slab } from '../../../src/wasm/slab.js';
import { mulberry32 } from './util.js';
import { mixerWorld, SUITES } from './mixer-world.js';

const { makeWorld, op, delta, snapshot, firstDiff } = mixerWorld( THREE );

export default async function ( q ) {

	const seeds = Number( q.get( 'seeds' ) || 200 ), frames = Number( q.get( 'frames' ) || 160 ), seed0 = Number( q.get( 'seed0' ) || 1 );
	const out = { cases: [], fail: false };

	const suites = SUITES;

	const only = q.get( 'suite' );

	// ... and ten more times at the moment the organ itself allocates (a PropertyMixer, a keyframe copy, a table),
	// which is when three's own code is most likely to be holding a typed array
	let mallocs = 0, stressed = 0;
	const malloc = slab.malloc;
	slab.malloc = bytes => {

		if ( ++ mallocs % 1500 === 700 && stressed < 10 && slab.growth === 'grow' && ! q.get( 'nogrow' ) ) { stressed ++; growMemory(); }
		return malloc( bytes );

	};

	function growMemory() {

		if ( slab.growth !== 'grow' || q.get( 'nogrow' ) ) return;
		const before = slab.generation, held = [];
		while ( slab.generation === before ) held.push( malloc( 1 << 20 ) );
		for ( const p of held ) slab.free( p );

	}

	for ( let si = 0; si < suites.length; si ++ ) {

		if ( only !== null && Number( only ) !== si ) continue;

		const suite = suites[ si ];
		const res = { name: suite.name, seeds, frames, valuesCompared: 0, events: 0, mismatches: 0, first: null, kernelTracks: 0, jsTracks: 0, crossings: 0, conflicts: 0 };
		const s0 = { ...stats };
		const growSeed = Math.floor( seeds / 2 );
		res.grown = 0;

		for ( let s = Number( q.get( 'from' ) || 0 ); s < seeds; s ++ ) {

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

					// twice per suite the wasm memory grows in the middle of a run, between two worlds' updates:
					// every typed array over it is replaced, and nothing may notice
					if ( w === C && f === 31 && ( s === 1 || s === growSeed ) ) { growMemory(); res.grown ++; }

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

	slab.malloc = malloc;
	out.growthsAtAllocation = stressed; out.memoryGenerations = slab.generation;
	console.log( 'memory grown ' + slab.generation + ' times, ' + stressed + ' of them forced inside an organ allocation' );
	console.log( out.fail ? 'FAIL' : 'all identical' );
	return out;

}
