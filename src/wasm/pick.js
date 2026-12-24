// 3rs organ "picking": the ray and bounding-volume loops that the raycast organ (BVH over plain triangle meshes), geom
// (bounds of Float32 attributes) and batched (instances) hand to stock. Kernel: 3rs/kernel/src/pick.rs.
//
//   rays, in the raycast module        Line / LineSegments / LineLoop / Points.raycast: the loop over the geometry
//                                      Mesh._computeIntersections: every triangle, for morphed and skinned meshes, integer,
//                                        interleaved or non-finite positions, and geometries whose BVH is not worth building
//                                      Raycaster.intersectObject(s): the bounding-sphere gates of a tree's meshes, lines and points
//   bounds, in the geom module         Box3.expandByObject / setFromObject: vertices (precise), boxes of a whole tree (not precise)
//                                      Box3.setFromArray (typed) / setFromBufferAttribute (integers)
//                                      the radius of BufferGeometry.computeBoundingSphere, computeLineDistances
//
// Nothing is cached: each call copies what it reads into a scratch block, so results follow the live data as stock's do.
// The ray functions only pick candidates; three's own per-hit code then runs on each, in stock's order, and builds the
// record. That is only right while nobody changes the scene between two hits. Inputs through which user code could run
// there (accessor properties, overridden getters, a patched push) are looked for before the first hit and go to stock.
//
// Columns: none. No user object is referenced between calls.
//
// Switches: __3RS.off with 'picking' (all of it), 'raycast' (the ray half too), 'geom' (the bounds half too).
//           __3RS.alwaysWasm = true (read at load): no minimum sizes (tests)

import { slab, organOff, worldOf, kSlot, kForeign, kPivot, XF_WORLD, F_AUTO, HANDED_WORLD } from './slab.js';
import { geomKernel } from './geom.js';
import { raycastKernel } from './raycast.js';
import { BackSide, FrontSide } from '../constants.js';

const ALWAYS = /*@__PURE__*/ ( () => ( globalThis.__3RS || {} ).alwaysWasm === true )();

// Below these sizes stock's loop is at least as quick (measured: 3rs/reports/picking.md).
export const PICK_MIN = ALWAYS
	? { segments: 1, points: 1, triangles: 1, deformed: 1, tree: 1, boxTree: 1, vertices: 1, deformedVertices: 1, attribute: 1, array: 1, distances: 2 }
	: { segments: 128, points: 384, triangles: 512, deformed: 32, tree: 1024, boxTree: 4, vertices: 64, deformedVertices: 48, attribute: 96, array: 192, distances: 32 };

/** Escape-hatch coverage (3rs/gate/README.md): calls the kernel answered / calls it left to stock's loop (not those the hooks found too small). */
export const coverage = { handled: 0, declined: 0 };
function tally( done ) { // every entry point ends here: nothing the readers saw is kept

	if ( done ) coverage.handled ++; else coverage.declined ++;
	_position.array = _index.array = _skinIndex.array = _skinWeight.array = null;
	for ( let i = 0; i < _morphs.length; i ++ ) _morphs[ i ].array = null;
	_source.influences = _source.mesh = _source.bones = _source.inverses = null;
	return done;

}

// too small: said before anything else is looked at
function small() {

	coverage.declined ++;
	return false;

}

function crossed() {

	slab.crossings ++;

}

// ---- three's own methods, as they were when their modules loaded -----------------------------------------------
// Handed over by the first instance of each class: importing the classes here would be a cycle, and would keep them in
// every bundle. Until then the tests below say no.

let _plain = null, _interleaved = null; // [ getX, getY, getZ, getW, _denormalize ] of BufferAttribute, InterleavedBufferAttribute
let _mesh = null; // { proto, getVertexPosition, computeIntersections, updateWorldMatrix, computeBoundingBox, raycast, none }; none: Object3D's empty raycast
let _lineCast = null, _pointsCast = null; // Line's and Points' raycast
let _skin = null; // { getVertexPosition, applyBoneTransform } of SkinnedMesh

export function pickBindAttribute( getters ) {

	_plain = getters;

}

export function pickBindInterleaved( getters ) {

	_interleaved = getters;

}

export function pickBindMesh( methods ) {

	_mesh = methods;

}

export function pickBindLine( raycast ) {

	_lineCast = raycast;

}

export function pickBindPoints( raycast ) {

	_pointsCast = raycast;

}

export function pickBindSkin( methods ) {

	_skin = methods;

}

// ---- scratch ----------------------------------------------------------------------------------------------------
// One block, kept up to KEEP bytes; a larger request gets a block of its own, given back at once. One user at a time:
// user code that runs inside an operation (a getter of a point) and comes back here gets stock.

const KEEP = 1 << 20;
let kept = 0, keptSize = 0, big = 0, busy = false;

function open( bytes ) {

	if ( busy === true ) return 0;

	try {

		if ( bytes > KEEP ) {

			big = slab.mallocRaw( bytes );
			busy = true;
			return big;

		}

		if ( bytes > keptSize ) {

			if ( kept !== 0 ) {

				slab.free( kept ); kept = 0; keptSize = 0;

			}

			const size = Math.min( KEEP, Math.max( 8192, bytes * 2 ) );
			kept = slab.mallocRaw( size );
			keptSize = size;

		}

	} catch ( e ) {

		return 0; // no memory: stock

	}

	busy = true;
	return kept;

}

function close() {

	if ( big !== 0 ) {

		slab.free( big ); big = 0;

	}

	busy = false;

}

// ---- attributes -------------------------------------------------------------------------------------------------

// kind (pick.rs, Attr): 0 f32, 1 i8, 2 u8, 3 i16, 4 u16, 5 i32, 6 u32, 7 f64
const BYTES = [ 4, 1, 1, 2, 2, 4, 4, 8 ], SCALE = [ undefined, 127, 255, 32767, 65535, 2147483647, 4294967295 ];

