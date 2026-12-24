// Smoke test of the texture upload path: WebGLRenderer draws a rigged glTF model whose boneMatrices
// (the bone DataTexture's data) are a view onto wasm linear memory. Two instances, one driven by stock JS
// and one by the kernel, rendered alternately into one canvas; the frames must be pixel-identical and
// free of GL errors. (This checks the upload path, not the look.)
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

import { coverage } from '../../../src/wasm/anim.js';

export default async function ( q ) {

	const name = q.get( 'model' ) || 'Soldier';
	const gltf = await new GLTFLoader().loadAsync( '../../../examples/models/gltf/' + name + '.glb' );
	const renderer = new THREE.WebGLRenderer( { preserveDrawingBuffer: true } );
	renderer.setSize( 256, 256 );
	document.body.appendChild( renderer.domElement );
	const gl = renderer.getContext();
	const camera = new THREE.PerspectiveCamera( 45, 1, 0.1, 100 );
	camera.position.set( 0, 1.2, - 3.5 ); camera.lookAt( 0, 1, 0 );

	const worlds = [ true, false ].map( off => {

		const scene = new THREE.Scene();
		scene.add( new THREE.HemisphereLight( 0xffffff, 0x444444, 3 ) );
		const model = SkeletonUtils.clone( gltf.scene );
		scene.add( model );
		const mixer = new THREE.AnimationMixer( model );
		gltf.animations.forEach( ( c, i ) => mixer.clipAction( c ).setEffectiveWeight( 1 / ( i + 1 ) ).play() );
		return { off, scene, mixer };

	} );

	const out = { model: name, frames: 0, differingFrames: 0, glErrors: 0, litPixels: 0, fail: false };
	const px = [ new Uint8Array( 256 * 256 * 4 ), new Uint8Array( 256 * 256 * 4 ) ];

	for ( let f = 0; f < 30; f ++ ) {

		worlds.forEach( ( w, k ) => {

			globalThis.__3RS.off = w.off ? [ 'mixer', 'skeleton' ] : undefined;
			w.mixer.update( 0.031 );
			renderer.render( w.scene, camera );
			gl.readPixels( 0, 0, 256, 256, gl.RGBA, gl.UNSIGNED_BYTE, px[ k ] );
			if ( gl.getError() !== gl.NO_ERROR ) out.glErrors ++;

		} );

		globalThis.__3RS.off = undefined;
		out.frames ++;
		let differ = false, lit = 0;
		for ( let i = 0; i < px[ 0 ].length; i ++ ) {

			if ( px[ 0 ][ i ] !== px[ 1 ][ i ] ) differ = true; if ( i % 4 !== 3 && px[ 1 ][ i ] > 0 ) lit ++;

		}

		if ( differ ) out.differingFrames ++;
		out.litPixels = Math.max( out.litPixels, lit );

	}

	out.fail = out.differingFrames > 0 || out.glErrors > 0 || out.litPixels === 0 || coverage.handled === 0; // no kernel work: stock was compared with stock
	out.kernelTracks = coverage.handled;
	console.log( JSON.stringify( out ) );
	return out;

}
