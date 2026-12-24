//! 3rs organ `data` (part of the geom module): the renderer's and utilities' loops over whole arrays that organ
//! `geom` leaves to JavaScript. geom handles plain Float32 attributes; everything here reads and writes attributes
//! through a descriptor, so any typed-array kind, normalized or not, half floats and interleaved layouts included.
//!
//! Arithmetic is three.js r187's, in f64, in three's order. An element is read as three's getX does
//! (`Math.max( v / scale, - 1 )` when normalized) and stored as setX does (`Math.round( x * scale )`, then the
//! typed array's own conversion). Status STOCK means "three's JS must run": nothing the caller copies back has
//! been decided yet. No allocation and no mutable statics; src/wasm/data.js hands in every buffer.

use crate::exact::{abs, floor, sqrt};
use crate::host::js_pow;
use core::arch::wasm32::*;

const STOCK: u32 = 1;
const OK: u32 = 0;

/// Math.min / Math.max: wasm's f64.min / f64.max have exactly JavaScript's rules (NaN wins, -0 < +0).
#[inline(always)]
fn jmin(a: f64, b: f64) -> f64 {
    f64x2_extract_lane::<0>(f64x2_min(f64x2_splat(a), f64x2_splat(b)))
}
#[inline(always)]
fn jmax(a: f64, b: f64) -> f64 {
    f64x2_extract_lane::<0>(f64x2_max(f64x2_splat(a), f64x2_splat(b)))
}

/// ToInt32 (also ToUint32 / 16 / 8 after truncation of the result): modulo 2^32, NaN and infinities give 0.
#[inline(always)]
fn to_int32(x: f64) -> i32 {
    if abs(x) < 9.0e18 {
        x as i64 as i32
    } else {
        to_int32_big(x)
    }
}
#[inline(never)]
fn to_int32_big(x: f64) -> i32 {
    let b = x.to_bits();
    let e = ((b >> 52) & 0x7ff) as i32 - 1075; // the value is mantissa * 2^e, and e > 0 here
    if e >= 32 {
        return 0; // a multiple of 2^32, NaN or an infinity
    }
    let m = (((b & 0xF_FFFF_FFFF_FFFF) | 0x10_0000_0000_0000) << e) as i32;
    if (b >> 63) != 0 {
        m.wrapping_neg()
    } else {
        m
    }
}

/// DataUtils.fromHalfFloat for a 16-bit value.
#[inline(always)]
fn from_half(h: u16) -> f64 {
    let sign = ((h as u32) & 0x8000) << 16;
    let e = ((h >> 10) & 31) as u32;
    let m = (h & 0x3ff) as u32;
    if e == 0 {
        let v = m as f64 * (1.0 / 16777216.0); // subnormal: m * 2^-24, exact
        return if sign != 0 { -v } else { v };
    }
    let bits = if e == 31 { 0x7f80_0000 | (m << 13) } else { ((e + 112) << 23) | (m << 13) };
    f32::from_bits(sign | bits) as f64
}

/// DataUtils.toHalfFloat, which truncates. Err for NaN (whose sign and payload three takes from the host) and for
/// values it warns about.
#[inline(always)]
fn to_half(x: f64) -> Result<u16, ()> {
    if !(abs(x) <= 65504.0) {
        return Err(());
    }
    let f = (x as f32).to_bits();
    let sign = ((f >> 16) & 0x8000) as u16;
    let e = ((f >> 23) & 0xff) as i32 - 127;
    let m = f & 0x7f_ffff;
    let v = if e < -27 {
        0
    } else if e < -14 {
        (0x400u32 >> (-e - 14)) + (m >> (-e - 1))
    } else {
        // the clamp above keeps e <= 15
        (((e + 15) as u32) << 10) + (m >> 13)
    };
    Ok(sign | v as u16)
}

// ---- elements ---------------------------------------------------------------------------------

/// One typed-array kind.
trait El: Copy {
    fn get(self) -> f64;
    /// The typed array's own store conversion.
    fn put(x: f64) -> Result<Self, ()>;
}
macro_rules! int_el {
    ($t:ty) => {
        impl El for $t {
            #[inline(always)]
            fn get(self) -> f64 {
                self as f64
            }
            #[inline(always)]
            fn put(x: f64) -> Result<Self, ()> {
                Ok(to_int32(x) as $t)
            }
        }
    };
}
int_el!(i8);
int_el!(u8);
int_el!(i16);
int_el!(u16);
int_el!(i32);
int_el!(u32);
impl El for f32 {
    #[inline(always)]
    fn get(self) -> f64 {
        self as f64
    }
    #[inline(always)]
    fn put(x: f64) -> Result<Self, ()> {
        Ok(x as f32)
    }
}
impl El for f64 {
    #[inline(always)]
    fn get(self) -> f64 {
        self
    }
    #[inline(always)]
    fn put(x: f64) -> Result<Self, ()> {
        Ok(x)
    }
}
#[derive(Clone, Copy)]
#[repr(transparent)]
struct Clamped(u8);
impl El for Clamped {
    #[inline(always)]
    fn get(self) -> f64 {
        self.0 as f64
    }
    #[inline(always)]
    fn put(x: f64) -> Result<Self, ()> {
        // Uint8ClampedArray: NaN is 0, halves round to even
        if !(x > 0.0) {
            return Ok(Clamped(0));
        }
        if x >= 255.0 {
            return Ok(Clamped(255));
        }
        let f = floor(x);
        let d = x - f;
        let i = f as u8;
        Ok(Clamped(if d > 0.5 || (d == 0.5 && i & 1 == 1) { i + 1 } else { i }))
    }
}
#[derive(Clone, Copy)]
#[repr(transparent)]
struct Half(u16);
impl El for Half {
    #[inline(always)]
    fn get(self) -> f64 {
        from_half(self.0)
    }
    #[inline(always)]
    fn put(x: f64) -> Result<Self, ()> {
        to_half(x).map(Half)
    }
}

