// Animation work outside the mixer (organ clips): time per call, two trees in one Node process, samples interleaved.
//   node 3rs/bench/clips.mjs <trunk tree> <branch tree> [name filter] [--min]     --min: lift the branch's minimum sizes
// Prints per row: median us per call on each, and the median of paired ratios (branch / trunk; under 1 is faster).
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const [ treeA, treeB, ...rest ] = process.argv.slice( 2 );
const filter = rest.find( a => ! a.startsWith( '--' ) ) || '';
globalThis.__3RS = { alwaysWasm: rest.includes( '--min' ) };
const load = t => import( pathToFileURL( path.resolve( t, 'src/Three.Core.js' ) ).href );
const A = await load( treeA ), B = await load( treeB );

const track = ( T, keys, C = 'VectorKeyframeTrack', size = 3 ) => {

	const t = new Float32Array( keys ), v = new Float32Array( keys * size );
	for ( let i = 0; i < keys; i ++ ) { t[ i ] = i / 30; for ( let j = 0; j < size; j ++ ) v[ i * size + j ] = Math.floor( i / 3 ) % 2 ? Math.sin( i * .1 + j ) : j; }
	return new T[ C ]( 'a.' + ( size === 4 ? 'quaternion' : 'position' ), t, v );

};

const rig = ( T, n ) => {

	const b = [];
	for ( let i = 0; i < n; i ++ ) { const x = new T.Bone(); x.position.set( 1, 2, 3 ); x.rotation.set( i * .1, i * .2, .3 ); if ( i ) b[ i - 1 - ( i % 3 ? 0 : i >> 1 ) % i ].add( x ); b.push( x ); }
	b[ 0 ].updateMatrixWorld();
	return new T.Skeleton( b );

};

const clip = ( T, x ) => new T.AnimationClip( 'c', - 1, [ x ] );
const random = n => { let s = 7; return Array.from( { length: n }, () => ( s = ( s * 16807 ) % 2147483647 ) / 2147483647 ); };
const weights = ( T, n, C ) => {

	const g = new T.BufferGeometry(), r = random( n * 4 );
	g.setAttribute( 'skinWeight', new T.BufferAttribute( C === Float32Array ? new C( r ) : new C( r.map( x => x * 255 ) ), 4, C !== Float32Array ) );
	return new T.SkinnedMesh( g );

};

