//! 3rs organ "mv": modelViewMatrix and normalMatrix of a whole run of render items in one call.
//!
//! Mirrors, operation for operation (left-associated, no FMA):
//!   object.modelViewMatrix.multiplyMatrices( camera.matrixWorldInverse, object.matrixWorld )   Matrix4.js
//!   object.normalMatrix.getNormalMatrix( object.modelViewMatrix )                              Matrix3.js
//!     = setFromMatrix4( m ).invert().transpose(), with invert()'s `det === 0` -> all zeros
//! so the results are bit-identical to stock three.js.

static mut MV: *mut f64 = core::ptr::null_mut(); // f64 x16 per slot
static mut NM: *mut f64 = core::ptr::null_mut(); // f64 x9 per slot
static mut CAM: *const f64 = core::ptr::null(); // f64 x16: camera.matrixWorldInverse, copied in by the glue per call
static mut SAVE: *mut f64 = core::ptr::null_mut(); // f64 x25 per list position: what the fields held before the run

#[no_mangle]
pub unsafe extern "C" fn mv_init(mv: *mut f64, nm: *mut f64, cam: *const f64, save: *mut f64) {
    MV = mv;
    NM = nm;
    CAM = cam;
    SAVE = save;
}

/// Undo mv_update for list positions [from, to): put back what the fields held before the run.
/// Walks backwards, so an object listed twice ends with the value it had before its first pending entry.
/// The glue calls this just before three hands control to user code in the middle of a run, so that code
/// sees in every not-yet-drawn object what stock would have left there.
#[no_mangle]
pub unsafe extern "C" fn mv_restore(list: *const u32, from: usize, to: usize, normal: u32) {
    let (mv, nm, save) = (MV, NM, SAVE);
    let mut k = to;
    while k > from {
        k -= 1;
        let i = *list.add(k) as usize;
        let s = save.add(k * 25);
        core::ptr::copy_nonoverlapping(s as *const f64, mv.add(i * 16), 16);
        if normal != 0 {
            core::ptr::copy_nonoverlapping(s.add(16) as *const f64, nm.add(i * 9), 9);
        }
    }
}

/// Write the identity into one slot's columns (a freshly constructed Object3D).
#[no_mangle]
pub unsafe extern "C" fn mv_reset(i: usize) {
    const ID4: [f64; 16] = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0];
    const ID3: [f64; 9] = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0];
    core::ptr::write(MV.add(i * 16) as *mut [f64; 16], ID4);
    core::ptr::write(NM.add(i * 9) as *mut [f64; 9], ID3);
}

/// For each slot in `list`, in order: save the fields (see mv_restore), then MV[slot] = CAM * WORLD[slot];
/// if `normal != 0` also NM[slot] = normal matrix of MV[slot].
/// The shadow pass passes normal = 0: stock computes no normal matrix there and the field keeps its old value.
#[no_mangle]
pub unsafe extern "C" fn mv_update(list: *const u32, count: usize, normal: u32) {
    let (mv, nm, save, world) = (MV, NM, SAVE, super::A_WORLD as *const f64);
    let a = core::ptr::read(CAM as *const [f64; 16]);
    let (a11, a12, a13, a14) = (a[0], a[4], a[8], a[12]);
    let (a21, a22, a23, a24) = (a[1], a[5], a[9], a[13]);
    let (a31, a32, a33, a34) = (a[2], a[6], a[10], a[14]);
    let (a41, a42, a43, a44) = (a[3], a[7], a[11], a[15]);
    let normal = normal != 0;

    for k in 0..count {
        let i = *list.add(k) as usize;
        let b = core::ptr::read(world.add(i * 16) as *const [f64; 16]);
        let s = save.add(k * 25);
        core::ptr::copy_nonoverlapping(mv.add(i * 16) as *const f64, s, 16);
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
        core::ptr::write(mv.add(i * 16) as *mut [f64; 16], t);

        if normal {
            core::ptr::copy_nonoverlapping(nm.add(i * 9) as *const f64, s.add(16), 9);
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
            core::ptr::write(nm.add(i * 9) as *mut [f64; 9], r);
        }
    }
}
