// 3rs organ "shadow": the scene walk of the shadow pass (WebGLShadowMap.renderObject), one wasm call
// per (light, viewport) (kernel: 3rs/kernel/src/shadow.rs).
//
// The kernel walks the seam's pre-order of the scene and reads visible / layers / castShadow / receiveShadow /
// frustumCulled / world matrix / geometry sphere from linear memory. It writes, in stock's traversal order, one
// row of the pass's DrawItem table (render seam, RENDER-SEAM §5: `shadowDrawItems( light.shadow, face )`) per
// object that passes every test stock makes before it draws, and one (FL_STOCKPOS) per object stock code must
// decide. JS then does, per caster and exactly as stock: modelViewMatrix, objects.update (first user of a
// geometry only), getDepthMaterial, renderBufferDirect. FL_STOCKPOS rows get three's own per-object code. The
// first caster with an onBeforeShadow / onAfterShadow hook (or its own intersectsFrustum) hands the rest of that
// walk to stock and bumps the user epoch, so the rest of that render's shadow pass is stock's too.
//
// Validity (render seam S3): the frame context, not a handover from cull. A walk is taken only if the per-render
// sync of the render under way is still the last thing that happened (render.js renderCurrent: no render()
// began since, no user code ran since, same renderer, same scene order). Every scene cull sends to stock goes
// stock here too (no sync). Objects whose handed-out world Matrix4 differed from the slab keep cull's CF_STALE
// bit until cull's next pass, so the kernel reads cull's verdict directly.
//
// Switch: globalThis.__3RS = { off: [ 'shadow' ] } (or off: true, or 'cull' off), read per walk.
//
// State owned by this organ (contract §10):
//
//   object column (the cull organ's record, RENDER-SEAM §2.2 `render`), byte +27 (cull.js R_SF):
//        1 castShadow is truthy, 2 receiveShadow is truthy        writes: Object3D accessors (here)
//        4 one of them is shadowed (class or own property)        writes: cull.js classify     reads: kernel
//   one parameter block, slab.alloc( 360 ), made on the first walk
//   per (light, viewport): its DrawItem table (render.js shadowDrawItems, owned by the LightShadow; rows carry
//        OSLOT, OPOS, LF, and for items GEO, MAT, GROUP -1; list 0 or LIST_NONE | FL_STOCKPOS; FL_UPDATE; rows are
//        in draw order, PERM is not written) and an output block of 16 f64 per row of the table's capacity
//        (each item row's modelViewMatrix), slab.mallocFor the LightShadow. Publication copies it into the object's
//        Matrix4 at the stock moment (organ mv's mirrors, src/wasm/mv.js mvPublishShadowAt, RENDER-SEAM S4). The
//        walk does not use the object column `mv` (3rs/reports/s4-shadow-cost.md).
//
// Read from the render seam: the frame context (render.js), the geometry space (G_SPHERE, G_STAMP at the sync's
// stamp; G_SEEN, the first-use mark, written with cull's meaning and stamp), the scene's order (orderOf).
// Read from the cull organ: its record of each object (visible, frustumCulled, kind, layers, geometry and
// material slots, CF_STALE).
// World matrices are read by the kernel from the slab ( crate::world ) and by JS with worldOf( object ).

import { MEM_U8, slab, organOff, worldOf, orderOf, kidsThen, pass } from './slab.js';
import { kidsOf } from './kids.js';
import { touchColumn, touched } from './touch.js';
import { recordOf, borrows, R_SF, SF_CAST, SF_RECEIVE, kGeometry, kMaterial, kStockFrustum, cullHeldRecheck, cullGeometryRecheck } from './cull.js';
import { renderCurrent, renderStampNow, shadowDrawItems, userCode, beforeUserCode, shadowCode, FL_STOCKPOS, FL_UPDATE } from './render.js';
import { mvEpoch, mvW, mvPublishShadowAt, mvPatched } from './mv.js';
import { Frustum } from '../math/Frustum.js';
import { VSMShadowMap, BackSide } from '../constants.js';

export const kCastShadow = Symbol( '3rs_castShadow' );
export const kReceiveShadow = Symbol( '3rs_receiveShadow' );

let ex = null; // the kernel, once it is there (a fetched kernel arrives later: src/wasm/slab.js, "loading"); until then stock

// parameter block (made on the first walk): f64 planes[ 24 ] @0, u32 order count mask flags stamp start status
// items mv plain @192, f64 matrixWorldInverse[ 16 ] @232, u32 same prevGeometry @360
let bPARAMS = 0, P_F64 = 0, P_U32 = 0, P_MVI = 0;
const NEED_ROWS = 1;
const SHADOW_FACTS_MIN = 64; // S7b: plain casters sharing the previous one's geometry before a walk asks for facts
const kMV = Symbol( '3rs_shadowMV' ); // on a DrawItems table: { b, cap } its output block
const MV_STRIDE = 18, MV_STRIDE_POINT = 34; // shadow.rs: modelViewMatrix (16), draw start, draw count (, a point light's walk: world matrix 16)

// ---- render seam S7: shadow draws through the replay -------------------------------------------------------------
// The kernel flags each caster row it can prove plain (shadow.rs FL_SFAST: a plain Mesh, geometry facts of
// this render, no morph / instancing, a plain draw range, written after the modelView in the row's block) and its
// front face (FL_CW). The walk's loop below draws a FL_SFAST row as a continuation of the previous caster's draw when
// stock's renderBufferDirect for it would emit only what a continuation emits (RENDER-SEAM §6 lemma, shadow form):
// the same depth material object, same side, same version, not wireframe, no user code since the run's first draw
// (which three drew). It then does what stock does there, in stock's order: modelViewMatrix where arraysEqual fails,
// frontFace where the flip changes, bindingStates.setup where the geometry changes, the draw, renderer.info. The
// uniform cache and the depth material's materialProperties.receiveShadow are written before any three or user code
// runs again (flush). getDepthMaterial is skipped only while the source material is the run's (its writes would be
// the same); on a material change it runs, as stock runs it, and decides whether the run goes on.
// Off with globalThis.__3RS = { off: [ 'shadowdraw' ] } (read per walk).
export const FL_SFAST = 64, FL_CW = 128; // shadow.rs
const kCtx = Symbol( '3rs_shadowProgram' ); // on a WebGLProgram (three's internal object): its uniform lookups
const internals = new WeakMap(); // WebGLRenderer -> () => { gl, state, bindingStates, attributes, properties, info }, one object, renewed in place when the context is restored
const T16 = new Float32Array( 16 ); // the upload's value, as setValueM4's mat4array
// the open run (module state: one walk at a time; a nested render inside user code finds every run flushed)
let run = false, pending = false, rDm = null, rSrc = null, rSide = 0, rVer = 0, rMp = null, rProg = null, rCtx = null, rCP = null, rCS = false, rCI = false;
let rGeo = null, rIdx = false, rType = 0, rBpe = 0, rCw = false, prevB = 0, startB = 0, lastObj = null;

