// 3rs organ `geom`: bulk geometry processing. The whole-buffer loops of BufferGeometry,
// BufferAttribute, Box3.setFromBufferAttribute and BufferGeometryUtils run as one wasm call per
// operation (3rs/kernel/src/geom.rs). Every entry point here returns false / null when the Rust
// path cannot honour the input exactly; the caller then runs three's own JS, untouched.
//
// Data. Attribute arrays are ordinary typed arrays in JS memory, so an operation copies its inputs
// into scratch blocks of the seam's shared memory (slab.malloc), runs, copies results back and
// frees the blocks ("copy mode", the default and the only mode for user-supplied arrays).
// Opt-in "arena mode" (`__3RS.geomArena = true`): the typed arrays three itself creates
// (Float32/Uint16/Uint32BufferAttribute and this organ's own outputs) are born as views into the
// shared memory and need no copy. Their `.buffer` is then the whole wasm memory, which user code
// can see; and the views must outlive memory growth, so the mode only switches on when the seam
// runs with `growth: 'fixed'` or `'resizable'` (in the default 'grow' mode it is ignored).
//
// Typed arrays over the shared memory are replaced when it grows. This module re-reads them
// (sync()) at every entry point and after every allocation of its own, and holds none across calls.
//
// Columns: none. This organ keeps no per-object state.
//
// Switches (read at call time, so one page can A/B):
//   __3RS.off = true | [ 'geom', ... ]   stock JS path
// Read once at load:
//   __3RS.alwaysWasm = true              no minimum size (tests)
//   __3RS.geomArena = true               arena mode (needs growth 'fixed' or 'resizable')

import { slab, organOff } from './slab.js';
import { GEOM_WASM } from './geom.wasm.url.js'; // always fetched: see "loading" below
import { own, stockBox, stockReads } from './getters.js';
import { Vector2 } from '../math/Vector2.js';
import { Vector3 } from '../math/Vector3.js';

// this organ's own wasm module, instantiated the first time it is needed (see slab.loadOrgan). null while a fetched
// module is on its way: begin() then marks the operation failed (slab.organReady), and it declines to stock before any kernel call.
//
// Loading. The module is not in the bundle, only this glue is: GEOM_WASM is new URL( './geom.wasm', import.meta.url ),
// which Vite, webpack 5 and Parcel copy as an asset. The first WebGLRenderer asks for it (geomWanted), and so does the first
// operation on more than LARGE vertices. Until it has arrived, and for good where the file is not served, the bundler left
// no import.meta.url, or a policy forbids it, begin() declines each operation before anything has changed and three's own
// JS does it, with the same bits. In Node the file is read at once. Tests: 3rs/gate/pages/organs.js, 3rs/test/fetched/run.mjs.
let _k = null;
const LARGE = 1000; // stock needs 0.05 to 0.1 ms for so many
export function geomWanted() { if ( organOff( 'geom' ) === false ) slab.organReady( 'geom', GEOM_WASM ); }
function K() { return _k !== null ? _k : ( _k = slab.loadOrgan( 'geom', GEOM_WASM ) ); }

// The switches are read when this module loads, inside pure-annotated expressions so that a bundle that never
// reaches the organ drops them (a bare read of globalThis.__3RS is a side effect to a bundler). The one warning
// goes with GEOM_ARENA: it is printed at load whenever this organ is part of the program.
const CFG = /*@__PURE__*/ ( () => globalThis.__3RS || {} )();
const ALWAYS = /*@__PURE__*/ ( () => CFG.alwaysWasm === true )();
const ex = slab.memory; // null if there is no slab (wasm unavailable); organOff() is then true

export const GEOM_ARENA = /*@__PURE__*/ ( () => {

	const arena = CFG.geomArena === true && ex !== null && slab.growth !== 'grow';
	if ( CFG.geomArena === true && arena === false && ex !== null ) console.warn( "3rs geom: geomArena needs __3RS.growth = 'fixed' or 'resizable'; staying in copy mode." );
	return arena;

} )();

// Minimum element counts below which stock JS is at least as fast (measured, see
// 3rs/reports/geom.md). Results are bit-identical on both sides of every threshold.
export const MIN = ALWAYS
	? { bounds: 0, normals: 0, apply: 0, tangents: 0, gather: 0, index: 0, triMode: 0, mergeVertices: 0, generate: 0 }
	: { bounds: 64, normals: 12, apply: 96, tangents: 12, gather: 256, index: 192, triMode: 16, mergeVertices: 64, generate: 24 };

// crossings: wasm calls (also added to slab.crossings); copiedIn / copiedOut: bytes moved between JS and wasm memory
export const geomStats = { crossings: 0, copiedIn: 0, copiedOut: 0 };

/**
 * Escape-hatch coverage (3rs/gate/README.md): whole-attribute / whole-geometry operations the kernel did, and
 * those handed back to stock (below the size floor, unsupported layout, out of memory). Counted at every
 * exported entry point that decides; geomGather (inside a gather that was already taken) is not counted.
 */
export const coverage = { handled: 0, declined: 0 };
function tally( r ) { if ( r === false || r === null || r === undefined ) coverage.declined ++; else coverage.handled ++; return r; }

// One operation at a time: its numbers lie in scratch memory, and what it reads (matrix elements, groups, a box to fill)
// may be user code that starts another. That one is told `no`: three's own JS does it.
let busy = false;

