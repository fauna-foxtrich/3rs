// 3rs organ `clips`: animation work that runs once per call, outside the mixer (3rs/kernel/src/clips.rs, in the `anim` module).
//
//   keyframes   KeyframeTrack.shift / scale / validate / optimize, AnimationUtils.subclip / makeClipAdditive /
//               getKeyframeOrder: one wasm call per track (off: 'clips')
//   rigs        Skeleton.pose: one call per skeleton (off: 'skeleton')
//   skin        SkinnedMesh.normalizeSkinWeights: one call per mesh (off: 'skinning')
//
// Every function here stands in for one inner loop of three's: the code around it (which arrays, which warnings, what is
// assigned when) stays three's. Each returns false (optimizeKeys: 0) when the kernel cannot give stock's result to the bit; the loop then runs as if nothing had happened. What the kernel takes is what three's
// own classes hold: plain Float32Arrays, numbers, a whole number of values per keyframe. String and boolean tracks have
// plain lists for values, so only their times come here.
//
// No state is kept between calls, and nothing handed to user code is a view of wasm memory.
// `__3RS.alwaysWasm = true`, read at import, lifts the minimum sizes (tests).

import { slab, settleTRS, ownsTransform, organOff, MEM_F64, MEM_F32, MEM_U32, MEM_U16, MEM_U8, kI, kF, kO, kSlot, kForeign, kMatrix, kMatrixWorld, isHandedOut, HANDED_LOCAL, HANDED_WORLD, XF_QUAT, XF_SCALE, XF_LOCAL, XF_WORLD } from './slab.js';
import { ANIM_WASM } from './anim.wasm.js';
import { animKernel, attributeSource, _src, lazyEulerOk, eulerStale } from './anim.js';
import { Matrix4 } from '../math/Matrix4.js';
import { Quaternion } from '../math/Quaternion.js';
import { Vector3 } from '../math/Vector3.js';
import { Vector4 } from '../math/Vector4.js';
import { BufferAttribute } from '../core/BufferAttribute.js';
import { InterleavedBufferAttribute } from '../core/InterleavedBufferAttribute.js';

/** Escape-hatch coverage (3rs/gate/README.md). Unit: one inner loop reached, whoever ran it. */
export const coverage = { handled: 0, declined: 0 };
const declined = () => { coverage.declined ++; return false; };

// The minimum sizes, below which the kernel is slower (3rs/reports/clips.md), are looked at before anything else, in a function
// of a line that V8 inlines into three's: most calls are small, and that comparison is all they pay. `none`: no minimum (tests).
export const sizes = /*@__PURE__*/ ( () => ( { none: ( globalThis.__3RS || {} ).alwaysWasm === true } ) )();

const ready = organ => organOff( organ ) === false && slab.organReady( 'anim', ANIM_WASM );

// Runs fn( address ) with `bytes` of workspace (8-aligned, not zeroed); false when there is no memory for it, or when fn
// says so. A block of its own per call, not slab.scratch: where fn reads plain lists or matrices, user code may run (a
// getter) and come back into three. It also gives large blocks back, which matters since a wasm memory never shrinks.
function withMemory( bytes, fn ) {

	let ptr;

	try {

		ptr = slab.mallocRaw( bytes );

	} catch ( e ) {

		if ( e instanceof slab.OutOfMemory ) return declined();
		throw e;

	}

	try {

		const result = fn( ptr );
		if ( result === false ) return declined();
		slab.crossings ++; coverage.handled ++;
		return result;

	} finally {

		slab.free( ptr );

	}

}

// a Float32Array of the page's own (a view of the wasm memory would be cut off when that grows)
const floats = a => a instanceof Float32Array && a.constructor === Float32Array && a.buffer !== slab.memory.buffer;

// ---- KeyframeTrack ------------------------------------------------------------------------------

const MIN_RETIME = 4096, MIN_VALID = 512, MIN_OPTIMIZE = 256;

/** shift ( op 0: + x ) and scale ( op 1: * x ) of every `step`-th element. */
export function retime( a, step, x, op ) {

	return a.length >= MIN_RETIME || sizes.none ? retimeNow( a, step, x, op ) : declined();

}