/** WebGLRenderer, at construction: how the shadow walk reaches the renderer's internals (render seam S7). */
export function shadowRegisterRenderer( renderer, get ) {

	internals.set( renderer, get );
	const cfg = globalThis.__3RS;
	if ( cfg !== undefined && cfg !== null ) cfg.shadowStats = shadowStats; // bench / test hook: only when the page set __3RS up

}

// three's bindingStates.setup, called so that it is never inlined into the caller. setup inlines needsUpdate, whose
// for-in over program.getAttributes() deoptimizes ("wrong map") about 25 times per render in pristine r187 too (one
// attributes object per program, each its own map). Inlined into a long loop here, every such deopt threw the whole
// loop's code away: the loop ran unoptimized until a background recompile, many times a render (Mac multi 10k:
// renderer CPU 40 ms per frame against 20 for three's loop; 3rs/reports/wasm-uploads.md). The call site below has
// seen two function literals (primed with a no-op on first use, enough calls for V8 to have given setupCall its
// feedback vector first), so its feedback is megamorphic and TurboFan keeps it a call.
function setupCall( fn, a, b, c, d, e ) { fn( a, b, c, d, e ); }
function setupCallNoop() {}
function setupCallPrime() { for ( let i = 0; i < 512; i ++ ) setupCall( setupCallNoop ); }
let setupPrimed = false;

// the program's uniforms the continuation touches; ok only for a program with a modelViewMatrix and none of the other
// per-object uniforms setProgram sets at every draw but modelMatrix (normalMatrix, receiveShadow): MeshDepthMaterial,
// and MeshDistanceMaterial (modelMatrix: a point light's walk carries each row's world matrix, S7b)
function progCtx( program ) {

	const map = program.getUniforms().map, mv = map.modelViewMatrix, mm = map.modelMatrix;
	return program[ kCtx ] = {
		ok: mv !== undefined && map.normalMatrix === undefined && map.receiveShadow === undefined,
		mvU: mv !== undefined ? mv : null, loc: mv !== undefined ? mv.addr : null,
		mmU: mm !== undefined ? mm : null, mmLoc: mm !== undefined ? mm.addr : null
	};

}

// before three or user code runs: the caches hold what stock's last draw left there
function flush() {

	if ( pending === true ) {

		const c = rCtx.mvU.cache, F = slab.F64;
		for ( let j = 0; j < 16; j ++ ) c[ j ] = F[ prevB + j ];
		const mm = rCtx.mmU;
		if ( mm !== null ) { const d = mm.cache; for ( let j = 0; j < 16; j ++ ) d[ j ] = F[ prevB + 18 + j ]; }
		rMp.receiveShadow = lastObj.receiveShadow;
		pending = false;

	}

}

// escape-hatch coverage (3rs/gate/README.md): the unit is one shadow walk, a (light, viewport) of a shadow pass.
// handled: the kernel walked it; declined: it went to three's JS (no current sync, user code ran since the
// sync, an unusual frustum, memory full). Not counted while the organ is switched off.
export const coverage = { handled: 0, declined: 0 };

export const shadowStats = { regrows: 0, walks: 0, crossings: 0, stock: 0, casters: 0, escapes: 0, resumes: 0, grows: 0, fast: 0, runs: 0, groups: 0, batched: 0, nested: 0, restale: 0 }; // S7c: groups, batched, nested; F1: restale

// ---- Object3D state --------------------------------------------------------------------------

// an object without a slot (matrix organ off) gets the plain own property stock has
const _ownProp = { value: undefined, writable: true, enumerable: true, configurable: true };

function own( o, name, v ) {

	_ownProp.value = v;
	Object.defineProperty( o, name, _ownProp );
	_ownProp.value = undefined;

}

export function setCastShadow( o, v ) {

	const p = recordOf( o );
	if ( p === undefined || borrows( o, o[ kCastShadow ], v ) ) { own( o, 'castShadow', v ); touched( o ); return; }
	if ( touchColumn !== null && o[ kCastShadow ] !== v ) touched( o ); // ( applications write the same again in every frame )
	o[ kCastShadow ] = v;
	if ( v ) MEM_U8[ p + R_SF ] |= SF_CAST; else MEM_U8[ p + R_SF ] &= ~ SF_CAST;

}

export function setReceiveShadow( o, v ) {

	const p = recordOf( o );
	if ( p === undefined || borrows( o, o[ kReceiveShadow ], v ) ) { own( o, 'receiveShadow', v ); touched( o ); return; }
	if ( touchColumn !== null && o[ kReceiveShadow ] !== v ) touched( o );
	o[ kReceiveShadow ] = v;
	if ( v ) MEM_U8[ p + R_SF ] |= SF_RECEIVE; else MEM_U8[ p + R_SF ] &= ~ SF_RECEIVE;

}

let noopBefore = null, noopAfter = null;

export function shadowRegister( proto ) {

	noopBefore = proto.onBeforeShadow;
	noopAfter = proto.onAfterShadow;

}

// S7c: BatchedMesh's prototype and its own methods as the module defined them (BatchedMesh's constructor hands them
// over: its module's _stock). Its onBeforeShadow is three's code: the walk runs it in place, at stock's moment, and goes on
let bmProto = null, bmBefore = null, bmUpdate = null, bmMatrixAt = null, bmSphereAt = null;

export function shadowRegisterBatched( proto, stock ) {

	bmProto = proto; bmBefore = stock.onBeforeShadow; bmUpdate = stock.updateDrawParameters;
	bmMatrixAt = stock.getMatrixAt; bmSphereAt = stock.getBoundingSphereAt;

}

// The hooks of `object` are BatchedMesh's own, unpatched, on an unpatched prototype, and nothing in them reaches user
// code (customSort, an overridden getMatrixAt / getBoundingSphereAt, which _updateDrawParameters calls)
function batchedOwn( object ) {

	return bmProto !== null && object.isBatchedMesh === true && Object.getPrototypeOf( object ) === bmProto &&
		bmProto.onBeforeShadow === bmBefore && bmProto._updateDrawParameters === bmUpdate && bmProto.getMatrixAt === bmMatrixAt &&
		bmProto.getBoundingSphereAt === bmSphereAt && bmProto.onAfterShadow === noopAfter &&
		hasOwn.call( object, 'onBeforeShadow' ) === false && hasOwn.call( object, 'onAfterShadow' ) === false &&
		hasOwn.call( object, '_updateDrawParameters' ) === false && hasOwn.call( object, 'getMatrixAt' ) === false &&
		hasOwn.call( object, 'getBoundingSphereAt' ) === false && ( ! object.sortObjects || object.customSort === null ) &&
		Array.isArray( object.material ) === false;

}

