// 3rs organ "picking": the ray loops that the raycast organ (BVH over plain triangle meshes) and batched (instances) hand
// to stock. Kernel: 3rs/kernel/src/pick.rs, in the raycast module. Only Raycaster imports this file (see pick.js).
//
//   Line / LineSegments / LineLoop / Points.raycast   the loop over the geometry
//   Mesh._computeIntersections                        every triangle, for morphed and skinned meshes, integer, interleaved
//                                                     or non-finite positions, and geometries not worth a BVH
//
// Nothing is cached: each call copies what it reads into a scratch block, so results follow the live data as stock's do.
// The kernel only picks candidates; three's own per-hit code then runs on each, in stock's order, and builds the
// record. That is only right while nobody changes the scene between two hits. Inputs through which user code could run
// there (accessor properties, overridden getters, a patched push) are looked for before the first hit and go to stock.
//
// Columns: none. No user object is referenced between calls.
//
// Switches: __3RS.off with 'picking', or 'raycast' (the BVH too).
//           __3RS.alwaysWasm = true (read at load): no minimum sizes (tests)

import { slab, organOff, worldOf, kSlot, XF_WORLD, MEM_F64, MEM_U8, HANDED_WORLD } from './slab.js';
import { own, stockReads } from './getters.js';
import { raycastKernel, raycastMesh, raycastRelease, raycastSlow, raycastWasm, minTriangles } from './raycast.js';
import { RAYCAST_WASM } from './raycast.wasm.js';
import { pick } from './pick.js';
import { BackSide, FrontSide } from '../constants.js';
import { Ray } from '../math/Ray.js';
import { Sphere } from '../math/Sphere.js';
import { Vector3 } from '../math/Vector3.js';
import { Vector4 } from '../math/Vector4.js';

// Below these sizes stock's loop is at least as quick (measured: 3rs/reports/picking.md).
const MIN = /*@__PURE__*/ ( () => ( globalThis.__3RS || {} ).alwaysWasm === true )() ? { segments: 1, points: 1, triangles: 1, deformed: 1, bones: 0 } : { segments: 32, points: 48, triangles: 24, deformed: 16, bones: 0.125 };

/** Escape-hatch coverage (3rs/gate/README.md): calls the kernel answered / calls it left to stock's loop (not those the hooks found too small). */
export const coverage = { handled: 0, declined: 0 };
function tally( done ) {

	if ( done ) coverage.handled ++; else coverage.declined ++;
	if ( size > 1 << 20 && busy === false ) room( 0 ); // a large block is given back
	return done;

}

// three's own methods, as they are when this module loads. (Those of the classes that can be hit, and of the attributes,
// come from the classes themselves: getters.js.)
const _stock = /*@__PURE__*/ ( ( r = Ray.prototype, s = Sphere.prototype ) => ( {
	sphere: r.intersectSphere, move: s.applyMatrix4, inside: s.containsPoint,
	triangle: r.intersectTriangle, segment: r.distanceSqToSegment, point: r.distanceSqToPoint, read: Vector3.prototype.fromBufferAttribute, read4: Vector4.prototype.fromBufferAttribute, push: Array.prototype.push
} ) )();

// ---- copies in the scratch block ------------------------------------------------------------------------------------

let busy = false; // one user at a time: user code that runs inside (an accessor property) and casts again gets stock
let block = 0, size = 0;
let P = 0, N = 0, IDX = 0, M = 0, OUT = 0; // vertices, how many; indices (0: none), how many; candidates

// The block, of at least that many bytes; 0: none. Throws when the memory is exhausted.
function room( bytes ) {

	if ( bytes > size || bytes === 0 ) {

		if ( block !== 0 ) slab.free( block );
		block = size = 0;
		if ( bytes !== 0 ) {

			bytes = Math.max( bytes, 8192 );
			block = slab.mallocRaw( bytes ); size = bytes;

		}

	}

	return block;

}

