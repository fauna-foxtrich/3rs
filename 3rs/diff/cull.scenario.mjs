// gate entry for the cull organ (visibility pass + render-list sort): see gate.mjs, scenarios/cull-lists.js and cull-kinds.js
import { gateRun } from './gate.mjs';
export const name = 'cull';
export const run = ( page, env ) => gateRun( page, env, { scenarios: [ 'cull-lists.js', 'cull-kinds.js' ], seeds: 3, entry: 'src/Three.js' } );