const hasOwn = Object.prototype.hasOwnProperty;

// ---- per render ------------------------------------------------------------------------------

// First statement of WebGLShadowMap.render. Nothing to hand over any more (S3): each walk asks the frame
// context. Returns 0 if the organ cannot run at all (the kernel is not there), else the render stamp the pass begins
// under: a later one means a render ran inside the pass (one that threw does not reach its end, where the epoch moves).
export function shadowBegin() {

	if ( ex === null ) ex = slab.kernel;
	return ex !== null ? renderStampNow() : 0;

}

// WebGLShadowMap.renderObject for one object that is visible and whose ancestors are, without the
// descent into its children (r187, verbatim apart from the names of the shadow map's internals and worldOf( object ) for object.matrixWorld).
// The hooks are three's own when it starts (the caller checked); the user code in here may give the object others.
function stockOne( object, camera, shadowCamera, light, layers, type, frustum, renderer, objects, getDepthMaterial ) {

	const visible = object.layers.test( layers );

	if ( visible && ( object.isMesh || object.isLine || object.isPoints ) ) {

		if ( ( object.castShadow || ( object.receiveShadow && type === VSMShadowMap ) ) && ( ! object.frustumCulled || object.intersectsFrustum( frustum ) ) ) {

			mvW( object ).multiplyMatrices( shadowCamera.matrixWorldInverse, worldOf( object ) ); // 3rs S4: modelViewMatrix without handing it out

			const geometry = objects.update( object );
			const material = object.material;

			if ( Array.isArray( material ) ) {

				const groups = geometry.groups;

				for ( let k = 0, kl = groups.length; k < kl; k ++ ) {

					const group = groups[ k ];
					const groupMaterial = material[ group.materialIndex ];

					if ( groupMaterial && groupMaterial.visible ) {

						const depthMaterial = getDepthMaterial( object, groupMaterial, light, type );

						object.onBeforeShadow( renderer, object, camera, shadowCamera, geometry, depthMaterial, group );

						renderer.renderBufferDirect( shadowCamera, null, geometry, depthMaterial, object, group );

						object.onAfterShadow( renderer, object, camera, shadowCamera, geometry, depthMaterial, group );

					}

				}

			} else if ( material.visible ) {

				const depthMaterial = getDepthMaterial( object, material, light, type );

				object.onBeforeShadow( renderer, object, camera, shadowCamera, geometry, depthMaterial, null );

				renderer.renderBufferDirect( shadowCamera, null, geometry, depthMaterial, object, null );

				object.onAfterShadow( renderer, object, camera, shadowCamera, geometry, depthMaterial, null );

			}

		}

	}

}

// S7c: a later group of a material-array Mesh whose depth material is the one the previous group's draw set up, with
// the same fields (RENDER-SEAM §6, shadow form: same object, so the same matrices, front face and binding): stock's
// renderBufferDirect would only compute the group's range and draw it. This is that part of it, verbatim in effect
let gStart = 0;

// renderBufferDirect's range for a group of a non-wireframe draw: the count (gStart the start); < 0 or Infinity: stock
// returns before bindingStates.setup and draws nothing
function groupRange( geometry, group ) {

	const index = geometry.index, drawRange = geometry.drawRange, position = geometry.attributes.position;
	let drawStart = Math.max( drawRange.start, group.start );
	let drawEnd = Math.min( drawRange.start + drawRange.count, group.start + group.count );
	if ( index !== null ) { drawStart = Math.max( drawStart, 0 ); drawEnd = Math.min( drawEnd, index.count ); } else if ( position !== undefined && position !== null ) { drawStart = Math.max( drawStart, 0 ); drawEnd = Math.min( drawEnd, position.count ); }
	gStart = drawStart;
	return drawEnd - drawStart;

}

// Three uploads a matrix with a NaN in it at every draw: the later groups of such a mesh are three's too ( a NaN in the world matrix is one in the modelView )
function hasNaN( b ) { const F = slab.F64; let s = 0; for ( let j = 0; j < 16; j ++ ) s += F[ b + j ]; return s !== s; }

function groupDraw( I, geometry, group ) {

	const drawCount = groupRange( geometry, group ), drawStart = gStart, index = geometry.index;
	if ( drawCount < 0 || drawCount === Infinity ) return;
	I.textures.resetTextureUnits(); // as setProgram (see cont)
	if ( index !== null ) { const a = I.attributes.get( index ); I.gl.drawElements( 4, drawCount, a.type, drawStart * a.bytesPerElement ); } else I.gl.drawArrays( 4, drawStart, drawCount );
	const info = I.info.render;
	info.calls ++;
	info.triangles += drawCount / 3;
	shadowStats.groups ++;

}

// ... and a whole material-array Mesh whose row the kernel flagged continues an open run (S7c): its first drawn group as cont() draws a row, the others as
// groupDraw. True: all of it is drawn (the run is where the last group left it). False: the walk goes on with this mesh where GK says: group g, whose
// depth material may be there already ( getDepthMaterial has run for it, perhaps user code in it ).
const GK = { g: - 1, n: 0, groups: null, geometry: null, material: null, d: null };
function handOver( g, n, groups, geometry, material, d ) { GK.g = g; GK.n = n; GK.groups = groups; GK.geometry = geometry; GK.material = material; GK.d = d; return false; }

