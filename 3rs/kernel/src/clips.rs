//! organ/clips: work on keyframe arrays, rigs and skin weights that runs once per call, outside the mixer
//! (KeyframeTrack, AnimationUtils, Skeleton.pose / calculateInverses, SkinnedMesh.normalizeSkinWeights).
//! Part of the `anim` module. Arithmetic mirrors three.js r187 operation for operation; every array is a copy
//! that src/wasm/clips.js made in scratch memory, except the bones, which live in the slab.

use super::exact::sqrt;
use super::{local, meta, mul, pos, quat, scale, world, D_TRS, D_W, G};
use core::arch::wasm32::*;

// ---- keyframes --------------------------------------------------------------------------------

/// a[i] = fround( a[i] op x ) for every `step`-th element. op 0: add, 1: multiply.
#[no_mangle]
pub unsafe extern "C" fn clips_retime(a: *mut f32, n: usize, step: usize, x: f64, op: u32) {
    let mut i = 0;
    if step == 1 {
        let vx = f64x2_splat(x);
        while i + 4 <= n {
            let p = a.add(i) as *mut v128;
            let v = v128_load(p);
            let lo = f64x2_promote_low_f32x4(v);
            let hi = f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(v, v));
            let (lo, hi) = if op == 0 { (f64x2_add(lo, vx), f64x2_add(hi, vx)) } else { (f64x2_mul(lo, vx), f64x2_mul(hi, vx)) };
            v128_store(p, i32x4_shuffle::<0, 1, 4, 5>(f32x4_demote_f64x2_zero(lo), f32x4_demote_f64x2_zero(hi)));
            i += 4;
        }
    }
    while i < n {
        let v = *a.add(i) as f64;
        *a.add(i) = (if op == 0 { v + x } else { v * x }) as f32;
        i += step;
    }
}

/// KeyframeTrack.validate's two loops: 1 if no time is NaN or smaller than the one before it, and no value is NaN.
#[no_mangle]
pub unsafe extern "C" fn clips_valid(t: *const f32, n: usize, v: *const f32, nv: usize) -> u32 {
    let mut i = 1;
    if n > 0 && *t != *t {
        return 0;
    }
    while i + 4 <= n {
        // not ( a <= b ) covers both a > b and a NaN on either side
        if !i32x4_all_true(f32x4_le(v128_load(t.add(i - 1) as *const v128), v128_load(t.add(i) as *const v128))) {
            return 0;
        }
        i += 4;
    }
    while i < n {
        if !(*t.add(i - 1) <= *t.add(i)) {
            return 0;
        }
        i += 1;
    }
    i = 0;
    while i + 4 <= nv {
        let x = v128_load(v.add(i) as *const v128);
        if v128_any_true(f32x4_ne(x, x)) {
            return 0;
        }
        i += 4;
    }
    while i < nv {
        if *v.add(i) != *v.add(i) {
            return 0;
        }
        i += 1;
    }
    1
}

/// Does the keyframe at `a` differ from the one before or after it? (NaN differs from itself, -0 equals 0, as in JS)
#[inline(always)]
unsafe fn moves(a: *const f32, stride: usize) -> bool {
    let (p, q) = (a.sub(stride), a.add(stride));
    let mut j = 0;
    while j < stride {
        let x = core::ptr::read_volatile(a.add(j));
        if x != *p.add(j) || x != *q.add(j) {
            return true;
        }
        j += 1;
    }
    false
}

/// `n` floats from src to dst; the ranges are equal or do not overlap (whole keyframes)
#[inline(always)]
unsafe fn copy_key(src: *const f32, dst: *mut f32, n: usize) {
    let mut j = 0;
    while j < n {
        // volatile: keeps the compiler from unrolling and vectorizing a loop of 1 to 4 steps (1 kB in each caller)
        core::ptr::write(dst.add(j), core::ptr::read_volatile(src.add(j)));
        j += 1;
    }
}

/// KeyframeTrack.optimize: compacts both arrays in place, returns the number of keyframes left. n >= 1.
#[no_mangle]
pub unsafe extern "C" fn clips_optimize(t: *mut f32, v: *mut f32, n: usize, stride: usize, smooth: u32) -> usize {
    let last = n - 1;
    let mut w = 1;
    let mut i = 1;
    while i < last {
        let time = *t.add(i);
        if time != *t.add(i + 1) && (i != 1 || time != *t) {
            let at = v.add(i * stride);
            // the keyframe before is still the original one: compaction has only written below it
            if smooth != 0 || moves(at, stride) {
                if i != w {
                    *t.add(w) = time;
                    copy_key(at, v.add(w * stride), stride);
                }
                w += 1;
            }
        }
        i += 1;
    }
    if last > 0 {
        *t.add(w) = *t.add(last);
        copy_key(v.add(last * stride), v.add(w * stride), stride);
        w += 1;
    }
    w
}

