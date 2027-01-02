//! 3rs kernel core (the seam): the Object3D slab and the world-matrix update. no_std, no allocator.
//! All arithmetic mirrors three.js Matrix4.compose / multiplyMatrices operation-for-operation
//! (left-associated, no FMA) so results are bit-identical to the JS implementation.
//!
//! Memory is owned by JS (src/wasm/slab.js): the kernel never grows it and never allocates.
//! Per-object state lives in *columns*. A column is a list of blocks of BLOCK_SLOTS slots each, so the slab can
//! grow without anything ever moving; the directory below maps (column, block) to an address.
//!
//! For organ modules (`3rs/kernel/src/<organ>.rs`), the whole interface is:
//!   `crate::pos(i) quat(i) scale(i) local(i) world(i)`  -> *mut f64   (3, 4, 3, 16, 16 values)
//!   `crate::parent(i)` -> i32 slot or -1,  `crate::flags(i)` -> u8 (F_* bits)
//!   `crate::col(id, i)` -> *mut u8        a column registered from JS with `slab.addColumn` (`column.id`)
//!   `crate::mark_trs_written(i)`          after writing pos / quat / scale of slot i
//!   `crate::mark_local_written(i)`        after writing the local matrix of a matrixAutoUpdate=false slot
//!   `crate::mark_world_written(i)`        after writing the world matrix of slot i
//!   `crate::compose`, `crate::mul`        three's Matrix4.compose / multiplyMatrices, bit-exact
//!   `crate::host::js_sin` ...             the host's Math functions (see `host`);  `crate::exact::sqrt` ... (see `exact`)
#![no_std]

// One source tree, several wasm modules (3rs/build.sh builds each with one feature):
//   core     the seam and the organs that run every frame; instantiated when three loads
//   webgpu   what only WebGPURenderer needs in every frame; instantiated at its first render list
//   anim, batched, geom, raycast, shape, solids   one module each (parse too, in its own memory: SEAM.md), instantiated by its glue on first use (slab.loadOrgan)
// All of them import the same memory. Everything below that is not behind `feature = "core"` is the part every
// module shares: the inline accessors, which find the slab through fixed addresses (see "memory map").
// A new render-path organ is `#[cfg(feature = "core")] mod name;`; an off-frame one gets a feature of its own, a
// line in 3rs/build.sh and the next free window.
#[cfg(feature = "batched")]
mod batched;
#[cfg(feature = "raycast")]
mod raycast;
#[cfg(feature = "geom")]
mod geom;
#[cfg(feature = "core")]
mod cull; // render path: part of the core module
#[cfg(feature = "core")]
mod render; // the render seam: frame context, resource-space columns (RENDER-SEAM.md)
#[cfg(feature = "core")]
mod shadow; // render path: part of the core module
#[cfg(feature = "core")]
mod submit; // render seam S5: the main passes' draw loop, planned here, replayed by src/wasm/submit.js (render path: core module)
#[cfg(feature = "core")]
mod mv; // organ/mv: modelView + normal matrices of a render run (render path: core module)
#[cfg(feature = "webgpu")]
mod batch; // which rows of a list are drawn by one call (WEBGPU-SEAM.md)
#[cfg(feature = "webgpu")]
mod record; // the draw records and pipeline states of WebGPURenderer (WEBGPU-SEAM.md): its own module, which WebGLRenderer never loads
#[cfg(feature = "shape")]
mod shape; // off-frame: its own module, src/wasm/shape.wasm.js
#[cfg(feature = "solids")]
mod solids; // off-frame: its own module, src/wasm/solids.wasm.js (shape builders, edge extractors)

/// Matrix4.determinantAffine
#[inline(always)]
pub(crate) fn det_affine(te: &[f64; 16]) -> f64 {
    let (n11, n12, n13) = (te[0], te[4], te[8]);
    let (n21, n22, n23) = (te[1], te[5], te[9]);
    let (n31, n32, n33) = (te[2], te[6], te[10]);
    n11 * (n22 * n33 - n23 * n32) - n12 * (n21 * n33 - n23 * n31) + n13 * (n21 * n32 - n22 * n31)
}

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    // a trap, which JS sees as a RuntimeError: a panic we did not foresee must not freeze the page
    core::arch::wasm32::unreachable()
}

#[cfg(feature = "anim")]
mod anim; // organ/anim: Skeleton.update, skinning bounds, AnimationMixer evaluation