/// Runs `$body` with the type `$T` for a kind code. The codes are data.js's TYPE.
macro_rules! with_type {
    ($ty:expr, $T:ident => $body:expr) => {
        match $ty {
            0 => { type $T = f32; $body }
            1 => { type $T = f64; $body }
            2 => { type $T = i8; $body }
            3 => { type $T = u8; $body }
            4 => { type $T = Clamped; $body }
            5 => { type $T = i16; $body }
            6 => { type $T = u16; $body }
            7 => { type $T = i32; $body }
            8 => { type $T = u32; $body }
            _ => { type $T = Half; $body }
        }
    };
}

/// An attribute. `ptr`: address of element 0's first component; `stride` in components.
/// `scale` 0: not normalized. Written by data.js (24 bytes).
#[repr(C)]
#[derive(Clone, Copy)]
pub struct Desc {
    ptr: *mut u8,
    ty: u32,
    stride: usize,
    count: usize,
    scale: f64,
}

/// Components a chunk buffer holds: divisible by 1, 2, 3, 4, 6, 8, 12 and 16.
const CAP: usize = 768;
type Buf = [f64; CAP];

// One component at a time, all elements: LLVM leaves a strided loop scalar, which keeps ten kinds of element small.
#[inline(always)]
unsafe fn decode_t<T: El>(d: &Desc, start: usize, n: usize, nc: usize, out: *mut f64) {
    for c in 0..nc {
        let mut p = (d.ptr as *const T).wrapping_add(start * d.stride + c);
        let mut o = out.wrapping_add(c);
        for _ in 0..n {
            *o = (*p).get();
            o = o.wrapping_add(nc);
            p = p.wrapping_add(d.stride);
        }
    }
}

/// `f` over `n` doubles in place, two at a time. An odd `n` also passes the double after the last through `f`:
/// every buffer has room for it (Buf is longer than any chunk of odd size; data.js rounds scratch up to 16 bytes).
#[inline(always)]
unsafe fn pairs(p: *mut f64, n: usize, f: impl Fn(v128) -> v128) {
    let mut i = 0;
    while i < n {
        let q = p.add(i) as *mut v128;
        v128_store(q, f(v128_load(q)));
        i += 2;
    }
}

/// `nc` components of elements start .. start + n, as three's getters read them.
unsafe fn decode(d: &Desc, start: usize, n: usize, nc: usize, out: *mut f64) {
    with_type!(d.ty, T => decode_t::<T>(d, start, n, nc, out));
    if d.scale != 0.0 {
        let (scale, low) = (f64x2_splat(d.scale), f64x2_splat(-1.0));
        pairs(out, n * nc, |v| f64x2_max(f64x2_div(v, scale), low));
    }
}

#[inline(always)]
unsafe fn encode_t<T: El>(d: &Desc, start: usize, n: usize, nc: usize, src: *const f64) -> Result<(), ()> {
    for c in 0..nc {
        let mut p = (d.ptr as *mut T).wrapping_add(start * d.stride + c);
        let mut s = src.wrapping_add(c);
        for _ in 0..n {
            *p = T::put(*s)?;
            s = s.wrapping_add(nc);
            p = p.wrapping_add(d.stride);
        }
    }
    Ok(())
}

/// Stores `src` as three's setters do; a normalized attribute scales and rounds it in place first.
/// Err: a half float three would warn about, or a NaN half.
unsafe fn encode(d: &Desc, start: usize, n: usize, nc: usize, src: *mut f64) -> Result<(), ()> {
    if d.scale != 0.0 {
        // Math.round: halves go towards +Infinity
        let (scale, half, one) = (f64x2_splat(d.scale), f64x2_splat(0.5), f64x2_splat(1.0));
        pairs(src, n * nc, |v| {
            let x = f64x2_mul(v, scale);
            let f = f64x2_floor(x);
            f64x2_add(f, v128_and(f64x2_ge(f64x2_sub(x, f), half), one))
        });
    }
    with_type!(d.ty, T => encode_t::<T>(d, start, n, nc, src))
}

