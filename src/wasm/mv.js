// 3rs organ "mv": the per-object matrix math of the draw loop, one wasm call per run of render items
// (kernel: 3rs/kernel/src/mv.rs).
//
// Stock, per object per pass (WebGLRenderer.renderObject, WebGLShadowMap.renderObject):
//   object.modelViewMatrix.multiplyMatrices( camera.matrixWorldInverse, object.matrixWorld );
//   object.normalMatrix.getNormalMatrix( object.modelViewMatrix );        (main passes only)
// Here: modelViewMatrix / normalMatrix of every Object3D are views onto two columns of the kernel's
// linear memory, and the kernel fills them for a whole *run* of render items before the items are drawn.
//
// A run is a maximal stretch of a render list in which three calls no user code between the items:
// it ends at the first item whose object has its own onBeforeRender / onAfterRender (or, in the
// shadow pass, onBeforeShadow / onAfterShadow), whose material has its own onBeforeRender, or whose
// world matrix is not a slab view. That item takes the stock per-object path, and the next run is
// computed after its hooks have run, so a hook sees in every object's public fields exactly what
// stock would have left there at that moment.
//
// three can also call user code from INSIDE a draw (onBeforeCompile, customProgramCacheKey,
// texture.onUpdate, attribute.onUploadCallback). Those sites call mvUserCode() first: it puts back,
// in every item of the run that has not been drawn yet, the values the fields held before the run
// (the kernel saves them), and bumps `mvEpoch`; the draw loop notices and starts a new run at the
// next item. So that code, too, sees what stock would show it, and whatever it moves is picked up.
//
// Switch (contract §3): globalThis.__3RS = { off: true } or { off: [ 'mv' ] } (both passes),
// { off: [ 'mv-shadow' ] } (shadow pass only). Read at every render list, so one page can run A/B.
// The storage is the same on both paths; with the organ off three's own JS writes through the views.
//
// Columns owned by this organ (contract §10), allocated with slab.organAlloc():
//
//   per Object3D slot (MAX_NODES entries)
//   MV    f64 x16  object.modelViewMatrix.elements   writes: kernel mv_update, or any JS through the view   reads: uniform upload, user code
//   NM    f64 x9   object.normalMatrix.elements      writes: kernel mv_update, or any JS through the view   reads: uniform upload, user code
//   scratch, per position of the current run (RUN_CAP = 65536 entries)
//   LIST  u32      slot of the item's object                                     writes: glue     reads: kernel
//   SAVE  f64 x25  what MV and NM of that slot held before the run (for restore)   writes: kernel   reads: kernel
//   CAM   f64 x16  camera.matrixWorldInverse of the run                          writes: glue     reads: kernel

import { kI, kH, kForeign, MAX_NODES, MEMORY, organAlloc, _kernel as ex } from './slab.js';
import { Matrix4 } from '../math/Matrix4.js';
import { Matrix3 } from '../math/Matrix3.js';
import { Material } from '../materials/Material.js';
import { BufferAttribute } from '../core/BufferAttribute.js';
import { InterleavedBuffer } from '../core/InterleavedBuffer.js';

const N = MAX_NODES;
const F64 = new Float64Array( MEMORY.buffer );
const U32 = new Uint32Array( MEMORY.buffer );

const RUN_CAP = 1 << 16; // longest run handed to the kernel in one call; a longer stretch is simply several runs

const bMV = organAlloc( N * 128 ), bNM = organAlloc( N * 72 );
const bLIST = organAlloc( RUN_CAP * 4 ), bSAVE = organAlloc( RUN_CAP * 200 ), bCAM = organAlloc( 128 );
const MV = bMV >> 3, NM = bNM >> 3, LIST = bLIST >> 2, LIST_END = LIST + RUN_CAP, CAM = bCAM >> 3;

ex.mv_init( bMV, bNM, bCAM, bSAVE );

export const mvStats = { crossings: 0, batched: 0, runs: 0, restores: 0, resumes: 0 };
if ( globalThis.__3RS !== undefined && globalThis.__3RS !== null ) globalThis.__3RS.mvStats = mvStats; // test / bench hook: only when the page set __3RS up

// ---- views ------------------------------------------------------------------------------------
// Same shape as slab.js's SlabMatrix4: `elements` is a Float64Array view (stock: plain Array), the
// handle keeps the slot alive for as long as the view is, clone() yields a plain Matrix4 / Matrix3.

function MvMatrix4( elements, h ) {

	this.elements = elements;
	this[ kH ] = h;

}

MvMatrix4.prototype = Object.create( Matrix4.prototype, {
	constructor: { value: Matrix4, writable: true, configurable: true }
} );

function MvMatrix3( elements, h ) {

	this.elements = elements;
	this[ kH ] = h;

}

MvMatrix3.prototype = Object.create( Matrix3.prototype, {
	constructor: { value: Matrix3, writable: true, configurable: true }
} );

// A slot can be recycled, so both columns are reset to the identity when the views are made.
export function modelViewMatrixView( h ) {

	const o = MV + h.i * 16;
	F64[ o ] = 1; F64[ o + 1 ] = 0; F64[ o + 2 ] = 0; F64[ o + 3 ] = 0;
	F64[ o + 4 ] = 0; F64[ o + 5 ] = 1; F64[ o + 6 ] = 0; F64[ o + 7 ] = 0;
	F64[ o + 8 ] = 0; F64[ o + 9 ] = 0; F64[ o + 10 ] = 1; F64[ o + 11 ] = 0;
	F64[ o + 12 ] = 0; F64[ o + 13 ] = 0; F64[ o + 14 ] = 0; F64[ o + 15 ] = 1;
	return new MvMatrix4( F64.subarray( o, o + 16 ), h );

}