function kindOf( array ) {

	if ( array === undefined || array === null ) return - 1;

	switch ( array.constructor ) {

		case Float32Array: return 0;
		case Int8Array: return 1;
		case Uint8Array: case Uint8ClampedArray: return 2;
		case Int16Array: return 3;
		case Uint16Array: return 4;
		case Int32Array: return 5;
		case Uint32Array: return 6;
		case Float64Array: return 7;
		default: return - 1;

	}

}

function heap( kind ) {

	switch ( kind ) {

		case 0: return slab.F32;
		case 1: return slab.I8;
		case 2: return slab.U8;
		case 3: return slab.I16;
		case 4: return slab.U16;
		case 5: return slab.I32;
		case 6: return slab.U32;
		default: return slab.F64;

	}

}

const pad8 = n => Math.ceil( n / 8 ) * 8;

// Where the numbers of an attribute are. false from read(): stock's accessors would do something else than a typed load.
class Reader {

	constructor() {

		this.array = null; this.offset = 0; this.stride = 0; this.kind = 0; this.norm = 0; this.count = 0; this.size = 0;

	}

	read( a, size ) {

		if ( a === undefined || a === null ) return false;
		let g;

		if ( a.isInterleavedBufferAttribute === true ) {

			const data = a.data;
			if ( data === undefined || data === null ) return false;
			g = _interleaved; this.array = data.array; this.offset = a.offset; this.stride = data.stride;

		} else if ( a.isBufferAttribute === true ) {

			g = _plain; this.array = a.array; this.offset = 0; this.stride = a.itemSize;

		} else return false;

		if ( g === null || a.getX !== g[ 0 ] || a.getY !== g[ 1 ] || a.getZ !== g[ 2 ] || a.getW !== g[ 3 ] || ! ( a.itemSize >= size ) ) {

			this.array = null; return false;

		}

		const kind = this.kind = kindOf( this.array ), count = this.count = a.count;
		this.size = size;
		this.norm = 0;
		let ok = kind >= 0 && Number.isInteger( count ) && count >= 0 && Number.isInteger( this.stride ) && this.stride >= 1 && Number.isInteger( this.offset ) && this.offset >= 0 &&
			( count === 0 || this.offset + ( count - 1 ) * this.stride + size <= this.array.length );

		if ( ok && a.normalized ) {

			const scale = a._normalizationScale;
			ok = a._denormalize === g[ 4 ] && kind !== 7 && ( scale === undefined || scale === SCALE[ kind ] );
			this.norm = kind === 0 ? 0 : 1;

		}

		if ( ok === false ) this.array = null;
		return ok;

	}

	// bytes that put() of n vertices takes
	bytes( n ) {

		return n === 0 ? 0 : pad8( ( ( n - 1 ) * this.stride + this.size ) * BYTES[ this.kind ] );

	}

	// copies vertices [ first, first + n ) to address `at` and describes them at `desc` (pick.rs, Attr); returns the end
	put( desc, at, first, n ) {

		if ( n > 0 ) {

			const from = this.offset + first * this.stride, to = from + ( n - 1 ) * this.stride + this.size, array = this.array;
			heap( this.kind ).set( from === 0 && to === array.length ? array : array.subarray( from, to ), at / BYTES[ this.kind ] );

		}

		const U32 = slab.U32, d = desc / 4;
		U32[ d ] = at; U32[ d + 1 ] = this.stride; U32[ d + 2 ] = this.kind; U32[ d + 3 ] = this.norm;
		this.array = null; // keeps no user array alive
		return at + this.bytes( n );

	}

}

const _position = /*@__PURE__*/ new Reader(), _index = /*@__PURE__*/ new Reader();

// an index attribute stock reads with getX( i ), up to `end`
function readIndex( index, end ) {

	if ( index.isBufferAttribute !== true || index.normalized || index.itemSize !== 1 || _index.read( index, 1 ) === false ) return false;
	return ( _index.kind === 2 || _index.kind === 4 || _index.kind === 6 ) && end <= _index.count;

}

// index[ from .. to ) widened to u32 at address `at`
function putIndex( at, from, to ) {

	const array = _index.array;
	slab.U32.set( from === 0 && to === array.length ? array : array.subarray( from, to ), at / 4 );
	_index.array = null;

}

// ---- vertex sources: what getVertexPosition reads (pick.rs, Source) -----------------------------------------------

const SOURCE = 104;
const _morphs = [], _skinIndex = /*@__PURE__*/ new Reader(), _skinWeight = /*@__PURE__*/ new Reader();

// What getVertexPosition of this mesh is: 0 three's Mesh, 1 three's SkinnedMesh, - 1 something else
function deformKind( mesh ) {

	if ( _mesh === null || _mesh.proto.getVertexPosition !== _mesh.getVertexPosition ) return - 1;
	const f = mesh.getVertexPosition;
	if ( f === _mesh.getVertexPosition ) return 0;
	return _skin !== null && f === _skin.getVertexPosition && mesh.applyBoneTransform === _skin.applyBoneTransform ? 1 : - 1;

}

const _source = { morph: 0, count: 0, relative: 0, influences: null, mesh: null, bones: null, inverses: null };

