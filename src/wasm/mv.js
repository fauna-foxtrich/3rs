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
// stock would have left there at that moment. User callbacks three can fire from inside a draw
// (onBeforeCompile, customProgramCacheKey, texture.onUpdate, attribute.onUploadCallback) bump
// `mvEpoch`; the draw loops notice and recompute the rest of the run.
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
//   scratch
//   LIST  u32 x MAX_NODES   slots of the current run                 writes: glue    reads: kernel
//   CAM   f64 x16           camera.matrixWorldInverse of the run     writes: glue    reads: kernel

import { kI, kH, kForeign, MAX_NODES, MEMORY, organAlloc, _kernel as ex } from './slab.js';
import { Matrix4 } from '../math/Matrix4.js';
import { Matrix3 } from '../math/Matrix3.js';
import { Material } from '../materials/Material.js';
import { BufferAttribute } from '../core/BufferAttribute.js';
import { InterleavedBuffer } from '../core/InterleavedBuffer.js';

const N = MAX_NODES;
const F64 = new Float64Array( MEMORY.buffer );
const U32 = new Uint32Array( MEMORY.buffer );

const bMV = organAlloc( N * 128 ), bNM = organAlloc( N * 72 ), bLIST = organAlloc( N * 4 ), bCAM = organAlloc( 128 );
const MV = bMV >> 3, NM = bNM >> 3, LIST = bLIST >> 2, LIST_END = LIST + N, CAM = bCAM >> 3;

ex.mv_init( bMV, bNM, bCAM );

export const mvStats = { crossings: 0, batched: 0, runs: 0 };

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

/** Is the named organ ('mv', 'mv-shadow') switched off? Called once per render list, not per object. */
export function mvOff( name ) {

	const c = globalThis.__3RS;
	if ( c === undefined || c === null ) return false;
	const off = c.off;
	if ( off === undefined || off === false ) return false;
	return off === true || ( Array.isArray( off ) && ( off.includes( 'mv' ) || off.includes( name ) ) );

}

// ---- user code inside a run -------------------------------------------------------------------

/** Bumped whenever three is about to call user code from inside a draw. */
export let mvEpoch = 0;
export function mvUserCode() { mvEpoch ++; }

// three's own empty hooks, captured when the classes are defined (before user code can patch them).
// Object3D imports this module, so its four arrive through mvDefaultHooks() at the end of Object3D.js.
let OBR = null, OAR = null, OBS = null, OAS = null;
const MBR = Material.prototype.onBeforeRender;
const AUC = BufferAttribute.prototype.onUploadCallback, IUC = InterleavedBuffer.prototype.onUploadCallback;

export function mvDefaultHooks( proto ) {

	OBR = proto.onBeforeRender; OAR = proto.onAfterRender; OBS = proto.onBeforeShadow; OAS = proto.onAfterShadow;

}

/** For WebGLAttributes: an upload callback that is not three's own empty one counts as user code. */
export function mvUploadCallback( attribute ) {

	const f = attribute.onUploadCallback;
	if ( f !== AUC && f !== IUC ) mvEpoch ++;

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
 */
export function mvRun( list, i, l, camera, overrideMaterial ) {

	const layers = camera.layers;
	let p = LIST, last = - 1, j = i;

	for ( ; j < l; j ++ ) {

		const item = list[ j ], object = item.object;

		if ( object.layers.test( layers ) === false ) continue; // stock leaves its matrices alone: so do we

		let material = item.material;
		if ( material.allowOverride === true && overrideMaterial !== null ) material = overrideMaterial;

		if ( object.onBeforeRender !== OBR || object.onAfterRender !== OAR || material.onBeforeRender !== MBR || object[ kForeign ] !== false ) break;

		const s = object[ kI ];

		if ( s !== last ) { // one object, several groups: consecutive items

			if ( p === LIST_END ) break;
			U32[ p ++ ] = last = s;

		}

	}

	const count = p - LIST;

	if ( count < MIN_RUN ) {

		mvComputed = false;
		return j === i ? i + 1 : j;

	}

	const ce = camera.matrixWorldInverse.elements;
	for ( let k = 0; k < 16; k ++ ) F64[ CAM + k ] = ce[ k ];

	ex.mv_update( bLIST, count, 1 );

	mvStats.crossings ++; mvStats.runs ++; mvStats.batched += count;
	mvComputed = true;
	return j;

}

// ---- shadow pass ------------------------------------------------------------------------------
// WebGLShadowMap collects the casters of a traversal that have no shadow hooks, then calls
// mvShadowFlush() once and draws them. Stock computes no normal matrix in the shadow pass.

/** Can this caster's modelViewMatrix be computed ahead of its draw? */
export function mvShadowPlain( object ) {

	return object.onBeforeShadow === OBS && object.onAfterShadow === OAS && object[ kForeign ] === false;

}

/** modelViewMatrix of objects[ from .. to ) against the shadow camera, in one kernel call. */
export function mvShadowFlush( objects, from, to, shadowCamera ) {

	let p = LIST;
	for ( let k = from; k < to; k ++ ) U32[ p ++ ] = objects[ k ][ kI ];

	const ce = shadowCamera.matrixWorldInverse.elements;
	for ( let k = 0; k < 16; k ++ ) F64[ CAM + k ] = ce[ k ];

	ex.mv_update( bLIST, to - from, 0 );

	mvStats.crossings ++; mvStats.runs ++; mvStats.batched += to - from;

}

export const MV_SHADOW_CAP = N;
