// 3rs organ "project": StandardDrawingPipeline.project and RenderList.sort of WebGPURenderer (both its backends), done by the
// cull kernel (cull.js, 3rs/kernel/src/cull.rs with R_COMMON). JavaScript is left with the render items themselves, in three's shape
// and order of creation, and with three's own code for what the kernel does not decide.
//
// Where the common renderer's rules differ from WebGLRenderer's, and what is done about it:
//
//   opaque order            no material.id, no variant: groupOrder, renderOrder, z, id            kernel (R_COMMON)
//   lists                   opaque and transparent; transmission, transmissionNode and
//                           backdropNode count as transparent; a double pass list beside it      listOf() below, kernel
//   z                       of the geometry's sphere, also for objects with a sphere of their own  kernel, kindsGeometry
//   reversed depth          z changes sign in push, as in WebGL; the frustum comes from begin(),
//                           which knows the camera's coordinate system                             the same planes are passed on
//   no objects.update       nothing is uploaded in the walk                                       fill() does not call it
//   lights                  pushLight only                                                        JavaScript, at their place in the walk
//   occlusionTest           counted once per object                                               RenderList.pushItem
//   LOD                     not updated in a shadow pass                                          HOW_SHADOW
//   LineLoop                an error for each, nothing drawn                                      three's (CF2_SUB)
//   ClippingGroup           another clipping context for all below it                             three's, whole subtree (CF2_SUB)
//   BundleGroup             a render list of its own, walked only when recorded; layers do not
//                           stop it                                                               three's, whole subtree (CF2_SUB)
//   compileAsync            the lists are not sorted                                              three's (not connected)
//   ArrayCamera             a frustum per sub-camera, kept for the backend                        declined
//   sort functions          the user's                                                            the walk is the kernel's, the sort three's
//   drawingPipeline         a subclass, one the user has set, or a method replaced                declined
//
// With sortObjects off three leaves a stale z in the items, which nobody reads; here it is 0.
//
// Shadow maps are nested render() calls with the shadow's camera: they come through here like any other.
// Switch: globalThis.__3RS = { off: [ 'project' ] } (or off: true), read at every render.

import { slab, organOff, worldRead } from './slab.js';
import { kidsOf } from './kids.js';
import { LF_LIST, LIST_NONE, FL_STOCKPOS, FL_TWO_PASS, MF_VISIBLE, MF_TRANSMISSIVE, MF_TRANSPARENT, NO_SLOT, userEpoch, userCode } from './render.js';
import { cullCommon, resume, cullParams, cullAny, cullWrites, cullRuns, ensureKeys, sortTable, undoLods, ownTest, ownBoundsOf, cullFillAt, cullSub, cullBlind, kLayers } from './cull.js';
import StandardDrawingPipeline from '../renderers/common/StandardDrawingPipeline.js';
import { Vector4 } from '../math/Vector4.js';
import { DoubleSide } from '../constants.js';

/** Unit: one render's projection. handled: by the kernel (it may leave single objects to three); declined: three's project(), whole. */
export const coverage = { handled: 0, declined: 0 };
/** items: made from kernel rows; stock: positions three's code decided; resumes: walks three finished; sorts: lists in the kernel's order; small: scenes under TINY
 * (quads), among the declined; blind: scenes given up because an object answers for itself. */
export const projectStats = { items: 0, stock: 0, subtrees: 0, resumes: 0, sorts: 0, shadows: 0, small: 0, blind: 0 };

const FL_KIND = 64, FL_SPRITE = 128; // cull.rs
const kOwn = Symbol( '3rs_ownPipeline' );

// three's own methods, as they were when the class was defined
const METHODS = [ 'project', 'isCulled', 'pushRenderItem', 'begin', 'beginRenderList', 'finishRenderList' ];
const _stock = /*@__PURE__*/ ( () => METHODS.map( name => StandardDrawingPipeline.prototype[ name ] ) )();

/** The pipeline a renderer makes for itself: only that one is known to be three's. */
export function ownPipeline( pipeline ) { pipeline[ kOwn ] = true; return pipeline; }

