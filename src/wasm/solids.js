// 3rs organ `solids`: the shape builders (3rs/kernel/src/solids.rs). One wasm call makes the
// buffers of a CircleGeometry, RingGeometry, CylinderGeometry (ConeGeometry), LatheGeometry, TorusGeometry,
// TorusKnotGeometry, CapsuleGeometry or PolyhedronGeometry (and its four subclasses), another narrows the index; one makes
// the edge list of an EdgesGeometry or WireframeGeometry, another its positions.
//
// Each build*() is called from inside the stock constructor, after three has named, recorded and clamped its parameters.
// It returns true when it has given the geometry its groups, index and attributes, in stock's order and through the
// geometry's own methods, and false, with nothing done, when stock's code below the call must run: fractional segment
// counts, parameters that are not finite numbers, a patched Math / Vector3 / Triangle function that stock would have
// called, an overridden setIndex (stock hands it an Array), attributes that are not plain Float32 / Uint16 / Uint32 ones,
// indices out of range, and sizes where stock is as fast.
//
// User data (Lathe's points, Polyhedron's lists, geometry groups) is read into JS arrays before any wasm memory is taken,
// so a getter that builds another geometry does no harm. No user code runs between open() and the last slice().
//
// Columns: none; nothing is kept between calls. Arrays handed out are ordinary ones.
//
// Switches: __3RS.off = true | [ 'solids', ... ] (read at call time); __3RS.alwaysWasm = true (read at load): no minimum sizes.

import { slab, organOff } from './slab.js';
import { SOLIDS_WASM } from './solids.wasm.url.js';
import { Float32BufferAttribute, Uint16BufferAttribute, Uint32BufferAttribute, BufferAttribute } from '../core/BufferAttribute.js';
import { BufferGeometry } from '../core/BufferGeometry.js';
import { Triangle } from '../math/Triangle.js';
import { Vector2 } from '../math/Vector2.js';
import { Vector3 } from '../math/Vector3.js';

const ALWAYS = /*@__PURE__*/ ( () => ( globalThis.__3RS || {} ).alwaysWasm === true )();

// Below this many vertices a shape is stock's (measured, 3rs/reports/port-shapes.md: a circle of 3 segments x0.97, of 8
// x1.11). The edge extractors have no such size: x1.5 for a single triangle.
const MIN_VERTICES = ALWAYS ? 0 : 10;

/** Escape-hatch coverage: shapes built by the kernel, and shapes handed back to stock. */
export const coverage = { handled: 0, declined: 0 };
function declined() { coverage.declined ++; return false; }

// ---- is everything stock would call still stock's? ----------------------------------------------------------------

// taken when this module loads, before user code can patch any of it
const S = /*@__PURE__*/ ( () => {

	const v = Vector3.prototype, g = BufferGeometry.prototype, a = BufferAttribute.prototype;
	return {
		sin: Math.sin, cos: Math.cos, atan2: Math.atan2, sqrt: Math.sqrt, round: Math.round, max: Math.max, min: Math.min,
		set2: Vector2.prototype.set, set: v.set, copy: v.copy, clone: v.clone, add: v.add, addVectors: v.addVectors, subVectors: v.subVectors, multiplyScalar: v.multiplyScalar,
		divideScalar: v.divideScalar, length: v.length, normalize: v.normalize, lerp: v.lerp, crossVectors: v.crossVectors,
		cross: v.cross, dot: v.dot, lengthSq: v.lengthSq, fromBufferAttribute: v.fromBufferAttribute,
		triNormal: Triangle.prototype.getNormal, getNormal: Triangle.getNormal,
		setIndex: g.setIndex, getX: a.getX, getY: a.getY, getZ: a.getZ
	};

} )();

function mathStock() {

	const v = Vector3.prototype;
	return Math.sin === S.sin && Math.cos === S.cos && Math.atan2 === S.atan2 && Math.sqrt === S.sqrt && Math.max === S.max && Math.min === S.min &&
		v.set === S.set && v.copy === S.copy && v.clone === S.clone && v.add === S.add && v.addVectors === S.addVectors && v.subVectors === S.subVectors &&
		v.multiplyScalar === S.multiplyScalar && v.divideScalar === S.divideScalar && v.length === S.length && v.normalize === S.normalize &&
		v.lerp === S.lerp && v.crossVectors === S.crossVectors && Vector2.prototype.set === S.set2;

}

