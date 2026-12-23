// Speed of the cases the coverage round moved into the kernel (3rs/reports/coverage-low.md): mixer.update ms per
// frame, JIT warm, median of `samples` frames per block, median of `blocks` blocks. Run once on this tree and once
// with ?three=trunk (3rs/test/anim/_trunk -> trunk's src, untracked) and compare.
//   scene=horse     N copies of Horse.glb, each with its own mixer: one morphTargetInfluences track (glTF morph animation)
//   scene=robot     N copies of RobotExpressive.glb: bone TRS tracks plus the face's morph tracks, two clips blended
//   scene=tracks    N characters of 60 bones, position + quaternion + scale per bone (180 tracks), sharing one clip
//   scene=gate      the gate's object animation: position + quaternion per object, scale[x] on every third, visible on every fifth
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { median } from './util.js';

export default async function ( q ) {

	const scene = q.get( 'scene' ) || 'horse', N = Number( q.get( 'n' ) || 100 );
	const samples = Number( q.get( 'samples' ) || 60 ), blocks = Number( q.get( 'blocks' ) || 5 );
	const mixers = [];

	if ( scene === 'gate' ) {

		for ( let c = 0; c < N; c ++ ) {

			const root = new THREE.Group();
			const tracks = [];
			for ( let i = 0; i < 30; i ++ ) {

				const o = new THREE.Object3D(); o.name = 'o' + i; root.add( o );
				tracks.push( new THREE.VectorKeyframeTrack( `o${i}.position`, [ 0, 1, 2 ], [ 0, 0, 0, 1, 2, 3, 0, 1, 0 ] ) );
				tracks.push( new THREE.QuaternionKeyframeTrack( `o${i}.quaternion`, [ 0, 2 ], [ 0, 0, 0, 1, 0, 0.7071, 0, 0.7071 ] ) );
				if ( i % 3 === 0 ) tracks.push( new THREE.NumberKeyframeTrack( `o${i}.scale[x]`, [ 0, 2 ], [ 1, 3 ] ) );
				if ( i % 5 === 0 ) tracks.push( new THREE.BooleanKeyframeTrack( `o${i}.visible`, [ 0, 1 ], [ true, false ] ) );

			}

			const m = new THREE.AnimationMixer( root );
			m.clipAction( new THREE.AnimationClip( 'a', 2, tracks ) ).play();
			m.clipAction( new THREE.AnimationClip( 'b', 2, tracks.slice( 0, 20 ) ) ).play().setEffectiveWeight( 0.5 );
			mixers.push( m );

		}

	} else if ( scene === 'tracks' ) {

		const tracks = [], K = 31, times = Float32Array.from( { length: K }, ( _, i ) => i / 15 );
		for ( let b = 0; b < 60; b ++ ) {

			const v = Float32Array.from( { length: K * 3 }, ( _, i ) => Math.sin( i + b ) ), quat = new Float32Array( K * 4 );
			for ( let i = 0; i < K; i ++ ) new THREE.Quaternion( Math.sin( i + b ), Math.cos( b ), 0.3, 1 ).normalize().toArray( quat, i * 4 );
			tracks.push( new THREE.VectorKeyframeTrack( `b${b}.position`, times, v ), new THREE.QuaternionKeyframeTrack( `b${b}.quaternion`, times, quat ), new THREE.VectorKeyframeTrack( `b${b}.scale`, times, v.slice() ) );

		}

		const clip = new THREE.AnimationClip( 'c', 2, tracks );

		for ( let c = 0; c < N; c ++ ) {

			const root = new THREE.Group();
			for ( let b = 0; b < 60; b ++ ) { const o = new THREE.Object3D(); o.name = 'b' + b; root.add( o ); }
			const m = new THREE.AnimationMixer( root );
			m.clipAction( clip ).play();
			m.update( c * 0.013 );
			mixers.push( m );

		}

	} else {

		const file = scene === 'horse' ? 'Horse.glb' : 'RobotExpressive/RobotExpressive.glb';
		const gltf = await new GLTFLoader().loadAsync( '../../../examples/models/gltf/' + file );

		for ( let c = 0; c < N; c ++ ) {

			const root = SkeletonUtils.clone( gltf.scene );
			const m = new THREE.AnimationMixer( root );
			if ( scene === 'horse' ) m.clipAction( gltf.animations[ 0 ] ).play();
			else {

				const walk = gltf.animations.find( a => a.name === 'Walking' ), face = gltf.animations.find( a => a.name === 'Yes' ) || gltf.animations[ 1 ];
				m.clipAction( walk ).play();
				m.clipAction( face ).play().setEffectiveWeight( 0.5 );

			}

			m.update( c * 0.013 );
			mixers.push( m );

		}

	}

	const reps = Number( q.get( "reps" ) || 1 ); // updates of every mixer per sample (resolution for small N)
	const frame = () => { const t0 = performance.now(); for ( let r = 0; r < reps; r ++ ) for ( const m of mixers ) m.update( 1 / 600 ); return ( performance.now() - t0 ) / reps; };
	for ( let i = 0; i < 200; i ++ ) frame(); // warm
	const meds = [];
	for ( let b = 0; b < blocks; b ++ ) { const s = []; for ( let i = 0; i < samples; i ++ ) s.push( frame() ); meds.push( median( s ) ); }
	const out = { scene, n: N, reps, three: q.get( 'three' ) || 'tree', msPerFrame: median( meds ), blocks: meds.map( x => + x.toFixed( 4 ) ) };
	console.log( JSON.stringify( out ) );
	return out;

}