function isStock( pipeline ) {

	if ( pipeline[ kOwn ] !== true || Object.getPrototypeOf( pipeline ) !== StandardDrawingPipeline.prototype || pipeline._bundleDepth !== 0 ) return false;
	for ( let i = 0; i < METHODS.length; i ++ ) if ( pipeline[ METHODS[ i ] ] !== _stock[ i ] ) return false;
	return true;

}

// RenderList.push and needsDoublePass: 0 opaque, 2 transparent, 1 transparent and in the double pass list
function listOf( m ) {

	const tn = m.transmissionNode, transmissive = m.transmission > 0 || !! ( tn && tn.isNode );

	if ( m.transparent !== true && transmissive === false ) {

		const bn = m.backdropNode;
		if ( ! ( bn && bn.isNode ) ) return 0;

	}

	return transmissive && m.side === DoubleSide && m.forceSinglePass === false ? 1 : 2;

}

function flags( m ) {

	const list = listOf( m );
	return ( m.visible ? MF_VISIBLE : 0 ) | ( list === 0 ? 0 : ( list === 1 ? MF_TRANSMISSIVE : MF_TRANSPARENT ) );

}

const HOW = { coverage, stats: projectStats, lods: true, flags, listOf, check, fill }, HOW_SHADOW = { ...HOW, lods: false };

/**
 * 3RS-HOOK (Renderer._renderScene), between beginRenderList and finishRenderList. Returns 0 if nothing was done (the caller
 * runs three's project and sort), 1 if the list is filled in the order of the walk (three's sort follows), 2 if it is sorted too.
 */
export function projectScene( renderer, scene, camera, list, clippingContext ) {

	if ( slab.kernel === null || slab.kernel === undefined || organOff( 'project' ) ) return 0;
	if ( kidsOf( scene ).length === 0 ) { coverage.declined ++; projectStats.small ++; return 0; } // the quads of post-processing
	const pipeline = renderer.drawingPipeline;
	if ( camera.isArrayCamera || isStock( pipeline ) === false ) { coverage.declined ++; return 0; }

	userCode(); // for a WebGLRenderer whose render this one may be inside of: what it has synced is written over here
	const shadow = clippingContext.shadowPass === true, n = coverage.handled;
	const r = cullCommon( scene, camera, renderer.sortObjects === true, !! ( renderer._opaqueSort || renderer._transparentSort ), list, pipeline, clippingContext, pipeline._frustum, pipeline._projScreenMatrix, renderer._callDepth, shadow ? HOW_SHADOW : HOW );
	if ( shadow && coverage.handled !== n ) projectStats.shadows ++;
	return r;

}

const _v4 = /*@__PURE__*/ new Vector4();

// StandardDrawingPipeline.project for one object that has passed the visible and layers tests, without its children (r188, verbatim
// apart from the names; groups, LODs and what CF2_SUB covers do not come here)
function projectOne( object, camera, groupOrder, sortObjects, list, pipeline, clippingContext, projScreenMatrix ) {

	if ( object.isLight ) {

		list.pushLight( object );

	} else if ( object.isSprite ) {

		if ( pipeline.isCulled( object, camera ) === false ) {

			if ( sortObjects === true ) _v4.setFromMatrixPosition( worldRead( object ) ).applyMatrix4( projScreenMatrix );

			const { geometry, material } = object;

			if ( material.visible ) pipeline.pushRenderItem( list, object, geometry, material, groupOrder, _v4.z, null, clippingContext );

		}

	} else if ( object.isMesh || object.isLine || object.isPoints ) {

		if ( pipeline.isCulled( object, camera ) === false ) {

			const { geometry, material } = object;

			if ( sortObjects === true ) {

				if ( geometry.boundingSphere === null ) geometry.computeBoundingSphere();

				_v4
					.copy( geometry.boundingSphere.center )
					.applyMatrix4( worldRead( object ) )
					.applyMatrix4( projScreenMatrix );

			}

			if ( Array.isArray( material ) ) {

				const groups = geometry.groups;

				for ( let i = 0, l = groups.length; i < l; i ++ ) {

					const group = groups[ i ];
					const groupMaterial = material[ group.materialIndex ];

					if ( groupMaterial && groupMaterial.visible ) {

						pipeline.pushRenderItem( list, object, geometry, groupMaterial, groupOrder, _v4.z, group, clippingContext );

					}

				}

			} else if ( material.visible ) {

				pipeline.pushRenderItem( list, object, geometry, material, groupOrder, _v4.z, null, clippingContext );

			}

		}

	}

}

