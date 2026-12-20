// node 3rs/geom-test/run-node.mjs [sizes...]     differential, stock vs kernel, in Node
globalThis.__3RS = Object.assign( { alwaysWasm: true }, process.env.GEOM_ARENA_MB ? { geomArenaMB: Number( process.env.GEOM_ARENA_MB ) } : {} );
const THREE = await import( '../../src/Three.js' );
const BGU = await import( '../../examples/jsm/utils/BufferGeometryUtils.js' );
const { runAll } = await import( './diff.mjs' );
const sizes = process.argv.slice( 2 ).map( Number );
const r = runAll( THREE, BGU, sizes.length ? sizes : [ 3, 100, 1000, 70000 ], console.log );
console.log( `${r.cases} cases, ${r.failures} failed, NaN payload differences: ${r.nanPayload}` );
console.log( JSON.stringify( globalThis[ Symbol.for( '3rs.geom' ) ].stats ) );
process.exit( r.failures ? 1 : 0 );
