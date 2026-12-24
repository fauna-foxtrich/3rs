//! organ/anim: Skeleton.update, CPU skinning bounds, and AnimationMixer track evaluation.
//! Arithmetic mirrors three.js r188 operation for operation (f64, left-associated, no FMA).
//! Exports are prefixed `anim_`. All pointers are byte offsets into linear memory, supplied by
//! src/wasm/anim.js, which owns allocation.

use super::{mark_needs_update, mark_trs_written, mul, world};
use super::exact::sqrt;
use super::host::{js_acos, js_sin};

const F_NEEDS: u8 = 2;

static IDENTITY: [f64; 16] = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0];

const NO_BONE: u32 = 0xFFFF_FFFF;
const NO_SLOT: u32 = 0xFFFF_FFFF;

// ---- Skeleton.update ------------------------------------------------------------------------
// table: n entries of [slot: u32, inverse: u32 (byte offset of 16 f64)]; slot NO_BONE = stock's
// `_identityMatrix` stand-in for a missing bone. out: n * 16 f32.

#[inline(always)]
unsafe fn bone_world(slot: u32) -> *const f64 {
    if slot == NO_BONE {
        IDENTITY.as_ptr()
    } else {
        world(slot as usize) as *const f64
    }
}

#[no_mangle]
pub unsafe extern "C" fn anim_skel_update(table: *const u32, n: usize, out: *mut f32) {
    let mut t = [0.0f64; 16];
    for i in 0..n {
        let slot = *table.add(i * 2);
        let inv = *table.add(i * 2 + 1) as usize as *const f64;
        mul(bone_world(slot), inv, t.as_mut_ptr());
        let o = out.add(i * 16);
        for k in 0..16 {
            *o.add(k) = t[k] as f32; // f64 math, then the Float32Array store's rounding
        }
    }
}

// ---- AnimationMixer -------------------------------------------------------------------------
// The per-action scalar logic (time, loop, weight, events) stays in three's JS. JS records one
// command per evaluated action; `anim_mix` then evaluates every track of every command, in order,
// accumulates into the PropertyMixer buffers (which live here, with the stock layout), and applies
// the active bindings into the slab's position / quaternion / scale columns.

// The host's Math.sin / Math.acos. Engines disagree in the last bit (Chrome 156 and Node 22 differ for
// sin), so the only sin that matches the host's JS is the host's. The names must not be `sin` / `acos`:
// those link silently against compiler-builtins' own libm instead of becoming imports.
#[inline(always)]
unsafe fn sin(x: f64) -> f64 {
    js_sin(x)
}
#[inline(always)]
unsafe fn acos(x: f64) -> f64 {
    js_acos(x)
}


/// Quaternion.slerpFlat, with dst == a allowed.
#[inline(always)]
unsafe fn slerp_flat(dst: *mut f64, a: *const f64, b: *const f64, t_in: f64) {
    let (mut x0, mut y0, mut z0, mut w0) = (*a, *a.add(1), *a.add(2), *a.add(3));
    let (mut x1, mut y1, mut z1, mut w1) = (*b, *b.add(1), *b.add(2), *b.add(3));
    let mut t = t_in;
    if w0 != w1 || x0 != x1 || y0 != y1 || z0 != z1 {
        let mut dot = x0 * x1 + y0 * y1 + z0 * z1 + w0 * w1;
        if dot < 0.0 {
            x1 = -x1;
            y1 = -y1;
            z1 = -z1;
            w1 = -w1;
            dot = -dot;
        }
        let mut s = 1.0 - t;
        if dot < 0.9995 {
            let theta = acos(dot);
            let sn = sin(theta);
            s = sin(s * theta) / sn;
            t = sin(t * theta) / sn;
            x0 = x0 * s + x1 * t;
            y0 = y0 * s + y1 * t;
            z0 = z0 * s + z1 * t;
            w0 = w0 * s + w1 * t;
        } else {
            x0 = x0 * s + x1 * t;
            y0 = y0 * s + y1 * t;
            z0 = z0 * s + z1 * t;
            w0 = w0 * s + w1 * t;
            let f = 1.0 / sqrt(x0 * x0 + y0 * y0 + z0 * z0 + w0 * w0);
            x0 *= f;
            y0 *= f;
            z0 *= f;
            w0 *= f;
        }
    }
    *dst = x0;
    *dst.add(1) = y0;
    *dst.add(2) = z0;
    *dst.add(3) = w0;
}

