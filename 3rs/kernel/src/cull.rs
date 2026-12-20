//! 3rs cull organ: the visibility pass of WebGLRenderer (projectObject) and the render-list sort
//! (WebGLRenderLists painterSortStable / reversePainterSortStable) in one call per render.
//!
//! Arithmetic mirrors three.js operation-for-operation (Vector3.applyMatrix4, Matrix4.getMaxScaleOnAxis,
//! Plane.distanceToPoint, Vector4.applyMatrix4), so every cull decision and every z is bit-identical.
//! Anything this module cannot decide exactly is emitted as an ESC entry and decided by stock JS.

use super::A_WORLD;

// per-object flags (column CFLAGS, written by the JS accessors)
pub(super) const CF_VISIBLE: u8 = 1; // object.visible !== false
pub(super) const CF_FRUSTUM: u8 = 2; // object.frustumCulled is truthy

// object kind (column KIND, written when the order is built)
const K_GROUP: u8 = 1;
pub(super) const K_FAST: u8 = 2; // Mesh / Line / Points with a geometry sphere and a single material
pub(super) const K_ESC: u8 = 3; // decided by stock JS (lights, sprites, skinned/instanced/batched, overrides)

// entry flags, in the top byte of a VIS entry
const E_ESC: u32 = 1 << 24;
const E_TRANSMISSIVE: u32 = 2 << 24;
const E_TRANSPARENT: u32 = 4 << 24;
const E_NOITEM: u32 = 8 << 24; // material.visible is falsy: geometry is still updated, nothing is pushed
const E_UPDATE: u32 = 16 << 24; // first entry of this render to use its geometry: JS calls objects.update()

// material flags (column MFLAGS)
const MF_VISIBLE: u8 = 1;
const MF_TRANSMISSIVE: u8 = 2;
const MF_TRANSPARENT: u8 = 4;

// run flags
const R_Z: u32 = 1; // renderer.sortObjects: compute z
const R_SORT: u32 = 2; // sort here (no custom sort function installed)
const R_REVERSED: u32 = 4; // camera.reversedDepth

#[repr(C)]
#[derive(Clone, Copy)]
pub(super) struct Cols {
    pub(super) cflags: *const u8,
    pub(super) kind: *const u8,
    pub(super) layers: *const i32,
    pub(super) rorder: *const f64,
    pub(super) oid: *const u32,
    pub(super) geom: *const u32,
    pub(super) mat: *const u32,
    pub(super) gsphere: *const f64, // 4 per geometry slot: center xyz, radius
    pub(super) gstamp: *const u32,
    pub(super) mid: *const u32,
    pub(super) mflags: *const u8,
    pub(super) mstamp: *const u32,
    pub(super) gos: *mut f64,      // scratch: groupOrder per order position
    // SCAFFOLD: remove when the draw organ lands (vis, vz, vgo, sorted exist to hand the lists to JS)
    pub(super) vis: *mut u32,      // out: order position | entry flags, in traversal order
    pub(super) vz: *mut f64,       // out: z per entry
    pub(super) vgo: *mut f64,      // out: groupOrder per entry
    pub(super) sorted: *mut u32,   // out: entry indices, opaque then transmissive then transparent
    pub(super) keys: *mut u8,      // scratch for the sort: 52 bytes per position, 16-aligned
    pub(super) gseen: *mut u32,    // per geometry slot: stamp of the render that last flagged it E_UPDATE
}

pub(super) static mut C: Cols = Cols {
    cflags: core::ptr::null(),
    kind: core::ptr::null(),
    layers: core::ptr::null(),
    rorder: core::ptr::null(),
    oid: core::ptr::null(),
    geom: core::ptr::null(),
    mat: core::ptr::null(),
    gsphere: core::ptr::null(),
    gstamp: core::ptr::null(),
    mid: core::ptr::null(),
    mflags: core::ptr::null(),
    mstamp: core::ptr::null(),
    gos: core::ptr::null_mut(),
    vis: core::ptr::null_mut(),
    vz: core::ptr::null_mut(),
    vgo: core::ptr::null_mut(),
    sorted: core::ptr::null_mut(),
    keys: core::ptr::null_mut(),
    gseen: core::ptr::null_mut(),
};

/// `cols` points at 19 u32 byte offsets in the order of `Cols`.
#[no_mangle]
pub unsafe extern "C" fn cull_init(cols: *const u32) {
    C = *(cols as *const Cols);
}