// Vertices [ first, first + N ) of an attribute as f64s, `wide` each. Another layout than a plain typed array goes through
// three's own accessors. Throws when the accessors are not three's, or there is no attribute.
function copy( a, wide, first, at ) {

	if ( stockReads( a ) === false ) throw new TypeError();
	const F64 = slab.F64, from = first * wide, to = from + N * wide;
	at /= 8;

	if ( a.itemSize === wide && ! a.normalized && a.isInterleavedBufferAttribute !== true && a.array.length >= to ) {

		F64.set( a.array.subarray( from, to ), at );

	} else {

		for ( let i = first; i < first + N; i ++ ) {

			F64[ at ++ ] = a.getX( i ); F64[ at ++ ] = a.getY( i ); F64[ at ++ ] = a.getZ( i );
			if ( wide === 4 ) F64[ at ++ ] = a.getW( i );

		}

	}

}

// Copies the drawn range [ start, end ) of a geometry and, for a mesh, puts every vertex where getVertexAttribute( 'position' ) does
// (`skin`: SkinnedMesh's, else Mesh's).
// Returns the kernel; null: stock.
function load( geometry, start, end, mesh, skin ) {

	const index = geometry.index, position = geometry.attributes.position, m = end - start;
	if ( busy || organOff( 'picking' ) || organOff( 'raycast' ) || Vector3.prototype.fromBufferAttribute !== _stock.read || Vector4.prototype.fromBufferAttribute !== _stock.read4 ) return null;
	const n = index !== null ? position.count : m;
	if ( ! Number.isInteger( start ) || ! Number.isInteger( n ) || ! Number.isInteger( m ) || end > ( index || position ).count ) return null;
	if ( index !== null && ( n < 0 || n > 4 * m + 1024 || index.isInterleavedBufferAttribute === true || index.normalized || index.itemSize !== 1 || stockReads( index ) === false || end > index.array.length ) ) return null; // (few indices into many vertices: the copy would cost more than the loop)
	const k = raycastKernel();
	if ( k === null ) return null;
	busy = true;

	try {

		const g = geometry.morphAttributes.position, influences = mesh !== null && g ? mesh.morphTargetInfluences : undefined;
		const skeleton = skin ? mesh.skeleton : null;
		const nb = skeleton !== null ? skeleton.bones.length : 0;
		P = room( n * ( 24 + ( influences ? 48 : 0 ) + ( skeleton !== null ? 64 : 0 ) ) + nb * 256 + 256 + m * 8 );
		N = n; M = m;
		let at = P + n * 24;
		copy( position, 3, index !== null ? 0 : start, P );

		if ( influences ) {

			const sum = at, target = at + n * 24;
			slab.F64.fill( 0, sum / 8, target / 8 );

			for ( let i = 0; i < g.length; i ++ ) {

				if ( influences[ i ] === 0 ) continue;
				copy( g[ i ], 3, index !== null ? 0 : start, target );
				k.pick_morph( sum, target, P, n * 3, influences[ i ], geometry.morphTargetsRelative ? 1 : 0 );

			}

			k.pick_morph( P, sum, 0, n * 3, 1, 1 );
			at = target + n * 24;

		}

		if ( skeleton !== null ) {

			const bones = at + n * 64;
			copy( geometry.attributes.skinIndex, 4, index !== null ? 0 : start, at );
			copy( geometry.attributes.skinWeight, 4, index !== null ? 0 : start, at + n * 32 );
			let b = bones / 8;

			for ( let i = 0; i < nb; i ++, b += 32 ) {

				const world = worldOf( skeleton.bones[ i ] ).elements; // may grow the memory: before slab.F64 is read
				slab.F64.set( skeleton.boneInverses[ i ].elements, b );
				slab.F64.set( world, b + 16 );

			}

			slab.F64.set( mesh.bindMatrix.elements, b );
			slab.F64.set( mesh.bindMatrixInverse.elements, b + 16 );
			if ( k.pick_skin( P, n, at, at + n * 32, bones, nb, b * 8 ) !== 0 ) return null;
			at = b * 8 + 256;

		}

		IDX = 0;
		if ( index !== null ) {

			const a = index.array;
			if ( ! ( a instanceof Uint16Array || a instanceof Uint32Array || a instanceof Uint8Array ) ) return null;
			slab.U32.set( a.subarray( start, end ), at / 4 ); IDX = at; at += m * 4;

		}

		OUT = at;
		return k;

	} catch ( e ) {

		return null; // no memory, or an input stock throws at, or something else than three's own data

	} finally {

		busy = false;
		slab.crossings ++;

	}

}

