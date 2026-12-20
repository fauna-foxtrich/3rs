// 3rs organ/anim: Skeleton.update, CPU skinning bounds and AnimationMixer evaluation in the wasm kernel.
//
// Organs (names for `globalThis.__3RS.off`, read at every call so one page can run A/B):
//   'skeleton'  Skeleton.update            -> one kernel call per skeleton
//   'skinning'  SkinnedMesh.computeBoundingBox / computeBoundingSphere -> one kernel call per mesh
//   'mixer'     AnimationMixer.update      -> one kernel call per mixer (plus one per event that has listeners)
//
// Storage owned by this module (contract §10). Everything lives in the organ heap, the byte range
// [ORGAN_HEAP, ORGAN_HEAP_END) of the kernel's linear memory, sub-allocated here.
//
//   per-slot column
//     ROT_STALE   u8  x1 per slot   kernel (mixer apply) sets 1 when it writes a quaternion;
//                                   the lazy Euler accessors below read and clear it
//   per-skeleton blocks
//     boneMatrices  f32 x16 per bone (or the bone texture's size*size*4)   kernel writes; renderer reads
//     bone table    u32 x2 per bone: [slot, byte offset of the bone inverse]   glue writes; kernel reads
//   per-Matrix4 blocks
//     bone inverse  f64 x16 ("adopted": the Matrix4's `elements` becomes a view)   user writes; kernel reads
//   per-PropertyMixer blocks (see the mixer section)
//     cumulativeWeight, cumulativeWeightAdditive  f64 x2;  buffer  f64 x valueSize*6
//   per-keyframe-array blocks: a copy of track.times / track.values (f32), taken once
//   per-action track tables, per-mixer apply tables, one command buffer
//
// Nothing here touches the core slab layout.

import { ORGAN_HEAP, ORGAN_HEAP_END, MEMORY, MAX_NODES, _kernel as ex, kI, kF, kO, kH, kForeign, topologyVersion } from './slab.js';
import { Euler } from '../math/Euler.js';
import { Vector3 } from '../math/Vector3.js';
import { Quaternion } from '../math/Quaternion.js';
import { Interpolant } from '../math/Interpolant.js';
import { LinearInterpolant } from '../math/interpolants/LinearInterpolant.js';
import { DiscreteInterpolant } from '../math/interpolants/DiscreteInterpolant.js';
import { CubicInterpolant } from '../math/interpolants/CubicInterpolant.js';
import { QuaternionLinearInterpolant } from '../math/interpolants/QuaternionLinearInterpolant.js';
import { ZeroSlopeEnding, WrapAroundEnding, AdditiveAnimationBlendMode } from '../constants.js';
import { BufferAttribute } from '../core/BufferAttribute.js';
import { InterleavedBufferAttribute } from '../core/InterleavedBufferAttribute.js';

const BUF = MEMORY.buffer; // never grows, never detaches
const F64 = new Float64Array( BUF );
const F32 = new Float32Array( BUF );
const U32 = new Uint32Array( BUF );
const U8 = new Uint8Array( BUF );

export const stats = { crossings: 0, skeletonJS: 0, skeletonWasm: 0, skinningWasm: 0, mixerWasmTracks: 0, mixerJSTracks: 0, mixerConflicts: 0, heapUsed: 0, heapFailed: 0 };

// ---- runtime switch ---------------------------------------------------------------------------

export function organOff( name ) {

	const cfg = globalThis.__3RS;
	if ( cfg === undefined ) return false;
	const off = cfg.off;
	if ( off === undefined || off === false ) return false;
	if ( off === true ) return true;
	return off.indexOf( name ) !== - 1;

}

// ---- organ heap -------------------------------------------------------------------------------
// Bump allocation with exact-size free lists. Sizes are rounded to 8 bytes. A failed allocation
// returns 0 and the caller stays on the stock JS path.

let heapTop = ORGAN_HEAP;
const freeLists = new Map(); // bytes -> [byte offsets]

export function heapAlloc( bytes ) {

	bytes = ( bytes + 7 ) & ~ 7;
	if ( bytes === 0 ) bytes = 8;

	const list = freeLists.get( bytes );

	if ( list !== undefined && list.length > 0 ) {

		const off = list.pop();
		U8.fill( 0, off, off + bytes );
		return off;

	}

	if ( heapTop + bytes > ORGAN_HEAP_END ) {

		stats.heapFailed ++;
		return 0;

	}

	const off = heapTop;
	heapTop += bytes;
	stats.heapUsed = heapTop - ORGAN_HEAP;
	return off;

}

export function heapFree( off, bytes ) {

	bytes = ( bytes + 7 ) & ~ 7;
	if ( bytes === 0 ) bytes = 8;
	let list = freeLists.get( bytes );
	if ( list === undefined ) freeLists.set( bytes, list = [] );
	list.push( off );

}

// A block is released when the JS object that stands for it (a view, or a state record) is collected.
const registry = new FinalizationRegistry( held => heapFree( held.off, held.bytes ) );

// ---- Skeleton -----------------------------------------------------------------------------------

const kSkel = Symbol( '3rs_skel' );

// Skeleton.init / computeBoneTexture: boneMatrices as a view onto linear memory.
export function allocBoneMatrices( length ) {

	if ( length === 0 ) return new Float32Array( BUF, ORGAN_HEAP, 0 );

	const off = heapAlloc( length * 4 );
	if ( off === 0 ) return new Float32Array( length ); // heap exhausted: a plain array, the skeleton stays on the JS path

	const view = new Float32Array( BUF, off, length );
	registry.register( view, { off, bytes: length * 4 } );
	return view;

}

