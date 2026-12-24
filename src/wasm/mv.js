import { kI, kF, kSlot, kForeign, kMatrixWorld, XF_WORLD, HANDED_WORLD, slab, organOff, MEM_U8, MEM_F64, kMV, kNM } from './slab.js';
import { Material } from '../materials/Material.js';
import { Matrix4 } from '../math/Matrix4.js';
import { Matrix3 } from '../math/Matrix3.js';
import { userEpoch, userCode } from './render.js';

// 3rs organ "mv": the per-object matrix math of the draw loop, one wasm call per run of render items
// (kernel: 3rs/kernel/src/mv.rs).
//
// Stock, per object per pass (WebGLRenderer.renderObject, WebGLShadowMap.renderObject):
//   object.modelViewMatrix.multiplyMatrices( camera.matrixWorldInverse, object.matrixWorld );
//   object.normalMatrix.getNormalMatrix( object.modelViewMatrix );        (main passes only)
// Here: the kernel computes both for a whole *run* of render items ahead of their draws, into a scratch
// block; when the draw loop reaches an item it copies that item's 25 numbers into the object's two
// matrices (mvPublish) at the exact point where stock would have done the multiply. Nothing is visible
// in an object's public fields before stock would have put it there. modelViewMatrix / normalMatrix
// themselves are stock: plain Matrix4 / Matrix3 with plain-array elements (see 3rs/reports/mv.md for
// why they are not views onto linear memory).
//
// A run is a stretch of a render list in which three calls no user code between the items: it ends
// at the first item whose object has its own onBeforeRender / onAfterRender (or, in the shadow pass,
// onBeforeShadow / onAfterShadow), whose material has its own onBeforeRender, or whose world matrix
// the kernel cannot read from the slab (not slab-backed, replaced, or handed out to user code and
// since written). That item takes the stock per-object path, and the next run is computed after
// its hooks have run, so whatever a hook moved (itself, other objects, the camera) is picked up.
//
// three can also call user code from INSIDE a draw (onBeforeCompile, customProgramCacheKey,
// texture.onUpdate, attribute.onUploadCallback). Those sites are the render seam's top-line hooks
// (src/wasm/render.js), which bump its user epoch, read here as `mvEpoch`; the draw loops notice, drop
// what was computed ahead and start a new run at the next item.
//
// Switch (contract §3): globalThis.__3RS = { off: true } or { off: [ 'mv' ] } (both passes),
// { off: [ 'mv-main' ] } / { off: [ 'mv-shadow' ] } (one of them). Read at every render list, so one
// page can run A/B. The main passes are additionally OFF unless globalThis.__3RS.mvMain === true (see mvOff).
//
// ---- modelViewMatrix / normalMatrix as mirrors (RENDER-SEAM S4, the matrixWorld pattern) ----
// On a slab-backed Object3D the two public matrices are accessors on the prototype (Object3D.js), backed by a
// Matrix4 / Matrix3 made in the constructor as stock makes them (kMV / kNM; made lazily at the first draw they cost the
// M1's shadow pass 1.2 ms a frame at 10k casters, 3rs/reports/s4-shadow-cost.md) and by the object column `mv`. Which of the two holds the current value is said by the slot's state byte
// (Meta.mv, the slot's flags address + 3; zeroed with the slot):
//
//   S_HMV / S_HNM  user code has read modelViewMatrix / normalMatrix: it holds the Matrix from now on, and every
//                  draw a kernel computed copies the value into it at the stock moment (handed out for good)
//   S_CMV / S_CNM  the column holds the current value and the Matrix is stale (never set while handed out)
//
// Writers: three's own JS math writes the Matrix (mvW / nmW clear the C bit first); a kernel (a main-pass run,
// the shadow walk) writes the column AHEAD of the draws, but only where the C bit is clear, so the public value
// is untouched until the draw loop publishes the item at the moment stock would have computed it (a main-pass run
// sets the C bit, or copies into a handed-out Matrix; the shadow pass always copies, see mvPublishShadowAt). Where the C bit was set the kernel writes the run's scratch instead
// (ALT) and publication copies that into the Matrix. Code three runs inside an earlier draw
// (onBeforeCompile, upload callbacks, ...) therefore never sees a value from its future.
// Readers: user code through the accessors (mvHand / nmHand: fill the Matrix from the column if the C bit is set,
// then hand out); three's own upload in setProgram through mvR / nmR (fill, clear the C bit, no hand-out).
// Objects without a slot (matrix organ off) keep stock's own data properties; mvW / mvR answer those.
//
//   column `mv`  f64 x25 per Object3D slot: modelView (16, column-major), normal matrix (9)
//                writes: kernel (mv_update)   reads: accessors, mvR / nmR, publication
//                registered on the first kernel write (mvColumn), never on import or construction: a page whose
//                draws are all computed by three's JS never has it. 200 bytes per slot (block-allocated).
//
// Scratch owned by this organ (slab.alloc, never moves), per position of the current run (CHUNK entries, default 128):
//
//   LIST   u32      slot of the item's object; bit 31 (ALT) set by the kernel if it wrote OUT, not the column
//   OUT    f64 x25  modelView (16) and normal matrix (9) of the ALT items  writes: kernel   reads: glue (mvPublish)
//   OUT32  f32 x25  every item's numbers rounded to f32 (what gl.uniformMatrix*fv receives); only written
//                   while mvEmitF32( true )                             writes: kernel   reads: the submit organ
//   CAM    f64 x16  camera.matrixWorldInverse of the run                writes: glue     reads: kernel
// World matrices are read by the kernel straight from the seam's slab ( crate::world( slot ) ).

