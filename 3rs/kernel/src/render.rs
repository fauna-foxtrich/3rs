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

/// One render() nesting depth. Layout shared with src/wasm/render.js (6 u32).
#[repr(C)]
pub struct Frame {
    pub stamp: u32,  // render stamp of this depth's current render() (0: none yet)
    pub epoch: u32,  // user epoch at the per-render sync
    pub synced: u32, // 1 once a sync used `stamp` (a second sync at the same depth takes a fresh stamp)
    pub order: u32,  // byte address of the scene order the sync was made for (orderOf( scene ).ptr)
    pub count: u32,  // its number of positions
    pub ostamp: u32, // its build stamp (orderOf( scene ).stamp: the block is rebuilt in place when the tree changes)
}

static mut FRAMES: [Frame; MAX_DEPTH] = [const { Frame { stamp: 0, epoch: 0, synced: 0, order: 0, count: 0, ostamp: 0 } }; MAX_DEPTH];

#[repr(C)]
struct Cols {
    g_gen: usize,
    g_stamp: usize,
    g_sphere: usize,
    g_seen: usize,
    g_draw: usize,
    g_flags: usize,
    m_gen: usize,
    m_stamp: usize,
    m_id: usize,
    m_flags: usize,
}

static mut COLS: Cols = Cols { g_gen: 0, g_stamp: 0, g_sphere: 0, g_seen: 0, g_draw: 0, g_flags: 0, m_gen: 0, m_stamp: 0, m_id: 0, m_flags: 0 };

/// Address of the frame contexts (`MAX_DEPTH` x `Frame`), for the glue.
#[no_mangle]
pub unsafe extern "C" fn render_frames() -> *mut Frame {
    &raw mut FRAMES as *mut Frame
}