// sort key of the first radix stage: hi = z (inverted for the back-to-front lists), lo = id << 32 | entry
#[repr(C)]
#[derive(Clone, Copy)]
struct Zk {
    lo: u64,
    hi: u64,
}

#[repr(C)]
pub struct Params {
    planes: [f64; 24],  // 6 x (normal xyz, constant), as Frustum.planes
    proj: [f64; 16],    // projection * view
    go0: f64,           // groupOrder at the root
    order: *const u32,  // 3 u32 per position: slot, subtree end position, parent position
    count: u32,
    cam_mask: i32,
    flags: u32,
    stamp: u32,
    // out
    nvis: u32,
    nopaque: u32,
    ntransmissive: u32,
    ntransparent: u32,
    sorted: u32, // 1 if `sorted` holds the three lists in stock order
}

// Math.max over three operands, NaN-propagating like JS
#[inline(always)]
pub(super) fn js_max3(a: f64, b: f64, c: f64) -> f64 {
    if a != a || b != b || c != c {
        return f64::NAN;
    }
    let m = if a > b { a } else { b };
    if m > c {
        m
    } else {
        c
    }
}

/// Frustum.intersectsSphere for a sphere at (cx, cy, cz) with radius `r * sqrt(m)`, where stock
/// computes `radius = r * Math.sqrt( m )` and tests `distance < - radius` per plane.
///
/// Stable no_std Rust has no f64 sqrt, so the comparison is made on squares, and only when the
/// answer cannot depend on rounding: stock's `r * sqrt(m)` carries a relative error below 2.3e-16,
/// its square below 4.6e-16, and `d*d`, `r*r*m` below 3.4e-16 each; a 1e-14 guard band covers them
/// with room. Inside the band (or with subnormal, infinite or NaN operands) the verdict is 2 and
/// the object is tested by stock JS. `d` itself is computed exactly as stock computes it.
#[inline(always)]
pub(super) fn sphere_verdict(pl: &[f64; 24], cx: f64, cy: f64, cz: f64, r: f64, m: f64) -> u32 {
    const BIG: f64 = 1.0e300;
    const TINY: f64 = 1.0e-280;
    const HI: f64 = 1.0 + 1.0e-14;
    const LO: f64 = 1.0 - 1.0e-14;
    // finite, non-NaN operands only
    if !(r > -BIG && r < BIG && m >= 0.0 && m < BIG) {
        return 2;
    }
    let mut q = 0;
    if r == 0.0 || m == 0.0 {
        // radius is +-0: `d < -radius` is `d < 0`
        while q < 24 {
            let d = pl[q] * cx + pl[q + 1] * cy + pl[q + 2] * cz + pl[q + 3];
            if d < 0.0 {
                return 0;
            }
            q += 4;
        }
        return 1;
    }
    let rr = r * r;
    let rm = rr * m;
    if !(rr > TINY && rr < BIG && rm > TINY && rm < BIG) {
        return 2;
    }
    let mut verdict = 1;
    while q < 24 {
        let d = pl[q] * cx + pl[q + 1] * cy + pl[q + 2] * cz + pl[q + 3];
        let d2 = d * d;
        if r > 0.0 {
            // threshold is negative: outside iff d < 0 and d^2 > r^2 m
            if d < 0.0 {
                if d2 > rm * HI {
                    return 0;
                }
                if !(d2 < rm * LO) {
                    verdict = 2;
                }
            } // d >= 0 or NaN: not outside
        } else {
            // negative radius (three's empty Sphere has radius -1): threshold is positive,
            // outside iff d <= 0 or d^2 < r^2 m
            if d <= 0.0 {
                return 0;
            }
            if d > 0.0 {
                if d2 < rm * LO {
                    return 0;
                }
                if !(d2 > rm * HI) {
                    verdict = 2;
                }
            }
        }
        q += 4;
    }
    verdict
}

// order-preserving map of a non-NaN f64 onto u64; -0 and +0 map to the same key (JS: -0 === 0)
#[inline(always)]
fn ord(x: f64) -> u64 {
    let b = (x + 0.0).to_bits();
    if b >> 63 != 0 {
        !b
    } else {
        b | (1 << 63)
    }
}