function edgeMathStock() {

	const v = Vector3.prototype;
	return Math.cos === S.cos && Math.sqrt === S.sqrt && Math.round === S.round && v.set === S.set && v.clone === S.clone && v.subVectors === S.subVectors &&
		v.multiplyScalar === S.multiplyScalar && v.crossVectors === S.crossVectors && v.cross === S.cross && v.dot === S.dot && v.lengthSq === S.lengthSq &&
		v.fromBufferAttribute === S.fromBufferAttribute && Triangle.prototype.getNormal === S.triNormal && Triangle.getNormal === S.getNormal;

}

const finite = Number.isFinite; // false for anything that is not a number
function count( n ) { return Number.isInteger( n ) && n >= 1 && n <= 4194304; }

// ---- memory --------------------------------------------------------------------------------------------------------

const KEEP = 1 << 20; // up to here the seam's shared workspace, which is never given back; above, a block for this call
const MAX_BYTES = 1 << 30;

let _k = null; // this organ's own wasm module, from the first successful take() on
let _block = 0; // this call's own block, 0 if none

// Byte address of `bytes` of 8-aligned workspace, or 0: no module yet, or no memory (stock then).
function take( bytes ) { // 32 bytes a vertex and more

	if ( bytes > MAX_BYTES ) return 0;
	if ( _k === null ) {

		if ( slab.organReady( 'solids', SOLIDS_WASM, ALWAYS || bytes > 50000 ) === false ) return 0; // about 1000 vertices call the module in (loading: see geom.js)
		_k = slab.loadOrgan( 'solids', SOLIDS_WASM );
		if ( _k === null ) return 0;

	}

	give(); // a block still held is from a call that threw part-way

	try {

		return bytes <= KEEP ? slab.scratch( bytes ) : ( _block = slab.mallocRaw( bytes ) );

	} catch ( e ) {

		if ( e instanceof slab.OutOfMemory ) return 0;
		throw e;

	}

}

function give() {

	if ( _block !== 0 ) { slab.free( _block ); _block = 0; }

}

function crossed( n ) { slab.crossings += n; }

// ---- a shape's buffers --------------------------------------------------------------------------------------------

// byte addresses: extra (f64 workspace), position, normal, uv, index
let _x = 0, _p = 0, _n = 0, _t = 0, _i = 0;

function open( geometry, nv, ni, extra ) {

	if ( nv < MIN_VERTICES || geometry.setIndex !== S.setIndex || organOff( 'solids' ) || mathStock() === false ) return false;
	_x = take( extra + nv * 32 + ni * 4 );
	if ( _x === 0 ) return false;
	_p = _x + extra;
	_n = _p + nv * 12;
	_t = _n + nv * 12;
	_i = _t + nv * 8;
	return true;

}

function attribute( Class, array, itemSize ) { // without the copy the constructor would make

	const a = new Class( 0, itemSize );
	a.array = array;
	a.count = array.length / itemSize;
	return a;

}

function f32( ptr, n ) { const F32 = slab.F32; return F32.slice( ptr >>> 2, ( ptr >>> 2 ) + n ); }

// groups: [ count, materialIndex ]*, or null
function close( geometry, nv, ni, groups = null, uvFirst = false ) {

	const wide = _k.solids_index( _i, ni ) === 4;
	crossed( 2 );
	const index = wide ? slab.U32.slice( _i >>> 2, ( _i >>> 2 ) + ni ) : slab.U16.slice( _i >>> 1, ( _i >>> 1 ) + ni );
	const position = f32( _p, nv * 3 ), normal = f32( _n, nv * 3 ), uv = f32( _t, nv * 2 );
	give();
	coverage.handled ++;

	// from here on user code may run (a subclass's addGroup, setAttribute)

	if ( groups !== null ) {

		for ( let i = 0, start = 0; i < groups.length; i += 2 ) {

			geometry.addGroup( start, groups[ i ], groups[ i + 1 ] );
			start += groups[ i ];

		}

	}

	geometry.setIndex( attribute( wide ? Uint32BufferAttribute : Uint16BufferAttribute, index, 1 ) );
	geometry.setAttribute( 'position', attribute( Float32BufferAttribute, position, 3 ) );
	if ( uvFirst ) geometry.setAttribute( 'uv', attribute( Float32BufferAttribute, uv, 2 ) );
	geometry.setAttribute( 'normal', attribute( Float32BufferAttribute, normal, 3 ) );
	if ( ! uvFirst ) geometry.setAttribute( 'uv', attribute( Float32BufferAttribute, uv, 2 ) );
	return true;

}