/// Quaternion.multiplyQuaternionsFlat
#[inline(always)]
unsafe fn mul_quat_flat(dst: *mut f64, a: *const f64, b: *const f64) {
    let (x0, y0, z0, w0) = (*a, *a.add(1), *a.add(2), *a.add(3));
    let (x1, y1, z1, w1) = (*b, *b.add(1), *b.add(2), *b.add(3));
    *dst = x0 * w1 + w0 * x1 + y0 * z1 - z0 * y1;
    *dst.add(1) = y0 * w1 + w0 * y1 + z0 * x1 - x0 * z1;
    *dst.add(2) = z0 * w1 + w0 * z1 + x0 * y1 - y0 * x1;
    *dst.add(3) = w0 * w1 - x0 * x1 - y0 * y1 - z0 * z1;
}

const K_LINEAR: u8 = 0;
const K_DISCRETE: u8 = 1;
const K_CUBIC: u8 = 2;
const K_QUAT: u8 = 3;

const MIX_LERP: u8 = 0;
const MIX_SLERP: u8 = 1;

const END_ZERO_SLOPE: u32 = 1;
const END_WRAP: u32 = 2;

/// One track of one action: keyframes, the interpolant's cached state, and where the result goes.
#[repr(C)]
pub struct Track {
    times: *const f32,
    values: *const f32,
    n: u32,
    stride: u8,
    kind: u8,
    mix: u8,
    _pad: u8,
    buf: *mut f64, // the PropertyMixer buffer; [-2] cumulativeWeight, [-1] cumulativeWeightAdditive
    cached: u32,   // Interpolant._cachedIndex
    off_prev: u32, // CubicInterpolant._offsetPrev
    off_next: u32, // CubicInterpolant._offsetNext
    w_prev: f64,   // CubicInterpolant._weightPrev
    w_next: f64,   // CubicInterpolant._weightNext
}

#[repr(C)]
pub struct Command {
    tracks: *mut Track,
    n: u32,
    flags: u32, // bit 0 additive, bits 8.. endingStart, bits 16.. endingEnd
    _pad: u32,
    t: f64,
    weight: f64,
}

#[repr(C)]
pub struct Apply {
    buf: *mut f64,
    dest: *mut f64,  // position / quaternion / scale of the target in the slab; null: JS stores the value
    flags: *mut u8,  // the target's slab flag byte
    stale: *mut u8,  // ROT_STALE byte of the target when dest is its quaternion, else null
    slot: u32,       // the target's slot, for the seam's dirty tracking; without a dest: NO_SLOT if there is no flag to set
    stride: u8,
    mix: u8,
    changed: u8, // out, without a dest: whether JS has to store the value
    _pad: u8,
}

// `pp[i]` with JS semantics: None is `undefined`.
#[inline(always)]
unsafe fn at(pp: *const f32, n: isize, i: isize) -> Option<f64> {
    if i < 0 || i >= n {
        None
    } else {
        Some(*pp.offset(i) as f64)
    }
}

// t < x and t >= x where x may be undefined (comparisons with undefined are false)
#[inline(always)]
fn lt(t: f64, x: Option<f64>) -> bool {
    match x {
        Some(v) => t < v,
        None => false,
    }
}
#[inline(always)]
fn ge(t: f64, x: Option<f64>) -> bool {
    match x {
        Some(v) => t >= v,
        None => false,
    }
}

