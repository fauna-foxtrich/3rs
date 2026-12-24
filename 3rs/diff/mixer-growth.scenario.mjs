// gate entry for the memory growing inside user code that a mixer update runs (its own page, one seed: every growth stays):
// see scenarios/mixer-growth.js
import { gateRun } from './gate.mjs';
export const name = 'mixer-growth';
export const run = ( page, env ) => gateRun( page, env, { scenarios: [ 'mixer-growth.js' ], seeds: 1 } );
