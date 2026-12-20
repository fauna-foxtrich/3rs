// 3rs organ: raycast. The triangle stage of Mesh.raycast (Mesh.prototype._computeIntersections).
//
// A geometry's index + position data is copied into wasm memory once, a BVH is built over the
// triangles stock would iterate (3rs/kernel/src/raycast.rs), and each ray is one wasm call that
// returns the triangles whose Ray.intersectTriangle succeeds, in stock's order. Stock's own
// checkGeometryIntersection then builds every hit from the live attributes, so distance, point,
// face, uv, uv1, normal and barycoord are produced by the same code as before.
//
// Columns (per BufferGeometry, not per Object3D; none are added to the slab):
//   geometry[ kCache ]  JS object   written here on first raycast   read here
//     -> one block in this module's own wasm memory:
//        header    64 bytes     kernel `Geom`
//        ranges    u32 x 3 per material range (start, triangle count, ordinal base)
//        index     u32 per index (absent when non-indexed)
//        position  f32 x 3 per vertex
//        prims     u32 per triangle (BVH leaf order, then the always-tested slivers)
//        nodes     32 bytes per BVH node
//
// Memory: the slab's memory is fixed-size and must never grow (its views would detach), so this
// organ instantiates the same kernel module a second time over its own growable memory.
// SCAFFOLD: remove the second instance when the seam gives organs a growable arena.

import { KERNEL_WASM_BASE64 } from './kernel.wasm.js';
import { BackSide, FrontSide } from '../constants.js';

const kCache = Symbol( '3rs_raycast' );

const CFG = globalThis.__3RS || {};

// Below this many triangles stock's loop is cheaper than a crossing. alwaysWasm (unit tests) forces 0.
let minTriangles = CFG.alwaysWasm === true ? 0 : ( CFG.raycastMinTriangles !== undefined ? CFG.raycastMinTriangles : 16 );

const RAY_MAX = 1e50, DIR_MIN = 1e-50; // no intermediate of intersectTriangle can overflow inside these
const W_SAFE = 2 ** - 45; // BVH triangles must be wider than this times ( |origin| + |mesh| )
const SAMPLES = 16;

const READY = 1, UNSUPPORTED = 2, COOLING = 3;

// ---- wasm instance + allocator ---------------------------------------------------------------

let ex = null, memory = null;
let U8, U32, F32, F64;
let brk = 0;
const freeList = []; // { p, n }, sorted by p
let rayPtr = 0, outPtr = 0, outCap = 0, modesPtr = 0, modesCap = 0;

const stats = { crossings: 0, builds: 0, buildMs: 0, queries: 0, stock: 0, liveBytes: 0, geometries: 0 };

function views() {

	const b = memory.buffer;
	U8 = new Uint8Array( b ); U32 = new Uint32Array( b ); F32 = new Float32Array( b ); F64 = new Float64Array( b );

}

function boot() {

	const bin = Uint8Array.from( atob( KERNEL_WASM_BASE64 ), c => c.charCodeAt( 0 ) );
	memory = new WebAssembly.Memory( { initial: 32 } );
	ex = new WebAssembly.Instance( new WebAssembly.Module( bin ), { env: { memory } } ).exports;
	views();
	brk = ( ex.__heap_base.value + 15 ) & ~ 15;
	rayPtr = alloc( 48 );
	outCap = 1024; outPtr = alloc( outCap * 4 );
	modesCap = 64; modesPtr = alloc( modesCap );

}

function alloc( n ) {

	n = ( n + 15 ) & ~ 15;

	for ( let i = 0; i < freeList.length; i ++ ) {

		const f = freeList[ i ];

		if ( f.n >= n ) {

			const p = f.p;
			if ( f.n === n ) freeList.splice( i, 1 ); else {

				f.p += n; f.n -= n;

			}

			return p;

		}

	}

	const p = brk;
	const need = p + n - memory.buffer.byteLength;

	if ( need > 0 ) {

		memory.grow( Math.ceil( Math.max( need, memory.buffer.byteLength >> 3 ) / 65536 ) ); // throws RangeError when the address space is gone
		views();

	}

	brk = p + n;
	return p;

}

