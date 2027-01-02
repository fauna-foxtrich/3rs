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
//   LOD with transitions    the next level fades in over its band                                 updateLods(), 'project-lod'
//   LineLoop                an error for each, nothing drawn                                      R_LOOP; projectOne() has the message. 'project-loop'
//   ClippingGroup           another clipping context for all below it                             R_CLIP; the context of a row: Clips. 'project-clip'
//   BundleGroup             a render list of its own, walked only when recorded, without a
//                           frustum test or a sort; layers do not stop it                         recordInside(): a run of its own. 'project-bundle'
//   compileAsync            the lists are not sorted                                              as with a sort function of the user's. 'project-compile'
//   ArrayCamera             a frustum per sub-camera, kept for the backend                        R_ARRAY: seen by one of them. 'project-array'
//   sort functions          the user's                                                            the walk is the kernel's, the sort three's
//   … marked `byMaterial`   WebGLRenderer's order of opaque objects ( renderers/auto )            R_MATERIAL: the kernel's sort. 'project-material'
//   drawingPipeline         a subclass, one the user has set, or a method replaced                declined
//
//   own accessors           `visible`, `layers`, a group's `renderOrder` asked by their names         three walks that object's subtree. 'project-own'
//
// With sortObjects off three leaves a stale z in the items, which nobody reads; here it is 0.
//
// Shadow maps are nested render() calls with the shadow's camera: they come through here like any other.
// Switch: globalThis.__3RS = { off: [ 'project' ] } (or off: true), read at every render. The names above switch one part off: three's own walk of that
// subtree ( loop, clip, bundle ), or of the whole scene ( lod, compile, array ).

import { kPlain, slab, organOff, worldRead, kOrder } from './slab.js';
import { kidsOf } from './kids.js';
import { restTurn } from './plain.js';
import { coverage as recordCoverage, partCoverage, hooks } from './record.js';
import { stats as animStats } from './anim.js';
import { LF_LIST, LIST_NONE, FL_STOCKPOS, FL_TWO_PASS, MF_VISIBLE, MF_TRANSMISSIVE, MF_TRANSPARENT, NO_SLOT, userEpoch, userCode } from './render.js';
import { coverage as cullCoverage, TINY, cullCommon, resume, cullParams, cullAny, cullWrites, cullRuns, ensureKeys, stockKeys, sortTable, undoLods, ownTest, ownBounds, cullFillAt, cullSub, cullBlind, cullOwn, cullInside, R_CLIP, R_LOOP, R_NOCULL, R_ARRAY, R_MATERIAL, kLayers, kStock } from './cull.js';
import { touched } from './touch.js';
import { batchScan, batchSingles, batchLook, batchNot, batchReady, batchFill, shadowOdd } from './batch.js';
import StandardDrawingPipeline from '../renderers/common/StandardDrawingPipeline.js';
import { Vector4 } from '../math/Vector4.js';
import { DoubleSide } from '../constants.js';
import { error } from '../utils.js';

/** Unit: one render's projection. handled: by the kernel (it may leave single objects to three); declined: three's project(), whole. */
export const coverage = { handled: 0, declined: 0 };
/** items: made from kernel rows; stock: positions three's code decided; resumes: walks three finished; sorts: lists in the kernel's order; small: scenes under TINY
 * (quads), among the declined; blind: scenes given up because an object answers for itself; clips, loops, records, arrays, compiles, own: groups entered, LineLoops, bundles recorded from
 * kernel rows, ArrayCamera and compileAsync projections, objects left to three because they answer for a field themselves; plain: renders of scenes that were given back to three ( plain.js ), among the declined; rests: renders not looked at, since nothing had come of it for long. */
export const projectStats = { items: 0, stock: 0, subtrees: 0, resumes: 0, sorts: 0, shadows: 0, small: 0, blind: 0, clips: 0, loops: 0, records: 0, arrays: 0, compiles: 0, together: 0, own: 0, plain: 0, rests: 0 };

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

// an ArrayCamera's frustums, 24 numbers each. Room is made before anything is synced ( cull.js: cullCommon ), then they are written with the other inputs
let bFrusta = 0, frustaCap = 0;

function roomFor( n ) {

	if ( n <= frustaCap ) return true;
	if ( bFrusta !== 0 ) slab.free( bFrusta );
	const cap = Math.max( n, 6 );
	bFrusta = slab.tryMalloc( cap * 192 );
	frustaCap = bFrusta === 0 ? 0 : cap;
	return bFrusta !== 0;

}