function contGroups( object, material, lf, b ) {

	const w = WK, I = w.I, gl = I.gl, epoch = w.epoch, geometry = object[ kGeometry ];
	mvPublishShadowAt( object, b );
	const groups = geometry.groups;

	for ( let g = 0, n = groups.length, drawn = 0; g < n; g ++ ) {

		const group = groups[ g ], m = material[ group.materialIndex ];
		if ( ! m || ! m.visible ) continue;

		if ( m !== rSrc ) {

			const d = w.ctx.getDepthMaterial( object, m, w.light, w.type );
			if ( epoch !== mvEpoch || d !== rDm || d.side !== rSide || d.version !== rVer || d.wireframe !== false || d.clippingPlanes !== rCP || d.clipShadows !== rCS || d.clipIntersection !== rCI ) return handOver( g, n, groups, geometry, material, d );
			rSrc = m;

		}

		const count = groupRange( geometry, group ), start = gStart;
		if ( count < 0 || count === Infinity || ( drawn === 1 && hasNaN( b ) ) ) return handOver( g, n, groups, geometry, material, rDm ); // three sets the uniforms and draws nothing

		if ( drawn ++ === 0 ) {

			// as cont(): modelViewMatrix, modelMatrix, texture units, front face, the geometry
			const F = slab.F64, p = prevB;
			startB = b;
			let j = 0;
			while ( j < 16 && F[ b + j ] === F[ p + j ] ) j ++;
			if ( j < 16 ) { for ( let i = 0; i < 16; i ++ ) T16[ i ] = F[ b + i ]; gl.uniformMatrix4fv( rCtx.loc, false, T16 ); }
			if ( rCtx.mmLoc !== null ) {

				j = 18;
				while ( j < 34 && F[ b + j ] === F[ p + j ] ) j ++;
				if ( j < 34 ) { for ( let i = 0; i < 16; i ++ ) T16[ i ] = F[ b + 18 + i ]; gl.uniformMatrix4fv( rCtx.mmLoc, false, T16 ); }

			}
			if ( pending === false ) I.textures.resetTextureUnits();
			prevB = b; lastObj = object; pending = true;
			const cw = ( lf & FL_CW ) !== 0;
			if ( cw !== rCw ) { I.state.setFlipSided( ( rSide === BackSide ) !== cw ); rCw = cw; }

			if ( geometry !== rGeo ) {

				const index = geometry.index;
				setupCall( I.bindingStates.setup, object, rDm, rProg, geometry, index );
				rGeo = geometry; rIdx = index !== null;
				if ( rIdx === true ) { const a = I.attributes.get( index ); rType = a.type; rBpe = a.bytesPerElement; }

			}
			shadowStats.fast ++;

		} else shadowStats.groups ++;

		if ( rIdx === true ) gl.drawElements( 4, count, rType, start * rBpe ); else gl.drawArrays( 4, start, count );
		const info = I.info.render;
		info.calls ++;
		info.triangles += count / 3;

		if ( epoch !== mvEpoch ) { // an upload callback in setup

			object.onAfterShadow( w.ctx.renderer, object, w.camera, w.shadowCamera, geometry, rDm, group );
			return handOver( g + 1, n, groups, geometry, material, null );

		}

	}

	return true;

}

// User code is about to run at order position k (a hook, or an intersectsFrustum of the user's): from
// here on stock's own recursive walk finishes this traversal, so whatever that code changes is seen
// exactly as stock sees it. The path down to k is taken from the order arena before anything runs. The
// user epoch moves first (RENDER-SEAM §7.1): nothing synced before this stands for the rest of the render.
function resume( ord, k, camera, shadowCamera, light, layers, type, ctx ) {

	shadowStats.resumes ++;

	const objs = ord.objs, at = ord.ptr >>> 2, U32 = slab.U32; // nothing allocates before the path is read
	const chain = [];

	for ( let pos = k; pos !== 0; ) {

		const parentPos = U32[ at + pos * 3 + 2 ];
		let index = 0;
		for ( let q = parentPos + 1; q !== pos; q = U32[ at + q * 3 + 1 ] ) index ++;

		const children = kidsOf( objs[ parentPos ] );
		chain.push( children, index, children.length );
		pos = parentPos;

	}

	userCode();

	const renderObject = ctx.renderObject;

	renderObject( objs[ k ], camera, shadowCamera, light, layers, type );

	for ( let j = 0; j < chain.length; j += 3 ) {

		const children = chain[ j ];

		for ( let i = chain[ j + 1 ] + 1, l = chain[ j + 2 ]; i < l; i ++ ) {

			renderObject( children[ i ], camera, shadowCamera, light, layers, type );

		}

	}

}

// the walk's output block: `stride` f64 per row of the table's capacity, the first `keep` rows kept
function ensureMV( t, keep, stride ) {

	let m = t[ kMV ];
	if ( m === undefined ) m = t[ kMV ] = { b: 0, cap: 0, stride };
	if ( m.stride !== stride ) { if ( m.b !== 0 ) slab.free( m.b ); m.b = 0; m.cap = 0; m.stride = stride; keep = 0; } // (never within a walk)
	if ( m.cap >= t.cap ) return true;

	const bytes = stride * 8;
	let b;
	try { b = slab.mallocFor( t.owner, t.cap * bytes ); } catch ( e ) { if ( e instanceof slab.OutOfMemory ) return false; throw e; }
	if ( m.b !== 0 ) { if ( keep > 0 ) slab.U8.copyWithin( b, m.b, m.b + keep * bytes ); slab.free( m.b ); }
	m.b = b; m.cap = t.cap;
	return true;

}

/**
 * The scene walk of the shadow pass for one light and one viewport (cube face, cascade).
 *
 * `ok` is what shadowBegin returned. Returns false if nothing was done (the caller runs stock renderObject on
 * the scene), true if every caster has been drawn.
 */
export function shadowWalk( ok, scene, camera, shadowCamera, light, layers, type, frustum, ctx ) {

	// S7c: a render made inside a walk (from user code in a hook, an upload callback or a texture's onUpdate, as a mirror
	// does) gets stock's walks: the run state and WK are this module's, and the walk under way reads them again after
	// that code returns (cont's flush, its hand-over to stock)
	let r;
	if ( walking === true ) { shadowStats.nested ++; r = false; } else {

		const ord = ok !== 0 ? orderOf( scene ) : null;
		if ( ord !== null ) ord.busy ++; // user code may run in there and have the tree traversed: the record stays as it is (slab.js, buildOrder)
		walking = true; pass.depth ++;
		try { r = walk( ok, ord, camera, shadowCamera, light, layers, type, frustum, ctx ); } finally { // hold nothing of this scene or renderer until the next walk, whenever that is

			walking = false; if ( -- pass.depth === 0 ) pass.swapped = null;
			if ( ord !== null ) ord.busy --;
			const w = WK;
			// it threw (r not set): within a run the matrix caches are behind what was uploaded
			if ( r === undefined && pending === true ) { lastObj = w.objs[ slab.U32[ w.OPOS + ( prevB - w.mvAt ) / w.stride ] ]; flush(); }
			if ( r === undefined && startB !== prevB ) { rCtx.mvU.cache.length = 0; if ( rCtx.mmU !== null ) rCtx.mmU.cache.length = 0; } // in an upload
			startB = prevB = 0; GK.g = - 1; GK.groups = GK.geometry = GK.material = GK.d = null;
			if ( w.I !== null ) w.I = w.ord = w.objs = w.camera = w.shadowCamera = w.light = w.layers = w.ctx = null;
			run = pending = false;
			rDm = rSrc = rMp = rProg = rCtx = rCP = rGeo = lastObj = null;

		}

	}

	if ( r === false ) shadowCode(); // three's own walk draws this pass: onBeforeShadow / onAfterShadow may run (render seam)
	return r;

}