// user code that changes things without a trace: a frustum test or a computeBoundingSphere of the user's (cull.js)
function ownCode( o ) {

	if ( ! ( o.isMesh || o.isLine || o.isPoints || o.isSprite ) ) return false;
	return ownTest( o ) || ownBoundsOf( o.geometry ) || ( o.boundingSphere !== undefined && ownBoundsOf( o ) );

}

// will three walk the subtree of this CF2_SUB object, with such code in it? A bundle that is up to date is not walked.
function ownCodeBelow( ord, k, o, camera, renderer ) {

	if ( o.isBundleGroup === true && renderer.backend.beginBundle !== undefined ) {

		const data = renderer.backend.get( renderer._bundles.get( o, camera, renderer._currentRenderContext ) );
		if ( renderer._bundleNeedsUpdate( o, data ) === false ) return false;

	}

	for ( let p = k, end = slab.U32[ ( ord.ptr >>> 2 ) + 3 * k + 1 ]; p < end; p ++ ) if ( ownCode( ord.objs[ p ] ) ) return true;
	return false;

}

// Object.defineProperty over an accessor, or a Proxy whose trap answers, after the object was classified: nothing reports it. For the
// objects that made items it is seen here; for hidden and culled ones it is not (3rs/TEST-DEVIATIONS.md, organ cull).
function check( c, ord, t ) {

	const U32 = slab.U32, U8 = slab.U8, F64 = slab.F64, gen = slab.generation, objs = ord.objs;

	for ( let e = 0, n = t.n, last = - 1; e < n; e ++ ) {

		const lf = U8[ t.LF + e ], k = U32[ t.OPOS + e ];
		if ( ( lf & LF_LIST ) === LIST_NONE || k === last ) continue;
		last = k;
		const o = objs[ k ];

		if ( o.visible === false || o.layers !== o[ kLayers ] || o.renderOrder !== F64[ t.RO + e ] ||
			( ( lf & FL_SPRITE ) === 0 && ( o.geometry !== c.geos[ k ] || o.material !== c.bmats[ k ] ) ) || slab.generation !== gen ) {

			cullBlind( c, k );
			projectStats.blind ++;
			return false;

		}

	}

	return true;

}

function visit( object, camera, groupOrder, sortObjects, list, pipeline, clippingContext ) { pipeline.project( object, camera, groupOrder, list, clippingContext ); }

let _pos = new Uint32Array( 256 ); // where fill put each kernel row's item in its list
const _tmp = [];

