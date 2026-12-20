//! 3rs cull organ: the visibility pass of WebGLRenderer (projectObject) and the render-list sort
//! (WebGLRenderLists painterSortStable / reversePainterSortStable) in one call per render.
//!
//! Arithmetic mirrors three.js operation-for-operation (Vector3.applyMatrix4, Matrix4.getMaxScaleOnAxis,
//! Plane.distanceToPoint, Vector4.applyMatrix4), so every cull decision and every z is bit-identical.
//! Anything this module cannot decide exactly is emitted as an ESC entry and decided by stock JS.

// per-object flags (Rec.cf, written by the JS accessors)
pub(super) const CF_VISIBLE: u8 = 1; // object.visible !== false
pub(super) const CF_FRUSTUM: u8 = 2; // object.frustumCulled is truthy
pub(super) const CF_STALE: u8 = 32; // this render only: user code wrote the world Matrix4 it holds, the slab is behind

// object kind (Rec.kind, written when the order is built)
const K_GROUP: u8 = 1;
#[allow(dead_code)]
pub(super) const K_FAST: u8 = 2; // Mesh / Line / Points with a geometry sphere and a single material
pub(super) const K_ESC: u8 = 3; // decided by stock JS (lights, sprites, skinned/instanced/batched, overrides)

// entry flags, in the top byte of a VIS entry
const E_ESC: u32 = 1 << 24;
const E_TRANSMISSIVE: u32 = 2 << 24;
const E_TRANSPARENT: u32 = 4 << 24;
const E_NOITEM: u32 = 8 << 24; // material.visible is falsy: geometry is still updated, nothing is pushed
const E_UPDATE: u32 = 16 << 24; // first entry of this render to use its geometry: JS calls objects.update()

// material flags (the material space's M_FLAGS column)
use crate::render::{space_cols, MF_TRANSMISSIVE, MF_TRANSPARENT, MF_VISIBLE};

// run flags
const R_Z: u32 = 1; // renderer.sortObjects: compute z
const R_SORT: u32 = 2; // sort here (no custom sort function installed)
const R_REVERSED: u32 = 4; // camera.reversedDepth

/// One slot of the seam column "cull" (32 bytes). Layout shared with src/wasm/cull.js.
// SCAFFOLD: the pub(super) items of this file are for the other render-path organs (shadow); remove at fusion
#[repr(C)]
pub(super) struct Rec {
    pub(super) ro: f64,     // object.renderOrder
    pub(super) layers: i32, // object.layers.mask
    pub(super) oid: u32,    // object.id
    pub(super) geom: u32,   // slot of the geometry in the geometry space, 0 = none
    pub(super) mat: u32,    // slot of the material in the material space, 0 = none or an array
    pub(super) cf: u8,
    pub(super) kind: u8,
    pub(super) cf2: u8,     // 1 (glue) the slot keeps its geometry / material in JS, 2 (here) `aff_wv` is valid
    pub(super) _pad: u8,
    pub(super) aff_wv: u32, // the seam's world version at which this slot's world matrix was seen to be affine
}

const CF2_AFFINE: u8 = 2;

static mut COL: usize = 0;

/// `col` is the id of the seam column "cull".
#[no_mangle]
pub unsafe extern "C" fn cull_init(col: usize) {
    COL = col;
}

#[inline(always)]
pub(super) unsafe fn rec(i: usize) -> *mut Rec {
    crate::col(COL, i) as *mut Rec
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
    sorted_ok: u32, // 1 if `sorted` holds the three lists in stock order
    // scratch and output, each with room for `count` positions (one slab.malloc block, owned by the glue)
    gos: *mut f64,    // scratch: groupOrder per order position
    // SCAFFOLD: remove when the draw organ lands (vis, vz, vgo, sorted exist to hand the lists to JS)
    vis: *mut u32,    // out: order position | entry flags, in traversal order
    vz: *mut f64,     // out: z per entry
    vgo: *mut f64,    // out: groupOrder per entry
    sorted: *mut u32, // out: entry indices, opaque then transmissive then transparent
    keys: *mut u8,    // scratch for the sort: 52 bytes per position, 16-aligned
}

/// crate::world_sphere for a slot whose local sphere is to be the geometry's `local` (center xyz, radius): stored
/// first if the slot holds a different one (compared by bits) or none, so the seam recomputes the world sphere.
/// This organ keeps one sphere per geometry and learns of a change only when it looks; the seam's per-slot
/// record is the cache. Null until the sphere column is registered.
#[inline(always)]
pub(super) unsafe fn world_sphere_of(i: usize, local: *const f64) -> *const f64 {
    let cs = (*crate::G).col_sphere as usize;
    if cs == 0 {
        return core::ptr::null();
    }
    let s = crate::col(cs, i) as *mut crate::SphereRec;
    let l = [*local, *local.add(1), *local.add(2), *local.add(3)];
    let h = (*s).local;
    if (*s).state == 0
        || h[0].to_bits() != l[0].to_bits()
        || h[1].to_bits() != l[1].to_bits()
        || h[2].to_bits() != l[2].to_bits()
        || h[3].to_bits() != l[3].to_bits()
    {
        (*s).local = l;
        (*s).state = 1;
    }
    crate::world_sphere(i)
}

