// 3rs organ `data`: the loops over whole arrays that organ `geom` leaves to JavaScript, in the renderer (morph target
// textures, wireframe indices), in attributes geom does not read (integer, normalized, half-float, interleaved), in the
// line and skin helpers, in ImageUtils, and in a few addons (light probes, HDR and Ultra HDR images, interleaving).
// Rust: 3rs/kernel/src/data.rs, in the geom module; scratch memory and the module instance are geom.js's.
//
// Every entry point returns false / null when the kernel cannot do exactly what three's JS does, before it has changed
// anything three's JS will not overwrite; the caller then runs that JS. Copy mode only: inputs are copied into
// scratch, results copied back, and what a caller gets is always an ordinary array. Image loops go through in chunks
// that fit geom's kept scratch block, so a large image does not grow the shared memory.
//
// User code: an attribute qualifies only if the accessors three's loop would call on it are the ones three loaded with.
// A subclass override, a method set on the instance and a patched prototype all mean stock. No user code runs between
// geomBegin() and geomDone(). Nothing is kept between calls: no columns, no references to user objects.
//
// Switches: __3RS.off = true | [ 'data', ... ] (read at call time); __3RS.alwaysWasm = true (read at load: no minimum sizes).

import { slab, organOff } from './slab.js';
import { geomKernel as K, geomBegin, geomDone, geomFailed, talloc, stage, unstage, stageOut, mark, rewind, overlap, geomStats, gOpen, gIndex, gKind, gCount, gMax, fresh } from './geom.js';
import { Vector2 } from '../math/Vector2.js';
import { Vector3 } from '../math/Vector3.js';
import { Vector4 } from '../math/Vector4.js';

// Element counts below which three's JS is at least as fast (measured, 3rs/reports/data.md).
export const DATA_MIN = /*@__PURE__*/ ( () => ( globalThis.__3RS || {} ).alwaysWasm === true
	? { apply: 0, bounds: 0, normals: 0, tangents: 0, morph: 0, wire: 0, line: 0, pick: 0, image: 0 }
	: { apply: 64, bounds: 64, normals: 24, tangents: 24, morph: 64, wire: 256, line: 64, pick: 256, image: 256 } )();

/** Escape-hatch coverage (3rs/gate/README.md): whole operations done here / handed to stock. */
export const coverage = { handled: 0, declined: 0 };
function tally( r ) { if ( r === false || r === null ) coverage.declined ++; else coverage.handled ++; return r; }

export function dataOn() {

	return organOff( 'data' ) === false;

}

function crossed() {

	geomStats.crossings ++; slab.crossings ++;

}

// ---- three's own methods, as loaded ---------------------------------------------------------------

/** The class's methods as they are when three loads. BufferAttribute.js and InterleavedBufferAttribute.js take one each. */
export function dataKit( prototype ) {

	const kit = {};
	for ( const name of Object.getOwnPropertyNames( prototype ) ) {

		const d = Object.getOwnPropertyDescriptor( prototype, name );
		if ( typeof d.value === 'function' ) kit[ name ] = d.value;

	}

	return kit;

}

let kitPlain = null, kitHalf = null, kitInter = null;

/** Called by the first construction of each class: nothing of that class can reach this organ earlier. */
export function dataBind( kind, kit ) {

	if ( kind === 0 ) kitPlain = kit; else if ( kind === 1 ) kitHalf = kit; else kitInter = kit;

}

const V2 = /*@__PURE__*/ ( () => dataKit( Vector2.prototype ) )();
const V3 = /*@__PURE__*/ ( () => dataKit( Vector3.prototype ) )();
const V4 = /*@__PURE__*/ ( () => dataKit( Vector4.prototype ) )();

function own( object, kit, names ) {

	for ( let i = 0; i < names.length; i ++ ) if ( object[ names[ i ] ] !== kit[ names[ i ] ] ) return false;
	return true;

}

const NORMALIZE = [ 'fromBufferAttribute', 'normalize', 'length', 'divideScalar', 'multiplyScalar' ];
const APPLY = /*@__PURE__*/ ( () => [ // by data_apply's op
	[ 'fromBufferAttribute', 'applyMatrix4' ],
	[ 'fromBufferAttribute', 'applyMatrix3' ],
	[ ...NORMALIZE, 'applyNormalMatrix', 'applyMatrix3' ],
	[ ...NORMALIZE, 'transformDirection' ]
] )();
const NORMALS = [ 'fromBufferAttribute', 'subVectors', 'cross', 'crossVectors', 'add' ];
const TANGENTS = [ 'fromBufferAttribute', 'normalize', 'length', 'divideScalar', 'multiplyScalar', 'sub', 'copy', 'addScaledVector', 'add', 'dot', 'crossVectors' ];
const SPHERE = [ 'fromBufferAttribute', 'distanceToSquared', 'add', 'addVectors' ];
const LINE = [ 'fromBufferAttribute', 'distanceTo', 'distanceToSquared' ];

// ---- attributes -------------------------------------------------------------------------------------

const T_HALF = 9;
const TYPE = /*@__PURE__*/ ( () => new Map( [
	[ Float32Array, 0 ], [ Float64Array, 1 ], [ Int8Array, 2 ], [ Uint8Array, 3 ], [ Uint8ClampedArray, 4 ],
	[ Int16Array, 5 ], [ Uint16Array, 6 ], [ Int32Array, 7 ], [ Uint32Array, 8 ]
] ) )();

