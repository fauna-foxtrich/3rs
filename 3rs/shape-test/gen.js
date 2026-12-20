// Seeded polygon generators for the shape organ's differential tests. No Math.random, no clock.
// A case is { name, rings: [ outer, hole, hole, ... ] }, a ring is [ [x,y], ... ].

export function mulberry32( a ) {

	return function () {

		a |= 0; a = a + 0x6D2B79F5 | 0;
		let t = Math.imul( a ^ a >>> 15, 1 | a );
		t = t + Math.imul( t ^ t >>> 7, 61 | t ) ^ t;
		return ( ( t ^ t >>> 14 ) >>> 0 ) / 4294967296;

	};

}

const TAU = Math.PI * 2;

export function star( r, n, cx, cy, r0, r1, phase = 0 ) {

	const ring = [];
	for ( let i = 0; i < n; i ++ ) {

		const a = phase + ( i + r() * 0.8 ) / n * TAU;
		const rad = r0 + r() * ( r1 - r0 );
		ring.push( [ cx + Math.cos( a ) * rad, cy + Math.sin( a ) * rad ] );

	}

	return ring;

}

export function convex( r, n, cx, cy, rx, ry ) {

	const as = [];
	for ( let i = 0; i < n; i ++ ) as.push( r() * TAU );
	as.sort( ( a, b ) => a - b );
	return as.map( a => [ cx + Math.cos( a ) * rx, cy + Math.sin( a ) * ry ] );

}

// holes on a jittered grid inside radius R, each a small star
export function holesGrid( r, count, R, ptsPer ) {

	const holes = [];
	const g = Math.ceil( Math.sqrt( count ) ) + 1;
	const cell = ( R * 1.2 ) / g;
	const cells = [];
	for ( let i = 0; i < g; i ++ ) for ( let j = 0; j < g; j ++ ) cells.push( [ i, j ] );
	for ( let i = cells.length - 1; i > 0; i -- ) {

		const k = Math.floor( r() * ( i + 1 ) ); [ cells[ i ], cells[ k ] ] = [ cells[ k ], cells[ i ] ];

	}

	for ( let h = 0; h < count; h ++ ) {

		const [ i, j ] = cells[ h ];
		const cx = - R * 0.6 + ( i + 0.5 ) * cell, cy = - R * 0.6 + ( j + 0.5 ) * cell;
		const ring = star( r, 3 + Math.floor( r() * ptsPer ), cx, cy, cell * 0.1, cell * 0.42, r() * TAU );
		if ( r() < 0.5 ) ring.reverse();
		holes.push( ring );

	}

	return holes;

}

function snap( ring, q ) {

	return ring.map( p => [ Math.round( p[ 0 ] * q ) / q, Math.round( p[ 1 ] * q ) / q ] );

}

function withCollinearAndDups( r, ring ) {

	const out = [];
	for ( let i = 0; i < ring.length; i ++ ) {

		const a = ring[ i ], b = ring[ ( i + 1 ) % ring.length ];
		out.push( a );
		const k = r();
		if ( k < 0.25 ) out.push( [ a[ 0 ], a[ 1 ] ] ); // duplicate
		else if ( k < 0.5 ) out.push( [ ( a[ 0 ] + b[ 0 ] ) / 2, ( a[ 1 ] + b[ 1 ] ) / 2 ] ); // midpoint (exact on integer grids of even coords)
		else if ( k < 0.6 ) {

			out.push( [ b[ 0 ], b[ 1 ] ], [ a[ 0 ], a[ 1 ] ] );

		} // spike out and back

	}

	return out;

}

// random walk polygon on an integer grid: plenty of self-touching, ties and exact collinearity
function gridJunk( r, n, size ) {

	const ring = [];
	for ( let i = 0; i < n; i ++ ) ring.push( [ Math.floor( r() * size ), Math.floor( r() * size ) ] );
	return ring;

}

