//! 3rs shadow organ: the scene walk of WebGLShadowMap.renderObject, one call per (light, viewport).
//!
//! Walks the cull organ's cached pre-order with the cull organ's columns and frustum test and emits,
//! in stock's traversal order, the positions of the objects that pass `visible` (subtree), layers,
//! `castShadow || ( receiveShadow && VSM )` and the shadow frustum. JS then picks the depth material
//! and draws. Anything not decided exactly here is emitted with E_ESC and decided by stock JS.

use super::cull::{js_max3, sphere_verdict, C, CF_FRUSTUM, CF_VISIBLE, K_ESC, K_FAST};
use super::A_WORLD;

const E_ESC: u32 = 1 << 24; // JS runs three's own per-object code (from the isMesh test on)
const E_UPDATE: u32 = 16 << 24; // first user of its geometry this render: JS calls objects.update()

// column SF (written by the Object3D accessors)
const SF_CAST: u8 = 1; // object.castShadow is truthy
const SF_RECEIVE: u8 = 2; // object.receiveShadow is truthy

const R_VSM: u32 = 1; // shadowMap.type === VSMShadowMap

static mut SF: *const u8 = core::ptr::null();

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
}

#[no_mangle]
pub unsafe extern "C" fn shadow_init(sf: *const u8) {
    SF = sf;
}

#[no_mangle]
pub unsafe extern "C" fn shadow_run(p: *mut Params) {
    let c = C;
    let sf = SF;
    let world = A_WORLD as *const f64;
    let pr = &mut *p;
    let order = pr.order;
    let count = pr.count as usize;
    let mask = pr.mask;
    let stamp = pr.stamp;
    let pl = pr.planes;
    // castShadow || ( receiveShadow && type === VSMShadowMap )
    let want = if pr.flags & R_VSM != 0 { SF_CAST | SF_RECEIVE } else { SF_CAST };

    let mut n = 0usize;
    let mut k = 0usize;
    while k < count {
        let rec = order.add(k * 3);
        let i = *rec as usize;
        let cf = *c.cflags.add(i);
        if cf & CF_VISIBLE == 0 {
            k = *rec.add(1) as usize; // skip the subtree
            continue;
        }
        let kind = *c.kind.add(i);
        if kind >= K_FAST && (*c.layers.add(i) & mask) != 0 && *sf.add(i) & want != 0 {
            if kind == K_ESC {
                *c.vis.add(n) = k as u32 | E_ESC;
                n += 1;
            } else {
                let g = *c.geom.add(i) as usize;
                let mut fl = 0u32;
                let mut inside = true;
                if cf & CF_FRUSTUM != 0 {
                    if g == 0 || *c.gstamp.add(g) != stamp {
                        fl = E_ESC; // no current sphere for this geometry: stock computes it
                    } else {
                        // Sphere.applyMatrix4: center.applyMatrix4( m ); radius *= m.getMaxScaleOnAxis()
                        let s = c.gsphere.add(g * 4);
                        let e = world.add(i * 16);
                        let (x, y, z) = (*s, *s.add(1), *s.add(2));
                        let den = *e.add(3) * x + *e.add(7) * y + *e.add(11) * z + *e.add(15);
                        let mut cx = *e * x + *e.add(4) * y + *e.add(8) * z + *e.add(12);
                        let mut cy = *e.add(1) * x + *e.add(5) * y + *e.add(9) * z + *e.add(13);
                        let mut cz = *e.add(2) * x + *e.add(6) * y + *e.add(10) * z + *e.add(14);
                        if den != 1.0 {
                            let w = 1.0 / den;
                            cx *= w;
                            cy *= w;
                            cz *= w;
                        }
                        let sx = *e * *e + *e.add(1) * *e.add(1) + *e.add(2) * *e.add(2);
                        let sy = *e.add(4) * *e.add(4) + *e.add(5) * *e.add(5) + *e.add(6) * *e.add(6);
                        let sz = *e.add(8) * *e.add(8) + *e.add(9) * *e.add(9) + *e.add(10) * *e.add(10);
                        match sphere_verdict(&pl, cx, cy, cz, *s.add(3), js_max3(sx, sy, sz)) {
                            0 => inside = false,
                            1 => {}
                            _ => fl = E_ESC, // too close to call without three's own sqrt
                        }
                    }
                }
                if inside {
                    if fl == 0 && (g == 0 || *c.gseen.add(g) != stamp) {
                        // WebGLObjects.update() works once per geometry per frame; flag the first user
                        fl = E_UPDATE;
                        if g != 0 {
                            *c.gseen.add(g) = stamp;
                        }
                    }
                    *c.vis.add(n) = k as u32 | fl;
                    n += 1;
                }
            }
        }
        k += 1;
    }
    pr.n = n as u32;
}