// Make a bone inverse's 16 numbers live in linear memory; returns its Float64Array view or null.
function adoptMatrix( m ) {

	const e = m.elements;

	if ( e instanceof Float64Array && e.buffer === BUF && e.length >= 16 ) return e;

	const off = heapAlloc( 128 );
	if ( off === 0 ) return null;

	const view = new Float64Array( BUF, off, 16 );
	for ( let i = 0; i < 16; i ++ ) view[ i ] = e[ i ];
	registry.register( view, { off, bytes: 128 } );

	m.elements = view;
	if ( m.elements !== view ) return null; // frozen / accessor: leave it alone

	return view;

}

class SkeletonState {

	constructor() {

		this.n = - 1; // bones.length at build
		this.ok = false; // eligible for the kernel
		this.bones = []; // per bone: the bone the table was built from
		this.topo = - 1; // slab topology version at build (a bone's matrixWorld cannot have been replaced since)
		this.inverses = []; // per bone: the elements view the table was built from
		this.table = 0; // byte offset
		this.tableBytes = 0;
		this.bm = null; // boneMatrices at build
		this.count = 0; // matrices that fit in boneMatrices

	}

}

function buildSkeleton( skeleton, st ) {

	const bones = skeleton.bones, inv = skeleton.boneInverses, bm = skeleton.boneMatrices;
	const n = bones.length;

	st.ok = false;
	st.n = n;
	st.bm = bm;
	st.bones.length = n;
	st.inverses.length = n;
	st.topo = topologyVersion();

	// snapshot first, so that an ineligible skeleton is not rebuilt every frame

	for ( let i = 0; i < n; i ++ ) {

		st.bones[ i ] = bones[ i ];
		st.inverses[ i ] = inv[ i ].elements;

	}

	if ( ! ( bm instanceof Float32Array ) || bm.buffer !== BUF || ( bm.length & 15 ) !== 0 ) return;

	if ( st.tableBytes < n * 8 ) {

		// the old table (if any) is released with the state object's previous registration token
		if ( st.table !== 0 ) {

			registry.unregister( st.token ); heapFree( st.table, st.tableBytes );

		}

		st.tableBytes = n * 8;
		st.token = {};
		st.table = heapAlloc( st.tableBytes );
		if ( st.table === 0 ) {

			st.tableBytes = 0; return;

		}

		registry.register( st, { off: st.table, bytes: st.tableBytes }, st.token );

	}

	const t = st.table >> 2;

	for ( let i = 0; i < n; i ++ ) {

		const b = bones[ i ];

		if ( b ) {

			if ( b[ kForeign ] !== false ) return; // matrixWorld is not a slab view (or not an Object3D at all)
			U32[ t + i * 2 ] = b[ kI ];

		} else {

			U32[ t + i * 2 ] = 0xFFFFFFFF;

		}

		const view = adoptMatrix( inv[ i ] );
		if ( view === null ) return;
		st.inverses[ i ] = view;
		U32[ t + i * 2 + 1 ] = view.byteOffset;

	}

	st.count = Math.min( n, bm.length >> 4 ); // stock: writes past the end of a typed array are dropped
	st.ok = true;

}

// Returns the validated state, or null when this skeleton has to run stock JS this frame.
function skeletonState( skeleton ) {

	let st = skeleton[ kSkel ];
	if ( st === undefined ) st = skeleton[ kSkel ] = new SkeletonState();

	const bones = skeleton.bones, inv = skeleton.boneInverses;
	const n = bones.length;

	check: {

		if ( n !== st.n || skeleton.boneMatrices !== st.bm ) break check;
		// a replaced bone.matrixWorld bumps the slab topology version (and so does any add/remove: a rebuild
		// then is cheap and rare); a replaced bone, inverse or inverse.elements is found by identity.
		if ( st.topo !== topologyVersion() ) break check;

		const cfg = globalThis.__3RS;
		if ( cfg !== undefined && cfg.skeletonTrust === true && st.ok ) return st; // opt-in: skip the per-bone identity checks

		const cached = st.bones, inverses = st.inverses;

		for ( let i = 0; i < n; i ++ ) {

			if ( bones[ i ] !== cached[ i ] || inv[ i ].elements !== inverses[ i ] ) break check;

		}

		return st.ok ? st : null;

	}

	buildSkeleton( skeleton, st );
	return st.ok ? st : null;

}

// Skeleton.update. Returns false when the caller must run the stock loop.
export function skeletonUpdate( skeleton ) {

	if ( organOff( 'skeleton' ) ) return false;

	const st = skeletonState( skeleton );
	if ( st === null ) {

		stats.skeletonJS ++; return false;

	}

	ex.anim_skel_update( st.table, st.count, st.bm.byteOffset );
	stats.crossings ++;
	stats.skeletonWasm ++;
	return true;

}


// ---- SkinnedMesh bounds -----------------------------------------------------------------------------
// computeBoundingBox / computeBoundingSphere: the attributes are copied into a scratch block (a memcpy per
// call, so in-place edits of the geometry are always seen) and the whole mesh is skinned in one kernel call.

const stockGetters = [ BufferAttribute.prototype.getX, BufferAttribute.prototype.getY, BufferAttribute.prototype.getZ, BufferAttribute.prototype.getW ];
const stockInterleavedGetters = [ InterleavedBufferAttribute.prototype.getX, InterleavedBufferAttribute.prototype.getY, InterleavedBufferAttribute.prototype.getZ, InterleavedBufferAttribute.prototype.getW ];

