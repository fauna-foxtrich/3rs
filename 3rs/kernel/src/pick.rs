//! 3rs organ `picking`: the ray loops that `raycast` (BVH over plain triangle meshes) and `batched` (instances) leave to
//! stock: lines, points, and triangles of morphed, skinned and integer meshes. Compiled into the raycast module.
//!
//! src/wasm/pickrays.js copies the attributes in as flat f64 arrays (vertices `p`: xyz xyz ...), so nothing here knows
//! about types, strides or normalizing. The ray functions return *candidates*: the glue then runs three's own per-hit
//! code on each, on the live data, so every hit record is built by the same code as before. Decisions are three r188's
//! arithmetic, operation for operation. Comparisons keep three's direction, so that NaN falls on the same side.

use crate::exact::{abs, sqrt};
use core::arch::wasm32::*;

type V3 = [f64; 3];
type M4 = [f64; 16];
const STOCK: u32 = 0xffff_ffff; // an index beyond the vertices: the caller runs stock
const LOOP: u32 = 0xffff_fffe; // candidate number of a LineLoop's closing segment

/// Math.min / Math.max: wasm's f64x2.min / max have JavaScript's rules for NaN and signed zero.
#[inline(always)]
fn jmin(a: f64, b: f64) -> f64 {
    f64x2_extract_lane::<0>(f64x2_min(f64x2_splat(a), f64x2_splat(b)))
}
#[inline(always)]
fn jmax(a: f64, b: f64) -> f64 {
    f64x2_extract_lane::<0>(f64x2_max(f64x2_splat(a), f64x2_splat(b)))
}
#[inline(always)]
fn sub(a: &V3, b: &V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
#[inline(always)]
fn dot(a: &V3, b: &V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

/// Vertex number i of the drawn range. None: there is no such vertex.
#[inline(always)]
unsafe fn at(p: *const V3, n: usize, idx: *const u32, i: usize) -> Option<V3> {
    let v = if idx.is_null() { i } else { *idx.add(i) as usize };
    if v < n { Some(*p.add(v)) } else { None }
}

// ---- getVertexAttribute( 'position' ), for every vertex at once --------------------------------------------------

/// dst += ( relative ? src : src - base ) * influence, over n numbers: one morph target of Mesh.getVertexAttribute.
#[no_mangle]
pub unsafe extern "C" fn pick_morph(dst: *mut f64, src: *const f64, base: *const f64, n: usize, influence: f64, relative: u32) {
    for i in 0..n {
        let x = *src.add(i);
        *dst.add(i) += (if relative != 0 { x } else { x - *base.add(i) }) * influence;
    }
}

/// Vector4.applyMatrix4
#[inline(always)]
fn apply(e: &M4, v: &[f64; 4]) -> [f64; 4] {
    core::array::from_fn(|c| e[c] * v[0] + e[c + 4] * v[1] + e[c + 8] * v[2] + e[c + 12] * v[3])
}

/// SkinnedMesh.applyBoneTransform on n vertices. index, weight: four per vertex. bones: boneInverse and matrixWorld of
/// each, applied to the vector one after the other. bind: bindMatrix, bindMatrixInverse. 1: a bone that is not there (stock throws).
#[no_mangle]
pub unsafe extern "C" fn pick_skin(p: *mut V3, n: usize, index: *const f64, weight: *const f64, bones: *const [M4; 2], n_bones: usize, bind: *const M4) -> u32 {
    let (m, inv) = (&*bind, &*bind.add(1));
    for v in 0..n {
        let [x, y, z] = *p.add(v);
        let b = apply(m, &[x, y, z, 1.0]);
        let mut t = [0.0; 3];
        for k in v * 4..v * 4 + 4 {
            let w = *weight.add(k);
            if w != 0.0 {
                let f = *index.add(k);
                let bone = f as usize; // saturates; NaN gives 0
                if bone as f64 != f || bone >= n_bones {
                    return 1;
                }
                let [inverse, world] = &*bones.add(bone);
                let q = apply(world, &apply(inverse, &b));
                for c in 0..3 {
                    t[c] += q[c] * w;
                }
            }
        }
        // Vector3.applyMatrix4( bindMatrixInverse )
        let [x, y, z] = t;
        let w = 1.0 / (inv[3] * x + inv[7] * y + inv[11] * z + inv[15]);
        for c in 0..3 {
            (*p.add(v))[c] = (inv[c] * x + inv[c + 4] * y + inv[c + 8] * z + inv[c + 12]) * w;
        }
    }
    0
}

// ---- rays ----------------------------------------------------------------------------------------
// p, n: the vertices; idx: vertex numbers of the range, or null (the range is the vertices); m: its length.
// o, d: origin and direction in local space; limit: squared threshold. Returns the number of candidates in `out`.

/// Ray.distanceSqToSegment, the distance only.
#[inline(never)]
fn segment(o: &V3, d: &V3, v0: &V3, v1: &V3) -> f64 {
    let center = [(v0[0] + v1[0]) * 0.5, (v0[1] + v1[1]) * 0.5, (v0[2] + v1[2]) * 0.5];
    let e = sub(v1, v0);
    let length = sqrt(dot(&e, &e)); // also v0.distanceTo( v1 ): the squares do not see the sign
    let inv = 1.0 / if length > 0.0 { length } else { 1.0 }; // `length() || 1`: 0 and NaN are falsy
    let dir = [e[0] * inv, e[1] * inv, e[2] * inv];
    let diff = sub(o, &center);

    let ext = length * 0.5;
    let a01 = -dot(d, &dir);
    let b0 = dot(&diff, d);
    let b1 = -dot(&diff, &dir);
    let c = dot(&diff, &diff);
    let det = abs(1.0 - a01 * a01);

    // regions 1 to 5 and the parallel case share their last line
    let far = |s0: f64, s1: f64| -s0 * s0 + s1 * (s1 + 2.0 * b1) + c;

    if det > 0.0 {
        let mut s0 = a01 * b1 - b0;
        let mut s1 = a01 * b0 - b1;
        let ext_det = ext * det;
        if s0 >= 0.0 {
            if s1 >= -ext_det {
                if s1 <= ext_det {
                    let inv_det = 1.0 / det;
                    s0 *= inv_det;
                    s1 *= inv_det;
                    s0 * (s0 + a01 * s1 + 2.0 * b0) + s1 * (a01 * s0 + s1 + 2.0 * b1) + c
                } else {
                    s1 = ext;
                    far(jmax(0.0, -(a01 * s1 + b0)), s1)
                }
            } else {
                s1 = -ext;
                far(jmax(0.0, -(a01 * s1 + b0)), s1)
            }
        } else if s1 <= -ext_det {
            s0 = jmax(0.0, -(-a01 * ext + b0));
            s1 = if s0 > 0.0 { -ext } else { jmin(jmax(-ext, -b1), ext) };
            far(s0, s1)
        } else if s1 <= ext_det {
            s1 = jmin(jmax(-ext, -b1), ext);
            s1 * (s1 + 2.0 * b1) + c
        } else {
            s0 = jmax(0.0, -(a01 * ext + b0));
            s1 = if s0 > 0.0 { ext } else { jmin(jmax(-ext, -b1), ext) };
            far(s0, s1)
        }
    } else {
        let s1 = if a01 > 0.0 { -ext } else { ext };
        far(jmax(0.0, -(a01 * s1 + b0)), s1)
    }
}

/// Line.raycast: the `i` of every segment whose squared distance to the ray is not above the threshold.
#[no_mangle]
pub unsafe extern "C" fn pick_lines(p: *const V3, n: usize, idx: *const u32, m: usize, ox: f64, oy: f64, oz: f64, dx: f64, dy: f64, dz: f64, limit: f64, out: *mut u32, step: usize, closed: u32) -> u32 {
    let (o, d) = ([ox, oy, oz], [dx, dy, dz]);
    let mut found = 0usize;
    let mut i = 0;
    loop {
        let (a, b, name) = if i + 1 < m {
            (i, i + 1, i as u32)
        } else if closed != 0 && i != usize::MAX - 1 {
            (m - 1, 0, LOOP)
        } else {
            return found as u32;
        };
        let (Some(v0), Some(v1)) = (at(p, n, idx, a), at(p, n, idx, b)) else { return STOCK };
        if !(segment(&o, &d, &v0, &v1) > limit) {
            *out.add(found) = name;
            found += 1;
        }
        i = if name == LOOP { usize::MAX - 1 } else { i + step };
    }
}

/// Points.raycast: the `i` of every point closer to the ray than the threshold.
#[no_mangle]
pub unsafe extern "C" fn pick_points(p: *const V3, n: usize, idx: *const u32, m: usize, ox: f64, oy: f64, oz: f64, dx: f64, dy: f64, dz: f64, limit: f64, out: *mut u32) -> u32 {
    let (o, d) = ([ox, oy, oz], [dx, dy, dz]);
    let mut found = 0usize;
    for i in 0..m {
        let Some(q) = at(p, n, idx, i) else { return STOCK };
        // Ray.distanceSqToPoint
        let along = dot(&sub(&q, &o), &d);
        let v = if along < 0.0 { sub(&o, &q) } else { [o[0] + d[0] * along - q[0], o[1] + d[1] * along - q[1], o[2] + d[2] * along - q[2]] };
        if dot(&v, &v) < limit {
            *out.add(found) = i as u32;
            found += 1;
        }
    }
    found as u32
}

/// `Ray.intersectTriangle( a, b, c, cull ) !== null`, the ray's part hoisted out (raycast.rs has the same for f32).
struct RayK {
    o: V3,
    k: [usize; 3],
    s: V3,
}

fn ray_k(o: V3, d: V3) -> Option<RayK> {
    let (ax, ay, az) = (abs(d[0]), abs(d[1]), abs(d[2]));
    let kz = if ax >= ay && ax >= az { 0 } else if ay >= az { 1 } else { 2 };
    let (mut kx, mut ky) = ((kz + 1) % 3, (kz + 2) % 3);
    if !(d[kz] >= 0.0) {
        core::mem::swap(&mut kx, &mut ky);
    }
    if d[kz] == 0.0 {
        return None;
    }
    Some(RayK { o, k: [kx, ky, kz], s: [d[kx] / d[kz], d[ky] / d[kz], 1.0 / d[kz]] })
}

#[inline(always)]
fn hit(r: &RayK, a: &V3, b: &V3, c: &V3, cull: bool) -> bool {
    let rel = |p: &V3| {
        let z = p[r.k[2]] - r.o[r.k[2]];
        [p[r.k[0]] - r.o[r.k[0]] - r.s[0] * z, p[r.k[1]] - r.o[r.k[1]] - r.s[1] * z, z]
    };
    let (a, b, c) = (rel(a), rel(b), rel(c));
    let u = c[0] * b[1] - c[1] * b[0];
    let v = a[0] * c[1] - a[1] * c[0];
    let w = b[0] * a[1] - b[1] * a[0];
    let neg = u < 0.0 || v < 0.0 || w < 0.0;
    if neg && (cull || u > 0.0 || v > 0.0 || w > 0.0) {
        return false;
    }
    let det = u + v + w;
    if det == 0.0 {
        return false;
    }
    let t = r.s[2] * (u * a[2] + v * b[2] + w * c[2]);
    !(if det > 0.0 { t < 0.0 } else { t > 0.0 })
}

/// Mesh._computeIntersections for one material range of m / 3 triangles: the numbers of those the ray meets.
/// side: 0 front, 1 back, 2 double.
#[no_mangle]
pub unsafe extern "C" fn pick_tris(p: *const V3, n: usize, idx: *const u32, m: usize, ox: f64, oy: f64, oz: f64, dx: f64, dy: f64, dz: f64, side: u32, out: *mut u32) -> u32 {
    let Some(r) = ray_k([ox, oy, oz], [dx, dy, dz]) else { return 0 }; // no direction: no hits
    let mut found = 0usize;
    for t in 0..m / 3 {
        // BackSide: stock passes ( pC, pB, pA, true )
        let (i, k) = (3 * t, if side == 1 { 2 } else { 0 });
        let (Some(a), Some(b), Some(c)) = (at(p, n, idx, i + k), at(p, n, idx, i + 1), at(p, n, idx, i + 2 - k)) else { return STOCK };
        if hit(&r, &a, &b, &c, side != 2) {
            *out.add(found) = t as u32;
            found += 1;
        }
    }
    found as u32
}
