// 3rs render seam (3rs/RENDER-SEAM.md, stage S1): what the render-path organs (cull, shadow, mv, submit) share.
// Kernel side: 3rs/kernel/src/render.rs. Owned by the seam, like slab.js.
//
//   Frame context, one per render() nesting depth (renderStateStack.length when render() starts), in the kernel's
//   statics (render_frames): u32 stamp, epoch, synced, order, count, ostamp. renderBegin( depth ), the first
//   statement of WebGLRenderer.render, gives the depth a fresh render stamp (a counter global across renderers; 0
//   never used). The per-render sync (cull's pass) takes the stamp with renderSync( depth, ... ), which records the
//   user epoch, the scene order it synced for (address, count, build stamp) and, JS side, its owner (the renderer's
//   WebGLObjects); a second sync at a depth whose stamp was already used (a render nested at the same depth, from
//   scene.onBeforeRender, completed in between) takes a fresh stamp, so no two syncs share one. Depths >= 32 have
//   no context: renderSync returns 0 and the caller takes the stock path.
//   renderCurrent( owner, order ) (S3): the depth whose sync is the last thing that happened (no render() began
//   since, no user code ran since, same owner, same order), else -1. A pass later in the same render() than the
//   sync (the shadow pass) validates by it alone: a render that threw after its sync leaves a context the next
//   render() replaces before anything reads it.
//
//   User epoch (`userEpoch`): bumped wherever three is about to run user code inside a render (§7.1). The sites
//   are the top-line hooks in three's files ( // 3RS-HOOK: render seam ):
//     WebGLRenderer.getProgram          onBeforeCompile / customProgramCacheKey that are not three's own
//     WebGLAttributes.createBuffer / updateBuffer   an onUploadCallback that is not three's own
//     WebGLTextures.uploadTexture / uploadCubeTexture   texture.onUpdate set
//     WebGLProgram onFirstUse          renderer.debug.onShaderError set (and checkShaderErrors on); the same wrapper
//                                      then fixes the uniform caches' representation (hookUniforms)
//   A hook fires before the user code can run, in the same call; it may fire where the user code then does not
//   (the upload returned early): conservative. The organ mv reads the same counter as `mvEpoch`.
//
//   Resource spaces (slab.space): 'geometry' and 'material', made on first use (the first geometry / material
//   bound to a slab-backed Mesh / Line / Points). Columns (RENDER-SEAM §2.1; R2: only those with a reader):
//     geometry.GEN       u32      generation (slab: dispose, finalization)                 reads: none yet
//     geometry.G_STAMP   u32      render stamp of the last sync          writes: cull glue  reads: cull, shadow kernels
//     geometry.G_SPHERE  f64 x4   boundingSphere center xyz, radius      writes: cull glue  reads: cull, shadow kernels
//     geometry.G_SEEN    u32      render stamp at which a kernel flagged the geometry for objects.update
//                                 (once per geometry per render)           writes/reads: cull, shadow kernels
//     material.GEN       u32      generation                                                reads: none yet
//     material.M_STAMP   u32      render stamp of the last sync          writes: cull glue  reads: cull kernel
//     material.M_ID      u32      material.id                            writes: slot init  reads: cull kernel (sort)
//     material.M_FLAGS   u32      1 visible, 2 transmission > 0, 4 transparent === true   writes: cull glue  reads: cull kernel
//                                 and, when 8 (MF_FACTS) is set, the submit organ's facts (materialFlags below):
//                                 side, two-pass, own onBeforeRender, wireframe, uniformsGroups, vertexColors,
//                                 normalMap / anisotropy, class (4 bits)   writes: cull glue, submit glue (resync)
//                                 reads: cull kernel (FL_TWO_PASS), submit kernel
//     geometry.G_DRAW    f64 x4   drawRange.start, drawRange.count, index.count or -1, position.count or -1
//     geometry.G_FLAGS   u32      GF_* (geometryFacts below; 0 = not synced)   both: writes cull glue, submit glue
//                                 (resync), at G_STAMP, only for tables the submit organ plans   reads: submit kernel
//
// Nothing here runs on import (SEAM.md, bundle rules): the frame contexts' address is fetched on the first
// render(), the spaces are made on first use, the stock defaults are captured through a pure expression.

import { slab, MEM_U32, MEM_F64, kI } from './slab.js';
import { stamps } from './stamp.js';
import { Material } from '../materials/Material.js';
import { BufferAttribute } from '../core/BufferAttribute.js';
import { InterleavedBuffer } from '../core/InterleavedBuffer.js';
import { BackSide, DoubleSide } from '../constants.js';

const MAX_DEPTH = 32, FRAME_U32 = 6;
/** Nesting depths that have a frame context (render.rs MAX_DEPTH). */
export const RENDER_MAX_DEPTH = MAX_DEPTH;
const F_STAMP = 0, F_EPOCH = 1, F_SYNCED = 2, F_ORDER = 3, F_COUNT = 4, F_OSTAMP = 5;