const _src = { array: null, offset: 0, stride: 0 };

// Where an attribute's numbers are: fills _src with the typed array, the element offset of component 0 of
// vertex 0 and the element stride between vertices. False for anything read through a non-stock getter.
function attributeSource( a, size ) {

	if ( a === undefined || a === null || a.itemSize < size ) return false;

	let getters;

	if ( a.isInterleavedBufferAttribute === true ) {

		const data = a.data;
		if ( ! data || ! ( data.stride >= 1 ) || ! ( a.offset >= 0 ) ) return false;
		_src.array = data.array; _src.offset = a.offset; _src.stride = data.stride;
		getters = stockInterleavedGetters;

	} else if ( a.isBufferAttribute === true ) {

		_src.array = a.array; _src.offset = 0; _src.stride = a.itemSize;
		getters = stockGetters;

	} else return false;

	if ( ( _src.offset | 0 ) !== _src.offset || ( _src.stride | 0 ) !== _src.stride ) return false;
	return a.getX === getters[ 0 ] && a.getY === getters[ 1 ] && a.getZ === getters[ 2 ] && a.getW === getters[ 3 ];

}

let scratch = 0, scratchBytes = 0;

function scratchFor( bytes ) {

	if ( bytes > scratchBytes ) {

		if ( scratch !== 0 ) heapFree( scratch, scratchBytes );
		scratchBytes = Math.max( bytes, scratchBytes * 2, 1 << 16 );
		scratch = heapAlloc( scratchBytes );
		if ( scratch === 0 ) scratchBytes = 0;

	}

	return scratch;

}

// copies elements [offset, offset + length) of a typed array to byte offset `to`
function copyIn( array, offset, length, to ) {

	const src = offset === 0 && length === array.length ? array : array.subarray( offset, offset + length );
	if ( array instanceof Float32Array ) F32.set( src, to >> 2 );
	else if ( array instanceof Uint8Array ) U8.set( src, to );
	else new Uint16Array( BUF, to, length ).set( src );

}

// mode 0: box (target = mesh.boundingBox, already made empty), mode 1: sphere. Returns false when the
// caller must run the stock per-vertex loop. `getVertexPosition` / `applyBoneTransform` are SkinnedMesh's own.
export function skinnedBounds( mesh, mode, getVertexPosition, applyBoneTransform ) {

	if ( organOff( 'skinning' ) ) return false;
	if ( mesh.getVertexPosition !== getVertexPosition || mesh.applyBoneTransform !== applyBoneTransform ) return false;

	const geometry = mesh.geometry, skeleton = mesh.skeleton;
	const position = geometry.getAttribute( 'position' ), skinIndex = geometry.attributes.skinIndex, skinWeight = geometry.attributes.skinWeight;

	if ( position !== geometry.attributes.position || ! skeleton || ! skeleton.bones || ! skeleton.boneInverses ) return false;
	if ( geometry.morphAttributes.position && mesh.morphTargetInfluences ) return false; // morphed positions stay in JS

	const count = position.count;
	if ( ! ( count >= 0 ) || ( count | 0 ) !== count ) return false;

	// position: f32. skinIndex: u8 / u16 / f32, not normalized. skinWeight: f32. Plain or interleaved.

	if ( ! attributeSource( position, 3 ) ) return false;
	const pa = _src.array, pOff = _src.offset, pStride = _src.stride, pLen = count === 0 ? 0 : ( count - 1 ) * pStride + 3;
	if ( ! ( pa instanceof Float32Array ) || pa.length < pOff + pLen ) return false;

	if ( ! attributeSource( skinIndex, 4 ) || skinIndex.itemSize !== 4 ) return false;
	const ia = _src.array, iOff = _src.offset, iStride = _src.stride, iLen = count === 0 ? 0 : ( count - 1 ) * iStride + 4;
	const indexKind = ia instanceof Uint8Array ? 0 : ia instanceof Uint16Array ? 1 : ia instanceof Float32Array ? 2 : - 1;
	if ( indexKind === - 1 || ( indexKind !== 2 && skinIndex.normalized ) || ia.length < iOff + iLen ) return false;

	if ( ! attributeSource( skinWeight, 4 ) || skinWeight.itemSize !== 4 ) return false;
	const wa = _src.array, wOff = _src.offset, wStride = _src.stride, wLen = count === 0 ? 0 : ( count - 1 ) * wStride + 4;
	if ( ! ( wa instanceof Float32Array ) || wa.length < wOff + wLen ) return false;

	const st = skeletonState( skeleton );
	if ( st === null ) return false;

	const n = st.n;
	const posBytes = ( pLen * 4 + 7 ) & ~ 7, idxBytes = ( iLen * ia.BYTES_PER_ELEMENT + 7 ) & ~ 7, wBytes = wLen * 4;
	const base = scratchFor( 320 + n * 128 + posBytes + idxBytes + wBytes );
	if ( base === 0 ) return false;

	const bind = base, bindInverse = base + 128, out = base + 256, offsets = base + 320;
	const pos = offsets + n * 128, idx = pos + posBytes, weights = idx + idxBytes;

	const bm = mesh.bindMatrix.elements, bi = mesh.bindMatrixInverse.elements;
	for ( let i = 0; i < 16; i ++ ) {

		F64[ ( bind >> 3 ) + i ] = bm[ i ]; F64[ ( bindInverse >> 3 ) + i ] = bi[ i ];

	}

	copyIn( pa, pOff, pLen, pos );
	copyIn( ia, iOff, iLen, idx );
	copyIn( wa, wOff, wLen, weights );

	const rc = ex.anim_skin_bounds( st.table, n, bind, bindInverse, pos, pStride, idx, iStride, indexKind, weights, wStride, count, mode, offsets, out );
	stats.crossings ++;
	if ( rc !== 0 ) return false; // stock would throw on this mesh: let it
	stats.skinningWasm ++;

	const o = out >> 3;

	if ( mode === 0 ) {

		mesh.boundingBox.min.set( F64[ o ], F64[ o + 1 ], F64[ o + 2 ] );
		mesh.boundingBox.max.set( F64[ o + 3 ], F64[ o + 4 ], F64[ o + 5 ] );

	} else {

		mesh.boundingSphere.center.set( F64[ o ], F64[ o + 1 ], F64[ o + 2 ] );
		mesh.boundingSphere.radius = F64[ o + 3 ];

	}

	return true;

}