#[no_mangle]
pub unsafe extern "C" fn cull_run(p: *mut Params) {
    let c = C;
    let world = A_WORLD as *const f64;
    let pr = &mut *p;
    let order = pr.order;
    let count = pr.count as usize;
    let cam_mask = pr.cam_mask;
    let want_z = pr.flags & R_Z != 0;
    let reversed = pr.flags & R_REVERSED != 0;
    let stamp = pr.stamp;
    let pl = pr.planes;
    let pj = pr.proj;

    let mut n = 0usize;
    let (mut n_op, mut n_tm, mut n_tp) = (0u32, 0u32, 0u32);
    let mut sortable = pr.flags & R_SORT != 0;

    let mut k = 0usize;
    while k < count {
        let rec = order.add(k * 3);
        let i = *rec as usize;
        let cf = *c.cflags.add(i);
        if cf & CF_VISIBLE == 0 {
            k = *rec.add(1) as usize; // skip the subtree
            continue;
        }
        let mut go = if k == 0 { pr.go0 } else { *c.gos.add(*rec.add(2) as usize) };
        let kind = *c.kind.add(i);
        if kind != 0 && (*c.layers.add(i) & cam_mask) != 0 {
            if kind == K_GROUP {
                go = *c.rorder.add(i);
            } else if kind == K_ESC {
                *c.vis.add(n) = k as u32 | E_ESC;
                *c.vgo.add(n) = go;
                n += 1;
            } else {
                // K_FAST
                let g = *c.geom.add(i) as usize;
                let m = *c.mat.add(i) as usize;
                let culled = cf & CF_FRUSTUM != 0;
                let mut esc = m == 0 || *c.mstamp.add(m) != stamp;
                if (culled || want_z) && (g == 0 || *c.gstamp.add(g) != stamp) {
                    esc = true; // no current sphere for this geometry: stock computes it
                }
                if esc {
                    *c.vis.add(n) = k as u32 | E_ESC;
                    *c.vgo.add(n) = go;
                    n += 1;
                } else {
                    let s = c.gsphere.add(g * 4);
                    let e = world.add(i * 16);
                    // 0 = outside, 1 = inside, 2 = too close to call without three's own sqrt
                    let mut verdict = 1u32;
                    if culled {
                        // Sphere.applyMatrix4: center.applyMatrix4( m ); radius *= m.getMaxScaleOnAxis()
                        let (x, y, z) = (*s, *s.add(1), *s.add(2));
                        let den = *e.add(3) * x + *e.add(7) * y + *e.add(11) * z + *e.add(15);
                        let mut cx = *e * x + *e.add(4) * y + *e.add(8) * z + *e.add(12);
                        let mut cy = *e.add(1) * x + *e.add(5) * y + *e.add(9) * z + *e.add(13);
                        let mut cz = *e.add(2) * x + *e.add(6) * y + *e.add(10) * z + *e.add(14);
                        if den != 1.0 {
                            // affine matrices give exactly 1, and v * (1 / 1) is v
                            let w = 1.0 / den;
                            cx *= w;
                            cy *= w;
                            cz *= w;
                        }
                        let sx = *e * *e + *e.add(1) * *e.add(1) + *e.add(2) * *e.add(2);
                        let sy = *e.add(4) * *e.add(4) + *e.add(5) * *e.add(5) + *e.add(6) * *e.add(6);
                        let sz = *e.add(8) * *e.add(8) + *e.add(9) * *e.add(9) + *e.add(10) * *e.add(10);
                        verdict = sphere_verdict(&pl, cx, cy, cz, *s.add(3), js_max3(sx, sy, sz));
                    }
                    if verdict == 2 {
                        *c.vis.add(n) = k as u32 | E_ESC;
                        *c.vgo.add(n) = go;
                        n += 1;
                    }
                    let inside = verdict == 1;
                    if inside {
                        let mut zv = 0.0;
                        if want_z {
                            // Vector4.copy( center ) -> w = 1; applyMatrix4( matrixWorld ); applyMatrix4( projScreen )
                            let (x, y, z) = (*s, *s.add(1), *s.add(2));
                            let x1 = *e * x + *e.add(4) * y + *e.add(8) * z + *e.add(12) * 1.0;
                            let y1 = *e.add(1) * x + *e.add(5) * y + *e.add(9) * z + *e.add(13) * 1.0;
                            let z1 = *e.add(2) * x + *e.add(6) * y + *e.add(10) * z + *e.add(14) * 1.0;
                            let w1 = *e.add(3) * x + *e.add(7) * y + *e.add(11) * z + *e.add(15) * 1.0;
                            zv = pj[2] * x1 + pj[6] * y1 + pj[10] * z1 + pj[14] * w1;
                        }
                        let mf = *c.mflags.add(m);
                        let mut fl = 0u32;
                        if mf & MF_VISIBLE == 0 {
                            fl = E_NOITEM;
                        } else if mf & MF_TRANSMISSIVE != 0 {
                            fl = E_TRANSMISSIVE;
                            n_tm += 1;
                        } else if mf & MF_TRANSPARENT != 0 {
                            fl = E_TRANSPARENT;
                            n_tp += 1;
                        } else {
                            n_op += 1;
                        }
                        if fl & E_NOITEM == 0 && sortable {
                            let ro = *c.rorder.add(i);
                            // a NaN key makes the stock comparator inconsistent (engine-defined order):
                            // leave the sort to the engine
                            if zv != zv || ro != ro || go != go {
                                sortable = false;
                            }
                        }
                        // WebGLObjects.update() works once per geometry per frame; flag the first user
                        if g == 0 || *c.gseen.add(g) != stamp {
                            fl |= E_UPDATE;
                            *c.gseen.add(g) = stamp;
                        }
                        *c.vis.add(n) = k as u32 | fl;
                        *c.vz.add(n) = zv;
                        *c.vgo.add(n) = go;
                        n += 1;
                    }
                }
            }
        }
        *c.gos.add(k) = go;
        k += 1;
    }

    pr.nvis = n as u32;
    pr.nopaque = n_op;
    pr.ntransmissive = n_tm;
    pr.ntransparent = n_tp;
    pr.sorted = 0;
    if !sortable {
        return;
    }

    // ---- sort: reproduces painterSortStable / reversePainterSortStable -------------------------
    // opaque:                    groupOrder, renderOrder, material.id, materialVariant (0 here), z, id
    // transmissive, transparent: groupOrder, renderOrder, -z, id
    // A stable byte-radix sort, least significant key first, that skips every byte which is the
    // same for the whole list (in most scenes: all of renderOrder and groupOrder, the top bytes of
    // id and z, and all but one byte of material.id). No comparisons, so no NaN or -0 questions:
    // NaN keys never get here and ord() folds -0 into +0.
    let ka = c.keys as *mut Zk; // (z, id, entry)
    let kb = c.keys.add(n * 16) as *mut Zk;
    let ero = c.keys.add(n * 32) as *mut u64; // ord(renderOrder) per entry
    let em = c.keys.add(n * 40) as *mut u32; // material.id per entry
    let ia = c.keys.add(n * 44) as *mut u32;
    let ib = c.keys.add(n * 48) as *mut u32;
    let base = [0usize, n_op as usize, (n_op + n_tm) as usize];
    let len = [n_op as usize, n_tm as usize, n_tp as usize];
    let mut fill = base;
    let mut mmask = 0u32;
    let mut romask = [0u64; 3];
    let mut gomask = [0u64; 3];
    let mut lomask = [0u64; 3];
    let mut himask = [0u64; 3];
    let mut first = [(0u32, 0u64, 0u64, 0u64, 0u64); 3];
    let mut idsorted = [true; 3]; // ids ascend in traversal order: equal z are already in id order
    let mut lastid = [0u32; 3];
    let mut e = 0usize;
    while e < n {
        let v = *c.vis.add(e);
        if v & (E_ESC | E_NOITEM) == 0 {
            let i = *order.add((v & 0xff_ffff) as usize * 3) as usize;
            let z = *c.vz.add(e);
            let zs = if reversed { -z } else { z };
            let l = if v & E_TRANSMISSIVE != 0 {
                1
            } else if v & E_TRANSPARENT != 0 {
                2
            } else {
                0
            };
            let hi = if l == 0 { ord(zs) } else { !ord(zs) };
            let id = *c.oid.add(i);
            let lo = ((id as u64) << 32) | e as u64;
            let mid = if l == 0 { *c.mid.add(*c.mat.add(i) as usize) } else { 0 };
            let ro = ord(*c.rorder.add(i));
            let go = ord(*c.vgo.add(e));
            let j = fill[l];
            if j == base[l] {
                first[l] = (mid, ro, go, lo, hi);
            } else if id <= lastid[l] {
                idsorted[l] = false;
            }
            lastid[l] = id;
            mmask |= mid ^ first[l].0;
            romask[l] |= ro ^ first[l].1;
            gomask[l] |= go ^ first[l].2;
            lomask[l] |= lo ^ first[l].3;
            himask[l] |= hi ^ first[l].4;
            *ka.add(j) = Zk { lo, hi };
            *em.add(e) = mid;
            *ero.add(e) = ro;
            fill[l] = j + 1;
        }
        e += 1;
    }
    let mut l = 0;
    while l < 3 {
        let m = len[l];
        // (z, id): the key travels with the entry index
        let mut src = ka.add(base[l]);
        let mut dst = kb.add(base[l]);
        if m <= 32 {
            // insertion sort; (hi, lo) is unique per entry
            let mut a = 1;
            while a < m {
                let k = *src.add(a);
                let mut b = a;
                while b > 0 {
                    let q = *src.add(b - 1);
                    if q.hi < k.hi || (q.hi == k.hi && q.lo < k.lo) {
                        break;
                    }
                    *src.add(b) = q;
                    b -= 1;
                }
                *src.add(b) = k;
                a += 1;
            }
        } else {
            // 11-bit digits: 3 passes over id (none if the ids already ascend), then 6 over z
            let mut pass = if idsorted[l] { 3 } else { 0 };
            while pass < 9 {
                let (shift, live) = if pass < 3 {
                    (32 + pass * 11, (lomask[l] >> (32 + pass * 11)) & 0x7ff != 0)
                } else {
                    ((pass - 3) * 11, (himask[l] >> ((pass - 3) * 11)) & 0x7ff != 0)
                };
                if live {
                    let mut count = [0u32; 2048];
                    let mut j = 0;
                    while j < m {
                        let k = &*src.add(j);
                        let w = if pass < 3 { k.lo } else { k.hi };
                        count[((w >> shift) & 0x7ff) as usize] += 1;
                        j += 1;
                    }
                    let mut sum = 0u32;
                    let mut d = 0;
                    while d < 2048 {
                        let t = count[d];
                        count[d] = sum;
                        sum += t;
                        d += 1;
                    }
                    j = 0;
                    while j < m {
                        let k = *src.add(j);
                        let w = if pass < 3 { k.lo } else { k.hi };
                        let d = ((w >> shift) & 0x7ff) as usize;
                        *dst.add(count[d] as usize) = k;
                        count[d] += 1;
                        j += 1;
                    }
                    core::mem::swap(&mut src, &mut dst);
                }
                pass += 1;
            }
        }
        // material.id (opaque only), renderOrder, groupOrder: by entry index
        let mut isrc = ia.add(base[l]);
        let mut idst = ib.add(base[l]);
        let mut j = 0;
        while j < m {
            *isrc.add(j) = (*src.add(j)).lo as u32;
            j += 1;
        }
        let mut pass = 0;
        while pass < 20 {
            let (word, shift, live) = if pass < 4 {
                (0, pass * 8, l == 0 && (mmask >> (pass * 8)) & 0xff != 0)
            } else if pass < 12 {
                (1, (pass - 4) * 8, (romask[l] >> ((pass - 4) * 8)) & 0xff != 0)
            } else {
                (2, (pass - 12) * 8, (gomask[l] >> ((pass - 12) * 8)) & 0xff != 0)
            };
            if live {
                let mut count = [0u32; 256];
                let digit = |e: u32| -> usize {
                    let e = e as usize;
                    (match word {
                        0 => (*em.add(e) >> shift) as usize,
                        1 => (*ero.add(e) >> shift) as usize,
                        _ => (ord(*c.vgo.add(e)) >> shift) as usize,
                    }) & 0xff
                };
                let mut j = 0;
                while j < m {
                    count[digit(*isrc.add(j))] += 1;
                    j += 1;
                }
                let mut sum = 0u32;
                let mut d = 0;
                while d < 256 {
                    let t = count[d];
                    count[d] = sum;
                    sum += t;
                    d += 1;
                }
                j = 0;
                while j < m {
                    let e = *isrc.add(j);
                    let d = digit(e);
                    *idst.add(count[d] as usize) = e;
                    count[d] += 1;
                    j += 1;
                }
                core::mem::swap(&mut isrc, &mut idst);
            }
            pass += 1;
        }
        core::ptr::copy_nonoverlapping(isrc, c.sorted.add(base[l]), m);
        l += 1;
    }
    pr.sorted = 1;
}
