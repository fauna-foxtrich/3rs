// node 3rs/geom-test/run-node.mjs [sizes...]     differential, stock vs kernel, in Node
globalThis.__3RS = Object.assign( { alwaysWasm: true }, process.env.GEOM_ARENA_MB ? { geomArenaMB: Number( process.env.GEOM_ARENA_MB ) } : {} );
const THREE = await import( '../../src/Three.js' );
const BGU = await import( '../../examples/jsm/utils/BufferGeometryUtils.js' );
const { runAll } = await import( './diff.js' );
// GEOM_PREFILL_MB: hold that much of the arena first, so every later address is above it (addresses past 2^31)
const prefill = process.env.GEOM_PREFILL_MB ? globalThis[ Symbol.for( '3rs.geom' ) ].typed( Uint8Array, Number( process.env.GEOM_PREFILL_MB ) * 1048576 ) : null;
if ( prefill ) console.log( 'prefill at', prefill.byteOffset, 'in arena:', prefill.buffer === globalThis[ Symbol.for( '3rs.geom' ) ]._memory().buffer );
const sizes = process.argv.slice( 2 ).map( Number );
const r = runAll( THREE, BGU, sizes.length ? sizes : [ 3, 100, 1000, 70000 ], console.log );
console.log( `${r.cases} cases, ${r.failures} failed, NaN payload differences: ${r.nanPayload}` );
console.log( JSON.stringify( globalThis[ Symbol.for( '3rs.geom' ) ].stats ) );
process.exit( r.failures ? 1 : 0 );