function once( fn, no, count = tally ) {

	return function ( a, b, c, d, e, f, g, h, i ) {

		if ( busy === true ) return count( no );
		busy = true;
		try { return count( fn( a, b, c, d, e, f, g, h, i ) ); } finally { busy = false; }

	};

}

export function geomOn() {

	return organOff( 'geom' ) === false;

}

// ---- memory -------------------------------------------------------------------------------------
// One kernel instance, one memory, both the seam's. Addresses are plain non-negative numbers and
// can exceed 2^31: index typed arrays with `>>>`, never with the signed shift, and read u32 results from the kernel
// with `>>> 0`.

let buf = null, U8, U32, F64;

function sync() {

	buf = slab.buffer; U8 = slab.U8; U32 = slab.U32; F64 = slab.F64;

}

// ---- transient (per operation) allocations ------------------------------------------------------
// Small requests are bumped out of one block this organ keeps; a request that does not fit gets a
// block of its own from slab.malloc and is freed when the operation ends (the seam reuses it for
// the next request of that size class). The contents of scratch are not zero.

const BUMP_BYTES = 262144;
let bumpBase = 0, bump = 0;

const tP = []; // own blocks of the running operation
let failed = false;

function talloc( size ) {

	size = size < 16 ? 16 : Math.ceil( size / 16 ) * 16; // no bitwise ops: sizes and addresses pass 2^31

	try {

		if ( bumpBase === 0 ) { bumpBase = slab.malloc( BUMP_BYTES ); sync(); }

		if ( bump + size <= BUMP_BYTES ) {

			const p = bumpBase + bump;
			bump += size;
			return p;

		}

		const p = slab.malloc( size ); // throws above 1 GiB or when the memory is exhausted
		sync();
		tP.push( p );
		return p;

	} catch ( e ) {

		sync();
		failed = true;
		return 0;

	}

}

// Starts an operation. Anything still held is from an operation that threw part-way: drop it.
function begin( n ) { // n: elements to go through

	open();
	if ( slab.organReady( 'geom', GEOM_WASM, ALWAYS || n > LARGE ) === false ) failed = true; // a fetched module still on its way: this operation goes to stock

}

function open() { // organ data's operations begin here

	if ( tP.length > 0 || bump > 0 || failed ) end();
	gOpen = false;
	sync();

}

function end() {

	for ( let i = tP.length - 1; i >= 0; i -- ) slab.free( tP[ i ] );
	tP.length = 0;
	bump = 0;
	failed = false;

}

// Partial release inside an operation: everything allocated after `mark()`.
let markBump = 0;

function mark() {

	markBump = bump;
	return tP.length;

}

function rewind( n ) {

	while ( tP.length > n ) slab.free( tP.pop() );
	bump = markBump;

}

function inArena( array ) {

	return GEOM_ARENA && array.buffer === buf;

}

// Returns the wasm address of `array`'s bytes: its own address when it lives in the arena,
// otherwise a scratch copy.
function stage( array ) {

	if ( inArena( array ) ) return array.byteOffset;

	const n = array.byteLength;
	const p = talloc( n );
	if ( p === 0 ) return 0;
	U8.set( new Uint8Array( array.buffer, array.byteOffset, n ), p );
	geomStats.copiedIn += n;
	return p;

}

// Like stage() for an array the kernel only writes.
function stageOut( array ) {

	if ( inArena( array ) ) return array.byteOffset;
	return talloc( array.byteLength );

}

function unstage( array, p, n = array.byteLength ) { // ( n: after stageOut, the bytes the kernel has written; what follows them in the array is the user's )

	if ( inArena( array ) ) return;

	new Uint8Array( array.buffer, array.byteOffset, n ).set( U8.subarray( p, p + n ) );
	geomStats.copiedOut += n;

}

// ---- arena (opt-in) -----------------------------------------------------------------------------

function arenaAlloc( Ctor, length ) {

	const bytes = length * Ctor.BYTES_PER_ELEMENT;
	let p;

	try {

		p = slab.malloc( bytes < 8 ? 8 : bytes ); // zeroed

	} catch ( e ) {

		return null; // exhausted, or over the seam's 1 GiB block limit: an ordinary array instead

	} finally {

		sync();

	}

	const array = new Ctor( buf, p, length );
	arenaRegistry.register( array, p );
	return array;

}

const arenaRegistry = GEOM_ARENA ? /*@__PURE__*/ new FinalizationRegistry( p => slab.free( p ) ) : null;

/**
 * `new Ctor( arg )` for the typed arrays three creates itself. In arena mode the array is
 * allocated in wasm memory, so later operations on it need no copy. `arg` is a length or an
 * array-like, as for a typed array constructor.
 */
export function geomTyped( Ctor, arg ) {

	if ( GEOM_ARENA === false || arg === undefined || arg === null ) return new Ctor( arg );

	if ( typeof arg === 'number' ) {

		if ( ! ( arg >= 0 ) || arg !== Math.floor( arg ) ) return new Ctor( arg );
		const array = arenaAlloc( Ctor, arg );
		return array === null ? new Ctor( arg ) : array;

	}

	if ( Array.isArray( arg ) || ArrayBuffer.isView( arg ) ) {

		if ( arg instanceof DataView ) return new Ctor( arg );
		const array = arenaAlloc( Ctor, arg.length );
		if ( array === null ) return new Ctor( arg );
		array.set( arg );
		return array;

	}

	return new Ctor( arg ); // ArrayBuffer, iterables, objects: stock semantics

}

