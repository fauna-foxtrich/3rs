// node 3rs/bench/batched/node-speed.mjs [sizes] : the speed bench under node (same V8 family; Chrome is the grader)
import { runSpeed } from './speed.mjs';
import { batchedStats } from '../../../src/wasm/batched.js';
import * as W from '../../../src/Three.Core.js';
globalThis.__3RS = globalThis.__3RS || {};
const q = new URLSearchParams( process.argv[ 2 ] || '' );
const impls = [ { name: 'off', T: W, off: true }, { name: 'wasm', T: W, off: false } ];
await runSpeed( q.get( 'only' ) === 'wasm' ? [ impls[ 1 ] ] : impls, console.log, batchedStats, q );