/// `1 / ( length || 1 )`
#[inline(always)]
fn inv_len(x: f64, y: f64, z: f64) -> f64 {
    let l = sqrt(x * x + y * y + z * z);
    1.0 / if l > 0.0 { l } else { 1.0 }
}

// ---- transforms -------------------------------------------------------------------------------

#[inline(always)]
fn skin_weights(v: [f64; 4]) -> [f64; 4] {
    let s = 1.0 / (abs(v[0]) + abs(v[1]) + abs(v[2]) + abs(v[3]));
    if s != f64::INFINITY {
        [v[0] * s, v[1] * s, v[2] * s, v[3] * s]
    } else {
        [1.0, 0.0, 0.0, 0.0]
    }
}

/// op: 0 applyMatrix4, 1 applyMatrix3, 2 applyNormalMatrix, 3 transformDirection, 4 normalizeNormals,
/// 5 applyMatrix3 of two components, 6 normalizeSkinWeights (four components).
#[no_mangle]
pub unsafe extern "C" fn data_apply(d: *const Desc, op: u32, m: *const f64) -> u32 {
    let d = &*d;
    let nc = match op {
        5 => 2,
        6 => 4,
        _ => 3,
    };
    let mut e = [0f64; 16];
    if op < 4 || op == 5 {
        for i in 0..(if op == 0 || op == 3 { 16 } else { 9 }) {
            e[i] = *m.add(i);
        }
    }
    if op == 6 && d.ty == 0 && d.scale == 0.0 {
        // Float32 weights, the usual kind: no detour through the chunk
        let mut p = d.ptr as *mut f32;
        for _ in 0..d.count {
            let mut v = [0f64; 4];
            for c in 0..4 {
                v[c] = *p.add(c) as f64;
            }
            v = skin_weights(v);
            for c in 0..4 {
                *p.add(c) = v[c] as f32;
            }
            p = p.wrapping_add(d.stride);
        }
        return OK;
    }
    let mut buf: Buf = [0.0; CAP];
    let b = buf.as_mut_ptr();
    let step = CAP / nc;
    let mut i = 0;
    while i < d.count {
        let n = if d.count - i < step { d.count - i } else { step };
        decode(d, i, n, nc, b);
        let mut p = b;
        for _ in 0..n {
            let (x, y) = (*p, *p.add(1));
            if op == 5 {
                *p = e[0] * x + e[3] * y + e[6];
                *p.add(1) = e[1] * x + e[4] * y + e[7];
                p = p.add(2);
                continue;
            }
            let z = *p.add(2);
            if op == 6 {
                *(p as *mut [f64; 4]) = skin_weights([x, y, z, *p.add(3)]);
                p = p.add(4);
                continue;
            }
            let (rx, ry, rz);
            match op {
                0 => {
                    let w = 1.0 / (e[3] * x + e[7] * y + e[11] * z + e[15]);
                    rx = (e[0] * x + e[4] * y + e[8] * z + e[12]) * w;
                    ry = (e[1] * x + e[5] * y + e[9] * z + e[13]) * w;
                    rz = (e[2] * x + e[6] * y + e[10] * z + e[14]) * w;
                }
                1 | 2 => {
                    rx = e[0] * x + e[3] * y + e[6] * z;
                    ry = e[1] * x + e[4] * y + e[7] * z;
                    rz = e[2] * x + e[5] * y + e[8] * z;
                }
                3 => {
                    rx = e[0] * x + e[4] * y + e[8] * z;
                    ry = e[1] * x + e[5] * y + e[9] * z;
                    rz = e[2] * x + e[6] * y + e[10] * z;
                }
                _ => {
                    rx = x;
                    ry = y;
                    rz = z;
                }
            }
            let s = if op >= 2 { inv_len(rx, ry, rz) } else { 1.0 };
            if op >= 2 {
                *p = rx * s;
                *p.add(1) = ry * s;
                *p.add(2) = rz * s;
            } else {
                *p = rx;
                *p.add(1) = ry;
                *p.add(2) = rz;
            }
            p = p.add(3);
        }
        if encode(d, i, n, nc, b).is_err() {
            return STOCK;
        }
        i += n;
    }
    OK
}

/// Element by element `dst.setN( i, src.getN( i ) )` over `nc` components (at most 16) and src.count elements.
#[no_mangle]
pub unsafe extern "C" fn data_convert(src: *const Desc, dst: *const Desc, nc: usize) -> u32 {
    let (s, d) = (&*src, &*dst);
    let mut buf: Buf = [0.0; CAP];
    let b = buf.as_mut_ptr();
    let step = CAP / nc;
    let mut i = 0;
    while i < s.count {
        let n = if s.count - i < step { s.count - i } else { step };
        decode(s, i, n, nc, b);
        if encode(d, i, n, nc, b).is_err() {
            return STOCK;
        }
        i += n;
    }
    OK
}

// ---- bounds -----------------------------------------------------------------------------------

struct B3 {
    min: [f64; 3],
    max: [f64; 3],
}

