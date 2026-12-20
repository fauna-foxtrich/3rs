//! 3rs shadow organ: the scene walk of WebGLShadowMap.renderObject, one call per (light, viewport).
//!
//! Walks the cull organ's cached pre-order with the cull organ's columns and frustum test and emits,
//! in stock's traversal order, the positions of the objects that pass `visible` (subtree), layers,
//! `castShadow || ( receiveShadow && VSM )` and the shadow frustum. JS then picks the depth material
//! and draws. Anything not decided exactly here is emitted with E_ESC and decided by stock JS.

use super::cull::{rec, sphere_inside, world_sphere_of, CF_FRUSTUM, CF_STALE, CF_VISIBLE, K_ESC, K_FAST};

const E_ESC: u32 = 1 << 24; // JS runs three's own per-object code (from the isMesh test on)
const E_UPDATE: u32 = 16 << 24; // first user of its geometry this render: JS calls objects.update()

// seam column "shadow" (1 byte per slot, written by the Object3D accessors)
const SF_CAST: u8 = 1; // object.castShadow is truthy
const SF_RECEIVE: u8 = 2; // object.receiveShadow is truthy

const R_VSM: u32 = 1; // shadowMap.type === VSMShadowMap

static mut COL: usize = 0;

#[repr(C)]
pub struct Params {
    planes: [f64; 24], // 6 x (normal xyz, constant) of shadow.getFrustum( face )
    order: *const u32, // 3 u32 per position: slot, subtree end position, parent position
    count: u32,
    mask: i32,  // layers the casters are tested against
    flags: u32, // R_*
    stamp: u32, // the cull organ's render stamp (geometry spheres, first-use marks)
    // out
    n: u32,
    vis: *mut u32, // out: order position | entry flags, in traversal order (cull's scratch block)
    mv: *mut f64,  // out: 16 f64 per entry, object.modelViewMatrix for the entries without E_ESC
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

/// `col` is the id of the seam column "shadow".
#[no_mangle]
pub unsafe extern "C" fn shadow_init(col: usize) {
    COL = col;
}

#[no_mangle]
pub unsafe extern "C" fn shadow_run(p: *mut Params) {
    let pr = &mut *p;
    let col = COL;
    let vis = pr.vis;
    let order = pr.order;
    let count = pr.count as usize;
    let mask = pr.mask;
    let stamp = pr.stamp;
    let sc = crate::render::space_cols();
    let pl = pr.planes;
    let mv = pr.mv;
    let mvi = pr.mvi;
    // castShadow || ( receiveShadow && type === VSMShadowMap )
    let want = if pr.flags & R_VSM != 0 { SF_CAST | SF_RECEIVE } else { SF_CAST };

    let mut n = 0usize;
    let mut k = 0usize;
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
        if kind >= K_FAST && (o.layers & mask) != 0 && *crate::col(col, i) & want != 0 {
            if kind == K_ESC || cf & CF_STALE != 0 {
                *vis.add(n) = k as u32 | E_ESC;
                n += 1;
            } else {
                // the geometry's slot in the render seam's geometry space (0: none); columns hoisted in `sc`
                let g = o.geom as usize;
                let mut fl = 0u32;
                let mut inside = true;
                if cf & CF_FRUSTUM != 0 {
                    if g == 0 || *(sc.g_stamp.at(g) as *const u32) != stamp {
                        fl = E_ESC; // no current sphere for this geometry: stock computes it
                    } else {
                        // Sphere.copy( geometry.boundingSphere ).applyMatrix4( matrixWorld ), kept per slot by the seam
                        let ws = world_sphere_of(i, sc.g_sphere.at(g) as *const f64);
                        if ws.is_null() {
                            fl = E_ESC; // no sphere column: stock decides
                        } else {
                            inside = sphere_inside(&pl, *ws, *ws.add(1), *ws.add(2), *ws.add(3));
                        }
                    }
                }
                if inside {
                    if fl == 0 {
                        // WebGLObjects.update() works once per geometry per frame; flag the first user
                        if g == 0 {
                            fl = E_UPDATE;
                        } else {
                            let seen = sc.g_seen.at(g) as *mut u32;
                            if *seen != stamp {
                                fl = E_UPDATE;
                                *seen = stamp;
                            }
                        }
                    }
                    if fl & E_ESC == 0 {
                        // object.modelViewMatrix.multiplyMatrices( shadowCamera.matrixWorldInverse, object.matrixWorld )
                        mul4(&mvi, crate::world(i), mv.add(n * 16));
                    }
                    *vis.add(n) = k as u32 | fl;
                    n += 1;
                }
            }
        }
        k += 1;
    }
    pr.n = n as u32;
}
