// 3rs organ `geom`: bulk geometry processing. The whole-buffer loops of BufferGeometry,
// BufferAttribute, Box3.setFromBufferAttribute and BufferGeometryUtils run as one wasm call per
// operation (3rs/kernel/src/geom.rs). Every entry point here returns false / null when the Rust
// path cannot honour the input exactly; the caller then runs three's own JS, untouched.
//
// Data. Attribute arrays are ordinary typed arrays in JS memory, so by default an operation
// copies its inputs into wasm scratch memory and copies results back ("copy mode"). With
// `__3RS.geomArenaMB = N` the organ instead owns a fixed N MB arena, and the typed arrays that
// three itself creates (Float32/Uint16/Uint32BufferAttribute, and this organ's own outputs) are
// allocated inside it: they are views from birth and need no copy ("arena mode"). User-supplied
// arrays are never moved; they are copied in either mode.
//
// Columns: none. This organ keeps no per-object state.
//
// Switches (read at call time, so one page can A/B):
//   __3RS.off = true | [ 'geom', ... ]   stock JS path
// Read once at load:
//   __3RS.alwaysWasm = true              no minimum size (tests)
//   __3RS.geomArenaMB = N                arena mode, fixed N MB memory
//   __3RS.geomKeepMB = N                 copy mode: scratch kept between operations (default 64)

import { KERNEL_WASM_BASE64 } from './kernel.wasm.js';

const CFG = globalThis.__3RS || {};
const ALWAYS = CFG.alwaysWasm === true;
const ARENA_BYTES = ( CFG.geomArenaMB > 0 ) ? Math.min( CFG.geomArenaMB, 4095 ) * 1048576 : 0;
const KEEP_BYTES = ( CFG.geomKeepMB !== undefined ? CFG.geomKeepMB : 64 ) * 1048576;
const MAX_BYTES = 4095 * 1048576;

export const GEOM_ARENA = ARENA_BYTES > 0;

// Minimum element counts below which stock JS is at least as fast (measured, see
// 3rs/reports/geom.md). Results are bit-identical on both sides of every threshold.
export const MIN = ALWAYS
	? { bounds: 0, normals: 0, apply: 0, tangents: 0, gather: 0, index: 0, triMode: 0, mergeVertices: 0, generate: 0 }
	: { bounds: 64, normals: 12, apply: 96, tangents: 12, gather: 256, index: 192, triMode: 16, mergeVertices: 64, generate: 24 };

// crossings: wasm calls; copiedIn / copiedOut: bytes moved between JS and wasm memory; resets: scratch releases
export const geomStats = { crossings: 0, copiedIn: 0, copiedOut: 0, resets: 0 };

export function geomOn() {

	const c = globalThis.__3RS;
	if ( c === undefined ) return true;
	const off = c.off;
	if ( off === undefined ) return true;
	return ! ( off === true || ( Array.isArray( off ) && off.includes( 'geom' ) ) );

}

// ---- instance and memory ------------------------------------------------------------------------
// SCAFFOLD: remove when the seam owns one memory for every organ. slab.js fixes its memory at the
// size of the Object3D slab, so this organ instantiates the same kernel module a second time on
// its own memory.

const _module = new WebAssembly.Module( Uint8Array.from( atob( KERNEL_WASM_BASE64 ), c => c.charCodeAt( 0 ) ) );

let memory, ex, buf, U8, U16, U32, F32, F64, heapBase;

// free list, sorted by address
let freeP, freeS, memEnd, dirtyTop;

function views() {

	buf = memory.buffer;
	U8 = new Uint8Array( buf );
	U16 = new Uint16Array( buf );
	U32 = new Uint32Array( buf );
	F32 = new Float32Array( buf );
	F64 = new Float64Array( buf );

}

function instantiate() {

	memory = GEOM_ARENA
		? new WebAssembly.Memory( { initial: ARENA_BYTES >>> 16, maximum: ARENA_BYTES >>> 16 } )
		: new WebAssembly.Memory( { initial: 32, maximum: MAX_BYTES >>> 16 } );
	ex = new WebAssembly.Instance( _module, { env: { memory } } ).exports;
	views();
	heapBase = ( ex.__heap_base.value + 15 ) & ~ 15;
	memEnd = buf.byteLength;
	freeP = [ heapBase ];
	freeS = [ memEnd - heapBase ];
	dirtyTop = heapBase;

}