function putFrusta( array ) {

	const { F64, U32 } = slab, frustums = array._frustums, n = array._count;

	for ( let i = 0; i < n; i ++ ) for ( let j = 0; j < 6; j ++ ) {

		const plane = frustums[ i ].planes[ j ], v = plane.normal, p = ( bFrusta >>> 3 ) + i * 24 + j * 4;
		F64[ p ] = v.x; F64[ p + 1 ] = v.y; F64[ p + 2 ] = v.z; F64[ p + 3 ] = plane.constant;

	}

	U32[ cullParams + 22 ] = bFrusta; U32[ cullParams + 23 ] = n;

}

const HOW = { coverage, stats: projectStats, lods: true, run: 0, seen: 0, array: null, roomFor, putFrusta, flags, listOf, check, fill }, HOW_SHADOW = { ...HOW, lods: false };

let _seen = 0, _hooks = 0;
const kIdle = Symbol( '3rs_projectIdle' ), kIdleShadow = Symbol( '3rs_projectIdleShadow' ), VAIN = 32;

// is the scene better off with three's own objects? ( src/wasm/plain.js )
function turn( scene, used ) { if ( scene[ kOrder ] === undefined || scene[ kOrder ].count > TINY ) restTurn( scene, used, recordCoverage.handled + partCoverage.assisted + animStats.skeletonWasm + cullCoverage.handled ); }

/**
 * 3RS-HOOK (Renderer._renderScene), between beginRenderList and finishRenderList. Returns 0 if nothing was done (the caller
 * runs three's project and sort), 1 if the list is filled in the order of the walk (three's sort follows), 2 if it is sorted too.
 */
export function projectScene( renderer, scene, camera, list, clippingContext, compile = false ) {

	// One shadow map after the other, as the faces of a cube, with no hook of the user's and no other render in between: the children arrays the user has
	// got hold of are compared once. Switch: 'project-seen'
	if ( clippingContext.shadowPass !== true || hooks !== _hooks ) { _hooks = hooks; _seen ++; }

	if ( slab.kernel === null || slab.kernel === undefined || organOff( 'project' ) || ( compile === true && organOff( 'project-compile' ) ) ) return 0;
	if ( kidsOf( scene ).length === 0 ) { coverage.declined ++; projectStats.small ++; return 0; } // the quads of post-processing
	const pipeline = renderer.drawingPipeline, array = camera.isArrayCamera === true;
	if ( ( array ? organOff( 'project-array' ) : !! camera.isArrayCamera ) || isStock( pipeline ) === false ) { coverage.declined ++; return 0; }

	if ( scene[ kPlain ] !== undefined ) { coverage.declined ++; projectStats.plain ++; if ( clippingContext.shadowPass !== true ) restTurn( scene, false, 0 ); return 0; } // its objects are three's for now: no look at them at all

	// Nothing came of it for VAIN renders on end ( most of the scene is three's to walk ): three's at once for a while, then another look. Switch: 'project-backoff'
	const of = clippingContext.shadowPass === true ? kIdleShadow : kIdle; let idle = scene[ of ];
	if ( idle !== undefined && idle.wait > 0 && organOff( 'project-backoff' ) === false ) { idle.wait --; coverage.declined ++; projectStats.rests ++; if ( clippingContext.shadowPass !== true ) turn( scene, false ); return 0; }

	userCode(); // for a WebGLRenderer whose render this one may be inside of: what it has synced is written over here
	const shadow = clippingContext.shadowPass === true, n = coverage.handled, how = shadow ? HOW_SHADOW : HOW;
	const { _opaqueSort: opaqueSort } = renderer, byMaterial = opaqueSort !== null && opaqueSort !== undefined && opaqueSort.byMaterial === true && organOff( 'project-material' ) === false, ownSort = !! opaqueSort && byMaterial === false; // the switch's sort function ( renderers/auto ): WebGL's order, which the kernel knows
	how.run = ( organOff( 'project-clip' ) ? 0 : R_CLIP ) | ( organOff( 'project-loop' ) ? 0 : R_LOOP ) | ( array ? R_ARRAY : 0 ) | ( byMaterial ? R_MATERIAL : 0 ); // a render inside this one, before the run, has it declined ( userEpoch )
	how.seen = shadow && organOff( 'project-seen' ) === false ? _seen : 0;
	how.array = array ? pipeline._frustumArray : null;
	_renderer = renderer; _camera = camera;
	const r = cullCommon( scene, camera, renderer.sortObjects === true, compile || ownSort || !! renderer._transparentSort, list, pipeline, clippingContext, pipeline._frustum, pipeline._projScreenMatrix, renderer._callDepth, how );

	if ( shadow === false ) turn( scene, coverage.handled !== n ); // ( the shadow maps of a render go by the order it has just made )

	if ( coverage.handled !== n ) { if ( idle !== undefined ) idle.vain = 0; } else {

		if ( idle === undefined ) idle = scene[ of ] = { vain: 0, wait: 0 };
		if ( ++ idle.vain >= VAIN ) { idle.vain = VAIN - 2; idle.wait = 128; }

	}

	if ( coverage.handled !== n ) {

		if ( shadow ) projectStats.shadows ++;
		if ( array ) projectStats.arrays ++;
		if ( compile ) projectStats.compiles ++;

	}

	return r;

}

