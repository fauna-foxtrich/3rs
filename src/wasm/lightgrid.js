// 3rs, organ "lights": which lights reach which cell of the view frustum. Plain arithmetic, no nodes and no GPU, so that
// 3rs/test/webgpu-lights/grid.mjs can hold it against "every light, at every point" in Node.
//
// A cell is looked up by a fragment's VIEW POSITION, never by its pixel: viewport, size of the target, the encoding of depth and materials with a
// vertexNode of their own do not matter. Two lists need no cell: ALL ( every light ), for positions that the grid does not cover, and EMPTY.
// Lists have any length: there is no number of lights per cell above which one is lost. A light that reaches many cells is listed in cells four times as
// large each way instead, and one that reaches most of those in a list for everywhere; a fragment reads these three lists. So no light has more than
// PER_LIGHT entries, and the buffer always has room.

export const NX = 32, NY = 16, NZ = 24, WIDE = 4, WX = NX / WIDE, WY = NY / WIDE, WZ = NZ / WIDE;
export const ALL = 0, EMPTY = 1, FIRST = 2, FIRST_WIDE = FIRST + NX * NY * NZ, CELLS = FIRST_WIDE + WX * WY * WZ;
const PER_LIGHT = 256; // more cells than this: the wide ones
const MOST_WIDE = ( WX * WY * WZ ) >>> 1; // more of those than this: everywhere

// one light in `lights`, as f64 ( view space )
export const STRIDE = 18, POS = 0, DISTANCE = 3, COLOR = 4, DECAY = 7, DIR = 8, SPOT = 11, CONE = 12, PENUMBRA = 13, CENTER = 14, RADIUS = 17; // RADIUS < 0: reaches everywhere
// in the buffer, as vec4<f32>: HEADER, then RECORD for each light, then two cells each ( offset, count ), then the lists, four lights each.
// The first lights are those that reach everywhere, so they need no list, and neither do all lights
export const HEADER = 4, RECORD = 4;

const EDGE = 1.002; // the outermost cells reach this far beyond the frustum: rounding at its edge
const SLACK = 2e-3; // and each cell this much ( in cells ) into its neighbours

/** Does the grid understand this projection? 1: perspective, 2: orthographic, 0: no. Row 3 ( depth ) is free: reversed, infinite, oblique. */
export function projectionKind( P ) {

	if ( P[ 1 ] !== 0 || P[ 4 ] !== 0 || P[ 3 ] !== 0 || P[ 7 ] !== 0 || ! ( Math.abs( P[ 0 ] ) > 0 ) || ! ( Math.abs( P[ 5 ] ) > 0 ) || ! Number.isFinite( P[ 0 ] + P[ 5 ] ) ) return 0;
	if ( P[ 11 ] === - 1 && P[ 15 ] === 0 && P[ 12 ] === 0 && P[ 13 ] === 0 && Number.isFinite( P[ 8 ] + P[ 9 ] ) ) return 1;
	if ( P[ 11 ] === 0 && P[ 15 ] === 1 && P[ 8 ] === 0 && P[ 9 ] === 0 && Number.isFinite( P[ 12 ] + P[ 13 ] ) ) return 2;
	return 0;

}

/** The sphere ( CENTER, RADIUS ) that holds all a light reaches. What is not understood reaches everywhere. */
export function bound( L, o, angle, penumbra ) {

	const d = L[ o + DISTANCE ];
	let x = L[ o ], y = L[ o + 1 ], z = L[ o + 2 ], r = d;

	if ( L[ o + SPOT ] === 1 && angle >= 0 && angle < Math.PI / 2 && penumbra >= 0 && penumbra <= 1 ) {

		// the smallest sphere around the cone. DIR points from the cone to the light
		const wide = angle > Math.PI / 4, back = wide ? d * Math.cos( angle ) : d / ( 2 * Math.cos( angle ) );
		r = wide ? d * Math.sin( angle ) : back;
		x -= L[ o + DIR ] * back; y -= L[ o + DIR + 1 ] * back; z -= L[ o + DIR + 2 ] * back;

	}

	// positions are f32 in the shader: a little more, and more far away from the origin
	r = r * 1.005 + ( Math.abs( x ) + Math.abs( y ) + Math.abs( z ) ) * 1e-5;
	L[ o + CENTER ] = x; L[ o + CENTER + 1 ] = y; L[ o + CENTER + 2 ] = z;
	L[ o + RADIUS ] = d > 0 && r < 1e15 ? r : - 1; // ( no number anywhere in it: r is none either )

}