const GET = [ 'getX', 'getY', 'getZ', 'getW' ], SET = [ 'setX', 'setY', 'setZ', 'setW' ];
const PACK = [ null, null, [ 'setXY' ], [ 'setXYZ' ], [ 'setXYZW' ] ]; // the setter a loop over `nc` components calls
const COMPONENT = [ 'getComponent' ], SETCOMPONENT = [ 'setComponent' ];
const GETS = [ null, /*@__PURE__*/ GET.slice( 0, 1 ), /*@__PURE__*/ GET.slice( 0, 2 ), /*@__PURE__*/ GET.slice( 0, 3 ), GET ];
const SETS = [ null, /*@__PURE__*/ SET.slice( 0, 1 ), /*@__PURE__*/ SET.slice( 0, 2 ), /*@__PURE__*/ SET.slice( 0, 3 ), SET ];

// Describes an attribute whose first `nc` components three reads through `getters` and writes through `setters`
// (either may be null). null: not handled.
function describe( a, nc, getters, setters ) {

	if ( a === undefined || a === null ) return null;

	let kit, array, stride, offset = 0, type;

	if ( a.isInterleavedBufferAttribute === true ) {

		const data = a.data;
		if ( data === undefined || data === null ) return null;
		kit = kitInter; array = data.array; stride = data.stride; offset = a.offset;

	} else if ( a.isBufferAttribute === true ) {

		array = a.array; stride = a.itemSize;
		kit = kitHalf !== null && a.isFloat16BufferAttribute === true ? kitHalf : kitPlain;

	} else return null;

	if ( kit === null || array === undefined || array === null ) return null;
	type = TYPE.get( array.constructor );
	if ( type === undefined ) return null;

	if ( getters !== null && own( a, kit, getters ) === false ) return null;
	if ( setters !== null && own( a, kit, setters ) === false ) return null;

	const count = a.count;
	let scale = 0;

	if ( kit === kitHalf ) {

		if ( type !== 6 ) return null;
		type = T_HALF;
		if ( a.normalized ) scale = 65535; // what denormalize( x, Uint16Array ) divides by

	} else if ( a.normalized ) {

		if ( a._denormalize !== kit._denormalize || a._normalize !== kit._normalize ) return null;
		scale = a._normalizationScale;
		if ( scale === undefined && type === 0 ) scale = 0; // Float32Array: normalize() and denormalize() return the value
		else if ( ! ( scale > 0 ) || type < 2 ) return null; // three throws, or the array was swapped for another kind

	}

	if ( ! Number.isInteger( count ) || ! Number.isInteger( stride ) || ! Number.isInteger( offset ) || count < 0 || offset < 0 || stride < nc ) return null;
	if ( count > 0 && offset + ( count - 1 ) * stride + nc > array.length ) return null; // three reads undefined there

	return { array, type, stride, offset, count, scale, nc };

}

// Can `w` be written while three reads `r`, with both held as they were at the start? Yes if they share no bytes, or are
// separate lanes of one interleaved array.
function apart( w, r ) {

	if ( w.array !== r.array ) return overlap( w.array, r.array ) === false;
	return w.stride === r.stride && w.offset + w.nc <= w.stride && r.offset + r.nc <= r.stride &&
		( w.offset + w.nc <= r.offset || r.offset + r.nc <= w.offset );

}

// Writes the 24-byte Desc of data.rs. Call when every allocation is done (allocating can replace the views).
function put( at, d, base ) {

	const U = slab.U32, o = at >>> 2;
	U[ o ] = base + d.offset * d.array.BYTES_PER_ELEMENT;
	U[ o + 1 ] = d.type; U[ o + 2 ] = d.stride; U[ o + 3 ] = d.count;
	slab.F64[ ( at + 16 ) >>> 3 ] = d.scale;

}

// index attribute read through getX( i ): its first `count` values as u32 in scratch. 0 on failure.
function indexOk( a ) {

	const d = describe( a, 1, GETS[ 1 ], null );
	return d !== null && a.isInterleavedBufferAttribute !== true && d.scale === 0 && d.stride === 1 && ( d.type === 3 || d.type === 4 || d.type === 6 || d.type === 8 ) ? d : null;

}

function stageIndex( d ) {

	const p = talloc( d.count * 4 );
	if ( p === 0 ) return 0;
	slab.U32.set( d.array.length === d.count ? d.array : d.array.subarray( 0, d.count ), p >>> 2 );
	geomStats.copiedIn += d.count * 4;
	return p;

}

// A plain Float32 lane: geom's own kernel functions take a stride, and are faster than going through doubles.
function f32( d ) { return d.type === 0 && d.scale === 0; }

const CHUNK = 196608; // bytes of an attribute that go through scratch at a time: inside geom's kept block and a processor's L2 cache

