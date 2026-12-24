//! 3rs organ `picking`: the picking and bounding-volume loops that `raycast` (BVH over plain triangle meshes),
//! `geom` (bounds of Float32 attributes) and `batched` (instances) leave to stock.
//!
//! Compiled into two modules: `raycast` gets the ray half (lines, points, triangles of any mesh by brute force, the
//! bounding-sphere gate over many objects), `geom` the bounds half (precise boxes, boxes of trees, points, arrays,
//! line distances). Both contain the vertex fetch (attribute readers, morph targets, skinning).
//!
//! The ray functions return *candidates*: src/wasm/pick.js then runs three's own per-hit code on each, on the live
//! data, so every hit record is built by the same code as before. Decisions are three r187's arithmetic, operation
//! for operation. Comparisons keep three's direction, so that NaN falls on the same side.
//! No allocation: every buffer is handed in by src/wasm/pick.js.

use crate::exact::sqrt;
use core::arch::wasm32::*;

/// Math.min / Math.max: wasm's f64x2.min / max have JavaScript's rules for NaN and signed zero.
#[inline(always)]
fn jmin(a: f64, b: f64) -> f64 {
    f64x2_extract_lane::<0>(f64x2_min(f64x2_splat(a), f64x2_splat(b)))
}
#[inline(always)]
fn jmax(a: f64, b: f64) -> f64 {
    f64x2_extract_lane::<0>(f64x2_max(f64x2_splat(a), f64x2_splat(b)))
}

// ---- vertex fetch ------------------------------------------------------------------------------

/// A vertex attribute copied into linear memory: `stride` in elements.
#[repr(C)]
#[derive(Clone, Copy)]
pub struct Attr {
    ptr: *const u8,
    stride: u32,
    kind: u32, // 0 f32, 1 i8, 2 u8, 3 i16, 4 u16, 5 i32, 6 u32, 7 f64
    norm: u32, // 1: normalized integers
}

impl Attr {
    /// getX / getY / getZ / getW of vertex `v`.
    #[inline(always)]
    unsafe fn get(&self, v: usize, c: usize) -> f64 {
        let i = v * self.stride as usize + c;
        if self.kind == 0 {
            return *(self.ptr as *const f32).add(i) as f64;
        }
        self.any(i)
    }
    /// Everything but f32, out of line: one copy of the conversions per module.
    #[inline(never)]
    unsafe fn any(&self, i: usize) -> f64 {
        self.load::<1>(i)[0]
    }
    #[inline(always)]
    unsafe fn load<const N: usize>(&self, i: usize) -> [f64; N] {
        macro_rules! run {
            ($t:ty) => {{
                let p = (self.ptr as *const $t).add(i);
                core::array::from_fn(|c| *p.add(c) as f64)
            }};
        }
        let (mut v, scale): ([f64; N], f64) = match self.kind {
            1 => (run!(i8), 127.0),
            2 => (run!(u8), 255.0),
            3 => (run!(i16), 32767.0),
            4 => (run!(u16), 65535.0),
            5 => (run!(i32), 2147483647.0),
            6 => (run!(u32), 4294967295.0),
            _ => return run!(f64),
        };
        if self.norm != 0 {
            // Math.max( x / scale, - 1 ); x is an integer, so never NaN, and x / scale is never -0
            for x in v.iter_mut() {
                let q = *x / scale;
                *x = if q > -1.0 { q } else { -1.0 };
            }
        }
        v
    }
    #[inline(always)]
    unsafe fn v3(&self, v: usize) -> [f64; 3] {
        let i = v * self.stride as usize;
        if self.kind == 0 {
            let p = (self.ptr as *const f32).add(i);
            [*p as f64, *p.add(1) as f64, *p.add(2) as f64]
        } else if self.kind == 7 {
            let p = (self.ptr as *const f64).add(i);
            [*p, *p.add(1), *p.add(2)]
        } else {
            self.any3(i)
        }
    }
    #[inline(never)]
    unsafe fn any3(&self, i: usize) -> [f64; 3] {
        self.load::<3>(i)
    }
}

/// What `getVertexPosition( i )` reads: a Mesh's position with its morph targets, a SkinnedMesh's bones on top.
#[repr(C)]
pub struct Source {
    pos: Attr,
    morph: u32, // 1: the morph step runs (even with no target: it adds 0)
    n_morph: u32,
    relative: u32,
    morphs: *const Attr,
    influence: *const f64,
    skin: u32,
    n_bones: u32,
    skin_index: Attr,
    skin_weight: Attr,
    bones: *const f64,   // per bone: matrixWorld, boneInverse
    offsets: *mut f64,   // per bone: scratch for their product
    bind: *const f64,    // bindMatrix, bindMatrixInverse
}

