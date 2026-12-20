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

// entry flags: the DrawItem table's `fl` and `list` columns (render seam)
use crate::render::{DrawItems, FL_STOCKPOS, FL_TWO_PASS, FL_UPDATE, LIST_NONE};

// material flags (the material space's M_FLAGS column)
use crate::render::{space_cols, MF_TRANSMISSIVE, MF_TRANSPARENT, MF_TWO_PASS, MF_VISIBLE};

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
    pub(super) sf: u8,      // the shadow organ's byte (render seam S3): 1 castShadow, 2 receiveShadow, 4 blind (shadow.rs)
    pub(super) aff_wv: u32, // the seam's world version at which this slot's world matrix was seen to be affine
}

const CF2_AFFINE: u8 = 2;
/// (glue, at classify) a K_FAST Mesh: not a Line / Points (the submit organ's continuation draws are Mesh draws)
pub(super) const CF2_MESH: u8 = 4;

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
    // out (in and out across a continued call)
    nvis: u32,          // rows written (also the table's `n`)
    nopaque: u32,
    ntransmissive: u32,
    ntransparent: u32,
    sorted_ok: u32, // 1 if the table's `perm` holds the three lists in stock order
    gos: *mut f64,  // scratch: groupOrder per order position, room for `count` (one slab.malloc block, the glue's)
    items: *mut DrawItems, // the render list's DrawItem table: one row per entry, `perm` from the sort
    keys: *mut u8,  // scratch for the sort: KEY_BYTES per row, 16-aligned
    keys_cap: u32,  // rows `keys` has room for
    start: u32,     // in: order position to walk from (0 on a first call; `count` when only the sort is left)
    status: u32,    // out: 0 done, NEED_ROWS (the table is full at `start`), NEED_KEYS (sort scratch too small)
    sortable: u32,  // in / out: sorting here is still possible (no NaN key seen so far)
}

/// Bytes of sort scratch per row: (z, id, row) keys twice (ping-pong) and material.id. (cull.js KEY_BYTES)
#[allow(dead_code)]
pub const KEY_BYTES: usize = 36;
const NEED_ROWS: u32 = 1;
const NEED_KEYS: u32 = 2;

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

// the columns of a DrawItem table, hoisted (valid for one call: the glue re-points them only between calls)
#[derive(Clone, Copy)]
struct Rows {
    go: *mut f64,
    ro: *mut f64,
    z: *mut f64,
    oslot: *mut u32,
    opos: *mut u32,
    geo: *mut u32,
    mat: *mut u32,
    group: *mut i32,
    oid: *mut u32,
    perm: *mut u32,
    lf: *mut u8,
    var: *mut u8,
}

impl Rows {
    #[inline(always)]
    unsafe fn of(t: &DrawItems) -> Rows {
        Rows {
            go: t.go,
            ro: t.ro,
            z: t.z,
            oslot: t.oslot,
            opos: t.opos,
            geo: t.geo,
            mat: t.mat,
            group: t.group,
            oid: t.oid,
            perm: t.perm,
            lf: t.lf,
            var: t.var,
        }
    }

    /// A row for an entry that is not an item: stock code decides position `k` (FL_STOCKPOS), or the material is
    /// invisible (flags 0 or FL_UPDATE).
    #[inline(always)]
    unsafe fn entry(self, n: usize, slot: u32, k: u32, go: f64, fl: u8) {
        *self.oslot.add(n) = slot;
        *self.opos.add(n) = k;
        *self.go.add(n) = go;
        *self.lf.add(n) = LIST_NONE | fl;
    }
}