function retimeNow( a, step, x, op ) {

	const n = a.length;
	if ( ! ready( 'clips' ) || ! floats( a ) || typeof x !== 'number' || n % step !== 0 ) return declined();

	return withMemory( n * 4, p => {

		MEM_F32.set( a, p >>> 2 );
		animKernel().clips_retime( p, n, step, x, op );
		a.set( MEM_F32.subarray( p >>> 2, ( p >>> 2 ) + n ) );
		return true;

	} );

}

/** validate: true if neither loop would find anything to report. False says nothing: stock looks, and reports. */
export function keysValid( times, values ) {

	return times.length + ( values ? values.length : 0 ) >= MIN_VALID || sizes.none ? keysValidNow( times, values ) : declined();

}

function keysValidNow( times, values ) {

	const n = times.length;
	if ( ! values || ! ready( 'clips' ) ) return declined();
	const nv = floats( values ) ? values.length : Array.isArray( values ) ? 0 : - 1; // stock does not look into plain lists
	if ( nv < 0 || ! floats( times ) ) return declined();

	return withMemory( ( n + nv ) * 4, p => {

		const o = p >>> 2;
		MEM_F32.set( times, o );
		if ( nv > 0 ) MEM_F32.set( values, o + n );
		return animKernel().clips_valid( p, n, p + n * 4, nv ) === 1;

	} );

}

/** optimize: compacts `times` and `values` (copies already) in place; returns the number of keyframes left, or 0. */
export function optimizeKeys( times, values, stride, smooth ) {

	return times.length >= MIN_OPTIMIZE || sizes.none ? optimizeKeysNow( times, values, stride, smooth ) : Number( declined() );

}

function optimizeKeysNow( times, values, stride, smooth ) {

	const n = times.length, nv = values.length;
	if ( n < 1 || ! ready( 'clips' ) || ! floats( times ) || ! floats( values ) || ! ( stride >= 1 ) || nv !== n * stride || Number.isInteger( stride ) === false ) { declined(); return 0; }

	return withMemory( ( n + nv ) * 4, p => {

		const o = p >>> 2;
		MEM_F32.set( times, o );
		MEM_F32.set( values, o + n );
		const left = animKernel().clips_optimize( p, p + n * 4, n, stride, smooth ? 1 : 0 );

		if ( left !== n ) { // else nothing has moved

			times.set( MEM_F32.subarray( o, o + left ) );
			values.set( MEM_F32.subarray( o + n, o + n + left * stride ) );

		}

		return left;

	} ) || 0;

}

// ---- AnimationUtils -----------------------------------------------------------------------------

const MIN_SUBCLIP = 64, MIN_ADDITIVE = 192, MIN_ORDER = 24;

/** subclip: the keyframes with start <= time * fps < end, as { times, values } ( both null if there are none ), or false. */
export function subclipKeys( times, values, stride, start, end, fps ) {

	return times.length >= MIN_SUBCLIP || sizes.none ? subclipKeysNow( times, values, stride, start, end, fps ) : declined();

}

function subclipKeysNow( times, values, stride, start, end, fps ) {

	const n = times.length;
	if ( ! ready( 'clips' ) || ! floats( times ) || ! floats( values ) || ! ( stride >= 1 ) || values.length !== n * stride || Number.isInteger( stride ) === false ||
		typeof start !== 'number' || typeof end !== 'number' || typeof fps !== 'number' ) return declined();

	return withMemory( ( n + values.length ) * 4, p => {

		const o = p >>> 2;
		MEM_F32.set( times, o );
		MEM_F32.set( values, o + n );
		const left = animKernel().clips_subclip( p, p + n * 4, n, stride, fps, start, end );
		return left === 0 ? { times: null, values: null } : { times: MEM_F32.slice( o, o + left ), values: MEM_F32.slice( o + n, o + n + left * stride ) };

	} );

}

const stockMultiplyFlat = /*@__PURE__*/ ( () => Quaternion.multiplyQuaternionsFlat )();

