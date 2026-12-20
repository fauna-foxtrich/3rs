// gate entry for the mv organ (modelView / normal matrices of the draw loop): see gate.mjs
// cfg.mvMain: the main passes are opt-in (src/wasm/mv.js); the scenario tests them and the shadow pass
import { gateRun } from './gate.mjs';
export const name = 'mv';
export const run = ( page, env ) => gateRun( page, env, { scenarios: [ 'mv-draw.js' ], seeds: 1, entry: 'src/Three.js', cfg: { mvMain: true } } );
