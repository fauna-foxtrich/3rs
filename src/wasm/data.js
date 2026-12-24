// 3rs organ `data`: the loops over whole arrays that organ `geom` leaves to JavaScript: attributes that are interleaved,
// normalized, half floats or of another kind than Float32, line distances, wireframe indices, morph target textures.
// Rust: 3rs/kernel/src/data.rs, a module of its own (data.wasm) that nothing asks for before the first such operation on
// ASK elements. Scratch memory is geom.js's.
//
// This file is in every bundle that has a BufferAttribute, so it only gathers: it checks that the code three's loop would
// call is three's own, copies the arrays in, hands their descriptions to the kernel and copies the result back. Whether a
// layout makes sense, what may be written while what is read, and all arithmetic is decided in Rust (data_run).
// Everything here returns false when three's own loop must run; nothing that loop does not overwrite has then been changed.
// What a caller gets is an ordinary array. Nothing is kept between calls.
//
// User code: every method of the attribute that begins with get, set or _, and every method of Vector2, Vector3 and (for
// bounds) Box3 must be the one three loaded with; a subclass override, a method set on the instance and a patched
// prototype all mean stock. Operations of geom and of this organ exclude each other (geom.js, once): what user code
// starts from inside one is three's.
//
// Switches: __3RS.off = true | [ 'data', ... ] (read at call time); __3RS.alwaysWasm = true (read at load: no minimum sizes).

import { slab, organOff } from './slab.js';
import { DATA_WASM } from './data.wasm.js';
import { once, begin, end, talloc, stage, unstage, failed, fresh, geomStats } from './geom.js';
import { methods, own, same } from './getters.js';
import { Vector2 } from '../math/Vector2.js';
import { Vector3 } from '../math/Vector3.js';

const ALWAYS = /*@__PURE__*/ ( () => ( globalThis.__3RS || {} ).alwaysWasm === true )();
const ASK = 1000; // elements: three needs about 0.1 ms for so many

/** Escape-hatch coverage (3rs/gate/README.md): whole operations done here / handed to stock. */
export const coverage = { handled: 0, declined: 0 };
function tally( r ) { if ( r === false ) coverage.declined ++; else coverage.handled ++; return r; }

const V2 = /*@__PURE__*/ ( () => methods( Vector2 ) )(), V3 = /*@__PURE__*/ ( () => methods( Vector3 ) )();
const vectors = () => same( Vector2.prototype, V2 ) && same( Vector3.prototype, V3 );

// data_run's operations; 0 .. 3 are geom.js's APPLY_*
const NORMALIZE = 4, BOX = 5, SPHERE = 6, NORMALS = 7, TANGENTS = 8, LINE = 9, PICK = 10, MORPH = 11, WIRE = 12;

const TYPES = /*@__PURE__*/ 'Float32Array Float64Array Int8Array Uint8Array Uint8ClampedArray Int16Array Uint16Array Int32Array Uint32Array'.split( ' ' );

/** An array and how to read it: type, stride, offset, count, scale (of a normalized attribute), as the kernel wants them. */
function lane( array, type = TYPES.indexOf( array[ Symbol.toStringTag ] ), stride = 1, offset = 0, count = array.length, scale = 0 ) {

	return { array, d: [ type, stride, offset, count, scale, array.length ] };

}

// The lane of an attribute whose accessors are three's; null if they are not, or if the array has more than `row` bytes an
// element (it goes through scratch whole, and copying a wide row costs more than the loop saves).
function read( a, row = 48 ) {

	if ( ! a ) return null;
	const half = a.isFloat16BufferAttribute === true, data = a.isInterleavedBufferAttribute === true ? a.data : null, array = data !== null ? data.array : a.array;
	const type = array ? TYPES.indexOf( array[ Symbol.toStringTag ] ) : - 1;
	if ( type < 0 || ! ( array.byteLength <= a.count * ( ALWAYS ? Infinity : row ) ) || same( a, data !== null ? own.interleaved : own.plain, half ? own.half : null ) === false ) return null;
	return lane( array, half ? ( type === 6 ? 9 : - 1 ) : type, data !== null ? data.stride : a.itemSize, data !== null ? a.offset : 0, a.count, a.normalized ? ( half ? 65535 : a._normalizationScale || ( type > 0 ? NaN : 0 ) ) : 0 );

}

