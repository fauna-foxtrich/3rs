// Replays the oracle fixtures against this tree and reports how much of it ran in the kernel.
// usage (from 3rs/oracle): node --import ../shape-test/three-src-loader.mjs ../shape-test/oracle-replay.mjs
import { shapeStats } from '../../src/wasm/shape.js';
process.on( 'exit', () => process.stderr.write( 'shape organ during replay: ' + JSON.stringify( shapeStats ) + '\n' ) );
await import( '../oracle/verify.mjs' );