/// The host's (JavaScript's) own transcendental functions, imported from src/wasm/slab.js.
/// Use these, never libm, wherever a result must match stock three bit for bit: they are not correctly
/// rounded, so engines and libm disagree in the last bit. (Declaring `extern "C" fn sin` does NOT import:
/// it links compiler-builtins silently. These names are not in compiler-builtins.)
pub mod host {
    // without this attribute the first use of any of these fails to link (undefined symbol); found by organ geom
    #[link(wasm_import_module = "env")]
    extern "C" {
        pub fn js_sin(x: f64) -> f64;
        pub fn js_cos(x: f64) -> f64;
        pub fn js_tan(x: f64) -> f64;
        pub fn js_asin(x: f64) -> f64;
        pub fn js_acos(x: f64) -> f64;
        pub fn js_atan(x: f64) -> f64;
        pub fn js_atan2(y: f64, x: f64) -> f64;
        pub fn js_pow(x: f64, y: f64) -> f64;
        pub fn js_exp(x: f64) -> f64;
        pub fn js_log(x: f64) -> f64;
        pub fn js_log2(x: f64) -> f64;
        pub fn js_log10(x: f64) -> f64;
        pub fn js_sinh(x: f64) -> f64;
        pub fn js_cosh(x: f64) -> f64;
        pub fn js_tanh(x: f64) -> f64;
        pub fn js_cbrt(x: f64) -> f64;
        pub fn js_hypot(x: f64, y: f64) -> f64;
        pub fn js_expm1(x: f64) -> f64;
        pub fn js_log1p(x: f64) -> f64;
    }
}

/// Correctly rounded operations that `core` does not offer without `std`. They compile to single wasm
/// instructions (the kernel is built with simd128) and equal JavaScript's Math.sqrt / floor / ceil / trunc /
/// Math.fround(Math.sqrt(x)) bit for bit. Math.min / Math.max / Math.round have JS-specific rules: write those out.
pub mod exact {
    use core::arch::wasm32::*;
    #[inline(always)]
    pub fn sqrt(x: f64) -> f64 {
        f64x2_extract_lane::<0>(f64x2_sqrt(f64x2_splat(x)))
    }
    #[inline(always)]
    pub fn sqrtf(x: f32) -> f32 {
        f32x4_extract_lane::<0>(f32x4_sqrt(f32x4_splat(x)))
    }
    #[inline(always)]
    pub fn floor(x: f64) -> f64 {
        f64x2_extract_lane::<0>(f64x2_floor(f64x2_splat(x)))
    }
    #[inline(always)]
    pub fn ceil(x: f64) -> f64 {
        f64x2_extract_lane::<0>(f64x2_ceil(f64x2_splat(x)))
    }
    #[inline(always)]
    pub fn trunc(x: f64) -> f64 {
        f64x2_extract_lane::<0>(f64x2_trunc(f64x2_splat(x)))
    }
    #[inline(always)]
    pub fn abs(x: f64) -> f64 {
        f64::from_bits(x.to_bits() & 0x7fff_ffff_ffff_ffff)
    }
}

/// Test hook (3rs/diff/slab-selftest.js): calls host import number `which`, in the order of `host` above, so
/// one test proves that every import links, is provided by the glue and is the host's own function.
#[cfg(feature = "core")]
#[no_mangle]
pub unsafe extern "C" fn seam_host_call(which: u32, x: f64, y: f64) -> f64 {
    use host::*;
    match which {
        0 => js_sin(x),
        1 => js_cos(x),
        2 => js_tan(x),
        3 => js_asin(x),
        4 => js_acos(x),
        5 => js_atan(x),
        6 => js_atan2(x, y),
        7 => js_pow(x, y),
        8 => js_exp(x),
        9 => js_log(x),
        10 => js_log2(x),
        11 => js_log10(x),
        12 => js_sinh(x),
        13 => js_cosh(x),
        14 => js_tanh(x),
        15 => js_cbrt(x),
        16 => js_hypot(x, y),
        17 => js_expm1(x),
        18 => js_log1p(x),
        _ => f64::NAN,
    }
}

/// Test hook: the `exact` helpers, same idea.
#[cfg(feature = "core")]
#[no_mangle]
pub extern "C" fn seam_exact_call(which: u32, x: f64) -> f64 {
    match which {
        0 => exact::sqrt(x),
        1 => exact::sqrtf(x as f32) as f64,
        2 => exact::floor(x),
        3 => exact::ceil(x),
        4 => exact::trunc(x),
        5 => exact::abs(x),
        _ => f64::NAN,
    }
}

