// Rays in one task and in several, with the geometry changed and its arrays replaced in between, against the pristine stock release: what the
// BVH's record knows directly only while a task runs (src/wasm/raycast.js, recognise) must tell it of every change.
//   node 3rs/test/picking/tasks.mjs [--seeds 400] [--default]        (--default: with the usual minimum sizes and waiting times)
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { pristine } from '../../stock.mjs';

const at = process.argv.indexOf( '--seeds' ), seeds = at < 0 ? 400 : Number( process.argv[ at + 1 ] );
if ( process.argv.includes( '--default' ) === false ) globalThis.__3RS = { alwaysWasm: true };
const tree = path.join( path.dirname( fileURLToPath( import.meta.url ) ), '../../..' ), load = dir => import( pathToFileURL( path.join( dir, 'src/Three.Core.js' ) ).href );
const print = console.log; console.log = console.warn = console.error = () => {}; // (three's, about clones)
const S = await load( pristine() ), T = await load( tree ), { coverage } = await import( '../../../src/wasm/raycast.js' );

async function program( X, seed ) {

	let state = seed * 48271 % 2147483647;
	const r = () => ( state = state * 48271 % 2147483647 ) / 2147483647, pick = l => l[ Math.floor( r() * l.length ) ], out = [];
	const trust = pick( [ undefined, undefined, 'task', true ] ), shape = () => new X.SphereGeometry( pick( [ 1, 1, 1.3 ] ), pick( [ 12, 12, 13 ] ), 9 );
	const g = shape(), m = new X.MeshBasicMaterial( { side: 2 } ), o = new X.Mesh( g, m ), c = new X.Raycaster();
	o.updateMatrixWorld(); c.params.Mesh.trustVersion = trust;

	for ( let i = 0; i < 40; i ++ ) {

		const p = g.attributes.position, k = Math.floor( r() * 14 ), told = trust !== undefined, n = Math.floor( r() * p.array.length );
		if ( r() < 0.5 ) {

			if ( k === 0 && told === false ) p.array[ n ] *= 0.5; // tells nobody: seen without trustVersion
			if ( k === 1 ) { p.array[ n ] *= 0.5; p.needsUpdate = true; }
			if ( k === 2 ) { const s = shape(); g.index = s.index; g.attributes.position = s.attributes.position; }
			if ( k === 3 ) g.setAttribute( 'position', p.clone() );
			if ( k === 4 ) { const q = p.clone(); q.array[ n ] += 0.7; g.setAttribute( 'position', q ); } // as many, of the same version
			if ( k === 5 && ! p.isInterleavedBufferAttribute ) { const a = Float32Array.from( p.array ); a[ n ] += 0.7; p.array = a; }
			if ( k === 6 ) g.setAttribute( 'position', new X.BufferAttribute( Float64Array.from( p.array, x => x + 1e-9 ), 3 ) );
			if ( k === 7 ) g.setAttribute( 'position', new X.BufferAttribute( Float32Array.from( p.array ), 3 ) );
			if ( k === 8 && g.index ) { const a = g.index.array.slice(); a[ Math.floor( r() * a.length ) ] = a[ 0 ]; g.setIndex( new X.BufferAttribute( a, 1 ) ); }
			if ( k === 9 && g.index ) g.setIndex( new X.BufferAttribute( Uint16Array.from( g.index.array ), 1 ) );
			if ( k === 10 ) g.setIndex( g.index && r() < 0.3 ? null : shape().index );
			if ( k === 11 && g.index ) { const a = g.index.array, x = a[ 0 ], j = 3 * Math.floor( r() * a.length / 3 ); if ( told === false ) { a[ 0 ] = a[ j ]; a[ j ] = x; } }
			if ( k === 12 ) g.setDrawRange( 0, pick( [ 30, 120, Infinity ] ) );
			if ( k === 13 && p.count < 200 ) { const a = new Float32Array( 5 * p.count ); for ( let j = 0; j < p.count; j ++ ) a.set( [ p.getX( j ), p.getY( j ), p.getZ( j ) ], 5 * j ); g.setAttribute( 'position', new X.InterleavedBufferAttribute( new X.InterleavedBuffer( a, 5 ), 3, 0 ) ); }
			g.boundingSphere = null; out.push( k );

		}

		if ( r() < 0.5 ) await null;
		if ( r() < 0.02 ) await new Promise( f => setTimeout( f ) );
		for ( let j = r() * 4; j > 0; j -- ) { c.set( new X.Vector3( r() - 0.5, r() - 0.5, 5 ), new X.Vector3( 0, 0, - 1 ) ); out.push( c.intersectObject( o ).map( h => [ h.distance, h.faceIndex, h.face.a, h.face.b, h.face.c ].join( ' ' ) ).join( '\n' ) ); }

	}

	return out;

}

let differ = 0, hits = 0;
for ( let s = 1; s <= seeds; s ++ ) {

	const a = await program( S, s ), b = await program( T, s ), i = a.findIndex( ( x, j ) => x !== b[ j ] );
	hits += a.filter( x => typeof x === 'string' && x !== '' ).length;
	if ( i >= 0 && differ ++ < 5 ) print( `  seed ${s} #${i}\n${a[ i ]}\n  here\n${b[ i ]}` );

}

const idle = coverage.handled < seeds;
print( `${seeds} programs, ${hits} rays that hit, ${differ} different; ${coverage.handled} answered from a BVH${idle ? ': TOO FEW' : ''}\n${differ || idle ? 'FAIL' : 'PASS'}` );
process.exit( differ || idle ? 1 : 0 );
