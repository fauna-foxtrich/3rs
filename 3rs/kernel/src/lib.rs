//! 3rs spike kernel: world-matrix update. no_std, no allocator, never grows memory.
//! All arithmetic mirrors three.js Matrix4.compose / multiplyMatrices operation-for-operation
//! (left-associated, no FMA) so results are bit-identical to the JS implementation.
#![no_std]

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    loop {}
}

mod anim; // organ/anim: Skeleton.update, skinning bounds, AnimationMixer evaluation

// ---- shared math ---------------------------------------------------------------------------

#[inline(always)]
unsafe fn compose(p: *const f64, q: *const f64, s: *const f64, te: *mut f64) {
    let (x, y, z, w) = (*q, *q.add(1), *q.add(2), *q.add(3));
    let (x2, y2, z2) = (x + x, y + y, z + z);
    let (xx, xy, xz) = (x * x2, x * y2, x * z2);
    let (yy, yz, zz) = (y * y2, y * z2, z * z2);
    let (wx, wy, wz) = (w * x2, w * y2, w * z2);
    let (sx, sy, sz) = (*s, *s.add(1), *s.add(2));

    *te = (1.0 - (yy + zz)) * sx;
    *te.add(1) = (xy + wz) * sx;
    *te.add(2) = (xz - wy) * sx;
    *te.add(3) = 0.0;

    *te.add(4) = (xy - wz) * sy;
    *te.add(5) = (1.0 - (xx + zz)) * sy;
    *te.add(6) = (yz + wx) * sy;
    *te.add(7) = 0.0;

    *te.add(8) = (xz + wy) * sz;
    *te.add(9) = (yz - wx) * sz;
    *te.add(10) = (1.0 - (xx + yy)) * sz;
    *te.add(11) = 0.0;

    *te.add(12) = *p;
    *te.add(13) = *p.add(1);
    *te.add(14) = *p.add(2);
    *te.add(15) = 1.0;
}

#[inline(always)]
unsafe fn mul(ae: *const f64, be: *const f64, te: *mut f64) {
    let a = core::ptr::read(ae as *const [f64; 16]);
    let b = core::ptr::read(be as *const [f64; 16]);
    let (a11, a12, a13, a14) = (a[0], a[4], a[8], a[12]);
    let (a21, a22, a23, a24) = (a[1], a[5], a[9], a[13]);
    let (a31, a32, a33, a34) = (a[2], a[6], a[10], a[14]);
    let (a41, a42, a43, a44) = (a[3], a[7], a[11], a[15]);
    let (b11, b12, b13, b14) = (b[0], b[4], b[8], b[12]);
    let (b21, b22, b23, b24) = (b[1], b[5], b[9], b[13]);
    let (b31, b32, b33, b34) = (b[2], b[6], b[10], b[14]);
    let (b41, b42, b43, b44) = (b[3], b[7], b[11], b[15]);

    let mut t = [0.0f64; 16];
    t[0] = a11 * b11 + a12 * b21 + a13 * b31 + a14 * b41;
    t[4] = a11 * b12 + a12 * b22 + a13 * b32 + a14 * b42;
    t[8] = a11 * b13 + a12 * b23 + a13 * b33 + a14 * b43;
    t[12] = a11 * b14 + a12 * b24 + a13 * b34 + a14 * b44;

    t[1] = a21 * b11 + a22 * b21 + a23 * b31 + a24 * b41;
    t[5] = a21 * b12 + a22 * b22 + a23 * b32 + a24 * b42;
    t[9] = a21 * b13 + a22 * b23 + a23 * b33 + a24 * b43;
    t[13] = a21 * b14 + a22 * b24 + a23 * b34 + a24 * b44;

    t[2] = a31 * b11 + a32 * b21 + a33 * b31 + a34 * b41;
    t[6] = a31 * b12 + a32 * b22 + a33 * b32 + a34 * b42;
    t[10] = a31 * b13 + a32 * b23 + a33 * b33 + a34 * b43;
    t[14] = a31 * b14 + a32 * b24 + a33 * b34 + a34 * b44;

    t[3] = a41 * b11 + a42 * b21 + a43 * b31 + a44 * b41;
    t[7] = a41 * b12 + a42 * b22 + a43 * b32 + a44 * b42;
    t[11] = a41 * b13 + a42 * b23 + a43 * b33 + a44 * b43;
    t[15] = a41 * b14 + a42 * b24 + a43 * b34 + a44 * b44;
    core::ptr::write(te as *mut [f64; 16], t);
}

// flag bits shared by both designs (per-node byte written by JS)
const F_AUTO: u8 = 1; // matrixAutoUpdate
const F_NEEDS: u8 = 2; // matrixWorldNeedsUpdate
const F_WAUTO: u8 = 4; // matrixWorldAutoUpdate
const F_UPDATED: u8 = 8; // A: scratch, "stock would have set force for my children"

// ---- design A: slab of views ----------------------------------------------------------------

static mut A_POS: *mut f64 = core::ptr::null_mut();
static mut A_QUAT: *mut f64 = core::ptr::null_mut();
static mut A_SCALE: *mut f64 = core::ptr::null_mut();
static mut A_LOCAL: *mut f64 = core::ptr::null_mut();
static mut A_WORLD: *mut f64 = core::ptr::null_mut();
static mut A_PARENT: *mut i32 = core::ptr::null_mut();
static mut A_FLAGS: *mut u8 = core::ptr::null_mut();

#[no_mangle]
pub unsafe extern "C" fn a_init(
    pos: *mut f64,
    quat: *mut f64,
    scale: *mut f64,
    local: *mut f64,
    world: *mut f64,
    parent: *mut i32,
    flags: *mut u8,
) {
    A_POS = pos;
    A_QUAT = quat;
    A_SCALE = scale;
    A_LOCAL = local;
    A_WORLD = world;
    A_PARENT = parent;
    A_FLAGS = flags;
}