type M4 = [f64; 16];

/// Vector3.applyMatrix4
#[inline(always)]
fn apply(e: &M4, p: &[f64; 3]) -> [f64; 3] {
    let [x, y, z] = *p;
    let w = 1.0 / (e[3] * x + e[7] * y + e[11] * z + e[15]);
    [
        (e[0] * x + e[4] * y + e[8] * z + e[12]) * w,
        (e[1] * x + e[5] * y + e[9] * z + e[13]) * w,
        (e[2] * x + e[6] * y + e[10] * z + e[14]) * w,
    ]
}

/// skeleton.bones[ i ].matrixWorld * skeleton.boneInverses[ i ], once per bone
unsafe fn skin_setup(s: &Source) {
    if s.skin != 0 {
        for i in 0..s.n_bones as usize {
            crate::mul(s.bones.add(i * 32), s.bones.add(i * 32 + 16), s.offsets.add(i * 16));
        }
    }
}

/// getVertexPosition( v ); None: a bone index without a bone (stock throws).
#[inline(always)]
unsafe fn vertex(s: &Source, plain: bool, v: usize) -> Option<[f64; 3]> {
    if plain {
        return Some(s.pos.v3(v));
    }
    deformed(s, v)
}

#[inline(never)]
unsafe fn deformed(s: &Source, v: usize) -> Option<[f64; 3]> {
    let mut t = s.pos.v3(v);
    if s.morph != 0 {
        let mut a = [0.0f64; 3];
        for i in 0..s.n_morph as usize {
            let influence = *s.influence.add(i);
            if influence == 0.0 {
                continue;
            }
            let m = (*s.morphs.add(i)).v3(v);
            for c in 0..3 {
                a[c] += if s.relative != 0 { m[c] * influence } else { (m[c] - t[c]) * influence };
            }
        }
        for c in 0..3 {
            t[c] += a[c];
        }
    }
    if s.skin != 0 {
        // SkinnedMesh.applyBoneTransform
        let [x, y, z] = t;
        let bm = &*(s.bind as *const M4);
        let b = [
            bm[0] * x + bm[4] * y + bm[8] * z + bm[12],
            bm[1] * x + bm[5] * y + bm[9] * z + bm[13],
            bm[2] * x + bm[6] * y + bm[10] * z + bm[14],
            bm[3] * x + bm[7] * y + bm[11] * z + bm[15],
        ];
        t = [0.0; 3];
        for k in 0..4 {
            let weight = s.skin_weight.get(v, k);
            if weight != 0.0 {
                let f = s.skin_index.get(v, k);
                let bone = f as usize; // saturates; NaN gives 0
                if bone as f64 != f || bone >= s.n_bones as usize {
                    return None;
                }
                let e = &*(s.offsets.add(bone * 16) as *const M4);
                for c in 0..3 {
                    t[c] += (e[c] * b[0] + e[c + 4] * b[1] + e[c + 8] * b[2] + e[c + 12] * b[3]) * weight;
                }
            }
        }
        t = apply(&*(s.bind.add(16) as *const M4), &t);
    }
    Some(t)
}

#[inline(always)]
fn plain(s: &Source) -> bool {
    s.pos.kind == 0 && s.morph == 0 && s.skin == 0
}

// ---- rays ----------------------------------------------------------------------------------------

#[cfg(feature = "raycast")]
mod ray {
    use super::*;
    use crate::exact::abs;

    const STOCK: u32 = 0xffff_ffff; // an index beyond the data, a bone that is not there: the caller runs stock
    pub const LOOP: u32 = 0xffff_fffe; // candidate number of a LineLoop's closing segment