/// AnimationUtils.subclip's keyframe filter, in place. Returns the number of keyframes kept.
#[no_mangle]
pub unsafe extern "C" fn clips_subclip(t: *mut f32, v: *mut f32, n: usize, stride: usize, fps: f64, start: f64, end: f64) -> usize {
    let mut w = 0;
    for i in 0..n {
        let time = *t.add(i);
        let frame = time as f64 * fps;
        if frame < start || frame >= end {
            continue;
        }
        if i != w {
            *t.add(w) = time;
            copy_key(v.add(i * stride), v.add(w * stride), stride);
        }
        w += 1;
    }
    w
}

/// AnimationUtils.makeClipAdditive's keyframe loop on one track. `size` 0: quaternions, v = r * v at every keyframe
/// (r already conjugated); else v[k] -= r[k] for k < size. v points at the first element to change.
#[no_mangle]
pub unsafe extern "C" fn clips_additive(v: *mut f32, n: usize, stride: usize, r: *const f64, size: usize) {
    if size == 0 {
        let (x0, y0, z0, w0) = (*r, *r.add(1), *r.add(2), *r.add(3));
        for i in 0..n {
            let p = v.add(i * stride);
            let (x1, y1, z1, w1) = (*p as f64, *p.add(1) as f64, *p.add(2) as f64, *p.add(3) as f64);
            *p = (x0 * w1 + w0 * x1 + y0 * z1 - z0 * y1) as f32;
            *p.add(1) = (y0 * w1 + w0 * y1 + z0 * x1 - x0 * z1) as f32;
            *p.add(2) = (z0 * w1 + w0 * z1 + x0 * y1 - y0 * x1) as f32;
            *p.add(3) = (w0 * w1 - x0 * x1 - y0 * y1 - z0 * z1) as f32;
        }
    } else {
        for i in 0..n {
            let p = v.add(i * stride);
            for k in 0..size {
                *p.add(k) = (*p.add(k) as f64 - *r.add(k)) as f32;
            }
        }
    }
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct Key {
    time: f64,
    i: u32,
}

/// AnimationUtils.getKeyframeOrder: a stable sort of 0..n by time (no NaN among them). keys: n times, in; out: n u32;
/// tmp: 2 n Keys. out may be keys.
#[no_mangle]
pub unsafe extern "C" fn clips_order(keys: *const f64, n: usize, tmp: *mut Key, out: *mut u32) {
    const RUN: usize = 12;
    let (mut a, mut b) = (tmp, tmp.add(n));
    for i in 0..n {
        // insertion sort within runs of RUN
        let key = Key { time: *keys.add(i), i: i as u32 };
        let lo = i - i % RUN;
        let mut j = i;
        while j > lo && (*a.add(j - 1)).time > key.time {
            *a.add(j) = *a.add(j - 1);
            j -= 1;
        }
        *a.add(j) = key;
    }
    let mut width = RUN;
    while width < n {
        let mut lo = 0;
        while lo < n {
            let mid = if lo + width < n { lo + width } else { n };
            let hi = if mid + width < n { mid + width } else { n };
            let (mut l, mut r) = (lo, mid);
            for o in lo..hi {
                if l < mid && (r >= hi || (*a.add(l)).time <= (*a.add(r)).time) {
                    *b.add(o) = *a.add(l);
                    l += 1;
                } else {
                    *b.add(o) = *a.add(r);
                    r += 1;
                }
            }
            lo = hi;
        }
        core::mem::swap(&mut a, &mut b);
        width *= 2;
    }
    for i in 0..n {
        *out.add(i) = (*a.add(i)).i;
    }
}

// ---- skin weights -----------------------------------------------------------------------------

/// Vector4: v * ( 1 / manhattanLength ), or ( 1, 0, 0, 0 ) for a zero vector. In and out: x y, z w.
#[inline(always)]
fn normalize4(a: v128, b: v128) -> (v128, v128) {
    let (p, q) = (f64x2_abs(a), f64x2_abs(b));
    let sum = f64x2_extract_lane::<0>(p) + f64x2_extract_lane::<1>(p) + f64x2_extract_lane::<0>(q) + f64x2_extract_lane::<1>(q);
    let s = 1.0 / sum;
    if s != f64::INFINITY {
        (f64x2_mul(a, f64x2_splat(s)), f64x2_mul(b, f64x2_splat(s)))
    } else {
        (f64x2(1.0, 0.0), f64x2(0.0, 0.0))
    }
}

/// Math.round for x >= 0, to an integer in the low lanes
#[inline(always)]
fn round(x: v128) -> v128 {
    let f = f64x2_floor(x);
    let up = f64x2_ge(f64x2_sub(x, f), f64x2_splat(0.5));
    u32x4_trunc_sat_f64x2_zero(f64x2_add(f, v128_and(up, f64x2_splat(1.0))))
}

/// SkinnedMesh.normalizeSkinWeights. max 0: f32; 255: normalized u8; 65535: normalized u16. stride in elements.
#[no_mangle]
pub unsafe extern "C" fn clips_weights(a: *mut u8, n: usize, stride: usize, max: f64) {
    let size = if max == 0.0 { 4 } else if max == 255.0 { 1 } else { 2 };
    let m = f64x2_splat(max);
    for i in 0..n {
        let p = a.add(i * stride * size);
        if size == 4 {
            let v = v128_load(p as *const v128);
            let (x, y) = normalize4(f64x2_promote_low_f32x4(v), f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(v, v)));
            v128_store(p as *mut v128, i32x4_shuffle::<0, 1, 4, 5>(f32x4_demote_f64x2_zero(x), f32x4_demote_f64x2_zero(y)));
            continue;
        }
        let v = if size == 1 { u32x4_extend_low_u16x8(u16x8_extend_low_u8x16(v128_load32_zero(p as *const u32))) } else { u32x4_extend_low_u16x8(v128_load64_zero(p as *const u64)) };
        let lo = f64x2_div(f64x2_convert_low_u32x4(v), m);
        let hi = f64x2_div(f64x2_convert_low_u32x4(i32x4_shuffle::<2, 3, 2, 3>(v, v)), m);
        let (x, y) = normalize4(lo, hi);
        let r = i32x4_shuffle::<0, 1, 4, 5>(round(f64x2_mul(x, m)), round(f64x2_mul(y, m)));
        // every value is at most max, so narrowing cuts nothing off
        let r = u16x8_narrow_i32x4(r, r);
        if size == 1 {
            v128_store32_lane::<0>(u8x16_narrow_i16x8(r, r), p as *mut u32);
        } else {
            v128_store64_lane::<0>(r, p as *mut u64);
        }
    }
}

