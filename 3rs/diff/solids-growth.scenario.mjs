// gate entry for the solids organ while the shared memory grows (its own page: every growth stays): see scenarios/solids-growth.js
import { gateRun } from './gate.mjs';
export const name = 'solids-growth';
export const run = ( page, env ) => gateRun( page, env, { scenarios: [ 'solids-growth.js' ], seeds: 1, cfg: { alwaysWasm: true } } );
