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
/// main-list rows only: written from an Ext record (the glue takes geometry, material and group from the object)
const FL_KIND: u8 = 64;
const FL_SPRITE: u8 = 128; // and the object is a Sprite

// material flags (the material space's M_FLAGS column)
use crate::render::{space_cols, MF_TRANSMISSIVE, MF_TRANSPARENT, MF_TWO_PASS, MF_VISIBLE};

// run flags
const R_Z: u32 = 1; // renderer.sortObjects: compute z
const R_SORT: u32 = 2; // sort here (no custom sort function installed)
const R_REVERSED: u32 = 4; // camera.reversedDepth
/// The walk is for WebGPURenderer (src/renderers/common, src/wasm/project.js), whose rules differ from WebGLRenderer's:
/// lists 0 opaque and 2 transparent only (a material's list 1 means: transparent and also drawn in the double pass,
/// list 2 with FL_TWO_PASS in the row); no material.id or variant in the opaque order; z always from the geometry's
/// sphere, also where the object has one of its own; a CF2_SUB object and all below it are three's.
const R_COMMON: u32 = 8;
// what of the CF2_SUB objects this run walks itself (switches of src/wasm/project.js); without them three does, whole
const R_CLIP: u32 = 16; // a ClippingGroup is a Group (the glue finds the clipping context of a row by its position)
const R_LOOP: u32 = 32; // a LineLoop is a position three decides, what is below it is walked
const R_NOCULL: u32 = 64; // every object passes the frustum test: inside a bundle
const R_ARRAY: u32 = 128; // an ArrayCamera: an object is seen if one of the `nfrusta` frustums at `frusta` sees it (FrustumArray)

/// With R_COMMON: the opaque list goes by material.id and variant before distance after all, as WebGLRenderer's (a sort function marked `byMaterial`)
const R_MATERIAL: u32 = 256;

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
    pub(super) cf2: u8,     // 1 (glue) CF2_SUB, 2 (here) `aff_wv` is valid
    pub(super) sf: u8,      // the shadow organ's byte (render seam S3): 1 castShadow, 2 receiveShadow, 4 blind (shadow.rs)
    pub(super) aff_wv: u32, // the seam's world version at which this slot's world matrix was seen to be affine
}

const CF2_AFFINE: u8 = 2;
/// (glue, at classify) a BundleGroup, ClippingGroup (a K_GROUP with CF2_MESH too) or LineLoop (not a K_GROUP): read with R_COMMON only
const CF2_SUB: u8 = 1;
/// (glue, at classify) a K_FAST Mesh: not a Line / Points (the submit organ's continuation draws are Mesh draws)
pub(super) const CF2_MESH: u8 = 4;
// (glue, at classify) what a K_ESC object is, when this kernel can decide it from its `Ext` record all the same. The
// kind stays K_ESC so that a reader which does not know these (shadow, submit) leaves the object to stock code.
pub(super) const CF2_SPRITE: u8 = 8; // a Sprite with three's own frustum test
pub(super) const CF2_OWN: u8 = 16; // a Mesh / Line / Points with a sphere of its own (skinned, instanced, batched ...)
const CF2_LIGHT: u8 = 32; // a light: stock code visits it, and it never makes a render item

/// What this pass needs of an object that is not a plain K_FAST one with a single material: written by the glue
/// (src/wasm/cullkinds.js) at every render, in order position, ascending. 56 bytes.
#[repr(C)]
pub(super) struct Ext {
    pub(super) pos: u32,
    pub(super) fl: u32,          // X_*
    pub(super) sphere: [f64; 4], // object-level bounding sphere, or the Sprite's (0, 0, 0, radius); valid with X_SPHERE
    pub(super) geom: u32,        // geometry slot (0: none)
    pub(super) items: u32,       // X_GROUPS: index of the pair; else the material slot
    pub(super) n: u32,           // not X_GROUPS: 1 (0: the material is not visible)
    pub(super) list: u32,        // the material's list (not X_GROUPS); bits 8-15: materialVariant
}
pub(super) const X_OK: u32 = 1; // the record can stand for the object this render (else stock decides it)
pub(super) const X_SPHERE: u32 = 2; // `sphere` is the object's (without X_OWN / X_SPRITE the geometry's is used)
pub(super) const X_OWN: u32 = 4;
pub(super) const X_SPRITE: u32 = 8;
const X_GROUPS: u32 = 16; // a material array: one item per entry of the groups block
const X_EACH: u32 = 32; // objects.update does something for every object, not once per geometry (skinned, instanced)

