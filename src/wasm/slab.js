// 3rs spike, design A ("views"): Object3D transform storage lives in wasm linear memory.
// position/quaternion/scale/matrix/matrixWorld of every Object3D are views onto one slab;
// Object3D.updateMatrixWorld() on a tree becomes one wasm call.

import { KERNEL_WASM_BASE64 } from './kernel.wasm.js';
import { Vector3 } from '../math/Vector3.js';
import { Quaternion } from '../math/Quaternion.js';
import { Matrix4 } from '../math/Matrix4.js';

// internal fields are symbol-keyed: invisible to for-in / Object.keys / JSON / QUnit.deepEqual
export const kI = Symbol( '3rs_i' );
export const kF = Symbol( '3rs_f' );
export const kSlot = Symbol( '3rs_slot' );
export const kOrder = Symbol( '3rs_order' );
export const kForeign = Symbol( '3rs_foreign' );
export const kPivot = Symbol( '3rs_pivot' );
export const kMatrixWorld = Symbol( '3rs_matrixWorld' );
export const kMatrix = Symbol( '3rs_matrix' );
export const kO = Symbol( '3rs_o' );
export const kH = Symbol( '3rs_h' );

const CFG = globalThis.__3RS || {};

// ---- kill switch (contract §3) --------------------------------------------------------------
// globalThis.__3RS = { off: true } or { off: [ 'matrix', ... ] }. Read live: an Object3D is born on
// one path and stays there, so one page can hold stock and slab-backed objects side by side.
// Replace the object or the array to change it; mutating the array in place is not noticed.

let wasmBroken = false; // set if the kernel could not be instantiated: everything stays stock

/** Is the named organ switched off? Organs call this once per phase, not per object. */
export function organOff( name ) {

	if ( wasmBroken === true ) return true;
	const c = globalThis.__3RS;
	if ( c === undefined || c === null ) return false;
	const off = c.off;
	if ( off === undefined || off === false ) return false;
	return off === true || ( Array.isArray( off ) && off.includes( name ) );

}

let _offSeen, _offMatrix = false;

/** organOff( 'matrix' ), cached on the identity of the `off` value (called per Object3D construction). */
export function matrixOff() {

	const c = globalThis.__3RS;
	const off = ( c === undefined || c === null ) ? undefined : c.off;
	if ( off !== _offSeen ) { _offSeen = off; _offMatrix = organOff( 'matrix' ); }
	return _offMatrix || wasmBroken;

}

// The slab is pre-reserved and the memory never grows, so views are never detached.
export const MAX_NODES = CFG.maxNodes || ( 1 << 19 );
const ARENA_U32 = MAX_NODES * 4;
export const ALWAYS_WASM = CFG.alwaysWasm === true; // route even childless nodes through wasm (tests)
const USE_FINALIZER = CFG.finalizer !== false;

const bytesNeeded = MAX_NODES * ( 42 * 8 + 4 + 1 ) + ARENA_U32 * 4;
const pages = Math.ceil( ( bytesNeeded + ( 1 << 20 ) ) / 65536 );
const memory = new WebAssembly.Memory( { initial: pages, maximum: pages } );

const bin = Uint8Array.from( atob( KERNEL_WASM_BASE64 ), c => c.charCodeAt( 0 ) );
const ex = new WebAssembly.Instance( new WebAssembly.Module( bin ), { env: { memory } } ).exports;

const F64 = new Float64Array( memory.buffer );
const I32 = new Int32Array( memory.buffer );
const U32 = new Uint32Array( memory.buffer );
const U8 = new Uint8Array( memory.buffer );

// struct-of-arrays layout (f64 indices)
const N = MAX_NODES;
const POS = Math.ceil( ex.__heap_base.value / 8 );
const QUAT = POS + 3 * N;
const SCALE = QUAT + 4 * N;
const LOCAL = SCALE + 3 * N;
const WORLD = LOCAL + 16 * N;
const PARENT = ( ( WORLD + 16 * N ) * 8 ) >> 2; // i32 index
const FLAGS = ( PARENT + N ) * 4; // byte index
const ARENA = Math.ceil( ( FLAGS + N ) / 4 ); // u32 index
const ARENA_END = ARENA + ARENA_U32;

ex.a_init( POS * 8, QUAT * 8, SCALE * 8, LOCAL * 8, WORLD * 8, PARENT * 4, FLAGS );

export const F_AUTO = 1, F_NEEDS = 2, F_WAUTO = 4, F_UPDATED = 8;

// ---- slots ----------------------------------------------------------------------------------

let nextSlot = 0;
const freeSlots = [];
// A slot is released only when the Object3D *and* every view handed out for it are dead:
// all of them hold the same handle object, and the handle is what the registry watches.
const registry = USE_FINALIZER ? new FinalizationRegistry( i => freeSlots.push( i ) ) : null;

export function allocSlot( flags ) {

	let i;
	if ( freeSlots.length > 0 ) i = freeSlots.pop();
	else if ( nextSlot < N ) i = nextSlot ++;
	else throw new Error( '3rs: Object3D slab exhausted (' + N + ' live objects)' );

	ex.a_reset( i, flags );

	const handle = { i };
	if ( registry !== null ) registry.register( handle, i );
	return handle;

}

export function slabStats() {

	return { next: nextSlot, free: freeSlots.length, max: N, topoVersion, arenaUsed: arenaTop - ARENA };

}

// ---- views ----------------------------------------------------------------------------------

function SlabVector3( o, h ) {

	this[ kO ] = o;
	this[ kH ] = h;

}

