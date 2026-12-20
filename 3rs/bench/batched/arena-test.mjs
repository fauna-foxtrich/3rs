// node --expose-gc 3rs/bench/batched/arena-test.mjs
// BatchedMesh blocks in the seam's arena: they come back when meshes are collected, the kernel memory
// stays bounded over create/drop cycles, and results on reused blocks are identical.
import { runAll, mulberry32 } from './diff.mjs';
import { batchedStats, batchedArenaStats } from '../../../src/wasm/batched.js';
import * as W from '../../../src/Three.Core.js';

globalThis.__3RS = {};
const settle = async () => { for ( let k = 0; k < 4; k ++ ) { globalThis.gc(); await new Promise( r => setTimeout( r, 20 ) ); } };
const mb = v => ( v / 1048576 ).toFixed( 1 ) + ' MB';
let bad = 0;

function churn( count, seed ) {

	const rnd = mulberry32( seed ), material = new W.MeshBasicMaterial(), geo = new W.SphereGeometry( 1, 6, 5 ), m = new W.Matrix4();
	const camera = new W.PerspectiveCamera( 60, 1, 1, 1000 ); camera.updateMatrixWorld( true );
	const keep = [];

	for ( let k = 0; k < count; k ++ ) {

		const n = 4 + Math.floor( rnd() * rnd() * 4000 );
		const mesh = new W.BatchedMesh( n, 64, 256, material );
		const g = mesh.addGeometry( geo );
		for ( let i = 0; i < n; i ++ ) { m.elements.fill( 1e30 * ( rnd() - 0.5 ) ); mesh.setMatrixAt( mesh.addInstance( g ), m ); if ( rnd() < 0.3 ) mesh.setVisibleAt( i, false ); } // rubbish on purpose
		if ( rnd() < 0.2 ) mesh.setInstanceCount( n * 2 ); // re-adopts: the first block becomes garbage
		mesh.onBeforeRender( {}, null, camera, mesh.geometry, material );
		keep.push( mesh );

	}

	return keep.length;

}

let peak = 0;

for ( let cycle = 0; cycle < 12; cycle ++ ) {

	churn( 300, cycle + 1 );
	const during = batchedArenaStats();
	peak = Math.max( peak, during.used );
	await settle();
	const after = batchedArenaStats();
	if ( cycle % 3 === 0 || cycle === 11 ) console.log( `cycle ${cycle}: ${during.blocks} blocks, ${mb( during.used )} in use, kernel memory ${mb( during.bytes )}; after gc: ${after.blocks} blocks, ${mb( after.used )} in use, kernel memory ${mb( after.bytes )}` );
	if ( cycle === 11 && after.used > 0.05 * peak ) { bad ++; console.log( 'FAIL: blocks were not returned' ); }
	if ( cycle === 11 && after.bytes > 6 * peak ) { bad ++; console.log( 'FAIL: freed blocks are not reused, the memory keeps growing' ); }

}

// every block handed out from here on has held another mesh's flags, matrices and draw lists
const impls = [ { name: 'off', T: W, off: true }, { name: 'wasm', T: W, off: false } ];
const lines = [];
const fails = runAll( impls, s => lines.push( s ), { sizes: [ 1000, 3000 ] } );
console.log( lines[ lines.length - 1 ] + ' (on reused blocks)' );
const end = batchedArenaStats();
console.log( `at exit: ${end.blocks} blocks, ${mb( end.used )} in use, kernel memory ${mb( end.bytes )}, arrays replaced ${end.generation} times; kernel calls ${batchedStats.crossings}` );
process.exit( fails.length || bad ? 1 : 0 );
