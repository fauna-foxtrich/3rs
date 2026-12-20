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
//! (Meta.mv, `crate::mv_state`) says the column is current for that part (S_CMV / S_CNM). A writer that runs
//! AHEAD of the draws (a run of the main pass, a shadow walk) may write the column only where that bit is clear:
//! then the JS Matrix holds the public value and the column is free, and nothing becomes visible until the draw
//! loop publishes the item at the stock moment (it sets the bit, or copies into a handed-out Matrix). Where the
//! bit is set the column still holds the public value, which code that three runs inside an earlier draw could
//! read; those items are written to the caller's scratch instead (the `ALT` answer), and published by a copy.
//! This is what keeps "never a value from its future" (mv report §8) while computing ahead.

/// Meta.mv bits. Written by the JS accessors and publication; read here (the hand-out bits by the submit plan, S5).
#[allow(dead_code)]
pub const S_HMV: u8 = 1; // user code holds modelViewMatrix: every publication copies into it (and S_CMV stays clear)
pub const S_HNM: u8 = 2; // user code holds normalMatrix
pub const S_CMV: u8 = 4; // the column holds the current modelViewMatrix (the JS Matrix4 is stale)
pub const S_CNM: u8 = 8; // the column holds the current normalMatrix

static mut CAM: *const f64 = core::ptr::null(); // f64 x16: camera.matrixWorldInverse, copied in by the glue per call
static mut OUT: *mut f64 = core::ptr::null_mut(); // f64 x25 per list position: scratch for items whose column is busy
static mut OUT32: *mut f32 = core::ptr::null_mut(); // f32 x25 per list position: every item, rounded (flag 2)
static mut COL: usize = usize::MAX; // id of the object column `mv`; MAX until the glue registers it

/// List entries the kernel wrote to the scratch, not the column (bit 31 of the slot word; slots are < 2^24).
pub const ALT: u32 = 1 << 31;

#[no_mangle]
pub unsafe extern "C" fn mv_init(cam: *const f64, out: *mut f64, out32: *mut f32) {
    CAM = cam;
    OUT = out;
    OUT32 = out32;
}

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

/// Where a writer running ahead of the draws may put slot i's numbers: the slot's `mv` record if the parts it
/// writes (`busy`: S_CMV, plus S_CNM with a normal matrix) are not current there (see the top of this file),
/// else `alt`.
#[inline(always)]
pub unsafe fn target(i: usize, busy: u8, alt: *mut f64) -> *mut f64 {
    if COL != usize::MAX && *crate::mv_state(i) & busy == 0 {
        crate::col(COL, i) as *mut f64
    } else {
        alt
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

/// The shadow walk's writer: `cam * world(i)` for slot i into `target`; returns where it went.
#[inline(always)]
pub unsafe fn model_view(cam: &[f64; 16], i: usize, alt: *mut f64) -> *mut f64 {
    let o = target(i, S_CMV, alt);
    mul4(cam, crate::world(i), o);
    o
}

/// For list position k (slot = list[k]): modelView = CAM * world(slot) and, if `flags & 1`, its normal matrix,
/// into the slot's `mv` record, or into OUT[k] with ALT set in list[k] (see `model_view`). The glue publishes
/// each item at the moment stock would have computed it.
/// Returns the number of slots whose world Matrix4 has been handed out to user code: the glue then checks that
/// those still say what the slab says (stock reads the Matrix4), which it need not do for a run that has none.
/// `flags & 2`: also write both to OUT32[k] as f32 (f64 -> f32 demotion rounds to nearest even, exactly what a
/// Float32Array store does), for a submit loop that uploads straight from linear memory.
/// The shadow pass passes normal = 0 (stock computes no normal matrix there).
#[no_mangle]
pub unsafe extern "C" fn mv_update(list: *mut u32, count: usize, flags: u32) -> u32 {
    let (out, out32) = (OUT, OUT32);
    let a = core::ptr::read(CAM as *const [f64; 16]);
    let (a11, a12, a13, a14) = (a[0], a[4], a[8], a[12]);
    let (a21, a22, a23, a24) = (a[1], a[5], a[9], a[13]);
    let (a31, a32, a33, a34) = (a[2], a[6], a[10], a[14]);
    let (a41, a42, a43, a44) = (a[3], a[7], a[11], a[15]);
    let normal = flags & 1 != 0;
    let single = flags & 2 != 0;
    let busy = if normal { S_CMV | S_CNM } else { S_CMV };
    let mut exposed = 0u32; // how many of the slots have their world Matrix4 handed out to user code

    for k in 0..count {
        let e = list.add(k);
        let i = *e as usize;
        exposed += (crate::handed_out(i) >> 1 & 1) as u32; // Meta.exposed, bit 2 (X_W)
        let b = core::ptr::read(crate::world(i) as *const [f64; 16]);
        let alt = out.add(k * 25);
        let o = target(i, busy, alt);
        if o == alt {
            *e = i as u32 | ALT;
        }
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
        core::ptr::write(o as *mut [f64; 16], t);
        if single {
            let o32 = out32.add(k * 25);
            for e in 0..16 {
                *o32.add(e) = t[e] as f32;
            }
        }

        if normal {
            // Matrix3.setFromMatrix4: te = [ me0, me1, me2, me4, me5, me6, me8, me9, me10 ]
            let (n11, n21, n31) = (t[0], t[1], t[2]);
            let (n12, n22, n32) = (t[4], t[5], t[6]);
            let (n13, n23, n33) = (t[8], t[9], t[10]);

            // Matrix3.invert
            let t11 = n33 * n22 - n32 * n23;
            let t12 = n32 * n13 - n33 * n12;
            let t13 = n23 * n12 - n22 * n13;
            let det = n11 * t11 + n21 * t12 + n31 * t13;

            let mut r = [0.0f64; 9];
            if det != 0.0 {
                // JS `det === 0` is false for NaN as well, so NaN takes this branch there too
                let det_inv = 1.0 / det;
                // inverse element e[k], stored transposed (Matrix3.transpose swaps 1<->3, 2<->6, 5<->7)
                r[0] = t11 * det_inv;
                r[3] = (n31 * n23 - n33 * n21) * det_inv;
                r[6] = (n32 * n21 - n31 * n22) * det_inv;

                r[1] = t12 * det_inv;
                r[4] = (n33 * n11 - n31 * n13) * det_inv;
                r[7] = (n31 * n12 - n32 * n11) * det_inv;

                r[2] = t13 * det_inv;
                r[5] = (n21 * n13 - n23 * n11) * det_inv;
                r[8] = (n22 * n11 - n21 * n12) * det_inv;
            }
            core::ptr::write(o.add(16) as *mut [f64; 9], r);
            if single {
                let o32 = out32.add(k * 25 + 16);
                for e in 0..9 {
                    *o32.add(e) = r[e] as f32;
                }
            }
        }
    }
    exposed
}