const counts = /*@__PURE__*/ new Uint32Array( CELLS ), starts = /*@__PURE__*/ new Uint32Array( CELLS );
const edges = /*@__PURE__*/ new Float64Array( 2 * NZ ); // the depths between which each slice lies
let rects = /*@__PURE__*/ new Int32Array( 7 * 1024 ), every = /*@__PURE__*/ new Uint8Array( 256 ), places = /*@__PURE__*/ new Uint32Array( 256 );

/** The number of vec4 a buffer needs for so many lights. */
export const sizeFor = lights => HEADER + lights * RECORD + ( CELLS >>> 1 ) + Math.ceil( lights * ( 2 + PER_LIGHT ) / 4 );

/**
 * Writes the lights and the lists of all cells into `F`. Returns how many floats of it count.
 *
 * @param {Float32Array} F - The buffer.
 * @param {Float64Array} L - `n` lights.
 * @param {number} n - The number of lights.
 * @param {ArrayLike<number>} P - The projection matrix; `projectionKind` has accepted it.
 * @param {number} near - The camera's near plane. Only a hint: a wrong one costs time, never a light.
 * @param {{everywhere: number, wide: number, listed: number}} stats - Receives what was done.
 */
export function assign( F, L, n, P, near, stats ) {

	const persp = P[ 11 ] === - 1, px = P[ 0 ], py = P[ 5 ], ox = persp ? - P[ 8 ] : P[ 12 ], oy = persp ? - P[ 9 ] : P[ 13 ];
	if ( every.length < n ) { every = new Uint8Array( n * 2 ); places = new Uint32Array( n * 2 ); }

	// depths that bounded lights reach
	let dmin = Infinity, dmax = - Infinity, behind = false;
	for ( let i = 0, o = 0; i < n; i ++, o += STRIDE ) {

		const r = L[ o + RADIUS ], d = - L[ o + CENTER + 2 ];
		every[ i ] = r < 0 ? 1 : 0;
		if ( r < 0 ) continue;
		if ( persp && d + r <= 0 ) { behind = true; continue; }
		if ( d - r < dmin ) dmin = d - r;
		if ( d + r > dmax ) dmax = d + r;

	}

	// slice = floor( f( depth ) * k + b ), f: log2 or the depth itself. `lowest`: the depth at which the grid begins
	let lowest = dmin, low = EMPTY, k = 0, b = 0, slices = NZ;

	if ( ! ( dmax > dmin ) ) { slices = 0; lowest = 0; low = persp ? ALL : EMPTY; } // no light in front of the camera
	else if ( persp ) {

		const begin = near > 0 && near < dmax ? near * .999 : dmax * 1e-6;
		if ( begin > dmin || behind ) { lowest = begin; low = ALL; } // nearer than that, or behind the camera, only a vertexNode can put a fragment
		const from = Math.log2( Math.max( lowest, dmin, dmax / 2048 ) ), to = Math.log2( dmax );
		k = NZ / Math.max( to - from, 1e-3 ); b = - from * k;

	} else { k = NZ / Math.max( dmax - dmin, 1e-6 * Math.max( 1, Math.abs( dmax ) ) ); b = - dmin * k; }

	const inv = slices > 0 ? 1 / k : 0;
	for ( let z = 0; z < slices; z ++ ) {

		const from = ( z - SLACK - b ) * inv, to = ( z + 1 + SLACK - b ) * inv;
		edges[ 2 * z ] = z === 0 ? lowest : persp ? 2 ** from : from;
		edges[ 2 * z + 1 ] = z === NZ - 1 ? Infinity : persp ? 2 ** to : to;

	}

	let nr = 0, listed = 0, wides = 0; // rects: light, first cell, x from and to, y from and to, cells in a row
	counts.fill( 0 );

	for ( let i = 0, o = 0; i < n; i ++, o += STRIDE ) {

		const cx = L[ o + CENTER ], cy = L[ o + CENTER + 1 ], D = - L[ o + CENTER + 2 ], R = L[ o + RADIUS ], first = nr, last = D + R;
		if ( every[ i ] === 1 || slices === 0 || last < lowest ) continue; // the last: only where the grid does not reach
		if ( nr + 7 * ( NZ + WZ ) > rects.length ) { const old = rects; rects = new Int32Array( old.length * 2 ); rects.set( old ); }

		const begin = Math.max( D - R, lowest ), nearest = Math.floor( ( persp ? Math.log2( begin ) : begin ) * k + b ) - 1;
		let cells = 0;

		for ( let z = nearest > 0 ? nearest : 0; z < NZ; z ++ ) {

			const from = Math.max( edges[ 2 * z ], begin ), to = Math.min( edges[ 2 * z + 1 ], last );
			if ( edges[ 2 * z ] > last ) break;
			if ( from > to ) continue;

			// the largest circle that the sphere leaves in this slice, and the box around it, seen from the nearest and the farthest depth
			const off = from > D ? from - D : D > to ? D - to : 0, rs = Math.sqrt( Math.max( R * R - off * off, 0 ) );
			const near1 = persp ? 1 / from : 1, far1 = persp ? 1 / to : 1;
			let x0 = px > 0 ? cx - rs : cx + rs, x1 = px > 0 ? cx + rs : cx - rs, y0 = py > 0 ? cy - rs : cy + rs, y1 = py > 0 ? cy + rs : cy - rs;
			x0 *= px; x1 *= px; y0 *= py; y1 *= py;
			x0 = Math.min( x0 * near1, x0 * far1 ) + ox; x1 = Math.max( x1 * near1, x1 * far1 ) + ox;
			y0 = Math.min( y0 * near1, y0 * far1 ) + oy; y1 = Math.max( y1 * near1, y1 * far1 ) + oy;
			if ( x1 < - EDGE - SLACK || x0 > EDGE + SLACK || y1 < - EDGE - SLACK || y0 > EDGE + SLACK ) continue;

			const a = Math.min( Math.max( Math.floor( ( x0 * .5 + .5 ) * NX - SLACK ), 0 ), NX - 1 ), c = Math.max( Math.min( Math.floor( ( x1 * .5 + .5 ) * NX + SLACK ), NX - 1 ), 0 );
			const e = Math.min( Math.max( Math.floor( ( y0 * .5 + .5 ) * NY - SLACK ), 0 ), NY - 1 ), g = Math.max( Math.min( Math.floor( ( y1 * .5 + .5 ) * NY + SLACK ), NY - 1 ), 0 );
			rects[ nr ] = z; rects[ nr + 1 ] = FIRST + NX * NY * z; rects[ nr + 2 ] = a; rects[ nr + 3 ] = c; rects[ nr + 4 ] = e; rects[ nr + 5 ] = g; rects[ nr + 6 ] = NX; nr += 7;
			cells += ( c - a + 1 ) * ( g - e + 1 );

		}

		if ( cells > PER_LIGHT ) { // the wide cells around these, each once

			let w = first; cells = 0;
			for ( let q = first; q < nr; ) {

				const z = Math.floor( rects[ q ] / WIDE ); let a = NX, c = 0, e = NY, g = 0;
				for ( ; q < nr && Math.floor( rects[ q ] / WIDE ) === z; q += 7 ) { a = Math.min( a, rects[ q + 2 ] ); c = Math.max( c, rects[ q + 3 ] ); e = Math.min( e, rects[ q + 4 ] ); g = Math.max( g, rects[ q + 5 ] ); }
				a = Math.floor( a / WIDE ); c = Math.floor( c / WIDE ); e = Math.floor( e / WIDE ); g = Math.floor( g / WIDE );
				rects[ w + 1 ] = FIRST_WIDE + WX * WY * z; rects[ w + 2 ] = a; rects[ w + 3 ] = c; rects[ w + 4 ] = e; rects[ w + 5 ] = g; rects[ w + 6 ] = WX; w += 7;
				cells += ( c - a + 1 ) * ( g - e + 1 );

			}

			nr = w; wides ++;
			if ( cells > MOST_WIDE ) { every[ i ] = 1; nr = first; cells = 0; wides --; }

		}

		for ( let q = first; q < nr; q += 7 ) {

			rects[ q ] = i;
			for ( let y = rects[ q + 4 ], W = rects[ q + 6 ]; y <= rects[ q + 5 ]; y ++ ) for ( let c = rects[ q + 1 ] + y * W + rects[ q + 2 ], l = c + rects[ q + 3 ] - rects[ q + 2 ]; c <= l; c ++ ) counts[ c ] ++;

		}

		listed += cells;

	}

	// the lights, first those that reach everywhere: they, and all of them, are found without a list
	let everywhere = 0;
	for ( let i = 0; i < n; i ++ ) if ( every[ i ] === 1 ) places[ i ] = everywhere ++;
	for ( let i = 0, at = everywhere; i < n; i ++ ) if ( every[ i ] !== 1 ) places[ i ] = at ++;

	for ( let i = 0, o = 0; i < n; i ++, o += STRIDE ) {

		const p = ( HEADER + places[ i ] * RECORD ) * 4;
		for ( let j = 0; j < 14; j ++ ) F[ p + j ] = L[ o + j ]; // POS .. PENUMBRA
		// without a range: 0. Below 0: a spot light ( without one: - 1e-30 )
		const d = L[ o + DISTANCE ] > 0 ? L[ o + DISTANCE ] : 0; F[ p + DISTANCE ] = L[ o + SPOT ] === 1 ? - Math.max( d, 1e-30 ) : d;
		F[ p + 14 ] = F[ p + 15 ] = 0;

	}

	// the lists, cell after cell. ALL and EMPTY have none
	const cells = ( HEADER + n * RECORD ) * 4, list = cells + CELLS * 2;
	let at = 0;
	F[ cells ] = F[ cells + 1 ] = F[ cells + 2 ] = F[ cells + 3 ] = 0;

	F[ 0 ] = px; F[ 1 ] = py; F[ 2 ] = ox; F[ 3 ] = oy;
	F[ 4 ] = persp ? 1 : 0; F[ 5 ] = lowest; F[ 6 ] = k; F[ 7 ] = b;
	F[ 8 ] = slices; F[ 9 ] = low; F[ 10 ] = everywhere; F[ 11 ] = n;
	F[ 12 ] = cells / 4; F[ 13 ] = list; F[ 14 ] = F[ 15 ] = 0;
	stats.everywhere = everywhere; stats.wide = wides; stats.listed = listed;

	if ( everywhere === n ) { F[ 6 ] = F[ 7 ] = F[ 8 ] = 0; return cells + 4; } // every place is behind the slices: EMPTY

	for ( let c = FIRST, q = cells + FIRST * 2; c < CELLS; c ++, q += 2 ) { F[ q ] = starts[ c ] = at; F[ q + 1 ] = counts[ c ]; at += counts[ c ]; }
	for ( let r = 0; r < nr; r += 7 ) for ( let y = rects[ r + 4 ], W = rects[ r + 6 ], i = places[ rects[ r ] ]; y <= rects[ r + 5 ]; y ++ ) for ( let c = rects[ r + 1 ] + y * W + rects[ r + 2 ], l = c + rects[ r + 3 ] - rects[ r + 2 ]; c <= l; c ++ ) F[ list + starts[ c ] ++ ] = i;

	return list + at;

}