// Result arrays: allocated in the arena (zero-copy) or as scratch copied out once at the end.
function outAlloc( Ctor, length ) {

	if ( GEOM_ARENA ) {

		const array = arenaAlloc( Ctor, length );

		if ( array !== null ) {

			_out = array;
			return array.byteOffset;

		}

	}

	_out = null;
	return talloc( length * Ctor.BYTES_PER_ELEMENT );

}

let _out = null;

function outTake( Ctor, p, length, arenaArray ) {

	if ( arenaArray !== null ) return arenaArray;
	const bytes = length * Ctor.BYTES_PER_ELEMENT;
	geomStats.copiedOut += bytes;
	return new Ctor( buf.slice( p, p + bytes ) );

}

// ---- eligibility --------------------------------------------------------------------------------

// Addons (examples/jsm) import only the public 'three' entry point and cannot import this module.
// They reach the organ through this symbol on BufferAttribute.prototype (non-enumerable): the
// BufferAttribute an addon imports belongs to the same copy of three as the organ it finds there,
// so two copies of three on one page each keep their own.
export const kGeom = Symbol.for( '3rs.geom' );

// BufferAttribute's accessors as they were when it loaded (a later patch of the prototype is user code, and goes to
// stock), handed over by the first BufferAttribute constructed (avoids an import cycle, and a module-level call that
// would keep BufferAttribute and this file in every bundle). Until then there is no attribute to test, and every test
// below says no.
let BAp = null;

export function geomBind( accessors ) {

	BAp = own.plain = accessors;

}

function validCount( a ) {

	const count = a.count, itemSize = a.itemSize;
	return count === Math.floor( count ) && itemSize === Math.floor( itemSize ) && itemSize > 0 && count >= 0 && count * itemSize <= a.array.length;

}

// a non-interleaved, non-normalized Float32 attribute whose accessors are three's own
function f32Attribute( a, minItemSize ) {

	return a !== undefined && a !== null && a.isBufferAttribute === true && a.normalized === false &&
		a.array !== null && a.array !== undefined && a.array.constructor === Float32Array && a.itemSize >= minItemSize &&
		BAp !== null && a.getX === BAp.getX && a.getY === BAp.getY && a.getZ === BAp.getZ &&
		a.setXY === BAp.setXY && a.setXYZ === BAp.setXYZ && a.setXYZW === BAp.setXYZW &&
		validCount( a );

}

// Two typed arrays sharing bytes. An operation that reads one while writing the other has an
// interleaving in three's JS that a copy would not reproduce: such inputs go to stock.
function overlap( a, b ) {

	return a.buffer === b.buffer && a.byteOffset < b.byteOffset + b.byteLength && b.byteOffset < a.byteOffset + a.byteLength;

}

// index attribute: 2 = Uint16, 4 = Uint32, 0 = not handled
function indexKind( a ) {

	if ( a === undefined || a === null || a.isBufferAttribute !== true || a.normalized !== false || a.itemSize !== 1 || BAp === null || a.getX !== BAp.getX ) return 0;
	const c = a.array.constructor;
	const kind = c === Uint16Array ? 2 : ( c === Uint32Array ? 4 : 0 );
	if ( kind === 0 || validCount( a ) === false ) return 0;
	return kind;

}

// organ data (data.js) works in this organ's scratch memory, one operation of either at a time
export { once, open as begin, end, talloc, stage, stageOut, unstage, failed, fresh };

// What three's own loops call besides the accessors, as it was when this module loaded: patched later, it is user code, and
// the operation is stock's. Asked after the size tests. The prototypes stand in S because looking them up costs about 10 ns.
const S = /*@__PURE__*/ ( () => {

	const { fromBufferAttribute, copy, add, addVectors, addScaledVector, sub, subVectors, cross, crossVectors, dot, multiplyScalar, divideScalar, length, normalize, min, max, distanceToSquared, applyMatrix3, applyMatrix4, applyNormalMatrix, transformDirection } = Vector3.prototype;
	const w = Vector2.prototype;
	return {
		v: Vector3.prototype, w, wFrom: w.fromBufferAttribute, wSub: w.sub, wApply: w.applyMatrix3,
		fromBufferAttribute, copy, add, addVectors, addScaledVector, sub, subVectors, cross, crossVectors, dot, multiplyScalar, divideScalar, length, normalize, min, max, distanceToSquared, applyMatrix3, applyMatrix4, applyNormalMatrix, transformDirection,
		sqrt: Math.sqrt, sin: Math.sin, cos: Math.cos, mMin: Math.min, mMax: Math.max, trunc: Math.trunc
	};

} )();

function normalizeStock() {

	const s = S, v = s.v;
	return v.normalize === s.normalize && v.divideScalar === s.divideScalar && v.multiplyScalar === s.multiplyScalar && v.length === s.length && Math.sqrt === s.sqrt;

}

function normalsStock() {

	const s = S, v = s.v;
	return normalizeStock() && v.fromBufferAttribute === s.fromBufferAttribute && v.subVectors === s.subVectors && v.cross === s.cross && v.crossVectors === s.crossVectors && v.add === s.add;

}