/// One visible group of a (geometry, material array) pair: index into geometry.groups | list << 30, material slot,
/// the group's start and count (render.rs GROUP_*).
#[repr(C)]
#[derive(Clone, Copy)]
struct Group {
    group: u32,
    mat: u32,
    start: u32,
    count: u32,
}

/// A (geometry, material array) pair's entries in the groups block; n == u32::MAX: stock decides its objects.
#[repr(C)]
#[derive(Clone, Copy)]
struct Pair {
    at: u32,
    n: u32,
}

/// The Ext records of the pass that ran last, for the other render-path organs (same render: check the stamp first).
#[allow(dead_code)]
pub(super) struct ExtTable {
    pub(super) ext: *const Ext,
    pub(super) n: usize,
    pub(super) stamp: u32,
}
#[allow(dead_code)]
pub(super) static mut EXTS: ExtTable = ExtTable { ext: core::ptr::null(), n: 0, stamp: 0 };

/// The record at order position `k`, or null. `cur` is the caller's cursor (0 at the start of a walk): positions must
/// be asked for in ascending order.
#[inline(always)]
pub(super) unsafe fn ext_at(ext: *const Ext, n: usize, cur: &mut usize, k: usize) -> *const Ext {
    while *cur < n && ((*ext.add(*cur)).pos as usize) < k {
        *cur += 1;
    }
    if *cur < n && (*ext.add(*cur)).pos as usize == k {
        ext.add(*cur)
    } else {
        core::ptr::null()
    }
}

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
    ext: *const Ext, // records of the objects that are not plain K_FAST ones, ascending by position
    next: u32,
    groups: *const Group,
    escapes: u32,   // in / out: a position that stock code decides and that may make items was met
    pairs: *const Pair,
    frusta: *const [f64; 24], // R_ARRAY: planes, as `planes`
    nfrusta: u32,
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

/// FrustumArray.intersectsSphere: one of the frustums is enough.
#[inline(never)]
unsafe fn seen_by_one(frusta: *const [f64; 24], n: usize, ws: *const f64) -> bool {
    for j in 0..n {
        if sphere_inside(&*frusta.add(j), *ws, *ws.add(1), *ws.add(2), *ws.add(3)) {
            return true;
        }
    }
    false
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

/// The z of an item whose sphere (local `s`, world `ws`) belongs to slot `i`.
/// stock: Vector4.copy( center ) (w = 1), applyMatrix4( matrixWorld ), applyMatrix4( projScreen ).
/// When the world matrix is affine (row 3 = 0 0 0 1) and the center finite, the first product is the world sphere's
/// center, operation for operation (Vector3.applyMatrix4 divides by that same row, which is exactly 1), and w is
/// exactly 1: the matrix is not read again.
#[inline(always)]
unsafe fn sphere_z(i: usize, o: *mut Rec, s: *const f64, ws: *const f64, pj: &[f64; 16]) -> f64 {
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
        pj[2] * *ws + pj[6] * *ws.add(1) + pj[10] * *ws.add(2) + pj[14] * 1.0
    } else {
        point_z(i, s, pj)
    }
}

/// The same z, the matrix read (for a sphere that is not the slot's `world_sphere`).
#[inline(always)]
unsafe fn point_z(i: usize, s: *const f64, pj: &[f64; 16]) -> f64 {
    let (x, y, z) = (*s, *s.add(1), *s.add(2));
    let e = crate::world(i) as *const f64;
    let x1 = *e * x + *e.add(4) * y + *e.add(8) * z + *e.add(12) * 1.0;
    let y1 = *e.add(1) * x + *e.add(5) * y + *e.add(9) * z + *e.add(13) * 1.0;
    let z1 = *e.add(2) * x + *e.add(6) * y + *e.add(10) * z + *e.add(14) * 1.0;
    let w1 = *e.add(3) * x + *e.add(7) * y + *e.add(11) * z + *e.add(15) * 1.0;
    pj[2] * x1 + pj[6] * y1 + pj[10] * z1 + pj[14] * w1
}