// the candidates' numbers, or null: stock
function result( found ) {

	found >>>= 0;
	return found === STOCK ? null : slab.U32.slice( OUT / 4, OUT / 4 + found );

}

const STOCK = 0xffffffff, LOOP = 0xfffffffe;

// ---- is there user code between two hits? -----------------------------------------------------------------------------

function isData( o, ...names ) {

	return names.every( name => {

		const d = Object.getOwnPropertyDescriptor( o, name );
		return d !== undefined && 'value' in d;

	} );

}

function plain( raycaster, intersects, geometry ) {

	const a = geometry.attributes, m = geometry.morphAttributes; // (skinIndex and skinWeight, which a normal goes through: copy)
	return Array.isArray( intersects ) && intersects.push === _stock.push && isData( raycaster, 'near', 'far', 'ray', 'params' ) && isData( raycaster.ray, 'origin', 'direction' ) &&
		isData( geometry, 'index', 'drawRange', 'boundingBox', 'attributes', 'morphAttributes' ) && [ a.uv, a.uv1, a.normal ].concat( m.uv, m.uv1, m.normal ).every( x => ! x || stockReads( x ) );

}

// ---- the loops ----------------------------------------------------------------------------------------------------------

/** The loop of Line.raycast. `check`: Line.js's checkIntersection. True when done. */
function lines( object, raycaster, intersects, ray, limit, check ) {

	const geometry = object.geometry, index = geometry.index, dr = geometry.drawRange, o = ray.origin, d = ray.direction;
	const start = Math.max( 0, dr.start ), end = Math.min( ( index || geometry.attributes.position ).count, dr.start + dr.count );
	if ( ! Number.isFinite( o.x + o.y + o.z + d.x + d.y + d.z ) ) return tally( false ); // every segment would be a candidate, and three's code would look at each again
	const k = end - start >= MIN.segments && ray.distanceSqToSegment === _stock.segment ? load( geometry, start, end, null, false ) : null;
	const list = k !== null ? result( k.pick_lines( P, N, IDX, M, o.x, o.y, o.z, d.x, d.y, d.z, limit, OUT, object.isLineSegments ? 2 : 1, object.isLineLoop ? 1 : 0 ) ) : null;
	if ( list === null || ( list.length > 0 && plain( raycaster, intersects, geometry ) === false ) ) return tally( false );

	for ( const c of list ) {

		const i = c === LOOP ? end - 1 : start + c, j = c === LOOP ? start : i + 1;
		const hit = check( object, raycaster, ray, limit, index !== null ? index.getX( i ) : i, index !== null ? index.getX( j ) : j, i );
		if ( hit ) intersects.push( hit );

	}

	return tally( true );

}

