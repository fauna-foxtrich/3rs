// gate entry for user code that changes the animation pipeline after the mixer's first update (scenarios/anim-patch.js)
import { gateRun } from './gate.mjs';
export const name = 'anim-patch';
export const run = ( page, env ) => gateRun( page, env, { scenarios: [ 'anim-patch.js' ], seeds: 4 } );