#[inline(always)]
unsafe fn copy_sample(tr: &Track, index: isize) {
    let stride = tr.stride as isize;
    let v = tr.values.offset(index * stride);
    for i in 0..stride {
        *tr.buf.offset(i) = *v.offset(i) as f64;
    }
}

/// CubicInterpolant.intervalChanged_
#[inline(always)]
unsafe fn interval_changed(tr: &mut Track, i1: isize, t0: f64, t1: f64, es: u32, ee: u32) {
    let pp = tr.times;
    let n = tr.n as isize;
    let mut i_prev = i1 - 2;
    let mut i_next = i1 + 1;
    let t_prev = match at(pp, n, i_prev) {
        Some(v) => v,
        None => match es {
            END_ZERO_SLOPE => {
                i_prev = i1;
                2.0 * t0 - t1
            }
            END_WRAP => {
                i_prev = n - 2;
                t0 + *pp.offset(i_prev) as f64 - *pp.offset(i_prev + 1) as f64
            }
            _ => {
                i_prev = i1;
                t1
            }
        },
    };
    let t_next = match at(pp, n, i_next) {
        Some(v) => v,
        None => match ee {
            END_ZERO_SLOPE => {
                i_next = i1;
                2.0 * t1 - t0
            }
            END_WRAP => {
                i_next = 1;
                t1 + *pp.offset(1) as f64 - *pp as f64
            }
            _ => {
                i_next = i1 - 1;
                t0
            }
        },
    };
    let half_dt = (t1 - t0) * 0.5;
    let stride = tr.stride as isize;
    tr.w_prev = half_dt / (t0 - t_prev);
    tr.w_next = half_dt / (t_next - t1);
    tr.off_prev = (i_prev * stride) as u32;
    tr.off_next = (i_next * stride) as u32;
}

#[inline(always)]
unsafe fn interpolate(tr: &Track, i1: isize, t0: f64, t: f64, t1: f64) {
    let stride = tr.stride as isize;
    let values = tr.values;
    let result = tr.buf;
    let o1 = i1 * stride;
    let o0 = o1 - stride;
    match tr.kind {
        K_LINEAR => {
            let weight1 = (t - t0) / (t1 - t0);
            let weight0 = 1.0 - weight1;
            for i in 0..stride {
                *result.offset(i) = *values.offset(o0 + i) as f64 * weight0 + *values.offset(o1 + i) as f64 * weight1;
            }
        }
        K_DISCRETE => copy_sample(tr, i1 - 1),
        K_CUBIC => {
            let (o_p, o_n) = (tr.off_prev as isize, tr.off_next as isize);
            let (w_p, w_n) = (tr.w_prev, tr.w_next);
            let p = (t - t0) / (t1 - t0);
            let pp = p * p;
            let ppp = pp * p;
            let s_p = -w_p * ppp + 2.0 * w_p * pp - w_p * p;
            let s0 = (1.0 + w_p) * ppp + (-1.5 - 2.0 * w_p) * pp + (-0.5 + w_p) * p + 1.0;
            let s1 = (-1.0 - w_n) * ppp + (1.5 + w_n) * pp + 0.5 * p;
            let s_n = w_n * ppp - w_n * pp;
            for i in 0..stride {
                *result.offset(i) = s_p * *values.offset(o_p + i) as f64
                    + s0 * *values.offset(o0 + i) as f64
                    + s1 * *values.offset(o1 + i) as f64
                    + s_n * *values.offset(o_n + i) as f64;
            }
        }
        _ => {
            // QuaternionLinearInterpolant (stride 4)
            let alpha = (t - t0) / (t1 - t0);
            let a = [
                *values.offset(o0) as f64,
                *values.offset(o0 + 1) as f64,
                *values.offset(o0 + 2) as f64,
                *values.offset(o0 + 3) as f64,
            ];
            let b = [
                *values.offset(o1) as f64,
                *values.offset(o1 + 1) as f64,
                *values.offset(o1 + 2) as f64,
                *values.offset(o1 + 3) as f64,
            ];
            slerp_flat(result, a.as_ptr(), b.as_ptr(), alpha);
        }
    }
}

