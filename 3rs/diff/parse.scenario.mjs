// gate entry for the parse organ (STL / PLY / OBJ parsing in its own wasm module): see gate.mjs and scenarios/parse-files.js
import { gateRun } from './gate.mjs';
export const name = 'parse';
export const run = ( page, env ) => gateRun( page, env, { scenarios: [ 'parse-files.js' ], seeds: 2, entry: 'src/Three.js', offA: [ 'parse' ], cfg: { alwaysWasm: true } } );