instantiate();

function grow( size ) {

	if ( GEOM_ARENA ) return false;

	const want = Math.max( size + 65536, memEnd >>> 1 );
	const pages = Math.min( Math.ceil( want / 65536 ), ( MAX_BYTES - memEnd ) >>> 16 );
	if ( pages * 65536 < size ) return false;

	try {

		memory.grow( pages );

	} catch ( e ) {

		return false;

	}

	views();
	release( memEnd, pages * 65536 );
	memEnd = buf.byteLength;
	return true;

}

function alloc( size ) {

	size = size < 16 ? 16 : Math.ceil( size / 16 ) * 16; // no bitwise ops: sizes and addresses pass 2^31

	for ( let pass = 0; pass < 2; pass ++ ) {

		for ( let i = 0, l = freeP.length; i < l; i ++ ) {

			const s = freeS[ i ];

			if ( s >= size ) {

				const p = freeP[ i ];

				if ( s === size ) {

					freeP.splice( i, 1 );
					freeS.splice( i, 1 );

				} else {

					freeP[ i ] = p + size;
					freeS[ i ] = s - size;

				}

				return p;

			}

		}

		if ( pass === 1 || grow( size ) === false ) return 0;

	}

	return 0;

}

function release( p, size ) {

	size = size < 16 ? 16 : Math.ceil( size / 16 ) * 16; // no bitwise ops: sizes and addresses pass 2^31

	// binary search for the first free block after p
	let lo = 0, hi = freeP.length;

	while ( lo < hi ) {

		const mid = ( lo + hi ) >>> 1;
		if ( freeP[ mid ] < p ) lo = mid + 1; else hi = mid;

	}

	const joinsPrev = lo > 0 && freeP[ lo - 1 ] + freeS[ lo - 1 ] === p;
	const joinsNext = lo < freeP.length && p + size === freeP[ lo ];

	if ( joinsPrev && joinsNext ) {

		freeS[ lo - 1 ] += size + freeS[ lo ];
		freeP.splice( lo, 1 );
		freeS.splice( lo, 1 );

	} else if ( joinsPrev ) {

		freeS[ lo - 1 ] += size;

	} else if ( joinsNext ) {

		freeP[ lo ] = p;
		freeS[ lo ] += size;

	} else {

		freeP.splice( lo, 0, p );
		freeS.splice( lo, 0, size );

	}

}

// ---- transient (per operation) allocations ------------------------------------------------------

const tP = [], tS = [];
let failed = false;

function talloc( size ) {

	const p = alloc( size );
	if ( p === 0 ) { failed = true; return 0; }
	if ( p + size > dirtyTop ) dirtyTop = p + size;
	tP.push( p );
	tS.push( size );
	return p;

}

// Starts an operation. Anything still held is from an operation that threw part-way: drop it.
function begin() {

	if ( tP.length > 0 || failed ) end();
	gOpen = false;

}

function end() {

	for ( let i = tP.length - 1; i >= 0; i -- ) release( tP[ i ], tS[ i ] );
	tP.length = 0;
	tS.length = 0;
	failed = false;

	// copy mode holds nothing between operations, so a big operation's scratch can be handed back
	// (wasm memory cannot shrink; a fresh instance can)
	if ( GEOM_ARENA === false && memEnd > KEEP_BYTES && memEnd > 32 * 65536 ) {

		instantiate();
		geomStats.resets ++;

	}

}

// Addresses are plain non-negative numbers and can exceed 2^31: index typed arrays with `>>>`,
// never `>>`, and read u32 results from the kernel with `>>> 0`.

// Returns the wasm address of `array`'s bytes: its own address when it lives in the arena,
// otherwise a scratch copy.
function stage( array ) {

	if ( array.buffer === buf ) return array.byteOffset;

	const n = array.byteLength;
	const p = talloc( n );
	if ( p === 0 ) return 0;
	U8.set( new Uint8Array( array.buffer, array.byteOffset, n ), p );
	geomStats.copiedIn += n;
	return p;

}