let FRAMES = - 1; // u32 index of the frame contexts; 0 if the kernel has none; -1 not looked up yet
let stampCounter = 0;
let latest = - 1; // the depth that was given the stamp last issued (-1: none, or a depth without a context)
const owners = []; // by depth: the number of the last sync's owner (JS side of the frame context; not the owner itself, a
// renderer's WebGLObjects, which would keep that renderer's context and attributes alive after its last render)
const kOwnerId = Symbol( '3rs_ownerId' );
let ownerIds = 0;
function ownerId( owner ) { return owner === undefined || owner === null ? 0 : ( owner[ kOwnerId ] || ( owner[ kOwnerId ] = ++ ownerIds ) ); }

function frames() {

	if ( FRAMES < 0 ) {

		const k = slab.kernel; // null until a fetched kernel arrives (SEAM.md): no frame context, cull is stock then
		if ( k === null || k === undefined ) return 0;
		FRAMES = typeof k.render_frames === 'function' ? k.render_frames() >>> 2 : 0;

	}

	return FRAMES;

}

function nextStamp() {

	stampCounter = ( stampCounter + 1 ) >>> 0;
	if ( stampCounter === 0 ) stampCounter = 1;
	return stampCounter;

}

/** 3RS-HOOK: first statement of WebGLRenderer.render( scene, camera ); `depth` is renderStateStack.length. */
export function renderBegin( depth ) {

	// frames() and nextStamp() written out: every render runs this, at a page's pace cold (each call is a function to enter)
	const F = FRAMES >= 0 ? FRAMES : frames();
	if ( F === 0 || depth >= MAX_DEPTH ) { latest = - 1; return; }
	const f = F + depth * FRAME_U32;
	stampCounter = ( stampCounter + 1 ) >>> 0;
	if ( stampCounter === 0 ) stampCounter = 1;
	MEM_U32[ f + F_STAMP ] = stampCounter;
	MEM_U32[ f + F_SYNCED ] = 0;
	latest = depth;
	// S7c: a render inside a render ran from user code of the outer one (a hook, a callback, a getter): for the outer
	// render's loops that is user code, whatever site it came from (GL state, matrices and lists may all have moved)
	if ( depth > 0 ) userCode();

}

/**
 * The per-render sync of depth `depth` is about to run (cull's pass): returns the render stamp it must write,
 * 0 if there is no frame context (the caller takes the stock path).
 */
export function renderSync( depth, orderPtr, orderCount, orderStamp, owner ) {

	const F = frames();
	if ( F === 0 || ! ( depth >= 0 && depth < MAX_DEPTH ) ) return 0;
	const U32 = slab.U32, f = F + depth * FRAME_U32;
	if ( U32[ f + F_STAMP ] === 0 || U32[ f + F_SYNCED ] !== 0 || U32[ f + F_STAMP ] !== stampCounter ) {

		U32[ f + F_STAMP ] = nextStamp(); // the stamp was used, or another was issued since: a fresh one

	}

	U32[ f + F_SYNCED ] = 1;
	U32[ f + F_EPOCH ] = userEpoch;
	U32[ f + F_ORDER ] = orderPtr;
	U32[ f + F_COUNT ] = orderCount;
	U32[ f + F_OSTAMP ] = orderStamp >>> 0;
	while ( owners.length <= depth ) owners.push( 0 );
	owners[ depth ] = ownerId( owner );
	latest = depth;
	return U32[ f + F_STAMP ];

}

/** The sync of `depth` no longer holds for this render (its pass went to stock code after it). */
export function renderUnsync( depth ) {

	const F = frames();
	if ( F === 0 || ! ( depth >= 0 && depth < MAX_DEPTH ) ) return;
	slab.U32[ F + depth * FRAME_U32 + F_SYNCED ] = 0;

}

/**
 * The depth whose per-render sync is still the last thing that happened: the stamp last issued is that sync's, no
 * user code ran since (epoch), it was made by `owner` for the order `ord` as it is now (address, count, build
 * stamp). - 1 otherwise. `ord` is orderOf( scene ).
 */
export function renderCurrent( owner, ord ) {

	const d = latest;
	if ( d < 0 ) return - 1;
	const F = frames();
	if ( F === 0 ) return - 1;
	const U32 = slab.U32, f = F + d * FRAME_U32;
	return U32[ f + F_STAMP ] === stampCounter && U32[ f + F_SYNCED ] !== 0 && U32[ f + F_EPOCH ] === userEpoch &&
		owners[ d ] !== 0 && owners[ d ] === ownerId( owner ) && U32[ f + F_ORDER ] === ord.ptr && U32[ f + F_COUNT ] === ord.count && U32[ f + F_OSTAMP ] === ord.stamp >>> 0 ? d : - 1;

}