/// Interpolant.evaluate, label for label.
#[inline(always)]
unsafe fn evaluate(tr: &mut Track, t: f64, es: u32, ee: u32) {
    let pp = tr.times;
    let n = tr.n as isize;
    let mut i1 = tr.cached as isize;
    let mut t1 = at(pp, n, i1);
    let mut t0 = at(pp, n, i1 - 1);

    'validate_interval: {
        'seek: {
            let mut right: isize;
            'linear_scan: {
                if !lt(t, t1) {
                    'forward_scan: {
                        let give_up_at = i1 + 2;
                        loop {
                            if t1.is_none() {
                                if lt(t, t0) {
                                    break 'forward_scan;
                                }
                                // after end
                                i1 = n;
                                tr.cached = i1 as u32;
                                copy_sample(tr, i1 - 1);
                                return;
                            }
                            if i1 == give_up_at {
                                break;
                            }
                            t0 = t1;
                            i1 += 1;
                            t1 = at(pp, n, i1);
                            if lt(t, t1) {
                                break 'seek;
                            }
                        }
                        right = n;
                        break 'linear_scan;
                    }
                }
                if !ge(t, t0) {
                    let t1global = at(pp, n, 1);
                    if lt(t, t1global) {
                        i1 = 2;
                        t0 = t1global;
                    }
                    let give_up_at = i1 - 2;
                    loop {
                        if t0.is_none() {
                            // before start
                            tr.cached = 0;
                            copy_sample(tr, 0);
                            return;
                        }
                        if i1 == give_up_at {
                            break;
                        }
                        t1 = t0;
                        i1 -= 1;
                        t0 = at(pp, n, i1 - 1);
                        if ge(t, t0) {
                            break 'seek;
                        }
                    }
                    right = i1;
                    i1 = 0;
                    break 'linear_scan;
                }
                // the interval is valid
                break 'validate_interval;
            }
            // binary search
            while i1 < right {
                let mid = (i1 + right) >> 1;
                if lt(t, at(pp, n, mid)) {
                    right = mid;
                } else {
                    i1 = mid + 1;
                }
            }
            t1 = at(pp, n, i1);
            t0 = at(pp, n, i1 - 1);
            if t0.is_none() {
                tr.cached = 0;
                copy_sample(tr, 0);
                return;
            }
            if t1.is_none() {
                i1 = n;
                tr.cached = i1 as u32;
                copy_sample(tr, i1 - 1);
                return;
            }
        }
        tr.cached = i1 as u32;
        if tr.kind == K_CUBIC {
            interval_changed(tr, i1, t0.unwrap_or(f64::NAN), t1.unwrap_or(f64::NAN), es, ee);
        }
    }
    interpolate(tr, i1, t0.unwrap_or(f64::NAN), t, t1.unwrap_or(f64::NAN));
}

/// PropertyMixer._lerp / _slerp: buf[dst..] = mix(buf[dst..], buf[src..], t)
#[inline(always)]
unsafe fn mix_region(buf: *mut f64, dst: isize, src: isize, t: f64, stride: isize, mix: u8) {
    if mix == MIX_SLERP {
        slerp_flat(buf.offset(dst), buf.offset(dst), buf.offset(src), t);
    } else {
        let s = 1.0 - t;
        for i in 0..stride {
            let j = dst + i;
            *buf.offset(j) = *buf.offset(j) * s + *buf.offset(src + i) * t;
        }
    }
}