// Fills the readers for the vertices of `mesh` (null: just the attribute). Returns false if stock has to do it.
function readSource( position, mesh ) {

	const s = _source;
	s.morph = 0; s.count = 0; s.mesh = null; s.influences = null;
	if ( _position.read( position, 3 ) === false ) return false;
	if ( mesh === null ) return true;

	const kind = deformKind( mesh ), geometry = mesh.geometry;
	if ( kind < 0 || geometry.attributes.position !== position ) return false;

	const morphs = geometry.morphAttributes.position, influences = mesh.morphTargetInfluences;

	if ( morphs && influences ) {

		const n = morphs.length;
		if ( Array.isArray( morphs ) === false || Array.isArray( influences ) === false ) return false;
		for ( let i = 0; i < n; i ++ ) {

			if ( _morphs.length === i ) _morphs.push( new Reader() );
			if ( _morphs[ i ].read( morphs[ i ], 3 ) === false || _morphs[ i ].count < _position.count ) return false;

		}

		s.morph = 1; s.count = n; s.relative = geometry.morphTargetsRelative ? 1 : 0; s.influences = influences;

	}

	if ( kind === 1 ) {

		const skeleton = mesh.skeleton;
		if ( ! skeleton || ! Array.isArray( skeleton.bones ) || ! Array.isArray( skeleton.boneInverses ) ) return false;
		if ( _skinIndex.read( geometry.attributes.skinIndex, 4 ) === false || _skinWeight.read( geometry.attributes.skinWeight, 4 ) === false ) return false;
		if ( _skinIndex.count < _position.count || _skinWeight.count < _position.count ) return false;
		const bones = skeleton.bones, inverses = skeleton.boneInverses;
		for ( let i = 0, l = bones.length; i < l; i ++ ) if ( ! bones[ i ] || ! inverses[ i ] ) return false;
		s.mesh = mesh; s.bones = bones; s.inverses = inverses;

	}

	return true;

}

const deforms = () => _source.morph === 1 || _source.mesh !== null;
const boneCost = () => ALWAYS || _source.mesh === null ? 0 : _source.bones.length; // each bone is copied and multiplied once, however few vertices there are

function sourceBytes( n ) {

	const s = _source;
	let b = SOURCE + _position.bytes( n );
	for ( let i = 0; i < s.count; i ++ ) b += 24 + _morphs[ i ].bytes( n );
	if ( s.mesh !== null ) b += _skinIndex.bytes( n ) + _skinWeight.bytes( n ) + s.bones.length * 384 + 256;
	return b;

}

// Writes the Source at `p` (8-aligned) and the vertices [ first, first + n ) behind it; returns the end
function putSource( p, first, n ) {

	const s = _source, U32 = slab.U32, F64 = slab.F64, u = p / 4;
	let at = _position.put( p, p + SOURCE, first, n );
	U32[ u + 4 ] = s.morph; U32[ u + 5 ] = s.count; U32[ u + 6 ] = s.relative;
	U32[ u + 7 ] = at; // morph descriptors
	const table = at;
	at += s.count * 16;
	U32[ u + 8 ] = at; // influences
	for ( let i = 0; i < s.count; i ++ ) F64[ at / 8 + i ] = s.influences[ i ]; // a missing one is NaN here and there
	at += s.count * 8;
	for ( let i = 0; i < s.count; i ++ ) at = _morphs[ i ].put( table + i * 16, at, first, n );
	U32[ u + 9 ] = 0;

	if ( s.mesh !== null ) {

		const mesh = s.mesh, nb = s.bones.length;
		U32[ u + 9 ] = 1; U32[ u + 10 ] = nb;
		at = _skinIndex.put( p + 44, at, first, n );
		at = _skinWeight.put( p + 60, at, first, n );
		U32[ u + 19 ] = at;

		for ( let i = 0; i < nb; i ++, at += 256 ) {

			F64.set( worldOf( s.bones[ i ] ).elements, at / 8 );
			F64.set( s.inverses[ i ].elements, at / 8 + 16 );

		}

		U32[ u + 20 ] = at; // offsets (scratch)
		at += nb * 128;
		U32[ u + 21 ] = at;
		F64.set( mesh.bindMatrix.elements, at / 8 );
		F64.set( mesh.bindMatrixInverse.elements, at / 8 + 16 );
		at += 256;

	}

	s.influences = s.mesh = s.bones = s.inverses = null;
	return at;

}

// ---- is there user code between two hits? -------------------------------------------------------------------------

const _push = /*@__PURE__*/ ( () => Array.prototype.push )();

function isData( o, name ) {

	const d = Object.getOwnPropertyDescriptor( o, name );
	return d !== undefined && d.get === undefined && d.set === undefined;

}

function plainCaster( raycaster, intersects ) {

	const ray = raycaster.ray;
	return Array.isArray( intersects ) && intersects.push === _push && isData( raycaster, 'near' ) && isData( raycaster, 'far' ) && isData( raycaster, 'ray' ) && isData( raycaster, 'params' ) &&
		ray !== undefined && ray !== null && isData( ray, 'origin' ) && isData( ray, 'direction' );

}

function stockGetters( a ) {

	if ( a === undefined || a === null ) return true;
	const g = a.isInterleavedBufferAttribute === true ? _interleaved : _plain;
	return g !== null && a.getX === g[ 0 ] && a.getY === g[ 1 ] && a.getZ === g[ 2 ] && a._denormalize === g[ 4 ];

}

function plainGeometry( geometry ) {

	const a = geometry.attributes;
	return isData( geometry, 'index' ) && isData( geometry, 'drawRange' ) && isData( geometry, 'boundingBox' ) && isData( geometry, 'attributes' ) &&
		stockGetters( geometry.index ) && stockGetters( a.position ) && stockGetters( a.uv ) && stockGetters( a.uv1 ) && stockGetters( a.normal );

}

function plainMaterial( material ) {

	if ( Array.isArray( material ) === false ) return material !== null && typeof material === 'object' && isData( material, 'side' );
	for ( let i = 0; i < material.length; i ++ ) if ( ! material[ i ] || isData( material[ i ], 'side' ) === false ) return false;
	return true;

}

// ---- rays: lines and points ---------------------------------------------------------------------------------------

function raysOff() {

	return organOff( 'picking' ) || organOff( 'raycast' );

}

const _range = { index: null, start: 0, end: 0 };

// drawRange as stock's loops bound it, and the readers for it. False: stock.
function readRange( geometry, min ) {

	const index = geometry.index, position = geometry.attributes.position, dr = geometry.drawRange;
	if ( position === undefined || ( index === undefined ) ) return false;
	const start = Math.max( 0, dr.start ), end = Math.min( index !== null ? index.count : position.count, dr.start + dr.count );
	if ( ! ( end - start >= min ) || ! Number.isInteger( start ) || ! Number.isInteger( end ) ) return false;
	if ( _position.read( position, 3 ) === false ) return false;
	if ( index !== null ) {

		// a few indices into many vertices: copying them all would cost more than the loop
		if ( _position.count > 16 * ( end - start ) + 1024 || readIndex( index, end ) === false ) return false;

	} else if ( end > _position.count ) return false;

	_range.start = start; _range.end = end;
	return true;

}