#[no_mangle]
pub unsafe extern "C" fn cull_run(p: *mut Params) {
    let pr = &mut *p;
    let c_gos = pr.gos;
    let t = &mut *pr.items;
    let rw = Rows::of(t);
    let cap = t.cap as usize;
    let order = pr.order;
    let count = pr.count as usize;
    let cam_mask = pr.cam_mask;
    let want_z = pr.flags & R_Z != 0;
    let reversed = pr.flags & R_REVERSED != 0;
    let stamp = pr.stamp;
    let pl = pr.planes;
    let pj = pr.proj;

    // a continued call picks the walk up where the last one stopped
    let mut n = pr.nvis as usize;
    let (mut n_op, mut n_tm, mut n_tp) = (pr.nopaque, pr.ntransmissive, pr.ntransparent);
    let mut sortable = pr.sortable != 0 && pr.flags & R_SORT != 0;
    pr.status = 0;

    // resource columns, hoisted (render seam spaces)
    let sc = space_cols();

    let mut k = pr.start as usize;
    while k < count {
        if n >= cap {
            // the table is full: the glue grows it and calls again from here (position k not yet looked at)
            pr.start = k as u32;
            pr.status = NEED_ROWS;
            pr.nvis = n as u32;
            t.n = n as u32;
            pr.nopaque = n_op;
            pr.ntransmissive = n_tm;
            pr.ntransparent = n_tp;
            pr.sortable = sortable as u32;
            return;
        }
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
                rw.entry(n, i as u32, k as u32, go, FL_STOCKPOS);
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
                    rw.entry(n, i as u32, k as u32, go, FL_STOCKPOS);
                    n += 1;
                } else {
                    let s = sc.g_sphere.at(g) as *const f64;
                    // Sphere.copy( geometry.boundingSphere ).applyMatrix4( matrixWorld ), kept per slot by the
                    // seam and recomputed only when the world matrix or the local sphere changed
                    let ws = if culled || want_z { world_sphere_of(i, s) } else { core::ptr::null() };
                    let inside = if (culled || want_z) && ws.is_null() {
                        // no sphere column (cannot happen once the glue has registered it): stock decides
                        rw.entry(n, i as u32, k as u32, go, FL_STOCKPOS);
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
                            rw.entry(n, i as u32, k as u32, go, FL_STOCKPOS);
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
                        let mut li = 0u8;
                        if mf & MF_VISIBLE == 0 {
                            li = LIST_NONE;
                        } else if mf & MF_TRANSMISSIVE != 0 {
                            li = 1;
                            n_tm += 1;
                        } else if mf & MF_TRANSPARENT != 0 {
                            li = 2;
                            n_tp += 1;
                        } else {
                            n_op += 1;
                        }
                        let ro = (*o).ro;
                        if li != LIST_NONE && sortable {
                            // a NaN key makes the stock comparator inconsistent (engine-defined order):
                            // leave the sort to the engine
                            if zv != zv || ro != ro || go != go {
                                sortable = false;
                            }
                        }
                        // WebGLObjects.update() works once per geometry per frame; flag the first user
                        // three draws a transparent double-sided material twice (back, then front): the submit
                        // organ leaves it to three (MF_TWO_PASS is only set when the sync wrote the submit facts)
                        let mut fl = if mf & MF_TWO_PASS != 0 && li != LIST_NONE { FL_TWO_PASS } else { 0u8 };
                        if g == 0 {
                            fl |= FL_UPDATE;
                        } else {
                            let seen = sc.g_seen.at(g) as *mut u32;
                            if *seen != stamp {
                                fl |= FL_UPDATE;
                                *seen = stamp;
                            }
                        }
                        // the row: what WebGLRenderList.push writes into a render item (z with its sign flipped
                        // for a reversed depth buffer, as push does)
                        *rw.oslot.add(n) = i as u32;
                        *rw.opos.add(n) = k as u32;
                        *rw.go.add(n) = go;
                        *rw.lf.add(n) = li | fl;
                        *rw.geo.add(n) = g as u32;
                        *rw.mat.add(n) = m as u32;
                        *rw.group.add(n) = -1;
                        *rw.ro.add(n) = ro;
                        *rw.z.add(n) = if reversed { -zv } else { zv };
                        *rw.oid.add(n) = (*o).oid;
                        *rw.var.add(n) = 0;
                        n += 1;
                    }
                }
            }
        }
        *c_gos.add(k) = go;
        k += 1;
    }

    pr.start = count as u32;
    pr.nvis = n as u32;
    t.n = n as u32;
    t.nk = n as u32;
    pr.nopaque = n_op;
    pr.ntransmissive = n_tm;
    pr.ntransparent = n_tp;
    pr.sortable = sortable as u32;
    pr.sorted_ok = 0;
    if !sortable {
        return;
    }
    if n > pr.keys_cap as usize {
        pr.status = NEED_KEYS; // the glue grows the scratch and calls again: the walk is done, the sort is left
        return;
    }

    // ---- sort: reproduces painterSortStable / reversePainterSortStable -------------------------
    // opaque:                    groupOrder, renderOrder, material.id, materialVariant (0 here), z, id
    // transmissive, transparent: groupOrder, renderOrder, -z, id
    // A stable byte-radix sort, least significant key first, that skips every byte which is the
    // same for the whole list (in most scenes: all of renderOrder and groupOrder, the top bytes of
    // id and z, and all but one byte of material.id). No comparisons, so no NaN or -0 questions:
    // NaN keys never get here and ord() folds -0 into +0.
    // Rows are the sort's entries; the result goes to the table's `perm`, list by list.
    let keys = pr.keys;
    let ka = keys as *mut Zk; // (z, id, row)
    let kb = keys.add(n * 16) as *mut Zk;
    let em = keys.add(n * 32) as *mut u32; // material.id per row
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
        let l = (*rw.lf.add(e) & LIST_NONE) as usize;
        if l < 3 {
            // z is stored with push's sign flip for a reversed depth buffer: the key stock compares
            let zs = *rw.z.add(e);
            let hi = if l == 0 { ord(zs) } else { !ord(zs) };
            let id = *rw.oid.add(e);
            let lo = ((id as u64) << 32) | e as u64;
            let mid = if l == 0 { *(sc.m_id.at(*rw.mat.add(e) as usize) as *const u32) } else { 0 };
            let ro = ord(*rw.ro.add(e));
            let go = ord(*rw.go.add(e));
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
            fill[l] = j + 1;
        }
        e += 1;
    }
    let (r_ro, r_go) = (rw.ro, rw.go);
    let mut l = 0;
    while l < 3 {
        let m = len[l];
        // (z, id): the key travels with the row index
        let mut src = ka.add(base[l]);
        let mut dst = kb.add(base[l]);
        let by_mid = l == 0 && midasc;
        if by_mid {
            // row order is the order of (material.id, z, id)
        } else if m <= 32 {
            // insertion sort; (hi, lo) is unique per row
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
        // material.id (opaque only), renderOrder, groupOrder: by row index, ping-ponging between the dead (z, id)
        // buffer and this list's segment of `perm`, started so that the last pass lands in `perm`
        let live_pass = |pass: usize| -> bool {
            if pass < 4 {
                l == 0 && !by_mid && (mmask >> (pass * 8)) & 0xff != 0
            } else if pass < 12 {
                (romask[l] >> ((pass - 4) * 8)) & 0xff != 0
            } else {
                (gomask[l] >> ((pass - 12) * 8)) & 0xff != 0
            }
        };
        let mut lives = 0;
        let mut pass = 0;
        while pass < 20 {
            if live_pass(pass) {
                lives += 1;
            }
            pass += 1;
        }
        let pseg = rw.perm.add(base[l]);
        let spare = dst as *mut u32; // 16 bytes per row, dead once the (z, id) sort is done
        let (mut isrc, mut idst) = if lives & 1 == 0 { (pseg, spare) } else { (spare, pseg) };
        let mut j = 0;
        while j < m {
            *isrc.add(j) = (*src.add(j)).lo as u32;
            j += 1;
        }
        pass = 0;
        while pass < 20 {
            if live_pass(pass) {
                let (word, shift) = if pass < 4 {
                    (0, pass * 8)
                } else if pass < 12 {
                    (1, (pass - 4) * 8)
                } else {
                    (2, (pass - 12) * 8)
                };
                let mut count = [0u32; 256];
                let digit = |e: u32| -> usize {
                    let e = e as usize;
                    (match word {
                        0 => (*em.add(e) >> shift) as usize,
                        1 => (ord(*r_ro.add(e)) >> shift) as usize,
                        _ => (ord(*r_go.add(e)) >> shift) as usize,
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
        l += 1;
    }
    pr.sorted_ok = 1;
}