/** The render stamp issued last (by a render() or a sync, at any depth). */
export function renderStampNow() { return stampCounter; }

/** The frame context of a depth, for tests and readers in JS: { stamp, epoch, synced, order, count } or null. */
export function renderFrame( depth ) {

	const F = frames();
	if ( F === 0 || ! ( depth >= 0 && depth < MAX_DEPTH ) ) return null;
	const U32 = slab.U32, f = F + depth * FRAME_U32;
	return { stamp: U32[ f + F_STAMP ], epoch: U32[ f + F_EPOCH ], synced: U32[ f + F_SYNCED ], order: U32[ f + F_ORDER ], count: U32[ f + F_COUNT ], ostamp: U32[ f + F_OSTAMP ] };

}

/** The render stamp of depth `depth`'s frame context (0: none). */
export function frameStamp( depth ) {

	const F = frames();
	if ( F === 0 || ! ( depth >= 0 && depth < MAX_DEPTH ) ) return 0;
	return slab.U32[ F + depth * FRAME_U32 + F_STAMP ];

}

/** The user epoch depth `depth`'s per-render sync was made under (meaningful while its stamp is current). */
export function frameEpoch( depth ) {

	const F = frames();
	if ( F === 0 || ! ( depth >= 0 && depth < MAX_DEPTH ) ) return - 1;
	return slab.U32[ F + depth * FRAME_U32 + F_EPOCH ] | 0;

}

/** R3: a per-render fact stamped `stamp` holds at `depth` while it was synced at this render and no user code ran since. */
export function renderValid( depth, stamp ) {

	const F = frames();
	if ( F === 0 || ! ( depth >= 0 && depth < MAX_DEPTH ) || stamp === 0 ) return false;
	const U32 = slab.U32, f = F + depth * FRAME_U32;
	return U32[ f + F_STAMP ] === stamp && U32[ f + F_SYNCED ] !== 0 && U32[ f + F_EPOCH ] === userEpoch;

}

// ---- the user epoch -----------------------------------------------------------------------------

/** Bumped whenever three is about to call user code from inside a render (RENDER-SEAM §4, §7.1). */
export let userEpoch = 0;

export function userCode() {

	for ( let i = 0; i < _before.length; i ++ ) _before[ i ]();
	userEpoch = ( userEpoch + 1 ) | 0;

}

/** `fn` runs before user code does (submit: the uniform caches of an open run are brought up to date; cull: LODs not reached yet). */
const _before = [];
export function beforeUserCode( fn ) { _before.push( fn ); }

/**
 * The shadow pass's user code (onBeforeShadow / onAfterShadow, an overridden intersectsFrustum) is not seen by the
 * user epoch on trunk: the shadow organ and mv compare `userEpoch` across renders and would go stock for good if
 * every stock shadow walk bumped it. So the shadow glue bumps this second counter wherever three's own shadow walk
 * takes over (it may then run such code). Readers of per-render facts that the shadow pass could have changed (the
 * submit organ) check both counters.
 */
export let shadowEpoch = 0;

export function shadowCode() {

	shadowEpoch = ( shadowEpoch + 1 ) | 0;

}

// three's own empty defaults, captured when the classes are defined (before user code can patch a prototype)
const _stock = /*@__PURE__*/ ( () => ( {
	MBC: Material.prototype.onBeforeCompile, MCK: Material.prototype.customProgramCacheKey,
	AUC: BufferAttribute.prototype.onUploadCallback, IUC: InterleavedBuffer.prototype.onUploadCallback,
	MBR: Material.prototype.onBeforeRender
} ) )();

/** three's own Material.prototype.onBeforeRender (as it was when the class was defined). */
export function stockMaterialHook() { return _stock.MBR; }

/** three's own Material.prototype.onBeforeCompile and customProgramCacheKey, likewise. */
export function stockCompile() { return _stock.MBC; }
export function stockCacheKey() { return _stock.MCK; }

/** 3RS-HOOK: WebGLRenderer.getProgram( material, ... ) */
export function hookProgram( material ) {

	if ( material.onBeforeCompile !== _stock.MBC || material.customProgramCacheKey !== _stock.MCK ) userCode();

}

/** 3RS-HOOK: WebGLAttributes.createBuffer / updateBuffer( ..., attribute, ... ) */
export function hookUpload( attribute ) {

	const f = attribute.onUploadCallback;
	if ( f !== _stock.AUC && f !== _stock.IUC ) userCode();

}

/** 3RS-HOOK: WebGLTextures.uploadTexture / uploadCubeTexture( ..., texture, ... ) */
export function hookTexture( texture ) {

	if ( texture.onUpdate ) userCode();

}