const LOOP = 0xfffffffe, STOCK = 0xffffffff;

// The candidates' numbers, or null: stock. step 0: points; 1, 2: segments.
function candidates( geometry, ray, limit, min, step, closed ) {

	if ( raysOff() || busy === true || readRange( geometry, min ) === false ) return null;
	const k = raycastKernel();
	if ( k === null ) return null;

	const start = _range.start, n = _range.end - start, indexed = geometry.index !== null;
	const first = indexed ? 0 : start, nv = indexed ? _position.count : n;
	const p = open( 72 + _position.bytes( nv ) + pad8( indexed ? n * 4 : 0 ) + n * 4 + 8 );
	if ( p === 0 ) return null;

	try {

		const o = ray.origin, d = ray.direction, r = p + 16, F64 = slab.F64, f = r / 8;
		F64[ f ] = o.x; F64[ f + 1 ] = o.y; F64[ f + 2 ] = o.z; F64[ f + 3 ] = d.x; F64[ f + 4 ] = d.y; F64[ f + 5 ] = d.z; F64[ f + 6 ] = limit;
		let out = _position.put( p, p + 72, first, nv ), idx = 0;
		if ( indexed ) {

			idx = out; putIndex( idx, start, start + n ); out += pad8( n * 4 );

		}

		crossed();
		const found = ( step === 0 ? k.pick_points( p, nv, idx, 0, n, r, out ) : k.pick_lines( p, nv, idx, 0, n, step, closed ? 1 : 0, r, out ) ) >>> 0;
		return found === STOCK ? null : found === 0 ? _none : slab.U32.slice( out / 4, out / 4 + found );

	} finally {

		close();

	}

}

const _none = /*@__PURE__*/ new Uint32Array( 0 );

// Fewer indices, or vertices, than n? (A geometry stock would throw at: yes.) The hooks ask this, and compare counts, before
// they call: V8 would otherwise inline the glue into three's functions and run out of budget for their own loops, which
// made small inputs up to twice as slow (3rs/reports/picking.md).
export function tooFew( geometry, n ) {

	const a = geometry.index || geometry.attributes.position;
	return a === undefined || ! ( a.count >= n );

}

/** The loop of Line.raycast. `check`: Line.js's checkIntersection. True when done. */
function pickLines( object, raycaster, intersects, ray, limit, check ) {

	const geometry = object.geometry;
	const list = candidates( geometry, ray, limit, PICK_MIN.segments, object.isLineSegments ? 2 : 1, object.isLineLoop );
	if ( list === null || ( list.length > 0 && plainCaster( raycaster, intersects ) === false ) ) return tally( false );
	const index = geometry.index, start = _range.start, end = _range.end;

	for ( let c = 0; c < list.length; c ++ ) {

		const closing = list[ c ] === LOOP, i = closing ? end - 1 : start + list[ c ], j = closing ? start : i + 1;
		const hit = index !== null ? check( object, raycaster, ray, limit, index.getX( i ), index.getX( j ), i ) : check( object, raycaster, ray, limit, i, j, i );
		if ( hit ) intersects.push( hit );

	}

	return tally( true );

}

/** The loop of Points.raycast. `test`: Points.js's testPoint, `point` its scratch vector. */
function pickPoints( object, raycaster, intersects, ray, limit, matrixWorld, test, point ) {

	const geometry = object.geometry;
	const list = candidates( geometry, ray, limit, PICK_MIN.points, 0, false );
	if ( list === null || ( list.length > 0 && plainCaster( raycaster, intersects ) === false ) ) return tally( false );
	const index = geometry.index, position = geometry.attributes.position, start = _range.start;

	for ( let c = 0; c < list.length; c ++ ) {

		const i = start + list[ c ], a = index !== null ? index.getX( i ) : i;
		point.fromBufferAttribute( position, a );
		test( point, a, limit, matrixWorld, raycaster, intersects, object );

	}

	return tally( true );

}

// ---- rays: triangles ------------------------------------------------------------------------------------------------

/** Mesh._computeIntersections for what the BVH (raycast.js) declined. `check`: Mesh.js's checkGeometryIntersection. */
function pickTriangles( object, raycaster, intersects, ray, check ) {

	const geometry = object.geometry, plain = object.isSkinnedMesh !== true && geometry.morphAttributes.position === undefined;
	if ( tooFew( geometry, 3 * ( plain ? PICK_MIN.triangles : PICK_MIN.deformed ) ) ) return small();
	return tally( pickTriangles_( object, raycaster, intersects, ray, check ) );

}