// The clipping context of the walk at an order position, for positions asked for in ascending order: a stack of the ClippingGroups around it, entered when
// the first row below them comes. ( three enters every one it meets; without anything below that makes no difference: update() brings a context up to date
// from its parent and its group alone. )
class Clips {

	constructor( ord, at, base, camera ) { this.ord = ord; this.at = at; this.base = base; this.mask = camera.layers; this.i = 0; this.end = []; this.pos = []; this.ctx = []; }

	of( k ) {

		const { ord, at, end, pos, ctx } = this;

		for ( ; this.i < at.length && at[ this.i ] < k; this.i ++ ) {

			const p = at[ this.i ], e = slab.U32[ ( ord.ptr >>> 2 ) + 3 * p + 1 ];
			if ( e <= k ) continue;
			while ( end.length > 0 && end[ end.length - 1 ] <= p ) { end.pop(); pos.pop(); ctx.pop(); }
			const g = ord.objs[ p ], outer = ctx.length > 0 ? ctx[ ctx.length - 1 ] : this.base;
			end.push( e ); pos.push( p ); ctx.push( g.layers.test( this.mask ) && g.enabled ? outer.getGroupContext( g ) : outer );
			projectStats.clips ++;

		}

		while ( end.length > 0 && end[ end.length - 1 ] <= k ) { end.pop(); pos.pop(); ctx.pop(); }
		return ctx.length > 0 ? ctx[ ctx.length - 1 ] : this.base;

	}