/// The list of a row, and FL_TWO_PASS where list 1 says so (R_COMMON).
#[inline(always)]
fn list_of(l: u32, common: bool) -> (u32, u8) {
    if common && l == 1 {
        (2, FL_TWO_PASS)
    } else {
        (l, 0)
    }
}

/// What `special` keeps between objects.
struct Sp<'a> {
    rw: Rows,
    cap: usize,
    pj: &'a [f64; 16],
    want_z: bool,
    reversed: bool,
    common: bool,
    nocull: bool,
    frusta: *const [f64; 24], // one, but for an ArrayCamera
    nfrusta: usize,
    stamp: u32,
    ext: *const Ext,
    next: usize,
    cur: usize,
    groups: *const Group,
    pairs: *const Pair,
    counts: [u32; 3],
    sortable: bool,
    escapes: bool,
}

/// projectObject for the object at position `k` (slot `i`, visible, in the camera's layers) that has an Ext record:
/// a Sprite, an object with its own sphere, a material array. `n`: rows written. Returns the new `n`, or usize::MAX
/// if the table has no room for its items (nothing was written).
#[inline(never)]
unsafe fn special(c: &mut Sp, i: usize, k: usize, go: f64, mut n: usize) -> usize {
    let o = rec(i);
    let rw = c.rw;
    let cf = (*o).cf;
    let x = ext_at(c.ext, c.next, &mut c.cur, k);
    let culled = cf & CF_FRUSTUM != 0 && !c.nocull;
    let fl = if x.is_null() { 0 } else { (*x).fl };
    let mut ok = fl & X_OK != 0 && cf & CF_STALE == 0;
    let grouped = fl & X_GROUPS != 0;
    let mut pair = Pair { at: 0, n: 0 };
    if ok && grouped {
        pair = *c.pairs.add((*x).items as usize);
        ok = pair.n != u32::MAX;
    }
    let sc = space_cols();
    let own_z = c.common && c.want_z && fl & X_OWN != 0; // z is not the tested sphere's
    let need = culled || (c.want_z && fl & X_SPRITE == 0 && !own_z);
    let g = if x.is_null() { 0 } else { (*x).geom as usize };
    let mut s: *const f64 = core::ptr::null();
    let mut ws: *const f64 = core::ptr::null();
    if ok && need {
        if fl & (X_OWN | X_SPRITE) != 0 {
            ok = fl & X_SPHERE != 0; // a null sphere: stock computes it
            s = (*x).sphere.as_ptr();
        } else {
            ok = g != 0 && *(sc.g_stamp.at(g) as *const u32) == c.stamp;
            if ok {
                s = sc.g_sphere.at(g) as *const f64;
            }
        }
        if ok {
            ws = world_sphere_of(i, s);
            ok = !ws.is_null();
        }
    }
    if ok && own_z {
        ok = g != 0 && *(sc.g_stamp.at(g) as *const u32) == c.stamp;
    }
    if !ok {
        rw.entry(n, i as u32, k as u32, go, FL_STOCKPOS);
        c.escapes = true;
        return n + 1;
    }
    let x = &*x;
    if culled && !seen_by_one(c.frusta, c.nfrusta, ws) {
        return n;
    }
    let m = if grouped { pair.n } else { x.n } as usize;
    if n + m.max(1) > c.cap {
        return usize::MAX;
    }
    let mut zv = 0.0;
    if c.want_z {
        zv = if fl & X_SPRITE != 0 {
            // Vector4.setFromMatrixPosition( matrixWorld ).applyMatrix4( projScreen )
            let e = crate::world(i) as *const f64;
            c.pj[2] * *e.add(12) + c.pj[6] * *e.add(13) + c.pj[10] * *e.add(14) + c.pj[14] * 1.0
        } else if own_z {
            point_z(i, sc.g_sphere.at(g) as *const f64, c.pj)
        } else {
            sphere_z(i, o, s, ws, c.pj)
        };
    }
    // objects.update: once per geometry, or for every object
    let mut up = 0u8;
    if g == 0 {
        up = FL_UPDATE;
    } else {
        let seen = sc.g_seen.at(g) as *mut u32;
        if *seen != c.stamp {
            up = FL_UPDATE;
            *seen = c.stamp;
        }
    }
    if fl & X_EACH != 0 {
        up = FL_UPDATE;
    }
    let ro = (*o).ro;
    if zv != zv || ro != ro || go != go {
        if m > 0 {
            c.sortable = false;
        }
    }
    let z = if c.reversed { -zv } else { zv };
    let kind = if fl & X_SPRITE != 0 { FL_KIND | FL_SPRITE } else { FL_KIND };
    // a plain Mesh / Line / Points: the submit organ may plan its groups' draws from the geometry's facts; the others 0
    let geo = if grouped && (*o).kind == K_FAST { g as u32 } else { 0 };
    let row = |n: usize, lf: u8, mat: u32, group: i32| {
        *rw.oslot.add(n) = i as u32;
        *rw.opos.add(n) = k as u32;
        *rw.go.add(n) = go;
        *rw.lf.add(n) = lf | kind;
        *rw.geo.add(n) = geo;
        *rw.mat.add(n) = mat;
        *rw.group.add(n) = group;
        *rw.ro.add(n) = ro;
        *rw.z.add(n) = z;
        *rw.oid.add(n) = (*o).oid;
        *rw.var.add(n) = (x.list >> 8) as u8;
    };
    if m == 0 {
        // no visible material: the row is for objects.update alone
        if up != 0 {
            row(n, LIST_NONE | up, 0, -1);
            n += 1;
        }
        return n;
    }
    if !grouped {
        let (l, two) = list_of(x.list & 3, c.common);
        c.counts[l as usize] += 1;
        row(n, l as u8 | up | two, x.items, -1);
        return n + 1;
    }
    let mut j = 0;
    while j < m {
        let e = *c.groups.add(pair.at as usize + j);
        let (l, two) = list_of(e.group >> 30, c.common);
        c.counts[l as usize] += 1;
        row(n, l as u8 | up | two, e.mat, (e.group & 0x3fff_ffff) as i32);
        *rw.gs.add(n) = e.start;
        *rw.gc.add(n) = e.count;
        up = 0;
        n += 1;
        j += 1;
    }
    n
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
    gs: *mut u32,
    gc: *mut u32,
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
            gs: t.gs,
            gc: t.gc,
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
    let common = pr.flags & R_COMMON != 0;
    let nocull = pr.flags & R_NOCULL != 0;
    let frusta = if pr.flags & R_ARRAY != 0 { pr.frusta } else { core::ptr::null() };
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
    let mut sp = Sp {
        rw,
        cap,
        pj: &pj,
        want_z,
        reversed,
        common,
        nocull,
        frusta: if frusta.is_null() { &pr.planes } else { frusta },
        nfrusta: if frusta.is_null() { 1 } else { pr.nfrusta as usize },
        stamp,
        ext: pr.ext,
        next: pr.next as usize,
        cur: 0,
        groups: pr.groups,
        pairs: pr.pairs,
        counts: [0; 3],
        sortable: true,
        escapes: pr.escapes != 0,
    };
    EXTS = ExtTable { ext: pr.ext, n: pr.next as usize, stamp };

    let mut k = pr.start as usize;
    let mut room = cap; // 0 once an object's groups did not fit
    while k < count {
        if n >= room {
            // the table is full: the glue grows it and calls again from here (position k not yet looked at)
            pr.start = k as u32;
            pr.status = NEED_ROWS;
            pr.nvis = n as u32;
            t.n = n as u32;
            pr.nopaque = n_op + sp.counts[0];
            pr.ntransmissive = n_tm + sp.counts[1];
            pr.ntransparent = n_tp + sp.counts[2];
            pr.sortable = (sortable && sp.sortable) as u32;
            pr.escapes = sp.escapes as u32;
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
        let special_node = common && (*o).cf2 & CF2_SUB != 0;
        if special_node
            && if (*o).kind == K_GROUP { (*o).cf2 & CF2_MESH == 0 || pr.flags & R_CLIP == 0 } else { pr.flags & R_LOOP == 0 }
        {
            // before the layers test: three records a bundle whatever its layers say
            rw.entry(n, i as u32, k as u32, go, FL_STOCKPOS);
            sp.escapes = true;
            n += 1;
            *c_gos.add(k) = go;
            k = *ent.add(1) as usize;
            continue;
        }
        let kind = (*o).kind;
        if kind != 0 && ((*o).layers & cam_mask) != 0 {
            let m = (*o).mat as usize;
            if kind == K_GROUP {
                go = (*o).ro;
            } else if special_node {
                rw.entry(n, i as u32, k as u32, go, FL_STOCKPOS); // a LineLoop: an error message, no item
                n += 1;
            } else if (kind == K_FAST && m == 0) || (kind == K_ESC && (*o).cf2 & (CF2_SPRITE | CF2_OWN) != 0) {
                let r = special(&mut sp, i, k, go, n);
                if r == usize::MAX {
                    room = 0; // grow, then look at it again
                    continue;
                }
                n = r;
            } else if kind == K_ESC {
                rw.entry(n, i as u32, k as u32, go, FL_STOCKPOS);
                sp.escapes |= (*o).cf2 & CF2_LIGHT == 0;
                n += 1;
            } else {
                // K_FAST
                // resource slots (render seam spaces); their per-render facts are valid at this render's stamp
                let g = (*o).geom as usize;
                let culled = cf & CF_FRUSTUM != 0 && !nocull;
                let g_ok = g != 0 && *(sc.g_stamp.at(g) as *const u32) == stamp;
                let mut esc = cf & CF_STALE != 0;
                if (culled || want_z) && !g_ok {
                    esc = true; // no current sphere for this geometry: stock computes it
                }
                if esc {
                    rw.entry(n, i as u32, k as u32, go, FL_STOCKPOS);
                    sp.escapes = true;
                    n += 1;
                } else {
                    let s = sc.g_sphere.at(g) as *const f64;
                    // Sphere.copy( geometry.boundingSphere ).applyMatrix4( matrixWorld ), kept per slot by the
                    // seam and recomputed only when the world matrix or the local sphere changed
                    let ws = if culled || want_z { world_sphere_of(i, s) } else { core::ptr::null() };
                    let inside = if (culled || want_z) && ws.is_null() {
                        // no sphere column (cannot happen once the glue has registered it): stock decides
                        rw.entry(n, i as u32, k as u32, go, FL_STOCKPOS);
                        sp.escapes = true;
                        n += 1;
                        false
                    } else {
                        !culled
                            || if frusta.is_null() {
                                sphere_inside(&pl, *ws, *ws.add(1), *ws.add(2), *ws.add(3))
                            } else {
                                seen_by_one(frusta, pr.nfrusta as usize, ws)
                            }
                    };
                    // the material is looked at only for an object that passed the frustum test, as stock does: a
                    // culled object with no current material facts needs no escape
                    let inside = inside
                        && if *(sc.m_stamp.at(m) as *const u32) == stamp {
                            true
                        } else {
                            rw.entry(n, i as u32, k as u32, go, FL_STOCKPOS);
                            sp.escapes = true;
                            n += 1;
                            false
                        };
                    if inside {
                        let zv = if want_z { sphere_z(i, o, s, ws, &pj) } else { 0.0 };
                        let mf = *(sc.m_flags.at(m) as *const u32);
                        let mut li = 0u8;
                        let mut twice = 0u8;
                        if mf & MF_VISIBLE == 0 {
                            li = LIST_NONE;
                        } else if mf & MF_TRANSMISSIVE != 0 {
                            let (l, two) = list_of(1, common);
                            li = l as u8;
                            twice = two;
                            if common {
                                n_tp += 1;
                            } else {
                                n_tm += 1;
                            }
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
                        let mut fl = if mf & MF_TWO_PASS != 0 && li != LIST_NONE { FL_TWO_PASS } else { twice };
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

    n_op += sp.counts[0];
    n_tm += sp.counts[1];
    n_tp += sp.counts[2];
    sortable &= sp.sortable;
    pr.start = count as u32;
    pr.nvis = n as u32;
    t.n = n as u32;
    t.nk = n as u32;
    pr.nopaque = n_op;
    pr.ntransmissive = n_tm;
    pr.ntransparent = n_tp;
    pr.sortable = sortable as u32;
    pr.sorted_ok = 0;
    pr.escapes = sp.escapes as u32;
    if !sortable || sp.escapes {
        return; // escapes: stock code adds items first, then cull_sort takes the whole table
    }
    if n > pr.keys_cap as usize {
        pr.status = NEED_KEYS; // the glue grows the scratch and calls again: the walk is done, the sort is left
        return;
    }
    sort_rows(pr, rw, n, n, n_op, n_tm, n_tp);
}

/// Sorts all rows of the table, the kernel's and those the glue appended for items stock code built (their
/// material.id is in the scratch, row by row, where sort_rows looks for it). nvis: the table's rows; nopaque ...:
/// the lists' lengths; the caller has made sure that the scratch is large enough and no key is NaN.
#[no_mangle]
pub unsafe extern "C" fn cull_sort(p: *mut Params) {
    let pr = &mut *p;
    let t = &*pr.items;
    let rw = Rows::of(t);
    sort_rows(pr, rw, pr.nvis as usize, t.nk as usize, pr.nopaque, pr.ntransmissive, pr.ntransparent);
}

/// The lists' stock order into the table's `perm`: n rows, of which [0, nk) are this kernel's.
#[inline(never)]
unsafe fn sort_rows(pr: &mut Params, rw: Rows, n: usize, nk: usize, n_op: u32, n_tm: u32, n_tp: u32) {
    let sc = space_cols();

    // ---- sort: reproduces painterSortStable / reversePainterSortStable -------------------------
    // opaque:                    groupOrder, renderOrder, material.id, materialVariant, z, id (then push order: the
    //                            groups of one object can share a material; rows of one object are in push order)
    // transmissive, transparent: groupOrder, renderOrder, -z, id
    // with R_COMMON and not R_MATERIAL the opaque list has no material.id and no materialVariant either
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
    let common = pr.flags & (R_COMMON | R_MATERIAL) == R_COMMON;
    let variants = !common && (pr.next != 0 || n != nk); // else every row is a plain mesh's, line's or points': variant 0
    let mut vmask = 0u8;
    let mut var0 = 0u8;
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
    let mut midasc = !common;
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
            let mid = if l != 0 || common {
                0
            } else if e < nk {
                *(sc.m_id.at(*rw.mat.add(e) as usize) as *const u32)
            } else {
                *em.add(e)
            };
            let ro = ord(*rw.ro.add(e));
            let go = ord(*rw.go.add(e));
            let j = fill[l];
            if l == 0 && variants {
                let v = *rw.var.add(e);
                if j == 0 {
                    var0 = v;
                }
                vmask |= v ^ var0;
            }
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
    let (r_ro, r_go, r_var) = (rw.ro, rw.go, rw.var);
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
        // materialVariant, material.id (opaque only), renderOrder, groupOrder: by row index, ping-ponging between the dead (z, id)
        // buffer and this list's segment of `perm`, started so that the last pass lands in `perm`
        let live_pass = |pass: usize| -> bool {
            if pass == 0 {
                l == 0 && !by_mid && vmask != 0
            } else if pass < 5 {
                l == 0 && !by_mid && (mmask >> ((pass - 1) * 8)) & 0xff != 0
            } else if pass < 13 {
                (romask[l] >> ((pass - 5) * 8)) & 0xff != 0
            } else {
                (gomask[l] >> ((pass - 13) * 8)) & 0xff != 0
            }
        };
        let mut lives = 0;
        let mut pass = 0;
        while pass < 21 {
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
        while pass < 21 {
            if live_pass(pass) {
                let (word, shift) = if pass == 0 {
                    (3, 0)
                } else if pass < 5 {
                    (0, (pass - 1) * 8)
                } else if pass < 13 {
                    (1, (pass - 5) * 8)
                } else {
                    (2, (pass - 13) * 8)
                };
                let mut count = [0u32; 256];
                let digit = |e: u32| -> usize {
                    let e = e as usize;
                    (match word {
                        0 => (*em.add(e) >> shift) as usize,
                        1 => (ord(*r_ro.add(e)) >> shift) as usize,
                        3 => *r_var.add(e) as usize,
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