/// PropertyMixer._lerpAdditive / _slerpAdditive
#[inline(always)]
unsafe fn mix_region_additive(buf: *mut f64, dst: isize, src: isize, t: f64, stride: isize, mix: u8) {
    if mix == MIX_SLERP {
        let work = 5 * stride;
        mul_quat_flat(buf.offset(work), buf.offset(dst), buf.offset(src));
        slerp_flat(buf.offset(dst), buf.offset(dst), buf.offset(work), t);
    } else {
        for i in 0..stride {
            let j = dst + i;
            *buf.offset(j) = *buf.offset(j) + *buf.offset(src + i) * t;
        }
    }
}

/// PropertyMixer.accumulate
#[inline(always)]
unsafe fn accumulate(buf: *mut f64, stride: isize, mix: u8, accu_index: isize, weight: f64) {
    let offset = accu_index * stride + stride;
    let cw = buf.offset(-2);
    let mut current = *cw;
    if current == 0.0 {
        for i in 0..stride {
            *buf.offset(offset + i) = *buf.offset(i);
        }
        current = weight;
    } else {
        current += weight;
        let m = weight / current;
        mix_region(buf, offset, 0, m, stride, mix);
    }
    *cw = current;
}

/// PropertyMixer.accumulateAdditive
#[inline(always)]
unsafe fn accumulate_additive(buf: *mut f64, stride: isize, mix: u8, weight: f64) {
    let offset = stride * 4;
    let cwa = buf.offset(-1);
    if *cwa == 0.0 {
        for i in 0..stride {
            *buf.offset(offset + i) = 0.0;
        }
        if mix == MIX_SLERP {
            *buf.offset(offset + 3) = 1.0;
        }
    }
    mix_region_additive(buf, offset, 0, weight, stride, mix);
    *cwa += weight;
}

/// The evaluate + accumulate loops of AnimationAction._update for `ncmd` actions, then
/// PropertyMixer.apply for `napply` bindings (binding.setValue included).
#[no_mangle]
pub unsafe extern "C" fn anim_mix(cmds: *const Command, ncmd: usize, apply: *mut Apply, napply: usize, accu_index: u32) {
    for c in 0..ncmd {
        let cmd = &*cmds.add(c);
        let additive = cmd.flags & 1 != 0;
        let accu = ((cmd.flags >> 1) & 1) as isize;
        let es = (cmd.flags >> 8) & 0xff;
        let ee = (cmd.flags >> 16) & 0xff;
        let (t, weight) = (cmd.t, cmd.weight);
        for j in 0..cmd.n as usize {
            let tr = &mut *cmd.tracks.add(j);
            evaluate(tr, t, es, ee);
            let stride = tr.stride as isize;
            if additive {
                accumulate_additive(tr.buf, stride, tr.mix, weight);
            } else {
                accumulate(tr.buf, stride, tr.mix, accu, weight);
            }
        }
    }

    let accu_index = accu_index as isize;
    for k in 0..napply {
        let a = &mut *apply.add(k);
        let buf = a.buf;
        let stride = a.stride as isize;
        let offset = accu_index * stride + stride;
        let weight = *buf.offset(-2);
        let weight_additive = *buf.offset(-1);
        *buf.offset(-2) = 0.0;
        *buf.offset(-1) = 0.0;
        if weight < 1.0 {
            // accu < 1: blend with the original state
            mix_region(buf, offset, stride * 3, 1.0 - weight, stride, a.mix);
        }
        if weight_additive > 0.0 {
            mix_region_additive(buf, offset, 4 * stride, 1.0, stride, a.mix);
        }
        if a.dest.is_null() {
            a.changed = 0;
            for i in stride..stride + stride {
                if *buf.offset(i) != *buf.offset(i + stride) {
                    a.changed = 1;
                    if a.slot != NO_SLOT {
                        mark_needs_update(a.slot as usize); // targetObject.matrixWorldNeedsUpdate = true
                    }
                    break;
                }
            }
            continue;
        }
        for i in stride..stride + stride {
            if *buf.offset(i) != *buf.offset(i + stride) {
                // value has changed: binding.setValue( buffer, offset )
                for j in 0..stride {
                    *a.dest.offset(j) = *buf.offset(offset + j);
                }
                *a.flags |= F_NEEDS; // targetObject.matrixWorldNeedsUpdate = true
                mark_trs_written(a.slot as usize); // or the matrix pass skips the object
                if !a.stale.is_null() {
                    *a.stale = 1; // quaternion changed: the object's Euler is recomputed on its next read
                }
                break;
            }
        }
    }
}