/** 3RS-HOOK: WebGLProgram onFirstUse (wrapper), before the stock body */
export function hookFirstUse( debug ) {

	if ( debug.checkShaderErrors && typeof debug.onShaderError === 'function' ) userCode();

}

/**
 * 3RS-HOOK: WebGLProgram onFirstUse (wrapper), after the stock body made the program's WebGLUniforms.
 *
 * Every SingleUniform's value cache comes from one allocation site in WebGLUniforms.js (`this.cache = []`). The first
 * boolean stored into a cache that is still young (isOrthographic, receiveShadow: setValueV1i) teaches that site
 * PACKED_ELEMENTS, and every cache made after that starts generic: each matrix upload then stores 16 boxed
 * HeapNumbers (copyArray 0.8 ms a frame instead of 0.2 at 6k draws on the M1). Whether the site is taught depends on
 * GC timing, so pristine three plays the same lottery page by page (3rs/reports/mixed.md). Here the caches of float
 * scalar / vector / matrix uniforms that have not been written yet are swapped for empty PACKED_DOUBLE arrays of this
 * module's own: the same values end up in them, `===` and `.length` behave the same, only the representation is fixed.
 */
export function hookUniforms( uniforms ) {

	const seq = uniforms.seq;

	for ( let i = 0, n = seq.length; i < n; i ++ ) {

		const u = seq[ i ];
		if ( u.seq !== undefined ) hookUniforms( u ); // StructuredUniform
		else if ( u.size === undefined && floatType( u.type ) && Array.isArray( u.cache ) && u.cache.length === 0 ) u.cache = doubleCache();

	}

}

// FLOAT, FLOAT_VEC2..4, FLOAT_MAT2..4: the setters that store numbers only (setValueV1f .. setValueM4)
function floatType( t ) {

	return t === 0x1406 || ( t >= 0x8b50 && t <= 0x8b52 ) || ( t >= 0x8b5a && t <= 0x8b5c );

}

function doubleCache() {

	const c = [ 0.5 ]; // a double literal: PACKED_DOUBLE, which emptying keeps
	c.length = 0;
	return c;

}

// ---- resource spaces ----------------------------------------------------------------------------

/** Geometry space columns (null until geometrySpace() first runs). */
export const G = { space: null, GEN: null, STAMP: null, SPHERE: null, SEEN: null, DRAW: null, FLAGS: null };
/** Material space columns. */
export const M = { space: null, GEN: null, STAMP: null, ID: null, FLAGS: null };

export const MF_VISIBLE = 1, MF_TRANSMISSIVE = 2, MF_TRANSPARENT = 4;
// the submit organ's facts (render.rs MF_*), synced only when MF_FACTS is set
export const MF_FACTS = 8, MF_BACK = 16, MF_DOUBLE = 32, MF_TWO_PASS = 64, MF_HOOK = 128, MF_WIRE = 256, MF_UBO = 512,
	MF_VCOLORS = 1024, MF_TANUSE = 2048, MF_CLASS_SHIFT = 12;
export const GF_FACTS = 1, GF_INDEX = 2, GF_POS = 4, GF_COLOR4 = 8, GF_TANGENT = 16, GF_MORPH = 32, GF_INST = 64;

// render.rs MF_CLASS_SHIFT: 1 Basic 2 Lambert 3 Phong 4 Standard 5 Physical 6 Toon 7 Depth 8 Distance 9 Shader
// 10 RawShader 11 Node 15 other.
function materialClass( m ) {

	if ( m.isNodeMaterial === true ) return 11;
	if ( m.isShaderMaterial === true ) return m.isRawShaderMaterial === true ? 10 : 9;
	if ( m.isMeshStandardMaterial === true ) return m.isMeshPhysicalMaterial === true ? 5 : 4;
	if ( m.isMeshBasicMaterial === true ) return 1;
	if ( m.isMeshLambertMaterial === true ) return 2;
	if ( m.isMeshPhongMaterial === true ) return 3;
	if ( m.isMeshToonMaterial === true ) return 6;
	if ( m.isMeshDepthMaterial === true ) return 7;
	if ( m.isMeshDistanceMaterial === true ) return 8;
	return 15;

}

/** M_FLAGS with the submit organ's facts (what stock reads of the material at each draw). */
export function materialFlags( m ) {

	let f = ( m.visible ? MF_VISIBLE : 0 ) | ( m.transmission > 0.0 ? MF_TRANSMISSIVE : ( m.transparent === true ? MF_TRANSPARENT : 0 ) ) | MF_FACTS;
	const side = m.side;
	if ( side === BackSide ) f |= MF_BACK;
	else if ( side === DoubleSide ) { f |= MF_DOUBLE; if ( m.transparent === true && m.forceSinglePass === false ) f |= MF_TWO_PASS; }
	if ( m.onBeforeRender !== _stock.MBR ) f |= MF_HOOK;
	if ( m.wireframe === true ) f |= MF_WIRE;
	if ( m.uniformsGroups !== undefined ) f |= MF_UBO;
	if ( m.vertexColors === true ) f |= MF_VCOLORS;
	if ( !! m.normalMap || m.anisotropy > 0 ) f |= MF_TANUSE;
	// worked out at every sync, not cached on the material: a symbol property added to every material made three's
	// own draw path about 2% slower on the Mac for the rest of the page (3rs/reports/s5-decline.md)
	return f | ( materialClass( m ) << MF_CLASS_SHIFT );

}