// ---- shared math ---------------------------------------------------------------------------

#[inline(always)]
pub unsafe fn compose(p: *const f64, q: *const f64, s: *const f64, te: *mut f64) {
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

/// a * b, returned by value (three's multiplyMatrices).
#[inline(always)]
pub unsafe fn mul_to(ae: *const f64, be: *const f64) -> [f64; 16] {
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
    t
}

/// te = a * b (te may alias a or b).
#[inline(always)]
pub unsafe fn mul(ae: *const f64, be: *const f64, te: *mut f64) {
    let t = mul_to(ae, be);
    core::ptr::write(te as *mut [f64; 16], t);
}

/// Bitwise comparison of 16 doubles (so -0 != +0 and a NaN equals only the same NaN).
#[inline(always)]
unsafe fn differs(a: *const f64, b: &[f64; 16]) -> bool {
    let a = a as *const u64;
    let mut d = 0u64;
    let mut k = 0;
    while k < 16 {
        d |= *a.add(k) ^ b[k].to_bits();
        k += 1;
    }
    d != 0
}

// ---- the slab ------------------------------------------------------------------------------

pub const ABI: u32 = 5; // 5: resource spaces (Globals.res_mask)
pub const BLOCK_SHIFT: usize = 12;
pub const BLOCK_SLOTS: usize = 1 << BLOCK_SHIFT;
pub const BLOCK_MASK: usize = BLOCK_SLOTS - 1;
pub const MAX_BLOCKS: usize = 1024; // 4,194,304 slots
pub const MAX_COLS: usize = 64;

/// Column directory. `base[c][b]` is the byte address of block `b` of column `c` (0 = not allocated),
/// `width[c]` the bytes per slot. Written by JS only.
#[repr(C)]
pub struct Dir {
    pub base: [[u32; MAX_BLOCKS]; MAX_COLS],
    pub width: [u32; MAX_COLS],
}

// ---- memory map --------------------------------------------------------------------------------
// The low end of the one shared memory, fixed at build time so that separately linked modules agree:
//   0x000000  core: stack (64 kB), then its statics                  (3rs/build.sh checks it ends below SHARED)
//   0x020000  SHARED: the column directory, then `Globals`           (zero in a fresh memory; never in a data segment)
//   0x070000  organ windows, 0x40000 each: stack (64 kB), then the organ's statics. Window k is linked with
//             --global-base = 0x070000 + k * 0x40000:  0 anim, 1 batched, 2 geom, 3 raycast, 4 webgpu (parse is linked for it too, in a memory of its own), 5 shape, 6 data, 7 solids
//   0x270000  HEAP_BASE: everything slab.js hands out (columns, slab.alloc, slab.malloc)
pub const SHARED: usize = 0x02_0000;
pub const HEAP_BASE: usize = 0x27_0000;

#[repr(C)]
struct Globals {
    any: u8, // set to 1 by anything that changes what the next update pass would do (JS setters do the same)
    _pad: [u8; 3],
    out_u: u32,      // see seam_update
    col_sphere: u32, // see world_sphere
    res_mask: u64,   // bit c: column c belongs to a resource space (not indexed by Object3D slot); written by JS
}

const DIR: *mut Dir = SHARED as *mut Dir;
const G: *mut Globals = (SHARED + core::mem::size_of::<Dir>()) as *mut Globals;

// core columns
pub const COL_XF: usize = 0; // 42 f64 per slot: position 3, quaternion 4, scale 3, local 16, world 16
pub const COL_META: usize = 1; // 16 bytes per slot, see Meta
pub const XF_BYTES: usize = 42 * 8;
pub const XF_QUAT: usize = 3;
pub const XF_SCALE: usize = 7;
pub const XF_LOCAL: usize = 10;
pub const XF_WORLD: usize = 26;

#[repr(C)]
pub struct Meta {
    pub parent: i32, // slot of the parent, -1 = none. Written by JS.
    pub wv: u32,     // world version: bumped whenever this slot's world matrix changes (or may have)
    pub pv: u32,     // parent's wv at the time this slot's world matrix was last computed
    pub flags: u8,
    pub exposed: u8, // JS only: which of the two Matrix4 objects have been handed to user code (1 local, 2 world)
    pub lv: u8,      // local version: bumped whenever the kernel rewrites this slot's local matrix
    pub mv: u8,      // organ mv (RENDER-SEAM S4): modelViewMatrix / normalMatrix state, see mv.rs `S_*`
}

// flag bits. The low three are three's public flags, written by JS setters.
pub const F_AUTO: u8 = 1; // matrixAutoUpdate
pub const F_NEEDS: u8 = 2; // matrixWorldNeedsUpdate
pub const F_WAUTO: u8 = 4; // matrixWorldAutoUpdate
pub const F_UPDATED: u8 = 8; // unused since ABI 2 (was a scratch bit)
pub const D_TRS: u8 = 16; // position / quaternion / scale written since local was last composed
pub const D_LX: u8 = 32; // JS code wrote the local matrix directly (found by the glue when it compares its copy)
pub const D_WX: u8 = 64; // JS code wrote the world matrix directly
pub const D_W: u8 = 128; // world is known to be stale against its inputs (reparented, local rewritten, ...)

#[inline(always)]
pub unsafe fn col(c: usize, i: usize) -> *mut u8 {
    ((*DIR).base[c][i >> BLOCK_SHIFT] as usize + (i & BLOCK_MASK) * (*DIR).width[c] as usize) as *mut u8
}
#[inline(always)]
unsafe fn xf(i: usize) -> *mut f64 {
    ((*DIR).base[COL_XF][i >> BLOCK_SHIFT] as usize + (i & BLOCK_MASK) * XF_BYTES) as *mut f64
}
#[inline(always)]
unsafe fn meta(i: usize) -> *mut Meta {
    ((*DIR).base[COL_META][i >> BLOCK_SHIFT] as usize + (i & BLOCK_MASK) * 16) as *mut Meta
}
#[inline(always)]
pub unsafe fn pos(i: usize) -> *mut f64 {
    xf(i)
}
#[inline(always)]
pub unsafe fn quat(i: usize) -> *mut f64 {
    xf(i).add(XF_QUAT)
}
#[inline(always)]
pub unsafe fn scale(i: usize) -> *mut f64 {
    xf(i).add(XF_SCALE)
}
#[inline(always)]
pub unsafe fn local(i: usize) -> *mut f64 {
    xf(i).add(XF_LOCAL)
}
#[inline(always)]
pub unsafe fn world(i: usize) -> *mut f64 {
    xf(i).add(XF_WORLD)
}
#[inline(always)]
pub unsafe fn parent(i: usize) -> i32 {
    (*meta(i)).parent
}
#[inline(always)]
pub unsafe fn flags(i: usize) -> u8 {
    (*meta(i)).flags
}
#[inline(always)]
pub unsafe fn mark_trs_written(i: usize) {
    (*meta(i)).flags |= D_TRS;
    (*G).any = 1;
}
#[inline(always)]
pub unsafe fn mark_local_written(i: usize) {
    (*meta(i)).flags |= F_NEEDS | D_W;
    (*G).any = 1;
}
/// `matrixWorldNeedsUpdate = true` from an organ: the next pass recomputes this node's world matrix and
/// its subtree, exactly as the JS setter does.
#[inline(always)]
pub unsafe fn mark_needs_update(i: usize) {
    (*meta(i)).flags |= F_NEEDS;
    (*G).any = 1;
}
/// Bit 1: user code holds the local Matrix4, bit 2: the world Matrix4. A handed-out matrix is copied back
/// to JS after every pass and may be written by JS; an organ must not assume it owns such a node.
#[inline(always)]
pub unsafe fn handed_out(i: usize) -> u8 {
    (*meta(i)).exposed
}
/// The modelViewMatrix / normalMatrix state byte of slot i (Meta.mv; bits in mv.rs). Written by the mv accessors
/// in JS and read by the kernel's writers of the `mv` column.
#[inline(always)]
pub unsafe fn mv_state(i: usize) -> *mut u8 {
    core::ptr::addr_of_mut!((*meta(i)).mv)
}
#[inline(always)]
pub unsafe fn mark_world_written(i: usize) {
    let m = meta(i);
    (*m).wv = (*m).wv.wrapping_add(1);
    (*G).any = 1;
}

#[cfg(feature = "core")]
#[no_mangle]
pub extern "C" fn seam_abi() -> u32 {
    ABI
}

/// Where slab.js starts handing out memory.
#[cfg(feature = "core")]
#[no_mangle]
pub extern "C" fn seam_heap_base() -> usize {
    HEAP_BASE
}
#[cfg(feature = "core")]
#[no_mangle]
pub unsafe extern "C" fn seam_dir() -> *mut Dir {
    DIR
}
#[cfg(feature = "core")]
#[no_mangle]
pub unsafe extern "C" fn seam_any() -> *mut u8 {
    &raw mut (*G).any
}
/// Address of the resource-column mask (u64, bit per column id), for slab.js.
#[cfg(feature = "core")]
#[no_mangle]
pub unsafe extern "C" fn seam_res_mask() -> *mut u64 {
    &raw mut (*G).res_mask
}

const ID: [f64; 16] = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0];