#[inline(never)]
unsafe fn box_of(d: &Desc, b: *mut f64) -> B3 {
    // reading a normalized value (v / scale, not below -1) keeps the order, so the raw values are compared and only
    // the six results converted
    let raw = Desc { scale: 0.0, ..*d };
    let (inf, neg) = (f64x2_splat(f64::INFINITY), f64x2_splat(f64::NEG_INFINITY));
    let (mut lo, mut loz, mut hi, mut hiz) = (inf, inf, neg, neg);
    let mut i = 0;
    while i < d.count {
        let n = if d.count - i < CAP / 3 { d.count - i } else { CAP / 3 };
        decode(&raw, i, n, 3, b);
        for k in 0..n {
            let xy = v128_load(b.add(k * 3) as *const v128);
            let z = v128_load64_splat(b.add(k * 3 + 2) as *const u64);
            lo = f64x2_min(lo, xy);
            hi = f64x2_max(hi, xy);
            loz = f64x2_min(loz, z);
            hiz = f64x2_max(hiz, z);
        }
        i += n;
    }
    if d.scale != 0.0 && d.count > 0 {
        let (scale, low) = (f64x2_splat(d.scale), f64x2_splat(-1.0));
        for v in [&mut lo, &mut loz, &mut hi, &mut hiz] {
            *v = f64x2_max(f64x2_div(*v, scale), low);
        }
    }
    B3 {
        min: [f64x2_extract_lane::<0>(lo), f64x2_extract_lane::<1>(lo), f64x2_extract_lane::<0>(loz)],
        max: [f64x2_extract_lane::<0>(hi), f64x2_extract_lane::<1>(hi), f64x2_extract_lane::<0>(hiz)],
    }
}

#[inline(always)]
fn expand(b: &mut B3, p: [f64; 3]) {
    for c in 0..3 {
        b.min[c] = jmin(b.min[c], p[c]);
        b.max[c] = jmax(b.max[c], p[c]);
    }
}

/// mode 0: Box3.setFromBufferAttribute / setFromArray of descs[ 0 ]; out = min, max.
/// mode 1: BufferGeometry.computeBoundingSphere, descs[ 1 .. ] being the morph targets; out[ 6 .. 10 ] = centre, radius.
#[no_mangle]
pub unsafe extern "C" fn data_bounds(descs: *const Desc, nmorph: usize, relative: u32, mode: u32, out: *mut f64) {
    let mut buf: Buf = [0.0; CAP];
    let mut buf2: Buf = [0.0; CAP];
    let (t, t2) = (buf.as_mut_ptr(), buf2.as_mut_ptr());
    let pos = &*descs;
    let mut b = box_of(pos, t);
    for m in 1..=nmorph {
        let mb = box_of(&*descs.add(m), t);
        if relative != 0 {
            let v = [b.min[0] + mb.min[0], b.min[1] + mb.min[1], b.min[2] + mb.min[2]];
            expand(&mut b, v);
            let v = [b.max[0] + mb.max[0], b.max[1] + mb.max[1], b.max[2] + mb.max[2]];
            expand(&mut b, v);
        } else {
            expand(&mut b, mb.min);
            expand(&mut b, mb.max);
        }
    }
    for c in 0..3 {
        *out.add(c) = b.min[c];
        *out.add(3 + c) = b.max[c];
    }
    if mode == 0 {
        return;
    }
    let empty = b.max[0] < b.min[0] || b.max[1] < b.min[1] || b.max[2] < b.min[2];
    let mut ctr = [0.0; 3];
    if !empty {
        for c in 0..3 {
            ctr[c] = (b.min[c] + b.max[c]) * 0.5;
        }
    }
    let mut r = 0.0;
    for m in 0..=nmorph {
        let d = &*descs.add(m);
        let add = m > 0 && relative != 0;
        let mut i = 0;
        while i < d.count {
            let n = if d.count - i < CAP / 3 { d.count - i } else { CAP / 3 };
            decode(d, i, n, 3, t);
            if add {
                decode(pos, i, n, 3, t2);
                for k in 0..n * 3 {
                    *t.add(k) += *t2.add(k);
                }
            }
            for k in 0..n {
                let (dx, dy, dz) = (ctr[0] - *t.add(k * 3), ctr[1] - *t.add(k * 3 + 1), ctr[2] - *t.add(k * 3 + 2));
                r = jmax(r, dx * dx + dy * dy + dz * dz);
            }
            i += n;
        }
    }
    for c in 0..3 {
        *out.add(6 + c) = ctr[c];
    }
    *out.add(9) = sqrt(r);
}

// ---- normals, tangents ------------------------------------------------------------------------

#[inline(always)]
unsafe fn at3(p: *const f64, i: usize) -> (f64, f64, f64) {
    let p = p.add(i * 3);
    (*p, *p.add(1), *p.add(2))
}

unsafe fn over(idx: *const u32, ni: usize, nv: usize) -> bool {
    let mut m = 0;
    for i in 0..ni {
        let v = *idx.add(i);
        if v > m {
            m = v;
        }
    }
    ni > 0 && m as usize >= nv
}

