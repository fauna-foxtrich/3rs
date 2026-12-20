// gate entry for the cull organ (visibility pass + render-list sort): see gate.mjs and scenarios/cull-lists.js
import { gateRun } from './gate.mjs';
export const name = 'cull';
export const run = ( page, env ) => gateRun( page, env, { scenarios: [ 'cull-lists.js' ], seeds: 3, entry: 'src/Three.js' } );