function release( p, n ) {

	n = ( n + 15 ) & ~ 15;
	let i = 0;
	while ( i < freeList.length && freeList[ i ].p < p ) i ++;
	freeList.splice( i, 0, { p, n } );

	if ( i + 1 < freeList.length && p + n === freeList[ i + 1 ].p ) {

		freeList[ i ].n += freeList[ i + 1 ].n; freeList.splice( i + 1, 1 );

	}

	if ( i > 0 && freeList[ i - 1 ].p + freeList[ i - 1 ].n === p ) {

		freeList[ i - 1 ].n += freeList[ i ].n; freeList.splice( i, 1 ); i --;

	}

	const last = freeList[ freeList.length - 1 ];
	if ( last.p + last.n === brk ) {

		brk = last.p; freeList.pop();

	}

}

function freeBlock( c ) {

	if ( c.ptr !== 0 ) {

		release( c.ptr, c.size );
		stats.liveBytes -= c.size;
		stats.geometries --;
		c.ptr = 0;

	}

}

const registry = typeof FinalizationRegistry !== 'undefined' ? new FinalizationRegistry( freeBlock ) : null;

// ---- cache key -------------------------------------------------------------------------------

function attrVersion( a ) {

	return a.isInterleavedBufferAttribute === true ? a.data.version : a.version;

}

function attrArray( a ) {

	return a.isInterleavedBufferAttribute === true ? a.data.array : a.array;

}

// true when the block built for c still describes what stock would iterate
function current( c, geometry, multi ) {

	const index = geometry.index, position = geometry.attributes.position, dr = geometry.drawRange;

	if ( c.index !== index || c.position !== position || c.multi !== multi ) return false;
	if ( c.drStart !== dr.start || c.drCount !== dr.count ) return false;
	if ( position === undefined ) return false;
	if ( c.posVersion !== attrVersion( position ) || c.posArray !== attrArray( position ) || c.posCount !== position.count ) return false;
	if ( index !== null && ( c.indexVersion !== index.version || c.indexArray !== index.array || c.indexCount !== index.count ) ) return false;

	if ( multi === true ) {

		const groups = geometry.groups, sig = c.groupSig;
		if ( groups.length * 2 !== sig.length ) return false;

		for ( let i = 0, l = groups.length; i < l; i ++ ) {

			if ( groups[ i ].start !== sig[ 2 * i ] || groups[ i ].count !== sig[ 2 * i + 1 ] ) return false;

		}

	}

	return true;

}

// Writes that skip `needsUpdate` do not bump `version`. Catch the usual ones anyway: a recomputed
// bounding sphere, and a spot check of a few vertices and indices against the copies.
function untouched( c, geometry ) {

	const s = geometry.boundingSphere;
	if ( s !== null && ( s.radius !== c.sr || s.center.x !== c.sx || s.center.y !== c.sy || s.center.z !== c.sz ) ) return false;

	const pa = c.posArray, ps = c.posSamples, stride = c.stride, offset = c.offset;

	for ( let k = 0; k < ps.length; k += 4 ) {

		const o = ps[ k ] * stride + offset;
		if ( pa[ o ] !== ps[ k + 1 ] || pa[ o + 1 ] !== ps[ k + 2 ] || pa[ o + 2 ] !== ps[ k + 3 ] ) return false;

	}

	const ia = c.indexArray, is = c.indexSamples;

	if ( ia !== null ) {

		for ( let k = 0; k < is.length; k += 2 ) if ( ia[ is[ k ] ] !== is[ k + 1 ] ) return false;

	}

	return true;

}

// ---- build -----------------------------------------------------------------------------------