/**
 * G_FLAGS of a geometry, writing its G_DRAW (f64 element index `d`): what renderBufferDirect and setProgram read
 * of it at each draw. A getter there may grow the memory: each value is a number before the live array is named.
 * 0 (not eligible for anything) for an index that is neither null nor an attribute.
 */
export function geometryFacts( g, d ) {

	const a = g.attributes, index = g.index, position = a.position, ma = g.morphAttributes;
	if ( index === undefined ) return 0;
	let f = GF_FACTS;
	const dr = g.drawRange;
	const start = + dr.start, count = + dr.count;
	let ni = - 1, np = - 1;
	if ( index !== null ) { f |= GF_INDEX; ni = + index.count; }
	if ( position !== undefined && position !== null ) { f |= GF_POS; np = + position.count; }
	MEM_F64[ d ] = start; MEM_F64[ d + 1 ] = count; MEM_F64[ d + 2 ] = ni; MEM_F64[ d + 3 ] = np;
	const color = a.color;
	if ( !! color && color.itemSize === 4 ) f |= GF_COLOR4;
	if ( !! a.tangent ) f |= GF_TANGENT;
	if ( ma.position !== undefined || ma.normal !== undefined || ma.color !== undefined ) f |= GF_MORPH;
	if ( g.isInstancedBufferGeometry === true ) f |= GF_INST;
	return f;

}

export function geometrySpace() {

	if ( G.space === null ) {

		const s = slab.space( 'geometry' );
		G.GEN = s.GEN;
		G.STAMP = s.addColumn( 'G_STAMP', Uint32Array, 1 );
		G.SPHERE = s.addColumn( 'G_SPHERE', Float64Array, 4 );
		G.SEEN = s.addColumn( 'G_SEEN', Uint32Array, 1 );
		G.DRAW = s.addColumn( 'G_DRAW', Float64Array, 4 );
		G.FLAGS = s.addColumn( 'G_FLAGS', Uint32Array, 1 );
		// slots may be handed out before a fetched kernel arrives (they are JS-side only); the kernel learns the
		// column ids when it does (SEAM.md: onKernel)
		slab.onKernel( k => { k.render_geometry_cols( G.GEN.id, G.STAMP.id, G.SPHERE.id, G.SEEN.id, G.DRAW.id, G.FLAGS.id ); slab.crossings ++; } );
		G.space = s;

	}

	return G.space;

}

/**
 * 3RS-HOOK: WebGLGeometries, a geometry's buffers were deleted. Its next user calls objects.update again, later in the
 * same render too (a sort function of the user's disposed it: the shadow pass comes after), which registers it anew.
 */
export function unseen( g ) {

	const h = G.space === null ? undefined : G.space.handles.of( g );
	if ( h !== undefined && h.slot !== 0 ) MEM_U32[ G.SEEN.at( h.slot ) ] = 0;

}

export function materialSpace() {

	if ( M.space === null ) {

		const s = slab.space( 'material', ( m, slot ) => { MEM_U32[ M.ID.at( slot ) ] = m.id; } );
		M.GEN = s.GEN;
		M.STAMP = s.addColumn( 'M_STAMP', Uint32Array, 1 );
		M.ID = s.addColumn( 'M_ID', Uint32Array, 1 );
		M.FLAGS = s.addColumn( 'M_FLAGS', Uint32Array, 1 );
		slab.onKernel( k => { k.render_material_cols( M.GEN.id, M.STAMP.id, M.ID.id, M.FLAGS.id ); slab.crossings ++; } );
		M.space = s;

	}

	return M.space;

}