// Nothing here runs on import (bundle rules, SEAM.md): the scratch is allocated, the kernel told where it is and the
// configuration read on the first mvOff() call, which every draw loop makes before anything else of this module.
let ex = null, ready = false, inited = false;

// Longest run handed to the kernel in one call: __3RS.mvChunk (read once), default 128.
// Finding a run means reading every item's object, layers and material, which the draw loop is about to
// read again. With runs of ~128 items the second read finds them in the CPU cache and the pre-pass is nearly
// free; with one run per 10k-item list every object is swept twice, and render() measured 4-6% SLOWER than
// stock (3rs/bench/results/mv-chunk-calibration.txt). So: ceil( items / 128 ) crossings per list, not one.
let CHUNK = 128;
let bLIST = 0, bOUT = 0, bOUT32 = 0, bCAM = 0, LIST = 0, OUT = 0, CAM = 0, LIST_END = 0;

// The arrays over wasm memory are replaced when it grows (any allocation, any `new Object3D`): be told.
let F64 = null, U32 = null, U8 = null;

export const mvStats = { crossings: 0, batched: 0, runs: 0, resumes: 0 };

function init() {

	inited = true;
	ex = slab.kernel;
	ready = ex !== null; // always true: init() runs only once slab.kernel is there
	if ( ready === false ) return;

	const CFG = globalThis.__3RS || {};
	CHUNK = Math.max( 1, Math.min( 1 << 16, CFG.mvChunk | 0 || 128 ) );
	MV_SHADOW_CAP = CHUNK;
	flagF32 = CFG.mvF32 === true ? 2 : 0;
	if ( globalThis.__3RS !== undefined && globalThis.__3RS !== null ) globalThis.__3RS.mvStats = mvStats; // test / bench hook: only when the page set __3RS up

	bLIST = slab.alloc( CHUNK * 4 ); bOUT = slab.alloc( CHUNK * 200 );
	bOUT32 = slab.alloc( CHUNK * 100 ); bCAM = slab.alloc( 128 );
	LIST = bLIST >>> 2; OUT = bOUT >>> 3; CAM = bCAM >>> 3; next = 0;
	LIST_END = LIST + CHUNK;
	mvScratch.list = bLIST; mvScratch.out = bOUT; mvScratch.out32 = bOUT32; mvScratch.cam = bCAM; mvScratch.capacity = CHUNK;

	ex.mv_init( bCAM, bOUT, bOUT32 );

	F64 = slab.F64; U32 = slab.U32; U8 = slab.U8;
	slab.onGrow( () => {

		F64 = slab.F64; U32 = slab.U32; U8 = slab.U8;

	} );

}

// ---- the accessors (RENDER-SEAM S4) ----------------------------------------------------------

export { kMV, kNM };
const S_HMV = 1, S_HNM = 2, S_CMV = 4, S_CNM = 8;
const ALT = 0x80000000;

let MVCOL = null; // the object column `mv`, once a kernel writer has asked for it