/// Reset one slot to a freshly constructed Object3D's values.
#[no_mangle]
pub unsafe extern "C" fn a_reset(i: usize, flags: u8) {
    let p = A_POS.add(i * 3);
    *p = 0.0;
    *p.add(1) = 0.0;
    *p.add(2) = 0.0;
    let q = A_QUAT.add(i * 4);
    *q = 0.0;
    *q.add(1) = 0.0;
    *q.add(2) = 0.0;
    *q.add(3) = 1.0;
    let s = A_SCALE.add(i * 3);
    *s = 1.0;
    *s.add(1) = 1.0;
    *s.add(2) = 1.0;
    const ID: [f64; 16] = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0];
    core::ptr::write(A_LOCAL.add(i * 16) as *mut [f64; 16], ID);
    core::ptr::write(A_WORLD.add(i * 16) as *mut [f64; 16], ID);
    *A_PARENT.add(i) = -1;
    *A_FLAGS.add(i) = flags;
}

/// Whole-subtree update. `order` is a pre-order list of slot indices (parents before children);
/// order[0] is the node updateMatrixWorld(force) was called on.
#[no_mangle]
pub unsafe extern "C" fn a_update(order: *const u32, count: usize, force: u32) {
    let (pos, quat, scale, local, world, parent, flags) =
        (A_POS, A_QUAT, A_SCALE, A_LOCAL, A_WORLD, A_PARENT, A_FLAGS);
    for k in 0..count {
        let i = *order.add(k) as usize;
        let mut f = *flags.add(i);
        let l = local.add(i * 16);
        if f & F_AUTO != 0 {
            compose(pos.add(i * 3), quat.add(i * 4), scale.add(i * 3), l);
            f |= F_NEEDS;
        }
        let p = *parent.add(i);
        let forced = if k == 0 { force != 0 } else { *flags.add(p as usize) & F_UPDATED != 0 };
        if f & F_NEEDS != 0 || forced {
            if f & F_WAUTO != 0 {
                let w = world.add(i * 16);
                if p < 0 {
                    core::ptr::copy_nonoverlapping(l, w, 16);
                } else {
                    mul(world.add(p as usize * 16), l, w);
                }
            }
            f = (f & !F_NEEDS) | F_UPDATED;
        } else {
            f &= !F_UPDATED;
        }
        *flags.add(i) = f;
    }
}

// ---- design B: mirror -----------------------------------------------------------------------
// JS copies TRS (or the local matrix for matrixAutoUpdate=false nodes) into a per-root dense
// staging block in pre-order; this computes; JS copies changed matrices back out.

const F_DIRTY: u8 = 16; // B: TRS / local copied in this frame differs from last frame
const F_WDIRTY: u8 = 32; // B: world copied in (matrixWorldAutoUpdate=false) differs

const S_VALID: u8 = 1;
const S_STALE: u8 = 2; // local (or parent world) changed since world was last computed
const S_SU: u8 = 4; // stock would have updated this node this pass (=> force for children)
const S_CH: u8 = 8; // world value changed this pass

/// Returns number of entries written to `out`; entry = k<<2 | worldComputed<<1 | localComputed.
/// parent[k] = index in this block, -1 = none, n = the extra slot world[n] (root's outside parent).
#[no_mangle]
pub unsafe extern "C" fn b_update(
    trs: *const f64,
    local: *mut f64,
    world: *mut f64,
    parent: *const i32,
    flags: *const u8,
    state: *mut u8,
    out: *mut u32,
    n: usize,
    force: u32,
    rp_changed: u32,
    skip: u32,
) -> usize {
    let mut no = 0usize;
    let skip = skip != 0;
    for k in 0..n {
        let f = *flags.add(k);
        let mut s = *state.add(k);
        let l = local.add(k * 16);
        let mut lc = false;
        if f & F_AUTO != 0 {
            if f & F_DIRTY != 0 || s & S_VALID == 0 || !skip {
                let t = trs.add(k * 10);
                compose(t, t.add(3), t.add(7), l);
                lc = true;
                s |= S_STALE;
            }
        } else if f & F_DIRTY != 0 || s & S_VALID == 0 {
            s |= S_STALE;
        }
        let p = *parent.add(k);
        let pforce = if k == 0 { force != 0 } else { *state.add(p as usize) & S_SU != 0 };
        let pch = if p < 0 {
            false
        } else if p as usize == n {
            rp_changed != 0
        } else {
            *state.add(p as usize) & S_CH != 0
        };
        if pch {
            s |= S_STALE;
        }
        let su = f & (F_AUTO | F_NEEDS) != 0 || pforce;
        let mut ch = false;
        if su && f & F_WAUTO != 0 && (s & S_STALE != 0 || s & S_VALID == 0 || !skip) {
            let w = world.add(k * 16);
            if p < 0 {
                core::ptr::copy_nonoverlapping(l as *const f64, w, 16);
            } else {
                mul(world.add(p as usize * 16), l, w);
            }
            ch = true;
            s &= !S_STALE;
        }
        if lc || ch {
            *out.add(no) = ((k as u32) << 2) | ((ch as u32) << 1) | (lc as u32);
            no += 1;
        }
        if f & F_WAUTO == 0 && f & F_WDIRTY != 0 {
            ch = true;
        }
        s = (s & !(S_SU | S_CH)) | S_VALID | if su { S_SU } else { 0 } | if ch { S_CH } else { 0 };
        *state.add(k) = s;
    }
    no
}