let walking = false;

// a walk's parameters (frustum, root, layers, its table and output block, the light camera's view matrix)
function walkInputs( frustum, ord, layers, type, stamp, t, shadowCamera, point ) {

	const F64 = slab.F64, U32 = slab.U32;
	const planes = frustum.planes;

	for ( let j = 0; j < 6; j ++ ) {

		const plane = planes[ j ], n = plane.normal, p = P_F64 + j * 4;
		F64[ p ] = n.x; F64[ p + 1 ] = n.y; F64[ p + 2 ] = n.z; F64[ p + 3 ] = plane.constant;

	}

	U32[ P_U32 ] = ord.ptr;
	U32[ P_U32 + 1 ] = ord.count;
	slab.I32[ P_U32 + 2 ] = layers.mask;
	U32[ P_U32 + 3 ] = ( type === VSMShadowMap ? 1 : 0 ) | ( point ? 2 : 0 ); // shadow.rs R_VSM, R_POINT
	U32[ P_U32 + 4 ] = stamp;
	U32[ P_U32 + 5 ] = 0; // walk from the root (the kernel then also starts its counters: plain, same, prevGeometry)
	U32[ P_U32 + 7 ] = t.h;
	U32[ P_U32 + 8 ] = t[ kMV ].b;
	const mvi = shadowCamera.matrixWorldInverse.elements;
	for ( let j = 0; j < 16; j ++ ) F64[ P_MVI + j ] = mvi[ j ];

}