#[inline(always)]
unsafe fn reset(i: usize, f: u8) {
    let x = xf(i);
    core::ptr::write(x as *mut [f64; 10], [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 1.0]);
    core::ptr::write(x.add(XF_LOCAL) as *mut [f64; 16], ID);
    core::ptr::write(x.add(XF_WORLD) as *mut [f64; 16], ID);
    // wv keeps counting across the lives of a slot, so a recycled parent never looks unchanged to a child
    let m = meta(i);
    core::ptr::write(m, Meta { parent: -1, wv: (*m).wv.wrapping_add(1), pv: 0, flags: f, exposed: 0, lv: (*m).lv.wrapping_add(1), mv: 0 });
}

/// Initialise every slot of a freshly allocated block to a just-constructed Object3D (identity, no parent).
#[cfg(feature = "core")]
#[no_mangle]
pub unsafe extern "C" fn seam_init_block(b: usize, f: u8) {
    let mut i = b << BLOCK_SHIFT;
    let end = i + BLOCK_SLOTS;
    while i < end {
        reset(i, f);
        i += 1;
    }
}

/// Reset one recycled slot, including every organ column (zeroed).
#[cfg(feature = "core")]
#[no_mangle]
pub unsafe extern "C" fn seam_reset(i: usize, f: u8) {
    reset(i, f);
    let mut c = 2;
    let res = (*G).res_mask;
    while c < MAX_COLS {
        let w = (*DIR).width[c] as usize;
        if w != 0 && res & (1u64 << c) == 0 && (*DIR).base[c][i >> BLOCK_SHIFT] != 0 {
            core::ptr::write_bytes(col(c, i), 0, w);
        }
        c += 1;
    }
}