function pickTriangles_( object, raycaster, intersects, ray, check ) {

	const geometry = object.geometry, material = object.material;
	if ( raysOff() || busy === true || ! material ) return false;

	const index = geometry.index, position = geometry.attributes.position, dr = geometry.drawRange, groups = geometry.groups;
	if ( position === undefined || index === undefined ) return false;

	// one range per stock loop: [ start, end ) in steps of 3
	const multi = Array.isArray( material ), count = index !== null ? index.count : position.count;
	const starts = [], counts = [], owners = [];
	let tris = 0, lo = Infinity, hi = 0;

	for ( let i = 0, l = multi ? groups.length : 1; i < l; i ++ ) {

		const g = multi ? groups[ i ] : null;
		const start = multi ? Math.max( g.start, dr.start ) : Math.max( 0, dr.start );
		const end = multi ? Math.min( count, Math.min( g.start + g.count, dr.start + dr.count ) ) : Math.min( count, dr.start + dr.count );
		if ( ! ( end > start ) ) continue;
		if ( ! Number.isInteger( start ) || start < 0 || ! Number.isInteger( end ) ) return false;
		const n = Math.ceil( ( end - start ) / 3 );
		if ( start + 3 * n > count ) return false; // stock reads past the end
		starts.push( start ); counts.push( n ); owners.push( i );
		tris += n;
		if ( start < lo ) lo = start;
		if ( start + 3 * n > hi ) hi = start + 3 * n;

	}

	if ( tris < PICK_MIN.deformed || readSource( position, object ) === false ) return false;
	const deformed = deforms();
	if ( tris < ( deformed ? PICK_MIN.deformed + boneCost() / 4 : PICK_MIN.triangles ) ) return false;
	if ( index !== null ? readIndex( index, hi ) === false || ( _position.count > ( deformed ? 64 : 8 ) * tris + 256 ) : hi > _position.count ) return false;

	const o = ray.origin, d = ray.direction, ox = o.x, oy = o.y, oz = o.z, dx = d.x, dy = d.y, dz = d.z;
	if ( ( ox - ox ) + ( oy - oy ) + ( oz - oz ) + ( dx - dx ) + ( dy - dy ) + ( dz - dz ) !== 0 ) return false; // a number that is not finite

	if ( plainMaterial( material ) === false ) return false;
	const sides = [];

	for ( let r = 0; r < owners.length; r ++ ) {

		const m = multi ? material[ groups[ owners[ r ] ].materialIndex ] : material;
		if ( ! m ) return false; // stock throws
		sides.push( m.side === BackSide ? 1 : m.side === FrontSide ? 0 : 2 );

	}

	const k = raycastKernel();
	if ( k === null ) return false;

	const nr = starts.length, first = index !== null ? 0 : lo, nv = index !== null ? _position.count : hi - lo;
	const share = index !== null && deformed; // vertices are used by several triangles, and expensive
	const p = open( 48 + pad8( nr * 12 ) + sourceBytes( nv ) + pad8( index !== null ? ( hi - lo ) * 4 : 0 ) + ( share ? nv * 24 + pad8( nv ) : 0 ) + tris * 4 );
	if ( p === 0 ) return false;

	let list;

	try {

		const F64 = slab.F64, U32 = slab.U32, f = p / 8, q = p + 48;
		F64[ f ] = ox; F64[ f + 1 ] = oy; F64[ f + 2 ] = oz; F64[ f + 3 ] = dx; F64[ f + 4 ] = dy; F64[ f + 5 ] = dz;
		for ( let r = 0, u = q / 4; r < nr; r ++, u += 3 ) {

			U32[ u ] = starts[ r ] - lo; U32[ u + 1 ] = counts[ r ]; U32[ u + 2 ] = sides[ r ];

		}

		const s = q + pad8( nr * 12 );
		let at = putSource( s, first, nv ), idx = 0, cache = 0, seen = 0;
		if ( index !== null ) {

			idx = at; putIndex( idx, lo, hi ); at += pad8( ( hi - lo ) * 4 );

		}

		if ( share ) {

			cache = at; at += nv * 24; seen = at; at += pad8( nv ); slab.U8.fill( 0, seen, at );

		}

		crossed();
		const found = k.pick_tris( s, nv, idx, q, nr, p, at, cache, seen ) >>> 0;
		list = found === STOCK ? null : found === 0 ? _none : slab.U32.slice( at / 4, at / 4 + found );

	} finally {

		close();

	}

	if ( list === null ) return false;
	if ( list.length === 0 ) return true;
	if ( plainCaster( raycaster, intersects ) === false || plainGeometry( geometry ) === false ) return false;

	const attributes = geometry.attributes, uv = attributes.uv, uv1 = attributes.uv1, normal = attributes.normal;

	for ( let c = 0, r = 0, base = 0; c < list.length; c ++ ) {

		while ( list[ c ] >= base + counts[ r ] ) {

			base += counts[ r ]; r ++;

		}

		const j = starts[ r ] + 3 * ( list[ c ] - base ), group = multi ? groups[ owners[ r ] ] : null;
		const hit = check( object, multi ? material[ group.materialIndex ] : material, raycaster, ray, uv, uv1, normal,
			index !== null ? index.getX( j ) : j, index !== null ? index.getX( j + 1 ) : j + 1, index !== null ? index.getX( j + 2 ) : j + 2 );

		if ( hit ) {

			hit.faceIndex = Math.floor( j / 3 );
			if ( multi ) hit.face.materialIndex = group.materialIndex;
			intersects.push( hit );

		}

	}

	return true;

}

// ---- rays: a tree of objects -------------------------------------------------------------------------------------------
// Raycaster.intersectObject(s) calls object.raycast on every object, and most of those calls end at the bounding sphere.
// Here the walk collects, per object with three's own Mesh / Line / Points.raycast, its sphere and the address of its
// world matrix, and the kernel tests up to BATCH of them at once; the ones that pass get their raycast call, in order.
// Anything else (another raycast method, a layers.test of its own, no bounding sphere yet) is called at its place in
// the walk, after what was collected before it. If one of the objects that passed could run user code (plain*), the
// batch is dropped before any of it has run, the walk goes back to where the batch began and continues as stock does.

const BATCH = 256, WALK_BYTES = BATCH * ( 32 + 4 + 4 + 128 + 1 ) + 80;
let walkPtr = 0, walking = false;
const _objects = [], _frames = [], _at = [], _length = [], _saved = [];

// are there at least n objects in the tree?
function enough( object, n ) {

	const children = object.children;
	if ( ! children ) return n;
	n -= children.length;
	for ( let i = 0; i < children.length && n > 0; i ++ ) if ( children[ i ] && children[ i ].children && children[ i ].children.length > 0 ) n = enough( children[ i ], n );
	return n;

}

// Looks like a tree of PICK_MIN.tree objects or more? Adds up the children of its first 16 parents, breadth first,
// found among 64 objects at most: counting them all took a tenth of the time of a raycast through 400 objects. A large tree it misses is walked by stock.
const PROBE = 16, _probe = [];