/// BufferGeometry.computeVertexNormals without the closing normalizeNormals (data_apply op 4). `idx` null: triangle
/// soup. `scratch`: 3 doubles per vertex. Every sum goes through the normal attribute's own type, as three's does.
#[no_mangle]
pub unsafe extern "C" fn data_normals(pos: *const Desc, idx: *const u32, ni: usize, nor: *const Desc, scratch: *mut f64) -> u32 {
    let (p, nd) = (&*pos, &*nor);
    let nv = p.count;
    if !idx.is_null() && over(idx, ni, nv) {
        return STOCK;
    }
    decode(p, 0, nv, 3, scratch);
    let mut zero = [0f64; 4];
    for i in 0..nv {
        let _ = encode(nd, i, 1, 3, zero.as_mut_ptr());
    }
    let plain = nd.ty == 0 && nd.scale == 0.0;
    let n = if idx.is_null() { nv } else { ni };
    let mut i = 0;
    while i + 2 < n {
        let t = if idx.is_null() {
            [i, i + 1, i + 2]
        } else {
            [*idx.add(i) as usize, *idx.add(i + 1) as usize, *idx.add(i + 2) as usize]
        };
        i += 3;
        let (ax, ay, az) = at3(scratch, t[0]);
        let (bx, by, bz) = at3(scratch, t[1]);
        let (cx, cy, cz) = at3(scratch, t[2]);
        let (cbx, cby, cbz) = (cx - bx, cy - by, cz - bz);
        let (abx, aby, abz) = (ax - bx, ay - by, az - bz);
        let f = [cby * abz - cbz * aby, cbz * abx - cbx * abz, cbx * aby - cby * abx, 0.0];
        // three reads all three normals before it writes any: it matters when two indices coincide
        let mut v = [[0f64; 4]; 3];
        if plain {
            let base = nd.ptr as *mut f32;
            if !idx.is_null() {
                for k in 0..3 {
                    let q = base.add(t[k] * nd.stride);
                    v[k] = [*q as f64, *q.add(1) as f64, *q.add(2) as f64, 0.0];
                }
                for k in 0..3 {
                    let q = base.add(t[k] * nd.stride);
                    *q = (v[k][0] + f[0]) as f32;
                    *q.add(1) = (v[k][1] + f[1]) as f32;
                    *q.add(2) = (v[k][2] + f[2]) as f32;
                }
            } else {
                for k in 0..3 {
                    let q = base.add(t[k] * nd.stride);
                    *q = f[0] as f32;
                    *q.add(1) = f[1] as f32;
                    *q.add(2) = f[2] as f32;
                }
            }
            continue;
        }
        if !idx.is_null() {
            for k in 0..3 {
                decode(nd, t[k], 1, 3, v[k].as_mut_ptr());
            }
            for k in 0..3 {
                for c in 0..3 {
                    v[k][c] += f[c];
                }
            }
        } else {
            v = [f, f, f];
        }
        for k in 0..3 {
            if encode(nd, t[k], 1, 3, v[k].as_mut_ptr()).is_err() {
                return STOCK;
            }
        }
    }
    OK
}

/// BufferGeometry.computeTangents. `descs`: position, normal, uv, tangent. `groups`: (start, count) pairs.
/// `scratch`: 14 doubles per vertex (position 3, uv 2, tan1 3, tan2 3, normal 3), `used`: a byte per vertex.
#[no_mangle]
pub unsafe extern "C" fn data_tangents(descs: *const Desc, idx: *const u32, ni: usize, groups: *const u32, ngroups: usize, scratch: *mut f64, used: *mut u8) -> u32 {
    let nv = (*descs).count;
    if over(idx, ni, nv) {
        return STOCK;
    }
    let (pos, uv, tan, nor) = (scratch, scratch.add(nv * 3), scratch.add(nv * 5), scratch.add(nv * 11));
    decode(&*descs, 0, nv, 3, pos);
    decode(&*descs.add(1), 0, nv, 3, nor);
    decode(&*descs.add(2), 0, nv, 2, uv);
    core::ptr::write_bytes(tan, 0, nv * 6);
    core::ptr::write_bytes(used, 0, nv);
    for g in 0..ngroups {
        let mut j = *groups.add(g * 2) as usize;
        let end = j + *groups.add(g * 2 + 1) as usize;
        while j < end {
            let t = [*idx.add(j) as usize, *idx.add(j + 1) as usize, *idx.add(j + 2) as usize];
            j += 3;
            for v in t {
                *used.add(v) = 1;
            }
            let (ax, ay, az) = at3(pos, t[0]);
            let (mut bx, mut by, mut bz) = at3(pos, t[1]);
            let (mut cx, mut cy, mut cz) = at3(pos, t[2]);
            let (uax, uay) = (*uv.add(t[0] * 2), *uv.add(t[0] * 2 + 1));
            let (ubx, uby) = (*uv.add(t[1] * 2) - uax, *uv.add(t[1] * 2 + 1) - uay);
            let (ucx, ucy) = (*uv.add(t[2] * 2) - uax, *uv.add(t[2] * 2 + 1) - uay);
            bx -= ax;
            by -= ay;
            bz -= az;
            cx -= ax;
            cy -= ay;
            cz -= az;
            let r = 1.0 / (ubx * ucy - ucx * uby);
            if !(r - r == 0.0) {
                continue; // ! isFinite( r )
            }
            let (nuby, nucx) = (-uby, -ucx);
            let s = [
                (bx * ucy + cx * nuby) * r,
                (by * ucy + cy * nuby) * r,
                (bz * ucy + cz * nuby) * r,
                (cx * ubx + bx * nucx) * r,
                (cy * ubx + by * nucx) * r,
                (cz * ubx + bz * nucx) * r,
            ];
            for v in t {
                let q = tan.add(v * 6);
                for c in 0..6 {
                    *q.add(c) += s[c];
                }
            }
        }
    }
    let out = &*descs.add(3);
    for v in 0..nv {
        if *used.add(v) == 0 {
            continue;
        }
        let (nx, ny, nz) = at3(nor, v);
        let t = tan.add(v * 6);
        let (tx, ty, tz) = (*t, *t.add(1), *t.add(2));
        let d = nx * tx + ny * ty + nz * tz;
        let (x, y, z) = (tx - nx * d, ty - ny * d, tz - nz * d);
        let s = inv_len(x, y, z);
        let test = (ny * tz - nz * ty) * *t.add(3) + (nz * tx - nx * tz) * *t.add(4) + (nx * ty - ny * tx) * *t.add(5);
        let mut r = [x * s, y * s, z * s, if test < 0.0 { -1.0 } else { 1.0 }];
        if encode(out, v, 1, 4, r.as_mut_ptr()).is_err() {
            return STOCK;
        }
    }
    OK
}