function tangentsStock() { // besides normalsStock()

	const s = S, v = s.v, w = s.w;
	return v.sub === s.sub && v.copy === s.copy && v.addScaledVector === s.addScaledVector && v.dot === s.dot && w.fromBufferAttribute === s.wFrom && w.sub === s.wSub;

}

function applyStock( op, v2 ) {

	const s = S, v = s.v;
	if ( v2 ) return s.w.fromBufferAttribute === s.wFrom && s.w.applyMatrix3 === s.wApply;
	if ( v.fromBufferAttribute !== s.fromBufferAttribute ) return false;
	if ( op === APPLY_M4 ) return v.applyMatrix4 === s.applyMatrix4;
	if ( op === APPLY_M3 ) return v.applyMatrix3 === s.applyMatrix3;
	return normalizeStock() && ( op === APPLY_DIR ? v.transformDirection === s.transformDirection : v.applyNormalMatrix === s.applyNormalMatrix && v.applyMatrix3 === s.applyMatrix3 );

}

function pointsStock() {

	const s = S;
	return s.v.fromBufferAttribute === s.fromBufferAttribute && Math.min === s.mMin && Math.max === s.mMax;

}

function centreStock( c ) { // a box of 64 points is never empty, so c.set is not called

	const s = S, v = s.v;
	return v.min === s.min && v.max === s.max && v.add === s.add && Math.sqrt === s.sqrt &&
		c.addVectors === s.addVectors && c.multiplyScalar === s.multiplyScalar && c.distanceToSquared === s.distanceToSquared;

}

function sphereStock() {

	return normalizeStock() && S.v.copy === S.copy && Math.sin === S.sin && Math.cos === S.cos;

}

// ---- bounds -------------------------------------------------------------------------------------

/** Box3.setFromBufferAttribute */
export const geomBox = /*@__PURE__*/ once( geomBox_, false );
function geomBox_( box, attribute ) {

	if ( f32Attribute( attribute, 3 ) === false || attribute.count < MIN.bounds || pointsStock() === false || own.geometry === null || stockBox( box, S.min, S.max ) === false ) return false;

	begin( attribute.count );
	const p = stage( attribute.array ), out = talloc( 80 );

	if ( failed ) { end(); return false; }

	K().geom_bounds( p, attribute.count, attribute.itemSize, 0, 0, 0, 0, out );
	geomStats.crossings ++; slab.crossings ++;

	const o = out >>> 3, min = box.min, max = box.max;
	const x0 = F64[ o ], y0 = F64[ o + 1 ], z0 = F64[ o + 2 ], x1 = F64[ o + 3 ], y1 = F64[ o + 4 ], z1 = F64[ o + 5 ];
	end();

	min.x = x0; min.y = y0; min.z = z0; // setters of the user's, perhaps: nothing is read from the memory after them
	max.x = x1; max.y = y1; max.z = z1;
	return true;

}

/** BufferGeometry.computeBoundingSphere: centre and radius, morph targets included. boxStock(): are Box3's methods three's own? */
export const geomSphere = /*@__PURE__*/ once( geomSphere_, false );
function geomSphere_( sphere, position, morphs, relative, boxStock ) {

	if ( f32Attribute( position, 3 ) === false || position.count < MIN.bounds || pointsStock() === false || boxStock() === false || centreStock( sphere.center ) === false ) return false;

	const nmorph = morphs ? morphs.length : 0;

	for ( let i = 0; i < nmorph; i ++ ) {

		const m = morphs[ i ];
		if ( f32Attribute( m, 3 ) === false ) return false;
		if ( relative && m.count > position.count ) return false; // stock reads past the end of position

	}

	begin( position.count );
	const p = stage( position.array ), out = talloc( 80 );
	let table = 0;

	if ( nmorph > 0 ) {

		table = talloc( nmorph * 12 );

		for ( let i = 0; i < nmorph && ! failed; i ++ ) {

			const m = morphs[ i ], mp = stage( m.array ), t = ( table >>> 2 ) + i * 3;
			U32[ t ] = mp; U32[ t + 1 ] = m.count; U32[ t + 2 ] = m.itemSize;

		}

	}

	if ( failed ) { end(); return false; }

	K().geom_bounds( p, position.count, position.itemSize, table, nmorph, relative ? 1 : 0, 1, out );
	geomStats.crossings ++; slab.crossings ++;

	const o = out >>> 3, center = sphere.center;
	const x = F64[ o + 6 ], y = F64[ o + 7 ], z = F64[ o + 8 ], radius = F64[ o + 9 ];
	end();

	center.x = x; center.y = y; center.z = z;
	sphere.radius = radius;
	return true;

}

// ---- normals ------------------------------------------------------------------------------------

/**
 * BufferGeometry.computeVertexNormals: the accumulation loop and, when `normalize` is set, the
 * normalizeNormals() pass, in one call. `normal` has the same count as `position`.
 */
export const geomNormals = /*@__PURE__*/ once( geomNormals_, false );
function geomNormals_( index, position, normal, normalize ) {

	if ( f32Attribute( position, 3 ) === false || f32Attribute( normal, 3 ) === false || normal.itemSize !== 3 ) return false;

	const nv = position.count;
	if ( nv < MIN.normals || normalsStock() === false || normal.count !== nv || overlap( position.array, normal.array ) ) return false;

	let kind = 0, ni = 0;

	if ( index ) {

		kind = indexKind( index );
		ni = index.count;
		if ( kind === 0 || ni % 3 !== 0 || overlap( index.array, normal.array ) ) return false;

	} else if ( nv % 3 !== 0 ) return false;

	begin( nv );
	const pp = stage( position.array );
	const ip = kind !== 0 ? stage( index.array ) : 0;
	const np = stageOut( normal.array );

	if ( failed ) { end(); return false; }

	const status = K().geom_normals( pp, nv, position.itemSize, ip, ni, kind, np, normalize ? 1 : 0 );
	geomStats.crossings ++; slab.crossings ++;

	if ( status === 0 ) unstage( normal.array, np, nv * 12 );

	end();
	return status === 0;

}