function large( objects, single, recursive ) {

	let missing = PICK_MIN.tree - ( single !== null ? 1 : objects.length ), n = 0, seen = 0;
	if ( recursive === false || missing <= 0 ) return missing <= 0;
	const look = list => {

		for ( let i = 0; i < list.length && n < PROBE && seen < 64; i ++, seen ++ ) {

			const c = list[ i ] ? list[ i ].children : undefined;
			if ( c && c.length > 0 ) _probe[ n ++ ] = c;

		}

	};

	if ( single !== null ) {

		if ( single.children && single.children.length > 0 ) _probe[ n ++ ] = single.children;

	} else look( objects );

	for ( let i = 0; i < n && missing > 0; i ++ ) {

		missing -= _probe[ i ].length;
		if ( missing > 0 ) look( _probe[ i ] );

	}

	_probe.length = 0;
	return missing <= 0;

}

/** Raycaster.intersectObject( single ) / intersectObjects( objects ). `layersTest`: three's own Layers.test. False: nothing done, stock's recursion does it. */
function pickTree( raycaster, objects, single, recursive, intersects, layersTest ) {

	if ( walking === true || _mesh === null || raysOff() || organOff( 'matrix' ) ) return false;

	if ( large( objects, single, recursive === true ) === false ) return small();
	const k = raycastKernel();
	if ( k === null || plainCaster( raycaster, intersects ) === false ) return false;

	if ( walkPtr === 0 ) {

		walkPtr = slab.tryMalloc( WALK_BYTES );
		if ( walkPtr === 0 ) return false;

	}

	walking = true;

	try {

		walk( k, raycaster, single !== null ? [ single ] : objects, recursive === true, intersects, layersTest );

	} finally {

		walking = false;
		_objects.length = _frames.length = _saved.length = 0;

	}

	return tally( true );

}

function walk( k, raycaster, objects, recursive, intersects, layersTest ) {

	const spheres = walkPtr / 8, worlds = ( walkPtr + BATCH * 32 ) / 4, out = worlds + BATCH, own = ( walkPtr + BATCH * 40 ) / 8, kinds = walkPtr + BATCH * 168, q = walkPtr + BATCH * 169;
	let n = 0, depth = 0, savedDepth = 0, direct = false, lastGeometry = null, lastMaterial = null;
	_frames[ 0 ] = objects; _at[ 0 ] = 0; _length[ 0 ] = objects.length;

	// can three's raycast of this object run without entering user code?
	const plain = ( object, kind ) => {

		const geometry = object.geometry;
		if ( geometry !== lastGeometry ) {

			if ( plainGeometry( geometry ) === false ) return false; lastGeometry = geometry;

		}

		if ( kind !== 0 ) return true;
		if ( deformKind( object ) !== 0 || object._computeIntersections !== _mesh.computeIntersections ) return false;
		const material = object.material;
		if ( material !== lastMaterial ) {

			if ( plainMaterial( material ) === false ) return false; lastMaterial = material;

		}

		return true;

	};

	// decides the collected objects; false: the walk was set back
	const flush = () => {

		if ( n === 0 ) return true;
		const F64 = slab.F64, f = q / 8, ray = raycaster.ray, o = ray.origin, d = ray.direction, params = raycaster.params;
		F64[ f ] = o.x; F64[ f + 1 ] = o.y; F64[ f + 2 ] = o.z; F64[ f + 3 ] = d.x; F64[ f + 4 ] = d.y; F64[ f + 5 ] = d.z;
		F64[ f + 6 ] = raycaster.near; F64[ f + 7 ] = ( raycaster.far - raycaster.near ) ** 2;
		F64[ f + 8 ] = params.Line ? params.Line.threshold : Infinity; F64[ f + 9 ] = params.Points ? params.Points.threshold : Infinity; // Infinity: let its raycast throw
		crossed();
		const found = k.pick_gate( n, walkPtr, worlds * 4, kinds, q, out * 4 );
		n = 0;
		if ( found === 0 ) return true;

		const U32 = slab.U32, U8 = slab.U8;
		lastGeometry = lastMaterial = null; // user code may have run since the last batch

		for ( let i = 0; i < found; i ++ ) {

			const j = U32[ out + i ];

			if ( plain( _objects[ j ], U8[ kinds + j ] ) === false ) {

				depth = savedDepth;
				for ( let l = 0; l <= depth; l ++ ) {

					_frames[ l ] = _saved[ 3 * l ]; _at[ l ] = _saved[ 3 * l + 1 ]; _length[ l ] = _saved[ 3 * l + 2 ];

				}

				direct = true;
				return false;

			}

		}

		if ( found === 1 ) _objects[ U32[ out ] ].raycast( raycaster, intersects );
		else for ( const j of U32.slice( out, out + found ) ) _objects[ j ].raycast( raycaster, intersects );
		return true;

	};

	for ( ;; ) {

		if ( _at[ depth ] >= _length[ depth ] ) {

			if ( depth > 0 ) {

				depth --; continue;

			}

			if ( flush() ) return;
			continue;

		}

		const object = _frames[ depth ][ _at[ depth ] ];
		let propagate = true;
		const layers = object.layers;
		if ( layers.test !== layersTest && flush() === false ) continue;

		if ( layers.test( raycaster.layers ) ) {

			const raycast = object.raycast;

			if ( raycast !== _mesh.none ) {

				const kind = direct ? - 1 : raycast === _mesh.raycast ? 0 : raycast === _lineCast ? 1 : raycast === _pointsCast ? 2 : - 1;
				const geometry = kind >= 0 ? object.geometry : undefined;
				const sphere = geometry !== undefined && geometry !== null && ( kind !== 0 || object.material !== undefined ) ? geometry.boundingSphere : null;

				if ( sphere !== null && sphere !== undefined ) {

					if ( n === BATCH && flush() === false ) continue;

					if ( n === 0 ) {

						savedDepth = depth;
						for ( let l = 0; l <= depth; l ++ ) {

							_saved[ 3 * l ] = _frames[ l ]; _saved[ 3 * l + 1 ] = _at[ l ]; _saved[ 3 * l + 2 ] = _length[ l ];

						}

					}

					const c = sphere.center, x = c.x, y = c.y, z = c.z, r = sphere.radius, h = object[ kSlot ];
					const F64 = slab.F64, U8 = slab.U8, s = spheres + 4 * n;
					F64[ s ] = x; F64[ s + 1 ] = y; F64[ s + 2 ] = z; F64[ s + 3 ] = r;
					let w;

					if ( h !== undefined && h.mw !== null && ( U8[ h.f + 1 ] & HANDED_WORLD ) === 0 ) w = h.x + XF_WORLD; // the slab has it
					else {

						w = own + 16 * n;
						const e = worldOf( object ).elements;
						for ( let i = 0; i < 16; i ++ ) F64[ w + i ] = e[ i ];

					}

					slab.U32[ worlds + n ] = w * 8;
					U8[ kinds + n ] = kind;
					_objects[ n ++ ] = object;

				} else {

					if ( flush() === false ) continue;
					if ( object.raycast( raycaster, intersects ) === false ) propagate = false;

				}

			}

		}

		_at[ depth ] ++;

		if ( propagate === true && recursive === true ) {

			const children = object.children, l = children.length;
			if ( l > 0 ) {

				depth ++; _frames[ depth ] = children; _at[ depth ] = 0; _length[ depth ] = l;

			}

		}

	}

}