/** Registers the column `mv` with the kernel (first kernel write of a run or walk; the kernel is there). */
export function mvColumn() {

	if ( MVCOL === null ) {

		MVCOL = slab.addColumn( 'mv', Float64Array, 25 ); // may grow the memory: callers read their arrays after this
		slab.kernel.mv_column( MVCOL.id );

	}

	return MVCOL;

}

function out16( e, b ) {

	const F = MEM_F64;
	e[ 0 ] = F[ b ]; e[ 1 ] = F[ b + 1 ]; e[ 2 ] = F[ b + 2 ]; e[ 3 ] = F[ b + 3 ];
	e[ 4 ] = F[ b + 4 ]; e[ 5 ] = F[ b + 5 ]; e[ 6 ] = F[ b + 6 ]; e[ 7 ] = F[ b + 7 ];
	e[ 8 ] = F[ b + 8 ]; e[ 9 ] = F[ b + 9 ]; e[ 10 ] = F[ b + 10 ]; e[ 11 ] = F[ b + 11 ];
	e[ 12 ] = F[ b + 12 ]; e[ 13 ] = F[ b + 13 ]; e[ 14 ] = F[ b + 14 ]; e[ 15 ] = F[ b + 15 ];

}

function out9( e, b ) {

	const F = MEM_F64;
	e[ 0 ] = F[ b ]; e[ 1 ] = F[ b + 1 ]; e[ 2 ] = F[ b + 2 ];
	e[ 3 ] = F[ b + 3 ]; e[ 4 ] = F[ b + 4 ]; e[ 5 ] = F[ b + 5 ];
	e[ 6 ] = F[ b + 6 ]; e[ 7 ] = F[ b + 7 ]; e[ 8 ] = F[ b + 8 ];

}

// Both are made together, so that `o[ kMV ] !== null` implies `o[ kNM ] !== null` (the renderer reads `object[ kNM ]`
// right after mvBoth / mvSync, which make only what is missing through kMV).
// A slot handle mirrors both (h.mv / h.nm, slab.js allocSlot): mvBoth / mvSync read them from there.
// `undefined`: not an object of this three.js (a plugin's own copy, of 3rs or of any release): its public matrices are the ones.
function newMV( o ) { if ( o[ kNM ] === null ) o[ kNM ] = new Matrix3(); const m = o[ kMV ] = new Matrix4(); handleMirrors( o ); return m; }
function newNM( o ) { if ( o[ kMV ] === null ) o[ kMV ] = new Matrix4(); const m = o[ kNM ] = new Matrix3(); handleMirrors( o ); return m; }
function handleMirrors( o ) { const h = o[ kSlot ]; if ( h !== undefined ) { h.mv = o[ kMV ]; h.nm = o[ kNM ]; } }

/** `object.modelViewMatrix` of a slab-backed object (the accessor): from now on user code holds the Matrix4. */
export function mvHand( o ) {

	const m = o[ kMV ] || newMV( o ), f = o[ kF ], s = MEM_U8[ f + 3 ];

	if ( ( s & S_HMV ) === 0 ) {

		if ( ( s & S_CMV ) !== 0 ) out16( m.elements, MVCOL.at( o[ kI ] ) );
		MEM_U8[ f + 3 ] = ( s & ~ S_CMV ) | S_HMV;

	}

	return m;

}

/** `object.normalMatrix` of a slab-backed object (the accessor). */
export function nmHand( o ) {

	const m = o[ kNM ] || newNM( o ), f = o[ kF ], s = MEM_U8[ f + 3 ];

	if ( ( s & S_HNM ) === 0 ) {

		if ( ( s & S_CNM ) !== 0 ) out9( m.elements, MVCOL.at( o[ kI ] ) + 16 );
		MEM_U8[ f + 3 ] = ( s & ~ S_CNM ) | S_HNM;

	}

	return m;

}

/** The modelViewMatrix three's own code is about to overwrite whole (multiplyMatrices): no hand-out. */
export function mvW( o ) {

	const f = o[ kF ];
	if ( f === undefined ) return o.modelViewMatrix;
	const s = MEM_U8[ f + 3 ];
	if ( ( s & S_CMV ) !== 0 ) MEM_U8[ f + 3 ] = s & ~ S_CMV;
	return o[ kMV ] || newMV( o );

}

/** The normalMatrix three's own code is about to overwrite whole (getNormalMatrix): no hand-out. */
export function nmW( o ) {

	const f = o[ kF ];
	if ( f === undefined ) return o.normalMatrix;
	const s = MEM_U8[ f + 3 ];
	if ( ( s & S_CNM ) !== 0 ) MEM_U8[ f + 3 ] = s & ~ S_CNM;
	return o[ kNM ] || newNM( o );

}