/** makeClipAdditive: takes `reference` out of all `n` keyframes of `values`, `stride` apart, `offset` into each. */
export function subtractReference( values, n, stride, offset, reference, quaternion ) {

	return n >= MIN_ADDITIVE || sizes.none ? subtractReferenceNow( values, n, stride, offset, reference, quaternion ) : declined();

}

function subtractReferenceNow( values, n, stride, offset, reference, quaternion ) {

	const size = quaternion ? 4 : stride - offset * 2; // elements changed per keyframe

	if ( n < 1 || ! ready( 'clips' ) || ! floats( values ) || Number.isInteger( stride ) === false || Number.isInteger( offset ) === false || ! ( size >= 1 ) || offset < 0 ||
		( n - 1 ) * stride + offset + size > values.length || size > stride || reference.length < size || ( quaternion && Quaternion.multiplyQuaternionsFlat !== stockMultiplyFlat ) ) return declined();

	for ( let k = 0; k < size; k ++ ) if ( typeof reference[ k ] !== 'number' ) return declined();

	return withMemory( size * 8 + values.length * 4, p => {

		for ( let k = 0; k < size; k ++ ) MEM_F64[ ( p >>> 3 ) + k ] = reference[ k ];
		const v = p + size * 8;
		MEM_F32.set( values, v >>> 2 );
		animKernel().clips_additive( v + offset * 4, n, stride, p, quaternion ? 0 : size );
		values.set( MEM_F32.subarray( v >>> 2, ( v >>> 2 ) + values.length ) );
		return true;

	} );

}

/** getKeyframeOrder: fills `result`, which holds 0 .. n - 1, or returns false (`result` untouched). */
export function orderKeys( times, result ) {

	return result.length >= MIN_ORDER || sizes.none ? orderKeysNow( times, result ) : declined();

}

function orderKeysNow( times, result ) {

	const n = result.length;
	if ( ! ready( 'clips' ) || ( Array.isArray( times ) === false && ! floats( times ) ) ) return declined();

	// in order already, as most are? Then stock's stable sort changes nothing. (Also turns away what is no number, and the
	// NaNs: with one of those the comparison is no order, and the result is the engine's own business.)
	let last = - Infinity, i = 0;

	for ( ; i < n; i ++ ) {

		const t = times[ i ];
		if ( typeof t !== 'number' || t !== t ) return declined();
		if ( t < last ) break;
		last = t;

	}

	if ( i === n ) { coverage.handled ++; return true; }

	return withMemory( n * 40, p => { // the times, n f64 (the order replaces them, n u32), then 2 n x 16 bytes to sort in

		for ( let i = 0, o = p >>> 3; i < n; i ++ ) {

			const t = times[ i ]; // read before MEM_F64 is: a getter may grow the memory
			if ( typeof t !== 'number' || t !== t ) return false;
			MEM_F64[ o + i ] = t;

		}

		animKernel().clips_order( p, n, p + n * 8, p );
		for ( let i = 0, o = p >>> 2; i < n; i ++ ) result[ i ] = MEM_U32[ o + i ];
		return true;

	} );

}

// ---- SkinnedMesh.normalizeSkinWeights -------------------------------------------------------------

const MIN_WEIGHTS = 128, MIN_WEIGHTS_F32 = 1024;

// taken at load through pure expressions: a bundle without skinning drops them
const stockWrite = /*@__PURE__*/ ( () => { const a = BufferAttribute.prototype, b = InterleavedBufferAttribute.prototype; return [ a.setXYZW, a._normalize, a._denormalize, b.setXYZW, b._normalize, b._denormalize ]; } )();
const vectorSteps = /*@__PURE__*/ ( () => { const v = Vector4.prototype; return [ v.fromBufferAttribute, v.manhattanLength, v.multiplyScalar, v.set ]; } )();

export function normalizeWeights( attribute ) {

	return attribute.count >= ( attribute.normalized ? MIN_WEIGHTS : MIN_WEIGHTS_F32 ) || sizes.none ? normalizeWeightsNow( attribute ) : declined();

}

