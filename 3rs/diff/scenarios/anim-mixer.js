// organ/anim: AnimationMixer. The worlds, clips and operation schedule of 3rs/test/anim/mixer-diff.js (random
// position / quaternion / scale clips of every interpolation, additive and normal, weights, fades, crossfades,
// warps, time scales, loop modes, listeners that start and stop actions, uncaching, user writes to bones, and
// tracks the kernel must leave to stock JS), one world per side. After every frame everything user code can
// see is recorded: every target's TRS, flags, Euler and world matrix, every action's state, the event log.
import { mixerWorld, SUITES } from '../../test/anim/mixer-world.js';
import { stats } from '../../../src/wasm/anim.js';

export const name = 'anim-mixer';

const WORLDS = 5, FRAMES = 120;

function mulberry32( a ) {

	return function () {

		a |= 0; a = a + 0x6D2B79F5 | 0;
		let t = Math.imul( a ^ a >>> 15, 1 | a );
		t = t + Math.imul( t ^ t >>> 7, 61 | t ) ^ t;
		return ( ( t ^ t >>> 14 ) >>> 0 ) / 4294967296;

	};

}

export function run( { THREE, record, seed, side } ) {

	const { makeWorld, op, delta, snapshot } = mixerWorld( THREE );
	const s0 = { ...stats };

	for ( let si = 0; si < SUITES.length; si ++ ) {

		for ( let k = 0; k < WORLDS; k ++ ) {

			const worldSeed = ( seed ^ ( si * 7919 + k * 104729 ) ) | 0;
			const w = makeWorld( worldSeed, SUITES[ si ].opt );
			const sched = mulberry32( worldSeed ^ 0xdeadbeef );

			for ( let f = 0; f < FRAMES; f ++ ) {

				const nOps = f === 0 ? 3 : ( sched() < 0.3 ? 1 + Math.floor( sched() * 3 ) : 0 );
				const dt = delta( sched );
				const deep = sched() < 0.15;
				w.frame = f;
				for ( let i = 0; i < nOps; i ++ ) op( w );
				w.mixer.update( dt );
				record( 'frame', snapshot( w, deep ).map( v => typeof v === 'string' ? v.charCodeAt( 0 ) * 65536 + v.charCodeAt( 1 ) : v ) ); // Euler orders

			}

			record( 'events', w.events.join( ' ' ) );

		}

	}

	// a comparison of stock with stock proves nothing
	const tracks = stats.mixerWasmTracks - s0.mixerWasmTracks;
	if ( side === 'B' && tracks < 1000 ) throw new Error( 'anim-mixer: the kernel path was not exercised (' + tracks + ' tracks)' );
	if ( side === 'A' && tracks !== 0 ) throw new Error( 'anim-mixer: the kernel ran on the stock side' );

}
