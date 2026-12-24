// The one-time cost of the solids module: ms for the first CylinderGeometry of a fresh process, organ on or off.
// usage: for i in 1 2 3; do node 3rs/shape-test/first-call.mjs on; node 3rs/shape-test/first-call.mjs off; done
globalThis.__3RS = { off: process.argv[ 2 ] === 'off' ? [ 'solids' ] : [] };
const T = await import( '../../src/Three.Core.js' );
new T.BoxGeometry(); new T.SphereGeometry(); // the seam, geom and the attribute classes are warm on any page
const a = performance.now(); new T.CylinderGeometry(); const b = performance.now(); new T.CylinderGeometry( 1, 2 ); const c = performance.now();
console.log( process.argv[ 2 ], 'first', ( b - a ).toFixed( 3 ), 'second', ( c - b ).toFixed( 3 ), 'ms' );