/** The loop of Points.raycast. `test`: Points.js's testPoint, `point` its scratch vector. */
function points( object, raycaster, intersects, ray, limit, matrixWorld, test, point ) {

	const geometry = object.geometry, index = geometry.index, position = geometry.attributes.position, dr = geometry.drawRange, o = ray.origin, d = ray.direction;
	const start = Math.max( 0, dr.start ), end = Math.min( ( index || position ).count, dr.start + dr.count );
	const k = end - start >= MIN.points && ray.distanceSqToPoint === _stock.point ? load( geometry, start, end, null, false ) : null;
	const list = k !== null ? result( k.pick_points( P, N, IDX, M, o.x, o.y, o.z, d.x, d.y, d.z, limit, OUT ) ) : null;
	if ( list === null || ( list.length > 0 && plain( raycaster, intersects, geometry ) === false ) ) return tally( false );

	for ( const c of list ) {

		const i = index !== null ? index.getX( start + c ) : start + c;
		test( point.fromBufferAttribute( position, i ), i, limit, matrixWorld, raycaster, intersects, object );

	}

	return tally( true );

}

const UNKNOWN = 0, MISSED = 1, REACHED = 2;

/**
 * The first half of Mesh.raycast: does the ray reach the mesh's bounding sphere? With three's arithmetic, operation for
 * operation, on the world matrix where the kernel left it, without filling the object's Matrix4. UNKNOWN when that is not to be
 * known here: three's own code then looks.
 * MISSED also for a matrix of zeros (an instance never placed) when three's code would only find out that nothing can be hit:
 * the sphere passes as NaN there, and every triangle is tried.
 */
function reach( object, raycaster ) {

	const geometry = object.geometry;
	if ( geometry === undefined || geometry === null || object.material === undefined ) return UNKNOWN; // three's code returns, or throws
	const sphere = geometry.boundingSphere;
	if ( sphere === null || Ray.prototype.intersectSphere !== _stock.sphere || Sphere.prototype.applyMatrix4 !== _stock.move || Sphere.prototype.containsPoint !== _stock.inside ) return UNKNOWN;

	const h = object[ kSlot ];
	let e = MEM_F64, b = 0;
	if ( h !== undefined && h.mw !== null && h.wv !== - 1 && ( MEM_U8[ h.f + 1 ] & HANDED_WORLD ) === 0 ) b = h.x + XF_WORLD;
	else e = worldOf( object ).elements; // three keeps it, user code holds it, or it has not been looked at yet

	const e0 = e[ b ], e1 = e[ b + 1 ], e2 = e[ b + 2 ], e4 = e[ b + 4 ], e5 = e[ b + 5 ], e6 = e[ b + 6 ], e8 = e[ b + 8 ], e9 = e[ b + 9 ], e10 = e[ b + 10 ];

	const { near, far, ray } = raycaster, o = ray.origin, d = ray.direction, c = sphere.center, x = c.x, y = c.y, z = c.z;

	// Sphere.applyMatrix4
	const w = 1 / ( e[ b + 3 ] * x + e[ b + 7 ] * y + e[ b + 11 ] * z + e[ b + 15 ] );
	const cx = ( e0 * x + e4 * y + e8 * z + e[ b + 12 ] ) * w, cy = ( e1 * x + e5 * y + e9 * z + e[ b + 13 ] ) * w, cz = ( e2 * x + e6 * y + e10 * z + e[ b + 14 ] ) * w;
	const r = sphere.radius * Math.sqrt( Math.max( e0 * e0 + e1 * e1 + e2 * e2, e4 * e4 + e5 * e5 + e6 * e6, e8 * e8 + e9 * e9 + e10 * e10 ) );

	// Ray.recast, Sphere.containsPoint, Ray.intersectSphere
	const dx = d.x, dy = d.y, dz = d.z, ox = o.x + dx * near, oy = o.y + dy * near, oz = o.z + dz * near;
	const vx = cx - ox, vy = cy - oy, vz = cz - oz, vv = vx * vx + vy * vy + vz * vz, rr = r * r;
	if ( r < 0 ) return MISSED;

	if ( ! ( rr > 0 ) && e0 === 0 && e5 === 0 && e10 === 0 && e1 === 0 && e2 === 0 && e4 === 0 && e6 === 0 && e8 === 0 && e9 === 0 && vv !== vv &&
		Number.isFinite( dx + dy + dz + e[ b + 3 ] + e[ b + 7 ] + e[ b + 11 ] + e[ b + 12 ] + e[ b + 13 ] + e[ b + 14 ] + e[ b + 15 ] ) ) return nothing( object, geometry ) ? MISSED : UNKNOWN;

	if ( vv <= rr ) return REACHED;
	const t = vx * dx + vy * dy + vz * dz, d2 = vv - t * t;
	if ( d2 > rr ) return MISSED;
	const half = Math.sqrt( rr - d2 ), t0 = t - half, t1 = t + half;
	if ( t1 < 0 ) return MISSED;
	const s = t0 < 0 ? t1 : t0, px = ox - ( ox + dx * s ), py = oy - ( oy + dy * s ), pz = oz - ( oz + dz * s );
	return px * px + py * py + pz * pz > ( far - near ) ** 2 ? MISSED : REACHED;

}