function normalizeWeightsNow( attribute ) {

	const n = attribute.count, v = Vector4.prototype;
	if ( ! ( n >= 1 ) || ! ready( 'skinning' ) || Number.isInteger( n ) === false || ! attributeSource( attribute, 4 ) ) return declined();

	const { array, offset, stride } = _src;
	_src.array = null; // keeps nothing of the user's alive
	const w = attribute.isInterleavedBufferAttribute === true ? 3 : 0;
	const max = attribute.normalized ? ( array.constructor === Uint8Array ? 255 : array.constructor === Uint16Array ? 65535 : - 1 ) : array.constructor === Float32Array ? 0 : - 1;
	const length = ( n - 1 ) * stride + 4;

	if ( max < 0 || stride < 4 || offset + length > array.length || array.buffer === slab.memory.buffer || ( max !== 0 && attribute._normalizationScale !== max ) ||
		attribute.setXYZW !== stockWrite[ w ] || attribute._normalize !== stockWrite[ w + 1 ] || attribute._denormalize !== stockWrite[ w + 2 ] ||
		v.fromBufferAttribute !== vectorSteps[ 0 ] || v.manhattanLength !== vectorSteps[ 1 ] || v.multiplyScalar !== vectorSteps[ 2 ] || v.set !== vectorSteps[ 3 ] ) return declined();

	return withMemory( length * array.BYTES_PER_ELEMENT, p => {

		const whole = max === 0 ? MEM_F32 : max === 255 ? MEM_U8 : MEM_U16, o = p / array.BYTES_PER_ELEMENT;
		const part = array.subarray( offset, offset + length );
		whole.set( part, o );
		animKernel().clips_weights( p, n, stride, max );
		part.set( whole.subarray( o, o + length ) );
		return true;

	} );

}

// ---- Skeleton -------------------------------------------------------------------------------------

const MIN_BONES = 10;

const mathSteps = () => { const m = Matrix4.prototype, q = Quaternion.prototype, v = Vector3.prototype; return [ m.copy, m.invert, m.multiply, m.multiplyMatrices, m.decompose, m.determinantAffine, m.set, q.setFromRotationMatrix, q.identity, q.set, v.set, v.length ]; };
const stockMath = /*@__PURE__*/ mathSteps();
const mathIsStock = () => mathSteps().every( ( f, i ) => f === stockMath[ i ] );

function copyOut( e, b ) {

	e[ 0 ] = MEM_F64[ b ]; e[ 1 ] = MEM_F64[ b + 1 ]; e[ 2 ] = MEM_F64[ b + 2 ]; e[ 3 ] = MEM_F64[ b + 3 ];
	e[ 4 ] = MEM_F64[ b + 4 ]; e[ 5 ] = MEM_F64[ b + 5 ]; e[ 6 ] = MEM_F64[ b + 6 ]; e[ 7 ] = MEM_F64[ b + 7 ];
	e[ 8 ] = MEM_F64[ b + 8 ]; e[ 9 ] = MEM_F64[ b + 9 ]; e[ 10 ] = MEM_F64[ b + 10 ]; e[ 11 ] = MEM_F64[ b + 11 ];
	e[ 12 ] = MEM_F64[ b + 12 ]; e[ 13 ] = MEM_F64[ b + 13 ]; e[ 14 ] = MEM_F64[ b + 14 ]; e[ 15 ] = MEM_F64[ b + 15 ];

}

function copyIn( e, b ) {

	MEM_F64[ b ] = e[ 0 ]; MEM_F64[ b + 1 ] = e[ 1 ]; MEM_F64[ b + 2 ] = e[ 2 ]; MEM_F64[ b + 3 ] = e[ 3 ];
	MEM_F64[ b + 4 ] = e[ 4 ]; MEM_F64[ b + 5 ] = e[ 5 ]; MEM_F64[ b + 6 ] = e[ 6 ]; MEM_F64[ b + 7 ] = e[ 7 ];
	MEM_F64[ b + 8 ] = e[ 8 ]; MEM_F64[ b + 9 ] = e[ 9 ]; MEM_F64[ b + 10 ] = e[ 10 ]; MEM_F64[ b + 11 ] = e[ 11 ];
	MEM_F64[ b + 12 ] = e[ 12 ]; MEM_F64[ b + 13 ] = e[ 13 ]; MEM_F64[ b + 14 ] = e[ 14 ]; MEM_F64[ b + 15 ] = e[ 15 ];

}