// The render items, in the order of the walk, and the lists in the kernel's order (cull.js fill(), without uploads).
function fill( c, ord, t, camera, sortObjects, byRust, list, pipeline, clippingContext, frustum, projScreenMatrix ) {

	const { opaque, transparent, transparentDoublePass: twice } = list;
	const objs = ord.objs, GEOS = c.geos, MATS = c.bmats, nvis = t.n;

	// three's code runs in the loop and may move the memory, or the table's columns when its items get rows
	let F64 = slab.F64, U32 = slab.U32, U8 = slab.U8, gen = slab.generation, blk = t.block;
	const sorted = byRust && U32[ cullParams + 16 ] !== 0; // not if a key is NaN
	if ( _pos.length < nvis ) _pos = new Uint32Array( Math.max( nvis, _pos.length * 2 ) );

	const w0 = cullWrites, a0 = U8[ cullAny ], ep0 = userEpoch, x0 = slab.crossings, runs0 = cullRuns;
	let ok = true, own = 0;

	for ( let e = 0; e < nvis; e ++ ) {

		const lf = U8[ t.LF + e ];

		if ( ( lf & FL_STOCKPOS ) === 0 ) {

			const cls = lf & LF_LIST;
			if ( cls === LIST_NONE ) continue;

			const k = U32[ t.OPOS + e ], o = objs[ k ], group = ( lf & FL_KIND ) === 0 || U32[ t.GROUP + e ] === NO_SLOT ? null : GEOS[ k ].groups[ U32[ t.GROUP + e ] ];
			const sprite = ( lf & FL_SPRITE ) !== 0, material = sprite ? o.material : MATS[ k ];
			_pos[ e ] = ( cls === 0 ? opaque : transparent ).length;
			list.pushItem( U32[ t.OID + e ], o, sprite ? o.geometry : GEOS[ k ], group === null ? material : material[ group.materialIndex ], F64[ t.GO + e ], F64[ t.RO + e ], F64[ t.Z + e ], group, clippingContext, cls !== 0, ( lf & FL_TWO_PASS ) !== 0 );
			own ++;
			continue;

		}

		const k = U32[ t.OPOS + e ], o = objs[ k ], groupOrder = F64[ t.GO + e ], sub = cullSub( c, k );
		const b0 = opaque.length, b1 = twice.length, b2 = transparent.length;

		cullFillAt( k );
		const user = sub ? ownCodeBelow( ord, k, o, camera, pipeline.renderer ) : ownCode( o );
		if ( user ) undoLods( k );

		projectStats.stock ++;
		if ( sub ) { projectStats.subtrees ++; pipeline.project( o, camera, groupOrder, list, clippingContext ); } else projectOne( o, camera, groupOrder, sortObjects, list, pipeline, clippingContext, projScreenMatrix );

		// what the kernel read may have changed: the rest of the walk is three's own, from here, and so is the sort
		if ( user || cullWrites !== w0 || slab.crossings !== x0 || slab.U8[ cullAny ] !== a0 || userEpoch !== ep0 ) {

			projectStats.resumes ++;
			projectStats.items += own;
			return resume( ord, runs0, user || cullWrites !== w0 || slab.U8[ cullAny ] !== a0, k, o, camera, sortObjects, list, pipeline, clippingContext, frustum, projScreenMatrix, visit, sub === false );

		}

		if ( sorted && ok ) {

			for ( let i = b0; i < opaque.length && ok; i ++ ) ok = row( t, opaque[ i ], 0, k, false );
			for ( let i = b2, d = b1; i < transparent.length && ok; i ++ ) { const two = twice[ d ] === transparent[ i ]; if ( two ) d ++; ok = row( t, transparent[ i ], 2, k, two ); }

		}

		if ( slab.generation !== gen || t.block !== blk ) { F64 = slab.F64; U32 = slab.U32; U8 = slab.U8; gen = slab.generation; blk = t.block; }

	}

	projectStats.items += own;
	if ( sorted === false || ok === false ) return 1;

	const l0 = opaque.length, l2 = transparent.length;

	if ( slab.U32[ cullParams + 9 ] === 0 || t.n !== t.nk ) { // three decided some positions: all rows are sorted now, its items' among them

		if ( ensureKeys( t.n ) === false ) return 1;
		sortTable( t.n, l0, 0, l2 );

	}

	arrange( opaque, t.PERM, l0, t );
	arrange( transparent, t.PERM + l0, l2, t );

	if ( twice.length > 1 ) { // the same order: the items of the transparent list that are in both

		U32 = slab.U32; U8 = slab.U8;
		for ( let j = 0, w = 0; j < l2; j ++ ) if ( ( U8[ t.LF + U32[ t.PERM + l0 + j ] ] & FL_TWO_PASS ) !== 0 ) twice[ w ++ ] = transparent[ j ];

	}

	projectStats.sorts ++;
	return 2;

}

// A row for an item three has pushed. False: no memory, or a NaN key, whose order is the engine's sort's.
function row( t, item, list, k, two ) {

	if ( item.z !== item.z || item.renderOrder !== item.renderOrder || item.groupOrder !== item.groupOrder || t.addRow( item, list, k ) === false ) return false;
	if ( two ) slab.U8[ t.LF + t.n - 1 ] |= FL_TWO_PASS;
	return true;

}

function arrange( items, perm, l, t ) {

	const U32 = slab.U32, nk = t.nk, side = t.side;
	for ( let j = 0; j < l; j ++ ) _tmp[ j ] = items[ j ];
	for ( let j = 0; j < l; j ++ ) { const r = U32[ perm + j ]; items[ j ] = r < nk ? _tmp[ _pos[ r ] ] : side[ r ]; }
	for ( let j = 0; j < l; j ++ ) _tmp[ j ] = null;

}
