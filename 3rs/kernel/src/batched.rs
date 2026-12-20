//! 3rs organ "batched": the per-instance phases of BatchedMesh (frustum cull + depth sort +
//! multi-draw list build, bounds over all instances, raycast broad phase) and of InstancedMesh
//! (bounds, raycast broad phase).
//!
//! BatchedMesh state lives in blocks of an arena of fixed-size memories, one kernel instance per
//! memory (see src/wasm/batched.js for the layout and why). Every `batched_*` call is handed the
//! address of the mesh's header, which holds the scalars of the call and the addresses of the
//! mesh's columns. InstancedMesh uses one shared scratch instance and the `batched_im_*` exports,
//! which take addresses as arguments.
//!
//! All arithmetic repeats three.js r187 operation for operation (Vector3.applyMatrix4,
//! Matrix4.getMaxScaleOnAxis, Sphere.applyMatrix4/union/expandByPoint, Box3.applyMatrix4/union,
//! Frustum.intersectsSphere, Ray.intersectSphere, Mesh.raycast's sphere test), in f64, left to
//! right, so results are bit-identical with the JS path.

use super::mul;
use core::arch::wasm32::{f64x2_extract_lane, f64x2_max, f64x2_min, f64x2_splat, f64x2_sqrt};

/// IEEE square root (= Math.sqrt). Stable `no_std` Rust has no scalar f64 sqrt (`f64::sqrt` is std,
/// `core::arch::wasm32::f64_sqrt` and `core::f64::math` are unstable), so this goes through the
/// stable simd128 intrinsic. Every export of this module enables simd128 so that it inlines.
#[inline]
#[target_feature(enable = "simd128")]
fn sqrt(x: f64) -> f64 {
    f64x2_extract_lane::<0>(f64x2_sqrt(f64x2_splat(x)))
}

// ---- header (u32 slots) ----------------------------------------------------------------------
const H_N: usize = 0; // _instanceInfo.length
const H_OPTS: usize = 1; // OPT_*
const H_SMUL: usize = 2; // bytesPerElement * multiDrawMultiplier
const H_CMUL: usize = 3; // multiDrawMultiplier
const H_MERGED: usize = 4; // out: _mergedDrawCount
const H_MISSING: usize = 6; // out: entries in the missing list
const H_GCOUNT: usize = 7; // valid geometry ids are 0..gcount
const P_PARAMS: usize = 16; // f64
const P_MATRICES: usize = 17; // f32 x16 per instance (the matrices texture)
const P_FLAGS: usize = 18; // u8 per instance
const P_GEOM: usize = 19; // i32 per instance
const P_INDIRECT: usize = 20; // u32 (the indirect texture)
const P_MSTARTS: usize = 21;
const P_MCOUNTS: usize = 22;
const P_GSTARTS: usize = 23; // merged draws
const P_GCOUNTS: usize = 24;
const P_GINST: usize = 25;
const P_KEYS_A: usize = 26; // u64 per instance, sort scratch
const P_KEYS_B: usize = 27;
const P_IDX_A: usize = 28; // u32 per instance, sort scratch / raycast candidates
const P_IDX_B: usize = 29;
const P_GT_I: usize = 30; // geometry table: i32 x4 (start, count, flags, -)
const P_GT_F: usize = 31; // geometry table: f64 x10 (sphere xyz r, box min xyz, max xyz)
const P_MISSING: usize = 32; // u32 per geometry

const OPT_CULL: u32 = 1;
const OPT_SORT: u32 = 2;
const OPT_DESC: u32 = 4;
const OPT_MERGED: u32 = 8;

const F_VISIBLE: u8 = 1;
const F_ACTIVE: u8 = 2;

const G_SPHERE: i32 = 1;
const G_BOX: i32 = 2;
const G_BAD: i32 = 4; // start/count are not int32, or the entry is not an object: JS path decides
const G_REPORTED: i32 = 8;