// Applies data_apply's `op` to an attribute in place. `e`: the matrix elements, `ne` of them.
function inPlace( d, op, e, ne ) {

	// Half floats go in one piece: the kernel may refuse at any element, and nothing may have been written by then.
	const row = d.stride * d.array.BYTES_PER_ELEMENT;
	const rows = d.type === T_HALF || d.offset + d.nc > d.stride ? d.count : Math.min( d.count, Math.max( 1, Math.floor( CHUNK / row ) ) );
	const whole = rows === d.count;

	geomBegin();
	const at = talloc( 24 ), mp = talloc( 128 ), p = talloc( whole ? d.array.byteLength : rows * row );
	if ( geomFailed ) { geomDone(); return false; }

	const F64 = slab.F64, k = K();
	for ( let i = 0, o = mp >>> 3; i < ne; i ++ ) F64[ o + i ] = e[ i ];

	const part = { array: d.array, type: d.type, stride: d.stride, offset: d.offset, count: 0, scale: d.scale };

	for ( let i = 0; i < d.count; i += rows ) {

		const n = part.count = Math.min( rows, d.count - i ), bytes = whole ? bytesOf( d.array, 0, d.array.length ) : bytesOf( d.array, i * d.stride, n * d.stride );
		slab.U8.set( bytes, p );
		let status = 0;

		if ( f32( d ) && op < 5 ) {

			const q = p + d.offset * 4;
			if ( op === 0 ) k.geom_apply_m4( q, n, d.stride, mp );
			else if ( op === 3 ) k.geom_transform_dir( q, n, d.stride, mp );
			else if ( op === 4 ) k.geom_normalize( q, n, d.stride );
			else k.geom_apply_m3( q, n, d.stride, mp, op === 2 ? 1 : 0 );

		} else {

			put( at, part, p );
			status = k.data_apply( at, op, mp );

		}

		crossed();
		if ( status !== 0 ) { geomDone(); return false; }
		bytes.set( slab.U8.subarray( p, p + bytes.length ) );
		geomStats.copiedIn += bytes.length; geomStats.copiedOut += bytes.length;

	}

	geomDone();
	return true;

}

// ---- transforms ---------------------------------------------------------------------------------------

/** applyMatrix4 / applyMatrix3 / applyNormalMatrix / transformDirection, `op` as geom.js's APPLY_*. */
export function dataApply( attribute, op, m ) { return tally( dataApply_( attribute, op, m ) ); }
function dataApply_( attribute, op, m ) {

	if ( ! ( attribute.count >= DATA_MIN.apply ) ) return false;

	const itemSize = attribute.itemSize;
	const two = op === 1 && itemSize === 2; // applyMatrix3 treats itemSize 2 as Vector2, 3 as Vector3, and does nothing for others
	if ( op === 1 && two === false && itemSize !== 3 ) return false;

	const nc = two ? 2 : 3;
	const d = describe( attribute, nc, GETS[ nc ], PACK[ nc ] );
	if ( d === null || own( two ? Vector2.prototype : Vector3.prototype, two ? V2 : V3, APPLY[ op ] ) === false ) return false;

	const e = m.elements;
	return e !== undefined && e !== null && inPlace( d, two ? 5 : op, e, op === 0 || op === 3 ? 16 : 9 );

}

/** BufferGeometry.normalizeNormals */
export function dataNormalize( normal ) { return tally( dataNormalize_( normal ) ); }
function dataNormalize_( normal ) {

	if ( ! ( normal.count >= DATA_MIN.apply ) ) return false;
	const d = describe( normal, 3, GETS[ 3 ], PACK[ 3 ] );
	return d !== null && own( Vector3.prototype, V3, NORMALIZE ) && inPlace( d, 4, null, 0 );

}

/** SkinnedMesh.normalizeSkinWeights */
export function dataSkinWeights( weights ) { return tally( dataSkinWeights_( weights ) ); }
function dataSkinWeights_( weights ) {

	if ( ! ( weights.count >= DATA_MIN.apply ) ) return false;
	const d = describe( weights, 4, GETS[ 4 ], PACK[ 4 ] );
	return d !== null && own( Vector4.prototype, V4, [ 'fromBufferAttribute', 'manhattanLength', 'multiplyScalar', 'set' ] ) && inPlace( d, 6, null, 0 );

}

// ---- bounds ---------------------------------------------------------------------------------------------

// `list`: descriptors, the position first. Returns the address of the ten result doubles, scratch still held, or 0.
function bounds( list, relative, mode ) {

	geomBegin();
	const out = talloc( 80 ), at = talloc( list.length * 24 ), p = [];
	for ( let i = 0; i < list.length && ! geomFailed; i ++ ) p.push( stage( list[ i ].array ) );
	if ( geomFailed ) { geomDone(); return 0; }

	if ( list.every( f32 ) ) {

		// geom's morph table: address, count, stride
		for ( let i = 1, U = slab.U32, o = at >>> 2; i < list.length; i ++, o += 3 ) { U[ o ] = p[ i ] + list[ i ].offset * 4; U[ o + 1 ] = list[ i ].count; U[ o + 2 ] = list[ i ].stride; }
		K().geom_bounds( p[ 0 ] + list[ 0 ].offset * 4, list[ 0 ].count, list[ 0 ].stride, at, list.length - 1, relative ? 1 : 0, mode, out );

	} else {

		for ( let i = 0; i < list.length; i ++ ) put( at + i * 24, list[ i ], p[ i ] );
		K().data_bounds( at, list.length - 1, relative ? 1 : 0, mode, out );

	}

	crossed();
	return out;

}

