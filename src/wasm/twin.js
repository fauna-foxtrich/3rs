// 3rs seam: the JS twin of the core kernel's seam_* exports (3rs/kernel/src/lib.rs), statement for statement, over
// the same memory: same layout, same version counters, same dirty bits, same floating-point operations in the same
// order (neither side fuses or reorders). slab.js drives slab-backed objects with it while a fetched kernel module is
// on its way, so that what the kernel finds when it arrives is exactly what it would have left itself, and it simply
// carries on (src/wasm/slab.js, "loading the kernel"). Keep in step with lib.rs; 3rs/test/async/twin.mjs fuzzes the
// two against each other.
//
// Only the fetched form of the kernel imports this module (src/wasm/kernel.wasm.url.js), so bundles that embed the
// kernel (src/ as it stands) do not carry it.
import { MEM_F64 as F64, MEM_I32 as I32, MEM_U32 as U32, MEM_U8 as U8, F_AUTO, F_NEEDS, F_WAUTO, D_TRS, D_LX, D_WX, D_W, XF_LOCAL, XF_WORLD } from './slab.js';

const ABI = 4, BLOCK_SHIFT = 12, BLOCK_SLOTS = 1 << BLOCK_SHIFT, BLOCK_MASK = BLOCK_SLOTS - 1, MAX_BLOCKS = 1024, MAX_COLS = 64;

const HEAP_BASE = 0x270000, DIR_ADDR = 0x020000, G_ADDR = 0x020000 + 4 * 64 * 1024 + 4 * 64; // lib.rs: HEAP_BASE, SHARED, Globals after Dir
let T = null, TU = null; // 16 f64 of workspace, made on first use (nothing is allocated on import)
let tst = 0; // ST_* bits of the pass in progress

function tXF( i ) { return U32[ ( DIR_ADDR >>> 2 ) + ( i >> 12 ) ] / 8 + ( i & 4095 ) * 42; } // Float64 index
function tMeta( i ) { return U32[ ( DIR_ADDR >>> 2 ) + 1024 + ( i >> 12 ) ] + ( i & 4095 ) * 16; } // byte address

function tReset( i, f ) {

	const x = tXF( i ), m = tMeta( i );
	F64[ x ] = 0; F64[ x + 1 ] = 0; F64[ x + 2 ] = 0; F64[ x + 3 ] = 0; F64[ x + 4 ] = 0; F64[ x + 5 ] = 0;
	F64[ x + 6 ] = 1; F64[ x + 7 ] = 1; F64[ x + 8 ] = 1; F64[ x + 9 ] = 1;
	for ( let k = 0; k < 16; k ++ ) { const v = ( k % 5 === 0 ) ? 1 : 0; F64[ x + 10 + k ] = v; F64[ x + 26 + k ] = v; }
	const q = m >>> 2;
	I32[ q ] = - 1; U32[ q + 1 ] = U32[ q + 1 ] + 1; U32[ q + 2 ] = 0;
	U8[ m + 12 ] = f; U8[ m + 13 ] = 0; U8[ m + 14 ] = U8[ m + 14 ] + 1; U8[ m + 15 ] = 0;

}

function tCompose( x, te ) { // Matrix4.compose( position, quaternion, scale ): F64 indices

	const qx = F64[ x + 3 ], qy = F64[ x + 4 ], qz = F64[ x + 5 ], qw = F64[ x + 6 ];
	const x2 = qx + qx, y2 = qy + qy, z2 = qz + qz;
	const xx = qx * x2, xy = qx * y2, xz = qx * z2;
	const yy = qy * y2, yz = qy * z2, zz = qz * z2;
	const wx = qw * x2, wy = qw * y2, wz = qw * z2;
	const sx = F64[ x + 7 ], sy = F64[ x + 8 ], sz = F64[ x + 9 ];
	te[ 0 ] = ( 1 - ( yy + zz ) ) * sx; te[ 1 ] = ( xy + wz ) * sx; te[ 2 ] = ( xz - wy ) * sx; te[ 3 ] = 0;
	te[ 4 ] = ( xy - wz ) * sy; te[ 5 ] = ( 1 - ( xx + zz ) ) * sy; te[ 6 ] = ( yz + wx ) * sy; te[ 7 ] = 0;
	te[ 8 ] = ( xz + wy ) * sz; te[ 9 ] = ( yz - wx ) * sz; te[ 10 ] = ( 1 - ( xx + yy ) ) * sz; te[ 11 ] = 0;
	te[ 12 ] = F64[ x ]; te[ 13 ] = F64[ x + 1 ]; te[ 14 ] = F64[ x + 2 ]; te[ 15 ] = 1;

}