/** BufferGeometry.normalizeNormals */
export const geomNormalize = /*@__PURE__*/ once( geomNormalize_, false );
function geomNormalize_( normal ) {

	if ( f32Attribute( normal, 3 ) === false || normal.count < MIN.apply || normalsStock() === false ) return false;

	begin( normal.count );
	const p = stage( normal.array );
	if ( failed ) { end(); return false; }

	K().geom_normalize( p, normal.count, normal.itemSize );
	geomStats.crossings ++; slab.crossings ++;

	unstage( normal.array, p );
	end();
	return true;

}

// ---- attribute transforms -----------------------------------------------------------------------

const _e = /*@__PURE__*/ new Float64Array( 16 );
export const APPLY_M4 = 0, APPLY_M3 = 1, APPLY_NORMAL = 2, APPLY_DIR = 3;

/** BufferAttribute.applyMatrix4 / applyMatrix3 / applyNormalMatrix / transformDirection */
export const geomApply = /*@__PURE__*/ once( geomApply_, false );
function geomApply_( attribute, op, m ) {

	const itemSize = attribute.itemSize;
	const v2 = op === APPLY_M3 && itemSize === 2;

	if ( op === APPLY_M3 && itemSize !== 2 && itemSize !== 3 ) return false;
	if ( f32Attribute( attribute, v2 ? 2 : 3 ) === false || attribute.count < MIN.apply || applyStock( op, v2 ) === false ) return false;

	const e = m.elements, n = ( op === APPLY_M4 || op === APPLY_DIR ) ? 16 : 9;
	if ( e === undefined || e === null ) return false;

	for ( let i = 0; i < n; i ++ ) _e[ i ] = e[ i ]; // before anything is staged: a getter may allocate, and so replace the views

	begin( attribute.count );
	const mp = talloc( 128 );
	if ( failed ) { end(); return false; }
	F64.set( _e, mp >>> 3 );

	const p = stage( attribute.array );
	if ( failed ) { end(); return false; }

	const count = attribute.count;

	if ( op === APPLY_M4 ) K().geom_apply_m4( p, count, itemSize, mp );
	else if ( op === APPLY_DIR ) K().geom_transform_dir( p, count, itemSize, mp );
	else if ( v2 ) K().geom_apply_m3_v2( p, count, mp );
	else K().geom_apply_m3( p, count, itemSize, mp, op === APPLY_NORMAL ? 1 : 0 );

	geomStats.crossings ++; slab.crossings ++;

	unstage( attribute.array, p );
	end();
	return true;

}

// ---- tangents -----------------------------------------------------------------------------------

/** BufferGeometry.computeTangents: both loops. `tangent` has the same count as `position`. */
export const geomTangents = /*@__PURE__*/ once( geomTangents_, false );
function geomTangents_( index, position, normal, uv, tangent, groups ) {

	const kind = indexKind( index );

	if ( kind === 0 || f32Attribute( position, 3 ) === false || f32Attribute( normal, 3 ) === false ||
		f32Attribute( uv, 2 ) === false || f32Attribute( tangent, 4 ) === false || tangent.itemSize !== 4 ) return false;

	const nv = position.count, ni = index.count;

	if ( nv < MIN.tangents || normalsStock() === false || tangentsStock() === false || tangent.count !== nv || normal.count < nv || uv.count < nv ) return false;
	if ( overlap( tangent.array, position.array ) || overlap( tangent.array, normal.array ) || overlap( tangent.array, uv.array ) || overlap( tangent.array, index.array ) ) return false;

	const ng = groups.length, ranges = [];

	for ( let i = 0; i < ng; i ++ ) {

		const start = groups[ i ].start, count = groups[ i ].count;
		ranges.push( start, count );

		if ( ! ( start >= 0 && count >= 0 ) || start !== Math.floor( start ) || count !== Math.floor( count ) ) return false;
		if ( start + Math.ceil( count / 3 ) * 3 > ni ) return false; // stock would read past the index

	}

	begin( nv );
	const pp = stage( position.array ), np = stage( normal.array ), up = stage( uv.array ), ip = stage( index.array );
	const tp = stage( tangent.array ); // vertices no triangle uses keep their old tangent
	const gp = talloc( ng * 8 ), scratch = talloc( nv * 48 ), used = talloc( nv );

	if ( failed ) { end(); return false; }

	U32.set( ranges, gp >>> 2 );

	const status = K().geom_tangents( pp, position.itemSize, np, normal.itemSize, up, uv.itemSize, nv, ip, ni, kind, gp, ng, scratch, used, tp );
	geomStats.crossings ++; slab.crossings ++;

	if ( status === 0 ) unstage( tangent.array, tp );

	end();
	return status === 0;

}

// ---- gather: toNonIndexed, remapAttribute -------------------------------------------------------