// name, sizes, setup( T, size ) -> what one call needs, call, elements touched per unit of size
const rows = [
	[ 'optimize', [ 16, 32, 64, 128, 1000, 30000 ], ( T, n ) => track( T, n ), x => x.optimize() ],
	[ 'optimize quaternion', [ 16, 32, 64, 128, 1000, 30000 ], ( T, n ) => track( T, n, 'QuaternionKeyframeTrack', 4 ), x => x.optimize() ],
	[ 'validate', [ 16, 32, 64, 128, 1000, 30000 ], ( T, n ) => track( T, n ), x => x.validate() ],
	[ 'scale', [ 32, 64, 128, 256, 1000, 30000 ], ( T, n ) => track( T, n ), x => x.scale( 1.0001 ) ],
	[ 'shift', [ 32, 64, 128, 256, 1000, 30000 ], ( T, n ) => track( T, n ), x => x.shift( .01 ) ],
	[ 'trim nothing', [ 128, 1000, 30000 ], ( T, n ) => track( T, n ), ( x, T, n ) => x.trim( 0, n ) ],
	[ 'trim half', [ 128, 256, 512, 1000, 30000 ], ( T, n ) => track( T, n ), ( x, T, n ) => x.trim( n / 120, n / 40 ) ],
	[ 'getKeyframeOrder random', [ 8, 16, 32, 64, 300, 1000, 30000 ], ( T, n ) => random( n ), ( x, T ) => T.AnimationUtils.getKeyframeOrder( x ) ],
	[ 'getKeyframeOrder sorted', [ 8, 16, 32, 64, 300, 1000, 30000 ], ( T, n ) => random( n ).sort( ( a, b ) => a - b ), ( x, T ) => T.AnimationUtils.getKeyframeOrder( x ) ],
	[ 'sortedArray', [ 32, 64, 128, 300, 1000, 30000 ], ( T, n ) => ( { v: track( T, n ).values, o: T.AnimationUtils.getKeyframeOrder( random( n ) ) } ), ( x, T ) => T.AnimationUtils.sortedArray( x.v, 3, x.o ) ],
	[ 'subclip', [ 4, 8, 16, 100, 1000, 30000 ], ( T, n ) => clip( T, track( T, n ) ), ( x, T, n ) => T.AnimationUtils.subclip( x, 'q', n * .1, n * .9 ) ],
	[ 'makeClipAdditive', [ 8, 16, 32, 64, 128, 1000, 30000 ], ( T, n ) => clip( T, track( T, n ) ), ( x, T ) => T.AnimationUtils.makeClipAdditive( x ) ],
	[ 'makeClipAdditive quaternion', [ 8, 16, 32, 64, 128, 1000, 30000 ], ( T, n ) => clip( T, track( T, n, 'QuaternionKeyframeTrack', 4 ) ), ( x, T ) => T.AnimationUtils.makeClipAdditive( x ) ],
	[ 'normalizeSkinWeights f32', [ 16, 32, 64, 128, 1000, 50000 ], ( T, n ) => weights( T, n, Float32Array ), x => x.normalizeSkinWeights() ],
	[ 'normalizeSkinWeights u8', [ 16, 32, 64, 128, 1000, 50000 ], ( T, n ) => weights( T, n, Uint8Array ), x => x.normalizeSkinWeights() ],
	[ 'calculateInverses', [ 2, 4, 8, 20, 70, 300 ], ( T, n ) => rig( T, n ), x => x.calculateInverses() ],
	[ 'pose', [ 1, 2, 4, 8, 20, 70, 300 ], ( T, n ) => rig( T, n ), x => x.pose() ],
	[ 'update after pose', [ 20, 70, 300 ], ( T, n ) => { const s = rig( T, n ); s.pose(); return s; }, x => x.update() ],
	[ 'bones moving, after pose', [ 20, 70, 300 ], ( T, n ) => { const s = rig( T, n ); s.pose(); return s; }, x => { x.bones[ 0 ].position.x += .1; x.bones[ 0 ].updateMatrixWorld(); x.update(); } ],
];

const median = a => a.sort( ( x, y ) => x - y )[ a.length >> 1 ];
const S = 61;
console.log( `node ${process.version}, ${rest.join( ' ' )}` );

for ( const [ name, sizes, setup, call ] of rows ) {

	if ( ! name.startsWith( filter ) ) continue;

	for ( const n of sizes ) {

		const inner = Math.max( 1, Math.min( 400, Math.round( 20000 / n ) ) ), a = [], b = [], q = [];
		const again = name.startsWith( 'optimize' ) || name.startsWith( 'trim' ) || name.startsWith( 'makeClip' ); // the call uses up its input

		const kept = again ? null : [ A, B ].map( T => setup( T, n ) );
		const once = ( T, side ) => {

			const xs = again ? Array.from( { length: inner }, () => setup( T, n ) ) : null, x = again ? null : kept[ side ];
			const t = performance.now();
			for ( let i = 0; i < inner; i ++ ) call( again ? xs[ i ] : x, T, n );
			return ( performance.now() - t ) * 1000 / inner;

		};

		for ( let s = - 15; s < S; s ++ ) {

			const first = s & 1, x = once( first ? B : A, first ), y = once( first ? A : B, 1 - first );
			if ( s >= 0 ) { a.push( first ? y : x ); b.push( first ? x : y ); q.push( first ? x / y : y / x ); }

		}

		console.log( `${name.padEnd( 28 )} ${String( n ).padStart( 6 )} ${median( a ).toFixed( 3 ).padStart( 10 )} ${median( b ).toFixed( 3 ).padStart( 10 )} ${median( q ).toFixed( 2 ).padStart( 6 )}` );

	}

}