/** The modelViewMatrix three's own code reads (the uniform upload): current, no hand-out. */
export function mvR( o ) {

	const f = o[ kF ];
	if ( f === undefined ) return o.modelViewMatrix;
	const m = o[ kMV ] || newMV( o ), s = MEM_U8[ f + 3 ];

	if ( ( s & S_CMV ) !== 0 ) {

		out16( m.elements, MVCOL.at( o[ kI ] ) );
		MEM_U8[ f + 3 ] = s & ~ S_CMV;

	}

	return m;

}

/** The normalMatrix three's own code reads: current, no hand-out. */
export function nmR( o ) {

	const f = o[ kF ];
	if ( f === undefined ) return o.normalMatrix;
	const m = o[ kNM ] || newNM( o ), s = MEM_U8[ f + 3 ];

	if ( ( s & S_CNM ) !== 0 ) {

		out9( m.elements, MVCOL.at( o[ kI ] ) + 16 );
		MEM_U8[ f + 3 ] = s & ~ S_CNM;

	}

	return m;

}

/**
 * The draw loop's JS path (WebGLRenderer.renderObject): both matrices are about to be overwritten whole by three's own
 * math. Clears both column bits with one state read and returns the modelViewMatrix; the normalMatrix is then
 * nmOf( object ) (made with it). No hand-out. Objects without a slot carry their own matrices under kMV / kNM too.
 * (Measured, s4pair: a module `let` for the second matrix, or the `f === undefined` early return with the own
 * properties, cost the JS path some 7 to 15 % per draw against reading the two properties.)
 */
export function mvBoth( o ) {

	const h = o[ kSlot ]; // one load from the object (a draw loop sees many classes); the rest from the handle
	if ( h === undefined ) return o[ kMV ] || o.modelViewMatrix;
	const f = h.f, s = MEM_U8[ f + 3 ];
	if ( ( s & ( S_CMV | S_CNM ) ) !== 0 ) MEM_U8[ f + 3 ] = s & ~ ( S_CMV | S_CNM );
	return h.mv || newMV( o );

}

/**
 * setProgram's upload of both: brings the two matrices up to date (from the column where a kernel published the last
 * value) and returns the modelViewMatrix; the normalMatrix is then nmOf( object ). No hand-out. The column copy is
 * out of line so that the usual case (nothing published since three's own math, or already synced) stays small.
 * `nm === false`: the program has no normalMatrix uniform (the shadow pass's depth / distance materials), so the
 * normal matrix is left where it is current (render seam S5: after a FAST draw it is the column, and the shadow
 * pass's publication by copy clears only S_CMV; syncing it there cost a column read per caster).
 */
export function mvSync( o, nm ) {

	const h = o[ kSlot ];
	if ( h === undefined ) return o[ kMV ] || o.modelViewMatrix;
	const f = h.f, s = MEM_U8[ f + 3 ];
	if ( ( s & ( nm === false ? S_CMV : S_CMV | S_CNM ) ) !== 0 ) syncSlow( o, f, s, nm !== false );
	return h.mv || newMV( o );

}

/** The normalMatrix that goes with what mvBoth / mvSync returned: `object[ kNM ]`, or the public one of another copy's object. */
export function nmOf( o ) { return o[ kNM ] || o.normalMatrix; }

function syncSlow( o, f, s, nm ) {

	const b = MVCOL.at( o[ kI ] );
	if ( ( s & S_CMV ) !== 0 ) out16( ( o[ kMV ] || newMV( o ) ).elements, b );
	if ( nm && ( s & S_CNM ) !== 0 ) out9( ( o[ kNM ] || newNM( o ) ).elements, b + 16 );
	MEM_U8[ f + 3 ] = s & ~ ( nm ? S_CMV | S_CNM : S_CMV );

}

/**
 * A kernel computed this object's modelView and normal matrix into its column (a main-pass run): publish them at the
 * stock moment. Sets the C bits, or copies into a matrix user code holds.
 */
function publishColumn( o ) {

	const f = o[ kF ];
	let s = MEM_U8[ f + 3 ];

	if ( ( s & S_HMV ) === 0 ) s |= S_CMV; else out16( o[ kMV ].elements, MVCOL.at( o[ kI ] ) );

	if ( ( s & S_HNM ) === 0 ) s |= S_CNM; else out9( o[ kNM ].elements, MVCOL.at( o[ kI ] ) + 16 );

	MEM_U8[ f + 3 ] = s;

}