const GATHER_TYPES = /*@__PURE__*/ ( () => {

	const types = new Set( [ Float32Array, Float64Array, Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array ] );
	if ( typeof Float16Array !== 'undefined' ) types.add( Float16Array );
	if ( typeof BigInt64Array !== 'undefined' ) types.add( BigInt64Array ).add( BigUint64Array );
	return types;

} )();

let gIndex = 0, gKind = 0, gCount = 0, gMax = - 1, gOpen = false;

/**
 * Opens a gather over `indices` (Uint16Array / Uint32Array). Returns false if not handled.
 * Follow with geomGather() per array and geomGatherEnd().
 */
export const geomGatherBegin = /*@__PURE__*/ once( geomGatherBegin_, false );
function geomGatherBegin_( indices ) {

	const c = indices.constructor;
	gKind = c === Uint16Array ? 2 : ( c === Uint32Array ? 4 : 0 );
	if ( gKind === 0 || indices.length < MIN.gather ) return false;

	begin( indices.length );
	gCount = indices.length;
	gIndex = stage( indices );

	if ( failed ) { end(); return false; }

	gMax = gCount > 0 ? K().geom_index_max( gIndex, gKind, gCount ) >>> 0 : - 1;
	geomStats.crossings ++; slab.crossings ++;
	gOpen = true;
	return true;

}

/** `out[ i * stride + j ] = array[ indices[ i ] * stride + j ]`; null if `array` is not handled. */
export function geomGather( array, stride ) {

	if ( gOpen === false || ! ArrayBuffer.isView( array ) || array instanceof DataView ) return null;
	if ( stride !== Math.floor( stride ) || stride <= 0 || ( gMax + 1 ) * stride > array.length ) return null; // stock reads undefined

	const Ctor = array.constructor, n = gCount * stride, item = stride * Ctor.BYTES_PER_ELEMENT;
	if ( n * Ctor.BYTES_PER_ELEMENT >= 2147483648 ) return null;

	if ( GATHER_TYPES.has( Ctor ) === false ) return null;

	sync();
	const m = mark();
	const src = stage( array );
	const dst = outAlloc( Ctor, n ), arenaArray = _out;

	if ( src === 0 || dst === 0 ) {

		// out of memory for this array only: let stock handle it, keep the gather open
		rewind( m );
		failed = false;
		return null;

	}

	K().geom_gather( src, item, gIndex, gKind, gCount, dst );
	geomStats.crossings ++; slab.crossings ++;

	const result = outTake( Ctor, dst, n, arenaArray );
	rewind( m );
	return result;

}

export function geomGatherEnd() {

	gOpen = false;
	end();

}

// ---- index builders -----------------------------------------------------------------------------

function indexResult( p, n, max ) {

	// Uint16 unless a value reaches 65535, as BufferGeometry.setIndex( Array ) decides
	const view = U32.subarray( p >>> 2, ( p >>> 2 ) + n );
	return { array: view, needsUint32: max >= 65535 };

}

/**
 * BufferGeometryUtils.mergeGeometries, the index merge. Returns { array, needsUint32 } where
 * `array` is a transient Uint32Array view (copy it before the next organ call), or null.
 */
export const geomMergeIndex = /*@__PURE__*/ once( geomMergeIndex_, null );
function geomMergeIndex_( geometries, result ) {

	if ( result.setIndex !== own.geometry.setIndex ) return null;

	const ng = geometries.length;
	let total = 0, offset = 0;

	for ( let i = 0; i < ng; i ++ ) {

		const g = geometries[ i ], position = g.attributes.position;
		if ( indexKind( g.index ) === 0 || position === undefined ) return null;
		const count = position.count;
		if ( ! ( count >= 0 ) || count !== Math.floor( count ) ) return null;
		total += g.index.count;
		offset += count;

	}

	if ( total < MIN.index || offset >= 4294967296 ) return null;

	begin( total );
	const p = talloc( total * 4 ), table = talloc( ng * 8 );
	if ( failed ) { end(); return null; }

	let at = p >>> 2;
	offset = 0;

	for ( let i = 0, t = table >>> 2; i < ng; i ++ ) {

		const g = geometries[ i ], n = g.index.count, array = g.index.array;
		U32.set( array.length === n ? array : array.subarray( 0, n ), at ); // widens Uint16 natively
		U32[ t + i * 2 ] = n;
		U32[ t + i * 2 + 1 ] = offset;
		at += n;
		offset += g.attributes.position.count;

	}

	geomStats.copiedIn += total * 4;

	const max = K().geom_merge_index( p, table, ng ) >>> 0;
	geomStats.crossings ++; slab.crossings ++;

	return indexResult( p, total, max );

}

/**
 * BufferGeometryUtils.toTrianglesDrawMode, the index expansion. `index` may be null (0..count-1); stock then makes one and
 * reads it by the accessors of `reader`, BufferAttribute's prototype.
 * `fan` selects TriangleFanDrawMode, otherwise strip. Returns { array, needsUint32 } or null.
 */