// params (f64 slots)
const Q_PLANES: usize = 0; // 6 x (nx, ny, nz, constant)
const Q_CAM: usize = 24;
const Q_FWD: usize = 27;
const Q_RAY: usize = 30; // recast origin xyz, direction xyz, (far-near)^2
const Q_WORLD: usize = 40; // mesh.matrixWorld
const Q_OUT: usize = 56;

const R_JS: i32 = -1; // result needs the stock JS path (NaN depth)
const R_MISSING: i32 = -2; // bounds missing for the geometries in the missing list; fill and call again
const R_BAD: i32 = -3; // an instance refers to a geometry the table cannot describe: JS path

static mut HIST: [u32; 6 * 2048] = [0; 6 * 2048];

#[inline]
#[target_feature(enable = "simd128")]
unsafe fn hv(h: *mut u32, i: usize) -> u32 {
    *h.add(i)
}

#[inline]
#[target_feature(enable = "simd128")]
unsafe fn hp<T>(h: *mut u32, i: usize) -> *mut T {
    *h.add(i) as usize as *mut T
}

// ---- JS number semantics ----------------------------------------------------------------------
// Math.max / Math.min: NaN if either operand is NaN, and -0 orders below +0. That is IEEE 754
// maximum / minimum, which is what wasm's f64.max / f64.min compute (Rust's f64::max is maxNum,
// which drops NaN). Stable Rust reaches the instruction through the simd128 lane-wise form; it is
// branch-free, which matters here: the three column norms of a rotation are equal up to rounding,
// so a compare-and-branch maximum mispredicts on every other instance.

#[inline]
#[target_feature(enable = "simd128")]
fn js_max(a: f64, b: f64) -> f64 {
    f64x2_extract_lane::<0>(f64x2_max(f64x2_splat(a), f64x2_splat(b)))
}

#[inline]
#[target_feature(enable = "simd128")]
fn js_min(a: f64, b: f64) -> f64 {
    f64x2_extract_lane::<0>(f64x2_min(f64x2_splat(a), f64x2_splat(b)))
}

// ---- shared per-instance math -----------------------------------------------------------------

#[inline]
#[target_feature(enable = "simd128")]
unsafe fn load(m: *const f32) -> [f64; 16] {
    let mut e = [0.0f64; 16];
    let mut k = 0;
    while k < 16 {
        e[k] = *m.add(k) as f64;
        k += 1;
    }
    e
}

/// Vector3.applyMatrix4
#[inline]
#[target_feature(enable = "simd128")]
fn apply(e: &[f64; 16], x: f64, y: f64, z: f64) -> [f64; 3] {
    let w = 1.0 / (e[3] * x + e[7] * y + e[11] * z + e[15]);
    [
        (e[0] * x + e[4] * y + e[8] * z + e[12]) * w,
        (e[1] * x + e[5] * y + e[9] * z + e[13]) * w,
        (e[2] * x + e[6] * y + e[10] * z + e[14]) * w,
    ]
}

/// Matrix4.getMaxScaleOnAxis
#[inline]
#[target_feature(enable = "simd128")]
fn max_scale(e: &[f64; 16]) -> f64 {
    let sx = e[0] * e[0] + e[1] * e[1] + e[2] * e[2];
    let sy = e[4] * e[4] + e[5] * e[5] + e[6] * e[6];
    let sz = e[8] * e[8] + e[9] * e[9] + e[10] * e[10];
    sqrt(js_max(js_max(sx, sy), sz))
}

/// Sphere.applyMatrix4; s = (x, y, z, radius)
#[inline]
#[target_feature(enable = "simd128")]
fn sphere_apply(e: &[f64; 16], s: &[f64; 4]) -> [f64; 4] {
    let c = apply(e, s[0], s[1], s[2]);
    [c[0], c[1], c[2], s[3] * max_scale(e)]
}

