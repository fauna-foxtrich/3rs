//! 3rs render seam (RENDER-SEAM.md, stage S1): the frame context and the resource-space columns the render-path
//! organs read. Glue: src/wasm/render.js. Owned by the seam, like lib.rs.
//!
//! Frame context: one per `render()` nesting depth (three's `renderStateStack.length` when `render()` starts),
//! written by the glue: the render stamp (a counter bumped at the top of every `render()`, global across
//! renderers), the user epoch the per-render sync was made under, the scene order the sync was made for.
//! Contexts are overwritten by the next `render()` at the same depth (no exit hook).
//!
//! Resource spaces (Geometry, Material) are slab columns with their own slot numbers (slot 0 is never handed
//! out: a zero means "none"). Their ids are told to the kernel once, when the glue creates the columns; the
//! accessors below are how an organ reads them (`*g_stamp( slot )`).

pub const MAX_DEPTH: usize = 32;

/// One render() nesting depth. Layout shared with src/wasm/render.js (5 u32).
#[repr(C)]
pub struct Frame {
    pub stamp: u32,  // render stamp of this depth's current render() (0: none yet)
    pub epoch: u32,  // user epoch at the per-render sync
    pub synced: u32, // 1 once a sync used `stamp` (a second sync at the same depth takes a fresh stamp)
    pub order: u32,  // byte address of the scene order the sync was made for (orderOf( scene ).ptr)
    pub count: u32,  // its number of positions
}

static mut FRAMES: [Frame; MAX_DEPTH] = [const { Frame { stamp: 0, epoch: 0, synced: 0, order: 0, count: 0 } }; MAX_DEPTH];

#[repr(C)]
struct Cols {
    g_gen: usize,
    g_stamp: usize,
    g_sphere: usize,
    g_seen: usize,
    m_gen: usize,
    m_stamp: usize,
    m_id: usize,
    m_flags: usize,
}

static mut COLS: Cols = Cols { g_gen: 0, g_stamp: 0, g_sphere: 0, g_seen: 0, m_gen: 0, m_stamp: 0, m_id: 0, m_flags: 0 };

/// Address of the frame contexts (`MAX_DEPTH` x `Frame`), for the glue.
#[no_mangle]
pub unsafe extern "C" fn render_frames() -> *mut Frame {
    &raw mut FRAMES as *mut Frame
}

/// Column ids of the geometry space (`gen`, `stamp`, `sphere`, `seen`).
#[no_mangle]
pub unsafe extern "C" fn render_geometry_cols(gen: usize, stamp: usize, sphere: usize, seen: usize) {
    COLS.g_gen = gen;
    COLS.g_stamp = stamp;
    COLS.g_sphere = sphere;
    COLS.g_seen = seen;
}

/// Column ids of the material space (`gen`, `stamp`, `id`, `flags`).
#[no_mangle]
pub unsafe extern "C" fn render_material_cols(gen: usize, stamp: usize, id: usize, flags: usize) {
    COLS.m_gen = gen;
    COLS.m_stamp = stamp;
    COLS.m_id = id;
    COLS.m_flags = flags;
}

/// The frame context of depth `d` (d < MAX_DEPTH).
#[allow(dead_code)]
#[inline(always)]
pub(crate) unsafe fn frame(d: usize) -> *mut Frame {
    (&raw mut FRAMES as *mut Frame).add(d)
}

/// R3: a per-render fact stamped `stamp` is valid at depth `d` while it was synced at this render's stamp and no
/// user code has run since (`epoch` is the glue's current user epoch, passed in by the caller's parameters).
#[allow(dead_code)]
#[inline(always)]
pub(crate) unsafe fn valid(d: usize, stamp: u32, epoch: u32) -> bool {
    let f = &*frame(d);
    stamp != 0 && stamp == f.stamp && f.synced != 0 && epoch == f.epoch
}

// ---- geometry space -------------------------------------------------------------------------------

/// GEN: bumped at `dispose` and at finalization (caches that outlive a render key on (slot, gen)).
#[allow(dead_code)]
#[inline(always)]
pub(crate) unsafe fn g_gen(s: usize) -> *mut u32 {
    crate::col(COLS.g_gen, s) as *mut u32
}
/// G_STAMP: render stamp of the last per-render sync of this geometry.
#[inline(always)]
pub(crate) unsafe fn g_stamp(s: usize) -> *mut u32 {
    crate::col(COLS.g_stamp, s) as *mut u32
}
/// G_SPHERE: boundingSphere center xyz, radius (f64 x4), as of G_STAMP.
#[inline(always)]
pub(crate) unsafe fn g_sphere(s: usize) -> *mut f64 {
    crate::col(COLS.g_sphere, s) as *mut f64
}
/// G_SEEN: render stamp at which a pass last flagged this geometry for `objects.update` (cull, shadow).
#[inline(always)]
pub(crate) unsafe fn g_seen(s: usize) -> *mut u32 {
    crate::col(COLS.g_seen, s) as *mut u32
}

// ---- material space -------------------------------------------------------------------------------

#[allow(dead_code)]
#[inline(always)]
pub(crate) unsafe fn m_gen(s: usize) -> *mut u32 {
    crate::col(COLS.m_gen, s) as *mut u32
}
/// M_STAMP: render stamp of the last per-render sync of this material.
#[inline(always)]
pub(crate) unsafe fn m_stamp(s: usize) -> *mut u32 {
    crate::col(COLS.m_stamp, s) as *mut u32
}
/// M_ID: material.id (written when the slot is handed out).
#[inline(always)]
pub(crate) unsafe fn m_id(s: usize) -> *mut u32 {
    crate::col(COLS.m_id, s) as *mut u32
}
/// M_FLAGS: MF_* bits as of M_STAMP.
#[inline(always)]
pub(crate) unsafe fn m_flags(s: usize) -> *mut u32 {
    crate::col(COLS.m_flags, s) as *mut u32
}

/// M_FLAGS bits synced today (the ones cull reads; RENDER-SEAM §2.1 lists the rest, added with their readers).
pub const MF_VISIBLE: u32 = 1; // material.visible
pub const MF_TRANSMISSIVE: u32 = 2; // material.transmission > 0
pub const MF_TRANSPARENT: u32 = 4; // material.transparent === true (and not transmissive)