// ---- lazy Euler -----------------------------------------------------------------------------------
// Stock: Quaternion.fromArray on an Object3D's quaternion calls onQuaternionChange, which recomputes
// object.rotation (a matrix, an asin and two atan2 per bone per frame). The kernel cannot call back
// per bone, so it sets the object's ROT_STALE byte instead, and an Object3D's Euler recomputes itself
// (with the stock callback) the next time anything reads or writes it.
//
// Every Object3D gets such an Euler at construction: converting a plain Euler in place later (delete
// + setPrototypeOf) left it in dictionary mode and made every JS write of that object's quaternion
// several times slower (measured: stock mixer path 5 ms -> 20 ms for 6000 bones).

export const kQuatChange = Symbol( '3rs_quatChange' ); // Object3D: its own onQuaternionChange closure

const ROT_STALE = heapAlloc( MAX_NODES ); // column, see header

const kEX = Symbol( '3rs_ex' ), kEY = Symbol( '3rs_ey' ), kEZ = Symbol( '3rs_ez' ), kEOrder = Symbol( '3rs_eorder' );
const kEStale = Symbol( '3rs_estale' ); // byte offset of this Euler's ROT_STALE byte
const kESync = Symbol( '3rs_esync' ); // the owner's onQuaternionChange

function SlabEuler( stale ) {

	this.isEuler = true;
	this[ kEX ] = 0;
	this[ kEY ] = 0;
	this[ kEZ ] = 0;
	this[ kEOrder ] = Euler.DEFAULT_ORDER;
	this[ kEStale ] = stale;
	this[ kESync ] = null;

}

function syncEuler( e ) {

	U8[ e[ kEStale ] ] = 0;
	e[ kESync ](); // rotation.setFromQuaternion( quaternion, undefined, false )

}

function lazyAccessor( key ) {

	return {
		get() {

			if ( U8[ this[ kEStale ] ] !== 0 ) syncEuler( this );
			return this[ key ];

		},
		set( v ) {

			if ( U8[ this[ kEStale ] ] !== 0 ) syncEuler( this );
			this[ key ] = v;

		},
		enumerable: true, configurable: true
	};

}

SlabEuler.prototype = Object.create( Euler.prototype, {
	constructor: { value: Euler, writable: true, configurable: true }, // clone() yields a plain Euler
	_x: lazyAccessor( kEX ),
	_y: lazyAccessor( kEY ),
	_z: lazyAccessor( kEZ ),
	_order: {
		get() {

			return this[ kEOrder ]; // the order never depends on the quaternion

		},
		set( v ) {

			if ( U8[ this[ kEStale ] ] !== 0 ) syncEuler( this ); // stale angles belong to the old order
			this[ kEOrder ] = v;

		},
		enumerable: true, configurable: true
	}
} );

// Object3D constructor, in place of `new Euler()`
export function objectEuler( slot ) {

	if ( ROT_STALE === 0 ) return new Euler();
	U8[ ROT_STALE + slot ] = 0; // the slot may have had an earlier owner
	return new SlabEuler( ROT_STALE + slot );

}

// Object3D constructor, after quaternion._onChange( onQuaternionChange )
export function objectEulerBind( object, rotation, onQuaternionChange ) {

	object[ kQuatChange ] = onQuaternionChange;
	if ( rotation[ kEStale ] !== undefined ) rotation[ kESync ] = onQuaternionChange;

}

// Whether the kernel may write this object's quaternion and leave its Euler to recompute lazily.
function lazyEulerOk( node ) {

	const e = node.rotation, cb = node[ kQuatChange ];

	return ROT_STALE !== 0 && cb !== undefined &&
		node.quaternion._onChangeCallback === cb && // nobody replaced the callback
		Object.getPrototypeOf( e ) === SlabEuler.prototype && e[ kEStale ] === ROT_STALE + node[ kI ] && e[ kESync ] === cb;

}