/** As publishColumn, for an item the kernel wrote to scratch at F64 index `b` (its column was current then). */
function publishCopy( o, b ) {

	out16( mvW( o ).elements, b );
	out9( nmW( o ).elements, b + 16 );

}

/**
 * The shadow walk's publication (src/wasm/shadow.js): a copy into the Matrix4 from the walk's own block (F64 index
 * `b`). The shadow pass publishes by copy, not by the column bit: every published caster is uploaded at once, so the
 * copy is work setProgram would do anyway (mvSync's slow path), and done here it keeps setProgram's mvSync on its small
 * path (measured on the M1, 3rs/reports/s4-shadow-cost.md). Exact: this is the stock moment.
 */
export function mvPublishShadowAt( o, b ) {

	out16( mvW( o ).elements, b );

}

/**
 * The submit organ's publication of a FAST draw (src/wasm/submit.js) where the kernel flagged a copy (B_PUB: user code
 * holds a matrix, or the column was busy with another value): its 25 numbers are at F64 index `b` (the plan's
 * publication block). A held Matrix gets the copy; otherwise the column does, and its C bit is set. The usual case
 * (the kernel wrote the column, or it already held these bits) is the glue setting both C bits: `S_CMV | S_CNM`.
 */
export function mvPublishFast( o, b ) {

	const f = o[ kF ], c = mvColumn().at( o[ kI ] );
	let s = MEM_U8[ f + 3 ];
	if ( ( s & S_HMV ) !== 0 ) out16( o[ kMV ].elements, b ); else { MEM_F64.copyWithin( c, b, b + 16 ); s |= S_CMV; }
	if ( ( s & S_HNM ) !== 0 ) out9( o[ kNM ].elements, b + 16 ); else { MEM_F64.copyWithin( c + 16, b + 16, b + 25 ); s |= S_CNM; }
	MEM_U8[ f + 3 ] = s;

}

/** The two C bits (the column holds both current matrices): the usual publication of a FAST draw. */
export const MV_CURRENT = S_CMV | S_CNM;

// ---- for the submit organ ---------------------------------------------------------------------
// While on, every kernel call also writes OUT32: position k of the run just computed is
// slab.F32[ ( mvScratch.out32 >>> 2 ) + k * 25 .. + 25 ), modelView (16) then normal matrix (9, main passes only),
// each the f64 result rounded as a Float32Array store rounds it. Valid until the next mvRun / mvShadowFlush.

let flagF32 = 0;
/** Byte addresses of the scratch; filled on first use (all 0 until a draw loop has asked mvOff()). */
export const mvScratch = { list: 0, out: 0, out32: 0, cam: 0, stride: 25, capacity: 0 };
export function mvEmitF32( on ) {

	flagF32 = on === true ? 2 : 0;

}

// Can the kernel read this object's world matrix from the slab? Not if it is not slab-backed or was replaced
// ( kForeign ), and not if user code holds the Matrix4 and it no longer says what the slab says (stock reads the
// Matrix4, whatever was written into it).
function slabWorld( object ) {

	if ( object[ kForeign ] !== false ) return false;
	if ( ( U8[ object[ kF ] + 1 ] & HANDED_WORLD ) === 0 ) return true; // HANDED_WORLD: user code holds the world Matrix4

	const e = object[ kMatrixWorld ].elements, b = object[ kSlot ].x + XF_WORLD;

	return Object.is( e[ 0 ], F64[ b ] ) && Object.is( e[ 1 ], F64[ b + 1 ] ) && Object.is( e[ 2 ], F64[ b + 2 ] ) && Object.is( e[ 3 ], F64[ b + 3 ] ) &&
		Object.is( e[ 4 ], F64[ b + 4 ] ) && Object.is( e[ 5 ], F64[ b + 5 ] ) && Object.is( e[ 6 ], F64[ b + 6 ] ) && Object.is( e[ 7 ], F64[ b + 7 ] ) &&
		Object.is( e[ 8 ], F64[ b + 8 ] ) && Object.is( e[ 9 ], F64[ b + 9 ] ) && Object.is( e[ 10 ], F64[ b + 10 ] ) && Object.is( e[ 11 ], F64[ b + 11 ] ) &&
		Object.is( e[ 12 ], F64[ b + 12 ] ) && Object.is( e[ 13 ], F64[ b + 13 ] ) && Object.is( e[ 14 ], F64[ b + 14 ] ) && Object.is( e[ 15 ], F64[ b + 15 ] );

}