// ---- byte copies ------------------------------------------------------------------------------

/// `dst[ i ] = src[ idx[ i ] ]` for items of `item` bytes that lie `stride` bytes apart. idx null: every item in turn.
/// kind: 2 Uint16, 4 Uint32.
#[no_mangle]
pub unsafe extern "C" fn data_pick(src: *const u8, stride: usize, item: usize, idx: *const u8, kind: u32, n: usize, dst: *mut u8) {
    #[inline(always)]
    unsafe fn run(src: *const u8, stride: usize, item: usize, n: usize, dst: *mut u8, at: impl Fn(usize) -> usize) {
        for i in 0..n {
            let (s, d) = (src.add(at(i) * stride), dst.add(i * item));
            let mut c = 0;
            while c + 4 <= item {
                (d.add(c) as *mut u32).write_unaligned((s.add(c) as *const u32).read_unaligned());
                c += 4;
            }
            while c < item {
                *d.add(c) = *s.add(c);
                c += 1;
            }
        }
    }
    if idx.is_null() {
        run(src, stride, item, n, dst, |i| i)
    } else if kind == 2 {
        run(src, stride, item, n, dst, |i| unsafe { *(idx as *const u16).add(i) as usize })
    } else {
        run(src, stride, item, n, dst, |i| unsafe { *(idx as *const u32).add(i) as usize })
    }
}

// ---- WebGLMorphtargets, WebGLGeometries -------------------------------------------------------

/// One layer of the morph target texture. `descs`: position, then normal and colour as `kinds` says (1 position,
/// 2 position and normal, 3 all three; a missing normal has count 0). `rows` floats per vertex; `alpha`: read the colour's w.
#[no_mangle]
pub unsafe extern "C" fn data_morph(descs: *const Desc, kinds: usize, alpha: u32, rows: usize, out: *mut f32) {
    let count = (*descs).count;
    let mut buf: Buf = [0.0; CAP];
    let b = buf.as_mut_ptr();
    for k in 0..kinds {
        let d = &*descs.add(k);
        if d.count == 0 {
            continue;
        }
        let nc = if k == 2 && alpha != 0 { 4 } else { 3 };
        let last = if k == 2 { 1.0 } else { 0.0 };
        let step = CAP / nc;
        let mut i = 0;
        while i < count {
            let n = if count - i < step { count - i } else { step };
            decode(d, i, n, nc, b);
            for j in 0..n {
                let (s, o) = (b.add(j * nc), out.add((i + j) * rows + k * 4));
                *o = *s as f32;
                *o.add(1) = *s.add(1) as f32;
                *o.add(2) = *s.add(2) as f32;
                *o.add(3) = if nc == 4 { *s.add(3) as f32 } else { last };
            }
            i += n;
        }
    }
}

/// Wireframe line indices of `tris` triangles, from u32 vertex indices, or (src null) of start, start + 1, ...
#[no_mangle]
pub unsafe extern "C" fn data_wireframe(src: *const u32, start: u32, tris: usize, out: *mut u8, out_kind: u32) {
    for t in 0..tris {
        let s = start + t as u32 * 3;
        let [a, b, c] = if src.is_null() { [s, s + 1, s + 2] } else { *(src as *const [u32; 3]).add(t) };
        if out_kind == 2 {
            *(out as *mut [u16; 6]).add(t) = [a as u16, b as u16, b as u16, c as u16, c as u16, a as u16];
        } else {
            *(out as *mut [u32; 6]).add(t) = [a, b, b, c, c, a];
        }
    }
}

