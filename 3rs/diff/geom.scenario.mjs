// gate entry for the geom organ (bulk geometry processing): see gate.mjs, scenarios/geom-ops.js and geom-patched.js
import { gateRun } from './gate.mjs';
export const name = 'geom';
export const run = ( page, env ) => gateRun( page, env, { scenarios: [ 'geom-ops.js', 'geom-patched.js' ], seeds: 2, entry: 'src/Three.js', cfg: { alwaysWasm: true } } );