function tMul( a, b ) { // T = slab[ a ] * slab[ b ] (Matrix4.multiplyMatrices, column-major): F64 indices

	const a11 = F64[ a ], a12 = F64[ a + 4 ], a13 = F64[ a + 8 ], a14 = F64[ a + 12 ];
	const a21 = F64[ a + 1 ], a22 = F64[ a + 5 ], a23 = F64[ a + 9 ], a24 = F64[ a + 13 ];
	const a31 = F64[ a + 2 ], a32 = F64[ a + 6 ], a33 = F64[ a + 10 ], a34 = F64[ a + 14 ];
	const a41 = F64[ a + 3 ], a42 = F64[ a + 7 ], a43 = F64[ a + 11 ], a44 = F64[ a + 15 ];
	const b11 = F64[ b ], b12 = F64[ b + 4 ], b13 = F64[ b + 8 ], b14 = F64[ b + 12 ];
	const b21 = F64[ b + 1 ], b22 = F64[ b + 5 ], b23 = F64[ b + 9 ], b24 = F64[ b + 13 ];
	const b31 = F64[ b + 2 ], b32 = F64[ b + 6 ], b33 = F64[ b + 10 ], b34 = F64[ b + 14 ];
	const b41 = F64[ b + 3 ], b42 = F64[ b + 7 ], b43 = F64[ b + 11 ], b44 = F64[ b + 15 ];
	T[ 0 ] = a11 * b11 + a12 * b21 + a13 * b31 + a14 * b41; T[ 4 ] = a11 * b12 + a12 * b22 + a13 * b32 + a14 * b42;
	T[ 8 ] = a11 * b13 + a12 * b23 + a13 * b33 + a14 * b43; T[ 12 ] = a11 * b14 + a12 * b24 + a13 * b34 + a14 * b44;
	T[ 1 ] = a21 * b11 + a22 * b21 + a23 * b31 + a24 * b41; T[ 5 ] = a21 * b12 + a22 * b22 + a23 * b32 + a24 * b42;
	T[ 9 ] = a21 * b13 + a22 * b23 + a23 * b33 + a24 * b43; T[ 13 ] = a21 * b14 + a22 * b24 + a23 * b34 + a24 * b44;
	T[ 2 ] = a31 * b11 + a32 * b21 + a33 * b31 + a34 * b41; T[ 6 ] = a31 * b12 + a32 * b22 + a33 * b32 + a34 * b42;
	T[ 10 ] = a31 * b13 + a32 * b23 + a33 * b33 + a34 * b43; T[ 14 ] = a31 * b14 + a32 * b24 + a33 * b34 + a34 * b44;
	T[ 3 ] = a41 * b11 + a42 * b21 + a43 * b31 + a44 * b41; T[ 7 ] = a41 * b12 + a42 * b22 + a43 * b32 + a44 * b42;
	T[ 11 ] = a41 * b13 + a42 * b23 + a43 * b33 + a44 * b43; T[ 15 ] = a41 * b14 + a42 * b24 + a43 * b34 + a44 * b44;

}

