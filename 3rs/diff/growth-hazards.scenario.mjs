// gate entry for user code that allocates in the middle of an organ's operation (getters, patched methods; every
// organ live, its own page: see scenarios/growth-hazards.js)
import { gateRun } from './gate.mjs';
export const name = 'growth-hazards';
export const run = ( page, env ) => gateRun( page, env, { scenarios: [ 'growth-hazards.js' ], seeds: 1, entry: 'src/Three.js', cfg: { mvMain: true, alwaysWasm: true, raycastMinTriangles: 0 } } );