export function normalMatrixView( h ) {

	const o = NM + h.i * 9;
	F64[ o ] = 1; F64[ o + 1 ] = 0; F64[ o + 2 ] = 0;
	F64[ o + 3 ] = 0; F64[ o + 4 ] = 1; F64[ o + 5 ] = 0;
	F64[ o + 6 ] = 0; F64[ o + 7 ] = 0; F64[ o + 8 ] = 1;
	return new MvMatrix3( F64.subarray( o, o + 9 ), h );

}

// ---- switch -----------------------------------------------------------------------------------

let disabled = false;

/** Is the named organ ('mv-main', 'mv-shadow') switched off? Called once per render list, not per object. */
export function mvOff( name ) {

	if ( disabled === true ) return true;
	const c = globalThis.__3RS;
	if ( c === undefined || c === null ) return false;
	const off = c.off;
	if ( off === undefined || off === false ) return false;
	return off === true || ( Array.isArray( off ) && ( off.includes( 'mv' ) || off.includes( name ) ) );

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
// Object3D imports this module, so its four arrive through mvDefaultHooks() at the end of Object3D.js.

let OBR = null, OAR = null, OBS = null, OAS = null;
const MBR = Material.prototype.onBeforeRender, MBC = Material.prototype.onBeforeCompile, MCK = Material.prototype.customProgramCacheKey;
const AUC = BufferAttribute.prototype.onUploadCallback, IUC = InterleavedBuffer.prototype.onUploadCallback;

export function mvDefaultHooks( proto ) {

	OBR = proto.onBeforeRender; OAR = proto.onAfterRender; OBS = proto.onBeforeShadow; OAS = proto.onAfterShadow;

}

// ---- user code inside a run -------------------------------------------------------------------

/** Bumped whenever three is about to call user code from inside a draw. */
export let mvEpoch = 0;

// The run in flight: list positions [ pos, end ) are computed but not drawn yet. The draw loops
// advance `pos` as they start each item.
export const mvCursor = { pos: 0, end: 0, normal: 1 };

/** three is about to call user code from inside a draw: un-compute what has not been drawn yet. */
export function mvUserCode() {

	mvEpoch ++;

	if ( mvCursor.pos < mvCursor.end ) {

		ex.mv_restore( bLIST, mvCursor.pos, mvCursor.end, mvCursor.normal );
		mvStats.crossings ++; mvStats.restores ++;
		mvCursor.end = mvCursor.pos;

	}

}

/** WebGLRenderer.getProgram: customProgramCacheKey() and onBeforeCompile() are user code unless they are three's own. */
export function mvCompile( material ) {

	if ( material.onBeforeCompile !== MBC || material.customProgramCacheKey !== MCK ) mvUserCode();

}

/** WebGLAttributes: an upload callback that is not three's own empty one is user code. */
export function mvUploadCallback( attribute ) {

	const f = attribute.onUploadCallback;
	if ( f !== AUC && f !== IUC ) mvUserCode();

}

// ---- main passes ------------------------------------------------------------------------------

const MIN_RUN = 3; // below this the stock JS is as fast as the crossing

/** True if the last mvRun() computed its run in the kernel. */
export let mvComputed = false;

/**
 * Starting at render item `i`, finds the run of items three can draw without calling user code,
 * computes modelViewMatrix and normalMatrix of their objects against `camera` in one kernel call
 * and returns the index one past the run. Items in [ i, returned ) whose object passes the layer
 * test then need no per-object matrix math if `mvComputed` is true; if it is false (the item at
 * `i` is hooked, or the run is too short to be worth a crossing) they take the stock path.
 * The caller does mvCursor.pos ++ as it starts each computed item.
 */
export function mvRun( list, i, l, camera, overrideMaterial ) {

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
	mvCursor.pos = 0;

	if ( count < MIN_RUN ) {

		mvCursor.end = 0;
		mvComputed = false;
		return j === i ? i + 1 : j;

	}

	const ce = camera.matrixWorldInverse.elements;
	for ( let k = 0; k < 16; k ++ ) F64[ CAM + k ] = ce[ k ];

	ex.mv_update( bLIST, count, 1 );

	mvStats.crossings ++; mvStats.runs ++; mvStats.batched += count;
	mvCursor.end = count; mvCursor.normal = 1;
	mvComputed = true;
	return j;

}

// ---- shadow pass ------------------------------------------------------------------------------
// WebGLShadowMap collects the casters of a traversal that have no shadow hooks, then calls
// mvShadowFlush() once and draws them. Stock computes no normal matrix in the shadow pass.

export const MV_SHADOW_CAP = RUN_CAP;
export const MV_SHADOW_MIN = MIN_RUN;

/** Can this caster's modelViewMatrix be computed ahead of its draw? */
export function mvShadowPlain( object ) {

	return object.onBeforeShadow === OBS && object.onAfterShadow === OAS && object[ kForeign ] === false;

}

/** modelViewMatrix of objects[ 0 .. count ) against the shadow camera, in one kernel call. The caller does mvCursor.pos ++ per caster. */
export function mvShadowFlush( objects, count, shadowCamera ) {

	for ( let k = 0; k < count; k ++ ) U32[ LIST + k ] = objects[ k ][ kI ];

	const ce = shadowCamera.matrixWorldInverse.elements;
	for ( let k = 0; k < 16; k ++ ) F64[ CAM + k ] = ce[ k ];

	ex.mv_update( bLIST, count, 0 );

	mvStats.crossings ++; mvStats.runs ++; mvStats.batched += count;
	mvCursor.pos = 0; mvCursor.end = count; mvCursor.normal = 0;

}