// ---- SkinnedMesh.computeBoundingBox / computeBoundingSphere ---------------------------------
// The per-vertex chain getVertexPosition -> applyBoneTransform -> expandByPoint for a whole mesh.
// r188 applies the bone's inverse to the vector and then its world matrix (r187 applied their product, which has other bits).

/// Vector4.applyMatrix4: each row's sum is made from the left, two rows at a time.
#[inline(always)]
unsafe fn apply4(m: *const f64, v: [core::arch::wasm32::v128; 4]) -> (core::arch::wasm32::v128, core::arch::wasm32::v128) {
    use core::arch::wasm32::*;
    let col = |i: usize| (v128_load(m.add(i * 4) as *const v128), v128_load(m.add(i * 4 + 2) as *const v128));
    let ((a0, a1), (b0, b1), (c0, c1), (d0, d1)) = (col(0), col(1), col(2), col(3));
    (
        f64x2_add(f64x2_add(f64x2_add(f64x2_mul(a0, v[0]), f64x2_mul(b0, v[1])), f64x2_mul(c0, v[2])), f64x2_mul(d0, v[3])),
        f64x2_add(f64x2_add(f64x2_add(f64x2_mul(a1, v[0]), f64x2_mul(b1, v[1])), f64x2_mul(c1, v[2])), f64x2_mul(d1, v[3])),
    )
}

#[inline(always)]
fn js_min(a: f64, b: f64) -> f64 {
    // Math.min: NaN if either is NaN, -0 < +0
    if a != a || b != b {
        f64::NAN
    } else if a < b {
        a
    } else if b < a {
        b
    } else if a == 0.0 && b.is_sign_negative() {
        b
    } else {
        a
    }
}

#[inline(always)]
fn js_max(a: f64, b: f64) -> f64 {
    if a != a || b != b {
        f64::NAN
    } else if a > b {
        a
    } else if b > a {
        b
    } else if a == 0.0 && b.is_sign_positive() {
        b
    } else {
        a
    }
}