// ---- world-matrix update with dirty tracking ---------------------------------------------------
//
// Stock three recomputes local (if matrixAutoUpdate) and world for every node of the "updated set" U on
// every pass: U = nodes with matrixAutoUpdate or matrixWorldNeedsUpdate, plus all their descendants (plus
// everything when force is given). Both results are pure functions of their inputs, so a recomputation whose
// inputs are untouched since the last one is skipped here; everything else is done exactly as stock does it.
// Inputs can change in four ways, each of which leaves a trace:
//   TRS writes (JS setters / organs)             -> D_TRS
//   JS code writing a Matrix4 it was handed      -> D_LX / D_WX, set by the glue, which compares the JS copy of
//                                                   every handed-out matrix with the slab before each pass
//   a parent's world matrix changing             -> parent.wv != my pv
//   tracked rewrites (reparenting, updateMatrix by hand, copy) -> D_W / F_NEEDS

const ST_NOTQUIET: u32 = 1; // the next pass over the same nodes could do something even if nothing is touched
const ST_CHANGED: u32 = 2; // some world matrix changed

/// Process one node. `inherited`: stock would pass force=true into this node. Returns: node is in U.
#[inline(always)]
unsafe fn node(i: usize, inherited: bool, _is_root: bool, st: &mut u32) -> bool {
    let m = meta(i);
    let f0 = (*m).flags;
    let mut f = f0;
    let in_u = inherited || f & (F_AUTO | F_NEEDS) != 0;
    if f & (D_LX | D_WX | F_NEEDS) != 0 {
        *st |= ST_NOTQUIET;
    }
    if f & D_WX != 0 && !(in_u && f & F_WAUTO != 0) {
        // world is written by JS only here (stock leaves it alone): it is the truth, and children must look every time
        (*m).wv = (*m).wv.wrapping_add(1);
    }
    if !in_u {
        if f & (D_LX | D_WX) != 0 {
            // stock does nothing with this node now; whenever it next updates it, it recomputes world
            (*m).flags = (f & !(D_LX | D_WX)) | D_W;
        }
        return false;
    }
    let x = xf(i);
    let l = x.add(XF_LOCAL);
    let mut lchanged = false;
    if f & F_AUTO != 0 {
        if f & D_TRS != 0 {
            compose(x, x.add(XF_QUAT), x.add(XF_SCALE), l);
            (*m).lv = (*m).lv.wrapping_add(1);
            f &= !D_TRS;
            lchanged = true;
        } else if f & D_LX != 0 {
            // JS wrote local; stock overwrites it now
            let mut t = [0.0f64; 16];
            compose(x, x.add(XF_QUAT), x.add(XF_SCALE), t.as_mut_ptr());
            if differs(l, &t) {
                core::ptr::write(l as *mut [f64; 16], t);
                (*m).lv = (*m).lv.wrapping_add(1);
                lchanged = true;
            }
        }
    } else if f & D_LX != 0 {
        lchanged = true; // local is user-managed and JS wrote it
    }
    let p = (*m).parent;
    let mut need = lchanged || f & (F_NEEDS | D_W | D_WX) != 0;
    let mut pwv = 0;
    if p >= 0 {
        let pm = meta(p as usize);
        pwv = (*pm).wv;
        if (*m).pv != pwv {
            need = true;
        }
    }
    if need {
        if f & F_WAUTO != 0 {
            let w = x.add(XF_WORLD);
            let t = if p < 0 { core::ptr::read(l as *const [f64; 16]) } else { mul_to(xf(p as usize).add(XF_WORLD), l) };
            if differs(w, &t) {
                core::ptr::write(w as *mut [f64; 16], t);
                (*m).wv = (*m).wv.wrapping_add(1);
                *st |= ST_CHANGED;
            }
            (*m).pv = pwv;
            f &= !D_W;
        } else {
            f |= D_W; // stock does not write world here; remember that it is stale
        }
    }
    f &= !(F_NEEDS | D_LX | D_WX);
    if f != f0 {
        (*m).flags = f;
    }
    true
}