export function buildCircle( geometry, radius, segments, thetaStart, thetaLength ) {

	if ( ! finite( radius ) || ! count( segments ) || ! finite( thetaStart ) || ! finite( thetaLength ) ) return declined();
	const nv = segments + 2, ni = segments * 3;
	if ( open( geometry, nv, ni, 0 ) === false ) return declined();
	_k.solids_circle( radius, thetaStart, thetaLength, segments, _p, _n, _t, _i );
	return close( geometry, nv, ni );

}

export function buildRing( geometry, innerRadius, outerRadius, thetaSegments, phiSegments, thetaStart, thetaLength ) {

	if ( ! finite( innerRadius ) || ! finite( outerRadius ) || ! count( thetaSegments ) || ! count( phiSegments ) || ! finite( thetaStart ) || ! finite( thetaLength ) ) return declined();
	const nv = ( thetaSegments + 1 ) * ( phiSegments + 1 ), ni = thetaSegments * phiSegments * 6;
	if ( open( geometry, nv, ni, ( thetaSegments + 1 ) * 16 ) === false ) return declined();
	_k.solids_ring( innerRadius, outerRadius, thetaSegments, phiSegments, thetaStart, thetaLength, _x, _p, _n, _t, _i );
	return close( geometry, nv, ni );

}

export function buildCylinder( geometry, radiusTop, radiusBottom, height, radialSegments, heightSegments, openEnded, thetaStart, thetaLength ) {

	if ( ! finite( radiusTop ) || ! finite( radiusBottom ) || ! finite( height ) || ! count( radialSegments ) || ! count( heightSegments ) || ! finite( thetaStart ) || ! finite( thetaLength ) ) return declined();

	const top = openEnded === false && radiusTop > 0, bottom = openEnded === false && radiusBottom > 0, caps = ( top ? 1 : 0 ) + ( bottom ? 1 : 0 );
	const nv = ( radialSegments + 1 ) * ( heightSegments + 1 ) + caps * ( 2 * radialSegments + 1 );
	const most = radialSegments * heightSegments * 6 + caps * radialSegments * 3;
	if ( open( geometry, nv, most, ( radialSegments + 1 ) * 24 ) === false ) return declined();

	const torso = _k.solids_cylinder( radiusTop, radiusBottom, height, radialSegments, heightSegments, openEnded === false ? 0 : 1, thetaStart, thetaLength, _x, _p, _n, _t, _i );
	const groups = [ torso, 0 ];
	if ( top ) groups.push( radialSegments * 3, 1 );
	if ( bottom ) groups.push( radialSegments * 3, 2 );
	return close( geometry, nv, torso + caps * radialSegments * 3, groups );

}

/** `segments` floored and `phiLength` clamped by the caller. */
export function buildLathe( geometry, points, segments, phiStart, phiLength ) {

	if ( Array.isArray( points ) === false || ! count( segments ) || ! finite( phiStart ) || ! finite( phiLength ) ) return declined();

	const n = points.length;
	if ( n < 2 ) return declined(); // stock throws, or makes empty buffers
	const xy = new Array( n * 2 );

	for ( let j = 0; j < n; j ++ ) {

		const p = points[ j ];
		if ( p === null || p === undefined ) return declined();
		const x = p.x, y = p.y;
		if ( ! finite( x ) || ! finite( y ) ) return declined();
		xy[ j * 2 ] = x; xy[ j * 2 + 1 ] = y;

	}

	const nv = n * ( segments + 1 ), ni = segments * ( n - 1 ) * 6;
	if ( open( geometry, nv, ni, n * 32 ) === false ) return declined();
	slab.F64.set( xy, _x >>> 3 );
	_k.solids_lathe( _x, n, segments, phiStart, phiLength, _x + n * 16, _p, _n, _t, _i );
	return close( geometry, nv, ni, null, true );

}

export function buildTorus( geometry, radius, tube, radialSegments, tubularSegments, arc, thetaStart, thetaLength ) {

	if ( ! finite( radius ) || ! finite( tube ) || ! count( radialSegments ) || ! count( tubularSegments ) || ! finite( arc ) || ! finite( thetaStart ) || ! finite( thetaLength ) ) return declined();
	const nv = ( radialSegments + 1 ) * ( tubularSegments + 1 ), ni = radialSegments * tubularSegments * 6;
	if ( open( geometry, nv, ni, ( tubularSegments + 1 ) * 40 ) === false ) return declined();
	_k.solids_torus( radius, tube, radialSegments, tubularSegments, arc, thetaStart, thetaLength, _x, _p, _n, _t, _i );
	return close( geometry, nv, ni );

}

