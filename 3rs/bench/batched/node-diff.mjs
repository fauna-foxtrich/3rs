// node 3rs/bench/batched/node-diff.mjs [pristine three root] [--quick] [--sizes=1000,3000]
// Compares pristine r187 (if a root is given), this tree with the organ off, and this tree with it on.
import { runAll } from './diff.mjs';
import { batchedStats } from '../../../src/wasm/batched.js';
import * as W from '../../../src/Three.Core.js';

const args = process.argv.slice( 2 );
const root = args.find( a => ! a.startsWith( '--' ) );
const sizesArg = args.find( a => a.startsWith( '--sizes=' ) );
const impls = [];
if ( root ) impls.push( { name: 'pristine', T: await import( root + '/src/Three.Core.js' ), off: false } );
impls.push( { name: 'off', T: W, off: true }, { name: 'wasm', T: W, off: false } );
const t = performance.now();
const fails = runAll( impls, console.log, { afterSeeded: () => console.log( `seeded cases: kernel calls ${batchedStats.crossings}, adopts ${batchedStats.adopts}, fallbacks to stock ${batchedStats.fallbacks}` ), quick: args.includes( '--quick' ), sizes: sizesArg ? sizesArg.slice( 8 ).split( ',' ).map( Number ) : undefined } );
console.log( `kernel calls ${batchedStats.crossings}, adopts ${batchedStats.adopts}, fallbacks to stock ${batchedStats.fallbacks}; ${( ( performance.now() - t ) / 1000 ).toFixed( 1 )} s` );
process.exit( fails.length ? 1 : 0 );