function big( n, min ) { return n >= ( ALWAYS ? 0 : min ); }

// A plain Float32 attribute is geom's, or three's.
function odd( a, min ) { return big( a.count, min ) && ( a.isInterleavedBufferAttribute === true || a.normalized || ! ( a.array instanceof Float32Array ) ) && vectors(); }

// Runs `op` over the lanes of `list`, of which number `w` is written in place (-1: none), with the numbers `extra` and
// `bytes` of scratch. true, or with `Ctor` what the kernel left in that scratch.
function run( op, list, w, extra, bytes = 0, Ctor ) {

	if ( list.includes( null ) || organOff( 'data' ) || ( _k === null && big( list[ 0 ].d[ 3 ], ASK ) === false ) || slab.organReady( 'data', DATA_WASM ) === false ) return false;
	const W = list[ w ];
	if ( W !== undefined && list.some( l => l.array !== W.array && l.array.buffer === W.array.buffer ) ) return false; // they may share bytes

	begin();
	const at = talloc( list.length * 56 + extra.length * 8 ), out = talloc( bytes );
	const p = list.map( l => l.array ).map( ( a, i, all ) => all.indexOf( a ) < i ? 0 : stage( a ) );
	let r = false;

	if ( failed === false ) {

		list.forEach( ( l, i ) => slab.F64.set( [ p[ list.findIndex( m => m.array === l.array ) ], ...l.d ], at / 8 + i * 7 ) );
		slab.F64.set( extra, at / 8 + list.length * 7 );
		if ( _k === null ) _k = slab.loadOrgan( 'data', DATA_WASM );
		geomStats.crossings ++; slab.crossings ++;
		r = _k.data_run( op, at, list.length, extra.length, out ) === 0;
		if ( r && W !== undefined ) unstage( W.array, p[ list.findIndex( m => m.array === W.array ) ] );
		if ( r && Ctor !== undefined ) r = new Ctor( slab.buffer.slice( out, out + bytes ) );

	}

	end();
	return r;

}

let _k = null;

/** applyMatrix4 / applyMatrix3 / applyNormalMatrix / transformDirection, `op` as geom.js's APPLY_*. */
export const dataApply = /*@__PURE__*/ once( ( a, op, m ) => odd( a, 512 ) && ( op !== 1 || a.itemSize === 3 ) && run( op, [ read( a, 32 ) ], 0, m.elements ), false, tally );

/** BufferGeometry.normalizeNormals */
export const dataNormalize = /*@__PURE__*/ once( a => odd( a, 4096 ) && run( NORMALIZE, [ read( a, 32 ) ], 0, [] ), false, tally );

/** Box3.setFromBufferAttribute. `kit`: Box3's methods as loaded. */
export const dataBox = /*@__PURE__*/ once( ( a, box, kit ) => {

	const { min, max } = box;
	const r = odd( a, 256 ) && same( box, kit ) && same( min, V3 ) && same( max, V3 ) && run( BOX, [ read( a ) ], - 1, [], 48, Float64Array );
	if ( r === false ) return false;
	min.x = r[ 0 ]; min.y = r[ 1 ]; min.z = r[ 2 ]; max.x = r[ 3 ]; max.y = r[ 4 ]; max.z = r[ 5 ];
	return true;

}, false, tally );

/** BufferGeometry.computeBoundingSphere: centre and radius, morph targets included. `box`: one of three's, to see its methods. */
export const dataSphere = /*@__PURE__*/ once( ( a, sphere, morphs, relative, box, kit ) => {

	const c = sphere.center;
	const r = odd( a, 256 ) && same( box, kit ) && same( c, V3 ) && run( SPHERE, [ a, ...( morphs || [] ) ].map( m => read( m ) ), - 1, [ relative ? 1 : 0 ], 32, Float64Array );
	if ( r === false ) return false;
	c.x = r[ 0 ]; c.y = r[ 1 ]; c.z = r[ 2 ];
	sphere.radius = r[ 3 ];
	return true;

}, false, tally );

