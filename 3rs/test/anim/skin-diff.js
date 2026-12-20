// Differential + speed: SkinnedMesh.computeBoundingBox / computeBoundingSphere, stock against the kernel.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { stats } from '../../../src/wasm/anim.js';
import { mulberry32, median } from './util.js';
import { makeRig, randTRS } from './rig.js';

function bounds( mesh, off ) {

	globalThis.__3RS.off = off ? [ 'skinning' ] : undefined;
	mesh.boundingBox = null; mesh.boundingSphere = null;
	let threw = null;
	try {

		mesh.computeBoundingBox(); mesh.computeBoundingSphere();

	} catch ( e ) {

		threw = e.constructor.name;

	}

	globalThis.__3RS.off = undefined;
	const b = mesh.boundingBox, s = mesh.boundingSphere;
	return [ threw, b && b.min.x, b && b.min.y, b && b.min.z, b && b.max.x, b && b.max.y, b && b.max.z, s && s.center.x, s && s.center.y, s && s.center.z, s && s.radius ];

}

function same( a, b ) {

	for ( let i = 0; i < a.length; i ++ ) if ( ! Object.is( a[ i ], b[ i ] ) ) return false; return true;

}

export default async function ( q ) {

	const seeds = Number( q.get( 'seeds' ) || 150 );
	const out = { cases: [], fail: false };

	{ // random meshes

		const res = { name: 'random skinned meshes (u8 / u16 / f32 indices, attached and detached bind, edge values)', meshes: 0, mismatches: 0, first: null, kernel: 0 };
		const k0 = stats.skinningWasm;

		for ( let s = 0; s < seeds; s ++ ) {

			const rand = mulberry32( 500 + s );
			const nBones = 2 + Math.floor( rand() * 80 ), nVerts = s % 17 === 0 ? 0 : 1 + Math.floor( rand() * 3000 );
			const { root, bones, skeleton } = makeRig( rand, nBones );
			const pos = new Float32Array( nVerts * 3 ), w = new Float32Array( nVerts * 4 );
			const IndexArray = [ Uint16Array, Uint8Array, Float32Array ][ s % 3 ];
			const idx = new IndexArray( nVerts * 4 );

			for ( let v = 0; v < nVerts; v ++ ) {

				pos[ v * 3 ] = rand() * 4 - 2; pos[ v * 3 + 1 ] = rand() * 4 - 2; pos[ v * 3 + 2 ] = rand() * 4 - 2;
				const influences = 1 + Math.floor( rand() * 4 );
				for ( let k = 0; k < 4; k ++ ) {

					idx[ v * 4 + k ] = Math.floor( rand() * nBones ); w[ v * 4 + k ] = k < influences ? rand() : 0;

				}

			}

			if ( s % 11 === 3 && nVerts > 4 ) {

				pos[ 4 ] = - 0; pos[ 7 ] = NaN; w[ 9 ] = - 0; w[ 14 ] = 1e30;

			}

			const geometry = new THREE.BufferGeometry();
			geometry.setAttribute( 'position', new THREE.BufferAttribute( pos, 3 ) );
			geometry.setAttribute( 'skinIndex', new THREE.BufferAttribute( idx, 4 ) );
			geometry.setAttribute( 'skinWeight', new THREE.BufferAttribute( w, 4 ) );
			const mesh = new THREE.SkinnedMesh( geometry, new THREE.MeshBasicMaterial() );
			randTRS( rand, mesh );
			root.add( mesh );
			if ( s % 5 === 0 ) {

				mesh.bindMode = THREE.DetachedBindMode; mesh.bind( skeleton, new THREE.Matrix4().makeRotationX( rand() ).setPosition( rand(), rand(), rand() ) );

			} else mesh.bind( skeleton );
			if ( s % 13 === 5 ) mesh.normalizeSkinWeights();
			if ( s % 19 === 7 && nVerts > 2 ) {

				idx[ 5 ] = IndexArray === Float32Array ? 2.5 : 200; w[ 5 ] = 1;

			} // out of range: stock throws when 200 >= bones

			for ( let f = 0; f < 3; f ++ ) {

				for ( const b of bones ) if ( rand() < 0.5 ) randTRS( rand, b, 0.3 );
				root.updateMatrixWorld();
				const a = bounds( mesh, true ), b = bounds( mesh, false );
				res.meshes ++;
				if ( ! same( a, b ) ) {

					res.mismatches ++; if ( res.first === null ) res.first = 'seed ' + s + ' ' + JSON.stringify( a ) + ' vs ' + JSON.stringify( b );

				}

			}

		}

		res.kernel = stats.skinningWasm - k0;
		if ( res.mismatches > 0 || res.kernel === 0 ) out.fail = true;
		out.cases.push( res );
		console.log( JSON.stringify( res ) );

	}

	for ( const name of [ 'Soldier', 'Xbot', 'Michelle' ] ) { // real models, posed by their clips; and the speed of one call

		const gltf = await new GLTFLoader().loadAsync( '../../../examples/models/gltf/' + name + '.glb' );
		const mixer = new THREE.AnimationMixer( gltf.scene );
		mixer.clipAction( gltf.animations[ gltf.animations.length - 1 ] ).play();
		const meshes = [];
		gltf.scene.traverse( o => {

			if ( o.isSkinnedMesh ) meshes.push( o );

		} );
		const res = { name, meshes: meshes.length, vertices: meshes.reduce( ( n, m ) => n + m.geometry.attributes.position.count, 0 ), indexType: meshes[ 0 ].geometry.attributes.skinIndex.array.constructor.name, weightType: meshes[ 0 ].geometry.attributes.skinWeight.array.constructor.name + ( meshes[ 0 ].geometry.attributes.skinWeight.normalized ? ' normalized' : '' ), compared: 0, mismatches: 0, first: null };
		const k0 = stats.skinningWasm;

		for ( let f = 0; f < 40; f ++ ) {

			mixer.update( 0.037 );
			gltf.scene.updateMatrixWorld();

			for ( const m of meshes ) {

				const a = bounds( m, true ), b = bounds( m, false );
				res.compared ++;
				if ( ! same( a, b ) ) {

					res.mismatches ++; if ( res.first === null ) res.first = JSON.stringify( a ) + ' vs ' + JSON.stringify( b );

				}

			}

		}

		res.kernel = stats.skinningWasm - k0;

		const time = off => {

			globalThis.__3RS.off = off ? [ 'skinning' ] : undefined;
			const run = () => {

				for ( const m of meshes ) {

					m.computeBoundingBox(); m.computeBoundingSphere();

				}

			};

			for ( let i = 0; i < 30; i ++ ) run();
			const t = [];
			for ( let i = 0; i < 25; i ++ ) {

				const t0 = performance.now(); for ( let r = 0; r < 4; r ++ ) run(); t.push( ( performance.now() - t0 ) / 4 );

			}

			globalThis.__3RS.off = undefined;
			return median( t );

		};

		res.stockMs = Math.min( time( true ), time( true ) );
		res.kernelMs = Math.min( time( false ), time( false ) );
		res.speedup = res.stockMs / res.kernelMs;
		if ( res.mismatches > 0 ) out.fail = true;
		out.cases.push( res );
		console.log( JSON.stringify( res ) );

	}

	console.log( out.fail ? 'FAIL' : 'all identical' );
	return out;

}
