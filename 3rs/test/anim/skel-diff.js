// Differential: Skeleton.update, stock JS (`__3RS.off = ['skeleton']`) against the kernel, bit for bit.
import * as THREE from 'three';
import { stats } from '../../../src/wasm/anim.js';
import { slab } from '../../../src/wasm/slab.js';
import { mulberry32, bitDiff } from './util.js';
import { makeRig, randTRS } from './rig.js';

export default async function ( q ) {

	const seeds = Number( q.get( 'seeds' ) || 40 );
	const out = { cases: [], fail: false };
	let totalCompared = 0;

	function compare( skeleton, expectWasm ) {

		const bm = skeleton.boneMatrices;

		globalThis.__3RS.off = [ 'skeleton' ];
		bm.fill( 7 );
		skeleton.update();
		const stock = bm.slice();

		globalThis.__3RS.off = undefined;
		bm.fill( 9 );
		const w0 = stats.skeletonWasm, j0 = stats.skeletonJS;
		skeleton.update();
		const usedWasm = stats.skeletonWasm - w0 === 1 && stats.skeletonJS === j0;

		// both paths write min(bones, capacity) matrices; whatever lies beyond must be left alone by both
		const written = Math.min( skeleton.bones.length * 16, bm.length );
		let [ bad ] = bitDiff( new Uint32Array( stock.buffer, 0, written ), new Uint32Array( bm.buffer, bm.byteOffset, written ) );
		for ( let i = written; i < bm.length; i ++ ) if ( stock[ i ] !== 7 || bm[ i ] !== 9 ) bad ++;
		totalCompared += written;
		return { bad, max: bitDiff( stock.subarray( 0, written ), bm.subarray( 0, written ) )[ 1 ], pathOk: expectWasm === undefined || usedWasm === expectWasm, usedWasm };

	}

	function record( name, results ) {

		let bad = 0, max = 0, pathBad = 0;
		for ( const r of results ) {

			bad += r.bad; if ( r.max > max ) max = r.max; if ( ! r.pathOk ) pathBad ++;

		}

		out.cases.push( { name, runs: results.length, mismatchedFloats: bad, maxAbsDiff: max, wrongPath: pathBad } );
		if ( bad > 0 || pathBad > 0 ) out.fail = true;

	}

	// 1. random skeletons, 10..300 bones, random hierarchies, non-uniform scales, several frames each
	{

		const res = [];

		for ( let s = 0; s < seeds; s ++ ) {

			const rand = mulberry32( 1000 + s );
			const n = 10 + Math.floor( rand() * 291 );
			const { root, bones, skeleton } = makeRig( rand, n, { chain: rand() } );
			if ( s % 2 ) skeleton.computeBoneTexture();

			for ( let f = 0; f < 5; f ++ ) {

				for ( const b of bones ) if ( rand() < 0.5 ) randTRS( rand, b, 0.3 );
				root.updateMatrixWorld();
				res.push( compare( skeleton, true ) );

			}

		}

		record( 'random skeletons 10-300 bones, 5 frames each', res );

	}

	// 2. inverses given by the caller and shared between two skeletons (SkeletonUtils.clone / Skeleton.clone)
	{

		const res = [];

		for ( let s = 0; s < 10; s ++ ) {

			const rand = mulberry32( 2000 + s );
			const a = makeRig( rand, 20 + s * 7 );
			const b = makeRig( rand, 20 + s * 7 );
			const shared = new THREE.Skeleton( b.bones, a.skeleton.boneInverses );
			const cloned = a.skeleton.clone();
			res.push( compare( a.skeleton, true ), compare( shared, true ), compare( cloned, true ) );
			// in-place edit of a shared inverse is seen by every skeleton
			a.skeleton.boneInverses[ 3 ].makeRotationX( rand() ).setPosition( rand(), rand(), rand() );
			res.push( compare( a.skeleton, true ), compare( shared, true ), compare( cloned, true ) );

		}

		record( 'shared / cloned boneInverses, in-place inverse edits', res );

	}

	// 3. things user code does to a live skeleton
	{

		const res = [];
		const rand = mulberry32( 3000 );
		const { root, bones, skeleton } = makeRig( rand, 64 );

		res.push( compare( skeleton, true ) );

		skeleton.calculateInverses(); // replaces every Matrix4
		res.push( compare( skeleton, true ) );

		skeleton.boneInverses[ 5 ] = new THREE.Matrix4().makeScale( 2, 3, 4 ); // replaced matrix
		res.push( compare( skeleton, true ) );

		skeleton.boneInverses[ 6 ].elements = [ 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16 ]; // replaced elements
		res.push( compare( skeleton, true ) );

		const other = new THREE.Bone(); randTRS( rand, other ); root.add( other ); root.updateMatrixWorld( true );
		skeleton.bones[ 7 ] = other; // replaced bone
		res.push( compare( skeleton, true ) );

		skeleton.bones[ 8 ] = undefined; // missing bone: stock multiplies by an identity matrix
		skeleton.boneInverses[ 8 ].elements[ 0 ] = - 0;
		skeleton.boneInverses[ 8 ].elements[ 5 ] = Infinity;
		res.push( compare( skeleton, true ) );

		skeleton.computeBoneTexture(); // boneMatrices replaced by the padded texture array
		res.push( compare( skeleton, true ) );

		skeleton.pose();
		root.updateMatrixWorld( true );
		res.push( compare( skeleton, true ) );

		bones[ 9 ].position.x = NaN; bones[ 10 ].scale.y = - 0; bones[ 11 ].scale.set( 1e200, 1e-200, 1e308 );
		root.updateMatrixWorld( true );
		res.push( compare( skeleton, true ) );

		record( 'live edits: calculateInverses, replaced matrix/elements/bone, missing bone, bone texture, pose, NaN/-0/huge', res );

	}

	// 4. escape hatch: skeletons the kernel must refuse
	{

		const res = [];
		const rand = mulberry32( 4000 );

		{ // a bone whose matrixWorld was replaced (not a slab view)

			const { skeleton, bones } = makeRig( rand, 30 );
			bones[ 4 ].matrixWorld = new THREE.Matrix4().makeRotationY( 1 );
			res.push( compare( skeleton, false ) );

		}

		{ // user-owned boneMatrices: any Float32Array is the kernel's since the seam adoption (results are copied out)

			const { skeleton } = makeRig( rand, 30 );
			skeleton.boneMatrices = new Float32Array( 30 * 16 );
			res.push( compare( skeleton, true ) );

		}

		{ // a bone's matrixWorld written by hand after it was handed out: stock reads the Matrix4, so must we

			const { skeleton, bones, root } = makeRig( rand, 30 );
			bones[ 7 ].matrixWorld.elements[ 12 ] = 5.5;
			res.push( compare( skeleton, false ) );
			root.updateMatrixWorld(); // the pass overwrites the hand-written value, as stock does
			res.push( compare( skeleton, true ) );
			for ( const bone of bones ) bone.matrixWorld.elements[ 0 ]; // every bone handed out, none written
			res.push( compare( skeleton, true ) );

		}

		{ // the wasm memory grows between updates (typed arrays over it are replaced)

			const { skeleton, bones, root } = makeRig( rand, 40 );
			res.push( compare( skeleton, true ) );
			const before = slab.generation;
			if ( slab.growth === 'grow' ) slab.free( slab.malloc( slab.buffer.byteLength + 65536 ) ); // more than there is
			if ( slab.growth === 'grow' && slab.generation === before ) throw new Error( 'memory did not grow' );
			bones[ 3 ].position.x += 1; root.updateMatrixWorld();
			res.push( compare( skeleton, true ) );
			skeleton.computeBoneTexture();
			res.push( compare( skeleton, true ) );

		}

		{ // boneMatrices too short: stock drops the writes past the end

			const { skeleton, root } = makeRig( rand, 30 );
			const extra = new THREE.Bone(); root.add( extra ); root.updateMatrixWorld( true );
			skeleton.bones.push( extra ); skeleton.boneInverses.push( new THREE.Matrix4() );
			res.push( compare( skeleton, true ) );

		}

		{ // not an Object3D at all

			const { skeleton } = makeRig( rand, 12 );
			skeleton.bones[ 2 ] = { matrixWorld: new THREE.Matrix4().makeScale( 1, 2, 3 ) };
			res.push( compare( skeleton, false ) );

		}

		{ // empty

			const skeleton = new THREE.Skeleton( [] );
			res.push( compare( skeleton, true ) );

		}

		record( 'escape hatch and edges: foreign bone, user boneMatrices, hand-written matrixWorld, memory growth, short boneMatrices, non-Object3D bone, empty', res );

	}

	out.floatsCompared = totalCompared;
	for ( const c of out.cases ) console.log( JSON.stringify( c ) );
	console.log( 'floats compared ' + totalCompared + ( out.fail ? '  FAIL' : '  all bit-identical' ) );
	return out;

}