// ---- switch -----------------------------------------------------------------------------------

let disabled = false;

/** Is the named organ ('mv-main', 'mv-shadow') switched off? Called once per render list, not per object. */
export function mvOff( name ) {

	if ( inited === false ) {

		if ( slab.kernel === null ) return true; // not loaded yet (a fetched kernel), or never: stock until it is
		init();

	}

	if ( ready === false ) return true;
	if ( disabled === true || organOff( 'mv' ) || organOff( name ) ) return true;

	// The main passes are opt-in ( globalThis.__3RS.mvMain = true ): measured on trunk 770f938 they make render() 1.5 to 5.5%
	// SLOWER than three's own per-object math, which reads the world matrix from the Matrix4 mirror that the rest of the
	// draw (front face, modelMatrix upload) needs anyway, where the kernel has to pull in the slab's copy as well.
	// They are the base of the submit organ, which takes those reads off the mirror. The shadow pass is on: it measures faster.
	if ( name === 'mv-main' ) {

		const c = globalThis.__3RS;
		return c === undefined || c === null || c.mvMain !== true;

	}

	return false;

}

/** A WebGLNodesHandler runs node-material code per object and per program: everything stays stock from then on. */
export function mvDisable() {

	disabled = true;

}

// the renderBufferDirect each WebGLRenderer was born with: a patched one is user code at every draw
const originals = new WeakMap();
export function mvRegisterRenderer( renderer ) {

	originals.set( renderer, renderer.renderBufferDirect );

}

export function mvPatched( renderer ) {

	return originals.get( renderer ) !== renderer.renderBufferDirect;

}

// ---- three's own empty hooks ------------------------------------------------------------------
// captured when the classes are defined, before user code can patch a prototype.
// Object3D's four are taken by Object3D.js when it loads (its pure `_organStock`) and arrive through mvDefaultHooks()
// on the first construction. The others are taken here when this module loads, through a pure expression, so a
// bundle that never draws drops them (and Material) with the rest of this module.

let OBR = null, OAR = null, OBS = null, OAS = null;
const _stock = /*@__PURE__*/ ( () => ( {
	MBR: Material.prototype.onBeforeRender
} ) )();
const MBR = _stock.MBR;

export function mvDefaultHooks( proto ) {

	OBR = proto.onBeforeRender; OAR = proto.onAfterRender; OBS = proto.onBeforeShadow; OAS = proto.onAfterShadow;

}

/** Object3D's own onBeforeRender / onAfterRender as taken when Object3D.js loaded (null before the first construction). */
export { OBR as stockBeforeRender, OAR as stockAfterRender };

// ---- user code inside a run -------------------------------------------------------------------

/** The render seam's user epoch (src/wasm/render.js): bumped whenever three is about to call user code from inside a
 * render. Kept under these names for the draw loops that read them (WebGLRenderer, WebGLShadowMap). */
export { userEpoch as mvEpoch, userCode as mvUserCode };

// ---- main passes ------------------------------------------------------------------------------

const MIN_RUN = 3; // below this the stock JS is as fast as the crossing

/** True if the last mvRun() computed its run in the kernel. */
export let mvComputed = false;

/**
 * Starting at render item `i`, finds the run of items three can draw without calling user code,
 * computes modelView and normal matrices of their objects against `camera` in one kernel call
 * and returns the index one past the run. If `mvComputed` is then true, the caller calls
 * mvPublish( object ) for every item in [ i, returned ) whose object passes the layer test, in
 * order, in place of the per-object matrix math; if it is false (the item at `i` is hooked, or the
 * run is too short to be worth a crossing) those items take the stock path.
 */