// The inverse of a matrix whose upper 3 x 3 is all zeros is all zeros, and the ray it gives has no direction: intersectTriangle
// says null, whatever the origin. (A direction of NaN it lets through: every triangle is then a hit.) True when three's loop would do nothing but find that out: everything it calls on the way
// is three's, and nothing it reads is missing, so that it would throw.
function nothing( object, geometry ) {

	const proto = own.mesh.proto, index = geometry.index, position = geometry.attributes.position, morphs = geometry.morphAttributes.position, material = object.material;
	if ( object.getVertexAttribute !== own.mesh.getVertexAttribute || object._computeIntersections !== own.mesh._computeIntersections || proto.getVertexAttribute !== own.mesh.getVertexAttribute ) return false;
	if ( Ray.prototype.intersectTriangle !== _stock.triangle || Vector3.prototype.fromBufferAttribute !== _stock.read || organOff( 'picking' ) || organOff( 'raycast' ) ) return false;
	if ( position === undefined || stockReads( position ) === false || ( index !== null && stockReads( index ) === false ) || filled( position ) === false || ( index !== null && filled( index ) === false ) ) return false;
	if ( morphs && object.morphTargetInfluences ) for ( const m of morphs ) if ( ! m || stockReads( m ) === false || filled( m ) === false ) return false;
	if ( Array.isArray( material ) === false ) return sided( material );
	for ( const g of geometry.groups ) if ( sided( material[ g.materialIndex ] ) === false ) return false;
	return true;

}

// reading it cannot throw
function filled( a ) { return ( a.isInterleavedBufferAttribute === true ? a.data.array : a.array ) != null; }

// a material whose side is a value, not user code
function sided( m ) {

	const d = m ? Object.getOwnPropertyDescriptor( m, 'side' ) : undefined;
	return d !== undefined && 'value' in d;

}

/** Mesh._computeIntersections. `check`: Mesh.js's checkGeometryIntersection. */
function mesh( object, raycaster, intersects, ray, check ) {

	const geometry = object.geometry, drawn = geometry.index || geometry.attributes.position;
	if ( drawn === undefined || ! ( Math.min( drawn.count, geometry.drawRange.count ) >= 3 * Math.min( minTriangles, MIN.deformed ) ) ) return tally( false ); // too few triangles for either kernel, the usual case first

	const three = own.mesh.getVertexAttribute, f = object.getVertexAttribute; // (three's loop does not ask getVertexPosition since r188)
	if ( ray.intersectTriangle !== _stock.triangle || Vector3.prototype.fromBufferAttribute !== _stock.read ) return false;
	if ( own.mesh.proto.getVertexAttribute !== three ) return tally( false ); // SkinnedMesh's calls it

	// a ray that is not finite (a flat mesh gives one) goes to three's loop before anything is copied or compared
	const o = ray.origin, d = ray.direction;
	if ( ! Number.isFinite( o.x + o.y + o.z + d.x + d.y + d.z ) ) return tally( false );
	if ( f === three && raycastMesh( object, raycaster, intersects, ray, check ) ) return true;

	// what the BVH declined (morphed, skinned, integer positions ...): every triangle in one call
	if ( ! ( drawn.count >= 3 * MIN.deformed ) ) return tally( false ); // the least of the minimums, first
	const skin = own.skin !== null && f === own.skin.getVertexAttribute && object.applyBoneTransform === own.skin.applyBoneTransform;
	const done = tally( ( f === three || skin ) && triangles( object, raycaster, intersects, ray, check, skin, drawn ) );
	if ( done === false ) raycastSlow( object.geometry );
	return done;

}