export const geomTriMode = /*@__PURE__*/ once( geomTriMode_, null );
function geomTriMode_( index, count, fan, geometry, reader ) {

	if ( geometry.setIndex !== own.geometry.setIndex || ( index === null && stockReads( reader ) === false ) ) return null;

	let kind = 4, ip = 0;

	if ( count !== Math.floor( count ) || count < 3 || count < MIN.triMode ) return null;
	if ( index !== null && ( indexKind( index ) === 0 || index.count !== count ) ) return null;

	begin( count );

	if ( index !== null ) {

		kind = indexKind( index );
		ip = stage( index.array );

	} else {

		ip = talloc( count * 4 );
		if ( ip !== 0 ) for ( let i = 0, o = ip >>> 2; i < count; i ++ ) U32[ o + i ] = i;

	}

	const n = ( count - 2 ) * 3;
	const out = talloc( n * 4 );

	if ( failed ) { end(); return null; }

	const max = K().geom_tri_mode( ip, kind, count, fan ? 1 : 2, out ) >>> 0;
	geomStats.crossings ++; slab.crossings ++;

	return indexResult( out, n, max );

}

/** Ends an operation whose result view (geomMergeIndex, geomTriMode, geomMergeVertices) has been consumed. */
export function geomEnd() {

	end();

}

// ---- mergeVertices ------------------------------------------------------------------------------

const NUM_TYPE = new Map( [
	[ Float32Array, 0 ], [ Float64Array, 1 ], [ Int8Array, 2 ], [ Uint8Array, 3 ], [ Uint8ClampedArray, 3 ],
	[ Int16Array, 4 ], [ Uint16Array, 5 ], [ Int32Array, 6 ], [ Uint32Array, 7 ]
] );

/**
 * BufferGeometryUtils.mergeVertices, the hashing loop. Returns
 * { newIndices: Uint32Array, sourceIndices: Uint32Array, needsUint32 } (transient views: consume
 * them, then call geomEnd()), or null.
 */
export const geomMergeVertices = /*@__PURE__*/ once( geomMergeVertices_, null );
function geomMergeVertices_( geometry, hashMultiplier, hashAdditive ) {

	const indices = geometry.index;
	const positions = geometry.attributes.position;
	if ( positions === undefined || geometry.setIndex !== own.geometry.setIndex || geometry.getAttribute !== own.geometry.getAttribute || Math.trunc !== S.trunc ) return null;

	let kind = 0;

	if ( indices ) {

		kind = indexKind( indices );
		if ( kind === 0 ) return null;

	}

	const vertexCount = indices ? indices.count : positions.count;
	if ( vertexCount < MIN.mergeVertices || vertexCount !== Math.floor( vertexCount ) ) return null;

	const names = Object.keys( geometry.attributes );
	let components = 0, minCount = Infinity;

	for ( let j = 0; j < names.length; j ++ ) {

		const a = geometry.attributes[ names[ j ] ];

		if ( a === undefined || a === null || a.isBufferAttribute !== true || a.normalized !== false || NUM_TYPE.has( a.array.constructor ) === false ||
			BAp === null || a.getX !== BAp.getX || a.getY !== BAp.getY || a.getZ !== BAp.getZ || a.getW !== BAp.getW ||
			a.itemSize > 4 || validCount( a ) === false ) return null;

		components += a.itemSize;
		if ( a.count < minCount ) minCount = a.count;

	}

	if ( names.length === 0 || components > 64 ) return null;
	if ( kind === 0 && minCount < vertexCount ) return null; // stock hashes undefined

	let cap = 16;
	while ( cap < vertexCount * 2 ) cap *= 2;

	begin( vertexCount );
	const desc = talloc( names.length * 12 );
	const ip = kind !== 0 ? stage( indices.array ) : 0;

	if ( failed ) { end(); return null; }

	if ( kind !== 0 && vertexCount > 0 ) {

		const max = K().geom_index_max( ip, kind, vertexCount ) >>> 0;
		geomStats.crossings ++; slab.crossings ++;
		if ( max >= minCount ) { end(); return null; } // stock hashes undefined

	}

	for ( let j = 0; j < names.length && ! failed; j ++ ) {

		const a = geometry.attributes[ names[ j ] ], d = ( desc >>> 2 ) + j * 3;
		const p = stage( a.array );
		U32[ d ] = p; U32[ d + 1 ] = a.itemSize; U32[ d + 2 ] = NUM_TYPE.get( a.array.constructor );

	}

	const table = talloc( cap * 4 ), hashes = talloc( vertexCount * 4 ), newIdx = talloc( vertexCount * 4 ), srcIdx = talloc( vertexCount * 4 );

	if ( failed ) { end(); return null; }

	const unique = K().geom_merge_vertices( desc, names.length, ip, kind, vertexCount, hashMultiplier, hashAdditive, table, cap, hashes, newIdx, srcIdx ) >>> 0;
	geomStats.crossings ++; slab.crossings ++;

	return {
		newIndices: U32.subarray( newIdx >>> 2, ( newIdx >>> 2 ) + vertexCount ),
		sourceIndices: U32.subarray( srcIdx >>> 2, ( srcIdx >>> 2 ) + unique ),
		needsUint32: unique - 1 >= 65535
	};

}

// ---- generators ---------------------------------------------------------------------------------

// Arrays this organ has just produced for a geometry class. The typed BufferAttribute
// constructors adopt such an array instead of copying it (see geomAdopt).
const fresh = new WeakSet();

/** True, once, for an array handed out by a generator below: the caller may keep it as is. */
export function geomAdopt( array ) {

	return fresh.delete( array );

}

const MAX_GENERATED = 1 << 27; // vertices

function segments( n ) {

	return typeof n === 'number' && n >= 1 && n === Math.floor( n ) && n < MAX_GENERATED;

}

