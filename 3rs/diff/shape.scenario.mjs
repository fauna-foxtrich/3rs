// gate entry for the shape organ (earcut, curves, Shape / Extrude / Tube geometry): see gate.mjs and scenarios/shape-ops.js
import { gateRun } from './gate.mjs';
export const name = 'shape';
export const run = ( page, env ) => gateRun( page, env, { scenarios: [ 'shape-ops.js' ], seeds: 2, entry: 'src/Three.js', cfg: { alwaysWasm: true } } );