function setBox( box, d ) {

	const out = bounds( [ d ], false, 0 );
	if ( out === 0 ) return false;
	const F64 = slab.F64, o = out >>> 3, min = box.min, max = box.max;
	const x = F64[ o ], y = F64[ o + 1 ], z = F64[ o + 2 ], X = F64[ o + 3 ], Y = F64[ o + 4 ], Z = F64[ o + 5 ];
	geomDone(); // before the box is written: its vectors may be the caller's
	min.x = x; min.y = y; min.z = z; max.x = X; max.y = Y; max.z = Z;
	return true;

}

/** Box3.setFromBufferAttribute */
export function dataBox( box, attribute ) { return tally( dataBox_( box, attribute ) ); }
function dataBox_( box, attribute ) {

	if ( ! ( attribute.count >= DATA_MIN.bounds ) ) return false;
	const d = describe( attribute, 3, GETS[ 3 ], null );
	return d !== null && Vector3.prototype.fromBufferAttribute === V3.fromBufferAttribute && setBox( box, d );

}

/** Box3.setFromArray, for typed arrays */
export function dataBoxArray( box, array ) { return tally( dataBoxArray_( box, array ) ); }
function dataBoxArray_( box, array ) {

	const count = array.length / 3;
	if ( ! ( count >= DATA_MIN.bounds ) || ! Number.isInteger( count ) ) return false;
	const type = TYPE.get( array.constructor );
	return type !== undefined && Vector3.prototype.fromArray === V3.fromArray && setBox( box, { array, type, stride: 3, offset: 0, count, scale: 0, nc: 3 } );

}

/** BufferGeometry.computeBoundingSphere: centre and radius, morph targets included. */
export function dataSphere( sphere, position, morphs, relative ) { return tally( dataSphere_( sphere, position, morphs, relative ) ); }
function dataSphere_( sphere, position, morphs, relative ) {

	if ( ! ( position.count >= DATA_MIN.bounds ) ) return false;
	const list = [ describe( position, 3, GETS[ 3 ], null ) ];
	if ( list[ 0 ] === null || own( Vector3.prototype, V3, SPHERE ) === false ) return false;

	for ( let i = 0, l = morphs ? morphs.length : 0; i < l; i ++ ) {

		const d = describe( morphs[ i ], 3, GETS[ 3 ], null );
		if ( d === null || ( relative && d.count > list[ 0 ].count ) ) return false; // three reads past the end of position
		list.push( d );

	}

	const out = bounds( list, relative, 1 );
	if ( out === 0 ) return false;
	const F64 = slab.F64, o = out >>> 3, center = sphere.center;
	const x = F64[ o + 6 ], y = F64[ o + 7 ], z = F64[ o + 8 ], r = F64[ o + 9 ];
	geomDone();
	center.x = x; center.y = y; center.z = z;
	sphere.radius = r;
	return true;

}

// ---- normals and tangents --------------------------------------------------------------------------------

/** BufferGeometry.computeVertexNormals; with `normalize`, normalizeNormals() too. */
export function dataNormals( index, position, normal, normalize ) { return tally( dataNormals_( index, position, normal, normalize ) ); }
function dataNormals_( index, position, normal, normalize ) {

	if ( ! ( position.count >= DATA_MIN.normals ) ) return false;
	const p = describe( position, 3, GETS[ 3 ], null ), n = describe( normal, 3, GETS[ 3 ], PACK[ 3 ] );
	if ( p === null || n === null || n.count !== p.count || apart( n, p ) === false ) return false;
	if ( own( Vector3.prototype, V3, NORMALS ) === false || ( normalize && own( Vector3.prototype, V3, NORMALIZE ) === false ) ) return false;

	let ix = null;

	if ( index ) {

		ix = indexOk( index );
		if ( ix === null || ix.count % 3 !== 0 || overlap( ix.array, n.array ) ) return false;

	} else if ( p.count % 3 !== 0 ) return false;

	geomBegin();
	const plain = f32( p ) && f32( n ) && n.stride === 3 && n.offset === 0; // geom's function writes tight normals
	const at = talloc( 48 ), scratch = plain ? 0 : talloc( p.count * 24 );
	const np = stage( n.array ), pp = p.array === n.array ? np : stage( p.array ), ip = ix !== null ? stageIndex( ix ) : 0;
	if ( geomFailed ) { geomDone(); return false; }

	put( at, p, pp ); put( at + 24, n, np );
	let status;
	if ( plain ) status = K().geom_normals( slab.U32[ at >>> 2 ], p.count, p.stride, ip, ix !== null ? ix.count : 0, ix !== null ? 4 : 0, np, normalize ? 1 : 0 );
	else status = K().data_normals( at, ip, ix !== null ? ix.count : 0, at + 24, scratch );
	crossed();
	if ( status === 0 && normalize && ! plain ) { status = K().data_apply( at + 24, 4, 0 ); crossed(); }
	if ( status === 0 ) unstage( n.array, np );
	geomDone();
	return status === 0;

}

