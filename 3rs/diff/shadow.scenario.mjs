// gate entry for the shadow organ (the scene walk of the shadow pass): see gate.mjs and scenarios/shadow-casters.js
import { gateRun } from './gate.mjs';
export const name = 'shadow';
export const run = ( page, env ) => gateRun( page, env, { scenarios: [ 'shadow-casters.js' ], seeds: 2, entry: 'src/Three.js' } );