// ---- AnimationMixer -------------------------------------------------------------------------------
//
// What stays in three's JS: everything per action (time, loop, warp, fade, events). What moves: the
// per-track loops of AnimationAction._update (interpolant.evaluate + PropertyMixer.accumulate) and
// the per-binding loop of AnimationMixer.update (PropertyMixer.apply + binding.setValue), for tracks
// whose binding is the position, quaternion or scale of a slab-backed Object3D.
//
// _update records a command per action instead of running its track loop; mixerEnd runs all of them
// and the apply loop in one kernel call. The kernel and the stock methods share their state: a
// PropertyMixer's buffer and cumulative weights are views onto linear memory, so a track that has to
// stay in JS (a custom interpolant, say) can feed a binding the kernel applies, and vice versa.
//
// Block layouts (byte offsets):
//   PropertyMixer   [0] cumulativeWeight f64  [8] cumulativeWeightAdditive f64  [16..] buffer f64[]
//   track (48)      [0] times* [4] values* [8] n [12] stride u8 [13] kind u8 [14] mix u8 [16] buffer*
//                   [20] cachedIndex [24] offsetPrev [28] offsetNext [32] weightPrev f64 [40] weightNext f64
//   command (32)    [0] tracks* [4] n [8] flags [16] clipTime f64 [24] weight f64
//   apply (20)      [0] buffer* [4] dest* [8] flag byte* [12] ROT_STALE byte* or 0 [16] stride u8 [17] mix u8

const kPMA = Symbol( '3rs_pm_weights' ); // PropertyMixer: the array holding its two cumulative weights
const kPMW = Symbol( '3rs_pm_w' ); // PropertyMixer: index of cumulativeWeight in that array
const kPMB = Symbol( '3rs_pm_buffer' ); // PropertyMixer: byte offset of its buffer in the heap, 0 if not there
const kPMMix = Symbol( '3rs_pm_mix' ); // PropertyMixer: 0 lerp, 1 slerp, 2 select (never in the kernel)
const kWB = Symbol( '3rs_wb' ); // PropertyMixer: its kernel binding (undefined: not known yet, null: none)
const kMS = Symbol( '3rs_ms' ); // PropertyMixer and AnimationMixer: the MixerState
const kOwner = Symbol( '3rs_owner' ); // PropertyBinding: the PropertyMixer that owns it
const kAT = Symbol( '3rs_at' ); // AnimationAction: its track table

export { kPMA, kPMW };

const MIX_LERP = 0, MIX_SLERP = 1, MIX_SELECT = 2;
const TRACK_BYTES = 48, CMD_BYTES = 32, APPLY_BYTES = 20;

// PropertyMixer constructor: the buffer (and the two cumulative weights) in linear memory.
// typeName is the track's ValueTypeName; `length` is what stock would allocate.
export function mixerBuffer( pm, typeName, length ) {

	pm[ kWB ] = undefined;
	pm[ kMS ] = null;
	pm.binding[ kOwner ] = pm;

	const mix = typeName === 'quaternion' ? MIX_SLERP : ( typeName === 'string' || typeName === 'bool' ) ? MIX_SELECT : MIX_LERP;
	pm[ kPMMix ] = mix;

	const off = heapAlloc( 16 + ( mix === MIX_SELECT ? 0 : length * 8 ) );

	if ( off === 0 ) { // heap exhausted: private storage, this mixer stays in JS

		pm[ kPMA ] = new Float64Array( 2 );
		pm[ kPMW ] = 0;
		pm[ kPMB ] = 0;
		return mix === MIX_SELECT ? new Array( length ) : new Float64Array( length );

	}

	pm[ kPMA ] = F64;
	pm[ kPMW ] = off >> 3;

	if ( mix === MIX_SELECT ) {

		pm[ kPMB ] = 0;
		registry.register( pm, { off, bytes: 16 } );
		return new Array( length );

	}

	pm[ kPMB ] = off + 16;
	const view = new Float64Array( BUF, off + 16, length );
	registry.register( view, { off, bytes: 16 + length * 8 } ); // interpolants hold the view too
	return view;

}

// stock functions, captured at load: a patched prototype or instance drops to the JS path

const stockEvaluate = Interpolant.prototype.evaluate;
const stockCopySample = Interpolant.prototype.copySampleValue_;
const stockNoIntervalChanged = Interpolant.prototype.intervalChanged_;
const stockGetSettings = Interpolant.prototype.getSettings_;
const stockInterpolate = [ LinearInterpolant.prototype.interpolate_, DiscreteInterpolant.prototype.interpolate_, CubicInterpolant.prototype.interpolate_, QuaternionLinearInterpolant.prototype.interpolate_ ];
const stockCubicIntervalChanged = CubicInterpolant.prototype.intervalChanged_;
const stockVector3FromArray = Vector3.prototype.fromArray;
const stockQuaternionFromArray = Quaternion.prototype.fromArray;
const interpolantPrototypes = [ LinearInterpolant.prototype, DiscreteInterpolant.prototype, CubicInterpolant.prototype, QuaternionLinearInterpolant.prototype ];
const K_CUBIC = 2, K_QUAT = 3;

let PropertyBindingPrototype = null, stockSetValue = null, stockUnbound = null;
let stockNeedsUpdateSetter = null;

// PropertyBinding.js and Object3D.js hand their prototypes over (importing them here would be circular)
export function registerPropertyBinding( proto ) {

	PropertyBindingPrototype = proto;
	stockSetValue = proto._setValue_fromArray_setMatrixWorldNeedsUpdate;
	stockUnbound = proto._setValue_unbound;

}

export function registerObject3D( proto ) {

	stockNeedsUpdateSetter = Object.getOwnPropertyDescriptor( proto, 'matrixWorldNeedsUpdate' ).set;

}

function findSetter( o, name ) {

	for ( ; o !== null; o = Object.getPrototypeOf( o ) ) {

		const d = Object.getOwnPropertyDescriptor( o, name );
		if ( d !== undefined ) return d.set;

	}

	return undefined;

}

class MixerState {