// two loops pinched at a shared vertex
function pinched( r, n ) {

	const a = star( r, n, - 10, 0, 4, 9 ), b = star( r, n, 10, 0, 4, 9 );
	// rotate so that a ends near (0,0) side, then join through the origin
	const ia = a.reduce( ( m, p, i ) => p[ 0 ] > a[ m ][ 0 ] ? i : m, 0 );
	const ib = b.reduce( ( m, p, i ) => p[ 0 ] < b[ m ][ 0 ] ? i : m, 0 );
	const ra = a.slice( ia + 1 ).concat( a.slice( 0, ia ) );
	const rb = b.slice( ib + 1 ).concat( b.slice( 0, ib ) );
	return [[ 0, 0 ], ...ra, [ 0, 0 ], ...rb ];

}

// holes that touch: several holes sharing their leftmost vertex, holes touching the outer ring
function touchingHoles( r, k ) {

	const outer = [[ - 50, - 50 ], [ 50, - 50 ], [ 50, 50 ], [ - 50, 50 ]];
	const holes = [];
	for ( let i = 0; i < k; i ++ ) {

		const a0 = - 1.2 + i * ( 2.4 / k ), a1 = a0 + 2.0 / k;
		const len = 10 + r() * 20;
		holes.push( [[ - 20, 0 ], [ - 20 + Math.cos( a0 ) * len, Math.sin( a0 ) * len ], [ - 20 + Math.cos( a1 ) * len, Math.sin( a1 ) * len ]] );

	}

	holes.push( [[ - 50, 30 ], [ - 40, 35 ], [ - 40, 25 ]] ); // touches outer edge at a vertex on the edge
	holes.push( [[ 50, 50 ], [ 40, 45 ], [ 45, 40 ]] ); // touches an outer vertex
	holes.push( [[ 30, - 30 ], [ 30, - 30 ], [ 35, - 25 ], [ 35, - 35 ]] ); // duplicate leading point
	for ( let i = holes.length - 1; i > 0; i -- ) {

		const j = Math.floor( r() * ( i + 1 ) ); [ holes[ i ], holes[ j ] ] = [ holes[ j ], holes[ i ] ];

	}

	return [ outer, ...holes ];

}

export function countVerts( rings ) {

	let n = 0; for ( const g of rings ) n += g.length; return n;

}

/**
 * @param {number} seed
 * @param {Object} o - { cases: per-family count, big: [vertex counts for the large cases] }
 */