/// Sphere.expandByPoint
#[inline]
#[target_feature(enable = "simd128")]
fn sphere_expand(t: &mut [f64; 4], p: [f64; 3]) {
    if t[3] < 0.0 {
        t[0] = p[0];
        t[1] = p[1];
        t[2] = p[2];
        t[3] = 0.0;
        return;
    }
    let v = [p[0] - t[0], p[1] - t[1], p[2] - t[2]];
    let length_sq = v[0] * v[0] + v[1] * v[1] + v[2] * v[2];
    if length_sq > t[3] * t[3] {
        let length = sqrt(length_sq);
        let delta = (length - t[3]) * 0.5;
        let s = delta / length;
        t[0] += v[0] * s;
        t[1] += v[1] * s;
        t[2] += v[2] * s;
        t[3] += delta;
    }
}

/// Sphere.union
#[inline]
#[target_feature(enable = "simd128")]
fn sphere_union(t: &mut [f64; 4], s: &[f64; 4]) {
    if s[3] < 0.0 {
        return;
    }
    if t[3] < 0.0 {
        *t = *s;
        return;
    }
    if t[0] == s[0] && t[1] == s[1] && t[2] == s[2] {
        t[3] = js_max(t[3], s[3]);
    } else {
        // _v2.subVectors( sphere.center, this.center ).setLength( sphere.radius )
        let mut v = [s[0] - t[0], s[1] - t[1], s[2] - t[2]];
        let mut len = sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
        if len == 0.0 || len != len {
            len = 1.0; // `length() || 1`
        }
        let inv = 1.0 / len;
        v[0] *= inv;
        v[1] *= inv;
        v[2] *= inv;
        v[0] *= s[3];
        v[1] *= s[3];
        v[2] *= s[3];
        sphere_expand(t, [s[0] + v[0], s[1] + v[1], s[2] + v[2]]);
        sphere_expand(t, [s[0] - v[0], s[1] - v[1], s[2] - v[2]]);
    }
}

/// Box3.applyMatrix4; b = (min xyz, max xyz)
#[inline]
#[target_feature(enable = "simd128")]
fn box_apply(e: &[f64; 16], b: &[f64; 6]) -> [f64; 6] {
    if b[3] < b[0] || b[4] < b[1] || b[5] < b[2] {
        return *b;
    }
    let inf = f64::INFINITY;
    let mut r = [inf, inf, inf, -inf, -inf, -inf];
    let mut k = 0;
    while k < 8 {
        let x = if k & 4 != 0 { b[3] } else { b[0] };
        let y = if k & 2 != 0 { b[4] } else { b[1] };
        let z = if k & 1 != 0 { b[5] } else { b[2] };
        let p = apply(e, x, y, z);
        r[0] = js_min(r[0], p[0]);
        r[1] = js_min(r[1], p[1]);
        r[2] = js_min(r[2], p[2]);
        r[3] = js_max(r[3], p[0]);
        r[4] = js_max(r[4], p[1]);
        r[5] = js_max(r[5], p[2]);
        k += 1;
    }
    r
}

/// Box3.union
#[inline]
#[target_feature(enable = "simd128")]
fn box_union(t: &mut [f64; 6], b: &[f64; 6]) {
    t[0] = js_min(t[0], b[0]);
    t[1] = js_min(t[1], b[1]);
    t[2] = js_min(t[2], b[2]);
    t[3] = js_max(t[3], b[3]);
    t[4] = js_max(t[4], b[4]);
    t[5] = js_max(t[5], b[5]);
}

/// The bounding-sphere gate at the top of Mesh.raycast. `ray` = recast origin, direction,
/// (far - near) ** 2. `s` is the sphere already in world space.
#[inline]
#[target_feature(enable = "simd128")]
fn ray_gate(ray: &[f64; 7], s: &[f64; 4]) -> bool {
    let (ox, oy, oz) = (ray[0], ray[1], ray[2]);
    let (dx, dy, dz) = (ray[3], ray[4], ray[5]);
    let r = s[3];
    // _sphere.containsPoint( _ray.origin )
    let (ex, ey, ez) = (ox - s[0], oy - s[1], oz - s[2]);
    if ex * ex + ey * ey + ez * ez <= r * r {
        return true;
    }
    // _ray.intersectSphere( _sphere, _sphereHitAt )
    if r < 0.0 {
        return false;
    }
    let (vx, vy, vz) = (s[0] - ox, s[1] - oy, s[2] - oz);
    let tca = vx * dx + vy * dy + vz * dz;
    let d2 = (vx * vx + vy * vy + vz * vz) - tca * tca;
    let radius2 = r * r;
    if d2 > radius2 {
        return false;
    }
    let thc = sqrt(radius2 - d2);
    let t0 = tca - thc;
    let t1 = tca + thc;
    if t1 < 0.0 {
        return false;
    }
    let t = if t0 < 0.0 { t1 } else { t0 };
    let (hx, hy, hz) = (ox + dx * t, oy + dy * t, oz + dz * t);
    // _ray.origin.distanceToSquared( _sphereHitAt ) > ( far - near ) ** 2
    let (gx, gy, gz) = (ox - hx, oy - hy, oz - hz);
    if gx * gx + gy * gy + gz * gz > ray[6] {
        return false;
    }
    true
}