	constructor( mixer ) {

		this.mixer = mixer;
		this.gen = 1; // bumped when a binding is (re)bound or unbound: track tables and the apply table rebuild
		this.applyGen = 0;
		this.applyDirty = true; // the set or order of active bindings changed
		this.apply = 0; // byte offset of the apply table
		this.applyCap = 0; // entries
		this.nApply = 0;
		this.js = []; // active PropertyMixers the kernel does not apply
		this.conflict = false; // a JS-applied binding writes an object the kernel also writes: keep stock order
		this.prev = null;
		this.token = null;

	}

}

export function mixerInit( mixer ) {

	mixer[ kMS ] = new MixerState( mixer );

}

// AnimationMixer._lendBinding / _takeBackBinding
export function mixerBindingsChanged( mixer ) {

	mixer[ kMS ].applyDirty = true;

}

// PropertyBinding.bind / unbind
export function bindingChanged( binding ) {

	const pm = binding[ kOwner ];

	if ( pm !== undefined ) {

		pm[ kWB ] = undefined;
		const ms = pm[ kMS ];
		if ( ms !== null ) ms.gen ++;

	}

}

// The kernel's view of a PropertyMixer, or null when it must be applied by stock JS.
function kernelBinding( pm, ms ) {

	let wb = pm[ kWB ];
	if ( wb !== undefined ) return wb;

	pm[ kMS ] = ms; // from now on a (re)bind of this binding invalidates this mixer's tables

	const b = pm.binding;
	if ( b.setValue === stockUnbound ) return null; // not bound yet: decide when it is

	wb = null;

	decide: {

		if ( pm[ kPMB ] === 0 || Object.getPrototypeOf( b ) !== PropertyBindingPrototype || b.setValue !== stockSetValue ) break decide;

		const node = b.targetObject, rp = b.resolvedProperty;
		if ( ! node || node.isObject3D !== true || node[ kI ] === undefined || ! rp ) break decide;

		const handle = rp[ kH ];
		if ( handle === undefined || handle.i !== node[ kI ] ) break decide; // not this object's slab view

		let size, quat = false;

		if ( rp === node.position || rp === node.scale ) {

			if ( rp.fromArray !== stockVector3FromArray ) break decide;
			size = 3;

		} else if ( rp === node.quaternion ) {

			if ( rp.fromArray !== stockQuaternionFromArray ) break decide;
			size = 4; quat = true;

		} else break decide;

		const mix = pm[ kPMMix ];
		if ( pm.valueSize !== size || ( mix === MIX_SLERP && size !== 4 ) ) break decide;
		if ( findSetter( node, 'matrixWorldNeedsUpdate' ) !== stockNeedsUpdateSetter ) break decide;
		if ( quat && lazyEulerOk( node ) === false ) break decide;

		wb = { buf: pm[ kPMB ], dest: rp[ kO ] * 8, flags: node[ kF ], stale: quat ? ROT_STALE + node[ kI ] : 0, stride: size, mix, slot: node[ kI ], stampJS: 0, stampKernel: 0 };

	}

	pm[ kWB ] = wb;
	return wb;

}

// keyframe arrays, copied once per Float32Array and shared by every action that plays them
const keyframes = new WeakMap();

function keyframePtr( array ) {

	let off = keyframes.get( array );

	if ( off === undefined ) {

		off = heapAlloc( array.length * 4 );
		if ( off !== 0 ) {

			F32.set( array, off >> 2 ); registry.register( array, { off, bytes: array.length * 4 } );

		}

		keyframes.set( array, off );

	}

	return off;

}

// Which kernel interpolation a track gets (0..3), or -1 for stock JS.
function trackKind( action, interpolant, pm ) {

	const kind = interpolantPrototypes.indexOf( Object.getPrototypeOf( interpolant ) );
	if ( kind === - 1 ) return - 1;

	if ( interpolant.evaluate !== stockEvaluate || interpolant.copySampleValue_ !== stockCopySample || interpolant.interpolate_ !== stockInterpolate[ kind ] ) return - 1;

	const times = interpolant.parameterPositions, values = interpolant.sampleValues, stride = interpolant.valueSize;

	if ( ! ( times instanceof Float32Array ) || ! ( values instanceof Float32Array ) ) return - 1;
	if ( stride !== pm.valueSize || interpolant.resultBuffer !== pm.buffer ) return - 1;
	if ( times.length < 1 || values.length < times.length * stride ) return - 1;

	const cached = interpolant._cachedIndex;
	if ( ! ( cached >= 0 && cached <= times.length ) || ( cached | 0 ) !== cached ) return - 1;

	if ( kind === K_CUBIC ) {

		if ( times.length < 2 || interpolant.intervalChanged_ !== stockCubicIntervalChanged || interpolant.getSettings_ !== stockGetSettings ) return - 1;
		if ( interpolant.settings !== action._interpolantSettings ) return - 1;
		const oP = interpolant._offsetPrev, oN = interpolant._offsetNext;
		if ( ! ( oP >= 0 && oP + stride <= values.length && oN >= 0 && oN + stride <= values.length ) ) return - 1;

	} else {

		if ( interpolant.intervalChanged_ !== stockNoIntervalChanged ) return - 1;
		if ( kind === K_QUAT && stride !== 4 ) return - 1;

	}

	return kind;

}

