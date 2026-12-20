// gate entry for the batched organ (BatchedMesh / InstancedMesh per-instance phases): see gate.mjs
import { gateRun } from './gate.mjs';
export const name = 'batched';
export const run = ( page, env ) => gateRun( page, env, { scenarios: [ 'batched.js' ], seeds: 2 } );
