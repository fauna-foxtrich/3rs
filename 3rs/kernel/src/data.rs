//! 3rs organ `data`: the renderer's and utilities' loops over whole arrays that organ
//! `geom` leaves to JavaScript. geom handles plain Float32 attributes; everything here reads and writes attributes
//! through a descriptor, so any typed-array kind, Float16Array included, normalized or not, and interleaved layouts included.
//!
//! Arithmetic is three.js r188's, in f64, in three's order. An element is read as three's getX does
//! (`Math.max( v / scale, - 1 )` when normalized) and stored as setX does (`Math.round( x * scale )`, then the
//! typed array's own conversion). Status STOCK means "three's JS must run": nothing the caller copies back has
//! been decided yet. No allocation and no mutable statics; src/wasm/data.js hands in every buffer.

use crate::exact::{abs, floor, sqrt};
use crate::num::*;
use core::arch::wasm32::*;

const STOCK: u32 = 1;
const OK: u32 = 0;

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

// ---- elements ---------------------------------------------------------------------------------

/// One typed-array kind.
trait El: Copy {
    fn get(self) -> f64;
    /// The typed array's own store conversion.
    fn put(x: f64) -> Self;
}
macro_rules! int_el {
    ($t:ty) => {
        impl El for $t {
            #[inline(always)]
            fn get(self) -> f64 {
                self as f64
            }
            #[inline(always)]
            fn put(x: f64) -> Self {
                to_int32(x) as $t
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
    fn put(x: f64) -> Self {
        x as f32
    }
}
impl El for f64 {
    #[inline(always)]
    fn get(self) -> f64 {
        self
    }
    #[inline(always)]
    fn put(x: f64) -> Self {
        x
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
    fn put(x: f64) -> Self {
        // Uint8ClampedArray: NaN is 0, halves round to even
        if !(x > 0.0) {
            return Clamped(0);
        }
        if x >= 255.0 {
            return Clamped(255);
        }
        let f = floor(x);
        let d = x - f;
        let i = f as u8;
        Clamped(if d > 0.5 || (d == 0.5 && i & 1 == 1) { i + 1 } else { i })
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
    fn put(x: f64) -> Self {
        // the nearest half, of two the even one; not DataUtils.toHalfFloat, which truncates
        let b = x.to_bits();
        let (sign, b) = ((b >> 48) as u16 & 0x8000, b & 0x7FFF_FFFF_FFFF_FFFF);
        let a = f64::from_bits(b);
        Half(if a < 6.103515625e-5 {
            sign | f64x2_extract_lane::<0>(f64x2_nearest(f64x2_splat(a * 16777216.0))) as u16 // subnormal, or up to the least normal one
        } else if a < 65520.0 {
            let b = b - (1008 << 52);
            sign | ((b + 0x1FF_FFFF_FFFF + (b >> 42 & 1)) >> 42) as u16
        } else {
            sign | if a >= 65520.0 { 0x7C00 } else { 0x7E00 }
        })
    }
}

/// Runs `$body` with the type `$T` for a type code (see `kind`).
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
/// `scale` 0: not normalized.
#[derive(Clone, Copy)]
pub struct Desc {
    ptr: *mut u8,
    ty: u32,
    stride: usize,
    count: usize,
    scale: f64,
}

/// What data.js hands over, all numbers as doubles: `n` lanes of seven (address of the array, type, stride, offset, count,
/// scale, length of the array), then `ne` numbers of the operation's own. Nothing in it has been checked.
#[derive(Clone, Copy)]
struct Args {
    at: *const f64,
    n: usize,
    ne: usize,
}

const SIZE: [u8; 10] = [4, 8, 1, 1, 1, 2, 2, 4, 4, 2];

/// The type code of a lane, from what data.js gives: ten times the length of the typed array's name plus its element size.
fn kind(x: f64) -> Result<usize, ()> {
    Ok(match int(x)? {
        124 => 0, // Float32Array
        128 => 1, // Float64Array
        91 => 2,  // Int8Array
        101 => 3, // Uint8Array
        171 => 4, // Uint8ClampedArray
        102 => 5, // Int16Array
        112 => 6, // Uint16Array
        104 => 7, // Int32Array
        114 => 8, // Uint32Array
        122 => 9, // Float16Array
        _ => return Err(()),
    })
}

/// A non-negative integer below 2^31.
#[inline(always)]
fn int(x: f64) -> Result<usize, ()> {
    if x >= 0.0 && x < 2147483648.0 && floor(x) == x {
        Ok(x as usize)
    } else {
        Err(())
    }
}

impl Args {
    unsafe fn extra(&self, i: usize) -> f64 {
        *self.at.add(self.n * 7 + i)
    }
    /// Lane `i`, whose first `nc` components an operation touches. Err: three would read or write past the array, or the
    /// numbers make no sense, or the attribute's normalization is not its array's (three throws there, or gives NaN).
    #[inline(never)]
    unsafe fn lane(&self, i: usize, nc: usize) -> Result<Desc, ()> {
        if i >= self.n {
            return Err(());
        }
        let p = self.at.add(i * 7);
        let (ty, stride, offset, count, mut scale) = (kind(*p.add(1))?, int(*p.add(2))?, int(*p.add(3))?, int(*p.add(4))?, *p.add(5));
        if (ty == 0 || ty == 9) && scale == -1.0 {
            scale = 0.0; // a normalized Float32Array or Float16Array: three has no scale for it and returns the value
        }
        if stride < nc || !(scale == 0.0 || (scale > 0.0 && ty >= 2 && ty < 9)) {
            return Err(());
        }
        if count > 0 && offset as f64 + (count - 1) as f64 * stride as f64 + nc as f64 > *p.add(6) {
            return Err(());
        }
        Ok(Desc { ptr: (*p as usize + offset * SIZE[ty] as usize) as *mut u8, ty: ty as u32, stride, count, scale })
    }
    /// Can lane `w` be written while lane `i` is read, with both held as they were at the start? (`nw`, `nr`: components.)
    /// Yes if they are different arrays or separate columns of one.
    unsafe fn apart(&self, w: usize, nw: usize, i: usize, nr: usize) -> bool {
        let (p, q) = (self.at.add(w * 7), self.at.add(i * 7));
        let (s, a, b, nw, nr) = (*p.add(2), *p.add(3), *q.add(3), nw as f64, nr as f64);
        *p != *q || (s == *q.add(2) && a + nw <= s && b + nr <= s && (a + nw <= b || b + nr <= a))
    }
    /// An index attribute (Uint8, Uint8Clamped, Uint16, Uint32, plain) as u32 at `out`; the number of indices.
    unsafe fn index(&self, i: usize, out: *mut u32) -> Result<usize, ()> {
        let d = self.lane(i, 1)?;
        if d.scale != 0.0 {
            return Err(());
        }
        macro_rules! copy {
            ($t:ty) => {{
                let p = d.ptr as *const $t;
                for k in 0..d.count {
                    *out.add(k) = *p.add(k * d.stride) as u32;
                }
            }};
        }
        match d.ty {
            3 | 4 => copy!(u8),
            6 => copy!(u16),
            8 => copy!(u32),
            _ => return Err(()),
        }
        Ok(d.count)
    }
}

/// The one entry. `op`: data.js's constants. `out`: the scratch data.js reckoned for the operation. 0: done, what it wrote
/// may be copied back. 1: three's own loop must run.
#[no_mangle]
pub unsafe extern "C" fn data_run(op: u32, at: *const f64, n: usize, ne: usize, out: *mut f64) -> u32 {
    match dispatch(op, Args { at, n, ne }, out) {
        Ok(()) => OK,
        Err(()) => STOCK,
    }
}

#[inline(always)]
unsafe fn dispatch(op: u32, a: Args, out: *mut f64) -> Result<(), ()> {
    let done = |status: u32| if status == OK { Ok(()) } else { Err(()) };
    match op {
        0..=4 => {
            if a.ne < (if op == 4 { 0 } else if op == 0 || op == 3 { 16 } else { 9 }) {
                return Err(()); // three reads undefined there
            }
            let d = a.lane(0, 3)?;
            data_apply(&d, op, at_extra(&a));
            Ok(())
        }
        5 | 14 => {
            // extra: none, or what the block before left at `out`: centre, radius, box, square of the radius
            let d = a.lane(0, 3)?;
            if a.ne == 0 {
                for c in 0..3 {
                    *out.add(4 + c) = f64::INFINITY;
                    *out.add(7 + c) = f64::NEG_INFINITY;
                }
                *out.add(10) = 0.0;
            } else {
                for c in 0..11 {
                    *out.add(c) = a.extra(c);
                }
            }
            let mut buf: Buf = [0.0; CAP];
            let b = &mut *(out.add(4) as *mut B3);
            if op == 5 {
                let mb = box_of(&d, buf.as_mut_ptr());
                for c in 0..3 {
                    b.min[c] = jmin(b.min[c], mb.min[c]);
                    b.max[c] = jmax(b.max[c], mb.max[c]);
                }
            } else {
                let ctr = centre(b);
                let r = far(&d, None, ctr, *out.add(10), buf.as_mut_ptr(), core::ptr::null_mut());
                sphere_out(ctr, r, out);
                *out.add(10) = r;
            }
            Ok(())
        }
        6 => data_bounds(&a, out),
        7 => {
            let (p, n) = (a.lane(0, 3)?, a.lane(1, 3)?);
            if n.count != p.count || !a.apart(1, 3, 0, 3) {
                return Err(());
            }
            let mut idx = core::ptr::null_mut();
            let mut ni = p.count;
            if a.n > 2 {
                idx = out.add(p.count * 3 + 1) as *mut u32;
                ni = a.index(2, idx)?;
            }
            if ni % 3 != 0 {
                return Err(());
            }
            done(data_normals(&p, idx, ni, &n, out))?;
            if a.extra(0) != 0.0 {
                data_apply(&n, 4, core::ptr::null());
            }
            Ok(())
        }
        8 => {
            let d = [a.lane(0, 3)?, a.lane(1, 3)?, a.lane(2, 2)?, a.lane(3, 4)?];
            let nv = d[0].count;
            if d[1].count < nv || d[2].count < nv || d[3].count != nv || !a.apart(3, 4, 0, 3) || !a.apart(3, 4, 1, 3) || !a.apart(3, 4, 2, 2) {
                return Err(());
            }
            let idx = out.add(nv * 14 + 1) as *mut u32;
            let ni = a.index(4, idx)?;
            let whole = [0.0, ni as f64];
            let (groups, ng) = if a.ne == 0 { (whole.as_ptr(), 1) } else { (at_extra(&a), a.ne / 2) };
            for g in 0..ng {
                let (start, end) = (*groups.add(g * 2), *groups.add(g * 2 + 1));
                if end > start && int(start)? + (int(end)? - int(start)? + 2) / 3 * 3 > ni {
                    return Err(()); // the last triangle runs past the index
                }
            }
            done(data_tangents(d.as_ptr(), idx, ni, groups, ng, out, idx.add(ni) as *mut u8))
        }
        9 => {
            let d = a.lane(0, 3)?;
            let segments = a.extra(0) != 0.0;
            if d.count == 0 || (segments && d.count % 2 != 0) {
                return Err(());
            }
            data_line(&d, segments as u32, out as *mut f32);
            Ok(())
        }
        10 => {
            let item = int(a.extra(0))?;
            let d = a.lane(0, item)?;
            if item == 0 {
                return Err(());
            }
            let size = SIZE[d.ty as usize] as usize;
            let (mut idx, mut n, mut kind) = (core::ptr::null(), d.count, 0);
            if a.n > 1 {
                let i = a.lane(1, 1)?;
                if i.ty != 6 && i.ty != 8 {
                    return Err(());
                }
                idx = i.ptr as *const u8;
                n = i.count;
                kind = SIZE[i.ty as usize] as u32;
                let mut m = 0;
                for k in 0..n {
                    let v = if kind == 2 { *(idx as *const u16).add(k) as u32 } else { *(idx as *const u32).add(k) };
                    m = if v > m { v } else { m };
                }
                if n > 0 && m as usize >= d.count {
                    return Err(());
                }
            }
            data_pick(d.ptr, d.stride * size, item * size, idx, kind, n, out as *mut u8, item * size);
            Ok(())
        }
        11 => {
            // extra: floats per vertex, is there a normal, components of the colour
            let rows = int(a.extra(0))?;
            let (normal, nc) = (a.extra(1) != 0.0, a.extra(2) as usize);
            let p = a.lane(0, 3)?;
            for v in 0..p.count * rows {
                *(out as *mut f32).add(v) = 0.0;
            }
            data_morph(&p, p.count, 0, 3, 0.0, rows, out as *mut f32);
            for i in 1..a.n {
                let color = !(normal && i == 1);
                let nc = if color { nc } else { 3 };
                let d = a.lane(i, nc)?;
                if d.count < p.count {
                    return Err(());
                }
                data_morph(&d, p.count, if color { 8 } else { 4 }, nc, if color { 1.0 } else { 0.0 }, rows, out as *mut f32);
            }
            Ok(())
        }
        12 => {
            let d = a.lane(0, 1)?;
            let (tris, mut src) = (d.count, (core::ptr::null(), 0));
            if a.n > 1 {
                let s = a.lane(1, 3)?;
                if s.count != tris || (s.ty != 3 && s.ty != 6 && s.ty != 8) {
                    return Err(()); // three stores undefined for a missing corner
                }
                src = (s.ptr as *const u8, SIZE[s.ty as usize]);
            }
            data_wireframe(src.0, src.1, int(a.extra(0))?, tris, d.ptr, SIZE[d.ty as usize]);
            Ok(())
        }
        _ => {
            // extra: components
            let nc = int(a.extra(0))?;
            if nc == 0 || nc > 16 {
                return Err(());
            }
            let (s, d) = (a.lane(0, nc)?, a.lane(1, nc)?);
            if d.count != s.count {
                return Err(());
            }
            if s.ty == d.ty && s.scale == 0.0 && d.scale == 0.0 {
                let size = SIZE[s.ty as usize] as usize; // the same number comes out as went in
                data_pick(s.ptr, s.stride * size, nc * size, core::ptr::null(), 0, s.count, d.ptr, d.stride * size);
                return Ok(());
            }
            data_convert(&s, &d, nc);
            Ok(())
        }
    }
}
unsafe fn at_extra(a: &Args) -> *const f64 {
    a.at.add(a.n * 7)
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
/// every buffer has room for it (Buf is longer than any chunk of odd size; data.js asks for 8 bytes more).
#[inline(always)]
unsafe fn pairs(p: *mut f64, n: usize, f: impl Fn(v128) -> v128) {
    let mut i = 0;
    while i < n {
        let q = p.add(i) as *mut v128;
        v128_store(q, f(v128_load(q)));
        i += 2;
    }
}

/// The first three floats at `p`, or (H) half floats, the fourth 0.
#[inline(always)]
unsafe fn load3<const H: bool>(p: *const u8) -> v128 {
    if H {
        let h = u32x4_extend_low_u16x8(v128_load16_lane::<2>(v128_load32_zero(p as *const u32), p.add(4) as *const u16));
        let m = v128_and(h, u32x4_splat(0x7FFF));
        // read as a float it is 2^-112 of its value; infinities and NaN need their exponent
        let f = f32x4_mul(u32x4_shl(m, 13), f32x4_splat(5.192296858534828e33));
        let f = v128_or(f, v128_and(u32x4_gt(m, u32x4_splat(0x7BFF)), u32x4_splat(0x7F80_0000)));
        v128_or(f, u32x4_shl(v128_andnot(h, u32x4_splat(0x7FFF)), 16))
    } else {
        v128_load32_lane::<2>(v128_load64_zero(p as *const u64), p.add(8) as *const u32)
    }
}

/// `nc` components of elements start .. start + n, as three's getters read them.
unsafe fn decode(d: &Desc, start: usize, n: usize, nc: usize, out: *mut f64) {
    #[inline(always)]
    unsafe fn floats<const H: bool>(d: &Desc, start: usize, n: usize, out: *mut f64) {
        let size = d.stride * if H { 2 } else { 4 };
        let mut p = d.ptr.wrapping_add(start * size);
        for k in 0..n {
            let (v, o) = (load3::<H>(p), out.add(k * 3));
            v128_store(o as *mut v128, f64x2_promote_low_f32x4(v));
            *o.add(2) = f32x4_extract_lane::<2>(v) as f64;
            p = p.wrapping_add(size);
        }
    }
    if nc == 3 && (d.ty == 0 || d.ty == 9) {
        return if d.ty == 0 { floats::<false>(d, start, n, out) } else { floats::<true>(d, start, n, out) }; // these have no scale (Args::lane)
    }
    if d.ty == 1 && nc == 3 && d.scale == 0.0 {
        let mut p = (d.ptr as *const f64).wrapping_add(start * d.stride);
        for k in 0..n {
            v128_store(out.add(k * 3) as *mut v128, v128_load(p as *const v128));
            *out.add(k * 3 + 2) = *p.add(2);
            p = p.wrapping_add(d.stride);
        }
        return;
    }
    with_type!(d.ty, T => decode_t::<T>(d, start, n, nc, out));
    if d.scale != 0.0 {
        let (scale, low) = (f64x2_splat(d.scale), f64x2_splat(-1.0));
        pairs(out, n * nc, |v| f64x2_max(f64x2_div(v, scale), low));
    }
}

#[inline(always)]
unsafe fn encode_t<T: El>(d: &Desc, start: usize, n: usize, nc: usize, src: *const f64) {
    for c in 0..nc {
        let mut p = (d.ptr as *mut T).wrapping_add(start * d.stride + c);
        let mut s = src.wrapping_add(c);
        for _ in 0..n {
            *p = T::put(*s);
            s = s.wrapping_add(nc);
            p = p.wrapping_add(d.stride);
        }
    }
}

/// Stores `src` as three's setters do; a normalized attribute scales and rounds it in place first.
unsafe fn encode(d: &Desc, start: usize, n: usize, nc: usize, src: *mut f64) {
    if d.scale != 0.0 {
        // Math.round: halves go towards +Infinity
        let (scale, half, one) = (f64x2_splat(d.scale), f64x2_splat(0.5), f64x2_splat(1.0));
        pairs(src, n * nc, |v| {
            let x = f64x2_mul(v, scale);
            let f = f64x2_floor(x);
            f64x2_add(f, v128_and(f64x2_ge(f64x2_sub(x, f), half), one))
        });
    }
    if d.ty == 0 && nc == 3 {
        let mut p = (d.ptr as *mut f32).wrapping_add(start * d.stride);
        for k in 0..n {
            let s = src.add(k * 3);
            v128_store64_lane::<0>(f32x4_demote_f64x2_zero(v128_load(s as *const v128)), p as *mut u64);
            *p.add(2) = *s.add(2) as f32;
            p = p.wrapping_add(d.stride);
        }
        return;
    }
    with_type!(d.ty, T => encode_t::<T>(d, start, n, nc, src))
}

// ---- transforms -------------------------------------------------------------------------------

/// op: 0 applyMatrix4, 1 applyMatrix3, 2 applyNormalMatrix, 3 transformDirection, 4 normalizeNormals.
unsafe fn data_apply(d: *const Desc, op: u32, m: *const f64) {
    let d = &*d;
    let nc = 3;
    // the matrix by columns, the third row of each beside the fourth
    let mut e = [f64x2_splat(0.0); 8];
    if op < 4 {
        let rows = if op == 0 || op == 3 { 4 } else { 3 };
        for c in 0..rows {
            let q = m.add(c * rows);
            e[c * 2] = f64x2(*q, *q.add(1));
            e[c * 2 + 1] = f64x2(*q.add(2), if op == 0 { *q.add(3) } else { 0.0 });
        }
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
            let (mut xy, mut zw) = (v128_load(p as *const v128), v128_load64_splat(p.add(2) as *const u64));
            if op < 4 {
                let (x, y, z) = (i64x2_shuffle::<0, 0>(xy, xy), i64x2_shuffle::<1, 1>(xy, xy), zw);
                xy = f64x2_add(f64x2_add(f64x2_mul(e[0], x), f64x2_mul(e[2], y)), f64x2_mul(e[4], z));
                zw = f64x2_add(f64x2_add(f64x2_mul(e[1], x), f64x2_mul(e[3], y)), f64x2_mul(e[5], z));
            }
            if op == 0 {
                (xy, zw) = (f64x2_add(xy, e[6]), f64x2_add(zw, e[7]));
                let w = f64x2_div(f64x2_splat(1.0), i64x2_shuffle::<1, 1>(zw, zw));
                (xy, zw) = (f64x2_mul(xy, w), f64x2_mul(zw, w));
            } else if op >= 2 {
                let s = f64x2_splat(inv_len(f64x2_extract_lane::<0>(xy), f64x2_extract_lane::<1>(xy), f64x2_extract_lane::<0>(zw)));
                (xy, zw) = (f64x2_mul(xy, s), f64x2_mul(zw, s));
            }
            v128_store(p as *mut v128, xy);
            v128_store64_lane::<0>(zw, p.add(2) as *mut u64);
            p = p.add(3);
        }
        encode(d, i, n, nc, b);
        i += n;
    }
}

/// Element by element `dst.setN( i, src.getN( i ) )` over `nc` components (at most 16) and src.count elements.
unsafe fn data_convert(src: *const Desc, dst: *const Desc, nc: usize) {
    let (s, d) = (&*src, &*dst);
    let mut buf: Buf = [0.0; CAP];
    let b = buf.as_mut_ptr();
    let step = CAP / nc;
    let mut i = 0;
    while i < s.count {
        let n = if s.count - i < step { s.count - i } else { step };
        decode(s, i, n, nc, b);
        encode(d, i, n, nc, b);
        i += n;
    }
}

// ---- bounds -----------------------------------------------------------------------------------

#[repr(C)]
struct B3 {
    min: [f64; 3],
    max: [f64; 3],
}

/// box_of for a Float32Array or (H) Float16Array: compared as floats, four elements side by side, since each min waits for the one before.
unsafe fn box_f32<const H: bool>(d: &Desc) -> B3 {
    let (mut lo, mut hi) = ([f32x4_splat(f32::INFINITY); 4], [f32x4_splat(f32::NEG_INFINITY); 4]);
    let mut p = d.ptr;
    for k in 0..d.count {
        let v = load3::<H>(p);
        lo[k & 3] = f32x4_min(lo[k & 3], v);
        hi[k & 3] = f32x4_max(hi[k & 3], v);
        p = p.wrapping_add(d.stride * if H { 2 } else { 4 });
    }
    let l = f32x4_min(f32x4_min(lo[0], lo[1]), f32x4_min(lo[2], lo[3]));
    let h = f32x4_max(f32x4_max(hi[0], hi[1]), f32x4_max(hi[2], hi[3]));
    B3 {
        min: [f32x4_extract_lane::<0>(l) as f64, f32x4_extract_lane::<1>(l) as f64, f32x4_extract_lane::<2>(l) as f64],
        max: [f32x4_extract_lane::<0>(h) as f64, f32x4_extract_lane::<1>(h) as f64, f32x4_extract_lane::<2>(h) as f64],
    }
}

#[inline(never)]
unsafe fn box_of(d: &Desc, b: *mut f64) -> B3 {
    // reading a normalized value (v / scale, not below -1) keeps the order, so the raw values are compared and only
    // the six results converted
    if d.ty == 0 {
        return box_f32::<false>(d);
    }
    if d.ty == 9 {
        return box_f32::<true>(d);
    }
    let raw = Desc { scale: 0.0, ..*d };
    let (inf, neg) = (f64x2_splat(f64::INFINITY), f64x2_splat(f64::NEG_INFINITY));
    // four sets side by side, since each min waits for the one before; doubles are read where they lie
    let (mut l, mut lz, mut h, mut hz) = ([inf; 4], [inf; 4], [neg; 4], [neg; 4]);
    let mut i = 0;
    while i < d.count {
        let n = if d.count - i < CAP / 3 { d.count - i } else { CAP / 3 };
        let (mut p, step) = if d.ty == 1 {
            ((d.ptr as *const f64).add(i * d.stride), d.stride)
        } else {
            decode(&raw, i, n, 3, b);
            (b as *const f64, 3)
        };
        for k in 0..n {
            let (xy, z) = (v128_load(p as *const v128), v128_load64_splat(p.add(2) as *const u64));
            p = p.wrapping_add(step);
            l[k & 3] = f64x2_min(l[k & 3], xy);
            h[k & 3] = f64x2_max(h[k & 3], xy);
            lz[k & 3] = f64x2_min(lz[k & 3], z);
            hz[k & 3] = f64x2_max(hz[k & 3], z);
        }
        i += n;
    }
    let (mut lo, mut loz, mut hi, mut hiz) = (inf, inf, neg, neg);
    for k in 0..4 {
        (lo, loz, hi, hiz) = (f64x2_min(lo, l[k]), f64x2_min(loz, lz[k]), f64x2_max(hi, h[k]), f64x2_max(hiz, hz[k]));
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

fn centre(b: &B3) -> [f64; 3] {
    let empty = b.max[0] < b.min[0] || b.max[1] < b.min[1] || b.max[2] < b.min[2];
    let mut ctr = [0.0; 3];
    if !empty {
        for c in 0..3 {
            ctr[c] = (b.min[c] + b.max[c]) * 0.5;
        }
    }
    ctr
}

/// The larger of `r` and the squared distances from `ctr` to the elements of `d`, each plus that of `base`. `t`, `t2`: Bufs.
#[inline(never)]
unsafe fn far(d: &Desc, base: Option<&Desc>, ctr: [f64; 3], mut r: f64, t: *mut f64, t2: *mut f64) -> f64 {
    let mut i = 0;
    while i < d.count {
        let n = if d.count - i < CAP / 3 { d.count - i } else { CAP / 3 };
        decode(d, i, n, 3, t);
        if let Some(base) = base {
            decode(base, i, n, 3, t2);
            for k in 0..n * 3 {
                *t.add(k) += *t2.add(k);
            }
        }
        let (mut m, cxy, cz) = (f64x2_splat(r), f64x2(ctr[0], ctr[1]), f64x2_splat(ctr[2]));
        let mut k = 0;
        while k < n {
            // two elements at a time; of the last alone, itself twice
            let (p, q) = (t.add(k * 3), t.add(if k + 1 < n { k * 3 + 3 } else { k * 3 }));
            let (a, b) = (f64x2_sub(cxy, v128_load(p as *const v128)), f64x2_sub(cxy, v128_load(q as *const v128)));
            let (dx, dy, dz) = (i64x2_shuffle::<0, 2>(a, b), i64x2_shuffle::<1, 3>(a, b), f64x2_sub(cz, f64x2(*p.add(2), *q.add(2))));
            m = f64x2_max(m, f64x2_add(f64x2_add(f64x2_mul(dx, dx), f64x2_mul(dy, dy)), f64x2_mul(dz, dz)));
            k += 2;
        }
        r = jmax(f64x2_extract_lane::<0>(m), f64x2_extract_lane::<1>(m));
        i += n;
    }
    r
}

unsafe fn sphere_out(ctr: [f64; 3], r: f64, out: *mut f64) {
    for c in 0..3 {
        *out.add(c) = ctr[c];
    }
    *out.add(3) = sqrt(r);
}

/// BufferGeometry.computeBoundingSphere with morph targets: the lanes after the position, relative ones if extra 0 says so;
/// out = centre, radius.
#[inline(never)]
unsafe fn data_bounds(a: &Args, out: *mut f64) -> Result<(), ()> {
    let mut buf: Buf = [0.0; CAP];
    let mut buf2: Buf = [0.0; CAP];
    let (t, t2) = (buf.as_mut_ptr(), buf2.as_mut_ptr());
    let pos = &a.lane(0, 3)?;
    let relative = a.extra(0) != 0.0;
    let mut b = box_of(pos, t);
    for m in 1..a.n {
        let d = a.lane(m, 3)?;
        if relative && d.count > pos.count {
            return Err(()); // three reads past the end of the position
        }
        let mb = box_of(&d, t);
        if relative {
            // both from the box as it was
            let lo = [b.min[0] + mb.min[0], b.min[1] + mb.min[1], b.min[2] + mb.min[2]];
            let hi = [b.max[0] + mb.max[0], b.max[1] + mb.max[1], b.max[2] + mb.max[2]];
            expand(&mut b, lo);
            expand(&mut b, hi);
        } else {
            expand(&mut b, mb.min);
            expand(&mut b, mb.max);
        }
    }
    let ctr = centre(&b);
    let mut r = 0.0;
    for m in 0..a.n {
        r = far(&a.lane(m, 3)?, if m > 0 && relative { Some(pos) } else { None }, ctr, r, t, t2);
    }
    sphere_out(ctr, r, out);
    Ok(())
}

// ---- normals, tangents ------------------------------------------------------------------------

#[inline(always)]
unsafe fn at3(p: *const f64, i: usize) -> (f64, f64, f64) {
    let p = p.add(i * 3);
    (*p, *p.add(1), *p.add(2))
}

/// computeTangents, a degenerate tangent: `tmp` (normalized) of length 0 becomes a direction across the normal.
#[inline(always)]
fn or_across(t: [f64; 3], (nx, ny, nz): (f64, f64, f64)) -> [f64; 3] {
    if t[0] * t[0] + t[1] * t[1] + t[2] * t[2] != 0.0 {
        return t; // NaN too
    }
    let (bx, by, bz) = if abs(nx) < 0.9 { (1.0, 0.0, 0.0) } else { (0.0, 1.0, 0.0) };
    let (x, y, z) = (ny * bz - nz * by, nz * bx - nx * bz, nx * by - ny * bx);
    let s = inv_len(x, y, z);
    [x * s, y * s, z * s]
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
unsafe fn data_normals(pos: *const Desc, idx: *const u32, ni: usize, nor: *const Desc, scratch: *mut f64) -> u32 {
    let (p, nd) = (&*pos, &*nor);
    let nv = p.count;
    if !idx.is_null() && over(idx, ni, nv) {
        return STOCK;
    }
    decode(p, 0, nv, 3, scratch);
    let mut zero = [0f64; 4];
    for i in 0..nv {
        encode(nd, i, 1, 3, zero.as_mut_ptr());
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
            encode(nd, t[k], 1, 3, v[k].as_mut_ptr());
        }
    }
    OK
}

/// BufferGeometry.computeTangents. `descs`: position, normal, uv, tangent. `groups`: (start, end) pairs, checked.
/// `scratch`: 14 doubles per vertex (position 3, uv 2, tan1 3, tan2 3, normal 3), `used`: a byte per vertex.
unsafe fn data_tangents(descs: *const Desc, idx: *const u32, ni: usize, groups: *const f64, ngroups: usize, scratch: *mut f64, used: *mut u8) -> u32 {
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
        if !(*groups.add(g * 2 + 1) > *groups.add(g * 2)) {
            continue; // three's loop ends before it begins, NaN too
        }
        let (mut j, end) = (*groups.add(g * 2) as usize, *groups.add(g * 2 + 1) as usize);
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
        let [x, y, z] = or_across([x * s, y * s, z * s], (nx, ny, nz));
        let mut r = [x, y, z, if test < 0.0 { -1.0 } else { 1.0 }];
        encode(out, v, 1, 4, r.as_mut_ptr());
    }
    OK
}

// ---- byte copies ------------------------------------------------------------------------------

/// `dst[ i ] = src[ idx[ i ] ]` for items of `item` bytes that lie `stride` bytes apart, `step` in dst. idx null: every item in turn.
/// kind: 2 Uint16, 4 Uint32.
unsafe fn data_pick(src: *const u8, stride: usize, item: usize, idx: *const u8, kind: u32, n: usize, dst: *mut u8, step: usize) {
    #[inline(always)]
    unsafe fn run(src: *const u8, stride: usize, item: usize, n: usize, dst: *mut u8, step: usize, at: impl Fn(usize) -> usize) {
        for i in 0..n {
            let (s, d) = (src.add(at(i) * stride), dst.add(i * step));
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
        run(src, stride, item, n, dst, step, |i| i)
    } else if kind == 2 {
        run(src, stride, item, n, dst, step, |i| unsafe { *(idx as *const u16).add(i) as usize })
    } else {
        run(src, stride, item, n, dst, step, |i| unsafe { *(idx as *const u32).add(i) as usize })
    }
}

// ---- WebGLMorphtargets, WebGLGeometries -------------------------------------------------------

/// One attribute of one morph target, into the texture's layer: `nc` of its components, `last` for a missing fourth, at
/// float `at` of the `rows` floats every vertex has.
#[inline(never)]
unsafe fn data_morph(d: &Desc, count: usize, at: usize, nc: usize, last: f32, rows: usize, out: *mut f32) {
    #[inline(always)]
    unsafe fn floats<const H: bool>(d: &Desc, count: usize, last: f32, rows: usize, out: *mut f32) {
        let mut p = d.ptr;
        for i in 0..count {
            v128_store(out.add(i * rows) as *mut v128, f32x4_replace_lane::<3>(load3::<H>(p), last));
            p = p.wrapping_add(d.stride * if H { 2 } else { 4 });
        }
    }
    if nc == 3 && (d.ty == 0 || d.ty == 9) {
        return if d.ty == 0 { floats::<false>(d, count, last, rows, out.add(at)) } else { floats::<true>(d, count, last, rows, out.add(at)) };
    }
    let mut buf: Buf = [0.0; CAP];
    let b = buf.as_mut_ptr();
    let step = CAP / nc;
    let mut i = 0;
    while i < count {
        let n = if count - i < step { count - i } else { step };
        decode(d, i, n, nc, b);
        for j in 0..n {
            let (s, o) = (b.add(j * nc), out.add((i + j) * rows + at));
            *o = *s as f32;
            *o.add(1) = *s.add(1) as f32;
            *o.add(2) = *s.add(2) as f32;
            *o.add(3) = if nc == 4 { *s.add(3) as f32 } else { last };
        }
        i += n;
    }
}

/// Wireframe line indices of `tris` triangles, from vertex indices of `size` bytes, or (src null) of first, first + 1, ..
unsafe fn data_wireframe(src: *const u8, size: u8, first: usize, tris: usize, out: *mut u8, out_size: u8) {
    for t in 0..tris {
        let s = t * 3;
        let at = |k: usize| match size {
            0 => (first + k) as u32,
            1 => *src.add(k) as u32,
            2 => *(src as *const u16).add(k) as u32,
            _ => *(src as *const u32).add(k),
        };
        let (a, b, c) = (at(s), at(s + 1), at(s + 2));
        if out_size == 2 {
            *(out as *mut [u16; 6]).add(t) = [a as u16, b as u16, b as u16, c as u16, c as u16, a as u16];
        } else {
            *(out as *mut [u32; 6]).add(t) = [a, b, b, c, c, a];
        }
    }
}

/// Line.computeLineDistances (segments 0) and LineSegments.computeLineDistances (segments 1, even count).
unsafe fn data_line(d: *const Desc, segments: u32, out: *mut f32) {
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
