// 3rs render seam (3rs/RENDER-SEAM.md, stage S1): what the render-path organs (cull, shadow, mv, submit) share.
// Kernel side: 3rs/kernel/src/render.rs. Owned by the seam, like slab.js.
//
//   Frame context, one per render() nesting depth (renderStateStack.length when render() starts), in the kernel's
//   statics (render_frames): u32 stamp, epoch, synced, order, count. renderBegin( depth ), the first statement of
//   WebGLRenderer.render, gives the depth a fresh render stamp (a counter global across renderers; 0 never used).
//   The per-render sync (cull's pass) takes the stamp with renderSync( depth, ... ), which records the user epoch
//   and the scene order it synced for; a second sync at a depth whose stamp was already used (a render nested at
//   the same depth, from scene.onBeforeRender, completed in between) takes a fresh stamp, so no two syncs share
//   one. Depths >= 32 have no context: renderSync returns 0 and the caller takes the stock path.
//
//   User epoch (`userEpoch`): bumped wherever three is about to run user code inside a render (§7.1). The sites
//   are the top-line hooks in three's files ( // 3RS-HOOK: render seam ):
//     WebGLRenderer.getProgram          onBeforeCompile / customProgramCacheKey that are not three's own
//     WebGLAttributes.createBuffer / updateBuffer   an onUploadCallback that is not three's own
//     WebGLTextures.uploadTexture / uploadCubeTexture   texture.onUpdate set
//     WebGLProgram onFirstUse          renderer.debug.onShaderError set (and checkShaderErrors on)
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
//
// Nothing here runs on import (SEAM.md, bundle rules): the frame contexts' address is fetched on the first
// render(), the spaces are made on first use, the stock defaults are captured through a pure expression.

import { slab, MEM_U32 } from './slab.js';
import { Material } from '../materials/Material.js';
import { BufferAttribute } from '../core/BufferAttribute.js';
import { InterleavedBuffer } from '../core/InterleavedBuffer.js';

const MAX_DEPTH = 32, FRAME_U32 = 5;
/** Nesting depths that have a frame context (render.rs MAX_DEPTH). */
export const RENDER_MAX_DEPTH = MAX_DEPTH;
const F_STAMP = 0, F_EPOCH = 1, F_SYNCED = 2, F_ORDER = 3, F_COUNT = 4;

let FRAMES = - 1; // u32 index of the frame contexts; 0 if the kernel has none; -1 not looked up yet
let stampCounter = 0;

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

	const F = frames();
	if ( F === 0 || depth >= MAX_DEPTH ) return;
	const U32 = slab.U32, f = F + depth * FRAME_U32;
	U32[ f + F_STAMP ] = nextStamp();
	U32[ f + F_SYNCED ] = 0;

}

/**
 * The per-render sync of depth `depth` is about to run (cull's pass): returns the render stamp it must write,
 * 0 if there is no frame context (the caller takes the stock path).
 */
export function renderSync( depth, orderPtr, orderCount ) {

	const F = frames();
	if ( F === 0 || ! ( depth >= 0 && depth < MAX_DEPTH ) ) return 0;
	const U32 = slab.U32, f = F + depth * FRAME_U32;
	if ( U32[ f + F_STAMP ] === 0 || U32[ f + F_SYNCED ] !== 0 ) U32[ f + F_STAMP ] = nextStamp(); // the stamp was used: a fresh one
	U32[ f + F_SYNCED ] = 1;
	U32[ f + F_EPOCH ] = userEpoch;
	U32[ f + F_ORDER ] = orderPtr;
	U32[ f + F_COUNT ] = orderCount;
	return U32[ f + F_STAMP ];

}

/** The frame context of a depth, for tests and readers in JS: { stamp, epoch, synced, order, count } or null. */
export function renderFrame( depth ) {

	const F = frames();
	if ( F === 0 || ! ( depth >= 0 && depth < MAX_DEPTH ) ) return null;
	const U32 = slab.U32, f = F + depth * FRAME_U32;
	return { stamp: U32[ f + F_STAMP ], epoch: U32[ f + F_EPOCH ], synced: U32[ f + F_SYNCED ], order: U32[ f + F_ORDER ], count: U32[ f + F_COUNT ] };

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

	userEpoch = ( userEpoch + 1 ) | 0;

}

// three's own empty defaults, captured when the classes are defined (before user code can patch a prototype)
const _stock = /*@__PURE__*/ ( () => ( {
	MBC: Material.prototype.onBeforeCompile, MCK: Material.prototype.customProgramCacheKey,
	AUC: BufferAttribute.prototype.onUploadCallback, IUC: InterleavedBuffer.prototype.onUploadCallback
} ) )();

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

/** 3RS-HOOK: WebGLProgram onFirstUse */
export function hookFirstUse( debug ) {

	if ( debug.checkShaderErrors && typeof debug.onShaderError === 'function' ) userCode();

}

// ---- resource spaces ----------------------------------------------------------------------------

/** Geometry space columns (null until geometrySpace() first runs). */
export const G = { space: null, GEN: null, STAMP: null, SPHERE: null, SEEN: null };
/** Material space columns. */
export const M = { space: null, GEN: null, STAMP: null, ID: null, FLAGS: null };

export const MF_VISIBLE = 1, MF_TRANSMISSIVE = 2, MF_TRANSPARENT = 4;

export function geometrySpace() {

	if ( G.space === null ) {

		const s = slab.space( 'geometry' );
		G.GEN = s.GEN;
		G.STAMP = s.addColumn( 'G_STAMP', Uint32Array, 1 );
		G.SPHERE = s.addColumn( 'G_SPHERE', Float64Array, 4 );
		G.SEEN = s.addColumn( 'G_SEEN', Uint32Array, 1 );
		// slots may be handed out before a fetched kernel arrives (they are JS-side only); the kernel learns the
		// column ids when it does (SEAM.md: onKernel)
		slab.onKernel( k => { k.render_geometry_cols( G.GEN.id, G.STAMP.id, G.SPHERE.id, G.SEEN.id ); slab.crossings ++; } );
		G.space = s;

	}

	return G.space;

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
