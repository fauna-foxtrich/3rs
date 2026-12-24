// node 3rs/geom-test/run-node.mjs [sizes...]     differential, stock vs kernel, in Node
// GEOM_ARENA_MB=n: arena mode (seam memory fixed, n MB for organs). GEOM_PREFILL_MB=n: hold n MB of the shared
// memory first, so every later address is above it (addresses past 2^31), in either mode.
globalThis.__3RS = Object.assign( { alwaysWasm: true }, process.env.GEOM_ARENA_MB ? { geomArena: true, growth: 'fixed', organHeapMB: Number( process.env.GEOM_ARENA_MB ) } : {} );
import { register } from 'node:module';
register( 'data:text/javascript,' + encodeURIComponent( `export async function resolve( s, c, n ) { return s === 'three' ? { url: '${new URL( '../../src/Three.js', import.meta.url ).href}', shortCircuit: true } : n( s, c ); }` ) ); // the addons' 'three' is this tree's, not build/
const THREE = await import( '../../src/Three.js' );
await ( await import( '../gate/pages/organs.js' ) ).organsHere( new URL( '../../', import.meta.url ).href );
const BGU = await import( '../../examples/jsm/utils/BufferGeometryUtils.js' );
const { runAll } = await import( './diff.js' );
globalThis.__geomTest = THREE.BufferAttribute.prototype[ Symbol.for( '3rs.geom' ) ];
const { slab } = await import( '../../src/wasm/slab.js' );
const held = [];
for ( let left = Number( process.env.GEOM_PREFILL_MB || 0 ); left > 0; left -= 700 ) held.push( slab.malloc( Math.min( left, 700 ) * 1048576 ) );
if ( held.length ) console.log( 'prefilled; next address', slab.malloc( 64 ), 'growth', slab.growth, 'arena', globalThis.__geomTest.arena );
const sizes = process.argv.slice( 2 ).map( Number );
const r = runAll( THREE, BGU, sizes.length ? sizes : [ 3, 100, 1000, 70000 ], console.log );
console.log( `${r.cases} cases, ${r.failures} failed, NaN payload differences: ${r.nanPayload}` );
console.log( JSON.stringify( globalThis.__geomTest.stats ) );
process.exit( r.failures ? 1 : 0 );