    #[inline(always)]
    unsafe fn read3(p: *const f64) -> [f64; 3] {
        [*p, *p.add(1), *p.add(2)]
    }
    #[inline(always)]
    fn sub(a: &[f64; 3], b: &[f64; 3]) -> [f64; 3] {
        [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
    }
    #[inline(always)]
    fn dot(a: &[f64; 3], b: &[f64; 3]) -> f64 {
        a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
    }

    /// Ray.distanceSqToSegment, the distance only.
    #[inline(never)]
    fn segment(o: &[f64; 3], d: &[f64; 3], v0: &[f64; 3], v1: &[f64; 3]) -> f64 {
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

    #[inline(always)]
    unsafe fn at(a: &Attr, idx: *const u32, n: usize, i: usize) -> Option<[f64; 3]> {
        let v = if idx.is_null() { i } else { *idx.add(i) as usize };
        if v >= n {
            return None;
        }
        Some(a.v3(v))
    }

    /// Line.raycast: the `i` of every segment whose squared distance to the ray is not above the threshold.
    /// `n`: vertices in `a`. ray: origin, direction (local space), squared threshold.
    #[no_mangle]
    pub unsafe extern "C" fn pick_lines(a: *const Attr, n: usize, idx: *const u32, start: usize, end: usize, step: usize, closed: u32, ray: *const f64, out: *mut u32) -> u32 {
        let a = &*a;
        let (o, d, limit) = (read3(ray), read3(ray.add(3)), *ray.add(6));
        let mut found = 0usize;
        let mut i = start;
        let mut last = [0.0; 3];
        while i + 1 < end {
            let v0 = if step == 1 && i > start {
                last
            } else if let Some(v) = at(a, idx, n, i) {
                v
            } else {
                return STOCK;
            };
            let v1 = if let Some(v) = at(a, idx, n, i + 1) { v } else { return STOCK };
            if !(segment(&o, &d, &v0, &v1) > limit) {
                *out.add(found) = i as u32;
                found += 1;
            }
            last = v1;
            i += step;
        }
        if closed != 0 {
            match (at(a, idx, n, end - 1), at(a, idx, n, start)) {
                (Some(v0), Some(v1)) => {
                    if !(segment(&o, &d, &v0, &v1) > limit) {
                        *out.add(found) = LOOP;
                        found += 1;
                    }
                }
                _ => return STOCK,
            }
        }
        found as u32
    }

    /// Ray.distanceSqToPoint
    #[inline(always)]
    fn point(o: &[f64; 3], d: &[f64; 3], p: &[f64; 3]) -> f64 {
        let v = sub(p, o);
        let along = dot(&v, d);
        if along < 0.0 {
            let v = sub(o, p);
            return dot(&v, &v);
        }
        let v = [o[0] + d[0] * along - p[0], o[1] + d[1] * along - p[1], o[2] + d[2] * along - p[2]];
        dot(&v, &v)
    }

    /// Points.raycast: the `i` of every point closer to the ray than the threshold.
    #[no_mangle]
    pub unsafe extern "C" fn pick_points(a: *const Attr, n: usize, idx: *const u32, start: usize, end: usize, ray: *const f64, out: *mut u32) -> u32 {
        let a = &*a;
        let (o, d, limit) = (read3(ray), read3(ray.add(3)), *ray.add(6));
        let mut found = 0usize;
        for i in start..end {
            let p = if let Some(p) = at(a, idx, n, i) { p } else { return STOCK };
            if point(&o, &d, &p) < limit {
                *out.add(found) = i as u32;
                found += 1;
            }
        }
        found as u32
    }

    /// `Ray.intersectTriangle( a, b, c, cull ) !== null`, the ray's part hoisted out (raycast.rs has the same for f32).
    struct RayK {
        o: [f64; 3],
        k: [usize; 3],
        s: [f64; 3],
    }

    fn ray_k(o: [f64; 3], d: [f64; 3]) -> Option<RayK> {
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
    fn hit(r: &RayK, a: &[f64; 3], b: &[f64; 3], c: &[f64; 3], cull: bool) -> bool {
        let rel = |p: &[f64; 3]| {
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

    #[inline(never)]
    unsafe fn kept(s: &Source, v: usize, cache: *mut [f64; 3], seen: *mut u8) -> Option<[f64; 3]> {
        if seen.is_null() {
            return vertex(s, plain(s), v);
        }
        if *seen.add(v) == 0 {
            *cache.add(v) = deformed(s, v)?;
            *seen.add(v) = 1;
        }
        Some(*cache.add(v))
    }

    #[inline(always)]
    unsafe fn tris(s: &Source, n: usize, idx: *const u32, ranges: *const u32, n_ranges: usize, r: &RayK, out: *mut u32, cache: *mut [f64; 3], seen: *mut u8) -> u32 {
        let p = plain(s) && seen.is_null();
        let fetch = |j: usize| -> Option<[f64; 3]> {
            let v = if idx.is_null() { j } else { *idx.add(j) as usize };
            if v >= n {
                return None;
            }
            if p { Some(s.pos.v3(v)) } else { kept(s, v, cache, seen) }
        };
        let (mut found, mut ordinal) = (0usize, 0u32);
        for k in 0..n_ranges {
            let (start, count, mode) = (*ranges.add(3 * k) as usize, *ranges.add(3 * k + 1) as usize, *ranges.add(3 * k + 2));
            for t in 0..count {
                let j = start + 3 * t;
                let (a, b, c) = match (fetch(j), fetch(j + 1), fetch(j + 2)) {
                    (Some(a), Some(b), Some(c)) => (a, b, c),
                    _ => return STOCK,
                };
                let (a, c) = if mode == 1 { (c, a) } else { (a, c) }; // BackSide: stock passes ( pC, pB, pA, true )
                let ok = hit(r, &a, &b, &c, mode != 2);
                if ok {
                    *out.add(found) = ordinal;
                    found += 1;
                }
                ordinal += 1;
            }
        }
        found as u32
    }

    /// Mesh._computeIntersections by brute force: the ordinals (in stock's order) of the triangles the ray meets.
    /// ranges: per material range ( first index, triangles, side: 0 front, 1 back, 2 double ). `seen` (zeroed, one byte
    /// per vertex) and `cache` keep computed vertices, for indexed morphed or skinned meshes; null otherwise.
    #[no_mangle]
    pub unsafe extern "C" fn pick_tris(s: *const Source, n: usize, idx: *const u32, ranges: *const u32, n_ranges: usize, ray: *const f64, out: *mut u32, cache: *mut [f64; 3], seen: *mut u8) -> u32 {
        let s = &*s;
        let r = match ray_k(read3(ray), read3(ray.add(3))) {
            Some(r) => r,
            None => return STOCK, // no direction: no hits, but stock still reads every vertex, and may throw there
        };
        skin_setup(s);
        tris(s, n, idx, ranges, n_ranges, &r, out, cache, seen)
    }

    /// The bounding-sphere gates at the top of Mesh.raycast (kind 0) and Line / Points.raycast (kind 1, 2), for `n`
    /// objects: writes the numbers of those that pass. `sphere` is geometry.boundingSphere (x, y, z, radius) per
    /// object, `world` the address of its world matrix.
    /// q: ray origin, direction, Raycaster near, ( far - near ) ** 2, line threshold, points threshold.
    #[no_mangle]
    pub unsafe extern "C" fn pick_gate(n: usize, sphere: *const [f64; 4], world: *const *const M4, kind: *const u8, q: *const f64, out: *mut u32) -> u32 {
        let (o, d, near, reach) = (read3(q), read3(q.add(3)), *q.add(6), *q.add(7));
        let start = [o[0] + d[0] * near, o[1] + d[1] * near, o[2] + d[2] * near]; // Ray.recast( near )
        let mut found = 0usize;
        for i in 0..n {
            let [x, y, z, radius] = *sphere.add(i);
            let e = &**world.add(i);
            // Sphere.applyMatrix4
            let c = apply(e, &[x, y, z]);
            let sx = e[0] * e[0] + e[1] * e[1] + e[2] * e[2];
            let sy = e[4] * e[4] + e[5] * e[5] + e[6] * e[6];
            let sz = e[8] * e[8] + e[9] * e[9] + e[10] * e[10];
            let r = radius * sqrt(jmax(jmax(sx, sy), sz));
            let k = *kind.add(i) as usize;
            let pass = if k == 0 {
                mesh_gate(&start, &d, &c, r, reach)
            } else {
                let r = r + *q.add(7 + k);
                !(r < 0.0) && point(&o, &d, &c) <= r * r
            };
            if pass {
                *out.add(found) = i as u32;
                found += 1;
            }
        }
        found as u32
    }

    #[inline(always)]
    fn mesh_gate(o: &[f64; 3], d: &[f64; 3], c: &[f64; 3], r: f64, reach: f64) -> bool {
        let e = sub(o, c);
        if dot(&e, &e) <= r * r {
            return true; // Sphere.containsPoint
        }
        // Ray.intersectSphere
        if r < 0.0 {
            return false;
        }
        let v = sub(c, o);
        let tca = dot(&v, d);
        let d2 = dot(&v, &v) - tca * tca;
        let r2 = r * r;
        if d2 > r2 {
            return false;
        }
        let thc = sqrt(r2 - d2);
        let (t0, t1) = (tca - thc, tca + thc);
        if t1 < 0.0 {
            return false;
        }
        let t = if t0 < 0.0 { t1 } else { t0 };
        let g = sub(o, &[o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t]);
        !(dot(&g, &g) > reach)
    }
}

// ---- bounds ----------------------------------------------------------------------------------------

#[cfg(feature = "geom")]
mod bounds {
    use super::*;

    /// Box3 as ( min xyz, max xyz )
    type B = [f64; 6];
    const EMPTY: B = [f64::INFINITY, f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY];

    /// Box3.expandByPoint
    #[inline(always)]
    fn expand(b: &mut B, p: &[f64; 3]) {
        for c in 0..3 {
            b[c] = jmin(b[c], p[c]);
            b[3 + c] = jmax(b[3 + c], p[c]);
        }
    }

    /// A run of expandByPoint. Math.min / Math.max differ from a compare-and-pick only for NaN (sticky) and for the
    /// sign of a zero, so those are noted on the side and settled once at the end: the fold itself is two instructions
    /// on every machine (f64x2.min is eight, with a long dependency, on x86).
    struct Fold {
        mn: [v128; 2], // ( x, y ), ( z, z )
        mx: [v128; 2],
        nan: [v128; 2],
        neg: [v128; 2], // sign bit set where a -0 was seen
        pos: [v128; 2], // ... a +0
    }

    impl Fold {
        #[inline(always)]
        fn new() -> Fold {
            let (i, m, z) = (f64x2_splat(f64::INFINITY), f64x2_splat(f64::NEG_INFINITY), f64x2_splat(0.0));
            Fold { mn: [i, i], mx: [m, m], nan: [z, z], neg: [z, z], pos: [z, z] }
        }
        #[inline(always)]
        fn add(&mut self, p: &[f64; 3]) {
            let v = [f64x2(p[0], p[1]), f64x2_splat(p[2])];
            for k in 0..2 {
                let x = v[k];
                self.mn[k] = f64x2_pmin(self.mn[k], x);
                self.mx[k] = f64x2_pmax(self.mx[k], x);
                self.nan[k] = v128_or(self.nan[k], f64x2_ne(x, x));
                let zero = f64x2_eq(x, f64x2_splat(0.0));
                self.neg[k] = v128_or(self.neg[k], v128_and(zero, x));
                self.pos[k] = v128_or(self.pos[k], v128_andnot(zero, x));
            }
        }
        #[inline(never)]
        fn settle(&self, b: &mut B) {
            let get = |v: &[v128; 2], c: usize| if c == 0 { f64x2_extract_lane::<0>(v[0]) } else if c == 1 { f64x2_extract_lane::<1>(v[0]) } else { f64x2_extract_lane::<0>(v[1]) };
            for c in 0..3 {
                let (mut lo, mut hi) = (get(&self.mn, c), get(&self.mx, c));
                if get(&self.nan, c).to_bits() != 0 {
                    lo = f64::NAN;
                    hi = f64::NAN;
                }
                if lo == 0.0 {
                    lo = if get(&self.neg, c).to_bits() >> 63 != 0 { -0.0 } else { 0.0 };
                }
                if hi == 0.0 {
                    hi = if get(&self.pos, c).to_bits() >> 63 != 0 { 0.0 } else { -0.0 };
                }
                b[c] = jmin(b[c], lo);
                b[3 + c] = jmax(b[3 + c], hi);
            }
        }
    }

    #[inline(always)]
    unsafe fn precise(s: &Source, n: usize, world: *const M4, b: &mut B) -> bool {
        let flat = plain(s);
        let mut f = Fold::new();
        for i in 0..n {
            let p = if let Some(p) = vertex(s, flat, i) { p } else { return false };
            f.add(&if world.is_null() { p } else { apply(&*world, &p) });
        }
        f.settle(b);
        true
    }

    /// setFromBufferAttribute over integers. Denormalizing keeps the order ( x / scale and the clamp are monotonic ), so
    /// the fold runs on the stored integers and only the six results are converted. No NaN, no -0 here. n > 0.
    unsafe fn box_ints(a: &Attr, n: usize, b: &mut B) {
        macro_rules! fold {
            ($t:ty) => {{
                let mut p = a.ptr as *const $t;
                let mut lo = [*p, *p.add(1), *p.add(2)];
                let mut hi = lo;
                for _ in 1..n {
                    p = p.add(a.stride as usize);
                    for c in 0..3 {
                        let x = *p.add(c);
                        lo[c] = if x < lo[c] { x } else { lo[c] };
                        hi[c] = if x > hi[c] { x } else { hi[c] };
                    }
                }
                let out = a.ptr as *mut $t; // the copy in the scratch block; three elements at least
                for c in 0..3 {
                    *out.add(c) = lo[c];
                }
                let lo = a.v3(0);
                for c in 0..3 {
                    *out.add(c) = hi[c];
                }
                (lo, a.v3(0))
            }};
        }
        let (lo, hi) = match a.kind {
            1 => fold!(i8),
            2 => fold!(u8),
            3 => fold!(i16),
            4 => fold!(u16),
            5 => fold!(i32),
            _ => fold!(u32),
        };
        expand(b, &lo);
        expand(b, &hi);
    }

    /// Box3.expandByObject( mesh, true ) for one object: every vertex, morphed, skinned and in world space, into
    /// `b`. world null: Box3.setFromBufferAttribute. Returns 0, or 1 when stock would throw.
    #[no_mangle]
    pub unsafe extern "C" fn pick_box_vertices(s: *const Source, n: usize, world: *const M4, b: *mut B) -> u32 {
        let s = &*s;
        if world.is_null() && s.pos.kind >= 1 && s.pos.kind <= 6 {
            box_ints(&s.pos, n, &mut *b);
            return 0;
        }
        let mut r = *b;
        skin_setup(s);
        let ok = precise(s, n, world, &mut r);
        if !ok {
            return 1;
        }
        *b = r;
        0
    }

    /// Box3.expandByObject for the objects of a tree: `_box.copy( boxes[ i ] ).applyMatrix4( world[ i ] )`, union into b.
    #[no_mangle]
    pub unsafe extern "C" fn pick_box_tree(n: usize, boxes: *const B, world: *const *const M4, b: *mut B) {
        let mut r = *b;
        for i in 0..n {
            let x = &*boxes.add(i);
            let mut t = *x;
            // an empty box is not transformed
            if !(x[3] < x[0] || x[4] < x[1] || x[5] < x[2]) {
                t = EMPTY;
                let e = &**world.add(i);
                for k in 0..8 {
                    expand(&mut t, &apply(e, &[x[(k >> 2 & 1) * 3], x[(k >> 1 & 1) * 3 + 1], x[(k & 1) * 3 + 2]]));
                }
            }
            for c in 0..3 {
                r[c] = jmin(r[c], t[c]);
                r[3 + c] = jmax(r[3 + c], t[3 + c]);
            }
        }
        *b = r;
    }

    /// Box3.setFromPoints / setFromArray: expands b by n points.
    #[no_mangle]
    pub unsafe extern "C" fn pick_box_points(a: *const Attr, n: usize, b: *mut B) {
        let mut f = Fold::new();
        for i in 0..n {
            f.add(&(*a).v3(i));
        }
        f.settle(&mut *b);
    }

    /// The radius loop of BufferGeometry.computeBoundingSphere:
    /// maxRadiusSq = Math.max( maxRadiusSq, center.distanceToSquared( p ) ) over n points, from 0.
    #[no_mangle]
    pub unsafe extern "C" fn pick_radius_sq(a: *const Attr, n: usize, cx: f64, cy: f64, cz: f64) -> f64 {
        let (mut m, mut nan) = (0.0f64, false);
        for i in 0..n {
            let p = (*a).v3(i);
            let (dx, dy, dz) = (cx - p[0], cy - p[1], cz - p[2]);
            let d = dx * dx + dy * dy + dz * dz; // never -0, so a compare is Math.max but for NaN
            m = if d > m { d } else { m };
            nan |= d != d;
        }
        if nan { f64::NAN } else { m }
    }

    /// Line / LineSegments.computeLineDistances. The running length is an f64; `out` gets it rounded to f32, as the
    /// Float32BufferAttribute stores it. pairs: 0 for Line (n values), 1 for LineSegments (n even).
    #[no_mangle]
    pub unsafe extern "C" fn pick_line_distances(a: *const Attr, n: usize, pairs: u32, out: *mut f32) {
        let a = &*a;
        let mut sum = 0.0f64;
        let mut i = 0usize;
        if pairs == 0 {
            *out = 0.0;
            i = 1;
        }
        while i < n {
            let first = if pairs == 0 { i - 1 } else { i };
            let (p, q) = (a.v3(first), a.v3(first + 1));
            let (dx, dy, dz) = (p[0] - q[0], p[1] - q[1], p[2] - q[2]);
            if pairs != 0 {
                *out.add(i) = sum as f32;
            }
            sum += sqrt(dx * dx + dy * dy + dz * dz);
            *out.add(first + 1) = sum as f32;
            i += 1 + pairs as usize;
        }
    }
}
