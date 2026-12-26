//! 3rs organ "submit" (RENDER-SEAM.md §6, stage S5): the per-draw loop of WebGLRenderer.renderObjects, planned
//! here, replayed by src/wasm/submit.js. One call plans a stretch of one render list (a PERM segment of the list's
//! DrawItem table) into a command stream:
//!
//!   STOCK  three's own renderObject for the item (every draw that starts a run, every draw this organ cannot
//!          prove; the replay re-tests layers, runs hooks, checks the user epoch afterwards)
//!   FAST   a draw that continues a run: same material, same two program facts, no user code since the previous
//!          draw. Stock's setProgram / setMaterial / bindingStates.setup would emit only what the bits say
//!          (the continuation lemma, RENDER-SEAM §6)
//!   HEAD   (a FAST word with B_HEAD, S8) a draw that starts a run and whose geometry side is proved: matrices, front
//!          face, draw range; three's setProgram and setMaterial, not its renderObject
//!   SYNC   the last FAST draw's 41 values (its publication block) go into three's three matrix uniform caches
//!          (emitted before any STOCK that follows a FAST, and at the end of every plan call)
//!
//! `plan.rs` decides (eligibility, the run rule, the matrices), `gl.rs` encodes (words, f32 payload, sync
//! blocks). Nothing here is a contract beyond the word format below, which src/wasm/submit.js shares.
//!
//! Word format: opcode in bits 0-7, position in the segment in bits 8-31 (FAST: payload index is implicit, one
//! per FAST in order; SYNC: the payload index of the FAST whose values the caches must hold).
//!   STOCK  1 word
//!   FAST   2 words: op | pos << 8, bits (B_*); if bits & B_DRAW two more: draw start, draw count (u32)
//!   SYNC   1 word: op | payload index << 8
//!   END    the plan stopped (the glue reads `next` to know where)

mod gl;
pub(crate) mod plan;

pub const OP_END: u32 = 0;
pub const OP_STOCK: u32 = 1;
pub const OP_FAST: u32 = 2;
pub const OP_SYNC: u32 = 3;

// FAST bits: which of stock's per-draw GL work this continuation draw needs
pub const B_MV: u32 = 1; // modelViewMatrix differs from the previous draw (arraysEqual)
pub const B_NM: u32 = 2; // normalMatrix differs
pub const B_MM: u32 = 4; // modelMatrix differs
pub const B_FLIPCHG: u32 = 8; // the front face flips (state.setFlipSided)
pub const B_FLIP: u32 = 16; // ... to this value (CW)
pub const B_GEO: u32 = 32; // a different geometry: three's bindingStates.setup
pub const B_DRAW: u32 = 64; // new draw parameters follow (start, count)
pub const B_PUB: u32 = 256; // publication copies (mv::submit_write): else it sets the slot's two C bits
pub const B_HEAD: u32 = 1024; // render seam S8: the material side is three's (the glue calls setProgram without its matrix uploads and
                             // setMaterial with B_FLIP as frontFaceCW), the rest is the plan's; the matrix bits are not set: the glue
                             // compares with the caches of the program setProgram returns, and leaves them current
pub const B_RUN0: u32 = 128; // first FAST after a STOCK: the glue looks up material, program and uniforms again

/// Payload per FAST draw: f32 x41 (modelView 16, normal 9, model 16), the layout uniformMatrix*fv takes.
pub const W: usize = 41;
/// f64 values per FAST draw, same layout: modelView and normal go to the objects' public matrices (eager
/// publication, until S4), all 41 to the uniform caches at a SYNC.
pub const PUB: usize = 41;

/// Shared with src/wasm/submit.js (P_* offsets). f64 first, then 4-byte fields.
#[repr(C)]
pub struct Params {
    pub view: [f64; 16], // camera.matrixWorldInverse (written by the glue before every plan call)
    pub prev: [f64; 41], // carry: the previous drawn eligible item's values (valid when PS_ELIG)
    pub items: *const crate::render::DrawItems,
    pub seg: u32,       // 0 opaque, 1 transmissive, 2 transparent
    pub base: u32,      // PERM index of the segment's first position
    pub n: u32,         // positions in the segment
    pub from: u32,      // in: first position to plan; out: first position not planned
    pub stamp: u32,     // render stamp the table and the space facts must carry
    pub cam_mask: i32,  // camera.layers.mask
    pub cmd: *mut u32,  // command words
    pub cmd_cap: u32,   // words the command buffer holds
    pub pay: *mut f32,  // FAST payload, W per FAST
    pub pubm: *mut f64, // FAST f64 values, PUB per FAST
    pub fast_cap: u32,  // FAST draws the payload holds
    pub state: u32,     // carry: PS_* bits
    pub prev_mat: u32,  // carry: material slot of the previous drawn eligible item
    pub prev_geo: u32,  // carry: its geometry slot
    pub prev_pb: u32,   // carry: its program facts (vertexAlphas | vertexTangents << 1)
    // out
    pub words: u32,
    pub nfast: u32,
    pub nstock: u32,
    pub nsync: u32,
    // render seam S8
    pub heads: u32, // in: 1 = run starts may be HEAD draws
}

pub const PS_ELIG: u32 = 1; // the previous drawn item was eligible (a FAST or a run-starting STOCK); `prev*` hold it
pub const PS_RUN: u32 = 2; // FAST draws were emitted since the last SYNC
pub const PS_CW: u32 = 4; // the previous drawn eligible item's frontFaceCW
pub const PS_GROUP: u32 = 16; // it was a group of its geometry (a material array): another range than the next draw's
pub const PS_STOCK: u32 = 8; // the previous drawn eligible item was a STOCK (the next FAST is B_RUN0 | B_DRAW)