SlabVector3.prototype = Object.create( Vector3.prototype, {
	constructor: { value: Vector3, writable: true, configurable: true }, // clone() yields a plain Vector3
	x: { get() { return F64[ this[ kO ] ]; }, set( v ) { F64[ this[ kO ] ] = v; }, enumerable: true },
	y: { get() { return F64[ this[ kO ] + 1 ]; }, set( v ) { F64[ this[ kO ] + 1 ] = v; }, enumerable: true },
	z: { get() { return F64[ this[ kO ] + 2 ]; }, set( v ) { F64[ this[ kO ] + 2 ] = v; }, enumerable: true }
} );

function SlabQuaternion( o, h ) {

	this[ kO ] = o;
	this[ kH ] = h;

}

SlabQuaternion.prototype = Object.create( Quaternion.prototype, {
	constructor: { value: Quaternion, writable: true, configurable: true },
	isQuaternion: { value: true },
	_x: { get() { return F64[ this[ kO ] ]; }, set( v ) { F64[ this[ kO ] ] = v; } },
	_y: { get() { return F64[ this[ kO ] + 1 ]; }, set( v ) { F64[ this[ kO ] + 1 ] = v; } },
	_z: { get() { return F64[ this[ kO ] + 2 ]; }, set( v ) { F64[ this[ kO ] + 2 ] = v; } },
	_w: { get() { return F64[ this[ kO ] + 3 ]; }, set( v ) { F64[ this[ kO ] + 3 ] = v; } }
} );

function SlabMatrix4( elements, h ) {

	this.elements = elements; // Float64Array view (stock: plain Array)
	this[ kH ] = h;

}

SlabMatrix4.prototype = Object.create( Matrix4.prototype, {
	constructor: { value: Matrix4, writable: true, configurable: true }
} );

export function positionView( h ) { return new SlabVector3( POS + h.i * 3, h ); }
export function scaleView( h ) { return new SlabVector3( SCALE + h.i * 3, h ); }
export function quaternionView( h ) { return new SlabQuaternion( QUAT + h.i * 4, h ); }
export function matrixView( h ) { const o = LOCAL + h.i * 16; return new SlabMatrix4( F64.subarray( o, o + 16 ), h ); }
export function matrixWorldView( h ) { const o = WORLD + h.i * 16; return new SlabMatrix4( F64.subarray( o, o + 16 ), h ); }
export function flagsOffset( h ) { return FLAGS + h.i; }
export { U8 as FLAG_BYTES };

// ---- tree update ----------------------------------------------------------------------------

let topoVersion = 1;
let arenaTop = ARENA;

export function bumpTopology() { topoVersion ++; }

const OVERFLOW = {};
let _base, _n, _end, _barriers;

function walk( o ) {

	if ( _n >= _end ) throw OVERFLOW;
	const i = o[ kI ];
	U32[ _n ++ ] = i;

	const children = o.children;

	for ( let c = 0, l = children.length; c < l; c ++ ) {

		const child = children[ c ];

		if ( child[ kForeign ] === true || child[ kPivot ] !== null || child.updateMatrixWorld !== _base ) {

			// escape hatch: this subtree is driven from JS (its own updateMatrixWorld will batch below it)
			_barriers.push( child );

		} else {

			I32[ PARENT + child[ kI ] ] = i;
			walk( child );

		}

	}

}

function buildOrder( root, base ) {

	let c = root[ kOrder ];
	_base = base;
	_barriers = [];

	// try to rebuild in place, else take a fresh arena segment
	let ptr = ( c !== undefined && c.arenaGen === arenaGen ) ? c.ptr : arenaTop;
	let end = ( c !== undefined && c.arenaGen === arenaGen ) ? c.ptr + c.cap : ARENA_END;

	for ( let attempt = 0; ; attempt ++ ) {

		_n = ptr; _end = end;

		try {

			walk( root );
			break;

		} catch ( e ) {

			if ( e !== OVERFLOW || attempt > 1 ) throw e.message ? e : new Error( '3rs: order arena too small' );
			_barriers.length = 0;

			if ( ptr !== arenaTop ) { // in-place segment too small

				ptr = arenaTop; end = ARENA_END;

			} else { // arena full: drop every cached order

				arenaTop = ARENA; arenaGen ++; topoVersion ++;
				ptr = arenaTop; end = ARENA_END;

			}

		}

	}

	const count = _n - ptr;
	let cap = count;
	if ( ptr === arenaTop ) arenaTop += count; else cap = end - ptr;

	c = root[ kOrder ] = {
		version: topoVersion, arenaGen, ptr, cap, count,
		barriers: _barriers.length > 0 ? _barriers : null,
		forces: _barriers.length > 0 ? new Uint8Array( _barriers.length ) : null
	};
	_barriers = null;
	return c;

}

let arenaGen = 0;

export function updateTree( root, force, base ) {

	let c = root[ kOrder ];
	if ( c === undefined || c.version !== topoVersion ) c = buildOrder( root, base );

	const parent = root.parent;
	I32[ PARENT + root[ kI ] ] = parent !== null ? parent[ kI ] : - 1;

	ex.a_update( c.ptr * 4, c.count, force ? 1 : 0 );

	const barriers = c.barriers;

	if ( barriers !== null ) {

		const forces = c.forces;
		for ( let j = 0; j < barriers.length; j ++ ) forces[ j ] = U8[ FLAGS + barriers[ j ].parent[ kI ] ] & F_UPDATED;
		for ( let j = 0; j < barriers.length; j ++ ) barriers[ j ].updateMatrixWorld( forces[ j ] !== 0 );

	}

}

// test hook
export const _kernel = ex;
