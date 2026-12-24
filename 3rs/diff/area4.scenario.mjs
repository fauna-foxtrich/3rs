// gate entry for user code on what the organs read and write directly (scenarios/area4.js)
import { gateRun } from './gate.mjs';
export const name = 'area4';
export const run = ( page, env ) => gateRun( page, env, { scenarios: [ 'area4.js' ], seeds: 2 } );