// ---- geometry table ---------------------------------------------------------------------------

/// Looks an instance's geometry up. Err(R_BAD) when the table cannot describe it, Err(R_MISSING)
/// when three has not computed the bounds in `need` for it yet.
#[inline]
#[target_feature(enable = "simd128")]
unsafe fn geo(gt_i: *const i32, gcount: i32, g: i32, need: i32) -> Result<*const i32, i32> {
    if g < 0 || g >= gcount {
        return Err(R_BAD);
    }
    let e = gt_i.add(g as usize * 4);
    let f = *e.add(2);
    if f & (G_BAD | need) != need {
        return Err(if f & G_BAD != 0 { R_BAD } else { R_MISSING });
    }
    Ok(e)
}

/// An instance hit a geometry without bounds. Stock computes and caches those lazily, in JS, the
/// first time an instance uses them; this lists every such geometry the selected instances use
/// (up to the first instance stock would fail on), so that JS can do the same and call again.
#[cold]
#[inline(never)]
unsafe fn missing(h: *mut u32, code: i32, need: i32, select: u8) -> i32 {
    if code != R_MISSING {
        return code;
    }
    let n = hv(h, H_N) as usize;
    let gcount = hv(h, H_GCOUNT) as i32;
    let flags: *const u8 = hp(h, P_FLAGS);
    let geom: *const i32 = hp(h, P_GEOM);
    let gt_i: *mut i32 = hp(h, P_GT_I);
    let list: *mut u32 = hp(h, P_MISSING);
    let mut m = 0usize;
    for i in 0..n {
        if *flags.add(i) & select != select {
            continue;
        }
        let g = *geom.add(i);
        if g < 0 || g >= gcount {
            break;
        }
        let f = gt_i.add(g as usize * 4 + 2);
        if *f & G_BAD != 0 {
            break;
        }
        if *f & need != need && *f & G_REPORTED == 0 {
            *f |= G_REPORTED;
            *list.add(m) = g as u32;
            m += 1;
        }
    }
    *h.add(H_MISSING) = m as u32;
    R_MISSING
}

// ---- sort -------------------------------------------------------------------------------------

