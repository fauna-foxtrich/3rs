// 3rs organ/anim: Skeleton.update, CPU skinning bounds and AnimationMixer evaluation in the wasm kernel.
//
// Organs (names for `globalThis.__3RS.off`, read at every call so one page can run A/B):
//   'skeleton'  Skeleton.update            -> one kernel call per skeleton
//   'skinning'  SkinnedMesh.computeBoundingBox / computeBoundingSphere -> one kernel call per mesh
//   'mixer'     AnimationMixer.update      -> one kernel call per mixer (plus one per event that has listeners)
//
// Storage owned by this module (contract §10), all of it from the seam's allocators:
//
//   per-slot column (slab.addColumn)
//     anim_rot_stale  u8 x1   kernel (mixer apply) sets 1 when it writes a quaternion;
//                             the lazy Euler accessors below read and clear it
//   arena blocks (slab.malloc; released when the owning JS object is collected)
//     per skeleton       bone table u32 x2 per bone [slot, address of the inverse], bone inverses f64 x16 per bone
//                        (copied in before every call), bone matrices f32 x16 per bone (kernel writes, glue copies out)
//     per PropertyMixer  cumulativeWeight, cumulativeWeightAdditive f64 x2;  buffer f64 x valueSize*6
//     per keyframe array a copy of track.times / track.values (f32), taken once; where user code may hold the array, brought up to date as it is read (refreshLoose)
//     per action         track table; per mixer: apply table
//   slab.alloc (never freed): one command buffer
//
// Nothing that user code can hold is a view onto wasm memory, with one exception: PropertyMixer.buffer (used
// internally by three) is an accessor that hands out a fresh view whenever the memory has grown.

import { slab, onQuaternionRebind, settleTRS, ownsTransform, matrixFields, kEu, organOff, kI, kF, kO, kH, kSlot, kForeign, kMatrixWorld, topologyVersion, XF_WORLD, fast } from './slab.js';
import { ANIM_WASM } from './anim.wasm.js';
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

// this organ's own wasm module, instantiated the first time it is needed (see slab.loadOrgan). null while a fetched
// module is on its way: every phase asks slab.organReady() next to its organOff() and takes the stock path on false.
let _k = null;
function K() { return _k !== null ? _k : ( _k = slab.loadOrgan( 'anim', ANIM_WASM ) ); }

// Typed arrays over the whole wasm memory. The seam replaces its own when the memory grows (any allocation
// can do that); these follow through slab.onGrow, so they are always current when a statement reads them.
// Two rules keep that true: never copy one into a longer-lived place, and never write `U32[ i ] = f()` where f
// can allocate (the array is fetched before f runs): allocate into a local first.
let F64, F32, U32, U16, U8;
let memGen = 0; // counts replacements; views handed out by this module carry the count they were made at

function takeViews() {

	F64 = slab.F64; F32 = slab.F32; U32 = slab.U32; U16 = slab.U16; U8 = slab.U8;
	memGen ++;

}

takeViews();
slab.onGrow( takeViews );

export { organOff };
export { K as animKernel, attributeSource, _src, lazyEulerOk }; // for clips.js, whose Rust is in the same module

/**
 * Escape-hatch coverage (3rs/gate/README.md). Units: one skeleton update, one skinned-bounds computation, one
 * track evaluation of a running action, one binding applied by AnimationMixer.update. `handled` were done by the
 * kernel, `declined` by three's JS (organ off for that phase, unsupported track or binding, override).
 */
let nHandled = 0, nCrossings = 0; // (counted on every mixer.update: a store to an object costs more there)
export const coverage = fast( { get handled() { return nHandled; }, declined: 0 } );
/** Why the declined ones were declined (reason -> units), for diagnosis (3rs/tools/cov-node.mjs). */
export const declineReasons = {};
const decline = ( why, n ) => { coverage.declined += n; declineReasons[ why ] = ( declineReasons[ why ] || 0 ) + n; };

export const stats = fast( { get crossings() { return nCrossings; }, skeletonJS: 0, skeletonWasm: 0, skinningWasm: 0, mixerWasmTracks: 0, mixerJSTracks: 0, mixerConflicts: 0, heapFailed: 0 } );

// ---- memory -----------------------------------------------------------------------------------
// slab.malloc throws when the memory is exhausted; here that becomes 0, and the caller stays on the stock JS path.

// With `owner` the block is released when that object is collected, or before by slab.free( ptr ), which also withdraws the
// registration, by address: a token kept on the owner would come back as another object where the owner is read through a deep
// reactive Proxy, the withdrawal would miss, and the finalizer free whoever has the address by then.
function heapAlloc( bytes, owner ) {

	if ( slab.memory === null ) return 0;

	try {

		return owner === undefined ? slab.malloc( bytes ) : slab.mallocFor( owner, bytes );

	} catch ( e ) {

		stats.heapFailed ++;
		return 0;

	}

}

// ---- Skeleton -----------------------------------------------------------------------------------
// One block per skeleton: [ table: n x ( slot u32, address of inverse u32 ) | inverses: n x 16 f64 | out: n x 16 f32 ].
// The bones' world matrices are read in the slab. The bone inverses are plain Matrix4 objects that user code
// may write at any time, so they are copied in before every call (16 loads and stores per bone). The result is
// copied out into skeleton.boneMatrices, which stays the ordinary Float32Array the bone texture was built on.

const kSkel = Symbol( '3rs_skel' );

class SkeletonState {

	constructor() {

		this.n = - 1; // bones.length at build
		this.ok = false; // eligible for the kernel
		this.bones = []; // per bone: the bone the table was built from
		this.flags = null; // Uint32Array per bone: address of the bone's flag byte (the "handed out" byte follows it), NO_BONE: none
		this.world = null; // Int32Array per bone: Float64 index of the bone's world matrix in the slab
		this.topo = - 1; // slab topology version at build (a bone's matrixWorld cannot have been replaced since)
		this.ptr = 0; // the block
		this.cap = 0; // bones the block has room for
		this.outView = null; // Float32Array over the block's `out` part
		this.outGen = - 1; // memGen it was made at
		this.outLen = - 1;

	}

}

const NO_BONE = 0xFFFFFFFF;

/** Skeleton.dispose: the bones of the table are not kept past it. */
export function skeletonDispose( skeleton ) {

	const st = skeleton[ kSkel ];
	if ( st !== undefined ) { st.n = - 1; st.bones = []; }

}

function buildSkeleton( skeleton, st ) {

	const bones = skeleton.bones;
	const n = bones.length;

	st.ok = false;
	st.n = n;
	st.bones.length = n;
	st.topo = topologyVersion();

	// snapshot first, so that an ineligible skeleton is not rebuilt every frame
	for ( let i = 0; i < n; i ++ ) st.bones[ i ] = bones[ i ];

	if ( n > st.cap ) {

		if ( st.ptr !== 0 ) slab.free( st.ptr );
		st.cap = 0;
		st.ptr = heapAlloc( Math.max( n, 1 ) * ( 8 + 128 + 64 ), st );
		if ( st.ptr === 0 ) return;
		st.cap = n;
		st.flags = new Uint32Array( n );
		st.world = new Int32Array( n );
		st.outGen = - 1;

	}

	const t = st.ptr >>> 2, inverses = st.ptr + st.cap * 8;

	for ( let i = 0; i < n; i ++ ) {

		const b = bones[ i ];

		if ( b ) {

			matrixFields( b ); // a class field matrixWorld or matrix nothing has looked at yet (a bone outside any updated tree): goes foreign here
			if ( b[ kForeign ] !== false ) return; // not slab-backed, or matrixWorld was replaced (or not an Object3D at all)
			U32[ t + i * 2 ] = b[ kI ];
			st.flags[ i ] = b[ kF ];
			st.world[ i ] = b[ kSlot ].x + XF_WORLD;

		} else {

			U32[ t + i * 2 ] = 0xFFFFFFFF;
			st.flags[ i ] = NO_BONE;

		}

		U32[ t + i * 2 + 1 ] = inverses + i * 128;

	}

	st.ok = true;

}

// Returns the validated state with the bone inverses copied in, or null when this skeleton has to run stock JS now.
function skeletonState( skeleton ) {

	let st = skeleton[ kSkel ];
	if ( st === undefined ) st = skeleton[ kSkel ] = new SkeletonState();

	const bones = skeleton.bones, inv = skeleton.boneInverses;
	const n = bones.length;

	// a replaced bone.matrixWorld bumps the slab topology version (and so does any add/remove: a rebuild
	// then is cheap and rare); a replaced bone is found by identity.
	let valid = n === st.n && st.topo === topologyVersion();
	const cfg = globalThis.__3RS;
	const trust = cfg !== undefined && cfg !== null && cfg.skeletonTrust === true; // opt-in: skip the per-bone checks and the copy

	if ( valid === true ) {

		if ( st.ok === false ) return null;
		if ( trust === true ) return st;

		const cached = st.bones;
		for ( let i = 0; i < n; i ++ ) if ( bones[ i ] !== cached[ i ] ) {

			valid = false; break;

		}

	}

	if ( valid === false ) {

		buildSkeleton( skeleton, st );
		if ( st.ok === false ) return null;

	}

	// A bone whose matrixWorld user code holds may have been written by hand since the last matrix pass: stock
	// reads the Matrix4, the kernel reads the slab. If the two differ anywhere, this call is stock's.
	const flags = st.flags, world = st.world, cached = st.bones;

	for ( let i = 0; i < n; i ++ ) {

		const f = flags[ i ];

		if ( f !== NO_BONE && ( U8[ f + 1 ] & 2 ) !== 0 ) {

			const e = cached[ i ][ kMatrixWorld ].elements, w = world[ i ];
			for ( let k = 0; k < 16; k ++ ) if ( Object.is( e[ k ], F64[ w + k ] ) === false ) return null;

		}

	}

	let o = ( st.ptr + st.cap * 8 ) >>> 3;

	for ( let i = 0; i < n; i ++ ) {

		const e = inv[ i ].elements;
		F64[ o ] = e[ 0 ]; F64[ o + 1 ] = e[ 1 ]; F64[ o + 2 ] = e[ 2 ]; F64[ o + 3 ] = e[ 3 ];
		F64[ o + 4 ] = e[ 4 ]; F64[ o + 5 ] = e[ 5 ]; F64[ o + 6 ] = e[ 6 ]; F64[ o + 7 ] = e[ 7 ];
		F64[ o + 8 ] = e[ 8 ]; F64[ o + 9 ] = e[ 9 ]; F64[ o + 10 ] = e[ 10 ]; F64[ o + 11 ] = e[ 11 ];
		F64[ o + 12 ] = e[ 12 ]; F64[ o + 13 ] = e[ 13 ]; F64[ o + 14 ] = e[ 14 ]; F64[ o + 15 ] = e[ 15 ];
		o += 16;

	}

	return st;

}

