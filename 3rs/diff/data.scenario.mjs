// gate entry for the data organ (array loops of the renderer, attributes, textures and utilities): see scenarios/data-ops.js
import { gateRun } from './gate.mjs';
export const name = 'data';
export const run = ( page, env ) => gateRun( page, env, { scenarios: [ 'data-ops.js' ], seeds: 3, entry: 'src/Three.js', cfg: { alwaysWasm: true } } );
