//! 3rs organ `data`: the renderer's and utilities' loops over whole arrays that organ
//! `geom` leaves to JavaScript. geom handles plain Float32 attributes; everything here reads and writes attributes
//! through a descriptor, so any typed-array kind, normalized or not, half floats and interleaved layouts included.
//!
//! Arithmetic is three.js r187's, in f64, in three's order. An element is read as three's getX does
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

/// The type code of a lane, from what data.js gives: ten times the length of the typed array's name plus its element size;
/// twice that for the bits of half floats in a Uint16Array.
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
        224 => 9, // Uint16Array of a Float16BufferAttribute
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
        if ty == 0 && scale == -1.0 {
            scale = 0.0; // a normalized Float32Array: three has no scale for it and returns the value
        }
        if stride < nc || !(scale == 0.0 || (scale > 0.0 && ty >= 2)) {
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
            done(data_apply(&d, op, at_extra(&a)))
        }
        5 | 6 => data_bounds(&a, op == 6, out),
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
            if a.extra(0) != 0.0 { done(data_apply(&n, 4, core::ptr::null())) } else { Ok(()) }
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
                // three reads past the index otherwise
                let (start, count) = (int(*groups.add(g * 2))?, int(*groups.add(g * 2 + 1))?);
                if start + (count + 2) / 3 * 3 > ni {
                    return Err(());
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
            let mut d = a.lane(0, item)?;
            if item == 0 {
                return Err(());
            }
            if d.ty == 9 {
                d.ty = 6; // the bits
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
            data_pick(d.ptr, d.stride * size, item * size, idx, kind, n, out as *mut u8);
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
            let (tris, mut src) = (d.count / 6, (core::ptr::null(), 0));
            if a.n > 1 {
                let s = a.lane(1, 1)?;
                if s.count != tris * 3 || (s.ty != 3 && s.ty != 6 && s.ty != 8) {
                    return Err(()); // three stores undefined for a missing corner
                }
                src = (s.ptr as *const u8, SIZE[s.ty as usize]);
            }
            data_wireframe(src.0, src.1, tris, d.ptr, SIZE[d.ty as usize]);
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
            done(data_convert(&s, &d, nc))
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

// ---- transforms -------------------------------------------------------------------------------

/// op: 0 applyMatrix4, 1 applyMatrix3, 2 applyNormalMatrix, 3 transformDirection, 4 normalizeNormals.
unsafe fn data_apply(d: *const Desc, op: u32, m: *const f64) -> u32 {
    let d = &*d;
    let nc = 3;
    let mut e = [0f64; 16];
    if op < 4 {
        for i in 0..(if op == 0 || op == 3 { 16 } else { 9 }) {
            e[i] = *m.add(i);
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
            let (x, y) = (*p, *p.add(1));
            let z = *p.add(2);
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
unsafe fn data_convert(src: *const Desc, dst: *const Desc, nc: usize) -> u32 {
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

/// Box3.setFromBufferAttribute of lane 0: out = min, max. `sphere`: BufferGeometry.computeBoundingSphere, the other lanes
/// being the morph targets, relative ones if extra 0 says so; out = centre, radius.
#[inline(never)]
unsafe fn data_bounds(a: &Args, sphere: bool, out: *mut f64) -> Result<(), ()> {
    let mut buf: Buf = [0.0; CAP];
    let mut buf2: Buf = [0.0; CAP];
    let (t, t2) = (buf.as_mut_ptr(), buf2.as_mut_ptr());
    let pos = &a.lane(0, 3)?;
    let relative = sphere && a.extra(0) != 0.0;
    let mut b = box_of(pos, t);
    for m in 1..a.n {
        let d = a.lane(m, 3)?;
        if relative && d.count > pos.count {
            return Err(()); // three reads past the end of the position
        }
        let mb = box_of(&d, t);
        if relative {
            let v = [b.min[0] + mb.min[0], b.min[1] + mb.min[1], b.min[2] + mb.min[2]];
            expand(&mut b, v);
            let v = [b.max[0] + mb.max[0], b.max[1] + mb.max[1], b.max[2] + mb.max[2]];
            expand(&mut b, v);
        } else {
            expand(&mut b, mb.min);
            expand(&mut b, mb.max);
        }
    }
    if !sphere {
        for c in 0..3 {
            *out.add(c) = b.min[c];
            *out.add(3 + c) = b.max[c];
        }
        return Ok(());
    }
    let empty = b.max[0] < b.min[0] || b.max[1] < b.min[1] || b.max[2] < b.min[2];
    let mut ctr = [0.0; 3];
    if !empty {
        for c in 0..3 {
            ctr[c] = (b.min[c] + b.max[c]) * 0.5;
        }
    }
    let mut r = 0.0;
    for m in 0..a.n {
        let d = &a.lane(m, 3)?;
        let add = m > 0 && relative;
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
        *out.add(c) = ctr[c];
    }
    *out.add(3) = sqrt(r);
    Ok(())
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
unsafe fn data_normals(pos: *const Desc, idx: *const u32, ni: usize, nor: *const Desc, scratch: *mut f64) -> u32 {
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

/// BufferGeometry.computeTangents. `descs`: position, normal, uv, tangent. `groups`: (start, count) pairs, checked.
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
unsafe fn data_pick(src: *const u8, stride: usize, item: usize, idx: *const u8, kind: u32, n: usize, dst: *mut u8) {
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

/// One attribute of one morph target, into the texture's layer: `nc` of its components, `last` for a missing fourth, at
/// float `at` of the `rows` floats every vertex has.
#[inline(never)]
unsafe fn data_morph(d: &Desc, count: usize, at: usize, nc: usize, last: f32, rows: usize, out: *mut f32) {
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

/// Wireframe line indices of `tris` triangles, from vertex indices of `size` bytes, or (src null) of 0, 1, 2, ..
unsafe fn data_wireframe(src: *const u8, size: u8, tris: usize, out: *mut u8, out_size: u8) {
    for t in 0..tris {
        let s = t * 3;
        let at = |k: usize| match size {
            0 => k as u32,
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