function walk( ok, ord, camera, shadowCamera, light, layers, type, frustum, ctx ) {

	if ( organOff( 'shadow' ) ) return false;
	if ( ok === 0 ) { coverage.declined ++; return false; }

	shadowStats.walks ++;

	// which viewport (cube face, cascade) of its light this walk is: the walks of a LightShadow in one render() come
	// in face order (WebGLShadowMap: for face < _viewportCount), declined ones included
	const shadow = light.shadow, now = renderStampNow();
	let face = 0;
	if ( shadow[ kFaceStamp ] === now ) face = ++ shadow[ kFace ]; else { shadow[ kFaceStamp ] = now; shadow[ kFace ] = 0; }

	const renderer = ctx.renderer, objects = ctx.objects, getDepthMaterial = ctx.getDepthMaterial;

	// the frame context: the sync of the render under way, by this renderer, for this scene as it is now
	// (a patched renderBufferDirect may change anything at any draw, unless it says that it only looks on: `fn.__3rsObserver = true`)
	const depth = ord === null || ok !== now || ord.partial === true || ( mvPatched( renderer ) && renderer.renderBufferDirect.__3rsObserver !== true ) ? - 1 : renderCurrent( objects, ord );

	if ( depth < 0 || Object.getPrototypeOf( frustum ) !== Frustum.prototype || hasOwn.call( frustum, 'intersectsObject' ) || hasOwn.call( frustum, 'intersectsSphere' ) ) {

		shadowStats.stock ++;
		coverage.declined ++;
		return false;

	}

	const stamp = now; // renderCurrent: the stamp last issued is this sync's

	// held world matrices written since cull compared them, by code the epoch does not count: CF_STALE, stock's here (F1)
	shadowStats.restale += cullHeldRecheck( ord, stamp );
	// the same for the geometries' draw ranges, indices and spheres. False: a getter among them threw, or rendered
	if ( cullGeometryRecheck( ord, stamp ) === false || renderCurrent( objects, ord ) !== depth ) { shadowStats.stock ++; coverage.declined ++; return false; }

	if ( bPARAMS === 0 ) {

		bPARAMS = slab.tryMalloc( 368 );
		if ( bPARAMS === 0 ) { shadowStats.stock ++; coverage.declined ++; return false; }
		P_F64 = bPARAMS / 8; P_U32 = ( bPARAMS + 192 ) / 4; P_MVI = ( bPARAMS + 232 ) / 8;

	}

	// this (light, viewport)'s table: rows of the last walk are what it needs (the kernel asks for more)
	const t = shadowDrawItems( shadow, face );
	const point = light.isPointLight === true, stride = point ? MV_STRIDE_POINT : MV_STRIDE;
	if ( t.begin() === false || t.reserve( 64 ) === false || ensureMV( t, 0, stride ) === false ) {

		t.drop(); shadowStats.stock ++; coverage.declined ++; return false; // memory full: this walk is stock's

	}

	// parameters. A getter on the light's camera or layers may allocate and grow the memory: the writes after it
	// would go to dead arrays and the kernel would read the last walk's values. Written again with fresh arrays if
	// the memory moved under them (the same reads again); moved twice: this walk is stock's.

	let g0 = slab.generation;
	walkInputs( frustum, ord, layers, type, stamp, t, shadowCamera, point );

	if ( slab.generation !== g0 ) {

		shadowStats.regrows ++;
		g0 = slab.generation;
		walkInputs( frustum, ord, layers, type, stamp, t, shadowCamera, point );
		if ( slab.generation !== g0 ) { t.drop(); shadowStats.stock ++; coverage.declined ++; return false; }

	}

	for ( ; ; ) {

		ex.shadow_run( bPARAMS );
		shadowStats.crossings ++;
		slab.crossings ++;
		if ( slab.U32[ P_U32 + 6 ] !== NEED_ROWS ) break;
		// the table is full: grow it (and the output block, keeping its rows), the kernel goes on where it stopped
		t.kernelRows();
		if ( t.reserve( t.cap * 2 ) === false || ensureMV( t, t.n, stride ) === false ) {

			// memory full mid-walk: nothing has been drawn yet, so the whole walk is stock's
			t.drop(); shadowStats.stock ++; coverage.declined ++; return false;

		}

		shadowStats.grows ++;
		slab.U32[ P_U32 + 8 ] = t[ kMV ].b;

	}

	coverage.handled ++;
	// S7b: a walk whose plain casters mostly share the previous one's geometry: the next renders of this scene sync the
	// geometry facts (cull.js), which a scene whose main lists the submit organ declines (local clipping, unique
	// materials) would not otherwise have. Not where most plain casters change geometry (unique geometries): there a
	// continuation still pays getDepthMaterial and bindingStates.setup per draw, and the Mac gained nothing
	// (render-s7b.md, ceiling B), so that scene keeps trunk's cost
	const same = slab.U32[ P_U32 + 42 ];
	if ( same >= SHADOW_FACTS_MIN && same * 2 >= slab.U32[ P_U32 + 9 ] && organOff( 'shadowdraw' ) === false && mvPatched( renderer ) === false ) ord.shadowFacts = stamp;
	t.kernelRows();
	t.len[ 0 ] = slab.U32[ ( t.h >>> 2 ) + 6 ];
	t.finish( stamp, depth );

	// Nothing above allocated after the kernel's last return; three's own code below may (objects.update, the
	// stock path of an escape), which replaces the arrays: they are re-read when slab.generation moves.

	const n = t.n;
	let U32 = slab.U32, U8 = MEM_U8, gen = slab.generation;
	const objs = ord.objs;
	const OPOS = t.OPOS, LF = t.LF, mvAt = t[ kMV ].b >>> 3;
	const epoch = mvEpoch;

	shadowStats.casters += n;

	// S7: runs in this walk at all? (a patched renderBufferDirect is user code at every draw). S7b: point lights (the
	// rows carry the world matrix for modelMatrix) and local clipping (clipping.setState with useCache is idempotent
	// within a run: same depth material, same camera, same clipping fields; RENDER-SEAM §6, shadow form) take runs too
	const runs = organOff( 'shadowdraw' ) === false && internals.has( renderer ) && mvPatched( renderer ) === false;
	// S7c: the groups of material arrays (groupDraw needs the renderer's internals, as runs do) and BatchedMesh's own hook
	const groupsOn = runs === true && organOff( 'shadowgroups' ) === false, batchedOn = organOff( 'shadowbatched' ) === false;
	let I = null;
	run = false; pending = false;
	if ( runs === true ) {

		I = internals.get( renderer )();
		const w = WK;
		w.I = I; w.ord = ord; w.objs = objs; w.camera = camera; w.shadowCamera = shadowCamera; w.light = light; w.layers = layers; w.type = type;
		w.ctx = ctx; w.OPOS = OPOS; w.LF = LF; w.mvAt = mvAt; w.epoch = epoch; w.stride = stride; w.point = point; w.groups = groupsOn;

	}

	for ( let r = 0; r < n; r ++ ) {

		// S7: rows that continue the open run are drawn by cont(); it stops before the first one that does not
		if ( run === true ) {

			// in pieces of RUN_PIECE rows, see there (cont keeps its state in this module between calls)
			let end = 0;
			do { end = r + RUN_PIECE < n ? r + RUN_PIECE : n; r = cont( r, end ); } while ( r === end && end < n );
			if ( r < 0 ) return true; // user code ran inside a continuation draw: cont handed the rest to stock
			if ( r >= n ) break;
			if ( slab.generation !== gen ) { U32 = slab.U32; U8 = slab.U8; gen = slab.generation; }

		}

		flush(); run = false;

		if ( slab.generation !== gen ) { U32 = slab.U32; U8 = slab.U8; gen = slab.generation; }

		const k = U32[ OPOS + r ];
		const lf = U8[ LF + r ];
		const object = objs[ k ];
		const from = GK.g; // S7c: >= 0 where contGroups left this mesh to us ( user code may have run since: no look at its hooks or fields again )

		let hooked = false;
		if ( from < 0 && ( object.onBeforeShadow !== noopBefore || object.onAfterShadow !== noopAfter ) ) {

			// S7c: BatchedMesh's own onBeforeShadow is three's code: run in place below (its row is always FL_STOCKPOS)
			if ( ( lf & FL_STOCKPOS ) === 0 || batchedOn === false || batchedOwn( object ) === false ) {

				resume( ord, k, camera, shadowCamera, light, layers, type, ctx );
				return true;

			}

			hooked = true;

		}

		if ( ( lf & FL_STOCKPOS ) !== 0 ) {

			if ( ( object.isMesh || object.isLine || object.isPoints ) && object.intersectsFrustum[ kStockFrustum ] !== true ) {

				resume( ord, k, camera, shadowCamera, light, layers, type, ctx );
				return true;

			}

			shadowStats.escapes ++;
			if ( hooked === true ) shadowStats.batched ++;
			stockOne( object, camera, shadowCamera, light, layers, type, frustum, renderer, objects, getDepthMaterial );
			if ( epoch !== mvEpoch ) { resumeAfter( ord, object, camera, shadowCamera, light, layers, type, ctx ); return true; }
			continue;

		}

		// the kernel has made stock's tests; what follows is the body of stock's `if`. The kernel has also
		// computed object.modelViewMatrix.multiplyMatrices( shadowCamera.matrixWorldInverse, matrixWorld ) into the
		// walk's block at the row: made public here, at the stock moment (mv.js)

		const b = mvAt + r * stride;
		if ( from < 0 ) mvPublishShadowAt( object, b );

		const geometry = from >= 0 ? GK.geometry : ( lf & FL_UPDATE ) !== 0 ? objects.update( object ) : object[ kGeometry ]; // a no-op for every later user of the same geometry
		const material = from >= 0 ? GK.material : object[ kMaterial ];

		if ( Array.isArray( material ) ) {

			const groups = from >= 0 ? GK.groups : geometry.groups;
			// S7c: a group whose depth material is the previous group draw's, with the same fields, is drawn by groupDraw.
			// A plain Mesh only (skinning, morphs and instancing upload per draw in setProgram / renderBufferDirect)
			const bare = groupsOn === true && object.isMesh === true && object.isSkinnedMesh !== true && object.isInstancedMesh !== true &&
				object.isBatchedMesh !== true && object.morphTargetInfluences === undefined && hasNaN( b ) === false;
			let gd = null, gm = null, gSide = 0, gVer = 0, gCP = null, gCS = false, gCI = false, c = 0;
			let has = from >= 0 ? GK.d : null; // group `from`'s depth material
			const gl = from >= 0 ? GK.n : groups.length;
			if ( from >= 0 ) { GK.g = - 1; GK.groups = GK.geometry = GK.material = GK.d = null; }

			for ( let g = from >= 0 ? from : 0; g < gl; g ++ ) {

				const group = groups[ g ];
				const groupMaterial = material[ group.materialIndex ];

				if ( has !== null || ( groupMaterial && groupMaterial.visible ) ) {

					const depthMaterial = has !== null ? has : getDepthMaterial( object, groupMaterial, light, type );
					has = null; gm = groupMaterial;

					if ( depthMaterial === gd && depthMaterial.side === gSide && depthMaterial.version === gVer && depthMaterial.wireframe === false &&
						depthMaterial.clippingPlanes === gCP && depthMaterial.clipShadows === gCS && depthMaterial.clipIntersection === gCI && epoch === mvEpoch ) {

						groupDraw( I, geometry, group );
						continue;

					}

					// ( user code in the draw of an earlier group, or in the update, may have given the object hooks: from here on all of it is stock's )
					if ( epoch !== mvEpoch ) object.onBeforeShadow( renderer, object, camera, shadowCamera, geometry, depthMaterial, group );
					renderer.renderBufferDirect( shadowCamera, null, geometry, depthMaterial, object, group );
					if ( epoch !== mvEpoch ) object.onAfterShadow( renderer, object, camera, shadowCamera, geometry, depthMaterial, group );
					// (only after a draw that bound this geometry: stock returns before setup for an empty range)
					if ( bare === true && epoch === mvEpoch && depthMaterial.wireframe === false && ( c = groupRange( geometry, group ) ) >= 0 && c !== Infinity ) { gd = depthMaterial; gSide = depthMaterial.side; gVer = depthMaterial.version; gCP = depthMaterial.clippingPlanes; gCS = depthMaterial.clipShadows; gCI = depthMaterial.clipIntersection; } else gd = null;

				}

			}

			// the last draw set up `gd`: the next caster can continue it
			if ( gd !== null && ( lf & FL_SFAST ) !== 0 && epoch === mvEpoch && ( point ? object.customDistanceMaterial : object.customDepthMaterial ) === undefined ) startRun( gd, gm, geometry, lf, b, object, I, point );

		} else if ( material.visible ) {

			const depthMaterial = getDepthMaterial( object, material, light, type );

			if ( epoch !== mvEpoch ) object.onBeforeShadow( renderer, object, camera, shadowCamera, geometry, depthMaterial, null );
			renderer.renderBufferDirect( shadowCamera, null, geometry, depthMaterial, object, null );
			if ( epoch !== mvEpoch ) object.onAfterShadow( renderer, object, camera, shadowCamera, geometry, depthMaterial, null );

			// S7: three drew it; a run can start here
			if ( runs === true && ( lf & FL_SFAST ) !== 0 && epoch === mvEpoch && ( point ? object.customDistanceMaterial : object.customDepthMaterial ) === undefined ) startRun( depthMaterial, material, geometry, lf, b, object, I, point );

		}

		// three ran user code inside that caster's update or draw (an upload callback, onBeforeCompile, ...:
		// the render seam's sites bump the user epoch): nothing the kernel decided ahead of it stands
		if ( epoch !== mvEpoch ) { run = false; resumeAfter( ord, object, camera, shadowCamera, light, layers, type, ctx ); return true; }

	}

	flush(); run = false;
	return true;

}