// lib.rs differs() and the stores after it: compare and copy bit patterns, as Rust does
function tDiffers( b ) { const u = 2 * b; for ( let k = 0; k < 32; k ++ ) if ( U32[ u + k ] !== TU[ k ] ) return true; return false; }
function tStore( b ) { const u = 2 * b; for ( let k = 0; k < 32; k ++ ) U32[ u + k ] = TU[ k ]; }
function tLoad( b ) { const u = 2 * b; for ( let k = 0; k < 32; k ++ ) TU[ k ] = U32[ u + k ]; }

function tNode( i, inherited ) {

	if ( T === null ) { T = new Float64Array( 16 ); TU = new Uint32Array( T.buffer ); }

	const m = tMeta( i ), q = m >>> 2, f0 = U8[ m + 12 ];
	let f = f0;
	const inU = inherited || ( f & ( F_AUTO | F_NEEDS ) ) !== 0;
	if ( ( f & ( D_LX | D_WX | F_NEEDS ) ) !== 0 ) tst |= 1;
	if ( ( f & D_WX ) !== 0 && ! ( inU && ( f & F_WAUTO ) !== 0 ) ) U32[ q + 1 ] = U32[ q + 1 ] + 1;
	if ( ! inU ) {

		if ( ( f & ( D_LX | D_WX ) ) !== 0 ) U8[ m + 12 ] = ( f & ~ ( D_LX | D_WX ) ) | D_W;
		return false;

	}

	const x = tXF( i ), l = x + XF_LOCAL;
	let lchanged = false;
	if ( ( f & F_AUTO ) !== 0 ) {

		if ( ( f & D_TRS ) !== 0 ) {

			tCompose( x, T ); tStore( l );
			U8[ m + 14 ] = U8[ m + 14 ] + 1; f &= ~ D_TRS; lchanged = true;

		} else if ( ( f & D_LX ) !== 0 ) {

			tCompose( x, T );
			if ( tDiffers( l ) ) { tStore( l ); U8[ m + 14 ] = U8[ m + 14 ] + 1; lchanged = true; }

		}

	} else if ( ( f & D_LX ) !== 0 ) lchanged = true;

	const p = I32[ q ];
	let need = lchanged || ( f & ( F_NEEDS | D_W | D_WX ) ) !== 0;
	let pwv = 0;
	if ( p >= 0 ) { pwv = U32[ ( tMeta( p ) >>> 2 ) + 1 ]; if ( U32[ q + 2 ] !== pwv ) need = true; }
	if ( need ) {

		if ( ( f & F_WAUTO ) !== 0 ) {

			const w = x + XF_WORLD;
			if ( p < 0 ) tLoad( l ); else tMul( tXF( p ) + XF_WORLD, l );
			if ( tDiffers( w ) ) { tStore( w ); U32[ q + 1 ] = U32[ q + 1 ] + 1; tst |= 2; }
			U32[ q + 2 ] = pwv;
			f &= ~ D_W;

		} else f |= D_W;

	}

	f &= ~ ( F_NEEDS | D_LX | D_WX );
	if ( f !== f0 ) U8[ m + 12 ] = f;
	return true;

}