	// resume(): three walks on from `k`, among the children of k's ancestors, which are all on the stack
	visit( k ) {

		this.of( k );
		const pos = this.pos.slice(), ctx = this.ctx.slice(), base = this.base;

		return function ( object, camera, groupOrder, sortObjects, list, pipeline, clippingContext, frustum, projScreenMatrix, at ) {

			let c = base;
			for ( let i = 0; i < pos.length && pos[ i ] <= at; i ++ ) c = ctx[ i ];
			pipeline.project( object, camera, groupOrder, list, c );

		};

	}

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

	} else if ( object.isLineLoop ) {

		projectStats.loops ++;
		error( 'Renderer: Objects of type THREE.LineLoop are not supported. Please use THREE.Line or THREE.LineSegments.' );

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
	return ownTest( o ) || ownBounds( o, o.geometry ) || ownBounds( o );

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

	// of the objects that are drawn together only some get a look in each list ( src/wasm/batch.js, LOOK )
	batchNot( t.owner );
	const together = slab.U32[ cullParams + 9 ] !== 0 && slab.U32[ cullParams + 16 ] !== 0 && t.n === t.nk && c.clips === null && batchScan( c, ord, t, t.owner, _renderer, _camera, slab.U32[ cullParams + 3 ] );
	const U32 = slab.U32, U8 = slab.U8, F64 = slab.F64, gen = slab.generation, objs = ord.objs;

	const same = e => {

		const k = U32[ t.OPOS + e ], o = objs[ k ];

		if ( o.visible === false || o.layers !== o[ kLayers ] || o.renderOrder !== F64[ t.RO + e ] ||
			( ( U8[ t.LF + e ] & FL_SPRITE ) === 0 && ( o.geometry !== c.geos[ k ] || o.material !== c.bmats[ k ] ) ) || slab.generation !== gen ) {

			cullBlind( c, k );
			projectStats.blind ++;
			return false;

		}

	};

	if ( together ) {

		let odd = false; // what no setter reports
		const ok = batchSingles( t.owner, same ) && batchLook( t.owner, e => { const o = objs[ U32[ t.OPOS + e ] ]; if ( o.count !== 1 || o.static === true || shadowOdd( t.owner, o, _renderer ) ) { touched( o ); odd = true; } return same( e ); } );
		return ok && odd ? check( c, ord, t ) : ok || batchNot( t.owner );

	}

	for ( let e = 0, n = t.n, last = - 1; e < n; e ++ ) {

		const lf = U8[ t.LF + e ], k = U32[ t.OPOS + e ];
		if ( ( lf & LF_LIST ) === LIST_NONE || k === last ) continue;
		if ( c.own !== null && cullOwn( c, k ) ) continue; // three asks it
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

let _renderer = null, _camera = null; // whose list is being made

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

	const run = U32[ cullParams + 3 ], bundles = organOff( 'project-bundle' ) === false && pipeline.renderer.backend.beginBundle !== undefined;
	if ( batchReady( list ) ) {

		let items = 0;
		batchFill( list, clippingContext, e => {

			const lf = U8[ t.LF + e ], k = U32[ t.OPOS + e ], o = objs[ k ], group = ( lf & FL_KIND ) === 0 || U32[ t.GROUP + e ] === NO_SLOT ? null : GEOS[ k ].groups[ U32[ t.GROUP + e ] ];
			const sprite = ( lf & FL_SPRITE ) !== 0, material = sprite ? o.material : MATS[ k ];
			list.pushItem( U32[ t.OID + e ], o, sprite ? o.geometry : GEOS[ k ], group === null ? material : material[ group.materialIndex ], F64[ t.GO + e ], F64[ t.RO + e ], F64[ t.Z + e ], group, clippingContext, ( lf & LF_LIST ) !== 0, ( lf & FL_TWO_PASS ) !== 0 );
			items ++;

		} );
		projectStats.items += nvis; projectStats.sorts ++; projectStats.together += nvis - items;
		return 2;

	}

	const clips = c.clips !== null && ( run & R_CLIP ) !== 0 ? new Clips( ord, c.clips, clippingContext, camera ) : null;
	let context = clippingContext, pending = null;

	const w0 = cullWrites, a0 = U8[ cullAny ], ep0 = userEpoch, x0 = slab.crossings, runs0 = cullRuns;
	let ok = true, own = 0;

	for ( let e = 0; e < nvis; e ++ ) {

		const lf = U8[ t.LF + e ];

		if ( ( lf & FL_STOCKPOS ) === 0 ) {

			const cls = lf & LF_LIST;
			if ( cls === LIST_NONE ) continue;
			if ( clips !== null ) context = clips.of( U32[ t.OPOS + e ] );

			const k = U32[ t.OPOS + e ], o = objs[ k ], group = ( lf & FL_KIND ) === 0 || U32[ t.GROUP + e ] === NO_SLOT ? null : GEOS[ k ].groups[ U32[ t.GROUP + e ] ];
			const sprite = ( lf & FL_SPRITE ) !== 0, material = sprite ? o.material : MATS[ k ];
			_pos[ e ] = ( cls === 0 ? opaque : transparent ).length;
			list.pushItem( U32[ t.OID + e ], o, sprite ? o.geometry : GEOS[ k ], group === null ? material : material[ group.materialIndex ], F64[ t.GO + e ], F64[ t.RO + e ], F64[ t.Z + e ], group, context, cls !== 0, ( lf & FL_TWO_PASS ) !== 0 );
			own ++;
			continue;

		}

		const k = U32[ t.OPOS + e ], o = objs[ k ], groupOrder = F64[ t.GO + e ], sub = cullSub( c, k, run );
		const b0 = opaque.length, b1 = twice.length, b2 = transparent.length;

		if ( clips !== null ) context = clips.of( k );
		cullFillAt( k );
		const user = sub ? ownCodeBelow( ord, k, o, camera, pipeline.renderer ) : ownCode( o );
		if ( user ) { undoLods( k ); if ( pending !== null ) { for ( const b of pending ) recordStock( b, camera, pipeline ); pending = null; } } // three's bundles before it are recorded by now

		projectStats.stock ++;
		if ( sub ) {

			const inside = bundles && user === false && o.isBundleGroup === true ? bundleOf( ord, k, o, camera, groupOrder, list, pipeline, context ) : null;
			if ( inside !== null ) ( pending || ( pending = [] ) ).push( inside );
			else { projectStats.subtrees ++; pipeline.project( o, camera, groupOrder, list, context ); }

		} else projectOne( o, camera, groupOrder, sortObjects, list, pipeline, context, projScreenMatrix );

		// what the kernel read may have changed: the rest of the walk is three's own, from here, and so is the sort
		if ( user || cullWrites !== w0 || slab.crossings !== x0 || slab.U8[ cullAny ] !== a0 || userEpoch !== ep0 ) {

			projectStats.resumes ++;
			projectStats.items += own;
			if ( pending !== null ) for ( const b of pending ) recordStock( b, camera, pipeline );
			return resume( ord, runs0, user || cullWrites !== w0 || slab.U8[ cullAny ] !== a0, k, o, camera, sortObjects, list, pipeline, clippingContext, frustum, projScreenMatrix, clips === null ? visit : clips.visit( k ), sub === false );

		}

		if ( sorted && ok ) {

			for ( let i = b0; i < opaque.length && ok; i ++ ) ok = row( t, opaque[ i ], 0, k, false );
			for ( let i = b2, d = b1; i < transparent.length && ok; i ++ ) { const two = twice[ d ] === transparent[ i ]; if ( two ) d ++; ok = row( t, transparent[ i ], 2, k, two ); }

		}

		if ( slab.generation !== gen || t.block !== blk ) { F64 = slab.F64; U32 = slab.U32; U8 = slab.U8; gen = slab.generation; blk = t.block; }

	}

	projectStats.items += own;
	const r = sorted === false || ok === false ? 1 : order( list, t );
	if ( pending !== null ) for ( const b of pending ) recordInside( c, ord, b, camera, sortObjects, pipeline, projScreenMatrix, run, clippingContext.shadowPass === true );
	return r;

}

// The lists in the kernel's order. 1: no memory, three sorts
function order( list, t ) {

	const { opaque, transparent, transparentDoublePass: twice } = list;
	let U32, U8;
	const l0 = opaque.length, l2 = transparent.length;

	if ( slab.U32[ cullParams + 9 ] === 0 || t.n !== t.nk ) { // three decided some positions: all rows are sorted now, its items' among them

		if ( ( ( slab.U32[ cullParams + 3 ] & R_MATERIAL ) !== 0 ? stockKeys( t ) : ensureKeys( t.n ) ) === false ) return 1;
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

// StandardDrawingPipeline.project for a BundleGroup that has to be recorded: everything but the walk of its children, which recordInside() or recordStock() does
// later. Null: three's own code takes it ( it is up to date, or has a LOD with an update() of the user's ).
function bundleOf( ord, k, object, camera, groupOrder, baseRenderList, pipeline, clippingContext ) {

	const renderer = pipeline.renderer, end = slab.U32[ ( ord.ptr >>> 2 ) + 3 * k + 1 ];
	const renderBundleData = renderer.backend.get( renderer._bundles.get( object, camera, renderer._currentRenderContext ) );
	if ( renderer._bundleNeedsUpdate( object, renderBundleData ) === false ) return null;

	let lods = null;

	for ( let p = k + 1; p < end; p ++ ) if ( ord.objs[ p ].isLOD ) {

		if ( ord.objs[ p ].update[ kStock ] !== true ) return null;
		( lods || ( lods = [] ) ).push( p );

	}

	if ( object.layers.test( camera.layers ) ) {

		groupOrder = object.renderOrder;
		if ( object.isClippingGroup && object.enabled ) clippingContext = clippingContext.getGroupContext( object );

	}

	const renderList = renderer._renderLists.get( object, camera, renderer.lighting );
	pipeline.beginRenderList( renderList );
	if ( renderBundleData.renderObjects === undefined ) renderBundleData.renderObjects = []; else renderBundleData.renderObjects.length = 0;
	baseRenderList.pushBundle( { bundleGroup: object, camera, renderList } );
	return { object, k, end, groupOrder, renderList, clippingContext, lods };

}

// three updates a LOD when its walk gets there: those in a bundle just before the kernel's walk of it, parents first. Below a bundle in this one: three's.
function updateInside( { k, lods }, ord, camera ) {

	const at = ord.ptr >>> 2, objs = ord.objs;

	next: for ( const p of lods ) {

		const lod = objs[ p ];
		if ( lod.layers.test( camera.layers ) === false || lod.autoUpdate !== true ) continue;
		for ( let q = p; q !== k; q = slab.U32[ at + 3 * q + 2 ] ) if ( objs[ q ].visible === false || objs[ q ].isBundleGroup === true ) continue next;
		lod.update( camera );

	}

}

function recordStock( { object, groupOrder, renderList, clippingContext }, camera, pipeline ) {

	const children = kidsOf( object );
	pipeline._bundleDepth ++;
	for ( let i = 0, l = children.length; i < l; i ++ ) pipeline.project( children[ i ], camera, groupOrder, renderList, clippingContext );
	pipeline._bundleDepth --;
	pipeline.finishRenderList( renderList );

}

// The bundle's list from a kernel run of its own. There is no code of the user's in there ( ownCodeBelow ), so if something the kernel read has changed all the
// same ( a sphere computed on the way ), the list is begun again, by three.
function recordInside( c, ord, b, camera, sortObjects, pipeline, projScreenMatrix, run, shadow ) {

	if ( b.lods !== null && shadow === false ) updateInside( b, ord, camera );

	const { k, end, groupOrder, renderList: list, clippingContext } = b, objs = ord.objs, GEOS = c.geos, MATS = c.bmats;
	const t = cullInside( c, ord, k, end, groupOrder, list, R_NOCULL );
	if ( t === null ) { recordStock( b, camera, pipeline ); return; }

	const clips = c.clips !== null && ( run & R_CLIP ) !== 0 ? new Clips( ord, c.clips.filter( p => p > k && p < end ), clippingContext, camera ) : null;
	const w0 = cullWrites, ep0 = userEpoch, n = t.n, runs0 = cullRuns;
	let own = 0;
	pipeline._bundleDepth ++;

	try {

		for ( let e = 0; e < n; e ++ ) {

			const { F64, U32, U8 } = slab, lf = U8[ t.LF + e ], at = U32[ t.OPOS + e ], o = objs[ at ], context = clips === null ? clippingContext : clips.of( at );

			if ( ( lf & FL_STOCKPOS ) === 0 ) {

				const cls = lf & LF_LIST;
				if ( cls === LIST_NONE ) continue;
				const group = ( lf & FL_KIND ) === 0 || U32[ t.GROUP + e ] === NO_SLOT ? null : GEOS[ at ].groups[ U32[ t.GROUP + e ] ], sprite = ( lf & FL_SPRITE ) !== 0, material = sprite ? o.material : MATS[ at ];
				list.pushItem( U32[ t.OID + e ], o, sprite ? o.geometry : GEOS[ at ], group === null ? material : material[ group.materialIndex ], F64[ t.GO + e ], F64[ t.RO + e ], F64[ t.Z + e ], group, context, cls !== 0, ( lf & FL_TWO_PASS ) !== 0 );
				own ++;
				continue;

			}

			const go = F64[ t.GO + e ];
			projectStats.stock ++;
			if ( cullSub( c, at, run ) ) { projectStats.subtrees ++; pipeline.project( o, camera, go, list, context ); } else projectOne( o, camera, go, sortObjects, list, pipeline, context, projScreenMatrix );

		}

	} finally { pipeline._bundleDepth --; }

	t.drop();

	if ( cullWrites !== w0 || userEpoch !== ep0 || cullRuns !== runs0 ) { list._lastOcclusionObject = null; pipeline.beginRenderList( list ); recordStock( b, camera, pipeline ); return; } // ( begin() leaves that one alone: finish() clears it )

	projectStats.items += own;
	projectStats.records ++;
	pipeline.finishRenderList( list );

}

// A row for an item three has pushed. False: no memory, or a NaN key, whose order is the engine's sort's.
function row( t, item, list, k, two ) {

	if ( item.z !== item.z || item.renderOrder !== item.renderOrder || item.groupOrder !== item.groupOrder || t.addStock( item, list, k, false ) === false ) return false;
	if ( two ) slab.U8[ t.LF + t.n - 1 ] |= FL_TWO_PASS;
	return true;

}

function arrange( items, perm, l, t ) {

	const U32 = slab.U32, nk = t.nk, side = t.side;
	for ( let j = 0; j < l; j ++ ) _tmp[ j ] = items[ j ];
	for ( let j = 0; j < l; j ++ ) { const r = U32[ perm + j ]; items[ j ] = r < nk ? _tmp[ _pos[ r ] ] : side[ r ]; }
	for ( let j = 0; j < l; j ++ ) _tmp[ j ] = null;

}