const WORK: u8 = F_NEEDS | D_TRS | D_LX | D_WX | D_W;

/// `u_until` after the last seam_update call; JS reads it straight after the call returns.

#[cfg(feature = "core")]
#[no_mangle]
pub unsafe extern "C" fn seam_out_u() -> *mut u32 {
    &raw mut (*G).out_u
}

/// Subtree update: positions [from, to) of updateMatrixWorld( force ) on the node order[0].
/// `order` is the shared order of the root (slab.orderOf in slab.js): 3 u32 per position in pre-order: slot,
/// position one past the node's subtree, position of the parent. It is only read. JS-driven subtrees
/// ("barriers") are in the order too, for its other readers; JS leaves their positions out of the ranges it
/// passes and visits them itself between two calls, at the place stock's traversal would reach them, which is
/// why a pass can come in pieces: `u_until` carries the one piece of traversal state across (0 for the first
/// piece). A node at position k is in U exactly if k < u_until once it has been processed. Returns ST_* bits.
#[cfg(feature = "core")]
#[no_mangle]
pub unsafe extern "C" fn seam_update(order: *const u32, from: usize, to: usize, force: u32, u_until: usize) -> u32 {
    let mut st = 0u32;
    let mut u_until = u_until;
    let mut k = from;
    while k < to {
        let i = *order.add(3 * k) as usize;
        let inherited = k < u_until;
        let m = meta(i);
        let f = (*m).flags;
        let in_u;
        if k != 0
            && f & WORK == 0
            // (no parent: `child.parent = null` by hand, still in its parent's children; node() copies the local matrix)
            && (!(inherited || f & F_AUTO != 0) || f & F_WAUTO == 0 || ((*m).parent >= 0 && (*m).pv == (*meta((*m).parent as usize)).wv))
        {
            in_u = inherited || f & F_AUTO != 0; // nothing to do for this node
        } else {
            in_u = node(i, if k == 0 { force != 0 } else { inherited }, k == 0, &mut st);
        }
        if in_u && !inherited {
            u_until = *order.add(3 * k + 1) as usize;
        }
        k += 1;
    }
    (*G).out_u = u_until as u32;
    st
}