/** BufferGeometry.computeTangents: both loops. */
export function dataTangents( index, position, normal, uv, tangent, groups ) { return tally( dataTangents_( index, position, normal, uv, tangent, groups ) ); }
function dataTangents_( index, position, normal, uv, tangent, groups ) {

	if ( ! ( position.count >= DATA_MIN.tangents ) ) return false;
	const p = describe( position, 3, GETS[ 3 ], null ), n = describe( normal, 3, GETS[ 3 ], null ), u = describe( uv, 2, GETS[ 2 ], null );
	const t = describe( tangent, 4, null, PACK[ 4 ] ), ix = indexOk( index );
	if ( p === null || n === null || u === null || t === null || ix === null || n.count < p.count || u.count < p.count || t.count !== p.count ) return false;
	if ( apart( t, p ) === false || apart( t, n ) === false || apart( t, u ) === false || overlap( t.array, ix.array ) ) return false;
	if ( own( Vector3.prototype, V3, TANGENTS ) === false || own( Vector2.prototype, V2, [ 'fromBufferAttribute', 'sub' ] ) === false ) return false;

	const pairs = [];

	for ( let i = 0; i < groups.length; i ++ ) {

		const start = groups[ i ].start, count = groups[ i ].count;
		if ( ! Number.isInteger( start ) || ! Number.isInteger( count ) || start < 0 || count < 0 || start + Math.ceil( count / 3 ) * 3 > ix.count ) return false; // three reads past the index
		pairs.push( start, count );

	}

	geomBegin();
	const at = talloc( 96 ), gp = talloc( pairs.length * 4 ), scratch = talloc( p.count * 14 * 8 ), used = talloc( p.count ), ip = stageIndex( ix );
	const list = [ p, n, u, t ], base = [];

	for ( let i = 0; i < 4 && ! geomFailed; i ++ ) {

		const j = list.findIndex( d => d.array === list[ i ].array );
		base.push( j < i ? base[ j ] : stage( list[ i ].array ) );

	}

	if ( geomFailed ) { geomDone(); return false; }

	for ( let i = 0; i < 4; i ++ ) put( at + i * 24, list[ i ], base[ i ] );
	slab.U32.set( pairs, gp >>> 2 );
	const status = K().data_tangents( at, ip, ix.count, gp, groups.length, scratch, used );
	crossed();
	if ( status === 0 ) unstage( t.array, base[ 3 ] );
	geomDone();
	return status === 0;

}

// ---- lines --------------------------------------------------------------------------------------------------

/** computeLineDistances of Line, or of LineSegments: the distances as a new Float32Array, or null. */
export function dataLine( position, segments ) { return tally( dataLine_( position, segments ) ); }
function dataLine_( position, segments ) {

	if ( position === undefined || ! ( position.count >= DATA_MIN.line ) ) return null;
	const d = describe( position, 3, GETS[ 3 ], null );
	if ( d === null || d.count === 0 || ( segments && d.count % 2 !== 0 ) || own( Vector3.prototype, V3, LINE ) === false ) return null;

	geomBegin();
	const at = talloc( 24 ), p = stage( d.array ), out = talloc( d.count * 4 );
	if ( geomFailed ) { geomDone(); return null; }

	put( at, d, p );
	K().data_line( at, segments ? 1 : 0, out );
	crossed();
	const result = new Float32Array( slab.buffer.slice( out, out + d.count * 4 ) );
	geomDone();
	fresh.add( result ); // Float32BufferAttribute keeps it instead of copying
	return result;

}

// ---- de-interleaving copies ------------------------------------------------------------------------------------

// raw copies: three reads the arrays themselves here, not the accessors
function lane( attribute ) {

	const data = attribute.data, array = data.array, itemSize = attribute.itemSize, stride = data.stride, offset = attribute.offset;
	if ( ! ArrayBuffer.isView( array ) || TYPE.has( array.constructor ) === false ) return null;
	if ( ! Number.isInteger( itemSize ) || ! Number.isInteger( stride ) || ! Number.isInteger( offset ) || itemSize < 1 || offset < 0 || stride < 1 ) return null;
	return { array, itemSize, stride, offset, bytes: array.BYTES_PER_ELEMENT };

}

/** BufferGeometry.toNonIndexed, an interleaved attribute, while geom's gather over the index is open: a new array or null. */
export function dataGather( attribute ) { return tally( dataGather_( attribute ) ); }
function dataGather_( attribute ) {

	const s = lane( attribute );
	if ( gOpen === false || s === null || gMax * s.stride + s.offset + s.itemSize > s.array.length ) return null;
	const size = gCount * s.itemSize * s.bytes;
	if ( size >= 2147483648 ) return null;

	const m = mark(), src = stage( s.array ), dst = src !== 0 ? talloc( size ) : 0;
	let result = null;

	if ( dst !== 0 ) {

		K().data_pick( src + s.offset * s.bytes, s.stride * s.bytes, s.itemSize * s.bytes, gIndex, gKind, gCount, dst );
		crossed();
		result = new s.array.constructor( slab.buffer.slice( dst, dst + size ) );

	}

	rewind( m );
	return result;

}

/** InterleavedBufferAttribute.clone() without shared data: its values as a new array, or null. */
export function dataDeinterleave( attribute ) { return tally( dataDeinterleave_( attribute ) ); }
function dataDeinterleave_( attribute ) {

	const s = lane( attribute ), n = attribute.count;
	if ( s === null || ! ( n >= DATA_MIN.pick ) || ! Number.isInteger( n ) || ( n - 1 ) * s.stride + s.offset + s.itemSize > s.array.length ) return null;

	geomBegin();
	const size = n * s.itemSize * s.bytes, src = stage( s.array ), dst = talloc( size );
	if ( geomFailed ) { geomDone(); return null; }

	K().data_pick( src + s.offset * s.bytes, s.stride * s.bytes, s.itemSize * s.bytes, 0, 0, n, dst );
	crossed();
	const result = new s.array.constructor( slab.buffer.slice( dst, dst + size ) );
	geomDone();
	return result;

}

