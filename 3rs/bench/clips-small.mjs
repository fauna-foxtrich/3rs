// node 3rs/bench/clips-small.mjs <tree A> <tree B>: calls below the minimum sizes, ns per call on each, what B adds, the ratio (run both orders)
import { pathToFileURL } from 'node:url'; import path from 'node:path';
const [ a, b ] = process.argv.slice( 2 );
const load = t => import( pathToFileURL( path.resolve( t, 'src/Three.Core.js' ) ).href );
const T = [ await load( a ), await load( b ) ];
const mk = ( T, kind, n ) => {
	if ( kind === 'f32' || kind === 'u8' ) { const g = new T.BufferGeometry(); const s = Float32Array.from( { length: n * 4 }, ( _, i ) => i % 4 === 0 ? 0.5 : 0.25 ); g.setAttribute( 'skinWeight', kind === 'f32' ? new T.BufferAttribute( s, 4 ) : new T.BufferAttribute( Uint8Array.from( s, v => v * 200 ), 4, true ) ); const m = new T.SkinnedMesh( g ); return () => m.normalizeSkinWeights(); }
	const q = kind === 'quat', t = new T[ q ? 'QuaternionKeyframeTrack' : 'VectorKeyframeTrack' ]( q ? 'a.quaternion' : 'a.position', Float32Array.from( { length: n }, ( _, i ) => i / 30 ), new Float32Array( n * ( q ? 4 : 3 ) ).fill( 0.5 ) );
	if ( kind === 'order' ) { const l = Array.from( { length: n }, ( _, i ) => ( i * 7 ) % n ); return () => T.AnimationUtils.getKeyframeOrder( l ); }
	const c = new T.AnimationClip( 'c', 1, [ t ] );
	return () => T.AnimationUtils.makeClipAdditive( c, 0 );
};
for ( const [ kind, n ] of [ [ 'f32', 1 ], [ 'f32', 16 ], [ 'f32', 64 ], [ 'u8', 16 ], [ 'quat', 2 ], [ 'quat', 8 ], [ 'quat', 32 ], [ 'vec', 8 ], [ 'order', 8 ] ] ) {
	const f = T.map( t => mk( t, kind, n ) ), K = 2000, s = [ [], [] ];
	for ( let i = 0; i < 600; i ++ ) for ( const j of i & 1 ? [ 0, 1 ] : [ 1, 0 ] ) { const t0 = process.hrtime.bigint(); for ( let k = 0; k < K; k ++ ) f[ j ](); if ( i > 100 ) s[ j ].push( Number( process.hrtime.bigint() - t0 ) / K ); }
	const m = s.map( x => x.sort( ( p, q ) => p - q )[ x.length >> 1 ] );
	console.log( kind.padEnd( 6 ), String( n ).padStart( 4 ), m[ 0 ].toFixed( 1 ).padStart( 9 ), m[ 1 ].toFixed( 1 ).padStart( 9 ), ' +' + ( m[ 1 ] - m[ 0 ] ).toFixed( 1 ), ( m[ 1 ] / m[ 0 ] ).toFixed( 2 ) );
}