// SCAFFOLD: remove the JS scan when cull lands: the kernel will then hold the sorted slot list, and layer masks
// and "has a hook" bits can be columns, so a run needs no JS pre-pass at all.
export function mvRun( list, i, l, camera, overrideMaterial ) {

	if ( inited === false && slab.kernel !== null ) init(); // the draw loops ask mvOff() first; this is for direct callers (tests, the submit organ)
	if ( ready === false ) {

		mvComputed = false;
		return l;

	}

	const layers = camera.layers;
	let p = LIST, j = i;

	for ( ; j < l && p < LIST_END; j ++ ) {

		const item = list[ j ], object = item.object;

		if ( object.layers.test( layers ) === false ) continue; // stock leaves its matrices alone: so do we

		let material = item.material;
		if ( material.allowOverride === true && overrideMaterial !== null ) material = overrideMaterial;

		if ( object.onBeforeRender !== OBR || object.onAfterRender !== OAR || material.onBeforeRender !== MBR || object[ kForeign ] !== false ) break;

		U32[ p ++ ] = object[ kI ];

	}

	const count = p - LIST;

	if ( count < MIN_RUN ) {

		mvComputed = false;
		return j === i ? i + 1 : j;

	}

	if ( MVCOL === null ) mvColumn(); // may grow the memory: F64 / U32 follow through onGrow

	const ce = camera.matrixWorldInverse.elements;
	for ( let k = 0; k < 16; k ++ ) F64[ CAM + k ] = ce[ k ];

	const exposed = ex.mv_update( bLIST, count, 1 | flagF32 );

	slab.crossings ++; mvStats.crossings ++; mvStats.runs ++;
	beginRun( count );
	mvComputed = true;

	if ( exposed !== 0 ) {

		// User code holds the world Matrix4 of some of these objects. Stock reads that Matrix4, whatever was written into
		// it; the kernel read the slab. The run stands up to the first object where the two differ.
		let k = 0;

		for ( let q = i; q < j; q ++ ) {

			const object = list[ q ].object;
			if ( object.layers.test( layers ) === false ) continue;

			if ( slabWorld( object ) === false ) {

				mvStats.batched += k;
				if ( k !== 0 ) return q;
				mvComputed = false; // that object: stock path
				return q + 1;

			}

			k ++;

		}

	}

	mvStats.batched += count;
	return j;

}

let next = 0; // run position of the next item to publish
let left = 0; // items of the run under way: LIST and OUT are its own as long as next < left

// A run begins. If another one is not through (a getter of the user's, asked between two of its draws, renders with a
// second renderer), its results are about to be written over: the epoch tells its loop to compute the rest again.
function beginRun( count ) {

	if ( next < left ) userCode(); // (also after a run that was given up: the facts are read once more, no harm)
	next = 0; left = count;

}

/** The next computed item is being drawn: make its matrices public where stock would have computed them just now. */
// SCAFFOLD: remove when the draw loop lands: the submit replay then publishes from the plan.
export function mvPublish( object ) {

	const k = next ++;
	if ( ( U32[ LIST + k ] & ALT ) === 0 ) publishColumn( object ); else publishCopy( object, OUT + k * 25 );

}

// ---- shadow pass ------------------------------------------------------------------------------
// WebGLShadowMap collects the casters of a traversal that have no shadow hooks, then calls
// mvShadowFlush() once and draws them. Stock computes no normal matrix in the shadow pass.

export let MV_SHADOW_CAP = 128; // the run length, set on first use
export const MV_SHADOW_MIN = MIN_RUN;

/** Can this caster's modelViewMatrix be computed ahead of its draw? */
export function mvShadowPlain( object ) {

	return object.onBeforeShadow === OBS && object.onAfterShadow === OAS && slabWorld( object ) === true;

}

/** modelView matrices of objects[ 0 .. count ) against the shadow camera, in one kernel call. The caller then calls mvPublishShadow() per caster, in order. */
export function mvShadowFlush( objects, count, shadowCamera ) {

	if ( MVCOL === null ) mvColumn();

	for ( let k = 0; k < count; k ++ ) U32[ LIST + k ] = objects[ k ][ kI ];

	const ce = shadowCamera.matrixWorldInverse.elements;
	for ( let k = 0; k < 16; k ++ ) F64[ CAM + k ] = ce[ k ];

	ex.mv_update( bLIST, count, flagF32 );

	slab.crossings ++; mvStats.crossings ++; mvStats.runs ++; mvStats.batched += count;
	beginRun( count );

}

/** As mvPublish, for the shadow pass: the normal matrix keeps whatever it held. A copy, as mvPublishShadowAt. */
export function mvPublishShadow( object ) {

	const k = next ++;
	out16( mvW( object ).elements, ( U32[ LIST + k ] & ALT ) === 0 ? MVCOL.at( object[ kI ] ) : OUT + k * 25 );

}