/// Line.computeLineDistances (segments 0) and LineSegments.computeLineDistances (segments 1, even count).
#[no_mangle]
pub unsafe extern "C" fn data_line(d: *const Desc, segments: u32, out: *mut f32) {
    let d = &*d;
    let mut buf: Buf = [0.0; CAP];
    let b = buf.as_mut_ptr();
    let mut prev = (0.0, 0.0, 0.0);
    let mut sum = 0.0;
    let mut i = 0;
    while i < d.count {
        let n = if d.count - i < CAP / 3 { d.count - i } else { CAP / 3 };
        decode(d, i, n, 3, b);
        for k in 0..n {
            let v = at3(b, k);
            let at = i + k;
            if at > 0 && (segments == 0 || at & 1 == 1) {
                let (dx, dy, dz) = (prev.0 - v.0, prev.1 - v.1, prev.2 - v.2);
                sum += sqrt(dx * dx + dy * dy + dz * dz);
            }
            *out.add(at) = sum as f32;
            prev = v;
        }
        i += n;
    }
}

// ---- images -----------------------------------------------------------------------------------

/// ColorManagement's SRGBToLinear.
#[inline(always)]
unsafe fn srgb_to_linear(c: f64) -> f64 {
    if c < 0.04045 {
        c * 0.0773993808
    } else {
        js_pow(c * 0.9478672986 + 0.0521327014, 2.4)
    }
}

/// The 256 results of ImageUtils.sRGBToLinear for 8-bit data. canvas: ImageData's clamped, rounded store; else Math.floor.
#[no_mangle]
pub unsafe extern "C" fn data_srgb_table(canvas: u32, out: *mut u8) {
    for i in 0..256 {
        let v = srgb_to_linear(i as f64 / 255.0) * 255.0;
        *out.add(i) = if canvas != 0 { Clamped::put(v).unwrap_or(Clamped(0)).0 } else { floor(v) as u8 };
    }
}
#[no_mangle]
pub unsafe extern "C" fn data_map8(table: *const u8, p: *mut u8, n: usize) {
    for i in 0..n {
        *p.add(i) = *table.add(*p.add(i) as usize);
    }
}
/// The same for any other typed array: `data[ i ] = SRGBToLinear( data[ i ] )` in place. `d` has stride 1.
#[no_mangle]
pub unsafe extern "C" fn data_srgb(d: *const Desc) {
    let d = &*d;
    let mut buf: Buf = [0.0; CAP];
    let b = buf.as_mut_ptr();
    let mut i = 0;
    while i < d.count {
        let n = if d.count - i < CAP { d.count - i } else { CAP };
        decode(d, i, n, 1, b);
        for k in 0..n {
            *b.add(k) = srgb_to_linear(*b.add(k));
        }
        let _ = encode(d, i, n, 1, b); // never a half float: Uint16Array means its integers here
        i += n;
    }
}

/// `DataUtils.toHalfFloat` over an array. STOCK for NaN or an out-of-range value.
#[no_mangle]
pub unsafe extern "C" fn data_to_half(p: *const f64, n: usize, out: *mut u16) -> u32 {
    for i in 0..n {
        match to_half(*p.add(i)) {
            Ok(v) => *out.add(i) = v,
            Err(()) => return STOCK,
        }
    }
    OK
}

/// HDRLoader: `2 ^ ( e - 128 ) / 255` for the 256 exponents.
#[no_mangle]
pub unsafe extern "C" fn data_rgbe_table(out: *mut f64) {
    for e in 0..256 {
        *out.add(e) = js_pow(2.0, e as f64 - 128.0) / 255.0;
    }
}
/// HDRLoader: RGBE bytes to RGBA half floats (half 1) or floats.
#[no_mangle]
pub unsafe extern "C" fn data_rgbe(table: *const f64, src: *const u8, n: usize, half: u32, out: *mut u8) {
    for i in 0..n {
        let s = src.add(i * 4);
        let scale = *table.add(*s.add(3) as usize);
        if half != 0 {
            let o = (out as *mut u16).add(i * 4);
            for c in 0..3 {
                // finite and never above 65504: to_half cannot refuse
                *o.add(c) = to_half(jmin(*s.add(c) as f64 * scale, 65504.0)).unwrap_or(0);
            }
            *o.add(3) = 0x3c00;
        } else {
            let o = (out as *mut f32).add(i * 4);
            for c in 0..3 {
                *o.add(c) = (*s.add(c) as f64 * scale) as f32;
            }
            *o.add(3) = 1.0;
        }
    }
}

