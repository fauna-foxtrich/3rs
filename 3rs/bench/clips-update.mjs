// node 3rs/bench/clips-update.mjs: Skeleton.update for the skeletons trunk leaves to the stock loop. What would taking them in
// gain? ns per bone: the stock loop (one bone's matrixWorld replaced); the kernel; the kernel after looking at 16 numbers of every
// bone from JS (all matrixWorlds held), which is what reading them in from JS costs, less the writes.
import * as T from '../../src/Three.Core.js';
const N = 70, rig = () => { const b = []; for ( let i = 0; i < N; i ++ ) { const x = new T.Bone(); x.position.set( 1, 2, i ); if ( i ) b[ i - 1 ].add( x ); b.push( x ); } b[ 0 ].updateMatrixWorld(); return new T.Skeleton( b ); };
const time = s => { const a = []; for ( let i = 0; i < 400; i ++ ) { const t = performance.now(); for ( let k = 0; k < 50; k ++ ) s.update(); a.push( performance.now() - t ); } return ( a.sort( ( x, y ) => x - y )[ 200 ] * 1e6 / 50 / N ).toFixed( 1 ); };
const kernel = rig(), held = rig(), foreign = rig();
held.bones.forEach( b => b.matrixWorld ); foreign.bones[ 3 ].matrixWorld = foreign.bones[ 3 ].matrixWorld.clone();
for ( let i = 0; i < 3; i ++ ) console.log( 'stock loop', time( foreign ), ' kernel', time( kernel ), ' kernel, matrices held', time( held ) );
