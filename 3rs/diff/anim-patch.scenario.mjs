// gate entry for user code that changes the animation pipeline after the mixer's first update (scenarios/anim-patch.js),
// and for keyframe arrays it holds and writes into (scenarios/keyframes-held.js)
import { gateRun } from './gate.mjs';
export const name = 'anim-patch';
export const run = ( page, env ) => gateRun( page, env, { scenarios: [ 'anim-patch.js', 'keyframes-held.js' ], seeds: 4 } );
