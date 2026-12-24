// Two trees against each other in one process: geom's bulk operations on small geometries (what the patched-method checks cost).
// usage: node 3rs/geom-test/bench-guard.mjs <other tree> [samples] [filter]     prints this tree / the other. The tree loaded second
// is often 1 to 3% off by its place alone: run it from both trees and take the geometric mean of the one and the inverse of the other.
import { pathToFileURL } from 'node:url';
import path from 'node:path';
const A = await import( pathToFileURL( path.resolve( process.argv[ 2 ], 'src/Three.Core.js' ) ) ), B = await import( '../../src/Three.Core.js' );
const SAMPLES = + ( process.argv[ 3 ] || 21 ), FILTER = new RegExp( process.argv[ 4 ] || '' ), med = a => a.slice().sort( ( x, y ) => x - y )[ a.length >> 1 ];

function make( T, n ) {

	const floats = k => Float32Array.from( { length: n * k }, ( _, i ) => Math.sin( i * 7.3 + k ) );
	const g = new T.BufferGeometry(), soup = new T.BufferGeometry(), p = new T.BufferAttribute( floats( 3 ), 3 ), q = new T.BufferAttribute( floats( 2 ), 2 );
	g.setAttribute( 'position', p ); g.setAttribute( 'normal', new T.BufferAttribute( floats( 3 ), 3 ) ); g.setAttribute( 'uv', q );
	soup.setAttribute( 'position', p ); soup.setAttribute( 'normal', new T.BufferAttribute( floats( 3 ), 3 ) );
	g.setIndex( new T.BufferAttribute( Uint16Array.from( { length: n * 3 }, ( _, i ) => ( i * 5 + ( i >> 2 ) ) % n ), 1 ) );
	const m4 = new T.Matrix4().makeRotationX( 0.3 ), m3 = new T.Matrix3().getNormalMatrix( m4 ), t = new T.BufferAttribute( floats( 3 ), 3 ), box = new T.Box3();
	const h = Math.max( 1, Math.round( n / 6 ) - 1 );
	g.computeTangents();
	return {
		computeVertexNormals: () => g.computeVertexNormals(), 'computeVertexNormals soup': () => soup.computeVertexNormals(), normalizeNormals: () => soup.normalizeNormals(), computeTangents: () => g.computeTangents(),
		'Box3.setFromBufferAttribute': () => box.setFromBufferAttribute( p ), computeBoundingBox: () => g.computeBoundingBox(), computeBoundingSphere: () => g.computeBoundingSphere(),
		applyMatrix4: () => t.applyMatrix4( m4 ), applyMatrix3: () => t.applyMatrix3( m3 ), applyNormalMatrix: () => t.applyNormalMatrix( m3 ), transformDirection: () => t.transformDirection( m4 ), 'geometry.applyMatrix4': () => soup.applyMatrix4( m4 ),
		plane: () => new T.PlaneGeometry( 1, 1, 5, h ), box: () => new T.BoxGeometry( 1, 1, 1, 1, 1, Math.max( 1, n >> 3 ) ), sphere: () => new T.SphereGeometry( 1, 5, Math.max( 2, h ) )
	};

}

const time = ( f, n ) => { const t = performance.now(); for ( let i = 0; i < n; i ++ ) f(); return ( performance.now() - t ) / n; };

for ( const n of [ 12, 24, 48, 64, 96, 150, 300 ] ) {

	const a = make( A, n ), b = make( B, n );

	for ( const k in a ) {

		if ( ! FILTER.test( k ) ) continue;
		const f = [ a[ k ], b[ k ] ], t = [ [], [] ], ratio = [];
		time( f[ 0 ], 3000 ); time( f[ 1 ], 3000 );
		const reps = Math.max( 1, Math.ceil( 1.5 / Math.max( time( f[ 0 ], 1000 ), 1e-5 ) ) );
		for ( let s = - 2; s < SAMPLES; s ++ ) { const r = [ 0, 0 ]; for ( const j of s & 1 ? [ 0, 1 ] : [ 1, 0 ] ) r[ j ] = time( f[ j ], reps ); if ( s >= 0 ) { t[ 0 ].push( r[ 0 ] ); t[ 1 ].push( r[ 1 ] ); ratio.push( r[ 1 ] / r[ 0 ] ); } }
		console.log( `${k} ${n}`.padEnd( 36 ), ( med( t[ 0 ] ) * 1e6 ).toFixed( 0 ).padStart( 8 ), 'ns ->', ( med( t[ 1 ] ) * 1e6 ).toFixed( 0 ).padStart( 8 ), 'ns  x' + med( ratio ).toFixed( 3 ) );

	}

}
