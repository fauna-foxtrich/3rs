import { kI, kF, kSlot, kForeign, kMatrixWorld, XF_WORLD, HANDED_WORLD, slab, organOff } from './slab.js';
import { Material } from '../materials/Material.js';
import { BufferAttribute } from '../core/BufferAttribute.js';
import { InterleavedBuffer } from '../core/InterleavedBuffer.js';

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
// texture.onUpdate, attribute.onUploadCallback). Those sites call mvUserCode(), which bumps
// `mvEpoch`; the draw loops notice, drop what was computed ahead and start a new run at the next item.
//
// Switch (contract §3): globalThis.__3RS = { off: true } or { off: [ 'mv' ] } (both passes),
// { off: [ 'mv-main' ] } / { off: [ 'mv-shadow' ] } (one of them). Read at every render list, so one
// page can run A/B. The main passes are additionally OFF unless globalThis.__3RS.mvMain === true (see mvOff).
//
// No per-object column. Scratch owned by this organ (slab.alloc, never moves), per position of the
// current run (CHUNK entries, default 128):
//
//   LIST   u32      slot of the item's object                           writes: glue     reads: kernel
//   OUT    f64 x25  modelView (16) and normal matrix (9) of that item    writes: kernel   reads: glue (mvPublish)
//   OUT32  f32 x25  the same numbers rounded to f32 (what gl.uniformMatrix*fv receives); only written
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
	LIST = bLIST >> 2; OUT = bOUT >> 3; CAM = bCAM >> 3; next = OUT;
	LIST_END = LIST + CHUNK;
	mvScratch.list = bLIST; mvScratch.out = bOUT; mvScratch.out32 = bOUT32; mvScratch.cam = bCAM; mvScratch.capacity = CHUNK;

	ex.mv_init( bCAM, bOUT, bOUT32 );

	F64 = slab.F64; U32 = slab.U32; U8 = slab.U8;
	slab.onGrow( () => {

		F64 = slab.F64; U32 = slab.U32; U8 = slab.U8;

	} );

}

// ---- for the submit organ ---------------------------------------------------------------------
// While on, every kernel call also writes OUT32: position k of the run just computed is
// slab.F32[ ( mvScratch.out32 >> 2 ) + k * 25 .. + 25 ), modelView (16) then normal matrix (9, main passes only),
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
// bundle that never draws drops them (and Material, BufferAttribute) with the rest of this module.

let OBR = null, OAR = null, OBS = null, OAS = null;
const _stock = /*@__PURE__*/ ( () => ( {
	MBR: Material.prototype.onBeforeRender, MBC: Material.prototype.onBeforeCompile, MCK: Material.prototype.customProgramCacheKey,
	AUC: BufferAttribute.prototype.onUploadCallback, IUC: InterleavedBuffer.prototype.onUploadCallback
} ) )();
const MBR = _stock.MBR, MBC = _stock.MBC, MCK = _stock.MCK, AUC = _stock.AUC, IUC = _stock.IUC;

export function mvDefaultHooks( proto ) {

	OBR = proto.onBeforeRender; OAR = proto.onAfterRender; OBS = proto.onBeforeShadow; OAS = proto.onAfterShadow;

}

// ---- user code inside a run -------------------------------------------------------------------

/** Bumped whenever three is about to call user code from inside a draw: what was computed ahead may be stale. */
export let mvEpoch = 0;
export function mvUserCode() {

	mvEpoch ++;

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

	const ce = camera.matrixWorldInverse.elements;
	for ( let k = 0; k < 16; k ++ ) F64[ CAM + k ] = ce[ k ];

	const exposed = ex.mv_update( bLIST, count, 1 | flagF32 );

	slab.crossings ++; mvStats.crossings ++; mvStats.runs ++;
	next = OUT;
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

let next = 0; // scratch position of the next item to publish

/** The next computed item is being drawn: put its matrices where stock would have computed them just now. */
// SCAFFOLD: remove when the draw loop lands: the kernel then writes the columns itself as it reaches each item.
export function mvPublish( object ) {

	const s = next, m = object.modelViewMatrix.elements, n = object.normalMatrix.elements;
	next = s + 25;

	m[ 0 ] = F64[ s ]; m[ 1 ] = F64[ s + 1 ]; m[ 2 ] = F64[ s + 2 ]; m[ 3 ] = F64[ s + 3 ];
	m[ 4 ] = F64[ s + 4 ]; m[ 5 ] = F64[ s + 5 ]; m[ 6 ] = F64[ s + 6 ]; m[ 7 ] = F64[ s + 7 ];
	m[ 8 ] = F64[ s + 8 ]; m[ 9 ] = F64[ s + 9 ]; m[ 10 ] = F64[ s + 10 ]; m[ 11 ] = F64[ s + 11 ];
	m[ 12 ] = F64[ s + 12 ]; m[ 13 ] = F64[ s + 13 ]; m[ 14 ] = F64[ s + 14 ]; m[ 15 ] = F64[ s + 15 ];

	n[ 0 ] = F64[ s + 16 ]; n[ 1 ] = F64[ s + 17 ]; n[ 2 ] = F64[ s + 18 ];
	n[ 3 ] = F64[ s + 19 ]; n[ 4 ] = F64[ s + 20 ]; n[ 5 ] = F64[ s + 21 ];
	n[ 6 ] = F64[ s + 22 ]; n[ 7 ] = F64[ s + 23 ]; n[ 8 ] = F64[ s + 24 ];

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

	for ( let k = 0; k < count; k ++ ) U32[ LIST + k ] = objects[ k ][ kI ];

	const ce = shadowCamera.matrixWorldInverse.elements;
	for ( let k = 0; k < 16; k ++ ) F64[ CAM + k ] = ce[ k ];

	ex.mv_update( bLIST, count, flagF32 );

	slab.crossings ++; mvStats.crossings ++; mvStats.runs ++; mvStats.batched += count;
	next = OUT;

}

/** As mvPublish, for the shadow pass: the normal matrix keeps whatever it held. */
export function mvPublishShadow( object ) {

	const s = next, m = object.modelViewMatrix.elements;
	next = s + 25;

	m[ 0 ] = F64[ s ]; m[ 1 ] = F64[ s + 1 ]; m[ 2 ] = F64[ s + 2 ]; m[ 3 ] = F64[ s + 3 ];
	m[ 4 ] = F64[ s + 4 ]; m[ 5 ] = F64[ s + 5 ]; m[ 6 ] = F64[ s + 6 ]; m[ 7 ] = F64[ s + 7 ];
	m[ 8 ] = F64[ s + 8 ]; m[ 9 ] = F64[ s + 9 ]; m[ 10 ] = F64[ s + 10 ]; m[ 11 ] = F64[ s + 11 ];
	m[ 12 ] = F64[ s + 12 ]; m[ 13 ] = F64[ s + 13 ]; m[ 14 ] = F64[ s + 14 ]; m[ 15 ] = F64[ s + 15 ];

}
