import { kI, kF, kSlot, slab, MEM_U8, MEM_F64, kMV, kNM } from './slab.js';
import { Matrix4 } from '../math/Matrix4.js';
import { Matrix3 } from '../math/Matrix3.js';
import { userEpoch } from './render.js';

// 3rs organ "mv": modelViewMatrix / normalMatrix as accessor-backed mirrors over the object column `mv` (RENDER-SEAM
// S4; kernel side 3rs/kernel/src/mv.rs). The kernel writers of that column are the submit plan (FAST draws, published
// by mvPublishFast) and the shadow walk (its own block, published by mvPublishShadowAt); three's own JS math writes
// the Matrix (mvW / nmW). The old batches of this organ (a main-pass run per render list, mvRun; the S4 shadow batch,
// mvShadowFlush) were replaced by submit and the S7 walk and are gone (size step 5): a pass those decline is three's.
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
//                writes: kernel (submit_write, the submit plan) and mvPublishFast   reads: accessors, mvR / nmR, publication
//                registered on the first kernel write (mvColumn), never on import or construction: a page whose
//                draws are all computed by three's JS never has it. 200 bytes per slot (block-allocated).
//
// World matrices are read by the kernel straight from the seam's slab ( crate::world( slot ) ).

// ---- the accessors (RENDER-SEAM S4) ----------------------------------------------------------

export { kMV, kNM };
const S_HMV = 1, S_HNM = 2, S_CMV = 4, S_CNM = 8;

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

// ---- switch -----------------------------------------------------------------------------------

// the renderBufferDirect each WebGLRenderer was born with: a patched one is user code at every draw
const originals = new WeakMap();
export function mvRegisterRenderer( renderer ) {

	originals.set( renderer, renderer.renderBufferDirect );

}

export function mvPatched( renderer ) {

	return originals.get( renderer ) !== renderer.renderBufferDirect;

}

// ---- three's own empty hooks ------------------------------------------------------------------
// captured when the classes are defined, before user code can patch a prototype: Object3D's are taken by Object3D.js
// when it loads (its pure `_organStock`) and arrive through mvDefaultHooks() on the first construction.

let OBR = null, OAR = null;

export function mvDefaultHooks( proto ) {

	OBR = proto.onBeforeRender; OAR = proto.onAfterRender;

}

/** Object3D's own onBeforeRender / onAfterRender as taken when Object3D.js loaded (null before the first construction). */
export { OBR as stockBeforeRender, OAR as stockAfterRender };

// ---- user code inside a pass -------------------------------------------------------------------

/** The render seam's user epoch (src/wasm/render.js): bumped whenever three is about to call user code from inside a
 * render. Kept under this name for the shadow walk (src/wasm/shadow.js). */
export { userEpoch as mvEpoch };
