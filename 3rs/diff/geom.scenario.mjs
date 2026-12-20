// gate entry for the geom organ (bulk geometry processing): see gate.mjs and scenarios/geom-ops.js
import { gateRun } from './gate.mjs';
export const name = 'geom';
export const run = ( page, env ) => gateRun( page, env, { scenarios: [ 'geom-ops.js' ], seeds: 2, entry: 'src/Three.js', cfg: { alwaysWasm: true } } );