// ---- renderer ------------------------------------------------------------------------------------------------------

/**
 * WebGLMorphtargets: fills `buffer` (`layer` floats per target, `rows` per vertex, zeroed) from the morph targets.
 * `normals` / `colors`: arrays, or null when the geometry has none.
 */
export function dataMorph( buffer, layer, rows, targets, normals, colors ) { return tally( dataMorph_( buffer, layer, rows, targets, normals, colors ) ); }
function dataMorph_( buffer, layer, rows, targets, normals, colors ) {

	const nt = targets.length;
	if ( nt === 0 || ! ( targets[ 0 ].count * nt >= DATA_MIN.morph ) || Vector4.prototype.fromBufferAttribute !== V4.fromBufferAttribute ) return false;

	const all = [];

	for ( let i = 0; i < nt; i ++ ) {

		const list = [ describe( targets[ i ], 3, GET, null ), null, null ];
		if ( list[ 0 ] === null || list[ 0 ].count * rows > layer ) return false;

		for ( let k = 1; k < 3; k ++ ) {

			const from = k === 1 ? normals : colors;
			if ( from === null ) continue;
			const a = from[ i ], d = describe( a, k === 2 && a !== undefined && a.itemSize === 4 ? 4 : 3, GET, null );
			if ( d === null || d.count < list[ 0 ].count ) return false;
			list[ k ] = d;

		}

		all.push( list );

	}

	const kinds = colors !== null ? 3 : ( normals !== null ? 2 : 1 );

	for ( let i = 0; i < nt; i ++ ) {

		// one layer at a time: scratch stays the size of one target. On failure part-way three fills the whole buffer again.
		const list = all[ i ], size = list[ 0 ].count * rows;
		if ( size === 0 ) continue;

		geomBegin();
		const at = talloc( 72 ), out = talloc( size * 4 ), p = [];
		for ( let k = 0; k < kinds && ! geomFailed; k ++ ) p.push( list[ k ] !== null ? stage( list[ k ].array ) : 0 );
		if ( geomFailed ) { geomDone(); return false; }

		for ( let k = 0; k < kinds; k ++ ) if ( list[ k ] !== null ) put( at + k * 24, list[ k ], p[ k ] ); else slab.U32[ ( at + k * 24 + 12 ) >>> 2 ] = 0;
		if ( kinds === 3 && list[ 1 ] === null ) slab.F32.fill( 0, out >>> 2, ( out >>> 2 ) + size ); // the kernel leaves the normal's place alone
		K().data_morph( at, kinds, list[ 2 ] !== null && list[ 2 ].nc === 4 ? 1 : 0, rows, out );
		crossed();
		buffer.set( slab.F32.subarray( out >>> 2, ( out >>> 2 ) + size ), layer * i );
		geomDone();

	}

	return true;

}

const WIRE_TRIS = 7000; // of 36 bytes at most: a chunk fits geom's kept scratch block

/** WebGLGeometries: line indices of `source`'s triangles, or (null) of consecutive vertices, into the new array `out`. */
export function dataWireframe( source, out ) { return tally( dataWireframe_( source, out ) ); }
function dataWireframe_( source, out ) {

	const tris = out.length / 6;
	if ( tris < DATA_MIN.wire ) return false;

	if ( source !== null ) {

		const type = TYPE.get( source.constructor );
		if ( ( type !== 3 && type !== 6 && type !== 8 ) || source.length !== tris * 3 ) return false; // three stores undefined for a missing corner

	}

	const outKind = out.BYTES_PER_ELEMENT;
	geomBegin();
	const chunk = Math.min( tris, WIRE_TRIS ), sp = source !== null ? talloc( chunk * 12 ) : 0, op = talloc( chunk * 6 * outKind );
	if ( geomFailed ) { geomDone(); return false; }

	const from = outKind === 2 ? slab.U16 : slab.U32, o = outKind === 2 ? op >>> 1 : op >>> 2;

	for ( let t = 0; t < tris; t += chunk ) {

		const n = Math.min( chunk, tris - t );
		if ( source !== null ) slab.U32.set( source.subarray( t * 3, ( t + n ) * 3 ), sp >>> 2 ); // widens
		K().data_wireframe( sp, t * 3, n, op, outKind );
		crossed();
		out.set( from.subarray( o, o + n * 6 ), t * 6 );

	}

	geomDone();
	return true;

}

// ---- images ----------------------------------------------------------------------------------------------------------

const PIXELS = 8192; // per chunk: with two inputs of 4 bytes and an output of 16 bytes a pixel it fits the kept block

function bytesOf( array, at, n ) {

	const b = array.BYTES_PER_ELEMENT;
	return new Uint8Array( array.buffer, array.byteOffset + at * b, n * b );

}