// Like stage() for an array the kernel only writes.
function stageOut( array ) {

	if ( array.buffer === buf ) return array.byteOffset;
	return talloc( array.byteLength );

}

function unstage( array, p ) {

	if ( array.buffer === buf ) return;

	const n = array.byteLength;
	new Uint8Array( array.buffer, array.byteOffset, n ).set( U8.subarray( p, p + n ) );
	geomStats.copiedOut += n;

}

// ---- arena --------------------------------------------------------------------------------------

const registry = GEOM_ARENA ? new FinalizationRegistry( h => release( h.p, h.s ) ) : null;

function arenaAlloc( Ctor, length ) {

	const bytes = length * Ctor.BYTES_PER_ELEMENT;
	const p = alloc( bytes );
	if ( p === 0 ) return null;
	if ( p + bytes > dirtyTop ) dirtyTop = p + bytes;
	const array = new Ctor( buf, p, length );
	registry.register( array, { p, s: bytes } );
	return array;

}

/**
 * `new Ctor( arg )` for the typed arrays three creates itself. In arena mode the array is
 * allocated in wasm memory, so later operations on it need no copy. `arg` is a length or an
 * array-like, as for a typed array constructor.
 */
export function geomTyped( Ctor, arg ) {

	if ( GEOM_ARENA === false || arg === undefined || arg === null ) return new Ctor( arg );

	if ( typeof arg === 'number' ) {

		if ( ! ( arg >= 0 ) || arg !== Math.floor( arg ) ) return new Ctor( arg );
		const dirty = dirtyTop;
		const array = arenaAlloc( Ctor, arg );
		if ( array === null ) return new Ctor( arg );
		const p = array.byteOffset, e = p + array.byteLength;
		if ( p < dirty ) U8.fill( 0, p, Math.min( e, dirty ) ); // recycled memory; above `dirty` it is still zero
		return array;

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

let BAp = null; // BufferAttribute.prototype, set by BufferAttribute.js (avoids an import cycle)

export function geomBind( bufferAttributePrototype ) {

	BAp = bufferAttributePrototype;

}

function validCount( a ) {

	const count = a.count, itemSize = a.itemSize;
	return count === Math.floor( count ) && itemSize === Math.floor( itemSize ) && itemSize > 0 && count >= 0 && count * itemSize <= a.array.length;

}

// a non-interleaved, non-normalized Float32 attribute whose accessors are three's own
function f32Attribute( a, minItemSize ) {

	return a !== undefined && a !== null && a.isBufferAttribute === true && a.normalized === false &&
		a.array !== null && a.array !== undefined && a.array.constructor === Float32Array && a.itemSize >= minItemSize &&
		a.getX === BAp.getX && a.getY === BAp.getY && a.getZ === BAp.getZ &&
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

	if ( a === undefined || a === null || a.isBufferAttribute !== true || a.normalized !== false || a.itemSize !== 1 || a.getX !== BAp.getX ) return 0;
	const c = a.array.constructor;
	const kind = c === Uint16Array ? 2 : ( c === Uint32Array ? 4 : 0 );
	if ( kind === 0 || validCount( a ) === false ) return 0;
	return kind;

}

// ---- bounds -------------------------------------------------------------------------------------

/** Box3.setFromBufferAttribute */
export function geomBox( box, attribute ) {

	if ( f32Attribute( attribute, 3 ) === false || attribute.count < MIN.bounds ) return false;

	begin();
	const p = stage( attribute.array ), out = talloc( 80 );

	if ( failed ) { end(); return false; }

	ex.geom_bounds( p, attribute.count, attribute.itemSize, 0, 0, 0, 0, out );
	geomStats.crossings ++;

	const o = out >>> 3, min = box.min, max = box.max;
	min.x = F64[ o ]; min.y = F64[ o + 1 ]; min.z = F64[ o + 2 ];
	max.x = F64[ o + 3 ]; max.y = F64[ o + 4 ]; max.z = F64[ o + 5 ];

	end();
	return true;

}

/** BufferGeometry.computeBoundingSphere: centre and radius, morph targets included. */
export function geomSphere( sphere, position, morphs, relative ) {

	if ( f32Attribute( position, 3 ) === false || position.count < MIN.bounds ) return false;

	const nmorph = morphs ? morphs.length : 0;

	for ( let i = 0; i < nmorph; i ++ ) {

		const m = morphs[ i ];
		if ( f32Attribute( m, 3 ) === false ) return false;
		if ( relative && m.count > position.count ) return false; // stock reads past the end of position

	}

	begin();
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

	ex.geom_bounds( p, position.count, position.itemSize, table, nmorph, relative ? 1 : 0, 1, out );
	geomStats.crossings ++;

	const o = out >>> 3, center = sphere.center;
	center.x = F64[ o + 6 ]; center.y = F64[ o + 7 ]; center.z = F64[ o + 8 ];
	sphere.radius = F64[ o + 9 ];

	end();
	return true;

}

// ---- normals ------------------------------------------------------------------------------------

/**
 * BufferGeometry.computeVertexNormals: the accumulation loop and, when `normalize` is set, the
 * normalizeNormals() pass, in one call. `normal` has the same count as `position`.
 */
export function geomNormals( index, position, normal, normalize ) {

	if ( f32Attribute( position, 3 ) === false || f32Attribute( normal, 3 ) === false || normal.itemSize !== 3 ) return false;

	const nv = position.count;
	if ( nv < MIN.normals || normal.count !== nv || overlap( position.array, normal.array ) ) return false;

	let kind = 0, ni = 0;

	if ( index ) {

		kind = indexKind( index );
		ni = index.count;
		if ( kind === 0 || ni % 3 !== 0 || overlap( index.array, normal.array ) ) return false;

	} else if ( nv % 3 !== 0 ) return false;

	begin();
	const pp = stage( position.array );
	const ip = kind !== 0 ? stage( index.array ) : 0;
	const np = stageOut( normal.array );

	if ( failed ) { end(); return false; }

	const status = ex.geom_normals( pp, nv, position.itemSize, ip, ni, kind, np, normalize ? 1 : 0 );
	geomStats.crossings ++;

	if ( status === 0 ) unstage( normal.array, np );

	end();
	return status === 0;

}

/** BufferGeometry.normalizeNormals */
export function geomNormalize( normal ) {

	if ( f32Attribute( normal, 3 ) === false || normal.count < MIN.apply ) return false;

	begin();
	const p = stage( normal.array );
	if ( failed ) { end(); return false; }

	ex.geom_normalize( p, normal.count, normal.itemSize );
	geomStats.crossings ++;

	unstage( normal.array, p );
	end();
	return true;

}

// ---- attribute transforms -----------------------------------------------------------------------

export const APPLY_M4 = 0, APPLY_M3 = 1, APPLY_NORMAL = 2, APPLY_DIR = 3;

/** BufferAttribute.applyMatrix4 / applyMatrix3 / applyNormalMatrix / transformDirection */
export function geomApply( attribute, op, m ) {

	const itemSize = attribute.itemSize;
	const v2 = op === APPLY_M3 && itemSize === 2;

	if ( op === APPLY_M3 && itemSize !== 2 && itemSize !== 3 ) return false;
	if ( f32Attribute( attribute, v2 ? 2 : 3 ) === false || attribute.count < MIN.apply ) return false;

	const e = m.elements, n = ( op === APPLY_M4 || op === APPLY_DIR ) ? 16 : 9;
	if ( e === undefined || e === null ) return false;

	begin();
	const mp = talloc( 128 );
	if ( failed ) { end(); return false; }
	for ( let i = 0, o = mp >>> 3; i < n; i ++ ) F64[ o + i ] = e[ i ];

	const p = stage( attribute.array );
	if ( failed ) { end(); return false; }

	const count = attribute.count;

	if ( op === APPLY_M4 ) ex.geom_apply_m4( p, count, itemSize, mp );
	else if ( op === APPLY_DIR ) ex.geom_transform_dir( p, count, itemSize, mp );
	else if ( v2 ) ex.geom_apply_m3_v2( p, count, mp );
	else ex.geom_apply_m3( p, count, itemSize, mp, op === APPLY_NORMAL ? 1 : 0 );

	geomStats.crossings ++;

	unstage( attribute.array, p );
	end();
	return true;

}

// ---- tangents -----------------------------------------------------------------------------------

/** BufferGeometry.computeTangents: both loops. `tangent` has the same count as `position`. */
export function geomTangents( index, position, normal, uv, tangent, groups ) {

	const kind = indexKind( index );

	if ( kind === 0 || f32Attribute( position, 3 ) === false || f32Attribute( normal, 3 ) === false ||
		f32Attribute( uv, 2 ) === false || f32Attribute( tangent, 4 ) === false || tangent.itemSize !== 4 ) return false;

	const nv = position.count, ni = index.count;

	if ( nv < MIN.tangents || tangent.count !== nv || normal.count < nv || uv.count < nv ) return false;
	if ( overlap( tangent.array, position.array ) || overlap( tangent.array, normal.array ) || overlap( tangent.array, uv.array ) || overlap( tangent.array, index.array ) ) return false;

	const ng = groups.length;

	for ( let i = 0; i < ng; i ++ ) {

		const start = groups[ i ].start, count = groups[ i ].count;

		if ( ! ( start >= 0 && count >= 0 ) || start !== Math.floor( start ) || count !== Math.floor( count ) ) return false;
		if ( start + Math.ceil( count / 3 ) * 3 > ni ) return false; // stock would read past the index

	}

	begin();
	const pp = stage( position.array ), np = stage( normal.array ), up = stage( uv.array ), ip = stage( index.array );
	const tp = stage( tangent.array ); // vertices no triangle uses keep their old tangent
	const gp = talloc( ng * 8 ), scratch = talloc( nv * 48 ), used = talloc( nv );

	if ( failed ) { end(); return false; }

	for ( let i = 0, o = gp >>> 2; i < ng; i ++ ) {

		U32[ o + i * 2 ] = groups[ i ].start;
		U32[ o + i * 2 + 1 ] = groups[ i ].count;

	}

	const status = ex.geom_tangents( pp, position.itemSize, np, normal.itemSize, up, uv.itemSize, nv, ip, ni, kind, gp, ng, scratch, used, tp );
	geomStats.crossings ++;

	if ( status === 0 ) unstage( tangent.array, tp );

	end();
	return status === 0;

}

// ---- gather: toNonIndexed, remapAttribute -------------------------------------------------------

const GATHER_TYPES = new Set( [ Float32Array, Float64Array, Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array ] );
if ( typeof Float16Array !== 'undefined' ) GATHER_TYPES.add( Float16Array );
if ( typeof BigInt64Array !== 'undefined' ) GATHER_TYPES.add( BigInt64Array ).add( BigUint64Array );

let gIndex = 0, gKind = 0, gCount = 0, gMax = - 1, gOpen = false;

/**
 * Opens a gather over `indices` (Uint16Array / Uint32Array). Returns false if not handled.
 * Follow with geomGather() per array and geomGatherEnd().
 */
export function geomGatherBegin( indices ) {

	const c = indices.constructor;
	gKind = c === Uint16Array ? 2 : ( c === Uint32Array ? 4 : 0 );
	if ( gKind === 0 || indices.length < MIN.gather ) return false;

	begin();
	gCount = indices.length;
	gIndex = stage( indices );

	if ( failed ) { end(); return false; }

	gMax = gCount > 0 ? ex.geom_index_max( gIndex, gKind, gCount ) >>> 0 : - 1;
	geomStats.crossings ++;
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

	const mark = tP.length;
	const src = stage( array );
	const dst = outAlloc( Ctor, n ), arenaArray = _out;

	if ( src === 0 || dst === 0 ) {

		// out of memory for this array only: let stock handle it, keep the gather open
		while ( tP.length > mark ) release( tP.pop(), tS.pop() );
		failed = false;
		return null;

	}

	ex.geom_gather( src, item, gIndex, gKind, gCount, dst );
	geomStats.crossings ++;

	const result = outTake( Ctor, dst, n, arenaArray );
	while ( tP.length > mark ) release( tP.pop(), tS.pop() );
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
export function geomMergeIndex( geometries ) {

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

	begin();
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

	const max = ex.geom_merge_index( p, table, ng ) >>> 0;
	geomStats.crossings ++;

	return indexResult( p, total, max );

}

/**
 * BufferGeometryUtils.toTrianglesDrawMode, the index expansion. `index` may be null (0..count-1).
 * `fan` selects TriangleFanDrawMode, otherwise strip. Returns { array, needsUint32 } or null.
 */
export function geomTriMode( index, count, fan ) {

	let kind = 4, ip = 0;

	if ( count !== Math.floor( count ) || count < 3 || count < MIN.triMode ) return null;
	if ( index !== null && ( indexKind( index ) === 0 || index.count !== count ) ) return null;

	begin();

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

	const max = ex.geom_tri_mode( ip, kind, count, fan ? 1 : 2, out ) >>> 0;
	geomStats.crossings ++;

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
export function geomMergeVertices( geometry, hashMultiplier, hashAdditive ) {

	const indices = geometry.index;
	const positions = geometry.attributes.position;
	if ( positions === undefined ) return null;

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
			a.getX !== BAp.getX || a.getY !== BAp.getY || a.getZ !== BAp.getZ || a.getW !== BAp.getW ||
			a.itemSize > 4 || validCount( a ) === false ) return null;

		components += a.itemSize;
		if ( a.count < minCount ) minCount = a.count;

	}

	if ( names.length === 0 || components > 64 ) return null;
	if ( kind === 0 && minCount < vertexCount ) return null; // stock hashes undefined

	let cap = 16;
	while ( cap < vertexCount * 2 ) cap *= 2;

	begin();
	const desc = talloc( names.length * 12 );
	const ip = kind !== 0 ? stage( indices.array ) : 0;

	if ( failed ) { end(); return null; }

	if ( kind !== 0 && vertexCount > 0 ) {

		const max = ex.geom_index_max( ip, kind, vertexCount ) >>> 0;
		geomStats.crossings ++;
		if ( max >= minCount ) { end(); return null; } // stock hashes undefined

	}

	for ( let j = 0; j < names.length && ! failed; j ++ ) {

		const a = geometry.attributes[ names[ j ] ], d = ( desc >>> 2 ) + j * 3;
		const p = stage( a.array );
		U32[ d ] = p; U32[ d + 1 ] = a.itemSize; U32[ d + 2 ] = NUM_TYPE.get( a.array.constructor );

	}

	const table = talloc( cap * 4 ), hashes = talloc( vertexCount * 4 ), newIdx = talloc( vertexCount * 4 ), srcIdx = talloc( vertexCount * 4 );

	if ( failed ) { end(); return null; }

	const unique = ex.geom_merge_vertices( desc, names.length, ip, kind, vertexCount, hashMultiplier, hashAdditive, table, cap, hashes, newIdx, srcIdx ) >>> 0;
	geomStats.crossings ++;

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

	begin();
	oKind = nv - 1 >= 65535 ? 4 : 2; // what BufferGeometry.setIndex( Array ) decides: every vertex is referenced
	oPos = outAlloc( Float32Array, nv * 3 ); aPos = _out;
	oNor = outAlloc( Float32Array, nv * 3 ); aNor = _out;
	oUv = outAlloc( Float32Array, nv * 2 ); aUv = _out;
	oIdx = outAlloc( oKind === 4 ? Uint32Array : Uint16Array, ni ); aIdx = _out;
	if ( failed ) { end(); return false; }
	return true;

}

function genEnd( nv, ni ) {

	geomStats.crossings ++;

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
export function geomPlane( width, height, gridX, gridY ) {

	if ( typeof width !== 'number' || typeof height !== 'number' || ! segments( gridX ) || ! segments( gridY ) ) return null;

	const nv = ( gridX + 1 ) * ( gridY + 1 ), ni = gridX * gridY * 6;
	if ( nv < MIN.generate || nv > MAX_GENERATED || genBegin( nv, ni ) === false ) return null;

	ex.geom_gen_plane( width, height, gridX, gridY, oPos, oNor, oUv, oIdx, oKind );
	return genEnd( nv, ni );

}

/** BoxGeometry buffers; segment counts already floored. */
export function geomBoxBuffers( width, height, depth, ws, hs, ds ) {

	if ( typeof width !== 'number' || typeof height !== 'number' || typeof depth !== 'number' || ! segments( ws ) || ! segments( hs ) || ! segments( ds ) ) return null;

	const nv = 2 * ( ( ds + 1 ) * ( hs + 1 ) + ( ws + 1 ) * ( ds + 1 ) + ( ws + 1 ) * ( hs + 1 ) );
	const ni = 12 * ( ds * hs + ws * ds + ws * hs );
	if ( nv < MIN.generate || nv > MAX_GENERATED || genBegin( nv, ni ) === false ) return null;

	ex.geom_gen_box( width, height, depth, ws, hs, ds, oPos, oNor, oUv, oIdx, oKind );
	return genEnd( nv, ni );

}

/** SphereGeometry buffers; segment counts already clamped and floored. */
export function geomSphereBuffers( radius, ws, hs, phiStart, phiLength, thetaStart, thetaLength ) {

	if ( typeof radius !== 'number' || typeof phiStart !== 'number' || typeof phiLength !== 'number' || typeof thetaStart !== 'number' || typeof thetaLength !== 'number' ||
		! segments( ws ) || ! segments( hs ) ) return null;

	const thetaEnd = Math.min( thetaStart + thetaLength, Math.PI );
	const top = thetaStart > 0, bottom = thetaEnd < Math.PI;
	const nv = ( ws + 1 ) * ( hs + 1 );
	const ni = 3 * ws * ( ( hs - 1 ) * 2 + ( top ? 1 : 0 ) + ( bottom ? 1 : 0 ) ); // hs >= 2
	if ( hs < 2 || nv < MIN.generate || nv > MAX_GENERATED || genBegin( nv, ni ) === false ) return null;

	const rows = talloc( ( hs + 1 ) * 32 ), cols = talloc( ( ws + 1 ) * 24 );
	if ( failed ) { end(); return null; }

	// the trigonometry, exactly as three writes it, once per row and once per column
	for ( let iy = 0, o = rows >>> 3; iy <= hs; iy ++, o += 4 ) {

		const v = iy / hs;
		const theta = thetaStart + v * thetaLength;
		const y = radius * Math.cos( theta );

		let uOffset = 0;
		if ( iy === 0 && thetaStart === 0 ) uOffset = 0.5 / ws;
		else if ( iy === hs && thetaEnd === Math.PI ) uOffset = - 0.5 / ws;

		F64[ o ] = y; F64[ o + 1 ] = Math.sqrt( radius * radius - y * y ); F64[ o + 2 ] = uOffset; F64[ o + 3 ] = 1 - v;

	}

	for ( let ix = 0, o = cols >>> 3; ix <= ws; ix ++, o += 3 ) {

		const u = ix / ws;
		const phi = phiStart + u * phiLength;
		F64[ o ] = Math.cos( phi ); F64[ o + 1 ] = Math.sin( phi ); F64[ o + 2 ] = u;

	}

	ex.geom_gen_sphere( rows, cols, ws, hs, top ? 1 : 0, bottom ? 1 : 0, oPos, oNor, oUv, oIdx, oKind );
	return genEnd( nv, ni );

}

// ---- addons and tests ---------------------------------------------------------------------------

// examples/jsm addons import from 'three' and cannot reach this module without a new public
// export, so the organ is published under a registered symbol instead.
globalThis[ Symbol.for( '3rs.geom' ) ] = {
	on: geomOn, typed: geomTyped, stats: geomStats, MIN, arena: GEOM_ARENA,
	gatherBegin: geomGatherBegin, gather: geomGather, gatherEnd: geomGatherEnd,
	mergeIndex: geomMergeIndex, triMode: geomTriMode, mergeVertices: geomMergeVertices, end: geomEnd,
	_memory: () => memory, _free: () => ( { blocks: freeP.length, bytes: freeS.reduce( ( a, b ) => a + b, 0 ), total: memEnd - heapBase } )
};
