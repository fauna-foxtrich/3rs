// 3rs organ `data`: the loops over whole arrays that organ `geom` leaves to JavaScript, in the renderer (morph target
// textures, wireframe indices), in attributes geom does not read (integer, normalized, half-float, interleaved), in the
// line and skin helpers, in ImageUtils, and in BufferGeometryUtils' interleaving. (Pixel loops of the addons: examples/jsm/wasm/image.js.)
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
import { dataLink } from './datalink.js';
import { Vector2 } from '../math/Vector2.js';
import { Vector3 } from '../math/Vector3.js';
import { Vector4 } from '../math/Vector4.js';

// Element counts below which three's JS is at least as fast (measured, 3rs/reports/data.md).
export const DATA_MIN = /*@__PURE__*/ ( () => ( globalThis.__3RS || {} ).alwaysWasm === true
	? { apply: 0, normalize: 0, bounds: 0, normals: 0, tangents: 0, morph: 0, wire: 0, line: 0, clone: 0, convert: 0, image: 0, row: Infinity }
	: { apply: 512, normalize: 4096, bounds: 256, normals: 64, tangents: 64, morph: 1024, wire: 256, line: 256, clone: 128, convert: 1024, image: 4096, row: 48 } )();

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

	if ( kind === 0 ) { kitPlain = kit; dataLink.srgb = dataSRGB; } else if ( kind === 1 ) kitHalf = kit; else kitInter = kit;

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

// The array goes through scratch whole. A wide interleaved row, or an array much longer than `count`, costs more to copy
// than the loop saves: at most `times` DATA_MIN.row bytes an element. (Float32, stride 12: a gain; stride 32: a loss.)
function thin( d, times ) { return d.array.byteLength <= d.count * DATA_MIN.row * times; }

// For loops that write in place, and so copy both ways. Kinds that three converts with a plain load and store leave less to
// gain, and between 60 and 90 kB of data the two copies are dear: rows of 32 bytes for Float32, 24 for Float64, 16 for integers.
function narrow( d ) { return thin( d, d.scale > 0 || d.type === T_HALF ? 1 : ( d.type === 0 ? 2 / 3 : ( d.type === 1 ? 1 / 2 : 1 / 3 ) ) ); }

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

	if ( op === 1 && attribute.itemSize !== 3 ) return false; // two components: twice as fast in three's loop; others: applyMatrix3 does nothing

	const d = describe( attribute, 3, GETS[ 3 ], PACK[ 3 ] );
	if ( d === null || narrow( d ) === false || ( op === 1 && d.type === 1 && DATA_MIN.row !== Infinity ) || own( Vector3.prototype, V3, APPLY[ op ] ) === false ) return false;

	const e = m.elements;
	return e !== undefined && e !== null && inPlace( d, op, e, op === 0 || op === 3 ? 16 : 9 );

}

/** BufferGeometry.normalizeNormals */
export function dataNormalize( normal ) { return tally( dataNormalize_( normal ) ); }
function dataNormalize_( normal ) {

	if ( ! ( normal.count >= DATA_MIN.normalize ) ) return false; // and only Float32, half floats and normalised integers: the rest have no gain
	const d = describe( normal, 3, GETS[ 3 ], PACK[ 3 ] );
	return d !== null && ( d.scale > 0 || d.type === T_HALF || d.type === 0 || DATA_MIN.row === Infinity ) && narrow( d ) && own( Vector3.prototype, V3, NORMALIZE ) && inPlace( d, 4, null, 0 );

}