/** ImageUtils.sRGBToLinear, the loop, in place. `canvas`: the ImageData branch, whose store rounds. */
export function dataSRGB( data, canvas ) { return tally( dataSRGB_( data, canvas ) ); }
function dataSRGB_( data, canvas ) {

	const type = TYPE.get( data.constructor ), n = data.length;
	if ( type === undefined || ! ( n >= DATA_MIN.image ) || ( canvas && type !== 4 ) ) return false;

	const eight = type === 3 || type === 4;
	geomBegin();
	const chunk = Math.min( n, PIXELS * 2 ), table = talloc( 256 ), at = talloc( 24 ), p = talloc( chunk * data.BYTES_PER_ELEMENT );
	if ( geomFailed ) { geomDone(); return false; }

	if ( eight ) K().data_srgb_table( canvas ? 1 : 0, table );

	for ( let i = 0; i < n; i += chunk ) {

		const part = bytesOf( data, i, Math.min( chunk, n - i ) ), count = part.length / data.BYTES_PER_ELEMENT;
		slab.U8.set( part, p );

		if ( eight ) K().data_map8( table, p, count );
		else {

			put( at, { array: data, type, stride: 1, offset: 0, count, scale: 0 }, p );
			K().data_srgb( at );

		}

		crossed();
		part.set( slab.U8.subarray( p, p + part.length ) );

	}

	geomDone();
	return true;

}

/** DataUtils.toHalfFloat over an array (plain or typed) of numbers: a new Uint16Array, or null. */
export function dataToHalf( values ) { return tally( dataToHalf_( values ) ); }
function dataToHalf_( values ) {

	const n = values.length;
	if ( ! ( n >= DATA_MIN.image ) ) return null;
	const array = values.constructor === Float64Array ? values : new Float64Array( values );

	const out = new Uint16Array( n );
	geomBegin();
	const chunk = Math.min( n, PIXELS * 2 ), p = talloc( chunk * 8 ), o = talloc( chunk * 2 );
	if ( geomFailed ) { geomDone(); return null; }

	let status = 0;

	for ( let i = 0; i < n && status === 0; i += chunk ) {

		const count = Math.min( chunk, n - i );
		slab.U8.set( bytesOf( array, i, count ), p );
		status = K().data_to_half( p, count, o );
		crossed();
		out.set( slab.U16.subarray( o >>> 1, ( o >>> 1 ) + count ), i );

	}

	geomDone();
	return status === 0 ? out : null;

}

// RGBA pixels: `inputs` byte arrays of 4 a pixel and one output, chunk by chunk. call( pixels, output address, ...input addresses )
function pixels( inputs, out, tableBytes, prepare, call ) {

	const n = inputs[ 0 ].length / 4;
	if ( ! ( n >= DATA_MIN.image ) || ! Number.isInteger( n ) || out.length !== n * 4 ) return false;
	for ( const a of inputs ) if ( ( TYPE.get( a.constructor ) !== 3 && TYPE.get( a.constructor ) !== 4 ) || a.length !== n * 4 ) return false;

	const wide = 4 * out.BYTES_PER_ELEMENT;
	geomBegin();
	const table = talloc( tableBytes ), chunk = Math.min( n, PIXELS ), o = talloc( chunk * wide ), p = inputs.map( () => talloc( chunk * 4 ) );
	if ( geomFailed ) { geomDone(); return false; }

	prepare( table );
	let status = 0;

	for ( let i = 0; i < n && status === 0; i += chunk ) {

		const count = Math.min( chunk, n - i );
		for ( let k = 0; k < p.length; k ++ ) slab.U8.set( bytesOf( inputs[ k ], i * 4, count * 4 ), p[ k ] );
		status = call( table, count, o, p[ 0 ], p[ 1 ] );
		crossed();
		if ( status !== 1 ) { status = 0; bytesOf( out, i * 4, count * 4 ).set( slab.U8.subarray( o, o + count * wide ) ); }

	}

	geomDone();
	return status === 0;

}

/** HDRLoader: RGBE bytes into a Uint16Array of half floats or a Float32Array. */
export function dataRGBE( source, out ) { return tally( dataRGBE_( source, out ) ); }
function dataRGBE_( source, out ) {

	const half = out.constructor === Uint16Array ? 1 : 0;
	return pixels( [ source ], out, 2048, t => K().data_rgbe_table( t ), ( t, n, o, p ) => { K().data_rgbe( t, p, n, half, o ); return 0; } );

}

/** UltraHDRLoader: SDR pixels and gain map into `out` (Uint16Array of half floats or Float32Array); alpha is written as 1. */
export function dataGainMap( sdr, gain, out, min, max, invGamma, gammaOne, weight, offsetSDR, offsetHDR ) { return tally( dataGainMap_( sdr, gain, out, min, max, invGamma, gammaOne, weight, offsetSDR, offsetHDR ) ); }
function dataGainMap_( sdr, gain, out, min, max, invGamma, gammaOne, weight, offsetSDR, offsetHDR ) {

	for ( const v of [ min, max, invGamma, weight, offsetSDR, offsetHDR ] ) if ( typeof v !== 'number' ) return false;
	const half = out.constructor === Uint16Array ? 1 : 0;

	return pixels( [ sdr, gain ], out, 1280 * 8, t => {

		slab.F64.set( [ min, max, invGamma, weight ], t >>> 3 ); // the table overwrites its own parameters: the kernel reads them first
		K().data_gain_table( t, gammaOne ? 1 : 0, t );

	}, ( t, n, o, p, q ) => {

		if ( half ) slab.U16.fill( 15360, o >>> 1, ( o >>> 1 ) + n * 4 ); else slab.F32.fill( 1, o >>> 2, ( o >>> 2 ) + n * 4 );
		return K().data_gain( t, p, q, n, offsetSDR, offsetHDR, half, o );

	} );

}