/** BufferGeometry.computeVertexNormals; with `normalize`, normalizeNormals() too. */
export const dataNormals = /*@__PURE__*/ once( ( a, index, normal, normalize ) => {

	if ( odd( a, 64 ) === false ) return false;
	const list = [ read( a, 144 ), read( normal, 144 ) ];
	if ( index ) list.push( read( index ) );
	return run( NORMALS, list, 1, [ normalize ? 1 : 0 ], a.count * 24 + 8 + ( index ? index.count * 4 : 0 ) );

}, false, tally );

/** BufferGeometry.computeTangents: both loops. */
export const dataTangents = /*@__PURE__*/ once( ( a, index, normal, uv, tangent, groups ) => odd( a, 64 ) &&
	run( TANGENTS, [ ...[ a, normal, uv, tangent ].map( b => read( b, 144 ) ), read( index ) ], 3, groups.length === 0 ? [ 0, index.count ] : groups.flatMap( g => [ g.start, g.count ] ), a.count * 113 + 8 + index.count * 4 ), false, tally );

/** computeLineDistances of Line, or of LineSegments: the distances as a new Float32Array. */
export const dataLine = /*@__PURE__*/ once( ( a, segments ) => {

	const r = big( a.count, 256 ) && vectors() && run( LINE, [ read( a ) ], - 1, [ segments ? 1 : 0 ], a.count * 4, Float32Array );
	if ( r !== false ) fresh.add( r ); // Float32BufferAttribute keeps it instead of copying
	return r;

}, false, tally );

/** The elements of an interleaved attribute, all in turn or those `indices` names, as a new array: clone() and toNonIndexed(). */
export const dataPick = /*@__PURE__*/ once( ( a, indices ) => {

	const n = indices ? indices.length : a.count;
	if ( a.isInterleavedBufferAttribute !== true || big( n, 256 ) === false ) return false;
	const list = [ read( a ) ], { array } = a.data;
	if ( indices ) list.push( lane( indices ) );
	return run( PICK, list, - 1, [ a.itemSize ], n * a.itemSize * array.BYTES_PER_ELEMENT, array.constructor );

}, false, tally );

/**
 * WebGLMorphtargets: fills `buffer` (`layer` floats per target, `row` per vertex, zeroed) from the morph targets.
 * `normals` / `colors`: arrays, or null when the geometry has none. false part-way: three fills the whole buffer again.
 */
export const dataMorph = /*@__PURE__*/ once( ( buffer, layer, row, targets, normals, colors ) => big( layer * targets.length, 8192 ) && targets.every( ( t, i ) => {

	const list = [ read( t ) ], color = colors && colors[ i ];
	if ( normals !== null ) list.push( read( normals[ i ] ) );
	if ( colors !== null ) list.push( read( color ) );
	const r = t.count * row <= layer && run( MORPH, list, - 1, [ row, normals !== null ? 1 : 0, color && color.itemSize === 4 ? 4 : 3 ], t.count * row * 4, Float32Array );
	if ( r !== false ) buffer.set( r, layer * i );
	return r !== false;

} ), false, tally );

/** WebGLGeometries: line indices of `source`'s triangles, or (null) of consecutive vertices, into the new array `out`. */
export const dataWire = /*@__PURE__*/ once( ( out, source ) => big( out.length, 1536 ) && run( WIRE, source !== null ? [ lane( out ), lane( source ) ] : [ lane( out ) ], 0, [] ), false, tally );

/** For addons, which import only the public 'three': under geomHooks.data (BufferAttribute.js). See BufferGeometryUtils.js. */
export const dataHooks = { run, lane, read, big, once, tally };