/** The ray half, handed to the classes' hooks by the first Raycaster: a bundle without one leaves it out. */
export const pickRays = { lines: pickLines, points: pickPoints, triangles: pickTriangles, tree: pickTree };
let _rays = null;
export function pickBindRays( rays ) {

	_rays = rays;

}

export function rays() {

	return _rays;

}

// ---- bounds ----------------------------------------------------------------------------------------------------------------

function boundsOff() {

	return organOff( 'picking' ) || organOff( 'geom' );

}

function putBox( at, box ) {

	const F64 = slab.F64, f = at / 8, a = box.min, b = box.max;
	F64[ f ] = a.x; F64[ f + 1 ] = a.y; F64[ f + 2 ] = a.z; F64[ f + 3 ] = b.x; F64[ f + 4 ] = b.y; F64[ f + 5 ] = b.z;

}

function takeBox( at, box ) {

	const F64 = slab.F64, f = at / 8, a = box.min, b = box.max;
	const x = F64[ f ], y = F64[ f + 1 ], z = F64[ f + 2 ], X = F64[ f + 3 ], Y = F64[ f + 4 ], Z = F64[ f + 5 ];
	a.x = x; a.y = y; a.z = z; b.x = X; b.y = Y; b.z = Z;

}

/** The vertex loop of Box3.expandByObject( object, true ). `expand`: three's own Box3.expandByPoint. */
export function pickVertices( box, object, position, expand ) {

	return tally( pickVertices_( box, object, position, expand ) );

}

function pickVertices_( box, object, position, expand ) {

	if ( boundsOff() || busy === true || box.expandByPoint !== expand ) return false;
	if ( readSource( position, object.isMesh === true ? object : null ) === false ) return false;
	if ( position.count < ( deforms() ? PICK_MIN.deformedVertices + boneCost() / 2 : PICK_MIN.vertices ) ) return false;
	return vertices( box, worldOf( object ).elements );

}

/** Box3.setFromBufferAttribute for integers, normalized or not. (Interleaved floats stay stock: copying the whole stride makes them slower.) */
export function pickAttribute( box, attribute, expand ) {

	if ( boundsOff() || busy === true || box.expandByPoint !== expand || readSource( attribute, null ) === false || _position.kind === 0 || _position.kind === 7 ) return tally( false );
	box.makeEmpty();
	return tally( vertices( box, null ) );

}

function vertices( box, world ) {

	const k = geomKernel(), n = _position.count;
	if ( k === null ) return false;
	const p = open( 176 + sourceBytes( n ) );
	if ( p === 0 ) return false;

	try {

		putBox( p, box );
		if ( world !== null ) slab.F64.set( world, p / 8 + 6 );
		putSource( p + 176, 0, n );
		crossed();
		if ( k.pick_box_vertices( p + 176, n, world !== null ? p + 48 : 0, p ) !== 0 ) return false; // a bone that is not there: stock throws
		takeBox( p, box );
		return true;

	} finally {

		close();

	}

}

/** maxRadiusSq = Math.max( maxRadiusSq, center.distanceToSquared( p ) ) over an attribute, from 0; - 1: stock. */
export function pickRadiusSq( attribute, center ) {

	if ( boundsOff() || busy === true || _position.read( attribute, 3 ) === false ) {

		tally( false ); return - 1;

	}

	const k = geomKernel(), n = _position.count, p = k === null ? 0 : open( 16 + _position.bytes( n ) );
	if ( p === 0 ) {

		tally( false ); return - 1;

	}

	_position.put( p, p + 16, 0, n );
	crossed();
	const r = k.pick_radius_sq( p, n, center.x, center.y, center.z );
	close();
	tally( true );
	return r;

}

// ---- bounds: flat typed arrays ----
// (Box3.setFromPoints, Sphere.setFromPoints and setFromArray of a plain array stay stock: copying objects or boxed numbers
// into the slab costs as much as the loop it would replace.)

function putF64( desc, at ) {

	const U32 = slab.U32, d = desc / 4; U32[ d ] = at; U32[ d + 1 ] = 3; U32[ d + 2 ] = 7; U32[ d + 3 ] = 0;

}

/** Box3.setFromArray */
export function pickArray( box, array, expand ) {

	return tally( pickArray_( box, array, expand ) );

}

