// node 3rs/bench/batched/node-growth.mjs [pristine three root] [--growth=grow|fixed] [--frames=36]
// Growth of the kernel memory mid frame loop (see growthCase in diff.mjs), then the ordinary
// differential at two sizes in the memory as it is afterwards.
const args = process.argv.slice( 2 );
const opt = ( k, d ) => { const a = args.find( a => a.startsWith( `--${k}=` ) ); return a ? a.slice( k.length + 3 ) : d; };
globalThis.__3RS = { growth: opt( 'growth', 'grow' ) };
const root = args.find( a => ! a.startsWith( '--' ) );
const { growthCase, runAll } = await import( './diff.mjs' );
const W = await import( '../../../src/Three.Core.js' );
const slab = await import( '../../../src/wasm/slab.js' );
const impls = [];
if ( root ) impls.push( { name: 'pristine', T: await import( root + '/src/Three.Core.js' ), off: false } );
impls.push( { name: 'off', T: W, off: true }, { name: 'wasm', T: W, off: false } );
const fails = growthCase( impls, console.log, { slab, frames: Number( opt( 'frames', 36 ) ) } );
const lines = [];
fails.push( ...runAll( impls, s => lines.push( s ), { sizes: [ 1000, 3000 ] } ) );
console.log( lines[ lines.length - 1 ] + ' (after the growth)' );
process.exit( fails.length ? 1 : 0 );