// ---- rigs ---------------------------------------------------------------------------------------

/// out = Matrix4.invert of m (out may be m). One copy for both callers.
#[inline(never)]
unsafe fn invert(m: *const f64, out: *mut f64) {
    let [n11, n21, n31, n41, n12, n22, n32, n42, n13, n23, n33, n43, n14, n24, n34, n44] = core::ptr::read(m as *const [f64; 16]);
    let t1 = n11 * n22 - n21 * n12;
    let t2 = n11 * n32 - n31 * n12;
    let t3 = n11 * n42 - n41 * n12;
    let t4 = n21 * n32 - n31 * n22;
    let t5 = n21 * n42 - n41 * n22;
    let t6 = n31 * n42 - n41 * n32;
    let t7 = n13 * n24 - n23 * n14;
    let t8 = n13 * n34 - n33 * n14;
    let t9 = n13 * n44 - n43 * n14;
    let t10 = n23 * n34 - n33 * n24;
    let t11 = n23 * n44 - n43 * n24;
    let t12 = n33 * n44 - n43 * n34;
    let det = t1 * t12 - t2 * t11 + t3 * t10 + t4 * t9 - t5 * t8 + t6 * t7;
    let out = out as *mut [f64; 16];
    if det == 0.0 {
        core::ptr::write(out, [0.0; 16]);
        return;
    }
    let d = 1.0 / det;
    core::ptr::write(out, [
        (n22 * t12 - n32 * t11 + n42 * t10) * d,
        (n31 * t11 - n21 * t12 - n41 * t10) * d,
        (n24 * t6 - n34 * t5 + n44 * t4) * d,
        (n33 * t5 - n23 * t6 - n43 * t4) * d,
        (n32 * t9 - n12 * t12 - n42 * t8) * d,
        (n11 * t12 - n31 * t9 + n41 * t8) * d,
        (n34 * t3 - n14 * t6 - n44 * t2) * d,
        (n13 * t6 - n33 * t3 + n43 * t2) * d,
        (n12 * t11 - n22 * t9 + n42 * t7) * d,
        (n21 * t9 - n11 * t11 - n41 * t7) * d,
        (n14 * t5 - n24 * t3 + n44 * t1) * d,
        (n23 * t3 - n13 * t5 - n43 * t1) * d,
        (n22 * t8 - n12 * t10 - n32 * t7) * d,
        (n11 * t10 - n21 * t8 + n31 * t7) * d,
        (n24 * t2 - n14 * t4 - n34 * t1) * d,
        (n13 * t4 - n23 * t2 + n33 * t1) * d,
    ]);
}

