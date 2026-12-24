// gate entry for the solids organ (shape builders, EdgesGeometry, WireframeGeometry): see gate.mjs and scenarios/solids-ops.js
import { gateRun } from './gate.mjs';
export const name = 'solids';
export const run = ( page, env ) => gateRun( page, env, { scenarios: [ 'solids-ops.js', 'solids-paths.js' ], seeds: 3, cfg: { alwaysWasm: true } } );
