//! organ/anim: Skeleton.update, CPU skinning bounds, and AnimationMixer track evaluation.
//! Arithmetic mirrors three.js r187 operation for operation (f64, left-associated, no FMA).
//! Exports are prefixed `anim_`. All pointers are byte offsets into linear memory, supplied by
//! src/wasm/anim.js, which owns allocation.

use super::{mul, A_FLAGS, A_WORLD};

const F_NEEDS: u8 = 2;

static IDENTITY: [f64; 16] = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0];

const NO_BONE: u32 = 0xFFFF_FFFF;

// ---- Skeleton.update ------------------------------------------------------------------------
// table: n entries of [slot: u32, inverse: u32 (byte offset of 16 f64)]; slot NO_BONE = stock's
// `_identityMatrix` stand-in for a missing bone. out: n * 16 f32.

#[inline(always)]
unsafe fn bone_world(slot: u32) -> *const f64 {
    if slot == NO_BONE {
        IDENTITY.as_ptr()
    } else {
        A_WORLD.add(slot as usize * 16) as *const f64
    }
}

#[no_mangle]
pub unsafe extern "C" fn anim_skel_update(table: *const u32, n: usize, out: *mut f32) {
    let mut t = [0.0f64; 16];
    for i in 0..n {
        let slot = *table.add(i * 2);
        let inv = *table.add(i * 2 + 1) as usize as *const f64;
        mul(bone_world(slot), inv, t.as_mut_ptr());
        let o = out.add(i * 16);
        for k in 0..16 {
            *o.add(k) = t[k] as f32; // f64 math, then the Float32Array store's rounding
        }
    }
}