// ---- the DrawItem table (RENDER-SEAM §5, stage S2) ---------------------------------------------------
// One per three WebGLRenderList object (`list[ kDrawItems ]`, made by the cull glue on the first render it
// handles for that list; nested renders use other list objects, so they get their own tables), and one per
// shadow (light, viewport) pass (`shadowDrawItems`, made on first use; adopted by shadow at S3). Rust:
// render::DrawItems, the same header.
//
//   header  a 96-byte block (address stable for the table's life; this.h):
//     u32 cap, n (rows written), nk (rows [0, nk) written by the cull kernel), stamp (render stamp the table was
//     built at; 0 not valid), epoch (user epoch when it was finished), depth, len[3] (items per list = perm
//     segment lengths), flags (DI_LIVE rows complete, DI_PERM perm is final), then 14 column addresses
//   columns one SoA block of 62 bytes per row, grown by doubling (copied), shrunk when a 128-render window
//     never used a quarter of it; both blocks belong to the owner (slab.mallocFor: freed when it is collected).
//
//   column  type  content                                                     written by
//   GO      f64   groupOrder                                                  cull kernel; cull glue (stock rows)
//   RO      f64   renderOrder                                                 same
//   Z       f64   z, sign flipped for a reversed depth buffer (as push)      same
//   OSLOT   u32   object slot (0xffffffff: an object without one)            same
//   OPOS    u32   position in the scene order (0xffffffff: none known)       same
//   GEO     u32   geometry slot (0: resolve from the side array)             same
//   MAT     u32   material slot (0: resolve from the side array)             same
//   GROUP   i32   index into geometry.groups, -1 none                        same
//   OID     u32   object.id                                                   same
//   PERM    u32   rows in draw order: list 0 at [0, len0), 1, then 2        kernel sort; glue after a JS sort
//   LF      u8    list in bits 0-1 (LF_LIST: 0 opaque, 1 transmissive, 2 transparent, 3 not an item), and flags:
//                 FL_ESC (built by stock code: this.side[ row ] is its RenderItem), FL_TWO_PASS (MF_TWO_PASS, S5),
//                 FL_STOCKPOS (kernel entry decided by stock code), FL_UPDATE (kernel: first user of its geometry)
//                                                                               kernel; glue
//   VAR     u8    materialVariant                                             same as GO
//   GS, GC  u32   a group's start and count (wholeNumber), where GROUP >= 0 and GEO is not 0        cull kernel; submit's resync
//
// Rows are entries, not draw order: the kernel writes one per entry of its walk (items, and entries that are not
// items), the glue appends a row for each item stock code built. PERM is the order. SCAFFOLD (§9 item 9): the
// side array holds RenderItems because three still builds them; it becomes object / geometry / material / group.

export const LF_LIST = 3, LIST_NONE = 3;
export const FL_ESC = 4, FL_TWO_PASS = 8, FL_STOCKPOS = 16, FL_UPDATE = 32;
export const DI_LIVE = 1, DI_PERM = 2;
export const NO_SLOT = 0xffffffff;
/** The row a RenderItem was given in its list's table this render (set on every item of a table that is built). */
export const kRow = Symbol( '3rs_row' );
export const kDrawItems = Symbol( '3rs_drawItems' );
const shadowItems = /*@__PURE__*/ stamps(); // LightShadow -> its tables, by viewport: freed with it, so not for a copy of it (stamp.js)

const H_BYTES = 96, ROW_BYTES = 62, MIN_ROWS = 64, WINDOW = 128;
const H_CAP = 0, H_N = 1, H_NK = 2, H_STAMP = 3, H_EPOCH = 4, H_DEPTH = 5, H_LEN = 6, H_FLAGS = 9, H_COLS = 10;

/** A group's start or count as GS and GC hold it: Infinity is 2^32 - 1, what no draw call takes is 2^32 - 2 (three draws such a group). */
export function wholeNumber( x ) { return x === Infinity ? 0xffffffff : ( x >= 0 && x < 0xfffffffe && Math.floor( x ) === x ? x : 0xfffffffe ); }

export class DrawItems {

	constructor( owner ) {

		this.owner = owner;
		this.h = 0; // header byte address
		this.block = 0;
		this.cap = 0;
		this.n = 0;
		this.nk = 0; // rows [ 0, nk ) are the cull kernel's
		this.len = [ 0, 0, 0 ];
		this.live = false; // rows complete for this render
		this.perm = false; // PERM final
		this.side = [];
		this.peak = 0; this.renders = 0;
		this.stamp = 0; this.depth = 0; // as in the header, for readers in JS
		// the submit organ's: sync its facts at the next render (cull reads it; set by the organ only for a render in
		// which it will plan a list of this table: off, declined or never called, cull syncs none), the stamp they
		// were synced at, the user epoch they were last re-synced under (submit), and its per-list decline state
		this.facts = false; this.factsAt = 0; this.factsEpoch = 0; this.factsShadow = 0; this.sub = null;
		this.fAt = [ 0, 0, 0 ]; this.fEp = [ 0, 0, 0 ]; this.fSh = [ 0, 0, 0 ]; this.fRow = [ 0, 0, 0 ]; // per list: the replay's own re-reads (resync)
		// element indices of the columns (F64 for GO, RO, Z; U32 / I32; byte address for LF, VAR)
		this.GO = 0; this.RO = 0; this.Z = 0; this.OSLOT = 0; this.OPOS = 0; this.GEO = 0; this.MAT = 0; this.GROUP = 0;
		this.OID = 0; this.PERM = 0; this.LF = 0; this.VAR = 0; this.GS = 0; this.GC = 0;

	}