function snapshot( c, geometry, multi ) {

	const index = geometry.index, position = geometry.attributes.position, dr = geometry.drawRange;

	c.index = index; c.position = position; c.multi = multi;
	c.drStart = dr.start; c.drCount = dr.count;
	c.posVersion = position !== undefined ? attrVersion( position ) : - 1;
	c.posArray = position !== undefined ? attrArray( position ) : null;
	c.posCount = position !== undefined ? position.count : - 1;
	c.indexVersion = index !== null ? index.version : - 1;
	c.indexArray = index !== null ? index.array : null;
	c.indexCount = index !== null ? index.count : - 1;
	c.groupSig = null;

	if ( multi === true ) {

		const groups = geometry.groups, sig = c.groupSig = new Array( groups.length * 2 );
		for ( let i = 0, l = groups.length; i < l; i ++ ) {

			sig[ 2 * i ] = groups[ i ].start; sig[ 2 * i + 1 ] = groups[ i ].count;

		}

	}

}

// One range per stock loop: [ start, end ) stepping 3, exactly as _computeIntersections bounds it.
// Returns the triangle count, or -1 when stock would read outside the data (it then computes with
// undefined; leave that to stock).
function addRange( c, group, start, end, limit ) {

	if ( ! ( end > start ) ) return 0; // also NaN: stock's loop does not run
	if ( ! Number.isInteger( start ) || start < 0 || ! Number.isInteger( end ) ) return - 1;

	const tris = Math.ceil( ( end - start ) / 3 );
	if ( start + 3 * ( tris - 1 ) + 2 >= limit ) return - 1;

	c.rangeGroup.push( group );
	c.rangeStart.push( start );
	c.rangeTris.push( tris );
	c.rangeBase.push( c.tris );
	c.tris += tris;
	return tris;

}

function plan( c, geometry, multi ) {

	const index = geometry.index, position = geometry.attributes.position, dr = geometry.drawRange;

	c.rangeGroup = []; c.rangeStart = []; c.rangeTris = []; c.rangeBase = []; c.tris = 0;

	if ( position === undefined ) return false;

	// what the copies can represent exactly
	const pa = attrArray( position );
	if ( ! ( pa instanceof Float32Array ) ) return false;
	const interleaved = position.isInterleavedBufferAttribute === true;
	if ( interleaved === false && position.isBufferAttribute !== true ) return false;
	c.stride = interleaved ? position.data.stride : position.itemSize;
	c.offset = interleaved ? position.offset : 0;
	if ( ! Number.isInteger( c.stride ) || ! Number.isInteger( c.offset ) || c.stride < 1 || c.offset < 0 ) return false;
	if ( interleaved === false && position.itemSize < 3 ) return false;
	c.verts = pa.length >= c.offset + 3 ? Math.floor( ( pa.length - c.offset - 3 ) / c.stride ) + 1 : 0;

	if ( index !== null ) {

		if ( index.isBufferAttribute !== true || index.normalized === true || index.itemSize !== 1 ) return false;
		const ia = index.array;
		if ( ! ( ia instanceof Uint16Array || ia instanceof Uint32Array || ia instanceof Uint8Array ) ) return false;
		if ( ! ( index.count <= ia.length ) ) return false;

	}

	const count = index !== null ? index.count : position.count;
	const limit = index !== null ? count : Math.min( count, c.verts );
	if ( index === null && count > c.verts ) return false;

	if ( multi === true ) {

		const groups = geometry.groups;

		for ( let i = 0, il = groups.length; i < il; i ++ ) {

			const group = groups[ i ];
			const start = Math.max( group.start, dr.start );
			const end = Math.min( count, Math.min( ( group.start + group.count ), ( dr.start + dr.count ) ) );
			if ( addRange( c, i, start, end, limit ) < 0 ) return false;

		}

	} else {

		const start = Math.max( 0, dr.start );
		const end = Math.min( count, ( dr.start + dr.count ) );
		if ( addRange( c, 0, start, end, limit ) < 0 ) return false;

	}

	return true;

}

