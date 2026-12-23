// gate entry for the matrix organ (the seam): see gate.mjs
import { gateRun } from './gate.mjs';
export const name = 'matrix';
export const run = ( page, env ) => gateRun( page, env, { scenarios: [ 'matrix-tree.js', 'matrix-dirty.js', 'matrix-override.js', 'scratch-object.js' ], seeds: 6 } );
