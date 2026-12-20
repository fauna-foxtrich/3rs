// gate entry for the seam's memory-growth stress (every organ live, the memory growing between frames and inside
// every organ's phase): see scenarios/growth-stress.js
import { gateRun } from './gate.mjs';
export const name = 'growth';
export const run = ( page, env ) => gateRun( page, env, { scenarios: [ 'growth-stress.js' ], seeds: 1, entry: 'src/Three.js', cfg: { mvMain: true, alwaysWasm: true, raycastMinTriangles: 0 } } );