/// Matrix4.determinantAffine
#[inline(always)]
fn det3(m: &[f64; 16]) -> f64 {
    m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2])
}

/// Matrix4.decompose into a slot's position, quaternion and scale
#[inline(always)]
unsafe fn decompose(m: &[f64; 16], p: *mut f64, q: *mut f64, s: *mut f64) {
    *p = m[12];
    *p.add(1) = m[13];
    *p.add(2) = m[14];
    let det = det3(m);
    if det == 0.0 {
        core::ptr::write(s as *mut [f64; 3], [1.0; 3]);
        core::ptr::write(q as *mut [f64; 4], [0.0, 0.0, 0.0, 1.0]);
        return;
    }
    let mut sx = sqrt(m[0] * m[0] + m[1] * m[1] + m[2] * m[2]);
    let sy = sqrt(m[4] * m[4] + m[5] * m[5] + m[6] * m[6]);
    let sz = sqrt(m[8] * m[8] + m[9] * m[9] + m[10] * m[10]);
    if det < 0.0 {
        sx = -sx;
    }
    let (ix, iy, iz) = (1.0 / sx, 1.0 / sy, 1.0 / sz);
    let (m11, m21, m31) = (m[0] * ix, m[1] * ix, m[2] * ix);
    let (m12, m22, m32) = (m[4] * iy, m[5] * iy, m[6] * iy);
    let (m13, m23, m33) = (m[8] * iz, m[9] * iz, m[10] * iz);
    let trace = m11 + m22 + m33;
    // Quaternion.setFromRotationMatrix
    let r = if trace > 0.0 {
        let k = 0.5 / sqrt(trace + 1.0);
        [(m32 - m23) * k, (m13 - m31) * k, (m21 - m12) * k, 0.25 / k]
    } else if m11 > m22 && m11 > m33 {
        let k = 2.0 * sqrt(1.0 + m11 - m22 - m33);
        [0.25 * k, (m12 + m21) / k, (m13 + m31) / k, (m32 - m23) / k]
    } else if m22 > m33 {
        let k = 2.0 * sqrt(1.0 + m22 - m11 - m33);
        [(m12 + m21) / k, 0.25 * k, (m23 + m32) / k, (m13 - m31) / k]
    } else {
        let k = 2.0 * sqrt(1.0 + m33 - m11 - m22);
        [(m13 + m31) / k, (m23 + m32) / k, 0.25 * k, (m21 - m12) / k]
    };
    core::ptr::write(q as *mut [f64; 4], r);
    core::ptr::write(s as *mut [f64; 3], [sx, sy, sz]);
}

/// Skeleton.pose on bones that live in the slab. table: per bone [slot, slot of its parent if that is a bone],
/// u32::MAX for none. inverses: n x 16 f64. Writes world, local and position / quaternion / scale of each bone and
/// leaves the notes the next matrix pass needs: both matrices are what stock leaves in them, and the public
/// matrixWorldNeedsUpdate is not touched.
#[no_mangle]
pub unsafe extern "C" fn clips_pose(table: *const u32, inverses: *const f64, n: usize) {
    const NONE: u32 = u32::MAX;
    for k in 0..n {
        let i = *table.add(k * 2);
        if i != NONE {
            let i = i as usize;
            invert(inverses.add(k * 16), world(i));
            (*meta(i)).wv = (*meta(i)).wv.wrapping_add(1); // its children have to look
        }
    }
    for k in 0..n {
        let i = *table.add(k * 2);
        if i == NONE {
            continue;
        }
        let i = i as usize;
        let p = *table.add(k * 2 + 1);
        let l = local(i);
        if p == NONE {
            core::ptr::write(l as *mut [f64; 16], core::ptr::read(world(i) as *const [f64; 16]));
        } else {
            invert(world(p as usize), l);
            mul(l, world(i), l);
        }
        decompose(&core::ptr::read(l as *const [f64; 16]), pos(i), quat(i), scale(i));
        let m = meta(i);
        (*m).lv = (*m).lv.wrapping_add(1);
        (*m).flags |= D_TRS | D_W;
    }
    (*G).any = 1;
}
