// gate entry for the mv organ (modelView / normal matrices of the draw loop): see gate.mjs
// (size step 5: the mv organ's own batches are gone; the scenario tests its mirrors under submit's and the walk's writes)
import { gateRun } from './gate.mjs';
export const name = 'mv';
export const run = ( page, env ) => gateRun( page, env, { scenarios: [ 'mv-draw.js' ], seeds: 1, entry: 'src/Three.js' } );