/// mode 0: box, out = min xyz, max xyz. mode 1: sphere, out = center xyz, radius.
/// index_kind: 0 u8, 1 u16, 2 f32. Strides are in elements
/// (an attribute's itemSize, or its interleaved buffer's stride).
/// Returns 0, or 1 when stock would have thrown (a bone index with no bone): the caller reruns stock.
#[no_mangle]
pub unsafe extern "C" fn anim_skin_bounds(
    table: *const u32,
    n: usize,
    bind: *const f64,
    bind_inverse: *const f64,
    position: *const f32,
    position_stride: usize,
    skin_index: *const u8,
    index_stride: usize,
    index_kind: u32,
    skin_weight: *const f32,
    weight_stride: usize,
    count: usize,
    mode: u32,
    out: *mut f64,
) -> u32 {
    use core::arch::wasm32::*;
    let bm = core::ptr::read(bind as *const [f64; 16]);
    let bi = core::ptr::read(bind_inverse as *const [f64; 16]);

    let (mut min, mut max) = ([f64::INFINITY; 3], [f64::NEG_INFINITY; 3]);
    let (mut center, mut radius) = ([0.0f64; 3], -1.0f64);

    for v in 0..count {
        let p = position.add(v * position_stride);
        let (x, y, z, w) = (*p as f64, *p.add(1) as f64, *p.add(2) as f64, 1.0f64);
        // _baseVector.applyMatrix4( bindMatrix )
        let bx = bm[0] * x + bm[4] * y + bm[8] * z + bm[12] * w;
        let by = bm[1] * x + bm[5] * y + bm[9] * z + bm[13] * w;
        let bz = bm[2] * x + bm[6] * y + bm[10] * z + bm[14] * w;
        let bw = bm[3] * x + bm[7] * y + bm[11] * z + bm[15] * w;

        let base = [f64x2_splat(bx), f64x2_splat(by), f64x2_splat(bz), f64x2_splat(bw)];
        let (mut txy, mut tz) = (f64x2_splat(0.0), 0.0f64);
        for k in 0..4 {
            let weight = *skin_weight.add(v * weight_stride + k) as f64;
            if weight != 0.0 {
                let bone = match index_kind {
                    0 => *skin_index.add(v * index_stride + k) as usize,
                    1 => *(skin_index as *const u16).add(v * index_stride + k) as usize,
                    _ => {
                        let f = *(skin_index as *const f32).add(v * index_stride + k);
                        if !(f >= 0.0 && f < n as f32) || f != (f as usize) as f32 {
                            return 1;
                        }
                        f as usize
                    }
                };
                if bone >= n || *table.add(bone * 2) == NO_BONE {
                    return 1;
                }
                // _vector4.copy( _baseVector ).applyMatrix4( boneInverse ).applyMatrix4( matrixWorld )
                let (xy, zw) = apply4(*table.add(bone * 2 + 1) as usize as *const f64, base);
                let local = [
                    f64x2_splat(f64x2_extract_lane::<0>(xy)),
                    f64x2_splat(f64x2_extract_lane::<1>(xy)),
                    f64x2_splat(f64x2_extract_lane::<0>(zw)),
                    f64x2_splat(f64x2_extract_lane::<1>(zw)),
                ];
                let (xy, zw) = apply4(bone_world(*table.add(bone * 2)), local);
                // target.addScaledVector( _vector4, weight )
                txy = f64x2_add(txy, f64x2_mul(xy, f64x2_splat(weight)));
                tz += f64x2_extract_lane::<0>(zw) * weight;
            }
        }
        let (tx, ty) = (f64x2_extract_lane::<0>(txy), f64x2_extract_lane::<1>(txy));
        // target.applyMatrix4( bindMatrixInverse )
        let iw = 1.0 / (bi[3] * tx + bi[7] * ty + bi[11] * tz + bi[15]);
        let px = (bi[0] * tx + bi[4] * ty + bi[8] * tz + bi[12]) * iw;
        let py = (bi[1] * tx + bi[5] * ty + bi[9] * tz + bi[13]) * iw;
        let pz = (bi[2] * tx + bi[6] * ty + bi[10] * tz + bi[14]) * iw;

        if mode == 0 {
            // Box3.expandByPoint
            min = [js_min(min[0], px), js_min(min[1], py), js_min(min[2], pz)];
            max = [js_max(max[0], px), js_max(max[1], py), js_max(max[2], pz)];
        } else if radius < 0.0 {
            // Sphere.expandByPoint on an empty sphere
            center = [px, py, pz];
            radius = 0.0;
        } else {
            let (dx, dy, dz) = (px - center[0], py - center[1], pz - center[2]);
            let length_sq = dx * dx + dy * dy + dz * dz;
            if length_sq > radius * radius {
                let length = sqrt(length_sq);
                let delta = (length - radius) * 0.5;
                let s = delta / length;
                center[0] += dx * s;
                center[1] += dy * s;
                center[2] += dz * s;
                radius += delta;
            }
        }
    }

    if mode == 0 {
        for i in 0..3 {
            *out.add(i) = min[i];
            *out.add(3 + i) = max[i];
        }
    } else {
        for i in 0..3 {
            *out.add(i) = center[i];
        }
        *out.add(3) = radius;
    }
    0
}