/// Stable sort of (key, idx) pairs by key ascending. Returns which buffer pair holds the result.
/// Array.prototype.sort with `a.z - b.z` is a stable sort by z when no z is NaN; ties (equal z,
/// which includes +0 against -0) keep instance order. The keys already encode that order.
#[target_feature(enable = "simd128")]
unsafe fn sort_pairs(ka: *mut u64, ia: *mut u32, kb: *mut u64, ib: *mut u32, m: usize) -> (*mut u64, *mut u32) {
    if m < 64 {
        let mut i = 1;
        while i < m {
            let k = *ka.add(i);
            let v = *ia.add(i);
            let mut j = i;
            while j > 0 && *ka.add(j - 1) > k {
                *ka.add(j) = *ka.add(j - 1);
                *ia.add(j) = *ia.add(j - 1);
                j -= 1;
            }
            *ka.add(j) = k;
            *ia.add(j) = v;
            i += 1;
        }
        return (ka, ia);
    }
    let hist = &raw mut HIST as *mut u32;
    core::ptr::write_bytes(hist, 0, 6 * 2048);
    for i in 0..m {
        let k = *ka.add(i);
        *hist.add((k & 2047) as usize) += 1;
        *hist.add(2048 + ((k >> 11) & 2047) as usize) += 1;
        *hist.add(4096 + ((k >> 22) & 2047) as usize) += 1;
        *hist.add(6144 + ((k >> 33) & 2047) as usize) += 1;
        *hist.add(8192 + ((k >> 44) & 2047) as usize) += 1;
        *hist.add(10240 + (k >> 55) as usize) += 1;
    }
    let (mut sk, mut si, mut dk, mut di) = (ka, ia, kb, ib);
    let k0 = *ka;
    for d in 0..6usize {
        let shift = 11 * d as u32;
        let h = hist.add(d * 2048);
        if *h.add(((k0 >> shift) & 2047) as usize) as usize == m {
            continue; // every key has the same digit here
        }
        let mut sum = 0u32;
        for b in 0..2048 {
            let c = *h.add(b);
            *h.add(b) = sum;
            sum += c;
        }
        for i in 0..m {
            let k = *sk.add(i);
            let slot = h.add(((k >> shift) & 2047) as usize);
            let p = *slot as usize;
            *slot += 1;
            *dk.add(p) = k;
            *di.add(p) = *si.add(i);
        }
        core::mem::swap(&mut sk, &mut dk);
        core::mem::swap(&mut si, &mut di);
    }
    (sk, si)
}

// ---- BatchedMesh: cull + sort + draw list -----------------------------------------------------

struct Emit {
    merged: bool,
    smul: i64,
    cmul: i64,
    indirect: *mut u32,
    starts: *mut i32,
    counts: *mut i32,
    gstarts: *mut i32,
    gcounts: *mut i32,
    ginst: *mut i32,
    count: usize,
    mcount: usize,
}

impl Emit {
    #[inline]
    #[target_feature(enable = "simd128")]
    unsafe fn push(&mut self, e: *const i32, i: u32) {
        let start = *e as i64 * self.smul;
        let count = *e.add(1) as i64 * self.cmul;
        if self.merged {
            let mc = self.mcount;
            if mc > 0 && *self.gstarts.add(mc - 1) as i64 == start && *self.gcounts.add(mc - 1) as i64 == count {
                let p = self.ginst.add(mc - 1);
                *p = (*p).wrapping_add(1);
            } else {
                *self.gstarts.add(mc) = start as i32;
                *self.gcounts.add(mc) = count as i32;
                *self.ginst.add(mc) = 1;
                self.mcount = mc + 1;
            }
        } else {
            *self.starts.add(self.count) = start as i32;
            *self.counts.add(self.count) = count as i32;
        }
        *self.indirect.add(self.count) = i;
        self.count += 1;
    }
}