function pickArray_( box, array, expand ) {

	const l = array.length;
	if ( l % 3 !== 0 || boundsOff() || busy === true || box.expandByPoint !== expand ) return false;
	const kind = kindOf( array );
	if ( kind < 0 ) return false;
	const k = geomKernel(), wide = kind !== 0, p = k === null ? 0 : open( 64 + l * ( wide ? 8 : 4 ) );
	if ( p === 0 ) return false;

	try {

		const F = wide ? slab.F64 : slab.F32, generation = slab.generation;
		F.set( array, ( p + 64 ) / ( wide ? 8 : 4 ) );
		if ( slab.generation !== generation ) return false;
		box.makeEmpty();
		putBox( p, box );
		putF64( p + 48, p + 64 );
		if ( wide === false ) slab.U32[ p / 4 + 14 ] = 0;
		crossed();
		k.pick_box_points( p + 48, l / 3, p );
		takeBox( p, box );
		return true;

	} catch ( e ) {

		return false;

	} finally {

		close();

	}

}

/** Line (pairs 0) / LineSegments (pairs 1).computeLineDistances: the values as a Float32Array, or null. */
export function pickLineDistances( position, pairs ) {

	if ( boundsOff() || busy === true || _position.read( position, 3 ) === false || ( pairs === 1 && _position.count % 2 !== 0 ) ) {

		tally( false ); return null;

	}

	const n = _position.count, k = geomKernel(), p = k === null ? 0 : open( 16 + _position.bytes( n ) + n * 4 );
	if ( p === 0 ) {

		tally( false ); return null;

	}

	const out = _position.put( p, p + 16, 0, n );
	crossed();
	k.pick_line_distances( p, n, pairs, out );
	const result = slab.F32.slice( out / 4, out / 4 + n );
	close();
	tally( true );
	return result;

}

// ---- bounds: the boxes of a tree ----------------------------------------------------------------------------------------------
// Box3.expandByObject( object ) updates each object's world matrix by itself, then transforms and unites its box. Here
// one pass collects every object's local box, one kernel pass updates the matrices of the tree (the matrix organ's),
// one more transforms and unites. Only for trees where the order of those steps cannot be seen: every object slab-backed,
// with three's own updateWorldMatrix and matrixAutoUpdate, and its box known or three's own to compute.

let boxes = null, slots = null, nBoxes = 0, inTree = false;

function collect( object ) {

	const h = object[ kSlot ], geometry = object.geometry;
	if ( h === undefined || object[ kForeign ] !== false || object[ kPivot ] !== null || object.updateWorldMatrix !== _mesh.updateWorldMatrix || ( slab.U8[ h.f ] & F_AUTO ) === 0 ) return false;

	if ( geometry !== undefined ) {

		if ( geometry === null || geometry.isBufferGeometry !== true ) return false;
		let box = object.boundingBox;

		if ( box === undefined ) {

			if ( geometry.boundingBox === null ) {

				if ( geometry.computeBoundingBox !== _mesh.computeBoundingBox ) return false; geometry.computeBoundingBox();

			}

			box = geometry.boundingBox;

		}

		if ( box === null || box === undefined ) return false;

		if ( nBoxes === slots.length ) {

			const b = new Float64Array( boxes.length * 2 ), s = new Uint32Array( slots.length * 2 );
			b.set( boxes ); s.set( slots );
			boxes = b; slots = s;

		}

		const a = box.min, b = box.max, o = 6 * nBoxes;
		boxes[ o ] = a.x; boxes[ o + 1 ] = a.y; boxes[ o + 2 ] = a.z; boxes[ o + 3 ] = b.x; boxes[ o + 4 ] = b.y; boxes[ o + 5 ] = b.z;
		slots[ nBoxes ++ ] = ( h.x + XF_WORLD ) * 8;

	}

	const children = object.children;

	for ( let i = 0, l = children.length; i < l; i ++ ) {

		const child = children[ i ];
		if ( ! child || child.parent !== object || collect( child ) === false ) return false;

	}

	return true;

}

/** Box3.expandByObject( object, precise ) for a whole tree; `stock`: Box3's own [ expandByPoint, expandByObject, union, applyMatrix4, setFromPoints, copy ] and its prototype. */
export function pickBoxTree( box, object, precise, stock ) {

	if ( inTree === true || precise === true || ! object.children || object.children.length === 0 || _mesh === null || boundsOff() || organOff( 'matrix' ) ) return false;
	if ( box.expandByObject !== stock[ 1 ] || box.union !== stock[ 2 ] ) return false;
	const proto = stock[ 6 ]; // stock's scratch box is a plain Box3: copy, applyMatrix4, which calls setFromPoints and expandByPoint
	if ( proto.expandByPoint !== stock[ 0 ] || proto.applyMatrix4 !== stock[ 3 ] || proto.setFromPoints !== stock[ 4 ] || proto.copy !== stock[ 5 ] ) return false;
	inTree = true;

	try {

		if ( enough( object, PICK_MIN.boxTree ) > 0 || tally( boxTree( box, object ) ) === false ) box.expandByObject( object, precise ); // stock's recursion, without asking again at every level
		return true;

	} finally {

		inTree = false;

	}

}

function boxTree( box, object ) {

	const k = geomKernel();
	if ( k === null ) return false;
	if ( boxes === null ) {

		boxes = new Float64Array( 6 * 64 ); slots = new Uint32Array( 64 );

	}

	nBoxes = 0;
	if ( collect( object ) === false ) return false;

	object.updateWorldMatrix( false, true );
	const n = nBoxes, p = n === 0 ? 0 : open( 48 + n * 48 + n * 4 );
	if ( p === 0 ) return n === 0;

	putBox( p, box );
	slab.F64.set( boxes.subarray( 0, 6 * n ), p / 8 + 6 );
	slab.U32.set( slots.subarray( 0, n ), ( p + 48 + n * 48 ) / 4 );
	crossed();
	k.pick_box_tree( n, p + 48, p + 48 + n * 48, p );
	takeBox( p, box );
	close();
	if ( slots.length > 65536 ) boxes = slots = null;
	return true;

}