function build( c, geometry ) {

	if ( ex === null ) boot();

	const t0 = performance.now();
	const index = geometry.index;
	const n = c.tris, nr = c.rangeTris.length, nv = c.verts, ni = index !== null ? index.count : 0;

	const hdrSize = 64, rangesSize = nr * 12, idxSize = ni * 4, posSize = nv * 12, primsSize = n * 4;
	const nodesMax = 2 * n * 32, itemsSize = n * 28;
	const fixed = hdrSize + rangesSize + idxSize + posSize + primsSize;
	const total = ( fixed + nodesMax + itemsSize + 15 ) & ~ 15;

	const ptr = alloc( total ); // may grow memory: views are fresh from here on
	const ranges = ptr + hdrSize, idx = ranges + rangesSize, pos = idx + idxSize, prims = pos + posSize;
	const nodes = ( prims + primsSize + 7 ) & ~ 7, items = nodes + nodesMax;

	for ( let r = 0; r < nr; r ++ ) {

		const o = ( ranges >> 2 ) + 3 * r;
		U32[ o ] = c.rangeStart[ r ]; U32[ o + 1 ] = c.rangeTris[ r ]; U32[ o + 2 ] = c.rangeBase[ r ];

	}

	if ( index !== null ) U32.set( index.array.subarray( 0, ni ), idx >> 2 );

	const pa = c.posArray, stride = c.stride, offset = c.offset;

	if ( stride === 3 && offset === 0 ) {

		F32.set( pa.subarray( 0, nv * 3 ), pos >> 2 );

	} else {

		for ( let i = 0, o = pos >> 2, s = offset; i < nv; i ++, o += 3, s += stride ) {

			F32[ o ] = pa[ s ]; F32[ o + 1 ] = pa[ s + 1 ]; F32[ o + 2 ] = pa[ s + 2 ];

		}

	}

	const h = ptr >> 2;
	U32[ h ] = index !== null ? idx : 0;
	U32[ h + 1 ] = pos;
	U32[ h + 2 ] = nv;
	U32[ h + 3 ] = ranges;
	U32[ h + 4 ] = nr;
	U32[ h + 5 ] = prims;
	U32[ h + 8 ] = nodes;

	stats.crossings ++;
	const nNodes = ex.raycast_build( ptr, items );

	if ( nNodes < 0 ) {

		release( ptr, total );
		return false;

	}

	// give back the scratch and the unused node space
	const used = ( nodes + nNodes * 32 - ptr + 15 ) & ~ 15;
	if ( used < total ) release( ptr + used, total - used );

	c.ptr = ptr; c.size = used;
	c.maxAbs = F64[ ( ptr + 48 ) >> 3 ];
	c.wMin = Math.sqrt( F64[ ( ptr + 56 ) >> 3 ] );
	c.nodes = nNodes; c.thin = U32[ h + 7 ];

	// spot-check samples
	const ps = c.posSamples = new Float32Array( nv > 0 ? SAMPLES * 4 : 0 );

	for ( let k = 0; k < ps.length; k += 4 ) {

		const v = Math.min( nv - 1, Math.floor( ( k / 4 + 0.5 ) * nv / SAMPLES ) ), o = v * stride + offset;
		ps[ k ] = v; ps[ k + 1 ] = pa[ o ]; ps[ k + 2 ] = pa[ o + 1 ]; ps[ k + 3 ] = pa[ o + 2 ];

	}

	const is = c.indexSamples = new Uint32Array( ni > 0 ? SAMPLES * 2 : 0 );

	for ( let k = 0; k < is.length; k += 2 ) {

		const i = Math.min( ni - 1, Math.floor( ( k / 2 + 0.5 ) * ni / SAMPLES ) );
		is[ k ] = i; is[ k + 1 ] = index.array[ i ];

	}

	const s = geometry.boundingSphere;
	if ( s !== null ) {

		c.sr = s.radius; c.sx = s.center.x; c.sy = s.center.y; c.sz = s.center.z;

	} else c.sr = NaN;

	stats.builds ++; stats.buildMs += performance.now() - t0;
	stats.liveBytes += used; stats.geometries ++;
	return true;

}

// ---- the organ -------------------------------------------------------------------------------

function isOff() {

	const g = globalThis.__3RS;
	if ( g === undefined ) return false;
	const off = g.off;
	return off === true || ( Array.isArray( off ) && off.includes( 'raycast' ) );

}

