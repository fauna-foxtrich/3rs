//! 3rs shadow organ: the scene walk of WebGLShadowMap.renderObject, one call per (light, viewport).
//!
//! Walks the seam's pre-order of the scene with the object column (the cull organ's record: visible, kind,
//! layers, frustumCulled, geometry and material slots, and the shadow byte `sf`) and the frustum test, and
//! writes, in stock's traversal order, one row of the pass's DrawItem table (render seam, RENDER-SEAM §5) per
//! object that passes `visible` (subtree), layers, `castShadow || ( receiveShadow && VSM )` and the shadow
//! frustum. JS then picks the depth material and draws. Anything not decided exactly here gets a row with
//! FL_STOCKPOS and is decided by stock JS.
//!
//! Valid only when the glue has checked the frame context (render.js renderCurrent): the geometry spheres are
//! those synced at `stamp`, and the cull pass of the same render left CF_STALE on the objects whose handed-out
//! world matrix differs from the slab.

use super::cull::{rec, sphere_inside, world_sphere_of, CF_FRUSTUM, CF_STALE, CF_VISIBLE, K_ESC, K_FAST};
use crate::render::{DrawItems, FL_STOCKPOS, FL_UPDATE, LIST_NONE};

// the object column's shadow byte (Rec.sf; written by the Object3D accessors and the cull organ's classify)
const SF_CAST: u8 = 1; // object.castShadow is truthy
const SF_RECEIVE: u8 = 2; // object.receiveShadow is truthy
const SF_BLIND: u8 = 4; // one of the two is shadowed by a class or an own property: stock reads it

const R_VSM: u32 = 1; // shadowMap.type === VSMShadowMap

const NEED_ROWS: u32 = 1;

#[repr(C)]
pub struct Params {
    planes: [f64; 24], // 6 x (normal xyz, constant) of shadow.getFrustum( face )
    order: *const u32, // 3 u32 per position: slot, subtree end position, parent position
    count: u32,
    mask: i32,  // layers the casters are tested against
    flags: u32, // R_*
    stamp: u32, // the render stamp the frame context's sync wrote (geometry spheres, first-use marks)
    start: u32, // in: order position to walk from (0 on a first call); out: where a full table stopped
    status: u32, // out: 0 done, NEED_ROWS (the table is full at `start`)
    items: *mut DrawItems, // this (light, viewport)'s table: one row per entry, in traversal order
    mv: *mut f64, // out: 16 f64 per row, object.modelViewMatrix of the rows that are items
    mvi: [f64; 16], // shadowCamera.matrixWorldInverse.elements
}

/// Matrix4.multiplyMatrices( a, b ) into `out`, operation for operation (column-major, sums left to right)
#[inline(always)]
unsafe fn mul4(a: &[f64; 16], b: *const f64, out: *mut f64) {
    let mut c = 0;
    while c < 4 {
        let (b1, b2, b3, b4) = (*b.add(c * 4), *b.add(c * 4 + 1), *b.add(c * 4 + 2), *b.add(c * 4 + 3));
        let mut r = 0;
        while r < 4 {
            *out.add(c * 4 + r) = a[r] * b1 + a[4 + r] * b2 + a[8 + r] * b3 + a[12 + r] * b4;
            r += 1;
        }
        c += 1;
    }
}

#[no_mangle]
pub unsafe extern "C" fn shadow_run(p: *mut Params) {
    let pr = &mut *p;
    let t = &mut *pr.items;
    let (oslot, opos, geo, mat, group, lf) = (t.oslot, t.opos, t.geo, t.mat, t.group, t.lf);
    let cap = t.cap as usize;
    let order = pr.order;
    let count = pr.count as usize;
    let mask = pr.mask;
    let stamp = pr.stamp;
    let sc = crate::render::space_cols();
    let pl = pr.planes;
    let mv = pr.mv;
    let mvi = pr.mvi;
    // castShadow || ( receiveShadow && type === VSMShadowMap )
    let want = if pr.flags & R_VSM != 0 { SF_CAST | SF_RECEIVE } else { SF_CAST } | SF_BLIND;

    // a continued call picks the walk up where the last one stopped
    let mut n = t.n as usize;
    let mut items = t.len[0];
    pr.status = 0;

    let mut k = pr.start as usize;
    while k < count {
        let ent = order.add(k * 3);
        let i = *ent as usize;
        let o = &*rec(i);
        let cf = o.cf;
        if cf & CF_VISIBLE == 0 {
            k = *ent.add(1) as usize; // skip the subtree
            continue;
        }
        let kind = o.kind;
        if kind >= K_FAST && (o.layers & mask) != 0 && o.sf & want != 0 {
            if n >= cap {
                // the table is full: the glue grows it and calls again from here (position k not yet looked at)
                pr.start = k as u32;
                pr.status = NEED_ROWS;
                t.n = n as u32;
                t.len[0] = items;
                return;
            }
            if kind == K_ESC || cf & (CF_STALE) != 0 || o.sf & SF_BLIND != 0 {
                *oslot.add(n) = i as u32;
                *opos.add(n) = k as u32;
                *lf.add(n) = LIST_NONE | FL_STOCKPOS;
                n += 1;
            } else {
                // the geometry's slot in the render seam's geometry space (0: none); columns hoisted in `sc`
                let g = o.geom as usize;
                let mut esc = false;
                let mut inside = true;
                if cf & CF_FRUSTUM != 0 {
                    if g == 0 || *(sc.g_stamp.at(g) as *const u32) != stamp {
                        esc = true; // no current sphere for this geometry: stock computes it
                    } else {
                        // Sphere.copy( geometry.boundingSphere ).applyMatrix4( matrixWorld ), kept per slot by the seam
                        let ws = world_sphere_of(i, sc.g_sphere.at(g) as *const f64);
                        if ws.is_null() {
                            esc = true; // no sphere column: stock decides
                        } else {
                            inside = sphere_inside(&pl, *ws, *ws.add(1), *ws.add(2), *ws.add(3));
                        }
                    }
                }
                if esc {
                    *oslot.add(n) = i as u32;
                    *opos.add(n) = k as u32;
                    *lf.add(n) = LIST_NONE | FL_STOCKPOS;
                    n += 1;
                } else if inside {
                    // WebGLObjects.update() works once per geometry per frame; flag the first user
                    let mut fl = 0u8;
                    if g == 0 {
                        fl = FL_UPDATE;
                    } else {
                        let seen = sc.g_seen.at(g) as *mut u32;
                        if *seen != stamp {
                            fl = FL_UPDATE;
                            *seen = stamp;
                        }
                    }
                    // object.modelViewMatrix.multiplyMatrices( shadowCamera.matrixWorldInverse, object.matrixWorld )
                    mul4(&mvi, crate::world(i), mv.add(n * 16));
                    *oslot.add(n) = i as u32;
                    *opos.add(n) = k as u32;
                    *geo.add(n) = g as u32;
                    *mat.add(n) = o.mat; // 0: an array (the glue resolves it and its groups)
                    *group.add(n) = -1;
                    *lf.add(n) = fl; // list 0: an item
                    n += 1;
                    items += 1;
                }
            }
        }
        k += 1;
    }
    pr.start = count as u32;
    t.n = n as u32;
    t.nk = n as u32;
    t.len[0] = items;
}