/// UltraHDRLoader, tables. p: gainMapMin, gainMapMax, invGamma, weightFactor. out[ 0 .. 256 ]: the boost for each
/// gain-map byte; out[ 256 .. 1280 ]: the loader's SRGB_TO_LINEAR.
#[no_mangle]
pub unsafe extern "C" fn data_gain_table(p: *const f64, gamma_one: u32, out: *mut f64) {
    let (lo, hi, inv, weight) = (*p, *p.add(1), *p.add(2), *p.add(3));
    for i in 0..256 {
        let g = i as f64 * 0.00392156862745098;
        let rec = if gamma_one != 0 { g } else { js_pow(g, inv) };
        let boost = lo + (hi - lo) * rec;
        *out.add(i) = if boost * weight == 0.0 { 1.0 } else { js_pow(2.0, boost * weight) };
    }
    for i in 0..1024 {
        *out.add(256 + i) = js_pow(i as f64 * 0.003717127 + 0.0521327014, 2.4);
    }
}
/// UltraHDRLoader: `n` RGBA pixels of SDR image and gain map to linear HDR; the output's alpha is left alone. STOCK on NaN.
#[no_mangle]
pub unsafe extern "C" fn data_gain(table: *const f64, sdr: *const u8, gain: *const u8, n: usize, off_sdr: f64, off_hdr: f64, half: u32, out: *mut u8) -> u32 {
    for i in 0..n * 4 {
        if i & 3 == 3 {
            continue;
        }
        let v = (*sdr.add(i) as f64 + off_sdr) * *table.add(*gain.add(i) as usize) - off_hdr;
        let lin = if v < 10.31475 {
            v * 0.000303527
        } else if v < 1024.0 {
            *table.add(256 + v as usize)
        } else {
            js_pow(v * 0.003717127 + 0.0521327014, 2.4)
        };
        let lin = jmin(jmax(lin, 0.0), 65504.0);
        if half != 0 {
            match to_half(lin) {
                Ok(h) => *(out as *mut u16).add(i) = h,
                Err(()) => return STOCK,
            }
        } else {
            *(out as *mut f32).add(i) = lin as f32;
        }
    }
    OK
}

/// LightProbeGenerator: the 256 linear values of an 8-bit channel.
#[no_mangle]
pub unsafe extern "C" fn data_probe_table(srgb: u32, out: *mut f64) {
    for i in 0..256 {
        let c = i as f64 / 255.0;
        *out.add(i) = if srgb != 0 { srgb_to_linear(c) } else { c };
    }
}
/// LightProbeGenerator: projects `n` RGBA pixels of cube face `face`, beginning with pixel `first` of a face `width`
/// wide, onto the nine spherical harmonics. ty: 3 bytes (through `table`), 0 floats, 9 half floats. flip 0: fromCubeTexture;
/// 1 or -1: fromCubeRenderTarget's sign. acc: total weight, then 9 x RGB.
#[no_mangle]
pub unsafe extern "C" fn data_probe(p: *const u8, ty: u32, first: usize, n: usize, width: usize, face: u32, flip: f64, srgb: u32, table: *const f64, acc: *mut f64) {
    let pixel = 2.0 / width as f64;
    let mut total = *acc;
    let mut sh = [0f64; 27];
    for i in 0..27 {
        sh[i] = *acc.add(1 + i);
    }
    for i in 0..n {
        let mut rgb = [0f64; 3];
        for c in 0..3 {
            let k = i * 4 + c;
            rgb[c] = if ty == 3 {
                *table.add(*p.add(k) as usize)
            } else {
                let v = if ty == 0 { *(p as *const f32).add(k) as f64 } else { from_half(*(p as *const u16).add(k)) };
                if srgb != 0 {
                    srgb_to_linear(v)
                } else {
                    v
                }
            };
        }
        let at = first + i;
        let u = ((at % width) as f64 + 0.5) * pixel;
        let row = 1.0 - ((at / width) as f64 + 0.5) * pixel;
        let (x, y, z);
        if flip == 0.0 {
            let col = -1.0 + u;
            (x, y, z) = match face {
                0 => (-1.0, row, -col),
                1 => (1.0, row, col),
                2 => (-col, 1.0, -row),
                3 => (-col, -1.0, row),
                4 => (-col, row, 1.0),
                _ => (col, row, -1.0),
            };
        } else {
            let col = (1.0 - u) * flip;
            (x, y, z) = match face {
                0 => (-1.0 * flip, row, col * flip),
                1 => (1.0 * flip, row, -col * flip),
                2 => (col, 1.0, -row),
                3 => (col, -1.0, row),
                4 => (col, row, 1.0),
                _ => (-col, row, -1.0),
            };
        }
        let len2 = x * x + y * y + z * z;
        let weight = 4.0 / (sqrt(len2) * len2);
        total += weight;
        let s = inv_len(x, y, z);
        let (x, y, z) = (x * s, y * s, z * s);
        let basis = [
            0.282095,
            0.488603 * y,
            0.488603 * z,
            0.488603 * x,
            1.092548 * x * y,
            1.092548 * y * z,
            0.315392 * (3.0 * z * z - 1.0),
            1.092548 * x * z,
            0.546274 * (x * x - y * y),
        ];
        for j in 0..9 {
            for c in 0..3 {
                sh[j * 3 + c] += basis[j] * rgb[c] * weight;
            }
        }
    }
    *acc = total;
    for i in 0..27 {
        *acc.add(1 + i) = sh[i];
    }
}