/// Column ids of the geometry space (`gen`, `stamp`, `sphere`, `seen`, `draw`, `flags`).
#[no_mangle]
pub unsafe extern "C" fn render_geometry_cols(gen: usize, stamp: usize, sphere: usize, seen: usize, draw: usize, flags: usize) {
    COLS.g_gen = gen;
    COLS.g_stamp = stamp;
    COLS.g_sphere = sphere;
    COLS.g_seen = seen;
    COLS.g_draw = draw;
    COLS.g_flags = flags;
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

// ---- resource-space columns ----------------------------------------------------------------------
// A resource space's blocks hold SPACE_SLOTS slots (1024), not the object slab's 4096: a space's memory follows
// its use more closely (a scene with 5,000 geometries holds 5 blocks, not 2 of which one is mostly empty), and
// `crate::col`, which assumes 4096, is never used on them.

pub const SPACE_SHIFT: usize = 10;
pub const SPACE_SLOTS: usize = 1 << SPACE_SHIFT;
pub const SPACE_MASK: usize = SPACE_SLOTS - 1;

#[allow(dead_code)]
#[inline(always)]
unsafe fn space_col(c: usize, i: usize) -> *mut u8 {
    ((*crate::DIR).base[c][i >> SPACE_SHIFT] as usize + (i & SPACE_MASK) * (*crate::DIR).width[c] as usize) as *mut u8
}

// ---- geometry space -------------------------------------------------------------------------------

/// GEN: bumped at `dispose` and at finalization (caches that outlive a render key on (slot, gen)).
#[allow(dead_code)]
#[inline(always)]
pub(crate) unsafe fn g_gen(s: usize) -> *mut u32 {
    space_col(COLS.g_gen, s) as *mut u32
}
/// G_STAMP: render stamp of the last per-render sync of this geometry.
#[allow(dead_code)] // slot-at-a-time accessors; inner loops take space_cols()
#[inline(always)]
pub(crate) unsafe fn g_stamp(s: usize) -> *mut u32 {
    space_col(COLS.g_stamp, s) as *mut u32
}
/// G_SPHERE: boundingSphere center xyz, radius (f64 x4), as of G_STAMP.
#[allow(dead_code)] // slot-at-a-time accessors; inner loops take space_cols()
#[inline(always)]
pub(crate) unsafe fn g_sphere(s: usize) -> *mut f64 {
    space_col(COLS.g_sphere, s) as *mut f64
}
/// G_SEEN: render stamp at which a pass last flagged this geometry for `objects.update` (cull, shadow).
#[allow(dead_code)] // slot-at-a-time accessors; inner loops take space_cols()
#[inline(always)]
pub(crate) unsafe fn g_seen(s: usize) -> *mut u32 {
    space_col(COLS.g_seen, s) as *mut u32
}

// ---- material space -------------------------------------------------------------------------------

#[allow(dead_code)]
#[inline(always)]
pub(crate) unsafe fn m_gen(s: usize) -> *mut u32 {
    space_col(COLS.m_gen, s) as *mut u32
}
/// M_STAMP: render stamp of the last per-render sync of this material.
#[allow(dead_code)] // slot-at-a-time accessors; inner loops take space_cols()
#[inline(always)]
pub(crate) unsafe fn m_stamp(s: usize) -> *mut u32 {
    space_col(COLS.m_stamp, s) as *mut u32
}
/// M_ID: material.id (written when the slot is handed out).
#[allow(dead_code)] // slot-at-a-time accessors; inner loops take space_cols()
#[inline(always)]
pub(crate) unsafe fn m_id(s: usize) -> *mut u32 {
    space_col(COLS.m_id, s) as *mut u32
}
/// M_FLAGS: MF_* bits as of M_STAMP.
#[allow(dead_code)] // slot-at-a-time accessors; inner loops take space_cols()
#[inline(always)]
pub(crate) unsafe fn m_flags(s: usize) -> *mut u32 {
    space_col(COLS.m_flags, s) as *mut u32
}

/// M_FLAGS bits (RENDER-SEAM §2.1; each added with its reader). The first three are synced every render (cull);
/// the rest only when MF_FACTS is set: the sync wrote them for a table the submit organ plans (src/wasm/render.js).
pub const MF_VISIBLE: u32 = 1; // material.visible
pub const MF_TRANSMISSIVE: u32 = 2; // material.transmission > 0
pub const MF_TRANSPARENT: u32 = 4; // material.transparent === true (and not transmissive)
pub const MF_FACTS: u32 = 8; // the bits below were synced at M_STAMP
#[allow(dead_code)]
pub const MF_BACK: u32 = 16; // side === BackSide                                   reads: submit (front face)
#[allow(dead_code)]
pub const MF_DOUBLE: u32 = 32; // side === DoubleSide
pub const MF_TWO_PASS: u32 = 64; // transparent, DoubleSide, !forceSinglePass: three draws it twice   reads: cull (FL_TWO_PASS), submit
#[allow(dead_code)]
pub const MF_HOOK: u32 = 128; // own onBeforeRender                                 reads: submit
#[allow(dead_code)]
pub const MF_WIRE: u32 = 256; // wireframe === true
#[allow(dead_code)]
pub const MF_UBO: u32 = 512; // uniformsGroups !== undefined
#[allow(dead_code)]
pub const MF_VCOLORS: u32 = 1024; // vertexColors === true                         reads: submit (program fact vertexAlphas)
#[allow(dead_code)]
pub const MF_TANUSE: u32 = 2048; // !!normalMap || anisotropy > 0                   reads: submit (program fact vertexTangents)
#[allow(dead_code)]
pub const MF_CLASS_SHIFT: u32 = 12; // 4 bits: 1 Basic 2 Lambert 3 Phong 4 Standard 5 Physical 6 Toon 7 Depth 8 Distance
                                    // 9 Shader 10 RawShader 11 Node 15 other

/// G_FLAGS bits (geometry space), synced with G_STAMP when the table wants facts (else 0).
#[allow(dead_code)]
pub const GF_FACTS: u32 = 1; // the bits below and G_DRAW were synced at G_STAMP
#[allow(dead_code)]
pub const GF_INDEX: u32 = 2; // index !== null
#[allow(dead_code)]
pub const GF_POS: u32 = 4; // attributes.position present
#[allow(dead_code)]
pub const GF_COLOR4: u32 = 8; // attributes.color, itemSize 4
#[allow(dead_code)]
pub const GF_TANGENT: u32 = 16; // attributes.tangent
#[allow(dead_code)]
pub const GF_MORPH: u32 = 32; // morphAttributes.position / normal / color defined
#[allow(dead_code)]
pub const GF_INST: u32 = 64; // isInstancedBufferGeometry

// ---- hoisted column access, for inner loops ----------------------------------------------------------
// `crate::col( id, slot )` loads the column's directory row and width at every call. An organ that reads a
// resource column per object takes a `Col` once per call: the row pointer stays in a register and the width is
// a constant.

#[derive(Clone, Copy)]
pub(crate) struct Col<const W: usize> {
    row: *const u32,
    b0: usize, // block 0's address: no directory load for the first SPACE_SLOTS geometries / materials
}

impl<const W: usize> Col<W> {
    #[inline(always)]
    pub(crate) unsafe fn at(self, s: usize) -> *mut u8 {
        if s < SPACE_SLOTS {
            (self.b0 + s * W) as *mut u8
        } else {
            (*self.row.add(s >> SPACE_SHIFT) as usize + (s & SPACE_MASK) * W) as *mut u8
        }
    }
}

#[inline(always)]
unsafe fn col_of<const W: usize>(id: usize) -> Col<W> {
    let row = (*crate::DIR).base[id].as_ptr();
    Col { row, b0: *row as usize }
}

/// The geometry space's G_STAMP, G_SPHERE, G_SEEN, G_DRAW, G_FLAGS and the material space's M_STAMP, M_FLAGS,
/// M_ID, hoisted.
#[derive(Clone, Copy)]
pub(crate) struct SpaceCols {
    pub(crate) g_stamp: Col<4>,
    pub(crate) g_sphere: Col<32>,
    pub(crate) g_seen: Col<4>,
    #[allow(dead_code)]
    pub(crate) g_draw: Col<32>,
    #[allow(dead_code)]
    pub(crate) g_flags: Col<4>,
    pub(crate) m_stamp: Col<4>,
    pub(crate) m_flags: Col<4>,
    pub(crate) m_id: Col<4>,
}

/// Valid until JS next grows a space (never during a kernel call).
#[inline(always)]
pub(crate) unsafe fn space_cols() -> SpaceCols {
    SpaceCols {
        g_stamp: col_of(COLS.g_stamp),
        g_sphere: col_of(COLS.g_sphere),
        g_seen: col_of(COLS.g_seen),
        g_draw: col_of(COLS.g_draw),
        g_flags: col_of(COLS.g_flags),
        m_stamp: col_of(COLS.m_stamp),
        m_flags: col_of(COLS.m_flags),
        m_id: col_of(COLS.m_id),
    }
}

// ---- the DrawItem table (RENDER-SEAM §5, stage S2) ------------------------------------------------------
// One per three WebGLRenderList object (and, from S3, one per shadow (light, viewport) pass). The header is a
// fixed 96-byte slab block, so its address is stable for the table's life; the columns are one SoA block that
// the glue (src/wasm/render.js, class DrawItems) grows by doubling and re-points here. Row order is not draw
// order: the kernel writes one row per entry of its walk (traversal order), the glue appends a row for every
// item stock code built (`FL_ESC`), and `perm` holds each list's draw order: list 0 (opaque) at [0, len[0]),
// list 1 (transmissive) after it, list 2 (transparent) after that. Rows of entries that are not items
// (`lf & LF_LIST == LIST_NONE`) carry only oslot, opos, go and lf.

/// Layout shared with src/wasm/render.js (DrawItems, `H_*`): 10 u32, then 12 pointers.
#[repr(C)]
pub struct DrawItems {
    pub cap: u32,      // rows the columns hold
    pub n: u32,        // rows written this render
    pub nk: u32,       // of which written by the cull kernel (rows [0, nk))
    pub stamp: u32,    // render stamp the table was built at (0: not valid)
    pub epoch: u32,    // user epoch when the table was finished
    pub depth: u32,    // render() nesting depth
    pub len: [u32; 3], // items per list (opaque, transmissive, transparent): perm segment lengths
    pub flags: u32,    // DI_LIVE: rows complete for `stamp`; DI_PERM: perm is the lists' final order
    pub go: *mut f64,
    pub ro: *mut f64,
    pub z: *mut f64,
    pub oslot: *mut u32,
    pub opos: *mut u32,
    pub geo: *mut u32,
    pub mat: *mut u32,
    pub group: *mut i32,
    pub oid: *mut u32,
    pub perm: *mut u32,
    pub lf: *mut u8, // list (LF_LIST bits) and FL_* flags
    pub var: *mut u8,
    pub gs: *mut u32, // rows of a group: its start and count (GROUP_ODD, GROUP_END)
    pub gc: *mut u32,
}

/// `gs` / `gc`: not a whole number a draw call can take (three draws the group), and Infinity (count only).
pub const GROUP_ODD: u32 = 0xffff_fffe;
pub const GROUP_END: u32 = 0xffff_ffff;

#[allow(dead_code)]
pub const DI_LIVE: u32 = 1;
#[allow(dead_code)]
pub const DI_PERM: u32 = 2;

/// `lf` column: the list in the low two bits (0 opaque, 1 transmissive, 2 transparent, LIST_NONE an entry that is
/// not an item), FL_* flags above them.
#[allow(dead_code)]
pub const LF_LIST: u8 = 3;
pub const LIST_NONE: u8 = 3;
#[allow(dead_code)]
pub const FL_ESC: u8 = 4; // built by stock code: object, geometry, material, group are in the glue's side array
#[allow(dead_code)]
pub const FL_TWO_PASS: u8 = 8; // transparent double-sided, drawn twice by three (MF_TWO_PASS; written by cull from S5)
pub const FL_STOCKPOS: u8 = 16; // kernel entry: stock code decides this position (its items follow as FL_ESC rows)
pub const FL_UPDATE: u8 = 32; // kernel entry: first user of its geometry in this render (the glue calls objects.update)