export function buildTorusKnot( geometry, radius, tube, tubularSegments, radialSegments, p, q ) {

	if ( ! finite( radius ) || ! finite( tube ) || ! count( tubularSegments ) || ! count( radialSegments ) || ! finite( p ) || ! finite( q ) ) return declined();
	const nv = ( radialSegments + 1 ) * ( tubularSegments + 1 ), ni = radialSegments * tubularSegments * 6;
	if ( open( geometry, nv, ni, ( radialSegments + 1 ) * 24 ) === false ) return declined();
	_k.solids_knot( radius, tube, tubularSegments, radialSegments, p, q, _x, _p, _n, _t, _i );
	return close( geometry, nv, ni );

}

/** Every parameter but `radius` already clamped by the caller. */
const CAPSULE_R188 = false;
export function buildCapsule( geometry, radius, height, capSegments, radialSegments, heightSegments ) {

	if ( CAPSULE_R188 === false ) return declined(); // r188 turned the sign of the caps' uOffset; the kernel's is r187's (3rs/UPSTREAM.md)

	if ( ! finite( radius ) || ! finite( height ) || ! count( capSegments ) || ! count( radialSegments ) || ! count( heightSegments ) ) return declined();
	const rows = capSegments * 2 + heightSegments;
	const nv = ( rows + 1 ) * ( radialSegments + 1 ), ni = rows * radialSegments * 6;
	if ( open( geometry, nv, ni, ( radialSegments + 1 ) * 24 ) === false ) return declined();
	_k.solids_capsule( radius, height, capSegments, radialSegments, heightSegments, _x, _p, _n, _t, _i );
	return close( geometry, nv, ni );

}

// A copy of an Array or typed array when all of it is finite numbers, else null.
function numbers( list ) {

	if ( Array.isArray( list ) === false && ( ArrayBuffer.isView( list ) === false || list instanceof DataView ) ) return null;
	const n = list.length, out = new Array( n );

	for ( let i = 0; i < n; i ++ ) {

		const v = list[ i ];
		if ( ! finite( v ) ) return null;
		out[ i ] = v;

	}

	return out;

}

/** position, normal (the same numbers: the caller goes on to compute or normalize them, as stock does) and uv. */
export function buildPolyhedron( geometry, vertices, indices, radius, detail ) {

	if ( ! finite( radius ) || ! Number.isInteger( detail ) || detail < 0 || detail > 8192 || organOff( 'solids' ) ) return declined();

	const v = numbers( vertices ), idx = v === null ? null : numbers( indices );
	if ( idx === null ) return declined();
	const ni = idx.length;
	if ( ni === 0 || ni % 3 !== 0 ) return declined();
	for ( let i = 0; i < ni; i ++ ) if ( ! ( idx[ i ] >= 0 && Number.isInteger( idx[ i ] ) && idx[ i ] * 3 + 2 < v.length ) ) return declined();

	const nv = ni * ( detail + 1 ) * ( detail + 1 );
	const rows = v.length * 8, list = rows + ( detail + 2 ) * 80;
	const extra = Math.ceil( ( list + ni * 4 ) / 8 ) * 8;
	if ( nv < MIN_VERTICES || mathStock() === false || ( _x = take( extra + nv * 20 ) ) === 0 ) return declined();

	slab.F64.set( v, _x >>> 3 );
	slab.U32.set( idx, ( _x + list ) >>> 2 );
	_p = _x + extra;
	_t = _p + nv * 12;
	_k.solids_polyhedron( _x, _x + list, ni, radius, detail, _x + rows, _p, _t );
	crossed( 1 );
	const position = f32( _p, nv * 3 ), normal = position.slice(), uv = f32( _t, nv * 2 );
	give();
	coverage.handled ++;

	geometry.setAttribute( 'position', attribute( Float32BufferAttribute, position, 3 ) );
	geometry.setAttribute( 'normal', attribute( Float32BufferAttribute, normal, 3 ) );
	geometry.setAttribute( 'uv', attribute( Float32BufferAttribute, uv, 2 ) );
	return true;

}

// ---- edges ----------------------------------------------------------------------------------------------------------

// 0: no index, 2 / 4: bytes per index, - 1: not one the kernel reads
function indexKind( a ) {

	if ( a === null ) return 0;
	if ( a === undefined || a.isBufferAttribute !== true || ! a.array || a.normalized !== false || a.itemSize !== 1 || a.getX !== S.getX ) return - 1;
	const c = a.array.constructor;
	return c === Uint16Array ? 2 : ( c === Uint32Array ? 4 : - 1 );

}

function positionOk( a ) {

	return a !== null && a !== undefined && a.isBufferAttribute === true && a.normalized === false && !! a.array && a.array.constructor === Float32Array &&
		Number.isInteger( a.itemSize ) && a.itemSize >= 3 && a.getX === S.getX && a.getY === S.getY && a.getZ === S.getZ;

}