export function* polygons( seed, o = {} ) {

	const r = mulberry32( seed );
	const N = o.cases || 40;
	const sizes = [ 3, 4, 5, 8, 10, 17, 40, 80, 81, 82, 120, 300, 1000, 5000 ];
	const pick = a => a[ Math.floor( r() * a.length ) ];

	for ( let c = 0; c < N; c ++ ) {

		const n = pick( sizes );
		yield { name: `convex#${c}`, rings: [ convex( r, n, r() * 10, r() * 10, 1 + r() * 100, 1 + r() * 100 ) ] };
		yield { name: `concave#${c}`, rings: [ star( r, n, 0, 0, 5, 100 ) ] };
		{

			const ring = star( r, n, 0, 0, 5, 100 ); ring.reverse(); yield { name: `concave-ccw#${c}`, rings: [ ring ] };

		}

		const nh = Math.floor( r() * 51 );
		yield { name: `holes#${c}`, rings: [ star( r, Math.max( n, 8 ), 0, 0, 100, 140 ), ...holesGrid( r, nh, 100, 12 ) ] };
		yield { name: `holes-snapped#${c}`, rings: [ snap( star( r, Math.max( n, 8 ), 0, 0, 100, 140 ), 1 ), ...holesGrid( r, nh, 100, 12 ).map( h => snap( h, 2 ) ) ] };

		yield { name: `collinear-dup#${c}`, rings: [ withCollinearAndDups( r, snap( star( r, n, 0, 0, 20, 100 ), 0.5 ) ) ] };
		yield { name: `collinear-dup-holes#${c}`, rings: [ withCollinearAndDups( r, snap( star( r, Math.max( n, 8 ), 0, 0, 100, 140 ), 0.5 ) ), ...holesGrid( r, nh % 12, 100, 8 ).map( h => withCollinearAndDups( r, snap( h, 0.5 ) ) ) ] };

		yield { name: `grid-junk#${c}`, rings: [ gridJunk( r, Math.min( n, 300 ), 4 + Math.floor( r() * 30 ) ) ] };
		yield { name: `float-junk#${c}`, rings: [ gridJunk( r, Math.min( n, 300 ), 1e6 ).map( p => [ p[ 0 ] / 997, p[ 1 ] / 991 ] ) ] };
		yield { name: `junk-with-holes#${c}`, rings: [ gridJunk( r, Math.min( n, 120 ), 40 ), gridJunk( r, 3 + Math.floor( r() * 20 ), 40 ), gridJunk( r, 3 + Math.floor( r() * 20 ), 40 ) ] };
		yield { name: `pinched#${c}`, rings: [ pinched( r, Math.max( 3, Math.min( n, 200 ) ) ) ] };
		yield { name: `touching-holes#${c}`, rings: touchingHoles( r, 2 + Math.floor( r() * 8 ) ) };

		// holes far outside the outer ring's bbox (z-order hash wraps), huge and tiny magnitudes
		yield { name: `holes-outside#${c}`, rings: [ star( r, 90, 0, 0, 5, 10 ), star( r, 20, 1e7, - 3e9, 1, 5 ), star( r, 10, - 5e5, 2e5, 1, 5 ), star( r, 5, 3, 3, 0.1, 1 ) ] };
		{

			const s = pick( [ 1e-300, 1e-150, 1e150, 1e300, 1e306 ] ); yield { name: `scaled-${s}#${c}`, rings: [ star( r, Math.min( n, 300 ), 0, 0, 5, 100 ), ...holesGrid( r, 3, 4, 6 ) ].map( g => g.map( p => [ p[ 0 ] * s, p[ 1 ] * s ] ) ) };

		}

		yield { name: `degenerate#${c}`, rings: [ pick( [[[ 0, 0 ], [ 1, 1 ], [ 2, 2 ]], [[ 0, 0 ], [ 0, 0 ], [ 0, 0 ], [ 0, 0 ]], [[ 0, 0 ], [ 1, 0 ], [ 1, 0 ], [ 0, 0 ]], [[ 0, 0 ], [ 4, 0 ], [ 4, 4 ], [ 0, 4 ], [ 0, 0 ]], [[ 1, 1 ], [ 2, 1 ], [ 2, 2 ], [ 1, 2 ], [ 1, 1 ], [ 2, 1 ], [ 2, 2 ], [ 1, 2 ]]] ) ] };
		yield { name: `steiner#${c}`, rings: [ star( r, 30, 0, 0, 50, 60 ), [[ r() * 10, r() * 10 ]], [[ - 20, 5 ]], star( r, 5, 20, 20, 1, 4 ), [[ - 20, 5 ]]] };

	}

	for ( const n of ( o.big || [] ) ) {

		yield { name: `big-concave-${n}`, rings: [ star( r, n, 0, 0, 500, 1000 ) ] };
		yield { name: `big-convex-${n}`, rings: [ convex( r, n, 0, 0, 1000, 700 ) ] };
		const nh = 50;
		const per = Math.max( 3, Math.floor( n * 0.4 / nh ) );
		const holes = [];
		{

			const g = 8, cell = 600 * 1.2 / g;
			for ( let h = 0; h < nh; h ++ ) holes.push( star( r, per, - 360 + ( ( h % g ) + 0.5 ) * cell, - 360 + ( Math.floor( h / g ) + 0.5 ) * cell, cell * 0.1, cell * 0.42 ) );

		}

		yield { name: `big-holes-${n}`, rings: [ star( r, n - per * nh, 0, 0, 800, 1000 ), ...holes ] };
		if ( n <= 20000 ) yield { name: `big-collinear-${n}`, rings: [ withCollinearAndDups( r, snap( star( r, n, 0, 0, 20000, 100000 ), 0.5 ) ) ] };

	}

}

export function flatten( rings ) {

	const data = [], holes = [];
	let n = 0;
	rings.forEach( ( g, i ) => {

		if ( i > 0 ) holes.push( n ); for ( const p of g ) data.push( p[ 0 ], p[ 1 ] ); n += g.length;

	} );
	return { data, holes };

}