export const TWIN = {
	seam_abi: () => ABI,
	seam_heap_base: () => HEAP_BASE,
	seam_dir: () => DIR_ADDR,
	seam_any: () => G_ADDR,
	seam_out_u: () => G_ADDR + 4,
	seam_init_block( b, f ) { for ( let i = b << BLOCK_SHIFT, e = i + BLOCK_SLOTS; i < e; i ++ ) tReset( i, f ); },
	seam_reset( i, f ) {

		tReset( i, f );
		for ( let c = 2; c < MAX_COLS; c ++ ) {

			const w = U32[ ( DIR_ADDR >>> 2 ) + MAX_COLS * MAX_BLOCKS + c ], base = U32[ ( DIR_ADDR >>> 2 ) + c * MAX_BLOCKS + ( i >> BLOCK_SHIFT ) ];
			if ( w !== 0 && base !== 0 ) U8.fill( 0, base + ( i & BLOCK_MASK ) * w, base + ( i & BLOCK_MASK ) * w + w );

		}

	},
	seam_update( order, from, to, force, uUntil ) {

		tst = 0;
		const o = order >>> 2;
		for ( let k = from; k < to; k ++ ) {

			const i = U32[ o + 3 * k ], inherited = k < uUntil, m = tMeta( i ), f = U8[ m + 12 ];
			let inU;
			if ( k !== 0 && ( f & ( F_NEEDS | D_TRS | D_LX | D_WX | D_W ) ) === 0 &&
				( ! ( inherited || ( f & F_AUTO ) !== 0 ) || ( f & F_WAUTO ) === 0 || U32[ ( m >>> 2 ) + 2 ] === U32[ ( tMeta( I32[ m >>> 2 ] ) >>> 2 ) + 1 ] ) ) {

				inU = inherited || ( f & F_AUTO ) !== 0;

			} else inU = tNode( i, k === 0 ? force !== 0 : inherited );
			if ( inU && ! inherited ) uUntil = U32[ o + 3 * k + 1 ];

		}

		U32[ ( G_ADDR + 4 ) >>> 2 ] = uUntil;
		return tst;

	},
	seam_update_one( i, force ) { tst = 0; const inU = tNode( i, force !== 0 ); return ( inU ? 1 : 0 ) | tst << 1; },
	seam_sphere_col( c ) { U32[ ( G_ADDR + 8 ) >>> 2 ] = c; },
	seam_world_sphere( i ) {

		const cs = U32[ ( G_ADDR + 8 ) >>> 2 ];
		if ( cs === 0 ) return 0;
		const s = U32[ ( DIR_ADDR >>> 2 ) + cs * MAX_BLOCKS + ( i >> BLOCK_SHIFT ) ] + ( i & BLOCK_MASK ) * U32[ ( DIR_ADDR >>> 2 ) + MAX_COLS * MAX_BLOCKS + cs ];
		const sp = s >>> 3, su = s >>> 2;
		if ( U32[ su + 17 ] === 0 ) return 0;
		const wv = U32[ ( tMeta( i ) >>> 2 ) + 1 ];
		if ( U32[ su + 17 ] === 1 || U32[ su + 16 ] !== wv ) {

			const e = tXF( i ) + XF_WORLD, x = F64[ sp ], y = F64[ sp + 1 ], z = F64[ sp + 2 ], r = F64[ sp + 3 ];
			const w = 1 / ( F64[ e + 3 ] * x + F64[ e + 7 ] * y + F64[ e + 11 ] * z + F64[ e + 15 ] );
			const sx = F64[ e ] * F64[ e ] + F64[ e + 1 ] * F64[ e + 1 ] + F64[ e + 2 ] * F64[ e + 2 ];
			const sy = F64[ e + 4 ] * F64[ e + 4 ] + F64[ e + 5 ] * F64[ e + 5 ] + F64[ e + 6 ] * F64[ e + 6 ];
			const sz = F64[ e + 8 ] * F64[ e + 8 ] + F64[ e + 9 ] * F64[ e + 9 ] + F64[ e + 10 ] * F64[ e + 10 ];
			let mx; // lib.rs js_max3: NaN if any operand is NaN, else the first strictly greater
			if ( sx !== sx || sy !== sy || sz !== sz ) mx = NaN; else { mx = sx > sy ? sx : sy; if ( ! ( mx > sz ) ) mx = sz; }
			F64[ sp + 4 ] = ( F64[ e ] * x + F64[ e + 4 ] * y + F64[ e + 8 ] * z + F64[ e + 12 ] ) * w;
			F64[ sp + 5 ] = ( F64[ e + 1 ] * x + F64[ e + 5 ] * y + F64[ e + 9 ] * z + F64[ e + 13 ] ) * w;
			F64[ sp + 6 ] = ( F64[ e + 2 ] * x + F64[ e + 6 ] * y + F64[ e + 10 ] * z + F64[ e + 14 ] ) * w;
			F64[ sp + 7 ] = r * Math.sqrt( mx );
			U32[ su + 16 ] = wv; U32[ su + 17 ] = 2;

		}

		return s + 32;

	}
};