// A power of two of cells, at most half of them ever full.
function cells( n ) {

	let c = 4;
	while ( c < n * 2 ) c *= 2;
	return c;

}

/**
 * The position attribute of an EdgesGeometry (groups null, `n` corners from the first) or a WireframeGeometry (groups:
 * [ first corner, corners ]*, `n` corners in all). `threshold`: cosine of the angle, for the former.
 */
function buildEdgeList( geometry, position, index, n, groups, threshold ) {

	const kind = indexKind( index );
	if ( kind < 0 || positionOk( position ) === false || organOff( 'solids' ) || edgeMathStock() === false ) return declined();

	const array = position.array, stride = position.itemSize, vertices = Math.floor( array.length / stride );
	if ( vertices > n * 16 ) return declined(); // a few triangles of a large shared buffer: stock need not copy it all
	if ( groups === null && n > ( index === null ? vertices : index.array.length ) ) return declined();

	const vcells = cells( Math.min( vertices, n ) ), ecells = cells( n );
	const nEntries = ( groups === null ? 3 : 2 ) * n;
	const nNormals = groups === null ? n : 0;

	// work area, reused for the result (at most one edge of 24 bytes per corner); then what the kernel reads to make it
	const names = nNormals * 8, vtable = names + vertices * 4, etable = vtable + vcells * 4, entries = etable + ecells * 4;
	const work = Math.ceil( Math.max( entries + nEntries * 4, n * 24 ) / 8 ) * 8;
	const pos = work, idx = pos + array.length * 4, out = idx + Math.ceil( ( kind === 0 ? 0 : index.array.length * kind ) / 4 ) * 4, list = out + n * 8;
	const x = take( list + ( groups === null ? 0 : groups.length * 4 ) );
	if ( x === 0 ) return declined();

	const U32 = slab.U32;
	U32.fill( 0, ( x + names ) >>> 2, ( x + entries ) >>> 2 );
	slab.F32.set( array, ( x + pos ) >>> 2 );
	if ( kind === 2 ) slab.U16.set( index.array, ( x + idx ) >>> 1 ); else if ( kind === 4 ) U32.set( index.array, ( x + idx ) >>> 2 );

	let edges;

	if ( groups === null ) {

		edges = _k.solids_edges( x + pos, stride, vertices, x + idx, kind, n, threshold, x + names, x + vtable, vcells - 1, x + etable, ecells - 1, x + entries, x, x + out );

	} else {

		U32.set( groups, ( x + list ) >>> 2 );
		edges = _k.solids_wireframe( x + pos, stride, vertices, x + idx, kind, x + list, groups.length / 2, x + names, x + vtable, vcells - 1, x + etable, ecells - 1, x + entries, x + out );

	}

	if ( edges < 0 ) { give(); return declined(); } // an index past the end: stock reads undefined there

	_k.solids_gather( x + pos, stride, x + out, edges * 2, x );
	crossed( 2 );
	const result = f32( x, edges * 6 );
	give();
	coverage.handled ++;
	geometry.setAttribute( 'position', attribute( Float32BufferAttribute, result, 3 ) );
	return true;

}

export function buildEdges( geometry, index, position, indexCount, thresholdDot ) {

	if ( ! ( indexCount >= 0 ) || ! Number.isInteger( indexCount / 3 ) || index === undefined ) return declined();
	return buildEdgeList( geometry, position, index, indexCount, null, thresholdDot );

}

export function buildWireframe( geometry, source ) {

	const index = source.index, position = source.attributes.position;
	if ( position === undefined || index === undefined ) return declined();

	const list = [];
	let n = 0;

	if ( index === null ) {

		n = position.count;
		if ( ! Number.isInteger( n / 3 ) || n < 0 || ! positionOk( position ) || n * position.itemSize > position.array.length ) return declined();
		list.push( 0, n );

	} else {

		if ( indexKind( index ) < 0 ) return declined();
		const groups = source.groups, l = groups.length;

		for ( let i = 0; i < ( l === 0 ? 1 : l ); i ++ ) {

			const start = l === 0 ? 0 : groups[ i ].start, count = l === 0 ? index.count : groups[ i ].count;
			if ( ! Number.isInteger( start ) || ! Number.isInteger( count ) || start < 0 || count < 0 ) return declined();
			const corners = Math.ceil( count / 3 ) * 3;
			if ( start + corners > index.array.length ) return declined();
			list.push( start, corners );
			n += corners;

		}

	}

	return buildEdgeList( geometry, position, index, n, list, 0 );

}