/** SkinnedMesh.normalizeSkinWeights */
export function dataSkinWeights( weights ) { return tally( dataSkinWeights_( weights ) ); }
function dataSkinWeights_( weights ) {

	if ( ! ( weights.count >= DATA_MIN.apply ) ) return false; // floats stay with three (d.type > 1): no gain at some sizes
	const d = describe( weights, 4, GETS[ 4 ], PACK[ 4 ] );
	return d !== null && d.type > 1 && narrow( d ) && own( Vector4.prototype, V4, [ 'fromBufferAttribute', 'manhattanLength', 'multiplyScalar', 'set' ] ) && inPlace( d, 6, null, 0 );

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
	return d !== null && thin( d, 1 ) && Vector3.prototype.fromBufferAttribute === V3.fromBufferAttribute && setBox( box, d );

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
	if ( list[ 0 ] === null || thin( list[ 0 ], 1 ) === false || own( Vector3.prototype, V3, SPHERE ) === false ) return false;

	for ( let i = 0, l = morphs ? morphs.length : 0; i < l; i ++ ) {

		const d = describe( morphs[ i ], 3, GETS[ 3 ], null );
		if ( d === null || thin( d, 1 ) === false || ( relative && d.count > list[ 0 ].count ) ) return false; // three reads past the end of position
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
	if ( p === null || n === null || n.count !== p.count || apart( n, p ) === false || thin( p, 3 ) === false || thin( n, 3 ) === false ) return false;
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
	for ( const d of [ p, n, u, t ] ) if ( thin( d, 3 ) === false ) return false;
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
	if ( d === null || d.count === 0 || thin( d, 1 ) === false || ( segments && d.count % 2 !== 0 ) || own( Vector3.prototype, V3, LINE ) === false ) return null;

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
	if ( size >= 2147483648 || s.array.byteLength > gCount * DATA_MIN.row ) return null;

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
	if ( s === null || ! ( n >= DATA_MIN.clone ) || ! Number.isInteger( n ) || ( n - 1 ) * s.stride + s.offset + s.itemSize > s.array.length || s.array.byteLength > n * DATA_MIN.row * 2 ) return null;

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
		if ( list[ 0 ] === null || thin( list[ 0 ], 1 ) === false || list[ 0 ].count * rows > layer ) return false;

		for ( let k = 1; k < 3; k ++ ) {

			const from = k === 1 ? normals : colors;
			if ( from === null ) continue;
			const a = from[ i ], d = describe( a, k === 2 && a !== undefined && a.itemSize === 4 ? 4 : 3, GET, null );
			if ( d === null || thin( d, 1 ) === false || d.count < list[ 0 ].count ) return false;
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

const BYTES = 131072; // per chunk, inside the kept block

function bytesOf( array, at, n ) {

	const b = array.BYTES_PER_ELEMENT;
	return new Uint8Array( array.buffer, array.byteOffset + at * b, n * b );

}

/**
 * ImageUtils.sRGBToLinear, the loop, in place, for bytes: a table of the 256 results. `canvas`: the ImageData branch,
 * whose store rounds. Other kinds stay with three: one Math.pow a value, which the kernel would have to call out for.
 */
export function dataSRGB( data, canvas ) { return dataOn() && tally( dataSRGB_( data, canvas ) ); }
function dataSRGB_( data, canvas ) {

	const n = data.length;
	if ( ( data.constructor !== Uint8ClampedArray && ( canvas || data.constructor !== Uint8Array ) ) || ! ( n >= DATA_MIN.image ) ) return false;

	geomBegin();
	const chunk = Math.min( n, BYTES ), table = talloc( 256 ), p = talloc( chunk );
	if ( geomFailed ) { geomDone(); return false; }
	K().data_srgb_table( canvas ? 1 : 0, table );

	for ( let i = 0; i < n; i += chunk ) {

		const part = bytesOf( data, i, Math.min( chunk, n - i ) );
		slab.U8.set( part, p );
		K().data_map8( table, p, part.length );
		crossed();
		part.set( slab.U8.subarray( p, p + part.length ) );

	}

	geomDone();
	return true;

}

// ---- attribute conversion (BufferGeometryUtils) --------------------------------------------------------------------------

/**
 * `dst.set?( start + i, src.get?( i ) )` for every element of `src` and its first `nc` components, by getX .. setW, or
 * (`component`) by getComponent / setComponent. `dst` holds an array of its own making.
 */
export function dataConvert( src, dst, start, nc, component ) { return tally( dataConvert_( src, dst, start, nc, component ) ); }
function dataConvert_( src, dst, start, nc, component ) {

	if ( ! ( src.count >= DATA_MIN.convert ) || ! ( nc >= 1 && nc <= ( component ? 16 : 4 ) ) || ! Number.isInteger( nc ) || ! Number.isInteger( start ) ) return false;
	const s = describe( src, nc, component ? COMPONENT : GETS[ nc ], null ), d = describe( dst, nc, null, component ? SETCOMPONENT : SETS[ nc ] );
	if ( s === null || d === null || start + s.count > d.count || overlap( s.array, d.array ) || thin( s, 1 ) === false || d.stride * d.array.BYTES_PER_ELEMENT > DATA_MIN.row ) return false;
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
	convert: dataConvert
};
