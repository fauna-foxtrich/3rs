// 3rs, organ "lights": which lights reach which cell of the view frustum. Plain arithmetic, no nodes and no GPU, so that
// 3rs/test/webgpu-lights/grid.mjs can hold it against "every light, at every point" in Node.
//
// A cell is looked up by a fragment's VIEW POSITION, never by its pixel: viewport, size of the target, the encoding of depth and materials with a
// vertexNode of their own do not matter. Two lists need no cell: ALL ( every light ), for positions that the grid does not cover, and EMPTY.
// Lists have any length: there is no number of lights per cell above which one is lost.

export const NX = 32, NY = 18, NZ = 24, CELLS = NX * NY * NZ + 2;
export const ALL = 0, EMPTY = 1, FIRST = 2;

// one light in `lights`, as f64 ( view space )
export const STRIDE = 18, POS = 0, DISTANCE = 3, COLOR = 4, DECAY = 7, DIR = 8, SPOT = 11, CONE = 12, PENUMBRA = 13, CENTER = 14, RADIUS = 17; // RADIUS < 0: reaches everywhere
// in the buffer, as vec4<f32>: HEADER, then RECORD for each light, then two cells each ( offset, count ), then the lists, four lights each
export const HEADER = 4, RECORD = 4;

const EDGE = 1.002; // the outermost cells reach this far beyond the frustum: rounding at its edge
const SLACK = 2e-3; // and each cell this much ( in cells ) into its neighbours
const MAX_CELLS = ( CELLS - 2 ) >> 1; // a light in more cells than this is not worth listing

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
	L[ o + RADIUS ] = d > 0 && r < 1e15 && Number.isFinite( x + y + z ) ? r : - 1;

}

const counts = /*@__PURE__*/ new Uint32Array( CELLS ), starts = /*@__PURE__*/ new Uint32Array( CELLS );
let rects = /*@__PURE__*/ new Int32Array( 6 * 1024 ), every = /*@__PURE__*/ new Uint8Array( 256 );

/** The number of vec4 a buffer needs for so many lights. `listed`: room for entries of the cells' lists. */
export const sizeFor = ( lights, listed ) => HEADER + lights * RECORD + ( CELLS >> 1 ) + Math.ceil( ( 2 * lights + listed ) / 4 );

/**
 * Writes the lights and the lists of all cells into `F`. Returns how many floats of it count.
 *
 * @param {Float32Array} F - The buffer.
 * @param {number} listed - Room for this many entries in the cells' lists.
 * @param {Float64Array} L - `n` lights.
 * @param {number} n - The number of lights.
 * @param {ArrayLike<number>} P - The projection matrix; `projectionKind` has accepted it.
 * @param {number} near - The camera's near plane. Only a hint: a wrong one costs time, never a light.
 * @param {{everywhere: number, listed: number}} stats - Receives what was done.
 */
export function assign( F, listed, L, n, P, near, stats ) {

	const persp = P[ 11 ] === - 1, px = P[ 0 ], py = P[ 5 ], ox = persp ? - P[ 8 ] : P[ 12 ], oy = persp ? - P[ 9 ] : P[ 13 ];
	if ( every.length < n ) every = new Uint8Array( n * 2 );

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

	const depthAt = s => persp ? 2 ** ( ( s - b ) / k ) : ( s - b ) / k;

	let limit = MAX_CELLS, nr, total;

	for ( ;; limit >>= 1 ) { // until the lists fit: what reaches most cells is moved to the list of everywhere

		nr = 0; total = 0; counts.fill( 0 );

		for ( let i = 0, o = 0; i < n; i ++, o += STRIDE ) {

			if ( every[ i ] === 1 || slices === 0 ) continue;
			const cx = L[ o + CENTER ], cy = L[ o + CENTER + 1 ], D = - L[ o + CENTER + 2 ], R = L[ o + RADIUS ], first = nr;
			if ( D + R < lowest ) continue; // only where the grid does not reach
			let cells = 0;

			const at = d => Math.min( Math.max( Math.floor( ( persp ? Math.log2( d ) : d ) * k + b ), 0 ), NZ - 1 );
			const z1 = Math.min( at( D + R ) + 1, NZ - 1 );

			for ( let z = Math.max( at( Math.max( D - R, lowest ) ) - 1, 0 ); z <= z1; z ++ ) {

				const from = Math.max( z === 0 ? lowest : depthAt( z - SLACK ), D - R ), to = Math.min( z === NZ - 1 ? Infinity : depthAt( z + 1 + SLACK ), D + R );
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
				if ( nr + 6 > rects.length ) { const old = rects; rects = new Int32Array( old.length * 2 ); rects.set( old ); }
				rects[ nr ] = i; rects[ nr + 1 ] = FIRST + NX * NY * z; rects[ nr + 2 ] = a; rects[ nr + 3 ] = c; rects[ nr + 4 ] = e; rects[ nr + 5 ] = g; nr += 6;
				cells += ( c - a + 1 ) * ( g - e + 1 );

			}

			if ( cells > limit ) { every[ i ] = 1; nr = first; } else total += cells;

		}

		if ( total <= listed ) break;

	}

	// the lights
	let p = HEADER * 4;
	for ( let i = 0, o = 0; i < n; i ++, o += STRIDE, p += RECORD * 4 ) {

		for ( let j = 0; j < 14; j ++ ) F[ p + j ] = L[ o + j ]; // POS .. PENUMBRA
		F[ p + 14 ] = F[ p + 15 ] = 0;

	}

	// the lists: everywhere, all, then cell after cell
	const cells = p, list = cells + CELLS * 2;
	let at = 0;
	for ( let i = 0; i < n; i ++ ) if ( every[ i ] === 1 ) F[ list + at ++ ] = i;
	const everywhere = at;
	F[ cells ] = at; F[ cells + 1 ] = n; F[ cells + 2 ] = 0; F[ cells + 3 ] = 0;
	for ( let i = 0; i < n; i ++ ) F[ list + at ++ ] = i;

	for ( let r = 0; r < nr; r += 6 ) for ( let y = rects[ r + 4 ]; y <= rects[ r + 5 ]; y ++ ) for ( let c = rects[ r + 1 ] + y * NX + rects[ r + 2 ], l = c + rects[ r + 3 ] - rects[ r + 2 ]; c <= l; c ++ ) counts[ c ] ++;
	for ( let c = FIRST, q = cells + FIRST * 2; c < CELLS; c ++, q += 2 ) { F[ q ] = starts[ c ] = at; F[ q + 1 ] = counts[ c ]; at += counts[ c ]; }
	for ( let r = 0; r < nr; r += 6 ) for ( let y = rects[ r + 4 ]; y <= rects[ r + 5 ]; y ++ ) for ( let c = rects[ r + 1 ] + y * NX + rects[ r + 2 ], l = c + rects[ r + 3 ] - rects[ r + 2 ]; c <= l; c ++ ) F[ list + starts[ c ] ++ ] = rects[ r ];

	F[ 0 ] = px; F[ 1 ] = py; F[ 2 ] = ox; F[ 3 ] = oy;
	F[ 4 ] = persp ? 1 : 0; F[ 5 ] = lowest; F[ 6 ] = k; F[ 7 ] = b;
	F[ 8 ] = slices; F[ 9 ] = low; F[ 10 ] = everywhere; F[ 11 ] = EMPTY;
	F[ 12 ] = cells / 4; F[ 13 ] = list; F[ 14 ] = F[ 15 ] = 0;

	stats.everywhere = everywhere; stats.listed = total;
	return list + at;

}
