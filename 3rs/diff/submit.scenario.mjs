// gate entry for the submit organ (render seam S5): a hooked list three draws, then a planned list of the same
// table in one render (scenarios/submit-lists.js, b0f4501). The organ's wider differential against pristine r187
// is 3rs/test/render/submit/run.mjs.
import { gateRun } from './gate.mjs';
export const name = 'submit';
export const run = ( page, env ) => gateRun( page, env, { scenarios: [ 'submit-lists.js' ], seeds: 1, entry: 'src/Three.js' } );