/// One call per BatchedMesh per render: BatchedMesh._updateDrawParameters from the frustum on.
/// Returns _multiDrawCount, or a negative R_* code (then the draw lists hold at most a prefix of what
/// the stock path, which runs next, writes again).
#[no_mangle]
#[target_feature(enable = "simd128")]
pub unsafe extern "C" fn batched_update(h: *mut u32) -> i32 {
    let n = hv(h, H_N) as usize;
    let opts = hv(h, H_OPTS);
    let cull = opts & OPT_CULL != 0;
    let sort = opts & OPT_SORT != 0;
    let gcount = hv(h, H_GCOUNT) as i32;

    let need = if sort || cull { G_SPHERE } else { 0 };

    let q: *const f64 = hp(h, P_PARAMS);
    let mats: *const f32 = hp(h, P_MATRICES);
    let flags: *const u8 = hp(h, P_FLAGS);
    let geom: *const i32 = hp(h, P_GEOM);
    let gt_i: *const i32 = hp(h, P_GT_I);
    let gt_f: *const f64 = hp(h, P_GT_F);

    let mut out = Emit {
        merged: opts & OPT_MERGED != 0,
        smul: hv(h, H_SMUL) as i32 as i64,
        cmul: hv(h, H_CMUL) as i32 as i64,
        indirect: hp(h, P_INDIRECT),
        starts: hp(h, P_MSTARTS),
        counts: hp(h, P_MCOUNTS),
        gstarts: hp(h, P_GSTARTS),
        gcounts: hp(h, P_GCOUNTS),
        ginst: hp(h, P_GINST),
        count: 0,
        mcount: 0,
    };

    let planes = core::ptr::read(q.add(Q_PLANES) as *const [f64; 24]);
    const VA: u8 = F_VISIBLE | F_ACTIVE;
    let ia: *mut u32 = hp(h, P_IDX_A);

    // Pass 1 selects the instances to draw (ids, and depth keys when sorting) into scratch columns;
    // pass 2 writes the draw list. The frustum test evaluates all six planes and feeds the result
    // into the cursor increment instead of branching: Frustum.intersectsSphere returns at the first
    // plane that rejects, which is the same answer, but which plane that is varies from instance to
    // instance and a branch per plane mispredicts about twice per culled instance.
    if sort {
        let cam = core::ptr::read(q.add(Q_CAM) as *const [f64; 3]);
        let fwd = core::ptr::read(q.add(Q_FWD) as *const [f64; 3]);
        let desc = opts & OPT_DESC != 0;
        let ka: *mut u64 = hp(h, P_KEYS_A);
        let mut m = 0usize;

        for i in 0..n {
            if *flags.add(i) & VA != VA {
                continue;
            }
            let g = *geom.add(i);
            if let Err(r) = geo(gt_i, gcount, g, need) {
                return missing(h, r, need, VA);
            }
            let s = gt_f.add(g as usize * 10);
            let (x, y, z) = (*s, *s.add(1), *s.add(2));
            let e = mats.add(i * 16);
            let (e3, e7, e11, e15) = (*e.add(3) as f64, *e.add(7) as f64, *e.add(11) as f64, *e.add(15) as f64);
            let w = 1.0 / (e3 * x + e7 * y + e11 * z + e15);
            let (e0, e1, e2) = (*e as f64, *e.add(1) as f64, *e.add(2) as f64);
            let (e4, e5, e6) = (*e.add(4) as f64, *e.add(5) as f64, *e.add(6) as f64);
            let (e8, e9, e10) = (*e.add(8) as f64, *e.add(9) as f64, *e.add(10) as f64);
            let cx = (e0 * x + e4 * y + e8 * z + *e.add(12) as f64) * w;
            let cy = (e1 * x + e5 * y + e9 * z + *e.add(13) as f64) * w;
            let cz = (e2 * x + e6 * y + e10 * z + *e.add(14) as f64) * w;

            let mut culled = false;
            if cull {
                let sx = e0 * e0 + e1 * e1 + e2 * e2;
                let sy = e4 * e4 + e5 * e5 + e6 * e6;
                let sz = e8 * e8 + e9 * e9 + e10 * e10;
                let neg_radius = -(*s.add(3) * sqrt(js_max(js_max(sx, sy), sz)));
                let mut p = 0;
                while p < 24 {
                    let distance = planes[p] * cx + planes[p + 1] * cy + planes[p + 2] * cz + planes[p + 3];
                    culled |= distance < neg_radius;
                    p += 4;
                }
            }

            // _temp.subVectors( _sphere.center, _cameraPosition ).dot( _forward )
            let depth = (cx - cam[0]) * fwd[0] + (cy - cam[1]) * fwd[1] + (cz - cam[2]) * fwd[2];
            if depth != depth && !culled {
                return R_JS; // a NaN makes the comparator inconsistent: only the engine's own sort reproduces that
            }
            let bits = (depth + 0.0).to_bits(); // -0 and +0 compare equal
            let key = if bits >> 63 != 0 { !bits } else { bits | (1u64 << 63) };
            *ka.add(m) = if desc { !key } else { key };
            *ia.add(m) = i as u32;
            m += !culled as usize;
        }

        let (_, si) = sort_pairs(ka, ia, hp(h, P_KEYS_B), hp(h, P_IDX_B), m);
        for k in 0..m {
            let i = *si.add(k);
            let g = *geom.add(i as usize);
            out.push(gt_i.add(g as usize * 4), i);
        }
    } else if cull {
        let mut m = 0usize;
        for i in 0..n {
            if *flags.add(i) & VA != VA {
                continue;
            }
            let g = *geom.add(i);
            if let Err(r) = geo(gt_i, gcount, g, need) {
                return missing(h, r, need, VA);
            }
            let e = load(mats.add(i * 16));
            let c = sphere_apply(&e, &core::ptr::read(gt_f.add(g as usize * 10) as *const [f64; 4]));
            let neg_radius = -c[3];
            let mut culled = false;
            let mut p = 0;
            while p < 24 {
                let distance = planes[p] * c[0] + planes[p + 1] * c[1] + planes[p + 2] * c[2] + planes[p + 3];
                culled |= distance < neg_radius;
                p += 4;
            }
            *ia.add(m) = i as u32;
            m += !culled as usize;
        }
        for k in 0..m {
            let i = *ia.add(k);
            let g = *geom.add(i as usize);
            out.push(gt_i.add(g as usize * 4), i);
        }
    } else {
        for i in 0..n {
            if *flags.add(i) & VA != VA {
                continue;
            }
            let g = *geom.add(i);
            match geo(gt_i, gcount, g, need) {
                Ok(e) => out.push(e, i as u32),
                Err(r) => return r,
            }
        }
    }

    *h.add(H_MERGED) = out.mcount as u32;
    out.count as i32
}