// ---- world-space bounding spheres ---------------------------------------------------------------
// A column of its own, registered by the glue the first time an organ gives an object a local sphere
// (slab.setLocalSphere). Per slot: local center xyz + radius, world center xyz + radius, the world version
// the world sphere was computed at, a state. The world sphere is a pure function of the local sphere and the
// world matrix, and every change of a world matrix bumps the slot's world version, so it is recomputed only
// when asked for after the object moved: Sphere.copy( local ).applyMatrix4( matrixWorld ), operation for operation.

#[repr(C)]
struct SphereRec {
    local: [f64; 4],
    world: [f64; 4],
    stamp: u32,
    state: u32, // 0 none, 1 local set, 2 world computed at `stamp`
}

// Globals.col_sphere: 0 = not registered

#[cfg(feature = "core")]
#[no_mangle]
pub unsafe extern "C" fn seam_sphere_col(c: usize) {
    (*G).col_sphere = c as u32;
}

// Math.max over three operands, NaN-propagating like JS
#[inline(always)]
fn js_max3(a: f64, b: f64, c: f64) -> f64 {
    if a != a || b != b || c != c {
        return f64::NAN;
    }
    let m = if a > b { a } else { b };
    if m > c {
        m
    } else {
        c
    }
}

/// World-space bounding sphere of a slot (center xyz, radius), current for its world matrix as the slab holds
/// it now; null if no organ gave the object a local sphere. Valid until the next call that can move memory.
#[inline]
pub unsafe fn world_sphere(i: usize) -> *const f64 {
    let cs = (*G).col_sphere as usize;
    if cs == 0 {
        return core::ptr::null();
    }
    let s = col(cs, i) as *mut SphereRec;
    if (*s).state == 0 {
        return core::ptr::null();
    }
    let wv = (*meta(i)).wv;
    if (*s).state == 1 || (*s).stamp != wv {
        let e = world(i) as *const f64;
        let [x, y, z, r] = (*s).local;
        let w = 1.0 / (*e.add(3) * x + *e.add(7) * y + *e.add(11) * z + *e.add(15));
        let sx = *e * *e + *e.add(1) * *e.add(1) + *e.add(2) * *e.add(2);
        let sy = *e.add(4) * *e.add(4) + *e.add(5) * *e.add(5) + *e.add(6) * *e.add(6);
        let sz = *e.add(8) * *e.add(8) + *e.add(9) * *e.add(9) + *e.add(10) * *e.add(10);
        (*s).world = [
            (*e * x + *e.add(4) * y + *e.add(8) * z + *e.add(12)) * w,
            (*e.add(1) * x + *e.add(5) * y + *e.add(9) * z + *e.add(13)) * w,
            (*e.add(2) * x + *e.add(6) * y + *e.add(10) * z + *e.add(14)) * w,
            r * exact::sqrt(js_max3(sx, sy, sz)),
        ];
        (*s).stamp = wv;
        (*s).state = 2;
    }
    (*s).world.as_ptr()
}

#[cfg(feature = "core")]
#[no_mangle]
pub unsafe extern "C" fn seam_world_sphere(i: usize) -> *const f64 {
    world_sphere(i)
}

/// Single-node update (a childless root, or the node step of updateWorldMatrix). Returns in_u | ST_* << 1.
#[cfg(feature = "core")]
#[no_mangle]
pub unsafe extern "C" fn seam_update_one(i: usize, force: u32) -> u32 {
    let mut st = 0u32;
    let in_u = node(i, force != 0, true, &mut st);
    in_u as u32 | st << 1
}

// organ/parse, declared last so the core modules' panic locations (line numbers) stay as on trunk
#[cfg(feature = "parse")]
mod parse; // load-time mesh-file parsing for the STL / PLY / OBJ loaders; instantiated on its own memory (see the module)

// organ/clips: keyframe arrays, Skeleton.pose, skin weights; part of the anim module, declared last for the same reason
#[cfg(feature = "anim")]
mod clips;

#[cfg(feature = "raycast")]
mod pick; // organ/picking: rays, in the raycast module

// port/data, below parse for the same reason
#[cfg(feature = "data")]
mod data; // the array loops geom leaves (typed, normalized, interleaved attributes; textures): a module of its own, loaded on demand
#[cfg(feature = "image")]
mod image; // pixel loops of the HDR, Ultra HDR and light probe addons; instantiated on its own memory, as parse is
#[cfg(any(feature = "data", feature = "image"))]
mod num;
