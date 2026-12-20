// Quick node differential for earcut: stock JS vs the kernel on seeded polygons.
// usage: node 3rs/shape-test/diff-node.mjs [seed] [cases] [big sizes...]
globalThis.__3RS = { alwaysWasm: true, shapeTightNodes: process.env.TIGHT === "1" };
const { polygons, flatten, countVerts } = await import( './gen.mjs' );
const { Earcut } = await import( '../../src/extras/Earcut.js' );
const { ShapeUtils } = await import( '../../src/extras/ShapeUtils.js' );
const { Vector2 } = await import( '../../src/math/Vector2.js' );
const { shapeStats } = await import( '../../src/wasm/shape.js' );

const seed = + ( process.argv[ 2 ] || 1 ), cases = + ( process.argv[ 3 ] || 40 );
const big = process.argv.slice( 4 ).map( Number );
const stockNames = {};
let total = 0, bad = 0, tris = 0, maxN = 0;
const same = ( a, b ) => a.length === b.length && a.every( ( v, i ) => v === b[ i ] );

for ( const c of polygons( seed, { cases, big } ) ) {

	const { data, holes } = flatten( c.rings );
	maxN = Math.max( maxN, countVerts( c.rings ) );
	globalThis.__3RS.off = true;
	const want = Earcut.triangulate( data, holes );
	const wantFaces = ShapeUtils.triangulateShape( c.rings[ 0 ].map( p => new Vector2( p[ 0 ], p[ 1 ] ) ), c.rings.slice( 1 ).map( g => g.map( p => new Vector2( p[ 0 ], p[ 1 ] ) ) ) );
	globalThis.__3RS.off = undefined;
	const s0 = shapeStats.stock;
	const got = Earcut.triangulate( data, holes );
	if ( shapeStats.stock > s0 ) stockNames[ c.name.split( '#' )[ 0 ] ] = ( stockNames[ c.name.split( '#' )[ 0 ] ] || 0 ) + 1;
	const gotFaces = ShapeUtils.triangulateShape( c.rings[ 0 ].map( p => new Vector2( p[ 0 ], p[ 1 ] ) ), c.rings.slice( 1 ).map( g => g.map( p => new Vector2( p[ 0 ], p[ 1 ] ) ) ) );
	total ++; tris += want.length / 3;
	if ( ! same( want, got ) || ! same( wantFaces.flat(), gotFaces.flat() ) ) { bad ++; if ( bad < 10 ) console.log( 'DIFF', c.name, want.length, got.length ); }

}

console.log( JSON.stringify( { seed, total, bad, tris, maxN, stats: shapeStats, stockNames } ) );
