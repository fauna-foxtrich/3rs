// node --import ./3rs/bench/raycast/node-three.mjs 3rs/bench/raycast/diff-node.mjs [scale]
import * as THREE from 'three';
import * as organ from '../../../src/wasm/raycast.js';
import { runDiff } from './diff.js';
for ( const k of [ 'warn', 'error' ] ) console[ k ] = () => {};
const t0 = performance.now();
const rep = runDiff( THREE, organ, { scale: Number( process.argv[ 2 ] || 1 ) } );
console.log( 'class | rays | hits | organ queries | stock fallbacks | builds | bad rays | max abs diff | stock-noise rays | stock-noise hits' );
for ( const c of rep.classes ) console.log( [ c.name, c.rays, c.hits, c.organQueries, c.stockFallbacks, c.builds, c.badRays, c.maxAbsDiff, c.noiseRays, c.noiseHits ].join( ' | ' ) );
console.log( 'TOTAL rays', rep.rays, 'hits', rep.hits, 'bad', rep.badRays, 'maxAbsDiff', rep.maxAbsDiff, 'stock-noise rays', rep.noiseRays, 'stock-noise hits', rep.noiseHits, 'in', Math.round( performance.now() - t0 ), 'ms' );
for ( const d of rep.firstDiffs ) console.log( JSON.stringify( d ) );
console.log( JSON.stringify( organ.raycastStats() ) );
