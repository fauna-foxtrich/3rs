// Speed: Skeleton.update, stock JS loop against the kernel. N skeletons of `bones` bones.
import * as THREE from 'three';
import { stats } from '../../../src/wasm/anim.js';
import { mulberry32, median } from './util.js';
import { makeRig, randTRS } from './rig.js';

export default async function ( q ) {

	const nBones = Number( q.get( 'bones' ) || 60 );
	const sizes = ( q.get( 'n' ) || '1,100,1000' ).split( ',' ).map( Number );
	const samples = Number( q.get( 'samples' ) || 41 );
	const out = { rows: [] };

	for ( const N of sizes ) {

		const rand = mulberry32( 7 );
		const rigs = [];
		for ( let i = 0; i < N; i ++ ) { const r = makeRig( rand, nBones ); r.skeleton.computeBoneTexture(); rigs.push( r ); }

		const frame = () => { for ( let i = 0; i < N; i ++ ) rigs[ i ].skeleton.update(); };
		const move = () => { for ( const r of rigs ) { for ( let k = 0; k < 6; k ++ ) randTRS( rand, r.bones[ Math.floor( rand() * nBones ) ], 0.3 ); r.root.updateMatrixWorld(); } };

		const reps = Math.max( 1, Math.round( 3000 / N ) ); // frames per sample, so a sample is long against the timer
		const time = {};

		for ( const mode of [ 'stock', 'wasm', 'stock', 'wasm' ] ) {

			globalThis.__3RS.off = mode === 'stock' ? [ 'skeleton' ] : undefined;
			for ( let w = 0; w < 30; w ++ ) { move(); for ( let r = 0; r < reps; r ++ ) frame(); } // JIT warm
			const c0 = stats.crossings;
			const t = [];

			for ( let s = 0; s < samples; s ++ ) {

				move();
				const t0 = performance.now();
				for ( let r = 0; r < reps; r ++ ) frame();
				t.push( ( performance.now() - t0 ) / reps );

			}

			( time[ mode ] = time[ mode ] || [] ).push( median( t ) );
			if ( mode === 'wasm' ) time.crossings = ( stats.crossings - c0 ) / ( samples * reps );

		}

		const stock = Math.min( ...time.stock ), wasm = Math.min( ...time.wasm );
		const row = { skeletons: N, bones: nBones, stockMs: stock, wasmMs: wasm, speedup: stock / wasm, crossingsPerFrame: time.crossings };
		out.rows.push( row );
		console.log( JSON.stringify( row ) );

	}

	return out;

}