// three has just drawn this caster (renderBufferDirect, no user code since the walk's last check): its caches now hold
// this row's values. A run starts if the next continuation draws are provable.
function startRun( dm, material, geometry, lf, b, object, I, point ) {

	if ( dm.wireframe !== false ) return;
	const mp = I.properties.get( dm ), program = mp.currentProgram;
	let c = program[ kCtx ];
	if ( c === undefined ) c = progCtx( program );
	if ( c.ok !== true || ( c.mmU !== null && point !== true ) ) return; // a modelMatrix only a point light's rows carry
	run = true; pending = false;
	rDm = dm; rSrc = material; rSide = dm.side; rVer = dm.version; rMp = mp; rProg = program; rCtx = c;
	rCP = dm.clippingPlanes; rCS = dm.clipShadows; rCI = dm.clipIntersection;
	rGeo = geometry; rCw = ( lf & FL_CW ) !== 0; prevB = startB = b; lastObj = object;
	const index = geometry.index;
	rIdx = index !== null;
	if ( rIdx === true ) { const a = I.attributes.get( index ); rType = a.type; rBpe = a.bytesPerElement; }
	shadowStats.runs ++;

}

// Rows per call of cont(). One call for a whole walk is one call a frame: V8 then has only an on-stack-replaced version
// of its loop, which bails out at the loop's end in every frame, until the function's own optimized code comes: with S7c's
// longer loop after frame 80 to 150 in 51 of 73 pages (release3-mac.md). Called often, it has that code in the first frames
const RUN_PIECE = 256;

// the walk under way, for cont() (one module object, its fields set per walk)
const WK = { I: null, ord: null, objs: null, camera: null, shadowCamera: null, light: null, layers: null, type: 0, ctx: null, OPOS: 0, LF: 0, mvAt: 0, epoch: 0, stride: MV_STRIDE, point: false, groups: false };

