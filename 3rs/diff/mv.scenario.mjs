// gate entry for the mv organ (modelView / normal matrices of the draw loop): see gate.mjs
import { gateRun } from './gate.mjs';
export const name = 'mv';
export const run = ( page, env ) => gateRun( page, env, { scenarios: [ 'mv-draw.js' ], seeds: 1, entry: 'src/Three.js' } );