// ---- BatchedMesh: bounds over all active instances --------------------------------------------

/// kind 0: computeBoundingBox, 1: computeBoundingSphere. Result in params[Q_OUT..].
#[no_mangle]
#[target_feature(enable = "simd128")]
pub unsafe extern "C" fn batched_bounds(h: *mut u32, kind: u32) -> i32 {
    let need = if kind == 0 { G_BOX } else { G_SPHERE };
    let n = hv(h, H_N) as usize;
    let gcount = hv(h, H_GCOUNT) as i32;
    let q: *mut f64 = hp(h, P_PARAMS);
    let mats: *const f32 = hp(h, P_MATRICES);
    let flags: *const u8 = hp(h, P_FLAGS);
    let geom: *const i32 = hp(h, P_GEOM);
    let gt_i: *const i32 = hp(h, P_GT_I);
    let gt_f: *const f64 = hp(h, P_GT_F);

    if kind == 0 {
        let inf = f64::INFINITY;
        let mut t = [inf, inf, inf, -inf, -inf, -inf];
        for i in 0..n {
            if *flags.add(i) & F_ACTIVE == 0 {
                continue;
            }
            let g = *geom.add(i);
            if let Err(r) = geo(gt_i, gcount, g, need) {
                return missing(h, r, need, F_ACTIVE);
            }
            let e = load(mats.add(i * 16));
            let b = box_apply(&e, &core::ptr::read(gt_f.add(g as usize * 10 + 4) as *const [f64; 6]));
            box_union(&mut t, &b);
        }
        core::ptr::write(q.add(Q_OUT) as *mut [f64; 6], t);
    } else {
        let mut t = [0.0, 0.0, 0.0, -1.0];
        for i in 0..n {
            if *flags.add(i) & F_ACTIVE == 0 {
                continue;
            }
            let g = *geom.add(i);
            if let Err(r) = geo(gt_i, gcount, g, need) {
                return missing(h, r, need, F_ACTIVE);
            }
            let e = load(mats.add(i * 16));
            let s = sphere_apply(&e, &core::ptr::read(gt_f.add(g as usize * 10) as *const [f64; 4]));
            sphere_union(&mut t, &s);
        }
        core::ptr::write(q.add(Q_OUT) as *mut [f64; 4], t);
    }
    0
}

// ---- BatchedMesh: raycast broad phase ---------------------------------------------------------