let oPos = 0, oNor = 0, oUv = 0, oIdx = 0, oKind = 0, aPos = null, aNor = null, aUv = null, aIdx = null;

function genBegin( nv, ni ) {

	begin( nv );
	oKind = nv - 1 >= 65535 ? 4 : 2; // what BufferGeometry.setIndex( Array ) decides: every vertex is referenced
	oPos = outAlloc( Float32Array, nv * 3 ); aPos = _out;
	oNor = outAlloc( Float32Array, nv * 3 ); aNor = _out;
	oUv = outAlloc( Float32Array, nv * 2 ); aUv = _out;
	oIdx = outAlloc( oKind === 4 ? Uint32Array : Uint16Array, ni ); aIdx = _out;
	if ( failed ) { end(); return false; }
	return true;

}

function genEnd( nv, ni ) {

	geomStats.crossings ++; slab.crossings ++;

	const r = {
		index: outTake( oKind === 4 ? Uint32Array : Uint16Array, oIdx, ni, aIdx ),
		position: outTake( Float32Array, oPos, nv * 3, aPos ),
		normal: outTake( Float32Array, oNor, nv * 3, aNor ),
		uv: outTake( Float32Array, oUv, nv * 2, aUv )
	};

	aPos = aNor = aUv = aIdx = null;
	end();
	fresh.add( r.index ); fresh.add( r.position ); fresh.add( r.normal ); fresh.add( r.uv );
	return r;

}

/** PlaneGeometry buffers: { index, position, normal, uv } or null. */
export const geomPlane = /*@__PURE__*/ once( geomPlane_, null );
function geomPlane_( geometry, width, height, gridX, gridY ) {

	if ( typeof width !== 'number' || typeof height !== 'number' || ! segments( gridX ) || ! segments( gridY ) ) return null;

	const nv = ( gridX + 1 ) * ( gridY + 1 ), ni = gridX * gridY * 6;
	if ( nv < MIN.generate || geometry.setIndex !== own.geometry.setIndex || nv > MAX_GENERATED || genBegin( nv, ni ) === false ) return null;

	K().geom_gen_plane( width, height, gridX, gridY, oPos, oNor, oUv, oIdx, oKind );
	return genEnd( nv, ni );

}

/** BoxGeometry buffers; segment counts already floored. */
export const geomBoxBuffers = /*@__PURE__*/ once( geomBoxBuffers_, null );
function geomBoxBuffers_( geometry, width, height, depth, ws, hs, ds ) {

	if ( typeof width !== 'number' || typeof height !== 'number' || typeof depth !== 'number' || ! segments( ws ) || ! segments( hs ) || ! segments( ds ) ) return null;

	const nv = 2 * ( ( ds + 1 ) * ( hs + 1 ) + ( ws + 1 ) * ( ds + 1 ) + ( ws + 1 ) * ( hs + 1 ) );
	const ni = 12 * ( ds * hs + ws * ds + ws * hs );
	if ( nv < MIN.generate || geometry.setIndex !== own.geometry.setIndex || nv > MAX_GENERATED || genBegin( nv, ni ) === false ) return null;

	K().geom_gen_box( width, height, depth, ws, hs, ds, oPos, oNor, oUv, oIdx, oKind );
	return genEnd( nv, ni );

}

/** SphereGeometry buffers; segment counts already clamped and floored, thetaEnd as the class has it. */
export const geomSphereBuffers = /*@__PURE__*/ once( geomSphereBuffers_, null );
function geomSphereBuffers_( geometry, radius, ws, hs, phiStart, phiLength, thetaStart, thetaLength, thetaEnd ) {

	if ( typeof radius !== 'number' || typeof phiStart !== 'number' || typeof phiLength !== 'number' || typeof thetaStart !== 'number' || typeof thetaLength !== 'number' ||
		! segments( ws ) || ! segments( hs ) ) return null;

	const top = thetaStart > 0, bottom = thetaEnd < Math.PI;
	const nv = ( ws + 1 ) * ( hs + 1 );
	const ni = 3 * ws * ( ( hs - 1 ) * 2 + ( top ? 1 : 0 ) + ( bottom ? 1 : 0 ) ); // hs >= 2
	if ( hs < 2 || nv < MIN.generate || geometry.setIndex !== own.geometry.setIndex || sphereStock() === false || nv > MAX_GENERATED || genBegin( nv, ni ) === false ) return null;

	const rows = talloc( ( hs + 1 ) * 32 ), cols = talloc( ( ws + 1 ) * 24 );
	if ( failed ) { end(); return null; }

	K().geom_gen_sphere( radius, phiStart, phiLength, thetaStart, thetaLength, thetaEnd, rows, cols, ws, hs, top ? 1 : 0, bottom ? 1 : 0, oPos, oNor, oUv, oIdx, oKind );
	return genEnd( nv, ni );

}

// ---- addons and tests ---------------------------------------------------------------------------

// Installed on BufferAttribute.prototype under kGeom by BufferAttribute.js when it loads.
export const geomHooks = {
	on: geomOn, typed: geomTyped, stats: geomStats, MIN, arena: GEOM_ARENA,
	gatherBegin: geomGatherBegin, gather: geomGather, gatherEnd: geomGatherEnd,
	mergeIndex: geomMergeIndex, triMode: geomTriMode, mergeVertices: geomMergeVertices, end: geomEnd
};
