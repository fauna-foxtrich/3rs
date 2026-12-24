// What picking one mesh costs when it is edited between the picks, and when it is not (3rs/reports/pick-cost.md).
//   node pick-cost.mjs constants TREE           per triangle: a ray without the BVH, three's loop, a build, a ray through the BVH
//   node pick-cost.mjs edits TREE GRID PICKS    a plane of 2 x GRID x GRID triangles: edited, then picked PICKS times, over and over: ms per edit
//   node pick-cost.mjs first TREE GRID [PICKS]  a mesh nobody edits: the first pick, all of them, the worst
// TREE: a checkout; three r187's own has no src/wasm. One process per line.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import fs from 'node:fs';
const [ , , what, tree, grid = '0', picks = '1' ] = process.argv, at = f => pathToFileURL( path.join( path.resolve( tree ), f ) ).href;
const T = await import( at( 'src/Three.js' ) ), ours = fs.existsSync( path.join( tree, 'src/wasm/raycast.js' ) );
let seed = 5; const rnd = () => ( seed = seed * 48271 % 2147483647 ) / 2147483647;
const med = a => a.slice().sort( ( x, y ) => x - y )[ a.length >> 1 ];
const caster = () => new T.Raycaster( new T.Vector3( rnd() - .5, rnd() - .5, 9 ), new T.Vector3( ( rnd() - .5 ) * .1, ( rnd() - .5 ) * .1, - 1 ).normalize() );
const cast = ( o, n ) => { const a = []; for ( let i = 0; i < n; i ++ ) { const c = caster(), t = performance.now(); c.intersectObject( o ); a.push( performance.now() - t ); } return a; };
const terrain = n => { const g = new T.PlaneGeometry( 4, 4, n, n ), p = g.attributes.position; for ( let i = 0; i < p.count; i ++ ) p.setZ( i, rnd() * .05 ); g.computeBoundingSphere(); return g; };
const mesh = g => { const o = new T.Mesh( g, new T.MeshBasicMaterial() ); o.updateMatrixWorld(); return o; };

if ( what === 'constants' ) {

	const R = await import( at( 'src/wasm/raycast.js' ) );
	const soup = n => { const a = new Float32Array( n * 9 ); for ( let i = 0; i < n; i ++ ) { const x = rnd() * 4 - 2, y = rnd() * 4 - 2, z = rnd() * 4 - 2; for ( let k = 0; k < 9; k += 3 ) { a[ 9 * i + k ] = x + rnd() * .05; a[ 9 * i + k + 1 ] = y + rnd() * .05; a[ 9 * i + k + 2 ] = z + rnd() * .05; } } return new T.BufferGeometry().setAttribute( 'position', new T.BufferAttribute( a, 3 ) ); };
	const shapes = { terrain, sphere: n => new T.SphereGeometry( 1, n, n ), knot: n => new T.TorusKnotGeometry( 1, .3, n * 2, n >> 1 ), 'triangle soup': n => soup( 2 * n * n ) };
	for ( const [ name, make ] of Object.entries( shapes ) ) for ( const n of [ 16, 50, 224, 500, 1000 ] ) {

		const o = mesh( make( n ) ), g = o.geometry, tris = ( g.index || g.attributes.position ).count / 3, k = Math.max( 9, Math.min( 400, 4e6 / tris | 0 ) );
		g.computeBoundingSphere();
		R.raycastConfig( { buildAfter: Infinity } ); cast( o, Math.min( k, 100 ) ); const brute = med( cast( o, k ) );
		globalThis.__3RS = { off: [ 'raycast' ] }; const stock = med( cast( o, Math.min( k, 40 ) ) ); globalThis.__3RS.off = [];
		R.raycastConfig( { buildAfter: 0 } );
		const builds = []; for ( let i = 0; i < Math.max( 3, Math.min( 40, 1e6 / tris | 0 ) ); i ++ ) { g.attributes.position.needsUpdate = true; builds.push( cast( o, 1 )[ 0 ] ); }
		const bvh = med( cast( o, k ) ), build = med( builds ) - bvh, ns = x => ( x * 1e6 / tris ).toFixed( 2 ).padStart( 7 );
		console.log( `${name.padEnd( 14 )}${String( tris ).padStart( 8 )} triangles, ns each: ray without BVH ${ns( brute )}, three's loop ${ns( stock )}, build ${ns( build )}, ray with BVH ${ns( bvh )}   build / ray ${( build / brute ).toFixed( 1 ).padStart( 6 )}, three / ray ${( stock / brute ).toFixed( 1 )}` );

	}

} else if ( what === 'edits' ) {

	cast( mesh( terrain( 60 ) ), 300 ); // warm
	const o = mesh( terrain( + grid ) ), p = o.geometry.attributes.position, sums = [], all = [];
	for ( let e = 0, t0 = performance.now(); e < 60 && ( e < 8 || performance.now() - t0 < 12000 ); e ++ ) {

		for ( let i = 0; i < 200; i ++ ) p.setZ( Math.floor( rnd() * p.count ), rnd() * .2 );
		p.needsUpdate = true;
		const a = cast( o, + picks ); sums.push( a.reduce( ( x, y ) => x + y ) ); all.push( ...a );

	}

	console.log( JSON.stringify( { triangles: 2 * grid * grid, picks: + picks, edits: sums.length, perEdit: + ( sums.reduce( ( x, y ) => x + y ) / sums.length ).toFixed( 2 ), worstPick: + Math.max( ...all ).toFixed( 1 ), ours } ) );

} else {

	cast( mesh( terrain( 60 ) ), 300 );
	const o = mesh( terrain( + grid ) ), a = cast( o, + picks );
	console.log( JSON.stringify( { triangles: 2 * grid * grid, picks: + picks, first: + a[ 0 ].toFixed( 1 ), total: + a.reduce( ( x, y ) => x + y ).toFixed( 1 ), worstPick: + Math.max( ...a ).toFixed( 1 ), last: + med( a.slice( - 20 ) ).toFixed( 3 ), wasmMB: ours ? Math.round( ( await import( at( 'src/wasm/slab.js' ) ) ).slabStats().memoryBytes / 1e6 ) : 0 } ) );

}