// Skeleton.update. Returns false when the caller must run the stock loop.
export function skeletonUpdate( skeleton ) {

	if ( organOff( 'skeleton' ) || ! slab.organReady( 'anim', ANIM_WASM ) ) return false;

	// stock writes each matrix with toArray(): into a Float32Array that rounds, and drops what does not fit
	const bm = skeleton.boneMatrices;
	const st = bm instanceof Float32Array && ( bm.length & 15 ) === 0 ? skeletonState( skeleton ) : null;

	if ( st === null ) {

		stats.skeletonJS ++; decline( 'skeleton', 1 ); return false;

	}

	const count = Math.min( st.n, bm.length >>> 4 );
	const out = st.ptr + st.cap * 136;

	K().anim_skel_update( st.ptr, count, out );
	slab.crossings ++;
	nCrossings ++;
	stats.skeletonWasm ++; nHandled ++;

	if ( st.outGen !== memGen || st.outLen !== count ) {

		st.outView = F32.subarray( out >>> 2, ( out >>> 2 ) + count * 16 );
		st.outGen = memGen; st.outLen = count;

	}

	bm.set( st.outView );
	return true;

}


// ---- SkinnedMesh bounds -----------------------------------------------------------------------------
// computeBoundingBox / computeBoundingSphere: the attributes are copied into a scratch block (a memcpy per
// call, so in-place edits of the geometry are always seen) and the whole mesh is skinned in one kernel call.

// taken at load through pure expressions: a bundle that never computes skinned bounds drops them (and the classes)
const stockGetters = /*@__PURE__*/ ( () => { const p = BufferAttribute.prototype; return [ p.getX, p.getY, p.getZ, p.getW ]; } )();
const stockInterleavedGetters = /*@__PURE__*/ ( () => { const p = InterleavedBufferAttribute.prototype; return [ p.getX, p.getY, p.getZ, p.getW ]; } )();

const _src = { array: null, offset: 0, stride: 0 };
function srcArray() { const a = _src.array; _src.array = null; return a; } // taken out: not held between calls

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

	if ( ( _src.offset | 0 ) === _src.offset && ( _src.stride | 0 ) === _src.stride && a.getX === getters[ 0 ] && a.getY === getters[ 1 ] && a.getZ === getters[ 2 ] && a.getW === getters[ 3 ] ) return true;
	_src.array = null;
	return false;

}

let scratch = 0, scratchBytes = 0;

function scratchFor( bytes ) {

	if ( bytes > scratchBytes ) {

		if ( scratch !== 0 ) slab.free( scratch );
		scratchBytes = Math.max( bytes, scratchBytes * 2, 1 << 16 );
		scratch = heapAlloc( scratchBytes );
		if ( scratch === 0 ) scratchBytes = 0;

	}

	return scratch;

}

// copies elements [offset, offset + length) of a typed array to byte offset `to`
function copyIn( array, offset, length, to ) {

	const src = offset === 0 && length === array.length ? array : array.subarray( offset, offset + length );
	if ( array instanceof Float32Array ) F32.set( src, to >>> 2 );
	else if ( array instanceof Uint8Array ) U8.set( src, to );
	else U16.set( src, to >>> 1 );

}

// mode 0: box (target = mesh.boundingBox, already made empty), mode 1: sphere. Returns false when the
// caller must run the stock per-vertex loop. `getVertexPosition` / `applyBoneTransform` are SkinnedMesh's own.
export function skinnedBounds( mesh, mode, getVertexPosition, applyBoneTransform ) {

	const done = skinnedBounds_( mesh, mode, getVertexPosition, applyBoneTransform );
	_src.array = null; // keeps nothing of the user's alive
	if ( done === true ) { nHandled ++; return true; }
	decline( 'skinned-bounds', 1 );
	return false;

}