// the kernel's interpolant state back into the JS interpolants (they are the record whenever a table is not live)
function writeBack( action, at ) {

	const interpolants = action._interpolants, idx = at.idx;

	for ( let k = 0; k < at.n; k ++ ) {

		const e = at.ptr + k * TRACK_BYTES, interpolant = interpolants[ idx[ k ] ];
		interpolant._cachedIndex = U32[ ( e + 20 ) >> 2 ];

		if ( U8[ e + 13 ] === K_CUBIC ) {

			interpolant._offsetPrev = U32[ ( e + 24 ) >> 2 ];
			interpolant._offsetNext = U32[ ( e + 28 ) >> 2 ];
			interpolant._weightPrev = F64[ ( e + 32 ) >> 3 ];
			interpolant._weightNext = F64[ ( e + 40 ) >> 3 ];

		}

	}

	at.live = false;

}

let buildStamp = 0;
const _kinds = [];

function buildActionTable( action, ms ) {

	let at = action[ kAT ];

	if ( at === undefined ) at = action[ kAT ] = { gen: 0, live: false, ptr: 0, cap: 0, n: 0, idx: [], js: null, jsShared: false, token: null };
	else if ( at.live ) writeBack( action, at );

	if ( nCmd > 0 ) flush(); // a pending command may point at this table

	const interpolants = action._interpolants, pms = action._propertyBindings, nTracks = interpolants.length;
	const stamp = ++ buildStamp;
	let n = 0, mixed = false, jsShared = false;

	for ( let j = 0; j < nTracks; j ++ ) {

		const pm = pms[ j ];
		const wb = pm !== undefined ? kernelBinding( pm, ms ) : null;
		let kind = - 1;

		if ( wb !== null ) {

			kind = trackKind( action, interpolants[ j ], pm );
			if ( kind !== - 1 && ( keyframePtr( interpolants[ j ].parameterPositions ) === 0 || keyframePtr( interpolants[ j ].sampleValues ) === 0 ) ) kind = - 1;

			if ( kind === - 1 ) {

				wb.stampJS = stamp; jsShared = true; if ( wb.stampKernel === stamp ) mixed = true;

			} else {

				wb.stampKernel = stamp; n ++; if ( wb.stampJS === stamp ) mixed = true;

			}

		}

		_kinds[ j ] = kind;

	}

	// one binding fed by a kernel track and a JS track of the same action: keep the whole action in JS, in stock order
	if ( mixed ) n = 0;

	if ( n > at.cap ) {

		if ( at.ptr !== 0 ) {

			registry.unregister( at.token ); heapFree( at.ptr, at.cap * TRACK_BYTES );

		}

		at.ptr = heapAlloc( n * TRACK_BYTES );
		at.cap = at.ptr !== 0 ? n : 0;
		if ( at.ptr !== 0 ) registry.register( at, { off: at.ptr, bytes: n * TRACK_BYTES }, at.token = {} );
		else n = 0;

	}

	at.idx.length = 0;
	at.js = null;

	let k = 0;

	for ( let j = 0; j < nTracks; j ++ ) {

		const kind = n === 0 ? - 1 : _kinds[ j ];

		if ( kind === - 1 ) {

			( at.js || ( at.js = [] ) ).push( j );
			continue;

		}

		const interpolant = interpolants[ j ], pm = pms[ j ];
		const e = at.ptr + k * TRACK_BYTES, e4 = e >> 2;
		U32[ e4 ] = keyframePtr( interpolant.parameterPositions );
		U32[ e4 + 1 ] = keyframePtr( interpolant.sampleValues );
		U32[ e4 + 2 ] = interpolant.parameterPositions.length;
		U8[ e + 12 ] = interpolant.valueSize;
		U8[ e + 13 ] = kind;
		U8[ e + 14 ] = pm[ kPMMix ];
		U32[ e4 + 4 ] = pm[ kPMB ];
		U32[ e4 + 5 ] = interpolant._cachedIndex;

		if ( kind === K_CUBIC ) {

			U32[ e4 + 6 ] = interpolant._offsetPrev;
			U32[ e4 + 7 ] = interpolant._offsetNext;
			F64[ ( e + 32 ) >> 3 ] = interpolant._weightPrev;
			F64[ ( e + 40 ) >> 3 ] = interpolant._weightNext;

		}

		at.idx[ k ++ ] = j;

	}

	at.n = n;
	at.jsShared = jsShared;
	at.gen = ms.gen;
	at.live = true;
	stats.mixerWasmTracks += n;
	stats.mixerJSTracks += nTracks - n;
	return at;

}

// command buffer

const CMD_CAP = 1024;
const CMD = heapAlloc( CMD_CAP * CMD_BYTES );
let nCmd = 0;
let current = null; // the MixerState whose update() is running

function flush() {

	ex.anim_mix( CMD, nCmd, 0, 0, 0 );
	stats.crossings ++;
	nCmd = 0;

}

// AnimationMixer.update, before the action loop. Returns null when the mixer organ is off.
export function mixerBegin( mixer ) {

	if ( nCmd > 0 ) flush(); // left behind by an update that threw
	if ( CMD === 0 || organOff( 'mixer' ) ) {

		current = null; return null;

	}

	const ms = mixer[ kMS ];
	ms.prev = current;
	current = ms;
	return ms;

}

function endingCode( ending ) {

	return ending === ZeroSlopeEnding ? 1 : ending === WrapAroundEnding ? 2 : 0;

}