// Continuation draws of the open run from row r: each row is drawn as stock's renderBufferDirect would draw it after
// the previous one (RENDER-SEAM §6 lemma, shadow form). Stops before the first row that needs anything else (a hook,
// a stock-decided entry, the first user of a geometry, a row the kernel could not prove, a customDepthMaterial,
// another depth material / side / version, wireframe) and returns it; returns -1 if user code ran inside a draw (an
// upload callback in bindingStates.setup: the rest of the walk is then stock's, as in trunk).
function cont( r, n ) {

	if ( setupPrimed === false ) { setupPrimed = true; setupCallPrime(); beforeUserCode( flush ); } // see setupCall
	const w = WK, I = w.I, gl = I.gl, objs = w.objs, OPOS = w.OPOS, LF = w.LF, mvAt = w.mvAt;
	const light = w.light, type = w.type, getDepthMaterial = w.ctx.getDepthMaterial, epoch = w.epoch;
	const ord = w.ord, camera = w.camera, shadowCamera = w.shadowCamera, layers = w.layers, ctx = w.ctx; // for a hand-over after user code (which may have rendered)
	const dm = rDm, side = rSide, ver = rVer, loc = rCtx.loc, mmLoc = rCtx.mmLoc, stride = w.stride, point = w.point;
	const cp = rCP, cs = rCS, ci = rCI;
	let src = rSrc, prev = prevB, cw0 = rCw, geo0 = rGeo, idx = rIdx, ty = rType, bpe = rBpe, last = lastObj, pend = pending, fast = 0;
	let info = I.info.render;
	let U32 = slab.U32, U8 = MEM_U8, F = slab.F64, gen = slab.generation;

	for ( ; r < n; r ++ ) {

		if ( slab.generation !== gen ) { U32 = slab.U32; U8 = slab.U8; F = slab.F64; gen = slab.generation; }
		const lf = U8[ LF + r ];
		if ( ( lf & ( FL_SFAST | FL_STOCKPOS | FL_UPDATE ) ) !== FL_SFAST ) break;
		const object = objs[ U32[ OPOS + r ] ];
		if ( object.onBeforeShadow !== noopBefore || object.onAfterShadow !== noopAfter || ( point ? object.customDistanceMaterial : object.customDepthMaterial ) !== undefined ) break;
		const material = object[ kMaterial ], b = mvAt + r * stride;

		if ( material !== src ) {

			if ( Array.isArray( material ) ) {

				if ( w.groups === false ) break;
				rSrc = src; prevB = prev; rCw = cw0; rGeo = geo0; rIdx = idx; rType = ty; rBpe = bpe; lastObj = last; pending = pend;
				const all = contGroups( object, material, lf, b );
				src = rSrc; prev = prevB; cw0 = rCw; geo0 = rGeo; idx = rIdx; ty = rType; bpe = rBpe; last = lastObj; pend = pending; info = I.info.render;
				if ( all === true ) continue;
				break;

			}

			if ( ! material.visible ) { mvPublishShadowAt( object, b ); continue; } // stock draws nothing for it
			// stock's getDepthMaterial; if it gives something the run cannot continue with, the walk calls it again for
			// this row (the same writes: no version moves, the variant cache is filled already)
			const g = object[ kGeometry ]; // stock's renderObject has it before getDepthMaterial
			prevB = prev; lastObj = last; pending = pend; // user code in there (a getter) finds the caches current (flush, before it runs)
			const d = getDepthMaterial( object, material, light, type );
			if ( epoch !== mvEpoch ) {

				// S7c: user code ran inside getDepthMaterial (a getter that renders: GL state is no longer the run's). Stock
				// draws this caster with that depth material next: so does this, then stock's walk takes over
				shadowStats.fast += fast;
				run = false;
				mvPublishShadowAt( object, b );
				object.onBeforeShadow( ctx.renderer, object, camera, shadowCamera, g, d, null );
				ctx.renderer.renderBufferDirect( shadowCamera, null, g, d, object, null );
				object.onAfterShadow( ctx.renderer, object, camera, shadowCamera, g, d, null );
				resumeAfter( ord, object, camera, shadowCamera, light, layers, type, ctx );
				return - 1;

			}

			// (S7b) getDepthMaterial copies the source's clipping fields onto the depth material: setProgram's
			// clipping.setState is the run's only if they are the run's
			if ( d !== dm || d.side !== side || d.version !== ver || d.wireframe !== false || d.clippingPlanes !== cp || d.clipShadows !== cs || d.clipIntersection !== ci ) break;
			src = material;
			// getDepthMaterial reads the material (a getter there may allocate): the block below is read through F
			if ( slab.generation !== gen ) { U32 = slab.U32; U8 = slab.U8; F = slab.F64; gen = slab.generation; }

		}

		mvPublishShadowAt( object, b );

		// setProgram: the modelViewMatrix where arraysEqual fails against the cache (the previous draw's value)
		startB = b;
		let j = 0;
		while ( j < 16 && F[ b + j ] === F[ prev + j ] ) j ++;
		if ( j < 16 ) { for ( let i = 0; i < 16; i ++ ) T16[ i ] = F[ b + i ]; gl.uniformMatrix4fv( loc, false, T16 ); }
		if ( mmLoc !== null ) {

			// S7b, a point light's distance material: setProgram's modelMatrix (object.matrixWorld) where arraysEqual fails
			let q = 0;
			while ( q < 16 && F[ b + 18 + q ] === F[ prev + 18 + q ] ) q ++;
			if ( q < 16 ) { for ( let i = 0; i < 16; i ++ ) T16[ i ] = F[ b + 18 + i ]; gl.uniformMatrix4fv( mmLoc, false, T16 ); }

		}
		if ( pend === false ) I.textures.resetTextureUnits(); // as setProgram, for the first draw of the run without it (see submit.js)
		prevB = b; lastObj = object; pending = true; // for shadowWalk, should something below throw, and for user code in setup (flush)
		// setMaterial: only the front face can change within a run
		const cw = ( lf & FL_CW ) !== 0;
		if ( cw !== cw0 ) { I.state.setFlipSided( ( side === BackSide ) !== cw ); cw0 = cw; }
		const geometry = object[ kGeometry ];
		const ds = F[ b + 16 ], dc = F[ b + 17 ]; // before setup: an upload callback in there may grow the memory under F
		let setup = false;
		if ( geometry !== geo0 ) {

			const index = geometry.index; // three reads it once, before setup (an upload callback in there may set another)
			setupCall( I.bindingStates.setup, object, dm, rProg, geometry, index );
			// an upload callback inside setup is user code and may allocate: the views are re-read before the row's range
			if ( slab.generation !== gen ) { U32 = slab.U32; U8 = slab.U8; F = slab.F64; gen = slab.generation; }
			geo0 = geometry; setup = true; info = I.info.render; // ( I is live: the callback may have had the context restored )
			idx = index !== null;
			if ( idx === true ) { const a = I.attributes.get( index ); ty = a.type; bpe = a.bytesPerElement; }

		}

		if ( idx === true ) gl.drawElements( 4, dc, ty, ds * bpe ); else gl.drawArrays( 4, ds, dc );
		info.calls ++;
		info.triangles += dc / 3;
		prev = b; last = object; pend = true; fast ++;

		if ( setup === true && epoch !== mvEpoch ) {

			// an upload callback ran inside setup: as trunk, stock's walk takes over after this caster
			shadowStats.fast += fast;
			run = false;
			object.onAfterShadow( ctx.renderer, object, camera, shadowCamera, geometry, dm, null ); // it may have been given one in there
			resumeAfter( ord, object, camera, shadowCamera, light, layers, type, ctx );
			return - 1;

		}

	}

	rSrc = src; prevB = prev; rCw = cw0; rGeo = geo0; rIdx = idx; rType = ty; rBpe = bpe; lastObj = last; pending = pend;
	shadowStats.fast += fast;
	return r;

}

const kFaceStamp = Symbol( '3rs_shadowFaceStamp' ), kFace = Symbol( '3rs_shadowFace' );

// User code ran inside the update or draw of `node`: stock's recursive walk takes over right after it (its children, then
// the later siblings of it and of each ancestor). The loops over those began before that code ran: they go on over the
// array and to the length they began with (kidsThen, the count in the order), reading the elements live. The epoch has
// moved already, so the remaining walks of this render are stock's.
function resumeAfter( ord, node, camera, shadowCamera, light, layers, type, ctx ) {

	shadowStats.resumes ++;

	const renderObject = ctx.renderObject, objs = ord.objs, at = ord.ptr >>> 2;
	const children = kidsOf( node );

	for ( let i = 0, l = children.length; i < l; i ++ ) renderObject( children[ i ], camera, shadowCamera, light, layers, type );

	for ( let q = objs.indexOf( node ); q !== 0; ) {

		const U32 = slab.U32, pa = U32[ at + 3 * q + 2 ], end = U32[ at + 3 * pa + 1 ], siblings = kidsThen( ord, objs[ pa ] );
		let i = 0, l = 0;
		for ( let s = pa + 1; s < end; s = U32[ at + 3 * s + 1 ] ) { if ( s === q ) i = l; l ++; }
		for ( i ++; i < l; i ++ ) renderObject( siblings[ i ], camera, shadowCamera, light, layers, type );
		q = pa;

	}

}