/// Frustum.intersectsSphere for a world-space sphere: per plane `if ( distance < - radius ) return false`.
#[inline(always)]
pub(super) fn sphere_inside(pl: &[f64; 24], cx: f64, cy: f64, cz: f64, radius: f64) -> bool {
    let neg = -radius;
    let mut q = 0;
    while q < 24 {
        let d = pl[q] * cx + pl[q + 1] * cy + pl[q + 2] * cz + pl[q + 3];
        if d < neg {
            return false;
        }
        q += 4;
    }
    true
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
    let pr = &mut *p;
    let (c_gos, c_vis, c_vz, c_vgo) = (pr.gos, pr.vis, pr.vz, pr.vgo);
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

    // resource columns, hoisted (render seam spaces)
    let sc = space_cols();

    let mut k = 0usize;
    while k < count {
        let ent = order.add(k * 3);
        let i = *ent as usize;
        let o = rec(i);
        let cf = (*o).cf;
        if cf & CF_VISIBLE == 0 {
            k = *ent.add(1) as usize; // skip the subtree
            continue;
        }
        let mut go = if k == 0 { pr.go0 } else { *c_gos.add(*ent.add(2) as usize) };
        let kind = (*o).kind;
        if kind != 0 && ((*o).layers & cam_mask) != 0 {
            if kind == K_GROUP {
                go = (*o).ro;
            } else if kind == K_ESC {
                *c_vis.add(n) = k as u32 | E_ESC;
                *c_vgo.add(n) = go;
                n += 1;
            } else {
                // K_FAST
                // resource slots (render seam spaces); their per-render facts are valid at this render's stamp
                let g = (*o).geom as usize;
                let m = (*o).mat as usize;
                let culled = cf & CF_FRUSTUM != 0;
                let g_ok = g != 0 && *(sc.g_stamp.at(g) as *const u32) == stamp;
                let mut esc = cf & CF_STALE != 0;
                if (culled || want_z) && !g_ok {
                    esc = true; // no current sphere for this geometry: stock computes it
                }
                if esc {
                    *c_vis.add(n) = k as u32 | E_ESC;
                    *c_vgo.add(n) = go;
                    n += 1;
                } else {
                    let s = sc.g_sphere.at(g) as *const f64;
                    // Sphere.copy( geometry.boundingSphere ).applyMatrix4( matrixWorld ), kept per slot by the
                    // seam and recomputed only when the world matrix or the local sphere changed
                    let ws = if culled || want_z { world_sphere_of(i, s) } else { core::ptr::null() };
                    let inside = if (culled || want_z) && ws.is_null() {
                        // no sphere column (cannot happen once the glue has registered it): stock decides
                        *c_vis.add(n) = k as u32 | E_ESC;
                        *c_vgo.add(n) = go;
                        n += 1;
                        false
                    } else {
                        !culled || sphere_inside(&pl, *ws, *ws.add(1), *ws.add(2), *ws.add(3))
                    };
                    // the material is looked at only for an object that passed the frustum test, as stock does: a
                    // culled object with no current material facts needs no escape
                    let inside = inside
                        && if m != 0 && *(sc.m_stamp.at(m) as *const u32) == stamp {
                            true
                        } else {
                            *c_vis.add(n) = k as u32 | E_ESC;
                            *c_vgo.add(n) = go;
                            n += 1;
                            false
                        };
                    if inside {
                        let mut zv = 0.0;
                        if want_z {
                            // stock: Vector4.copy( center ) (w = 1), applyMatrix4( matrixWorld ), applyMatrix4( projScreen ).
                            // When the world matrix is affine (row 3 = 0 0 0 1) and the center finite, the first product
                            // is the world sphere's center, operation for operation (Vector3.applyMatrix4 divides by
                            // that same row, which is exactly 1), and w is exactly 1: the matrix is not read again.
                            let wv = (*crate::meta(i)).wv;
                            let mut affine = (*o).cf2 & CF2_AFFINE != 0 && (*o).aff_wv == wv;
                            if !affine {
                                let e = crate::world(i) as *const f64;
                                if *e.add(3) == 0.0 && *e.add(7) == 0.0 && *e.add(11) == 0.0 && *e.add(15) == 1.0 {
                                    (*o).cf2 |= CF2_AFFINE;
                                    (*o).aff_wv = wv;
                                    affine = true;
                                } else {
                                    (*o).cf2 &= !CF2_AFFINE;
                                }
                            }
                            let (x, y, z) = (*s, *s.add(1), *s.add(2));
                            if affine && x - x == 0.0 && y - y == 0.0 && z - z == 0.0 {
                                zv = pj[2] * *ws + pj[6] * *ws.add(1) + pj[10] * *ws.add(2) + pj[14] * 1.0;
                            } else {
                                let e = crate::world(i) as *const f64;
                                let x1 = *e * x + *e.add(4) * y + *e.add(8) * z + *e.add(12) * 1.0;
                                let y1 = *e.add(1) * x + *e.add(5) * y + *e.add(9) * z + *e.add(13) * 1.0;
                                let z1 = *e.add(2) * x + *e.add(6) * y + *e.add(10) * z + *e.add(14) * 1.0;
                                let w1 = *e.add(3) * x + *e.add(7) * y + *e.add(11) * z + *e.add(15) * 1.0;
                                zv = pj[2] * x1 + pj[6] * y1 + pj[10] * z1 + pj[14] * w1;
                            }
                        }
                        let mf = *(sc.m_flags.at(m) as *const u32);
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
                            let ro = (*o).ro;
                            // a NaN key makes the stock comparator inconsistent (engine-defined order):
                            // leave the sort to the engine
                            if zv != zv || ro != ro || go != go {
                                sortable = false;
                            }
                        }
                        // WebGLObjects.update() works once per geometry per frame; flag the first user
                        if g == 0 {
                            fl |= E_UPDATE;
                        } else {
                            let seen = sc.g_seen.at(g) as *mut u32;
                            if *seen != stamp {
                                fl |= E_UPDATE;
                                *seen = stamp;
                            }
                        }
                        *c_vis.add(n) = k as u32 | fl;
                        *c_vz.add(n) = zv;
                        *c_vgo.add(n) = go;
                        n += 1;
                    }
                }
            }
        }
        *c_gos.add(k) = go;
        k += 1;
    }

    pr.nvis = n as u32;
    pr.nopaque = n_op;
    pr.ntransmissive = n_tm;
    pr.ntransparent = n_tp;
    pr.sorted_ok = 0;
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
    let keys = pr.keys;
    let c_sorted = pr.sorted;
    let ka = keys as *mut Zk; // (z, id, entry)
    let kb = keys.add(n * 16) as *mut Zk;
    let ero = keys.add(n * 32) as *mut u64; // ord(renderOrder) per entry
    let em = keys.add(n * 40) as *mut u32; // material.id per entry
    let ia = keys.add(n * 44) as *mut u32;
    let ib = keys.add(n * 48) as *mut u32;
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
    // opaque material ids strictly ascend in traversal order (every mesh its own material, made in scene order):
    // material.id decides every pair that groupOrder and renderOrder leave tied, so z and id are never looked at
    // and the entries are already in material order
    let mut midasc = true;
    let mut lastmid = 0u32;
    let mut e = 0usize;
    while e < n {
        let v = *c_vis.add(e);
        if v & (E_ESC | E_NOITEM) == 0 {
            let o = &*rec(*order.add((v & 0xff_ffff) as usize * 3) as usize);
            let z = *c_vz.add(e);
            let zs = if reversed { -z } else { z };
            let l = if v & E_TRANSMISSIVE != 0 {
                1
            } else if v & E_TRANSPARENT != 0 {
                2
            } else {
                0
            };
            let hi = if l == 0 { ord(zs) } else { !ord(zs) };
            let id = o.oid;
            let lo = ((id as u64) << 32) | e as u64;
            let mid = if l == 0 { *(sc.m_id.at(o.mat as usize) as *const u32) } else { 0 };
            let ro = ord(o.ro);
            let go = ord(*c_vgo.add(e));
            let j = fill[l];
            if j == base[l] {
                first[l] = (mid, ro, go, lo, hi);
            } else {
                if id <= lastid[l] {
                    idsorted[l] = false;
                }
                if l == 0 && mid <= lastmid {
                    midasc = false;
                }
            }
            if l == 0 {
                lastmid = mid;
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
        let by_mid = l == 0 && midasc;
        if by_mid {
            // entry order is the order of (material.id, z, id)
        } else if m <= 32 {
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
                (0, pass * 8, l == 0 && !by_mid && (mmask >> (pass * 8)) & 0xff != 0)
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
                        _ => (ord(*c_vgo.add(e)) >> shift) as usize,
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
        core::ptr::copy_nonoverlapping(isrc, c_sorted.add(base[l]), m);
        l += 1;
    }
    pr.sorted_ok = 1;
}