// AnimationAction._update, in place of its evaluate + accumulate loops. Returns false when the caller
// must run them itself (the mixer organ is off, or this is not a kernel-run update).
export function actionEvaluate( action, clipTime, weight, accuIndex ) {

	const ms = current;
	let at = action[ kAT ];

	if ( ms === null || ms.mixer !== action._mixer ) {

		if ( at !== undefined && at.live ) writeBack( action, at ); // the JS interpolants take over
		return false;

	}

	if ( at === undefined || at.live === false || at.gen !== ms.gen ) at = buildActionTable( action, ms );

	const additive = action.blendMode === AdditiveAnimationBlendMode;

	if ( at.n > 0 ) {

		if ( nCmd === CMD_CAP ) flush();

		const settings = action._interpolantSettings;
		const c = CMD + nCmd * CMD_BYTES, c4 = c >> 2;
		U32[ c4 ] = at.ptr;
		U32[ c4 + 1 ] = at.n;
		U32[ c4 + 2 ] = ( additive ? 1 : 0 ) | ( accuIndex << 1 ) | ( endingCode( settings.endingStart ) << 8 ) | ( endingCode( settings.endingEnd ) << 16 );
		F64[ ( c + 16 ) >> 3 ] = clipTime;
		F64[ ( c + 24 ) >> 3 ] = weight;
		nCmd ++;

	}

	const js = at.js;

	if ( js !== null ) {

		// a JS track accumulating into a buffer the kernel also accumulates into: catch up first, to keep stock's order
		if ( at.jsShared && nCmd > 0 ) flush();

		const interpolants = action._interpolants, propertyMixers = action._propertyBindings;

		if ( additive ) {

			for ( let i = 0, l = js.length; i !== l; ++ i ) {

				const j = js[ i ];
				interpolants[ j ].evaluate( clipTime );
				propertyMixers[ j ].accumulateAdditive( weight );

			}

		} else {

			for ( let i = 0, l = js.length; i !== l; ++ i ) {

				const j = js[ i ];
				interpolants[ j ].evaluate( clipTime );
				propertyMixers[ j ].accumulate( accuIndex, weight );

			}

		}

	}

	return true;

}

function buildApply( ms ) {

	const mixer = ms.mixer, bindings = mixer._bindings, n = mixer._nActiveBindings;

	if ( n > ms.applyCap ) {

		if ( ms.apply !== 0 ) {

			registry.unregister( ms.token ); heapFree( ms.apply, ms.applyCap * APPLY_BYTES );

		}

		ms.apply = heapAlloc( n * APPLY_BYTES );
		ms.applyCap = ms.apply !== 0 ? n : 0;
		if ( ms.apply !== 0 ) registry.register( ms, { off: ms.apply, bytes: n * APPLY_BYTES }, ms.token = {} );

	}

	const js = ms.js;
	js.length = 0;
	let k = 0, slots = null;

	for ( let i = 0; i < n; i ++ ) {

		const pm = bindings[ i ];
		const wb = ms.applyCap >= n ? kernelBinding( pm, ms ) : null;

		if ( wb === null ) {

			js.push( pm ); continue;

		}

		const e = ms.apply + k * APPLY_BYTES, e4 = e >> 2;
		U32[ e4 ] = wb.buf;
		U32[ e4 + 1 ] = wb.dest;
		U32[ e4 + 2 ] = wb.flags;
		U32[ e4 + 3 ] = wb.stale;
		U8[ e + 16 ] = wb.stride;
		U8[ e + 17 ] = wb.mix;
		k ++;

	}

	// Kernel-applied and JS-applied bindings commute unless they write the same object.
	let conflict = false;

	if ( js.length > 0 && k > 0 ) {

		slots = new Set();
		for ( let i = 0; i < n; i ++ ) {

			const wb = bindings[ i ][ kWB ]; if ( wb ) slots.add( wb.slot );

		}

		for ( let i = 0; i < js.length; i ++ ) {

			const b = js[ i ].binding;
			if ( Object.getPrototypeOf( b ) !== PropertyBindingPrototype ) {

				conflict = true; break;

			} // a Composite (AnimationObjectGroup)

			const target = b.targetObject;
			if ( target && target[ kI ] !== undefined && slots.has( target[ kI ] ) ) {

				conflict = true; break;

			}

		}

	}

	if ( conflict ) stats.mixerConflicts ++;
	ms.conflict = conflict;
	ms.nApply = k;
	ms.applyDirty = false;
	ms.applyGen = ms.gen;

}

// AnimationMixer.update, in place of its binding loop.
export function mixerEnd( ms, accuIndex ) {

	if ( ms.applyDirty || ms.applyGen !== ms.gen ) buildApply( ms );

	if ( ms.conflict ) {

		// stock order, stock setters; the kernel only catches up on accumulation
		if ( nCmd > 0 ) flush();
		const bindings = ms.mixer._bindings, nBindings = ms.mixer._nActiveBindings;
		for ( let i = 0; i !== nBindings; ++ i ) bindings[ i ].apply( accuIndex );

	} else {

		if ( nCmd > 0 || ms.nApply > 0 ) {

			ex.anim_mix( CMD, nCmd, ms.apply, ms.nApply, accuIndex );
			stats.crossings ++;
			nCmd = 0;

		}

		const js = ms.js;
		for ( let i = 0, l = js.length; i !== l; ++ i ) js[ i ].apply( accuIndex );

	}

	current = ms.prev;
	ms.prev = null;

}

// AnimationMixer.dispatchEvent: a listener may start, stop or rebind anything, so it must see what stock
// would have computed by now.
export function mixerBeforeEvent( mixer, event ) {

	if ( nCmd > 0 ) {

		const listeners = mixer._listeners;
		if ( listeners !== undefined && listeners[ event.type ] !== undefined && listeners[ event.type ].length > 0 ) flush();

	}

}