function triangles( object, raycaster, intersects, ray, check, skin, drawn ) {

	const geometry = object.geometry, material = object.material, index = geometry.index, groups = geometry.groups, dr = geometry.drawRange, o = ray.origin, d = ray.direction;
	const multi = Array.isArray( material ), ranges = [];
	const min = skin || geometry.morphAttributes.position !== undefined ? MIN.deformed + ( skin && object.skeleton ? MIN.bones * object.skeleton.bones.length : 0 ) : MIN.triangles;
	if ( ! material || ! ( drawn.count >= 3 * min ) ) return false;
	if ( ! Number.isFinite( o.x + o.y + o.z + d.x + d.y + d.z ) || ( skin && ( ! object.skeleton || ( d.x === 0 && d.y === 0 && d.z === 0 ) ) ) ) return false; // (the last two: stock may throw)

	// one range per stock loop: [ start, end ) in steps of 3
	let lo = Infinity, hi = 0, tris = 0;

	for ( let i = 0, l = multi ? groups.length : 1; i < l; i ++ ) {

		const group = multi ? groups[ i ] : null, m = multi ? material[ group.materialIndex ] : material;
		const start = Math.max( multi ? group.start : 0, dr.start ), end = Math.min( drawn.count, multi ? group.start + group.count : Infinity, dr.start + dr.count );
		if ( ! ( end > start ) ) continue;
		const n = 3 * Math.ceil( ( end - start ) / 3 );
		if ( ! m || isData( m, 'side' ) === false || ! Number.isInteger( start ) || start < 0 || start + n > drawn.count ) return false; // (the last two: stock reads outside the data)
		ranges.push( { start, n, m, group, list: null } );
		tris += n / 3; lo = Math.min( lo, start ); hi = Math.max( hi, start + n );

	}

	const k = tris >= min ? load( geometry, lo, hi, object, skin ) : null;
	if ( k === null ) return false;
	let found = 0;

	for ( const r of ranges ) {

		const s = r.start - lo;
		r.list = result( k.pick_tris( IDX !== 0 ? P : P + s * 24, IDX !== 0 ? N : r.n, IDX !== 0 ? IDX + s * 4 : 0, r.n, o.x, o.y, o.z, d.x, d.y, d.z, r.m.side === BackSide ? 1 : r.m.side === FrontSide ? 0 : 2, OUT ) );
		if ( r.list === null ) return false;
		found += r.list.length;

	}

	if ( found > 0 && plain( raycaster, intersects, geometry ) === false ) return false;
	const { uv, uv1, normal } = geometry.attributes;

	for ( const r of ranges ) for ( const c of r.list ) {

		const j = r.start + 3 * c, at = i => index !== null ? index.getX( i ) : i;
		const hit = check( object, r.m, raycaster, ray, uv, uv1, normal, at( j ), at( j + 1 ), at( j + 2 ) );
		if ( ! hit ) continue;
		hit.faceIndex = Math.floor( j / 3 );
		if ( multi ) hit.face.materialIndex = r.group.materialIndex;
		intersects.push( hit );

	}

	return true;

}

const rays = { min: MIN, reach, mesh, lines, points, release: raycastRelease };

/** Called by Raycaster's constructor: from here on the hooks of the classes find the organs, and those their module. */
export function bindRays() {

	pick.rays = rays;
	raycastWasm( RAYCAST_WASM );

}