	/** Starts a render's table: no rows, not valid. Applies the shrink policy. False if there is no header (memory full). */
	begin() {

		if ( this.h === 0 ) {

			try { this.h = slab.mallocFor( this.owner, H_BYTES ); } catch ( e ) { if ( e instanceof slab.OutOfMemory ) return false; throw e; }

		}

		if ( this.n > this.peak ) this.peak = this.n;
		if ( ++ this.renders >= WINDOW ) {

			// a quarter of the rows unused for a whole window: give the rest back (memory stays the slab's)
			const want = Math.max( MIN_ROWS, this.peak * 2 );
			if ( this.cap >= 4 * want ) { this.n = 0; let c = MIN_ROWS; while ( c < want ) c *= 2; this.resize( c ); }
			this.peak = 0; this.renders = 0;

		}

		this.n = 0; this.nk = 0; this.live = false; this.perm = false; this.stamp = 0;
		this.len[ 0 ] = this.len[ 1 ] = this.len[ 2 ] = 0;
		const U32 = slab.U32, h = this.h >>> 2;
		U32[ h + H_N ] = 0; U32[ h + H_NK ] = 0; U32[ h + H_STAMP ] = 0; U32[ h + H_FLAGS ] = 0;
		return true;

	}

	/** Not valid for the render under way (the visibility pass went to stock code). */
	drop() {

		this.live = false; this.perm = false; this.stamp = 0;
		if ( this.h !== 0 ) { const U32 = slab.U32, h = this.h >>> 2; U32[ h + H_STAMP ] = 0; U32[ h + H_FLAGS ] = 0; }

	}

	/** Room for `rows` rows, keeping the first this.n. False if the memory is full. */
	reserve( rows ) {

		if ( rows <= this.cap ) return true;
		let cap = Math.max( MIN_ROWS, this.cap * 2 );
		while ( cap < rows ) cap *= 2;
		return this.resize( cap );

	}

	resize( cap ) {

		let b;
		try { b = slab.mallocFor( this.owner, cap * ROW_BYTES ); } catch ( e ) { if ( e instanceof slab.OutOfMemory ) return false; throw e; }

		const o = this.block, oc = this.cap, n = this.n, U8 = slab.U8;

		if ( o !== 0 ) {

			// columns of 8, 4 and 1 bytes: f64 x3, u32 x9 (PERM included: unshift may grow a finished table), u8 x2
			for ( let c = 0; c < 3; c ++ ) U8.copyWithin( b + c * 8 * cap, o + c * 8 * oc, o + c * 8 * oc + n * 8 );
			for ( let c = 0; c < 9; c ++ ) U8.copyWithin( b + 24 * cap + c * 4 * cap, o + 24 * oc + c * 4 * oc, o + 24 * oc + c * 4 * oc + n * 4 );
			for ( let c = 0; c < 2; c ++ ) U8.copyWithin( b + 60 * cap + c * cap, o + 60 * oc + c * oc, o + 60 * oc + c * oc + n );
			slab.free( o );

		}

		this.block = b; this.cap = cap;
		this.GO = b >>> 3; this.RO = this.GO + cap; this.Z = this.RO + cap;
		const u = ( b + 24 * cap ) >>> 2;
		this.OSLOT = u; this.OPOS = u + cap; this.GEO = u + 2 * cap; this.MAT = u + 3 * cap; this.GROUP = u + 4 * cap;
		this.OID = u + 5 * cap; this.PERM = u + 6 * cap; this.GS = u + 7 * cap; this.GC = u + 8 * cap;
		this.LF = b + 60 * cap; this.VAR = this.LF + cap;

		const U32 = slab.U32, h = this.h >>> 2;
		U32[ h + H_CAP ] = cap;
		U32[ h + H_COLS ] = b; U32[ h + H_COLS + 1 ] = b + 8 * cap; U32[ h + H_COLS + 2 ] = b + 16 * cap;
		for ( let c = 0; c < 7; c ++ ) U32[ h + H_COLS + 3 + c ] = b + 24 * cap + c * 4 * cap;
		U32[ h + H_COLS + 10 ] = this.LF; U32[ h + H_COLS + 11 ] = this.VAR; U32[ h + H_COLS + 12 ] = this.GS << 2; U32[ h + H_COLS + 13 ] = this.GC << 2;
		return true;

	}

	/** The rows the kernel wrote (it keeps the header's n; the glue mirrors it). */
	kernelRows() { const U32 = slab.U32, h = this.h >>> 2; this.n = U32[ h + H_N ]; this.nk = U32[ h + H_NK ]; }