/**
 * LightProbeGenerator: one cube face of RGBA pixels added to `coefficients` (nine Vector3). `kind`: 'float', 'half' or
 * 'byte', what three's loop takes the data for. flip: 0 for fromCubeTexture, else fromCubeRenderTarget's 1 or -1.
 * Returns the new total weight, or null.
 */
export function dataProbe( data, kind, width, face, flip, srgb, coefficients, totalWeight ) { return tally( dataProbe_( data, kind, width, face, flip, srgb, coefficients, totalWeight ) ); }
function dataProbe_( data, kind, width, face, flip, srgb, coefficients, totalWeight ) {

	const type = TYPE.get( data.constructor ), n = data.length / 4;
	if ( ! ( n >= DATA_MIN.image ) || ! Number.isInteger( n ) || ! Number.isInteger( width ) || width < 1 ) return null;
	if ( kind === 'float' ? type !== 0 : ( kind === 'half' ? type !== 6 : type !== 3 && type !== 4 ) ) return null;

	const bytes = data.BYTES_PER_ELEMENT;
	geomBegin();
	const chunk = Math.min( n, PIXELS ), acc = talloc( 224 ), table = talloc( 2048 ), p = talloc( chunk * 4 * bytes );
	if ( geomFailed ) { geomDone(); return null; }

	const F64 = slab.F64, o = acc >>> 3;
	F64[ o ] = totalWeight;
	for ( let j = 0; j < 9; j ++ ) { const c = coefficients[ j ]; F64[ o + 1 + j * 3 ] = c.x; F64[ o + 2 + j * 3 ] = c.y; F64[ o + 3 + j * 3 ] = c.z; }
	if ( bytes === 1 ) K().data_probe_table( srgb ? 1 : 0, table );

	for ( let i = 0; i < n; i += chunk ) {

		const count = Math.min( chunk, n - i );
		slab.U8.set( bytesOf( data, i * 4, count * 4 ), p );
		K().data_probe( p, bytes === 1 ? 3 : ( bytes === 2 ? T_HALF : 0 ), i, count, width, face, flip, srgb ? 1 : 0, table, acc );
		crossed();

	}

	for ( let j = 0; j < 9; j ++ ) { const c = coefficients[ j ]; c.x = F64[ o + 1 + j * 3 ]; c.y = F64[ o + 2 + j * 3 ]; c.z = F64[ o + 3 + j * 3 ]; }
	const total = F64[ o ];
	geomDone();
	return total;

}

// ---- attribute conversion (BufferGeometryUtils) --------------------------------------------------------------------------

/**
 * `dst.set?( start + i, src.get?( i ) )` for every element of `src` and its first `nc` components, by getX .. setW, or
 * (`component`) by getComponent / setComponent. `dst` holds an array of its own making.
 */
export function dataConvert( src, dst, start, nc, component ) { return tally( dataConvert_( src, dst, start, nc, component ) ); }
function dataConvert_( src, dst, start, nc, component ) {

	if ( ! ( src.count >= DATA_MIN.pick ) || ! ( nc >= 1 && nc <= ( component ? 16 : 4 ) ) || ! Number.isInteger( nc ) || ! Number.isInteger( start ) ) return false;
	const s = describe( src, nc, component ? COMPONENT : GETS[ nc ], null ), d = describe( dst, nc, null, component ? SETCOMPONENT : SETS[ nc ] );
	if ( s === null || d === null || start + s.count > d.count || overlap( s.array, d.array ) ) return false;
	if ( component && ( s.type === T_HALF || d.type === T_HALF ) ) return false; // getComponent reads a half float's bits

	// only the part of the destination that is written goes through scratch
	const first = d.offset + start * d.stride, last = first + ( s.count - 1 ) * d.stride + nc;
	const part = d.array.subarray( first, last );
	geomBegin();
	const at = talloc( 48 ), sp = stage( s.array ), dp = d.stride === nc ? stageOut( part ) : stage( part );
	if ( geomFailed ) { geomDone(); return false; }

	put( at, s, sp );
	put( at + 24, { array: part, type: d.type, stride: d.stride, offset: 0, count: s.count, scale: d.scale }, dp );
	const status = K().data_convert( at, at + 24, nc );
	crossed();
	if ( status === 0 ) unstage( part, dp );
	geomDone();
	return status === 0;

}

// ---- addons ---------------------------------------------------------------------------------------------------------------

// Addons import only the public 'three': they find the organ under Symbol.for( '3rs.data' ) on BufferAttribute.prototype, as geom's.
export const kData = /*@__PURE__*/ Symbol.for( '3rs.data' );
export const dataHooks = {
	on: dataOn, stats: coverage, MIN: DATA_MIN,
	convert: dataConvert, toHalf: dataToHalf, rgbe: dataRGBE, gainMap: dataGainMap, probe: dataProbe
};
