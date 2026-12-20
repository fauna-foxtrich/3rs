//! 3rs SPIKE organ "submit": per-draw decisions for a whole render list in one call.
//!
//! Input: packed items (4 x u32 each): [slot, material id, geometry id, flags | listIndex << 8]
//!   flags bit0 = eligible for the fast path, bit1 = object.receiveShadow, bits2-3 = program-affecting
//!   geometry bits (vertexAlphas, vertexTangents).
//! Output: a command stream of u32 words, one per item (plus one SYNC per run of fast draws):
//!   word = kind | bits << 2 | index << 10
//!   kind 0 STOCK: draw item `index` through three's JS path (bit 0 of bits: item was not eligible)
//!   kind 1 FAST : continuation draw (same material and program as the previous draw); bits say which
//!                 of stock's GL calls are needed; f32 payload at pay[index * 41] (mv 16, nm 9, mm 16)
//!   kind 2 SYNC : a run of FAST draws ended; sync[index * 41] holds the f64 values three's uniform
//!                 caches must contain for modelViewMatrix / normalMatrix / modelMatrix.
//! Arithmetic mirrors Matrix4.multiplyMatrices, Matrix3.getNormalMatrix, Matrix4.determinantAffine
//! operation for operation; comparisons mirror WebGLUniforms' arraysEqual (f64, NaN != NaN).

use super::{mul, A_WORLD};

pub const B_MV: u32 = 1;
pub const B_NM: u32 = 2;
pub const B_MM: u32 = 4;
pub const B_FLIPCHG: u32 = 8;
pub const B_CW: u32 = 16;
pub const B_RECVCHG: u32 = 32;
pub const B_GEOCHG: u32 = 64;

const W: usize = 41;

#[inline(always)]
unsafe fn normal_matrix(m: *const f64, out: *mut f64) {
    // setFromMatrix4: elements (column-major 3x3) = upper-left 3x3 of m, column-major
    let (n11, n21, n31) = (*m, *m.add(1), *m.add(2));
    let (n12, n22, n32) = (*m.add(4), *m.add(5), *m.add(6));
    let (n13, n23, n33) = (*m.add(8), *m.add(9), *m.add(10));
    // invert()
    let t11 = n33 * n22 - n32 * n23;
    let t12 = n32 * n13 - n33 * n12;
    let t13 = n23 * n12 - n22 * n13;
    let det = n11 * t11 + n21 * t12 + n31 * t13;
    if det == 0.0 {
        for i in 0..9 {
            *out.add(i) = 0.0;
        }
        return;
    }
    let di = 1.0 / det;
    let e0 = t11 * di;
    let e1 = (n31 * n23 - n33 * n21) * di;
    let e2 = (n32 * n21 - n31 * n22) * di;
    let e3 = t12 * di;
    let e4 = (n33 * n11 - n31 * n13) * di;
    let e5 = (n31 * n12 - n32 * n11) * di;
    let e6 = t13 * di;
    let e7 = (n21 * n13 - n23 * n11) * di;
    let e8 = (n22 * n11 - n21 * n12) * di;
    // transpose()
    *out = e0;
    *out.add(1) = e3;
    *out.add(2) = e6;
    *out.add(3) = e1;
    *out.add(4) = e4;
    *out.add(5) = e7;
    *out.add(6) = e2;
    *out.add(7) = e5;
    *out.add(8) = e8;
}

#[inline(always)]
unsafe fn det_affine(te: *const f64) -> f64 {
    let (n11, n12, n13) = (*te, *te.add(4), *te.add(8));
    let (n21, n22, n23) = (*te.add(1), *te.add(5), *te.add(9));
    let (n31, n32, n33) = (*te.add(2), *te.add(6), *te.add(10));
    n11 * (n22 * n33 - n23 * n32) - n12 * (n21 * n33 - n23 * n31) + n13 * (n21 * n32 - n22 * n31)
}

#[inline(always)]
unsafe fn differs(a: *const f64, b: *const f64, n: usize) -> bool {
    let mut d = false;
    for i in 0..n {
        d |= *a.add(i) != *b.add(i);
    }
    d
}

/// Returns the number of command words written.
#[no_mangle]
pub unsafe extern "C" fn submit_build(
    items: *const u32,
    n: usize,
    view: *const f64,
    cmd: *mut u32,
    pay: *mut f32,
    sync: *mut f64,
) -> usize {
    let world = A_WORLD;
    let mut bufs = [[0.0f64; W]; 2];
    let mut cur = 0usize;
    let mut nc = 0usize;
    let mut ns = 0usize;
    let mut prev_elig = false;
    let (mut prev_mat, mut prev_geo, mut prev_pb, mut prev_recv, mut prev_cw) = (0u32, 0u32, 0u32, 0u32, false);
    let mut in_run = false;

    for k in 0..n {
        let it = items.add(k * 4);
        let (slot, mat, geo, fl) = (*it as usize, *it.add(1), *it.add(2), *it.add(3));
        let idx = fl >> 8;

        if fl & 1 == 0 {
            if in_run {
                core::ptr::copy_nonoverlapping(bufs[cur ^ 1].as_ptr(), sync.add(ns * W), W);
                *cmd.add(nc) = 2 | ((ns as u32) << 10);
                nc += 1;
                ns += 1;
                in_run = false;
            }
            *cmd.add(nc) = 0 | (1 << 2) | (idx << 10);
            nc += 1;
            prev_elig = false;
            continue;
        }

        let w = world.add(slot * 16);
        let c = bufs[cur].as_mut_ptr();
        mul(view, w, c);
        normal_matrix(c, c.add(16));
        core::ptr::copy_nonoverlapping(w as *const f64, c.add(25), 16);
        let cw = det_affine(w) < 0.0;
        let recv = (fl >> 1) & 1;
        let pb = (fl >> 2) & 3;

        if prev_elig && mat == prev_mat && pb == prev_pb {
            let p = bufs[cur ^ 1].as_ptr();
            let mut bits = 0u32;
            if differs(c, p, 16) {
                bits |= B_MV;
            }
            if differs(c.add(16), p.add(16), 9) {
                bits |= B_NM;
            }
            if differs(c.add(25), p.add(25), 16) {
                bits |= B_MM;
            }
            if cw != prev_cw {
                bits |= B_FLIPCHG;
            }
            if cw {
                bits |= B_CW;
            }
            if recv != prev_recv {
                bits |= B_RECVCHG;
            }
            if geo != prev_geo {
                bits |= B_GEOCHG;
            }
            let o = pay.add(idx as usize * W);
            for i in 0..W {
                *o.add(i) = *c.add(i) as f32;
            }
            *cmd.add(nc) = 1 | (bits << 2) | (idx << 10);
            nc += 1;
            in_run = true;
        } else {
            if in_run {
                core::ptr::copy_nonoverlapping(bufs[cur ^ 1].as_ptr(), sync.add(ns * W), W);
                *cmd.add(nc) = 2 | ((ns as u32) << 10);
                nc += 1;
                ns += 1;
                in_run = false;
            }
            *cmd.add(nc) = 0 | (idx << 10);
            nc += 1;
        }

        prev_elig = true;
        prev_mat = mat;
        prev_geo = geo;
        prev_pb = pb;
        prev_recv = recv;
        prev_cw = cw;
        cur ^= 1;
    }

    if in_run {
        core::ptr::copy_nonoverlapping(bufs[cur ^ 1].as_ptr(), sync.add(ns * W), W);
        *cmd.add(nc) = 2 | ((ns as u32) << 10);
        nc += 1;
    }
    nc
}
