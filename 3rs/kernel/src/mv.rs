//! 3rs organ "mv": modelView and normal matrices of the draw loops (RENDER-SEAM S4: accessor-backed mirrors).
//!
//! Mirrors, operation for operation (left-associated, no FMA):
//!   object.modelViewMatrix.multiplyMatrices( camera.matrixWorldInverse, object.matrixWorld )   Matrix4.js
//!   object.normalMatrix.getNormalMatrix( object.modelViewMatrix )                              Matrix3.js
//!     = setFromMatrix4( m ).invert().transpose(), with invert()'s `det === 0` -> all zeros
//! so the results are bit-identical to stock three.js.
//!
//! Where the results go: the object column `mv` (f64 x25 per slot: modelView 16, normal 9), the value user code
//! sees through the modelViewMatrix / normalMatrix accessors (src/wasm/mv.js) while the slot's state byte
//! (Meta.mv, `crate::mv_state`) says the column is current for that part (S_CMV / S_CNM). Its one writer here is the
//! submit plan (`submit_write`); the shadow walk writes its own block (shadow.rs, with `mul4`). The organ's own run
//! writer `mv_update` (main-pass runs and the S4 shadow batch) was removed in size step 5.

/// Meta.mv bits. Written by the JS accessors and publication; read here (the hand-out bits by the submit plan, S5).
#[allow(dead_code)]
pub const S_HMV: u8 = 1; // user code holds modelViewMatrix: every publication copies into it (and S_CMV stays clear)
pub const S_HNM: u8 = 2; // user code holds normalMatrix
pub const S_CMV: u8 = 4; // the column holds the current modelViewMatrix (the JS Matrix4 is stale)
pub const S_CNM: u8 = 8; // the column holds the current normalMatrix

static mut COL: usize = usize::MAX; // id of the object column `mv`; MAX until the glue registers it

/// The object column `mv` (registered by the glue on the first writer's first use).
#[no_mangle]
pub unsafe extern "C" fn mv_column(id: usize) {
    COL = id;
}

/// Matrix4.multiplyMatrices( a, b ) into `out`, operation for operation (column-major, sums left to right).
/// The shadow walk's form (shadow.rs before S4, unchanged): NaN payloads are not specified by ECMAScript, but the
/// GL trace hashes the uploaded bytes, and LLVM may commute the operands of a sum of NaNs differently for another
/// source form, so each writer keeps the code it was graded with.
#[inline(always)]
pub unsafe fn mul4(a: &[f64; 16], b: *const f64, out: *mut f64) {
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

/// The submit organ's writer (submit/plan.rs), for one FAST draw of slot i: `v` holds its modelView (16) and normal
/// matrix (9), computed ahead of the draw. Each part goes into the column where that part is not current there (as
/// `target`), or is left alone where the column already holds exactly these bits (a still object: nothing a reader
/// could see changes). Returns true where neither holds, or where user code holds the part's Matrix: then the glue
/// publishes that draw by copying (mv.js mvPublishFast); otherwise publication is setting both C bits.
#[inline(always)]
pub unsafe fn submit_write(i: usize, v: *const f64) -> bool {
    if COL == usize::MAX {
        return true;
    }
    let s = *crate::mv_state(i);
    let c = crate::col(COL, i) as *mut f64;
    let mut copy = false;
    let mut part = |h: u8, cur: u8, o: usize, n: usize| {
        if s & h != 0 {
            copy = true;
        } else if s & cur == 0 {
            core::ptr::copy_nonoverlapping(v.add(o), c.add(o), n);
        } else {
            let mut k = 0;
            while k < n {
                if (*v.add(o + k)).to_bits() != (*c.add(o + k)).to_bits() {
                    copy = true;
                    break;
                }
                k += 1;
            }
        }
    };
    part(S_HMV, S_CMV, 0, 16);
    part(S_HNM, S_CNM, 16, 9);
    copy
}