/**
 * Called first thing in Mesh.prototype._computeIntersections. Returns true when it has pushed
 * every intersection stock would have pushed, in the same order; false to run the stock loops.
 *
 * @param {Mesh} object
 * @param {Raycaster} raycaster
 * @param {Array<Object>} intersects
 * @param {Ray} ray - The ray in the mesh's local space.
 * @param {Function} check - Mesh.js's checkGeometryIntersection.
 * @return {boolean}
 */
export function raycastMesh( object, raycaster, intersects, ray, check ) {

	const geometry = object.geometry, material = object.material;

	if ( material == null || isOff() ) return false;

	// morph targets move vertices per mesh, per frame: stock path
	if ( geometry.morphAttributes.position && object.morphTargetInfluences ) return false;

	const multi = Array.isArray( material );
	let c = geometry[ kCache ];

	if ( c === undefined ) {

		c = geometry[ kCache ] = {
			state: 0, ptr: 0, size: 0, queries: 0, strikes: 0, cool: 0, coolSpan: 8,
			index: null, position: null, multi: false, drStart: 0, drCount: 0,
			posVersion: 0, posArray: null, posCount: 0, indexVersion: 0, indexArray: null, indexCount: 0, groupSig: null,
			rangeGroup: null, rangeStart: null, rangeTris: null, rangeBase: null, tris: 0,
			stride: 3, offset: 0, verts: 0, maxAbs: 0, wMin: 0, nodes: 0, thin: 0,
			posSamples: null, indexSamples: null, sr: NaN, sx: 0, sy: 0, sz: 0
		};
		if ( registry !== null ) registry.register( geometry, c );

	}

	if ( c.state === 0 || current( c, geometry, multi ) === false || ( c.state === READY && untouched( c, geometry ) === false ) ) {

		// (re)plan. A key that keeps changing (BatchedMesh re-ranges one geometry per instance)
		// would rebuild on every ray: after two rebuilds that served fewer than four rays each,
		// stay on the stock path until the key has held still for a while.
		if ( c.state === READY ) {

			freeBlock( c );
			c.strikes = c.queries < 4 ? c.strikes + 1 : 0;

		} else if ( c.state === COOLING ) {

			c.coolSpan = Math.min( 1024, c.coolSpan * 2 );

		}

		c.queries = 0;
		snapshot( c, geometry, multi );

		if ( plan( c, geometry, multi ) === false ) c.state = UNSUPPORTED;
		else if ( c.strikes >= 2 ) {

			c.state = COOLING; c.cool = c.coolSpan;

		} else if ( c.tris < minTriangles ) c.state = UNSUPPORTED; // small: stock is quicker
		else c.state = build( c, geometry ) ? READY : UNSUPPORTED;

	} else if ( c.state === COOLING && -- c.cool <= 0 ) {

		c.strikes = 0;
		c.state = c.tris < minTriangles ? UNSUPPORTED : ( build( c, geometry ) ? READY : UNSUPPORTED );

	}

	if ( c.state !== READY ) {

		stats.stock ++; return false;

	}

	// the ray: finite, and small enough that no product inside intersectTriangle overflows
	const o = ray.origin, d = ray.direction;
	const ox = o.x, oy = o.y, oz = o.z, dx = d.x, dy = d.y, dz = d.z;
	const om = Math.max( Math.abs( ox ), Math.abs( oy ), Math.abs( oz ) );
	const dm = Math.max( Math.abs( dx ), Math.abs( dy ), Math.abs( dz ) );
	if ( ! ( om <= RAY_MAX ) || ! ( dm <= RAY_MAX ) || ! ( dm >= DIR_MIN || dm === 0 ) ) {

		stats.stock ++; return false;

	}

	if ( dx !== dx || dy !== dy || dz !== dz || ox !== ox || oy !== oy || oz !== oz ) {

		stats.stock ++; return false;

	}

	// far enough away that a narrow triangle's verdict could be noise: stock path
	if ( c.wMin < W_SAFE * ( om + c.maxAbs ) ) {

		stats.stock ++; return false;

	}

	const nr = c.rangeTris.length;
	const groups = geometry.groups;

	if ( multi === true ) {

		if ( nr > modesCap ) {

			release( modesPtr, modesCap ); modesCap = nr * 2; modesPtr = alloc( modesCap );

		}

		for ( let r = 0; r < nr; r ++ ) {

			const m = material[ groups[ c.rangeGroup[ r ] ].materialIndex ];
			if ( m == null ) {

				stats.stock ++; return false;

			} // stock throws on m.side; let it

			const side = m.side;
			U8[ modesPtr + r ] = side === BackSide ? 1 : ( side === FrontSide ? 0 : 2 );

		}

	} else {

		if ( nr === 0 ) return true;
		const side = material.side;
		U8[ modesPtr ] = side === BackSide ? 1 : ( side === FrontSide ? 0 : 2 );

	}

	if ( dm === 0 ) return true; // intersectTriangle returns null for a zero direction

	const r8 = rayPtr >> 3;
	F64[ r8 ] = ox; F64[ r8 + 1 ] = oy; F64[ r8 + 2 ] = oz; F64[ r8 + 3 ] = dx; F64[ r8 + 4 ] = dy; F64[ r8 + 5 ] = dz;

	c.queries ++; stats.queries ++; stats.crossings ++;
	let n = ex.raycast_query( c.ptr, rayPtr, modesPtr, outPtr, outCap );

	if ( n === 0 ) return true;

	if ( n > outCap ) {

		release( outPtr, outCap * 4 );
		outCap = n * 2; outPtr = alloc( outCap * 4 );
		stats.crossings ++;
		n = ex.raycast_query( c.ptr, rayPtr, modesPtr, outPtr, outCap );

	}

	// stock's per-hit code, on the live attributes
	const index = geometry.index;
	const attributes = geometry.attributes;
	const uv = attributes.uv, uv1 = attributes.uv1, normal = attributes.normal;
	const out = outPtr >> 2;
	const rangeBase = c.rangeBase, rangeStart = c.rangeStart;
	let r = 0;

	for ( let k = 0; k < n; k ++ ) {

		const ordinal = U32[ out + k ];
		while ( r + 1 < nr && rangeBase[ r + 1 ] <= ordinal ) r ++; // ordinals ascend
		const j = rangeStart[ r ] + 3 * ( ordinal - rangeBase[ r ] );

		let a, b, cc;

		if ( index !== null ) {

			a = index.getX( j ); b = index.getX( j + 1 ); cc = index.getX( j + 2 );

		} else {

			a = j; b = j + 1; cc = j + 2;

		}

		let intersection;

		if ( multi === true ) {

			const group = groups[ c.rangeGroup[ r ] ];
			intersection = check( object, material[ group.materialIndex ], raycaster, ray, uv, uv1, normal, a, b, cc );

			if ( intersection ) {

				intersection.faceIndex = Math.floor( j / 3 );
				intersection.face.materialIndex = group.materialIndex;
				intersects.push( intersection );

			}

		} else {

			intersection = check( object, material, raycaster, ray, uv, uv1, normal, a, b, cc );

			if ( intersection ) {

				intersection.faceIndex = Math.floor( j / 3 );
				intersects.push( intersection );

			}

		}

	}

	return true;

}

// ---- test and bench hooks --------------------------------------------------------------------

export function raycastStats() {

	return Object.assign( { memoryBytes: memory !== null ? memory.buffer.byteLength : 0, minTriangles }, stats );

}

export function raycastInfo( geometry ) {

	const c = geometry[ kCache ];
	if ( c === undefined ) return null;
	return { state: c.state, triangles: c.tris, bytes: c.size, nodes: c.nodes, thin: c.thin, ranges: c.rangeTris ? c.rangeTris.length : 0, wMin: c.wMin, maxAbs: c.maxAbs };

}

export function raycastConfig( o ) {

	if ( o.minTriangles !== undefined ) minTriangles = o.minTriangles;

}

// Frees a geometry's block now (it is otherwise freed when the geometry is collected).
export function raycastRelease( geometry ) {

	const c = geometry[ kCache ];
	if ( c !== undefined ) {

		freeBlock( c ); c.state = 0; c.strikes = 0;

	}

}
