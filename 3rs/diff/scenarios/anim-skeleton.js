// organ/anim: Skeleton.update and SkinnedMesh.computeBoundingBox / computeBoundingSphere.
// Random rigs of 2-150 bones with a skinned point cloud; every frame some bones move and the bone matrices are
// recorded, with the things applications do in between: bone texture, in-place edits of a bone inverse,
// calculateInverses, pose, reparenting, a matrixWorld written by hand, a matrixWorld replaced.
import { rigFor } from '../../test/anim/rig-core.js';
import { stats } from '../../../src/wasm/anim.js';

export const name = 'anim-skeleton';

export function run( { THREE, rng: r, record, int, side } ) {

	const { makeRig, randTRS } = rigFor( THREE );
	const s0 = { ...stats };

	for ( let rig = 0; rig < 12; rig ++ ) {

		const n = 2 + int( 150 );
		const { root, bones, skeleton } = makeRig( r, n, { chain: r() } );

		const count = 30 + int( 300 );
		const position = new Float32Array( count * 3 ), skinIndex = new Uint16Array( count * 4 ), skinWeight = new Float32Array( count * 4 );

		for ( let v = 0; v < count; v ++ ) {

			for ( let k = 0; k < 3; k ++ ) position[ v * 3 + k ] = r() * 6 - 3;
			let sum = 0;
			for ( let k = 0; k < 4; k ++ ) { skinIndex[ v * 4 + k ] = int( n ); const w = r() < 0.3 ? 0 : r(); skinWeight[ v * 4 + k ] = w; sum += w; }
			if ( sum > 0 && r() < 0.9 ) for ( let k = 0; k < 4; k ++ ) skinWeight[ v * 4 + k ] /= sum;

		}

		const geometry = new THREE.BufferGeometry();
		geometry.setAttribute( 'position', new THREE.BufferAttribute( position, 3 ) );
		geometry.setAttribute( 'skinIndex', new THREE.BufferAttribute( skinIndex, 4 ) );
		geometry.setAttribute( 'skinWeight', new THREE.BufferAttribute( skinWeight, 4 ) );
		const mesh = new THREE.SkinnedMesh( geometry, new THREE.MeshBasicMaterial() );
		randTRS( r, mesh, 0.5 );
		root.add( mesh );
		mesh.bind( skeleton );

		for ( let frame = 0; frame < 25; frame ++ ) {

			for ( let k = int( 5 ); k > 0; k -- ) randTRS( r, bones[ int( n ) ], 0.3 );

			const x = r();
			let update = true;

			if ( x < 0.05 ) skeleton.computeBoneTexture();
			else if ( x < 0.10 ) skeleton.boneInverses[ int( n ) ].elements[ 12 + int( 3 ) ] += r();
			else if ( x < 0.14 ) skeleton.calculateInverses();
			else if ( x < 0.17 ) skeleton.pose();
			else if ( x < 0.21 ) root.add( bones[ 1 + int( n - 1 ) ] );
			else if ( x < 0.25 ) { bones[ int( n ) ].matrixWorld.elements[ 12 + int( 3 ) ] = r() * 4; update = false; }
			else if ( x < 0.27 ) bones[ int( n ) ].matrixWorld = new THREE.Matrix4().makeRotationX( r() * 6 );

			if ( update ) root.updateMatrixWorld();
			skeleton.update();
			record( 'boneMatrices', skeleton.boneMatrices );

			if ( r() < 0.3 ) {

				mesh.computeBoundingBox();
				mesh.computeBoundingSphere();
				record( 'box', [ mesh.boundingBox.min, mesh.boundingBox.max ] );
				record( 'sphere', [ mesh.boundingSphere.center, mesh.boundingSphere.radius ] );

			}

		}

	}

	// a comparison of stock with stock proves nothing: the kernel must have done the work on side B, and none of it on side A
	const skeletons = stats.skeletonWasm - s0.skeletonWasm, bounds = stats.skinningWasm - s0.skinningWasm;
	if ( side === 'B' && ( skeletons < 100 || bounds < 20 ) ) throw new Error( 'anim-skeleton: the kernel path was not exercised (' + skeletons + ' updates, ' + bounds + ' bounds)' );
	if ( side === 'A' && ( skeletons !== 0 || bounds !== 0 ) ) throw new Error( 'anim-skeleton: the kernel ran on the stock side' );

}