	/**
	 * A row for a RenderItem built by stock code (FL_ESC), list 0, 1 or 2; `opos` its scene-order position or
	 * NO_SLOT. False if the memory is full (the table is then not valid for this render).
	 */
	addStock( item, list, opos ) {

		if ( this.addRow( item, list, opos ) === false ) return false;
		item[ kRow ] = this.n - 1;
		return true;

	}

	/** The same, the item left as it is (WebGPURenderer's: no kRow on them). */
	addRow( item, list, opos ) {

		const r = this.n;
		if ( r >= this.cap && this.reserve( r + 1 ) === false ) return false;
		const F64 = slab.F64, U32 = slab.U32, I32 = slab.I32, U8 = slab.U8;
		const object = item.object, geometry = item.geometry, group = item.group;
		const slot = object[ kI ];
		F64[ this.GO + r ] = item.groupOrder; F64[ this.RO + r ] = item.renderOrder; F64[ this.Z + r ] = item.z;
		U32[ this.OSLOT + r ] = slot === undefined ? NO_SLOT : slot;
		U32[ this.OPOS + r ] = opos;
		U32[ this.GEO + r ] = 0; U32[ this.MAT + r ] = 0;
		I32[ this.GROUP + r ] = group === null ? - 1 : ( geometry !== null && typeof geometry === 'object' && Array.isArray( geometry.groups ) ? geometry.groups.indexOf( group ) : - 1 );
		U32[ this.OID + r ] = item.id;
		U8[ this.LF + r ] = list | FL_ESC; U8[ this.VAR + r ] = item.materialVariant;
		const side = this.side;
		while ( side.length < r ) side.push( undefined ); // dense
		side[ r ] = item;
		this.n = r + 1;
		return true;

	}

	/** PERM from the lists as they are (after a JS sort, or unsorted): each item's row, list by list. */
	permFrom( opaque, transmissive, transparent ) {

		const U32 = slab.U32, n = this.n;
		let j = this.PERM;
		const lists = [ opaque, transmissive, transparent ];
		if ( opaque.length + transmissive.length + transparent.length > this.cap ) { this.drop(); return false; } // a sort function of the user's put more in

		for ( let l = 0; l < 3; l ++ ) {

			const items = lists[ l ];
			for ( let i = 0, il = items.length; i < il; i ++ ) {

				const r = items[ i ][ kRow ];
				if ( ! ( r < n ) ) { this.drop(); return false; } // an item this table never saw: not valid
				U32[ j ++ ] = r;

			}

			this.len[ l ] = items.length;

		}

		this.perm = true;
		this.publish();
		return true;

	}

	/** An item was put at the front of list `l` after PERM was final (background.addToRenderList). */
	unshifted( l, item ) {

		if ( this.perm === false ) return;
		if ( this.addStock( item, l, NO_SLOT ) === false ) { this.drop(); return; }
		const U32 = slab.U32, len = this.len;
		const at = this.PERM + ( l > 0 ? len[ 0 ] : 0 ) + ( l > 1 ? len[ 1 ] : 0 ), end = this.PERM + len[ 0 ] + len[ 1 ] + len[ 2 ];
		U32.copyWithin( at + 1, at, end );
		U32[ at ] = this.n - 1;
		len[ l ] ++;
		this.publish();

	}

	/** Writes the header: rows complete (and PERM if final) for render `stamp` at `depth`. */
	finish( stamp, depth ) {

		this.live = true; this.stamp = stamp; this.depth = depth;
		const U32 = slab.U32, h = this.h >>> 2;
		U32[ h + H_STAMP ] = stamp; U32[ h + H_DEPTH ] = depth; U32[ h + H_EPOCH ] = userEpoch;
		this.publish();

	}

	publish() {

		const U32 = slab.U32, h = this.h >>> 2;
		U32[ h + H_N ] = this.n;
		U32[ h + H_LEN ] = this.len[ 0 ]; U32[ h + H_LEN + 1 ] = this.len[ 1 ]; U32[ h + H_LEN + 2 ] = this.len[ 2 ];
		U32[ h + H_FLAGS ] = ( this.live ? DI_LIVE : 0 ) | ( this.perm ? DI_PERM : 0 );

	}

}

/** The DrawItem table of a render list, if it is complete for the render under way; else null. */
export function drawItemsOf( list ) {

	const t = list[ kDrawItems ];
	return t !== undefined && t.live === true ? t : null;

}

/** The table of a shadow (light, viewport) pass (`shadow` is the LightShadow), made on first use. Not used before S3. */
export function shadowDrawItems( shadow, viewport ) {

	let a = shadowItems.of( shadow );
	if ( a === undefined ) { a = []; if ( shadowItems.put( shadow, a ) === false ) return new DrawItems( shadow ); }
	let t = a[ viewport ];
	if ( t === undefined ) t = a[ viewport ] = new DrawItems( shadow );
	return t;

}