/// Writes the ids of the visible, active instances that pass Mesh.raycast's bounding-sphere gate
/// (ascending) to the IDX_A column and returns how many. JS runs the stock per-instance raycast on
/// those; for every other instance stock's Mesh.raycast returns at that gate.
#[no_mangle]
#[target_feature(enable = "simd128")]
pub unsafe extern "C" fn batched_raycast(h: *mut u32) -> i32 {
    const VA: u8 = F_VISIBLE | F_ACTIVE;
    let need = G_SPHERE | G_BOX;
    let n = hv(h, H_N) as usize;
    let gcount = hv(h, H_GCOUNT) as i32;
    let q: *const f64 = hp(h, P_PARAMS);
    let mats: *const f32 = hp(h, P_MATRICES);
    let flags: *const u8 = hp(h, P_FLAGS);
    let geom: *const i32 = hp(h, P_GEOM);
    let gt_i: *const i32 = hp(h, P_GT_I);
    let gt_f: *const f64 = hp(h, P_GT_F);
    let out: *mut u32 = hp(h, P_IDX_A);
    let ray = core::ptr::read(q.add(Q_RAY) as *const [f64; 7]);
    let world = q.add(Q_WORLD);
    let mut c = 0usize;
    for i in 0..n {
        if *flags.add(i) & VA != VA {
            continue;
        }
        let g = *geom.add(i);
        if let Err(r) = geo(gt_i, gcount, g, need) {
            return missing(h, r, need, VA);
        }
        let local = load(mats.add(i * 16));
        let mut e = [0.0f64; 16];
        mul(world, local.as_ptr(), e.as_mut_ptr());
        let s = sphere_apply(&e, &core::ptr::read(gt_f.add(g as usize * 10) as *const [f64; 4]));
        if ray_gate(&ray, &s) {
            *out.add(c) = i as u32;
            c += 1;
        }
    }
    c as i32
}

// ---- InstancedMesh (shared scratch instance; addresses are arguments) --------------------------

/// kind 0: computeBoundingBox (geo = geometry.boundingBox, 6 f64), 1: computeBoundingSphere
/// (geo = geometry.boundingSphere, 4 f64). `out` receives 6 or 4 f64.
#[no_mangle]
#[target_feature(enable = "simd128")]
pub unsafe extern "C" fn batched_im_bounds(kind: u32, mats: *const f32, n: usize, geo: *const f64, out: *mut f64) {
    if kind == 0 {
        let inf = f64::INFINITY;
        let gb = core::ptr::read(geo as *const [f64; 6]);
        let mut t = [inf, inf, inf, -inf, -inf, -inf];
        for i in 0..n {
            let e = load(mats.add(i * 16));
            let b = box_apply(&e, &gb);
            box_union(&mut t, &b);
        }
        core::ptr::write(out as *mut [f64; 6], t);
    } else {
        let gs = core::ptr::read(geo as *const [f64; 4]);
        let mut t = [0.0, 0.0, 0.0, -1.0];
        for i in 0..n {
            let e = load(mats.add(i * 16));
            let s = sphere_apply(&e, &gs);
            sphere_union(&mut t, &s);
        }
        core::ptr::write(out as *mut [f64; 4], t);
    }
}

/// q = ray (7 f64), pad, matrixWorld (16 f64 at q+8), geometry.boundingSphere (4 f64 at q+24).
/// Writes passing instance ids (ascending) to `out`, returns the count.
#[no_mangle]
#[target_feature(enable = "simd128")]
pub unsafe extern "C" fn batched_im_raycast(mats: *const f32, n: usize, q: *const f64, out: *mut u32) -> usize {
    let ray = core::ptr::read(q as *const [f64; 7]);
    let world = q.add(8);
    let gs = core::ptr::read(q.add(24) as *const [f64; 4]);
    let mut c = 0usize;
    for i in 0..n {
        let local = load(mats.add(i * 16));
        let mut e = [0.0f64; 16];
        mul(world, local.as_ptr(), e.as_mut_ptr());
        let s = sphere_apply(&e, &gs);
        if ray_gate(&ray, &s) {
            *out.add(c) = i as u32;
            c += 1;
        }
    }
    c
}