function skinnedBounds_( mesh, mode, getVertexPosition, applyBoneTransform ) {

	if ( organOff( 'skinning' ) || ! slab.organReady( 'anim', ANIM_WASM ) ) return false;
	if ( mesh.getVertexPosition !== getVertexPosition || mesh.applyBoneTransform !== applyBoneTransform ) return false;

	const geometry = mesh.geometry, skeleton = mesh.skeleton;
	const position = geometry.getAttribute( 'position' ), skinIndex = geometry.attributes.skinIndex, skinWeight = geometry.attributes.skinWeight;

	if ( position !== geometry.attributes.position || ! skeleton || ! skeleton.bones || ! skeleton.boneInverses ) return false;
	if ( geometry.morphAttributes.position && mesh.morphTargetInfluences ) return false; // morphed positions stay in JS

	const count = position.count;
	if ( ! ( count >= 0 ) || ( count | 0 ) !== count ) return false;

	// position: f32. skinIndex: u8 / u16 / f32, not normalized. skinWeight: f32. Plain or interleaved.

	if ( ! attributeSource( position, 3 ) ) return false;
	const pa = srcArray(), pOff = _src.offset, pStride = _src.stride, pLen = count === 0 ? 0 : ( count - 1 ) * pStride + 3;
	if ( ! ( pa instanceof Float32Array ) || pa.length < pOff + pLen ) return false;

	if ( ! attributeSource( skinIndex, 4 ) || skinIndex.itemSize !== 4 ) return false;
	const ia = srcArray(), iOff = _src.offset, iStride = _src.stride, iLen = count === 0 ? 0 : ( count - 1 ) * iStride + 4;
	const indexKind = ia instanceof Uint8Array ? 0 : ia instanceof Uint16Array ? 1 : ia instanceof Float32Array ? 2 : - 1;
	if ( indexKind === - 1 || ( indexKind !== 2 && skinIndex.normalized ) || ia.length < iOff + iLen ) return false;

	if ( ! attributeSource( skinWeight, 4 ) || skinWeight.itemSize !== 4 ) return false;
	const wa = srcArray(), wOff = _src.offset, wStride = _src.stride, wLen = count === 0 ? 0 : ( count - 1 ) * wStride + 4;
	if ( ! ( wa instanceof Float32Array ) || wa.length < wOff + wLen ) return false;

	const st = skeletonState( skeleton );
	if ( st === null ) return false;

	const n = st.n;
	const posBytes = ( ( pLen * 4 + 7 ) & ~ 7 ) >>> 0, idxBytes = ( ( iLen * ia.BYTES_PER_ELEMENT + 7 ) & ~ 7 ) >>> 0, wBytes = wLen * 4;
	const base = scratchFor( 320 + posBytes + idxBytes + wBytes );
	if ( base === 0 ) return false;

	const bind = base, bindInverse = base + 128, out = base + 256;
	const pos = base + 320, idx = pos + posBytes, weights = idx + idxBytes;

	const bm = mesh.bindMatrix.elements, bi = mesh.bindMatrixInverse.elements;
	for ( let i = 0; i < 16; i ++ ) {

		F64[ ( bind >>> 3 ) + i ] = bm[ i ]; F64[ ( bindInverse >>> 3 ) + i ] = bi[ i ];

	}

	copyIn( pa, pOff, pLen, pos );
	copyIn( ia, iOff, iLen, idx );
	copyIn( wa, wOff, wLen, weights );

	const rc = K().anim_skin_bounds( st.ptr, n, bind, bindInverse, pos, pStride, idx, iStride, indexKind, weights, wStride, count, mode, out );
	slab.crossings ++;
	nCrossings ++;
	if ( rc !== 0 ) return false; // stock would throw on this mesh: let it
	stats.skinningWasm ++;

	const o = out >>> 3;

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
//
// JS writes of the quaternion use the same byte: onQuaternionChange marks the Euler stale, and the angles are
// computed when somebody asks. setFromQuaternion is a pure function of the quaternion and the order (setting the
// order syncs first), so the angles read are stock's bit for bit; code that decomposes or slerps into an object
// and never reads .rotation skips a matrix, an asin and two atan2 per write (3rs/reports/inst-regression.md).

export const kQuatChange = Symbol( '3rs_quatChange' ); // Object3D: its own onQuaternionChange closure

const ROT_STALE = slab.memory !== null ? slab.addColumn( 'anim_rot_stale', Uint8Array, 1 ) : null; // see header; zeroed by the seam when a slot is recycled

const kEX = Symbol( '3rs_ex' ), kEY = Symbol( '3rs_ey' ), kEZ = Symbol( '3rs_ez' ), kEOrder = Symbol( '3rs_eorder' );
const kEStale = Symbol( '3rs_estale' ); // byte address of this Euler's anim_rot_stale byte
const kEQuat = Symbol( '3rs_equat' ); // the owner's quaternion view, which stale angles are computed from
const kEOwn = Symbol( '3rs_eown' ); // the owner's onRotationChange: while it is the callback, a write goes straight to the quaternion (eulerWritten)

function SlabEuler( stale ) {

	this.isEuler = true;
	this[ kEX ] = 0;
	this[ kEY ] = 0;
	this[ kEZ ] = 0;
	this[ kEOrder ] = Euler.DEFAULT_ORDER;
	this[ kEStale ] = stale;
	this[ kEQuat ] = null;
	this[ kEOwn ] = null;

}

// An angle was written. Stock calls the callback, a closure of the Object3D's constructor that calls quaternion.setFromEuler().
// Same call here, without fetching the closure and its context: in a scene of 10,000 meshes those are two cache misses.
function eulerWritten( e ) {

	if ( e._onChangeCallback === e[ kEOwn ] ) e[ kEQuat ]._fromEuler( e, false ); else e._onChangeCallback();

}

function syncEuler( e ) {

	U8[ e[ kEStale ] ] = 0;
	e.setFromQuaternion( e[ kEQuat ], undefined, false ); // what stock's onQuaternionChange does at once

}

// Written out three times: one accessor body shared through a `key` variable is one keyed-access site that sees three
// symbols, which V8 treats as megamorphic (rotation.set() measured about 2.5 times stock's cost with it).
SlabEuler.prototype = Object.create( Euler.prototype, {
	constructor: { value: Euler, writable: true, configurable: true }, // clone() yields a plain Euler
	_x: {
		get() { if ( U8[ this[ kEStale ] ] !== 0 ) syncEuler( this ); return this[ kEX ]; },
		set( v ) { if ( U8[ this[ kEStale ] ] !== 0 ) syncEuler( this ); this[ kEX ] = v; },
		enumerable: true, configurable: true
	},
	_y: {
		get() { if ( U8[ this[ kEStale ] ] !== 0 ) syncEuler( this ); return this[ kEY ]; },
		set( v ) { if ( U8[ this[ kEStale ] ] !== 0 ) syncEuler( this ); this[ kEY ] = v; },
		enumerable: true, configurable: true
	},
	_z: {
		get() { if ( U8[ this[ kEStale ] ] !== 0 ) syncEuler( this ); return this[ kEZ ]; },
		set( v ) { if ( U8[ this[ kEStale ] ] !== 0 ) syncEuler( this ); this[ kEZ ] = v; },
		enumerable: true, configurable: true
	},
	x: {
		get() { if ( U8[ this[ kEStale ] ] !== 0 ) syncEuler( this ); return this[ kEX ]; },
		set( v ) { if ( U8[ this[ kEStale ] ] !== 0 ) syncEuler( this ); this[ kEX ] = v; eulerWritten( this ); },
		enumerable: false, configurable: true
	},
	y: {
		get() { if ( U8[ this[ kEStale ] ] !== 0 ) syncEuler( this ); return this[ kEY ]; },
		set( v ) { if ( U8[ this[ kEStale ] ] !== 0 ) syncEuler( this ); this[ kEY ] = v; eulerWritten( this ); },
		enumerable: false, configurable: true
	},
	z: {
		get() { if ( U8[ this[ kEStale ] ] !== 0 ) syncEuler( this ); return this[ kEZ ]; },
		set( v ) { if ( U8[ this[ kEStale ] ] !== 0 ) syncEuler( this ); this[ kEZ ] = v; eulerWritten( this ); },
		enumerable: false, configurable: true
	},
	set: { // all four are overwritten, so stale angles need no computing: one flag write for the four checks of the setters
		value: function set( x, y, z, order = this[ kEOrder ] ) {

			U8[ this[ kEStale ] ] = 0;
			this[ kEX ] = x; this[ kEY ] = y; this[ kEZ ] = z; this[ kEOrder ] = order;
			eulerWritten( this );
			return this;

		}, writable: true, configurable: true
	},
	// Replaced on one object's Euler, it is called at the moment stock calls it, at every change of the quaternion: from then
	// on the angles are not computed late.
	setFromQuaternion: {
		get() { return Euler.prototype.setFromQuaternion; },
		set( v ) {

			const e = this, q = e[ kEQuat ];

			if ( q !== undefined && q !== null ) {

				const changed = q._onChangeCallback; // the object's own marks the angles stale; the user's does what it does
				q._onChange( function () { changed.call( q ); if ( U8[ e[ kEStale ] ] !== 0 ) syncEuler( e ); } ); // (a mixer lets go of it, too)

			}

			Object.defineProperty( e, 'setFromQuaternion', { value: v, writable: true, enumerable: true, configurable: true } );

		},
		configurable: true
	},
	toJSON: { value: function toJSON() { return { isEuler: true, _x: this._x, _y: this._y, _z: this._z, _order: this._order, ...this }; }, writable: true, configurable: true }, // own properties in stock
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

	const stale = ROT_STALE.ptr( slot );
	U8[ stale ] = 0;
	return new SlabEuler( stale );

}

// Object3D constructor, after quaternion._onChange( onQuaternionChange )
export function objectEulerBind( object, rotation, quaternion, onQuaternionChange ) {

	object[ kQuatChange ] = onQuaternionChange;
	rotation[ kEQuat ] = quaternion;
	rotation[ kEOwn ] = rotation._onChangeCallback;
	quaternion[ kEu ] = rotation;

}

/** onQuaternionChange of a slab-backed Object3D: its Euler recomputes itself when next read or written. */
export function eulerStale( rotation ) { U8[ rotation[ kEStale ] ] = 1; }

// Whether the kernel may write this object's quaternion and leave its Euler to recompute lazily.
function lazyEulerOk( node ) {

	const e = node.rotation, cb = node[ kQuatChange ];

	return cb !== undefined &&
		node.quaternion._onChangeCallback === cb && // nobody replaced the callback
		Object.getPrototypeOf( e ) === SlabEuler.prototype && e[ kEStale ] === ROT_STALE.ptr( node[ kI ] ) && e[ kEQuat ] === node.quaternion;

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
// `buffer` is therefore an accessor on PropertyMixer.prototype: the view is made again when the memory has grown.
//
// Block layouts (byte offsets):
//   PropertyMixer   [0] cumulativeWeight f64  [8] cumulativeWeightAdditive f64  [16..] buffer f64[]
//   track (48)      [0] times* [4] values* [8] n [12] stride u8 [13] kind u8 [14] mix u8 [16] buffer*
//                   [20] cachedIndex [24] offsetPrev [28] offsetNext [32] weightPrev f64 [40] weightNext f64
//   command (32)    [0] tracks* [4] n [8] flags [16] clipTime f64 [24] weight f64
//   apply (24)      [0] buffer* [4] dest* [8] flag byte* [12] anim_rot_stale byte* or 0 [16] slot [20] stride u8 [21] mix u8 [22] changed u8
//                   dest 0: JS stores the value where `changed` says so (arrayTarget); slot 0xffffffff: no flag to set

const kPMA = Symbol( '3rs_pm_weights' ); // PropertyMixer: a private array holding its two cumulative weights, or null: they are in wasm memory
const kPMW = Symbol( '3rs_pm_w' ); // PropertyMixer: index of cumulativeWeight in that array (or in the memory's Float64Array)
const kPMB = Symbol( '3rs_pm_buffer' ); // PropertyMixer: byte address of its buffer in wasm memory, 0 if not there
const kPMLen = Symbol( '3rs_pm_len' ); // PropertyMixer: elements in the buffer
const kPMV = Symbol( '3rs_pm_view' ); // PropertyMixer: the current `buffer`
const kPMGen = Symbol( '3rs_pm_gen' ); // PropertyMixer: memGen its view was made at, or PRIVATE
const kPMTok = Symbol( '3rs_pm_tok' ); // PropertyMixer and each view handed out for it: the block lives as long as any of them
const kPMAt = Symbol( '3rs_pm_at' ); // each such view: the address of its block (a number: read through a deep reactive Proxy, a token is not the same object)
const kPMMix = Symbol( '3rs_pm_mix' ); // PropertyMixer: 0 lerp, 1 slerp, 2 select (never in the kernel)
const kWB = Symbol( '3rs_wb' ); // PropertyMixer: its kernel binding (undefined: not known yet, null: none)
const kMS = Symbol( '3rs_ms' ); // PropertyMixer and AnimationMixer: the MixerState
const kOwner = Symbol( '3rs_owner' ); // PropertyBinding: the PropertyMixer that owns it
const kStJS = Symbol( '3rs_st_js' ), kStK = Symbol( '3rs_st_k' ); // PropertyMixer: last table build that gave it a JS / kernel track
const kAT = Symbol( '3rs_at' ); // AnimationAction: its track table
const kAGen = Symbol( '3rs_agen' ); // AnimationAction: memGen its interpolants' result buffers were checked at
const kALoose = Symbol( '3rs_aloose' ); // AnimationAction: user code has had its interpolants (interpolantsHandedOut)
const kSnap = Symbol( '3rs_snap' ); // PropertyMixer of a handed-out mixer: what its tables were last decided on (verifyBindings)
export const kInterpolants = Symbol( '3rs_interpolants' ), kPropertyBindings = Symbol( '3rs_pbs' ); // AnimationAction: the arrays behind its accessors
export const kBindings = Symbol( '3rs_bindings' ), kBindingsByRoot = Symbol( '3rs_bindings_by_root' ); // AnimationMixer: the same
export const kTimes = Symbol( '3rs_times' ), kValues = Symbol( '3rs_values' ); // KeyframeTrack: the same
const kAWasm = Symbol( '3rs_awasm' ); // AnimationAction: some interpolant writes into wasm memory (repointResults)

export { kPMA, kPMW, kPMV, kPMGen, F64 as HEAP_F64, memGen as HEAP_GEN };

const MIX_LERP = 0, MIX_SLERP = 1, MIX_SELECT = 2;
const TRACK_BYTES = 48, CMD_BYTES = 32, APPLY_BYTES = 24;

/** kPMGen of a buffer that is not in wasm memory (heap exhausted, organ off at construction, non-numeric, or assigned by user code). */
export const PRIVATE = - 2;

// PropertyMixer constructor: the buffer (and the two cumulative weights) in wasm memory.
// typeName is the track's ValueTypeName; `length` is what stock would allocate.
export function mixerBuffer( pm, typeName, length ) {

	pm[ kWB ] = undefined;
	pm[ kMS ] = null;
	pm.binding[ kOwner ] = pm;

	const mix = typeName === 'quaternion' ? MIX_SLERP : ( typeName === 'string' || typeName === 'bool' ) ? MIX_SELECT : MIX_LERP;
	pm[ kPMMix ] = mix;
	pm[ kPMLen ] = length;

	// a PropertyMixer born while the organ is off is plain stock for life
	const tok = {}, off = ( mix === MIX_SELECT || organOff( 'mixer' ) ) ? 0 : heapAlloc( 16 + length * 8, tok );

	if ( off === 0 ) {

		pm[ kPMA ] = new Float64Array( 2 );
		pm[ kPMW ] = 0;
		pm[ kPMB ] = 0;
		pm[ kPMTok ] = null;
		pm[ kPMV ] = mix === MIX_SELECT ? new Array( length ) : new Float64Array( length );
		pm[ kPMGen ] = PRIVATE;
		return;

	}

	pm[ kPMA ] = null;
	pm[ kPMW ] = off >>> 3;
	pm[ kPMB ] = off + 16;
	pm[ kPMTok ] = tok;
	mixerBufferView( pm );

}

// PropertyMixer `buffer` getter, when the memory has grown since the view was made
export function mixerBufferView( pm ) {

	const view = new Float64Array( slab.buffer, pm[ kPMB ], pm[ kPMLen ] );
	view[ kPMTok ] = pm[ kPMTok ]; // interpolants hold the view too
	view[ kPMAt ] = pm[ kPMB ];
	pm[ kPMV ] = view;
	pm[ kPMGen ] = memGen;
	return view;

}

// PropertyMixer.saveOriginalState for a buffer in wasm memory. Stock hands `this.buffer` to binding.getValue, which
// runs user code (a property getter, a toArray) that may allocate and grow the memory: the view it writes into is
// then detached and the original state silently stays zero. Here getValue writes into a JS array, and the values
// go into the view that is current afterwards. Same values, same order of calls.
export function mixerSaveOriginal( pm ) {

	const stride = pm.valueSize, o = stride * pm._origIndex;
	const tmp = new Array( o + stride ), before = pm.buffer;
	for ( let k = 0; k < stride; k ++ ) tmp[ o + k ] = before[ o + k ]; // a binding without a node, or an array shorter than the track, writes nothing here
	pm.binding.getValue( tmp, o );
	const buffer = pm.buffer; // fresh if the memory grew
	for ( let k = 0; k < stride; k ++ ) buffer[ o + k ] = tmp[ o + k ];
	for ( let i = stride, e = o; i !== e; ++ i ) buffer[ i ] = buffer[ o + ( i % stride ) ];
	pm._setIdentity();
	pm.cumulativeWeight = 0;
	pm.cumulativeWeightAdditive = 0;

}

// An interpolant that writes to the block, or the copy of it (evict), its PropertyMixer had before: to the one it has now.
function repointResult( interpolant, pm ) {

	const rb = interpolant && interpolant.resultBuffer, buffer = pm.buffer;
	if ( rb && rb !== buffer && rb[ kPMAt ] !== undefined && rb[ kPMAt ] === buffer[ kPMAt ] ) interpolant.resultBuffer = buffer;

}

// After the memory has grown, the views this action's interpolants write their results to are detached
// (writes to them are dropped without an error): point them at the PropertyMixers' current ones.
function repointResults( action ) {

	const interpolants = action[ kInterpolants ], pms = action[ kPropertyBindings ];
	let wasm = false;

	for ( let j = 0, n = interpolants.length; j < n; j ++ ) {

		const pm = pms[ j ];
		if ( pm === undefined || pm[ kPMGen ] === undefined ) continue;
		if ( pm[ kPMGen ] !== PRIVATE ) wasm = true;
		repointResult( interpolants[ j ], pm );

	}

	action[ kAGen ] = memGen;
	action[ kAWasm ] = wasm; // some track writes into wasm memory

}

// stock functions, captured at load: a patched prototype or instance drops to the JS path

// (pure expressions, so that a bundle without the mixer drops them and the interpolant classes)
const stockEvaluate = /*@__PURE__*/ ( () => Interpolant.prototype.evaluate )();
const stockCopySample = /*@__PURE__*/ ( () => Interpolant.prototype.copySampleValue_ )();
const stockNoIntervalChanged = /*@__PURE__*/ ( () => Interpolant.prototype.intervalChanged_ )();
const stockGetSettings = /*@__PURE__*/ ( () => Interpolant.prototype.getSettings_ )();
const stockLinear = /*@__PURE__*/ ( () => LinearInterpolant.prototype.interpolate_ )();
const stockDiscrete = /*@__PURE__*/ ( () => DiscreteInterpolant.prototype.interpolate_ )();
const stockCubic = /*@__PURE__*/ ( () => CubicInterpolant.prototype.interpolate_ )();
const stockQuaternion = /*@__PURE__*/ ( () => QuaternionLinearInterpolant.prototype.interpolate_ )();
const stockInterpolate = [ stockLinear, stockDiscrete, stockCubic, stockQuaternion ];
const stockCubicIntervalChanged = /*@__PURE__*/ ( () => CubicInterpolant.prototype.intervalChanged_ )();
const stockVector3FromArray = /*@__PURE__*/ ( () => Vector3.prototype.fromArray )();
const stockQuaternionFromArray = /*@__PURE__*/ ( () => Quaternion.prototype.fromArray )();
const stockSlerpFlat = /*@__PURE__*/ ( () => Quaternion.slerpFlat )();
const stockMultiplyFlat = /*@__PURE__*/ ( () => Quaternion.multiplyQuaternionsFlat )();
const protoL = /*@__PURE__*/ ( () => LinearInterpolant.prototype )();
const protoD = /*@__PURE__*/ ( () => DiscreteInterpolant.prototype )();
const protoC = /*@__PURE__*/ ( () => CubicInterpolant.prototype )();
const protoQ = /*@__PURE__*/ ( () => QuaternionLinearInterpolant.prototype )();
const protoVector3 = /*@__PURE__*/ ( () => Vector3.prototype )();
const protoQuaternion = /*@__PURE__*/ ( () => Quaternion.prototype )();
const interpolantPrototypes = [ protoL, protoD, protoC, protoQ ];
const K_CUBIC = 2, K_QUAT = 3;

let PropertyBindingPrototype = null, stockSetValue = null, stockUnbound = null;
let PropertyMixerPrototype = null, stockPM = null;
// The same two for `protos`, as constant objects: the engine folds a compare between constants away, not one that
// goes through a `let`. mixerProbe inherits from PropertyMixer.prototype and has nothing of its own.
const mixerProbe = {}, mixerStock = {}; // (filled once: a field written twice is no constant)
const classQuaternion = /*@__PURE__*/ ( () => Quaternion )(); // (an import is read again on every use)
let Object3DPrototype = null, stockNeedsUpdateSetter;

// PropertyBinding.js and Object3D.js hand their prototypes over (importing them here would be circular)
// (on the first construction of a PropertyBinding; `stock` holds the setters as they were when PropertyBinding.js loaded)
export function registerPropertyBinding( proto, stock = proto ) {

	PropertyBindingPrototype = proto;
	stockSetValue = stock._setValue_fromArray_setMatrixWorldNeedsUpdate;
	stockUnbound = stock._setValue_unbound;

}

// (on the first construction of a PropertyMixer; `stock` holds its methods as they were at load)
export function registerPropertyMixer( proto, stock ) {

	PropertyMixerPrototype = proto;
	stockPM = stock;
	Object.setPrototypeOf( mixerProbe, proto );
	Object.assign( mixerStock, { apply: stock.apply, accumulate: stock.accumulate, accumulateAdditive: stock.accumulateAdditive, identityNumeric: stock.identityNumeric } );
	stockSteps.splice( 21, 4, stock.apply, stock.accumulate, stock.accumulateAdditive, stock.identityNumeric );

}

export function animRegisterObject3D( proto ) {

	Object3DPrototype = proto;

}

// the seam installs its flag accessors on Object3D.prototype when the first slab-backed object is constructed
function needsUpdateSetter() {

	if ( stockNeedsUpdateSetter === undefined ) {

		const d = Object.getOwnPropertyDescriptor( Object3DPrototype, 'matrixWorldNeedsUpdate' );
		if ( d === undefined || d.set === undefined ) return null;
		stockNeedsUpdateSetter = d.set;

	}

	return stockNeedsUpdateSetter;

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
		this.js = []; // active PropertyMixers PropertyMixer.apply applies
		this.stores = []; // { changed, from, n, array, index }: the kernel blends and compares, JS stores the numbers
		this.conflict = false; // a JS-applied binding writes an object the kernel also writes: keep stock order
		this.prev = null;
		this.wbGen = 0; // wbGen the kernel bindings of its PropertyMixers were decided at
		this.loose = false; // user code has had its PropertyMixers: verifyBindings on every update

	}

}

export function mixerInit( mixer ) {

	mixer[ kMS ] = new MixerState( mixer );

}

// AnimationMixer._lendBinding / _takeBackBinding
export function mixerBindingsChanged( mixer ) {

	const ms = mixer[ kMS ];
	ms.applyDirty = true;
	if ( ms.js.length > 0 ) ms.js = [];
	if ( ms.stores.length > 0 ) ms.stores = []; // rebuilt at the next update; an uncached binding is not held until then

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

// ---- what user code may change under the tables (3rs/reports/anim-patch.md)
// Stock looks up every method, array and target again on each update. The tables are decided once, so each way to
// change one of them has to be noticed, and at no cost per track while nothing is touched (checking each track and
// binding on every update was measured: +55% to +135% on mixer.update). Four mechanisms:
//   prototypes and statics   25 compares in AnimationMixer.update, then protosMoved()
//   private arrays           `action._interpolants`, `action._propertyBindings`, `mixer._bindings` and
//                            `mixer._bindingsByRootAndName` are accessors. An action whose interpolants somebody has
//                            read runs in stock JS; a mixer whose PropertyMixers somebody has read is verified
//                            binding by binding on every update, and stays on the kernel while they are intact.
//   keyframes                `track.times` / `track.values` are accessors: an array user code gave or read is `loose`, and
//                            the keyframes an update reads from it are copied again first
//   quaternion callback      `quaternion._onChange()` on an animated quaternion

let kfGen = 1; // a keyframe copy was retired, or a prototype changed: track tables rebuild
let wbGen = 1; // a prototype or a quaternion callback changed: kernel bindings are decided again, apply tables rebuild

export const protos = {
	seen: null, // what protosMoved() last saw, null while they are all three's own
	L: protoL, D: protoD, C: protoC, Q: protoQ, rotation: protoQuaternion, vector: protoVector3, statics: classQuaternion, mixer: mixerProbe, mixerStock,
	evaluate: stockEvaluate, linear: stockLinear, discrete: stockDiscrete, cubic: stockCubic, quaternion: stockQuaternion, copySample: stockCopySample, noIntervalChanged: stockNoIntervalChanged, cubicIntervalChanged: stockCubicIntervalChanged,
	getSettings: stockGetSettings, slerpFlat: stockSlerpFlat, multiplyFlat: stockMultiplyFlat, quaternionFromArray: stockQuaternionFromArray, vector3FromArray: stockVector3FromArray
};

// Every function the kernel stands in for that is looked up through a prototype or a class (the instance's own come with
// the hand-outs below) against three's own. AnimationMixer.update holds the same 25 compares written out, and calls
// protosMoved() when one fails: V8 folds them away there while nobody writes to a prototype, since every operand hangs off one
// module constant. A function of its own, however empty, cost 4 % of the update of a one-track mixer (the call, on the M1).
// (through the subclasses: this sees Interpolant.prototype and an override added below it)
function protosNow() {

	const { L, D, C, Q, mixer, statics } = protos;
	return [ L.evaluate, D.evaluate, C.evaluate, Q.evaluate, L.interpolate_, D.interpolate_, C.interpolate_, Q.interpolate_,
		L.copySampleValue_, D.copySampleValue_, C.copySampleValue_, Q.copySampleValue_, L.intervalChanged_, D.intervalChanged_, C.intervalChanged_, Q.intervalChanged_,
		C.getSettings_, statics.slerpFlat, statics.multiplyQuaternionsFlat, protos.rotation.fromArray, protos.vector.fromArray,
		mixer.apply, mixer.accumulate, mixer.accumulateAdditive, mixer._setAdditiveIdentityNumeric ];

}

// what protosNow() gave when this module was loaded; the PropertyMixer's four (the last ones) come from registerPropertyMixer
const stockSteps = /*@__PURE__*/ protosNow();

const same = ( a, b ) => a.every( ( f, i ) => f === b[ i ] );

export function protosMoved() {

	if ( PropertyMixerPrototype === null ) return; // no PropertyMixer yet

	const now = protosNow(), seen = protos.seen;

	if ( same( now, stockSteps ) ) {

		if ( seen === null ) return;
		protos.seen = null; // restored

	} else {

		if ( seen !== null && same( now, seen ) ) return;
		protos.seen = now;

	}

	kfGen ++;
	wbGen ++;

}

// AnimationAction `_interpolants`: from here on the action's interpolants are user code's to patch, replace or edit.
// Their state goes back into them, the action's tracks stay in JS (buildActionTable), and the keyframe arrays they
// hold are no longer played from a copy, by this action or any other that shares them.
export function interpolantsHandedOut( action ) {

	if ( action[ kALoose ] === true ) return;
	action[ kALoose ] = true;

	if ( nCmd > 0 ) flush();
	const at = action[ kAT ];
	if ( at !== undefined && at.live ) writeBack( action, at ); // the table is built again at the next update
	interpolantsReachable( action );
	repointResults( action ); // (an uncached action is not in the list evict goes through)
	for ( const interpolant of action[ kInterpolants ] ) { retireKeyframes( interpolant.parameterPositions ); retireKeyframes( interpolant.sampleValues ); }

}

// r188: AnimationAction._setEndings sets every interpolant's _cachedIndex to 0 when the endings change. Reading
// `action._interpolants` for that would hand them out (above), so it comes here: the interpolants and, while the kernel
// holds them, their rows in the action's table (cachedIndex at [20]) are both set to 0.
export function interpolantsResetCache( action ) {

	const interpolants = action[ kInterpolants ];
	if ( interpolants === undefined ) return;
	if ( nCmd > 0 ) flush(); // a pending command reads the row
	for ( let i = 0, n = interpolants.length; i !== n; ++ i ) interpolants[ i ]._cachedIndex = 0;
	const at = action[ kAT ];
	if ( at !== undefined && at.live ) for ( let k = 0; k < at.n; k ++ ) U32[ ( at.ptr + k * TRACK_BYTES + 20 ) >>> 2 ] = 0;

}

// ---- buffers that user code is given
// Growing the memory replaces every view of it, and any user code may do that (a few thousand new Object3D). A buffer that
// user code is handed, or that it runs in the middle of using, can therefore not be such a view: the rest of the numbers would be read
// as undefined, and what it writes would be lost. So that PropertyMixer gets a buffer of its own, as in stock, and is stock's from
// there on (evict): one whose interpolant is or may be the user's, whose methods are, or whose value goes through code of his
// (buildApply). Its interpolants write there too. If it was for a prototype that is then restored, it comes back (forgetBindings).
// What is the same is told by the block's address: `this` may have been a reactive Proxy, and what is read through it is one too.
const kAway = Symbol( '3rs_away' ); // PropertyMixer: why, if it may come back
const AWAY = 1, AWAY_OFF = 2; // user code; the organ was off

function repointTo( pm, ms, to ) {

	for ( const action of ms.mixer._actions ) if ( action ) { // (the lists can have holes: buildApply)

		const interpolants = action[ kInterpolants ], pms = action[ kPropertyBindings ];

		for ( let j = 0; j < pms.length; j ++ ) if ( pms[ j ] && pms[ j ][ kPMB ] === pm[ kPMB ] && interpolants[ j ] ) {

			const rb = interpolants[ j ].resultBuffer; // (one the user has put there stays)
			if ( rb && rb[ kPMAt ] === pm[ kPMB ] ) interpolants[ j ].resultBuffer = to;

		}

	}

	bindingChanged( pm.binding );
	ms.gen ++; // (it may not know its mixer yet)

}

function evict( pm, ms, why ) {

	if ( pm[ kPMGen ] === PRIVATE || pm[ kPMGen ] === undefined ) return;
	if ( nCmd > 0 ) flush(); // a pending command writes into it
	const to = Float64Array.from( pm.buffer );
	to[ kPMAt ] = pm[ kPMB ];
	pm[ kPMV ] = to;
	pm[ kPMGen ] = PRIVATE;
	if ( why !== 0 ) pm[ kAway ] = why;
	repointTo( pm, ms, to );

}

function comeBack( pm, ms ) {

	const from = pm[ kPMV ];
	pm[ kAway ] = undefined;
	if ( ms.loose || pm[ kPMGen ] !== PRIVATE ) return;
	const to = mixerBufferView( pm );
	to.set( from );
	repointTo( pm, ms, to );

}

// AnimationMixer._bindAction: new, or uncached before and now played again. Then it may have got other PropertyMixers (an action on the same
// targets has brought its own since), and its table still says where the old ones were: it is made again.
export function actionBound( action ) {

	const at = action[ kAT ];

	if ( at !== undefined ) {

		if ( nCmd > 0 ) flush(); // a pending command reads the table
		if ( at.live ) writeBack( action, at );
		action[ kAGen ] = undefined; // where its results go is looked at again too (repointResults)

	}

	interpolantsReachable( action );

}

// an action whose interpolants user code has had: now, and each time the action is bound again
function interpolantsReachable( action ) {

	const ms = action._mixer && action._mixer[ kMS ];
	if ( action[ kALoose ] === true && ms ) for ( const pm of action[ kPropertyBindings ] ) if ( pm ) { pm[ kAway ] = undefined; evict( pm, ms, 0 ); }

}

// Whether applying the binding hands the buffer to user code, or runs some before the last number has been read from it.
function reachable( pm ) {

	const b = pm.binding, table = PropertyBindingPrototype.SetterByBindingTypeAndVersioning;
	if ( evaluable( pm ) === false || pm.apply !== stockPM.apply || Object.getPrototypeOf( b ) !== PropertyBindingPrototype ) return true;
	if ( b.setValue === stockUnbound || b.setValue === PropertyBindingPrototype._setValue_unavailable ) return false;
	if ( table[ 0 ].includes( b.setValue ) || table[ 2 ].includes( b.setValue ) ) return false; // one number, read first
	return table[ 3 ].includes( b.setValue ) === false || storesOnly( b ) === false; // (a whole array may be a Proxy, which cannot be told)

}

// AnimationAction `_propertyBindings`, AnimationMixer `_bindings` and `_bindingsByRootAndName`
export function mixerHandedOut( mixer ) {

	if ( mixer && mixer[ kMS ] ) mixer[ kMS ].loose = true;

}

// Every active PropertyMixer of a handed-out mixer against what its tables were decided on.
const pmsSeen = new WeakMap(); // track table of a handed-out mixer -> its action's PropertyMixers when it was built
function verifyBindings( ms ) {

	const bindings = ms.mixer[ kBindings ], n = ms.mixer._nActiveBindings;
	let moved = false;

	for ( let i = 0; i < n; i ++ ) {

		const pm = bindings[ i ];
		if ( pm === undefined ) continue; // buildApply
		const b = pm.binding, s = pm[ kSnap ];

		if ( s !== undefined && s.setValue === b.setValue && s.target === b.targetObject && s.rp === b.resolvedProperty && s.index === b.propertyIndex &&
			s.apply === pm.apply && s.accumulate === pm.accumulate && s.accumulateAdditive === pm.accumulateAdditive &&
			s.mix === pm._mixBufferRegion && s.mixAdditive === pm._mixBufferRegionAdditive && s.identity === pm._setIdentity ) continue;

		pm[ kSnap ] = { setValue: b.setValue, target: b.targetObject, rp: b.resolvedProperty, index: b.propertyIndex,
			apply: pm.apply, accumulate: pm.accumulate, accumulateAdditive: pm.accumulateAdditive,
			mix: pm._mixBufferRegion, mixAdditive: pm._mixBufferRegionAdditive, identity: pm._setIdentity };
		pm[ kWB ] = undefined;
		moved = true;

	}

	// a PropertyMixer replaced in an action's own list
	const actions = ms.mixer._actions, nActions = ms.mixer._nActiveActions;

	for ( let i = 0; i < nActions && moved === false; i ++ ) {

		if ( actions[ i ] === undefined ) continue;
		const pms = actions[ i ][ kPropertyBindings ], at = actions[ i ][ kAT ], seen = pmsSeen.get( at );
		if ( at === undefined || at.live === false || seen === undefined ) continue; // it will be built, or was built before the hand-out: then `moved`
		if ( pms.length !== seen.length ) moved = true;
		else for ( let j = 0; j < pms.length; j ++ ) if ( pms[ j ] !== seen[ j ] ) { moved = true; break; }

	}

	if ( moved ) ms.gen ++;

}

// Keyframe arrays user code may hold: passed to a track's constructor, assigned to it, or read from it, before a copy was
// made or after. Whoever has one can write into it at any time and nothing tells, so before each evaluation of a track that
// plays one, the keyframes this evaluation reads are brought into the copy (refreshLoose). The arrays three made itself
// (converted from lists, cloned, cut) are not in here until somebody reads them, nor are those of a loader that says
// `track[ Symbol.for( '3rs.ownKeyframes' ) ]()`: that costs nothing per update.
const loose = new WeakSet();

/** KeyframeTrack `times` / `values`, on their way out or in: returns the array. */
export function keyframesHandedOut( array ) {

	if ( making === false && array instanceof Float32Array && loose.has( array ) === false ) {

		loose.add( array );
		if ( nCopies > 0 && keyframes.get( array ) > 0 ) kfGen ++; // the tables that play it have to know

	}

	return array;

}

/** The maker of these arrays holds no reference to them. */
export function keyframesOwned( a, b ) { loose.delete( a ); loose.delete( b ); }

/** track.times or track.values for three's own methods, which let nobody have it. */
export function keyframesOf( track, name ) {

	const before = making;
	making = true;
	try { return track[ name ]; } finally { making = before; }

}

/** The other way: an array three has just made. */
export function setKeyframes( track, name, array ) {

	const before = making;
	making = true;
	try { track[ name ] = array; } finally { making = before; }

}

/** three itself has written into the array. */
export function keyframesEdited( array ) {

	const off = nCopies > 0 && array instanceof Float32Array ? keyframes.get( array ) : 0;
	if ( ! ( off > 0 ) ) return;
	if ( nCmd > 0 ) flush(); // a pending command reads the old numbers
	F32.set( array, off >>> 2 );

}

// AnimationAction constructor and makeClipAdditive: track.createInterpolant( result ). Factories, three's and those of loaders, read `times` and
// `values`; that is not user code taking them. Whoever takes the interpolant from the action is caught by interpolantsHandedOut.
let making = false;

export function makeInterpolant( track, result ) {

	making = true;

	try {

		return track.createInterpolant( result );

	} finally {

		making = false;

	}

}

// PropertyMixer `buffer` assigned by user code
export function bufferReplaced( pm ) {

	pm[ kAway ] = undefined;
	bindingChanged( pm.binding );

}

// Quaternion._onChange on a slab quaternion: the Euler the old callback owes is computed before the callback goes.
const animatedQuaternions = /*@__PURE__*/ new Set(); // their objects' slots: the quaternion itself may have been met as a Proxy (a slot given out again costs a needless rebuild)

function quaternionRebound( q ) { // (_onChange has already computed the angles the old callback owed: slab.js, settleEuler)

	if ( animatedQuaternions.has( q[ kH ].i ) ) wbGen ++;

}

// Before a table is built: after a wbGen bump every kernel binding of the mixer is decided again. (A sweep here and not a
// stamp in each PropertyMixer, nor more fields in each track table: at one track per mixer such fields cost 2 % each.)
function forgetBindings( ms ) {

	if ( ms.wbGen === wbGen ) return;
	ms.wbGen = wbGen;
	ms.applyDirty = true;
	const again = pm => { pm[ kWB ] = undefined; if ( pm[ kAway ] !== undefined ) comeBack( pm, ms ); };
	for ( const pm of ms.mixer[ kBindings ] ) if ( pm ) again( pm );
	for ( const action of ms.mixer._actions ) if ( action ) for ( const pm of action[ kPropertyBindings ] ) if ( pm ) again( pm ); // (user code may have put others there)

}

// The kernel's view of a PropertyMixer, or null when it must be applied by stock JS.
function kernelBinding( pm, ms ) {

	let wb = pm[ kWB ];
	if ( wb !== undefined ) return wb;

	pm[ kMS ] = ms; // from now on a (re)bind of this binding invalidates this mixer's tables

	const b = pm.binding;
	if ( b.setValue === stockUnbound ) { pm[ kWB ] = undefined; return null; } // not bound yet: decide when it is

	wb = null;

	decide: {

		if ( pm[ kPMB ] === 0 || pm[ kPMGen ] === PRIVATE || Object.getPrototypeOf( b ) !== PropertyBindingPrototype ) break decide;
		if ( pm.apply !== stockPM.apply || stockMixing( pm ) === false ) break decide;

		// one component of a position or scale ( `.position[y]` ): the binding's resolvedProperty[ propertyIndex ] = v
		const element = b.setValue === PropertyBindingPrototype.SetterByBindingTypeAndVersioning[ 2 ][ 2 ];
		if ( b.setValue !== stockSetValue && element === false ) break decide;

		const node = b.targetObject, rp = b.resolvedProperty;
		if ( ! node || node.isObject3D !== true || node[ kI ] === undefined || node[ kSlot ] === null || node[ kSlot ] === undefined || ! rp ) break decide;

		const handle = rp[ kH ];
		if ( handle === undefined || handle.i !== node[ kI ] ) break decide; // not this object's slab view
		if ( node[ kForeign ] === false ) ownsTransform( node ); // a shared position beside this binding's quaternion
		if ( handle.t !== null ) settleTRS( handle ); // the kernel writes there from now on
		if ( rp[ kO ] < 0 ) break decide; // frozen: it stays out of the slab

		let size, quat = false;

		if ( element ) {

			const c = b.propertyIndex === 'x' ? 0 : b.propertyIndex === 'y' ? 1 : b.propertyIndex === 'z' ? 2 : - 1;
			if ( c < 0 || ( rp !== node.position && rp !== node.scale ) || pm.valueSize !== 1 || pm[ kPMMix ] !== MIX_LERP ) break decide;
			// the seam's own accessor for that component (both views of the object share it)
			const d = Object.getOwnPropertyDescriptor( rp, b.propertyIndex ), other = Object.getOwnPropertyDescriptor( rp === node.position ? node.scale : node.position, b.propertyIndex );
			if ( d === undefined || d.set === undefined || other === undefined || other.set !== d.set ) break decide;
			if ( findSetter( node, 'matrixWorldNeedsUpdate' ) !== needsUpdateSetter() ) break decide;
			wb = { buf: pm[ kPMB ], dest: ( rp[ kO ] + c ) * 8, flags: node[ kF ], stale: 0, stride: 1, mix: MIX_LERP, slot: node[ kI ] };
			break decide;

		}

		if ( rp === node.position || rp === node.scale ) {

			if ( rp.fromArray !== stockVector3FromArray ) break decide;
			size = 3;

		} else if ( rp === node.quaternion ) {

			if ( rp.fromArray !== stockQuaternionFromArray ) break decide;
			size = 4; quat = true;

		} else break decide;

		const mix = pm[ kPMMix ];
		if ( pm.valueSize !== size || ( mix === MIX_SLERP && size !== 4 ) ) break decide;
		if ( findSetter( node, 'matrixWorldNeedsUpdate' ) !== needsUpdateSetter() ) break decide;
		if ( quat ) {

			if ( lazyEulerOk( node ) === false ) break decide;
			animatedQuaternions.add( node[ kI ] );
			onQuaternionRebind( quaternionRebound );

		}

		wb = { buf: pm[ kPMB ], dest: rp[ kO ] * 8, flags: node[ kF ], stale: quat ? ROT_STALE.ptr( node[ kI ] ) : 0, stride: size, mix, slot: node[ kI ] };

	}

	pm[ kWB ] = wb;
	return wb;

}

// Whether a PropertyMixer's mixing steps are all three's own.
function stockMixing( pm ) {

	const s = stockPM;
	if ( pm._setAdditiveIdentityNumeric !== s.identityNumeric ) return false;
	if ( pm[ kPMMix ] === MIX_LERP ) return pm._mixBufferRegion === s.lerp && pm._mixBufferRegionAdditive === s.lerpAdditive && pm._setIdentity === s.identityNumeric;
	return pm._mixBufferRegion === s.slerp && pm._mixBufferRegionAdditive === s.slerpAdditive && pm._setIdentity === s.identityQuaternion &&
		Quaternion.slerpFlat === stockSlerpFlat && Quaternion.multiplyQuaternionsFlat === stockMultiplyFlat;

}

// A PropertyMixer whose accumulation the kernel can do: buffer in wasm memory, lerp or slerp, stock methods.
function evaluable( pm ) {

	const mix = pm[ kPMMix ];
	return pm[ kPMB ] !== 0 && pm[ kPMGen ] !== PRIVATE && pm[ kPMGen ] !== undefined && mix !== MIX_SELECT && pm.valueSize <= 255 && ( mix !== MIX_SLERP || pm.valueSize === 4 ) &&
		pm.accumulate === stockPM.accumulate && pm.accumulateAdditive === stockPM.accumulateAdditive && stockMixing( pm );

}

// keyframe arrays, copied once per Float32Array and shared by every action that plays them
const keyframes = new WeakMap(); // Float32Array -> address of its copy; 0: none to be had (heap full, or user code has the array)
let nCopies = 0; // copies ever made

function keyframePtr( array ) {

	let off = keyframes.get( array );

	if ( off === undefined ) {

		off = heapAlloc( array.length * 4, array );
		if ( off !== 0 ) {

			F32.set( array, off >>> 2 ); nCopies ++;

		}

		keyframes.set( array, off );

	}

	return off;

}

// User code has the interpolants that hold the array: no copy of it is played any more, nor will one be made.
function retireKeyframes( array ) {

	const off = array instanceof Float32Array ? keyframes.get( array ) : 0;
	if ( off === 0 ) return;
	keyframes.set( array, 0 );
	if ( off === undefined ) return;
	slab.free( off ); // (no pending command reads it: interpolantsHandedOut has run them)
	kfGen ++; // every table that points at the block is rebuilt before it is used again

}

// The keyframes that evaluating at `t` reads, from the arrays user code may have written into to the kernel's copies.
const _probe = { parameterPositions: null, _cachedIndex: 0, intervalChanged_() {}, interpolate_() {}, copySampleValue_() {} }; // finds the interval as stock does

function seek( times, i, t ) {

	_probe.parameterPositions = times;
	_probe._cachedIndex = i;
	stockEvaluate.call( _probe, t );
	_probe.parameterPositions = null;
	return _probe._cachedIndex;

}

function refreshLoose( list, t ) {

	const u32 = U32, f32 = F32;
	let last = null, was = 0, now = 0; // tracks that share their times are mostly in the same interval

	for ( let k = 0, m = list.length; k < m; k ++ ) {

		const l = list[ k ], times = l.times, values = l.values, stride = l.stride, e4 = l.e4, n = times.length;
		const pt = u32[ e4 ] >>> 2, i0 = u32[ e4 + 5 ];
		let i = i0;

		if ( times === last && i0 === was ) i = now;
		else {

			if ( ! ( i > 0 && ( i < n ? t >= times[ i - 1 ] && t < times[ i ] : t >= times[ n - 1 ] ) ) ) {

				i = seek( times, i, t );

				if ( ! ( i > 0 ? t >= times[ i - 1 ] && ( i === n || t < times[ i ] ) : n === 1 || ( t < times[ 0 ] && t < times[ 1 ] ) ) ) {

					// times out of order, or NaN: the kernel looks for itself, from where it was
					f32.set( times, pt ); f32.set( values, u32[ e4 + 1 ] >>> 2 );
					last = null;
					continue;

				}

			}

			last = times; was = i0; now = i;

		}

		if ( i !== i0 ) u32[ e4 + 5 ] = i;

		if ( i > 0 ) f32[ pt + i - 1 ] = times[ i - 1 ];
		if ( i < n ) f32[ pt + i ] = times[ i ];
		if ( i === 0 && n > 1 ) f32[ pt + 1 ] = times[ 1 ]; // (looked at on the way to `before the start`)

		const from = ( i > 0 ? i - 1 : 0 ) * stride, to = ( i < n ? i + 1 : n ) * stride, d = ( u32[ e4 + 1 ] >>> 2 );
		for ( let j = from; j < to; j ++ ) f32[ d + j ] = values[ j ];

	}

}

// Which kernel interpolation a track gets (0..3), -1 for stock JS because of user code, or -2 for stock JS all the same.
function trackKind( action, interpolant, pm, j ) {

	if ( action[ kALoose ] === true ) return - 1;

	const kind = interpolantPrototypes.indexOf( Object.getPrototypeOf( interpolant ) );
	if ( kind === - 1 ) return - 1;

	// made by a factory of the user's own, which may have kept it
	const track = action._clip.tracks[ j ];
	if ( track !== undefined && track.getInterpolation() === undefined ) return - 1;

	if ( interpolant.evaluate !== stockEvaluate || interpolant.copySampleValue_ !== stockCopySample || interpolant.interpolate_ !== stockInterpolate[ kind ] ) return - 1;

	const times = interpolant.parameterPositions, values = interpolant.sampleValues, stride = interpolant.valueSize;

	if ( ! ( times instanceof Float32Array ) || ! ( values instanceof Float32Array ) ) return ArrayBuffer.isView( times ) && ArrayBuffer.isView( values ) ? - 2 : - 1; // (another kind may be a Proxy)
	const rb = interpolant.resultBuffer; // the PropertyMixer's buffer, or a view of it from before the memory grew (repointResults)
	if ( rb !== pm.buffer && ( rb === null || rb === undefined || rb[ kPMAt ] !== pm[ kPMB ] ) ) return - 1;

	if ( interpolant.intervalChanged_ !== ( kind === K_CUBIC ? stockCubicIntervalChanged : stockNoIntervalChanged ) ) return - 1;
	if ( kind === K_CUBIC && ( interpolant.getSettings_ !== stockGetSettings || interpolant.settings !== action._interpolantSettings ) ) return - 1;

	// three's own code all through from here on: the buffer can stay in wasm memory, and the kernel applies it

	if ( stride !== pm.valueSize || times.length < 1 || values.length < times.length * stride ) return - 2;

	const cached = interpolant._cachedIndex;
	if ( ! ( cached >= 0 && cached <= times.length ) || ( cached | 0 ) !== cached ) return - 2;

	if ( kind === K_CUBIC ) {

		if ( times.length < 2 || loose.has( times ) || loose.has( values ) ) return - 2; // loose: it reads up to four keyframes, some of them only now and then
		const oP = interpolant._offsetPrev, oN = interpolant._offsetNext;
		if ( ! ( oP >= 0 && oP + stride <= values.length && oN >= 0 && oN + stride <= values.length ) ) return - 2;

	} else if ( kind === K_QUAT && stride !== 4 ) return - 2;

	return kind;

}

// the kernel's interpolant state back into the JS interpolants (they are the record whenever a table is not live)
function writeBack( action, at ) {

	const interpolants = action[ kInterpolants ], idx = at.idx;

	for ( let k = 0; k < at.n; k ++ ) {

		const e = at.ptr + k * TRACK_BYTES, interpolant = interpolants[ idx[ k ] ];
		interpolant._cachedIndex = U32[ ( e + 20 ) >>> 2 ];

		if ( U8[ e + 13 ] === K_CUBIC ) {

			interpolant._offsetPrev = U32[ ( e + 24 ) >>> 2 ];
			interpolant._offsetNext = U32[ ( e + 28 ) >>> 2 ];
			interpolant._weightPrev = F64[ ( e + 32 ) >>> 3 ];
			interpolant._weightNext = F64[ ( e + 40 ) >>> 3 ];

		}

	}

	at.live = false;

}

let buildStamp = 0;
const _kinds = [];

function buildActionTable( action, ms ) {

	let at = action[ kAT ];

	if ( at === undefined ) at = action[ kAT ] = { gen: 0, live: false, ptr: 0, cap: 0, n: 0, idx: [], js: null, loose: null, jsShared: false, settings: null };
	else if ( at.live ) writeBack( action, at );

	if ( nCmd > 0 ) flush(); // a pending command may point at this table
	forgetBindings( ms );

	const interpolants = action[ kInterpolants ], pms = action[ kPropertyBindings ], nTracks = interpolants.length;
	const stamp = ++ buildStamp;
	let n = 0, mixed = false, jsShared = false;

	for ( let j = 0; j < nTracks; j ++ ) {

		const pm = pms[ j ];
		let kind = - 1;

		// The kernel evaluates and accumulates a track whenever its PropertyMixer's buffer is in wasm memory
		// and mixes by lerp or slerp, whoever applies the binding afterwards: evaluation and accumulation touch
		// only that buffer (and the interpolant's state, kept in the table). Applying is decided separately
		// (kernelBinding, buildApply); a binding stock applies reads the buffer after the kernel has run.
		if ( pm !== undefined && pm[ kAway ] === AWAY_OFF ) comeBack( pm, ms );
		if ( pm !== undefined && evaluable( pm ) === false ) evict( pm, ms, AWAY );
		else if ( pm !== undefined ) {

			kernelBinding( pm, ms ); // registers the mixer: a (re)bind of this binding rebuilds the table
			kind = trackKind( action, interpolants[ j ], pm, j );
			if ( kind >= 0 && ( keyframePtr( interpolants[ j ].parameterPositions ) === 0 || keyframePtr( interpolants[ j ].sampleValues ) === 0 ) ) kind = - 2;
			if ( kind === - 1 ) evict( pm, ms, AWAY );

			// a JS track into a buffer the kernel may also accumulate into (from this or another action): jsShared
			if ( kind < 0 ) {

				pm[ kStJS ] = stamp; jsShared = true; if ( pm[ kStK ] === stamp ) mixed = true;

			} else {

				pm[ kStK ] = stamp; n ++; if ( pm[ kStJS ] === stamp ) mixed = true;

			}

		}

		// its PropertyMixer was evicted, or came back, while this action was not in the mixer's list (repointTo): uncached, or see buildApply
		if ( pm !== undefined ) repointResult( interpolants[ j ], pm );

		_kinds[ j ] = kind < 0 ? - 1 : kind;

	}

	// one binding fed by a kernel track and a JS track of the same action: keep the whole action in JS, in stock order
	if ( mixed ) n = 0;

	if ( n > at.cap ) {

		if ( at.ptr !== 0 ) slab.free( at.ptr );

		at.ptr = heapAlloc( n * TRACK_BYTES, at );
		at.cap = at.ptr !== 0 ? n : 0;
		if ( at.ptr === 0 ) n = 0;

	}

	at.idx.length = 0;
	at.js = null;
	at.loose = null;

	let k = 0;

	for ( let j = 0; j < nTracks; j ++ ) {

		const kind = n === 0 ? - 1 : _kinds[ j ];

		if ( kind === - 1 ) {

			( at.js || ( at.js = [] ) ).push( j );
			continue;

		}

		const interpolant = interpolants[ j ], pm = pms[ j ];
		const e = at.ptr + k * TRACK_BYTES, e4 = e >>> 2;
		const timesPtr = keyframePtr( interpolant.parameterPositions ), valuesPtr = keyframePtr( interpolant.sampleValues ); // both exist already
		U32[ e4 ] = timesPtr;
		U32[ e4 + 1 ] = valuesPtr;
		U32[ e4 + 2 ] = interpolant.parameterPositions.length;
		U8[ e + 12 ] = interpolant.valueSize;
		U8[ e + 13 ] = kind;
		U8[ e + 14 ] = pm[ kPMMix ];
		U32[ e4 + 4 ] = pm[ kPMB ];
		U32[ e4 + 5 ] = interpolant._cachedIndex;

		if ( kind === K_CUBIC ) {

			U32[ e4 + 6 ] = interpolant._offsetPrev;
			U32[ e4 + 7 ] = interpolant._offsetNext;
			F64[ ( e + 32 ) >>> 3 ] = interpolant._weightPrev;
			F64[ ( e + 40 ) >>> 3 ] = interpolant._weightNext;

		}

		if ( loose.has( interpolant.parameterPositions ) || loose.has( interpolant.sampleValues ) ) ( at.loose || ( at.loose = [] ) ).push( { e4, times: interpolant.parameterPositions, values: interpolant.sampleValues, stride: loose.has( interpolant.sampleValues ) ? interpolant.valueSize : 0 } ); // (0: only the times are looked at)
		at.idx[ k ++ ] = j;

	}

	at.n = n;
	at.jsShared = jsShared;
	at.gen = ms.gen + kfGen; // (both only grow)
	at.settings = action._interpolantSettings; // the object its cubic interpolants hold (trackKind), whatever the action's field says later
	if ( ms.loose ) pmsSeen.set( at, pms.slice() ); // verifyBindings
	at.live = true;
	stats.mixerWasmTracks += n;
	stats.mixerJSTracks += nTracks - n;
	return at;

}

// command buffer

const CMD_CAP = 1024;
const CMD = slab.memory !== null ? slab.alloc( CMD_CAP * CMD_BYTES ) : 0;
let nCmd = 0;
let current = null; // the MixerState whose update() is running (an update that threw takes it out again: mixerThrew)

function flush() {

	K().anim_mix( CMD, nCmd, 0, 0, 0 );
	slab.crossings ++;
	nCrossings ++;
	nCmd = 0;

}

// AnimationMixer.update, before the action loop. Returns null when the mixer organ is off.
export function mixerBegin( mixer ) {

	if ( nCmd > 0 ) flush(); // left behind by an update that threw
	if ( CMD === 0 || ( globalThis.__3RS !== undefined && organOff( 'mixer' ) ) || ( _k === null && ! slab.organReady( 'anim', ANIM_WASM ) ) ) {

		current = null; return null;

	}

	const ms = mixer[ kMS ];
	if ( ms.loose ) verifyBindings( ms );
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

	if ( action[ kAGen ] !== memGen ) repointResults( action );

	const ms = current;
	let at = action[ kAT ];

	if ( ms === null || ms.mixer !== action._mixer ) {

		if ( at !== undefined && at.live ) writeBack( action, at ); // the JS interpolants take over
		decline( 'mixer-off', action[ kInterpolants ].length );
		if ( action[ kAWasm ] === true ) { for ( const pm of action[ kPropertyBindings ] ) if ( pm ) evict( pm, action._mixer[ kMS ], AWAY_OFF ); action[ kAWasm ] = false; }
		return false; // nothing of it is in wasm memory: stock's loop

	}

	if ( at === undefined || at.live === false || at.gen !== ms.gen + kfGen ) {

		at = buildActionTable( action, ms );
		if ( action[ kAGen ] !== memGen ) repointResults( action ); // building allocates: the memory may have grown

	}

	const additive = action.blendMode === AdditiveAnimationBlendMode;

	if ( at.n > 0 ) {

		if ( nCmd === CMD_CAP ) flush();
		if ( at.loose !== null ) refreshLoose( at.loose, clipTime );

		const settings = at.settings;
		const c = CMD + nCmd * CMD_BYTES, c4 = c >>> 2;
		U32[ c4 ] = at.ptr;
		U32[ c4 + 1 ] = at.n;
		U32[ c4 + 2 ] = ( additive ? 1 : 0 ) | ( accuIndex << 1 ) | ( endingCode( settings.endingStart ) << 8 ) | ( endingCode( settings.endingEnd ) << 16 );
		F64[ ( c + 16 ) >>> 3 ] = clipTime;
		F64[ ( c + 24 ) >>> 3 ] = weight;
		nCmd ++;

	}

	const js = at.js;
	nHandled += at.n;

	if ( js !== null ) {

		decline( 'track', js.length );
		// a JS track accumulating into a buffer the kernel also accumulates into: catch up first, to keep stock's order
		if ( at.jsShared && nCmd > 0 ) flush();

		jsTracks( action, js, clipTime, weight, accuIndex, additive );

	}

	return true;

}

// Stock's evaluate + accumulate loop over the tracks `js`. An interpolant may be user code that makes the memory grow; it writes
// into a buffer that is not in there (evict), and the tracks after it are pointed at the current views.
function jsTracks( action, js, clipTime, weight, accuIndex, additive ) {

	const interpolants = action[ kInterpolants ], propertyMixers = action[ kPropertyBindings ];

	for ( let i = 0, l = js.length; i !== l; ++ i ) {

		const j = js[ i ], g = memGen; // (current at entry: actionEvaluate repoints first)
		interpolants[ j ].evaluate( clipTime );
		if ( additive ) propertyMixers[ j ].accumulateAdditive( weight ); else propertyMixers[ j ].accumulate( accuIndex, weight );
		if ( memGen !== g ) repointResults( action );

	}

}

function buildApply( ms ) {

	forgetBindings( ms );
	const mixer = ms.mixer, bindings = mixer[ kBindings ], n = mixer._nActiveBindings;

	// uncacheRoot beside a second action of the same clip, and playing an uncached action, leave three's list with holes, on which its update
	// throws on every frame, after applying what comes before; or with a binding in it twice, applied twice, or one that nobody has bound, which its first apply does.
	// Then all goes in stock's order.
	for ( let i = 0; i < n; i ++ ) if ( bindings[ i ] === undefined || bindings[ i ]._cacheIndex !== i || bindings[ i ].binding.setValue === stockUnbound ) {

		for ( const pm of bindings ) if ( pm && kernelBinding( pm, ms ) === null && reachable( pm ) ) evict( pm, ms, AWAY );
		ms.js.length = ms.stores.length = ms.nApply = 0;
		ms.conflict = true;
		ms.applyDirty = false;
		ms.applyGen = ms.gen;
		return;

	}

	if ( n > ms.applyCap ) {

		if ( ms.apply !== 0 ) slab.free( ms.apply );

		ms.apply = heapAlloc( n * APPLY_BYTES, ms );
		ms.applyCap = ms.apply !== 0 ? n : 0;

	}

	const js = ms.js, stores = ms.stores;
	js.length = stores.length = 0;
	let k = 0, slots = null;

	for ( let i = 0; i < n; i ++ ) {

		const pm = bindings[ i ];
		const wb = ms.applyCap >= n ? kernelBinding( pm, ms ) : null;

		const e = ms.apply + k * APPLY_BYTES, e4 = e >>> 2;

		if ( wb === null ) {

			const array = ms.applyCap >= n ? arrayTarget( pm ) : null;
			if ( array === null ) { if ( reachable( pm ) ) evict( pm, ms, AWAY ); js.push( pm ); continue; }

			const b = pm.binding, element = PropertyBindingPrototype.SetterByBindingTypeAndVersioning[ 2 ].includes( b.setValue );
			stores.push( { changed: e + 22, from: pm[ kPMB ] >>> 3, n: pm.valueSize, array, index: element ? b.propertyIndex : - 1 } );
			U32[ e4 ] = pm[ kPMB ];
			U32[ e4 + 1 ] = 0;
			U32[ e4 + 4 ] = b.setValue === b._setValue_array || b.setValue === b._setValue_arrayElement ? NO_SLOT : b.targetObject[ kI ];
			U8[ e + 20 ] = pm.valueSize;
			U8[ e + 21 ] = pm[ kPMMix ];
			k ++;
			continue;

		}

		U32[ e4 ] = wb.buf;
		U32[ e4 + 1 ] = wb.dest;
		U32[ e4 + 2 ] = wb.flags;
		U32[ e4 + 3 ] = wb.stale;
		U32[ e4 + 4 ] = wb.slot;
		U8[ e + 20 ] = wb.stride;
		U8[ e + 21 ] = wb.mix;
		k ++;

	}

	// Kernel-applied and JS-applied bindings commute unless a JS one can touch what the kernel writes: the
	// position / scale / quaternion of an object (and through rotation, matrix or a user accessor, more of it).
	let conflict = false;

	if ( js.length > 0 && k > 0 ) {

		slots = new Map(); // slot -> the vectors the kernel writes on that object
		for ( let i = 0; i < n; i ++ ) {

			const wb = bindings[ i ][ kWB ];
			if ( wb ) {

				const w = slots.get( wb.slot );
				const rp = bindings[ i ].binding.resolvedProperty;
				if ( w === undefined ) slots.set( wb.slot, [ rp ] ); else w.push( rp );

			}

		}

		for ( let i = 0; i < js.length; i ++ ) {

			const b = js[ i ].binding;
			if ( Object.getPrototypeOf( b ) !== PropertyBindingPrototype || ( stores.length > 0 && ( Array.isArray( b.resolvedProperty ) || ArrayBuffer.isView( b.resolvedProperty ) ) ) ) {

				conflict = true; break;

			} // a Composite (AnimationObjectGroup), or numbers for what may be an array of `stores` too

			// a patched step may write anything
			if ( js[ i ].apply !== stockPM.apply || ( b.setValue !== stockSetValue && b.setValue !== stockUnbound && ownSetter( b ) === false ) ) {

				conflict = true; break;

			}

			// and so may a setter or a callback of the user's: it must find what stock would have applied by then
			if ( storesOnly( b ) === false ) {

				conflict = true; break;

			}

			const target = b.targetObject;
			const written = target && target[ kI ] !== undefined ? slots.get( target[ kI ] ) : undefined;
			if ( written !== undefined && commutes( b, target, written ) === false ) {

				conflict = true; break;

			}

		}

	}

	if ( conflict ) {

		stats.mixerConflicts ++;
		for ( let i = 0; i < n; i ++ ) if ( ! bindings[ i ][ kWB ] && reachable( bindings[ i ] ) ) evict( bindings[ i ], ms, AWAY ); // stock applies all of them

	}

	ms.conflict = conflict;
	ms.nApply = k;
	ms.applyDirty = false;
	ms.applyGen = ms.gen;

}

// The array a binding stores numbers in when the kernel can blend, compare and mark for it (morph target influences, and
// other arrays of an object three's slab holds), or null. Nothing of the user's runs on the way, so it does not matter that
// the kernel has been over all bindings before the first number is stored.
const NO_SLOT = 0xffffffff;
function arrayTarget( pm ) {

	const b = pm.binding, array = b.resolvedProperty, node = b.targetObject;
	if ( evaluable( pm ) === false || pm.apply !== stockPM.apply || Object.getPrototypeOf( b ) !== PropertyBindingPrototype ) return null;
	if ( ! ( Array.isArray( array ) || ArrayBuffer.isView( array ) ) || ! node ) return null;

	const table = PropertyBindingPrototype.SetterByBindingTypeAndVersioning, versioning = Math.max( table[ 1 ].indexOf( b.setValue ), table[ 2 ].indexOf( b.setValue ) );
	if ( versioning === - 1 || versioning === 1 ) return null;
	if ( table[ 1 ][ versioning ] === b.setValue ? array.length !== pm.valueSize : ! Number.isInteger( b.propertyIndex ) ) return null;
	if ( versioning === 2 && ( node[ kI ] === undefined || findSetter( node, 'matrixWorldNeedsUpdate' ) !== needsUpdateSetter() ) ) return null;
	return array;

}

function ownSetter( b ) {

	for ( const setters of PropertyBindingPrototype.SetterByBindingTypeAndVersioning ) if ( setters.includes( b.setValue ) ) return true;
	return b.setValue === PropertyBindingPrototype._setValue_unavailable;

}

// Whether applying a binding with one of PropertyBinding's own setters only stores numbers: no accessor on the way but
// three's own, no fromArray or change callback of the user's.
function storesOnly( b ) {

	const table = PropertyBindingPrototype.SetterByBindingTypeAndVersioning, setter = b.setValue;
	const type = table.findIndex( row => row.includes( setter ) );
	if ( type === - 1 ) return true; // unbound or unavailable: does nothing, or binds first (and then the tables are built again)

	const target = b.targetObject, rp = b.resolvedProperty, versioning = table[ type ].indexOf( setter );

	if ( versioning === 2 ) {

		const d = findDescriptor( target, 'matrixWorldNeedsUpdate' );
		if ( d !== undefined && d.set !== undefined && d.set !== needsUpdateSetter() ) return false;

	} else if ( versioning === 1 ) { // Material.needsUpdate: the one on Material.prototype, which also has onBeforeCompile

		for ( let o = target; o !== null; o = Object.getPrototypeOf( o ) ) if ( Object.hasOwn( o, 'needsUpdate' ) ) { if ( ! Object.hasOwn( o, 'onBeforeCompile' ) ) return false; break; }

	}

	if ( type === 0 ) {

		const d = findDescriptor( target, b.propertyName );
		return d === undefined || 'value' in d || ( b.propertyName === 'visible' && d.set === stockVisibleSetter() );

	}

	if ( Array.isArray( rp ) || ArrayBuffer.isView( rp ) ) return true;
	if ( type === 1 ) return false;

	if ( type === 3 ) {

		if ( rp.isVector3 === true ? rp.fromArray !== stockVector3FromArray : rp.isQuaternion === true ? rp.fromArray !== stockQuaternionFromArray : rootMethod( rp, 'fromArray' ) === false ) return false;

	}

	if ( rp.isQuaternion === true || rp.isEuler === true ) { // written through a change callback

		const cb = rp._onChangeCallback;
		return rp === target.quaternion ? cb === target[ kQuatChange ] : rp === target.rotation ? cb === rp[ kEOwn ] : false;

	}

	return ( type === 2 ? [ b.propertyIndex ] : COMPONENTS ).every( i => {

		const d = findDescriptor( rp, i );
		if ( d === undefined || 'value' in d ) return true;
		const other = rp[ kH ] !== undefined ? Object.getOwnPropertyDescriptor( rp === target.position ? target.scale : target.position, i ) : undefined;
		return other !== undefined && other.set === d.set; // the seam's (both views of the object share it)

	} );

}

const COMPONENTS = [ 'x', 'y', 'z', 'w', 'r', 'g', 'b' ];

// a method that comes from the class at the root of the chain (three's Color, Vector2, Matrix4 ..), not from the object or a subclass
function rootMethod( o, name ) {

	for ( let p = Object.getPrototypeOf( o ); p !== null; p = Object.getPrototypeOf( p ) ) if ( Object.hasOwn( p, name ) ) return Object.hasOwn( o, name ) === false && Object.getPrototypeOf( p ) === Object.prototype;
	return false;

}

// Whether a stock-applied binding on an object whose `written` vectors the kernel applies can be applied after
// the kernel instead of in stock's order: it writes neither those vectors nor anything that sets them.
// A setter is one of PropertyBinding's own (bound, not patched); the property is a plain data property, the
// seam's `visible`, a component of a position / scale the kernel does not write, or morphTargetInfluences.
function commutes( b, node, written ) {

	if ( node.isObject3D !== true ) return false;
	const table = PropertyBindingPrototype.SetterByBindingTypeAndVersioning; // [ Direct, EntireArray, ArrayElement, HasFromToArray ][ versioning ]
	const setter = b.setValue;
	const name = b.parsedPath.propertyName, rp = b.resolvedProperty;

	if ( table[ 0 ].includes( setter ) ) {

		// targetObject[ propertyName ] = v: a plain writable data property, or the seam's `visible`
		if ( b.propertyName !== name || name === 'matrixWorldNeedsUpdate' ) return false;
		const d = findDescriptor( node, name );
		if ( d === undefined ) return false;
		if ( 'value' in d ) return d.writable === true && typeof d.value !== 'object' && typeof d.value !== 'function';
		return name === 'visible' && d.set === stockVisibleSetter();

	}

	if ( table[ 1 ].includes( setter ) || table[ 2 ].includes( setter ) ) {

		// every element of an array, or resolvedProperty[ propertyIndex ] = v
		if ( rp === node.morphTargetInfluences && Array.isArray( rp ) ) return true;
		if ( table[ 2 ].includes( setter ) && ( rp === node.position || rp === node.scale ) && written.includes( rp ) === false ) {

			const i = b.propertyIndex;
			if ( i !== 'x' && i !== 'y' && i !== 'z' ) return false;
			const d = Object.getOwnPropertyDescriptor( rp, i );
			if ( d === undefined ) return false;
			if ( 'value' in d ) return d.writable === true;
			// the seam's accessor (both views of a slab-backed object share it)
			const other = Object.getOwnPropertyDescriptor( rp === node.position ? node.scale : node.position, i );
			return rp[ kH ] !== undefined && other !== undefined && other.set === d.set;

		}

	}

	return false;

}

function findDescriptor( o, name ) {

	for ( ; o !== null; o = Object.getPrototypeOf( o ) ) {

		const d = Object.getOwnPropertyDescriptor( o, name );
		if ( d !== undefined ) return d;

	}

	return undefined;

}

let stockVisible;
function stockVisibleSetter() {

	if ( stockVisible === undefined ) {

		const d = Object.getOwnPropertyDescriptor( Object3DPrototype, 'visible' );
		stockVisible = d !== undefined && d.set !== undefined ? d.set : null;

	}

	return stockVisible;

}

// AnimationMixer.update, in place of its binding loop.
export function mixerEnd( ms, accuIndex ) {

	if ( ms.applyDirty || ms.applyGen !== ms.gen || ms.wbGen !== wbGen ) buildApply( ms );

	if ( ms.conflict ) {

		// stock order, stock setters; the kernel only catches up on accumulation
		if ( nCmd > 0 ) flush();
		const bindings = ms.mixer[ kBindings ], nBindings = ms.mixer._nActiveBindings;
		decline( 'apply-conflict', nBindings );
		for ( let i = 0; i !== nBindings; ++ i ) bindings[ i ].apply( accuIndex );

	} else {

		if ( nCmd > 0 || ms.nApply > 0 ) {

			K().anim_mix( CMD, nCmd, ms.apply, ms.nApply, accuIndex );
			slab.crossings ++;
			nCrossings ++;
			nCmd = 0;

		}

		const js = ms.js, stores = ms.stores;
		nHandled += ms.nApply;
		if ( js.length > 0 ) decline( 'apply', js.length );

		for ( let i = 0, l = stores.length; i !== l; ++ i ) {

			const s = stores[ i ];
			if ( U8[ s.changed ] === 0 ) continue;

			const array = s.array, n = s.n, from = s.from + ( accuIndex + 1 ) * n; // F64 anew for each: the array may be a Proxy whose trap allocates
			if ( s.index !== - 1 ) array[ s.index ] = F64[ from ];
			else for ( let k = 0; k !== n; ++ k ) array[ k ] = F64[ from + k ];

		}

		for ( let i = 0, l = js.length; i !== l; ++ i ) js[ i ].apply( accuIndex );

	}

	current = ms.prev;
	ms.prev = null;

}

// User code threw out of an update: stock has evaluated and accumulated the tracks before that point, and applied nothing.
export function mixerThrew( ms ) {

	if ( nCmd > 0 ) flush();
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

// AnimationMixer.dispatchEvent, after the listeners: what they patched counts for the rest of this update
export function mixerAfterEvent( mixer ) {

	const ms = current;
	if ( ms === null || ms.mixer !== mixer ) return;
	protosMoved();
	if ( ms.loose ) verifyBindings( ms );

}