// a matrix user code holds: still with three's own steps, and f64 numbers?
const plain = m => Array.isArray( m.elements ) && m.copy === stockMath[ 0 ] && m.invert === stockMath[ 1 ] && m.multiply === stockMath[ 2 ] &&
	m.multiplyMatrices === stockMath[ 3 ] && m.decompose === stockMath[ 4 ] && m.determinantAffine === stockMath[ 5 ];

// Can the kernel write this bone's transform and matrices, and have stock's effect?
function posable( b ) {

	if ( b[ kForeign ] !== false || ownsTransform( b, true ) === false ) return false; // (class fields, a shared position: perhaps nothing has looked yet)
	const h = b[ kSlot ];
	if ( h.t !== null ) settleTRS( h );
	const held = isHandedOut( b );
	return b.position[ kO ] === h.x && b.scale[ kO ] === h.x + XF_SCALE && lazyEulerOk( b ) && // (which looks at the quaternion too)
		( ( held & HANDED_WORLD ) === 0 || plain( b[ kMatrixWorld ] ) ) && ( ( held & HANDED_LOCAL ) === 0 || plain( b[ kMatrix ] ) );

}

/** pose: true if all of it was done, else nothing was. */
export function poseBones( skeleton ) {

	return skeleton.bones.length >= MIN_BONES || sizes.none ? poseBonesNow( skeleton ) : declined();

}

function poseBonesNow( skeleton ) {

	const bones = skeleton.bones, inverses = skeleton.boneInverses, n = bones.length;
	if ( ! ready( 'skeleton' ) || inverses.length < n || ! mathIsStock() ) return declined();

	return withMemory( n * 136, p => { // n x 16 f64, then n x ( slot, slot of the parent )

		const table = ( p + n * 128 ) >>> 2;
		let ok = true, read = null;

		for ( let i = 0; i < n && ok; i ++ ) {

			const b = bones[ i ];
			let slot = 0xFFFFFFFF, above = 0xFFFFFFFF;

			if ( b ) {

				const parent = b.parent, e = inverses[ i ] ? inverses[ i ].elements : undefined;
				ok = e !== undefined && e.length === 16 && posable( b );
				if ( ok === false ) break;
				slot = b[ kI ];

				if ( ( isHandedOut( b ) & HANDED_WORLD ) !== 0 ) { // is it an inverse too? Stock writes bone by bone, and reads what it wrote

					if ( read === null ) read = new Set( inverses.map( m => m && m.elements ) );
					if ( read.has( b[ kMatrixWorld ].elements ) ) return false;

				}

				if ( parent && parent.isBone ) {

					if ( parent[ kForeign ] === false ) ownsTransform( parent, true );
					// a parent outside the skeleton is only read; if user code holds its matrix, that may differ from the slab's
					ok = ( isHandedOut( parent ) & HANDED_WORLD ) === 0 || bones.includes( parent ); // (all are held of a foreign one)
					above = parent[ kI ];

				}

				copyIn( e, ( p >>> 3 ) + i * 16 );

			}

			MEM_U32[ table + i * 2 ] = slot;
			MEM_U32[ table + i * 2 + 1 ] = above;

		}

		if ( ok === false ) return false;

		animKernel().clips_pose( p + n * 128, p, n );

		for ( let i = 0; i < n; i ++ ) {

			const b = bones[ i ];
			if ( ! b ) continue;
			eulerStale( b.rotation );

			const held = isHandedOut( b );
			if ( held === 0 ) continue;
			const h = b[ kSlot ];
			if ( ( held & HANDED_WORLD ) !== 0 ) { copyOut( b[ kMatrixWorld ].elements, h.x + XF_WORLD ); h.wv = MEM_U32[ ( b[ kF ] - 8 ) >>> 2 ]; }
			if ( ( held & HANDED_LOCAL ) !== 0 ) copyOut( b[ kMatrix ].elements, h.x + XF_LOCAL );

		}

		return true;

	} );

}
