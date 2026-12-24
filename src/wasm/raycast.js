// 3rs organ: raycast. The triangle stage of Mesh.raycast (Mesh.prototype._computeIntersections).
//
// A geometry's index + position data is copied into wasm memory once, a BVH is built over the
// triangles stock would iterate (3rs/kernel/src/raycast.rs), and each ray is one wasm call that
// returns the triangles whose Ray.intersectTriangle succeeds, in stock's order. Stock's own
// checkGeometryIntersection then builds every hit from the live attributes, so distance, point,
// face, uv, uv1, normal and barycoord are produced by the same code as before.
//
// Columns (per BufferGeometry, not per Object3D; none are added to the slab):
//   caches.of( geometry )  JS object   written here on first raycast   read here (a note of its own: stamp.js)
//     -> two blocks in the shared slab arena ( slab.malloc ), read by 3rs/kernel/src/raycast.rs:
//        block.ptr   header    64 bytes     kernel `Geom`
//                    ranges    u32 x 3 per material range (start, triangle count, ordinal base)
//                    index     u32 per index (absent when non-indexed)
//                    position  f32 x 3 per vertex
//                    prims     u32 per triangle (BVH leaf order, then the always-tested slivers)
//        block.nodesPtr  nodes     32 bytes per BVH node
//   plus module-wide blocks: ray (48 bytes), per-range side modes, hit ordinals, and one scratch block
//   (the live buffers on their way to being compared with the copies). A build's workspace, 92 bytes a triangle, is given back when it ends.
//
// Staleness. three lets attribute arrays be written without `needsUpdate`, and stock raycasting sees such
// writes at once. By default every raycast therefore compares the live index and position data with the
// copies, all of it, and rebuilds on any difference: results follow the live data exactly as stock's do.
//   raycaster.params.Mesh.trustVersion = 'task'  compare once per geometry per task turn (until the next microtask checkpoint)
//   raycaster.params.Mesh.trustVersion = true    never compare: trust attribute `version` (needsUpdate), array identity and counts
// ( globalThis.__3RS.raycastTrust sets the default for raycasters that do not say. )
//
// When to build. A build costs as much as some tens of rays answered without one, and nobody can know how many rays will
// come before the next edit. So, as in the ski rental problem: rays are first answered by testing every triangle
// (pickrays.js), what that costs is added up, and the BVH is built once the sum has reached what a build costs. However many
// rays come, that is at most about twice the better choice. An edit starts the sum again. The sum counts triangles, not
// time: the same program always builds at the same ray. A geometry whose last builds were not used enough to pay for
// themselves waits for up to MAX_WAIT times as much. A raycaster with trustVersion (above) asks for the BVH: it is built at its first ray.
// ( globalThis.__3RS.raycastBuildAfter: BUILD_COST for tests, 0 builds at the first ray, as raycastMinTriangles does. )

import { slab, organOff } from './slab.js';
import { stamps } from './stamp.js';
import { BackSide, FrontSide } from '../constants.js';
import { stockReads } from './getters.js';

// This organ's own wasm module, instantiated the first time it is needed (see slab.loadOrgan). The module's
// bytes are handed in by the classes the feature belongs to (their constructors call raycastWasm), not imported
// here: this file is reached from methods every page keeps, so an import here would put the bytes in every
// bundle. Until a constructor has run, the organ counts as off and three's own code does the work.
let _k = null, _wasm = null;
export function raycastWasm( source ) { _wasm = source; } // hex, or a function giving the .wasm URL (slab.loadOrgan)
function K() { return _k !== null ? _k : ( _k = slab.loadOrgan( 'raycast', _wasm ) ); }

/** The module's exports for pickrays.js, whose kernel lives in it; null if it is not there (yet). */
export function raycastKernel() { return _wasm !== null && slab.organReady( 'raycast', _wasm ) ? K() : null; }

const caches = /*@__PURE__*/ stamps();

// (read at load through pure expressions, so that a bundle without the organ drops them)
const CFG = /*@__PURE__*/ ( () => globalThis.__3RS || {} )();

// Below this many triangles stock's loop is cheaper than a crossing.
export let minTriangles = /*@__PURE__*/ ( () => CFG.raycastMinTriangles !== undefined ? CFG.raycastMinTriangles : 12 )();
const defaultTrust = /*@__PURE__*/ ( () => CFG.raycastTrust )();

// What building costs per triangle, and what a ray costs besides its triangles, in triangles tested by pick_tris (measured: 3rs/reports/pick-cost.md).
let buildCost = /*@__PURE__*/ ( () => CFG.raycastBuildAfter !== undefined ? CFG.raycastBuildAfter : ( CFG.raycastMinTriangles !== undefined || CFG.alwaysWasm === true ? 0 : 64 ) )();
const RAY_COST = 1000;
const MAX_WAIT = 8;
const STOCK_COST = 5; // three's own loop, per triangle

const RAY_MAX = 1e50, DIR_MIN = 1e-50; // no intermediate of intersectTriangle can overflow inside these
const W_SAFE = 2 ** - 45; // BVH triangles must be wider than this times ( |origin| + |mesh| )
const SAMPLES = 16;
const VERIFY_JS_MAX = 96; // elements: below this a JS loop beats copy + crossing

const FEW = 72, SKIP = 16; // vertices drawn: with so few, rays go to three's loop unasked for a while when the last look was in vain

const READY = 1, UNSUPPORTED = 2, WAITING = 3;

// ---- memory ----------------------------------------------------------------------------------
// Everything lives in the slab's one memory. Addresses never change; the typed arrays over the memory are
// replaced whenever it grows, so they are read from `slab` where they are used and never kept.

let rayPtr = 0, outPtr = 0, outCap = 0, modesPtr = 0, modesCap = 0;
let scratchPtr = 0, scratchSize = 0;

/** Escape-hatch coverage (3rs/gate/README.md): Mesh raycasts answered by the kernel / handed to stock's loops. */
export const coverage = { handled: 0, declined: 0 };
/** Why the declined ones were declined (reason -> count), for diagnosis (3rs/tools/cov-node.mjs). */
export const declineReasons = {};
let why = '';

const stats = { crossings: 0, builds: 0, buildMs: 0, queries: 0, stock: 0, liveBytes: 0, geometries: 0, verifies: 0, stale: 0, scratchBytes: 0, noMemory: 0, reentered: 0 };

function boot() {

	outCap = 1024; outPtr = slab.malloc( outCap * 4 );
	modesCap = 64; modesPtr = slab.malloc( modesCap );
	rayPtr = slab.malloc( 48 ); // last: non-zero means all three exist

}

// The workspace for comparisons. More than KEEP is given back when the ray is done (raycastMesh).
const KEEP = 1 << 20;

function scratch( bytes ) {

	if ( bytes > scratchSize ) {

		dropScratch();
		const size = Math.max( bytes, 4096 );
		scratchPtr = slab.mallocRaw( size ); // throws when the memory is exhausted: callers fall back to stock
		scratchSize = stats.scratchBytes = size;

	}

	return scratchPtr;

}

function dropScratch() {

	if ( scratchPtr !== 0 ) slab.free( scratchPtr );
	scratchPtr = 0; scratchSize = stats.scratchBytes = 0;

}

function freeBlock( b ) {

	if ( b.ptr !== 0 ) {

		slab.free( b.nodesPtr ); slab.free( b.ptr ); // in this order: at the top of the heap both come off it
		stats.liveBytes -= b.size;
		stats.geometries --;
		b.ptr = 0; b.nodesPtr = 0;

	}

}

// Not slab.mallocFor: its finalizer frees the address it was given, and a block freed here on rebuild may by
// then belong to another geometry. This registry frees whatever the record's `block` holds when its geometry
// dies. It holds only that: the record itself names the arrays, one of which may lead back to the geometry.
const registry = typeof FinalizationRegistry !== 'undefined' ? /*@__PURE__*/ new FinalizationRegistry( freeBlock ) : null;

// The copies of a geometry whose index or positions were replaced serve nothing, but the geometry may live on and never see another ray:
// they are given back when the array they were made from is gone.
const watch = typeof FinalizationRegistry !== 'undefined' ? /*@__PURE__*/ new FinalizationRegistry( freeBlock ) : null;

function watchArrays( c ) {

	const b = c.block;
	c.watched = true;
	if ( watch === null ) return;
	watch.unregister( b ); // earlier arrays do not count any more
	watch.register( c.posArray, b, b );
	if ( c.indexArray !== null ) watch.register( c.indexArray, b, b );

}

// While rays are being cast a record names the arrays it goes by, which makes telling whether they still are the geometry's cheap
// enough for thousands of instances a ray. But three keeps nothing that was replaced; so when the running task is done the names are
// dropped ( letGo ), and the first ray after it takes the arrays the geometry has then ( recognise ), if they look the same: whether they
// hold the same is compared anyway, on every ray. Only trustVersion = true, which does not compare, needs weak names in between.
const held = [], resolved = /*@__PURE__*/ Promise.resolve();
const kind = a => a instanceof Float32Array ? 1 : a instanceof Uint16Array ? 2 : a instanceof Uint32Array ? 3 : a instanceof Uint8Array ? 4 : 0;

function hold( c ) {

	c.held = true;
	if ( held.push( c ) === 1 ) resolved.then( letGo ); // (as queueMicrotask, for less)

}

function letGo() {

	for ( const c of held ) {

		if ( c.trusted === true && c.names === null && c.posArray && typeof WeakRef !== 'undefined' ) c.names = { pos: new WeakRef( c.posArray ), index: c.indexArray ? new WeakRef( c.indexArray ) : null };
		c.held = c.known = c.trusted = false;
		c.posArray = c.indexArray = null;

	}

	held.length = 0;

}

// The first look of a task. False: other arrays than the copies were made from, or nobody can say.
function recognise( c, geometry, trusted ) {

	const index = geometry.index, position = geometry.attributes.position;
	const pa = position !== undefined ? attrArray( position ) : null, ia = index !== null ? index.array : null;
	if ( ! pa || kind( pa ) !== c.posKind || pa.length !== c.posLength || ( ia ? kind( ia ) !== c.indexKind || ia.length !== c.indexLength : c.indexLength !== - 1 ) ) return false;

	const w = c.names;
	if ( trusted === true && ( w === null || w.pos.deref() !== pa || ( ia ? w.index === null || w.index.deref() !== ia : w.index !== null ) ) ) return false;

	c.posArray = pa; c.indexArray = ia;
	return c.known = true;

}

// The microtask checkpoint is the earliest moment code outside the current synchronous run can execute.
let epoch = 1, epochQueued = false;
const nextEpoch = () => {

	epoch ++; epochQueued = false;

};

// "c's copies were equal to the live data at some point in this synchronous run"
function stamp( c ) {

	c.epoch = epoch;

	if ( epochQueued === false ) {

		epochQueued = true; queueMicrotask( nextEpoch );

	}

}

// ---- cache key -------------------------------------------------------------------------------

function attrVersion( a ) {

	return a.isInterleavedBufferAttribute === true ? a.data.version : a.version;

}

function attrArray( a ) {

	return a.isInterleavedBufferAttribute === true ? a.data.array : a.array;

}

// where the vertices are in that array
function attrStride( a ) {

	return a.isInterleavedBufferAttribute === true ? a.data.stride : a.itemSize;

}

function attrOffset( a ) {

	return a.isInterleavedBufferAttribute === true ? a.offset : 0;

}

// true when the block built for c still describes what stock would iterate
function current( c, geometry, multi ) {

	const index = geometry.index, position = geometry.attributes.position, dr = geometry.drawRange;

	if ( c.multi !== multi || c.indexArray !== ( index !== null ? index.array : null ) ) return false;
	if ( c.drStart !== dr.start || c.drCount !== dr.count ) return false;
	if ( position === undefined ) return false;
	if ( c.posVersion !== attrVersion( position ) || c.posArray !== attrArray( position ) || c.posCount !== position.count ) return false;
	if ( c.stride !== attrStride( position ) || c.offset !== attrOffset( position ) ) return false;
	if ( index !== null && ( c.indexVersion !== index.version || c.indexCount !== index.count || c.indexSize !== index.itemSize || c.indexNormalized !== index.normalized ) ) return false;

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

// Full comparison of the live index and position data with the copies. true when identical.
function identical( c ) {

	const ia = c.indexArray, pa = c.posArray, ni = ia !== null ? c.indexCount : 0, nv = c.verts;
	const idx = c.block.ptr + 64 + c.rangeTris.length * 12, pos = idx + ni * 4;
	stats.verifies ++;

	if ( ni > 0 ) {

		if ( ni > VERIFY_JS_MAX && ia.BYTES_PER_ELEMENT !== 1 ) {

			const wide = ia.BYTES_PER_ELEMENT === 4;
			const sp = scratch( ni * ( wide ? 4 : 2 ) );
			( wide ? slab.U32 : slab.U16 ).set( ia.length === ni ? ia : ia.subarray( 0, ni ), sp >>> ( wide ? 2 : 1 ) );
			slab.crossings ++; stats.crossings ++;
			if ( ( wide ? K().raycast_same( sp, idx, ni * 4 ) : K().raycast_same16( sp, idx, ni ) ) === 0 ) return false;

		} else {

			const U32 = slab.U32;
			for ( let i = 0, o = idx >>> 2; i < ni; i ++, o ++ ) if ( ia[ i ] !== U32[ o ] ) return false;

		}

	}

	const stride = c.stride, offset = c.offset;

	if ( stride === 3 && offset === 0 && nv * 3 > VERIFY_JS_MAX ) {

		const sp = scratch( nv * 12 );
		slab.F32.set( pa.length === nv * 3 ? pa : pa.subarray( 0, nv * 3 ), sp >>> 2 );
		slab.crossings ++; stats.crossings ++;
		if ( K().raycast_same( sp, pos, nv * 12 ) === 0 ) return false;

	} else {

		const F32 = slab.F32;

		for ( let i = 0, o = pos >>> 2, s = offset; i < nv; i ++, o += 3, s += stride ) {

			if ( pa[ s ] !== F32[ o ] || pa[ s + 1 ] !== F32[ o + 1 ] || pa[ s + 2 ] !== F32[ o + 2 ] ) return false;

		}

	}

	return true;

}

// ---- build -----------------------------------------------------------------------------------

function snapshot( c, geometry, multi ) {

	const index = geometry.index, position = geometry.attributes.position, dr = geometry.drawRange;
	const pa = position !== undefined ? attrArray( position ) : null, ia = index !== null ? index.array : null;

	if ( c.posArray !== pa || c.indexArray !== ia ) { c.names = null; c.watched = false; }
	c.known = true;
	c.posKind = kind( pa ); c.posLength = pa ? pa.length : - 1; c.indexKind = kind( ia ); c.indexLength = ia ? ia.length : - 1;
	c.multi = multi;
	c.drStart = dr.start; c.drCount = dr.count;
	c.posVersion = position !== undefined ? attrVersion( position ) : - 1;
	c.posArray = pa;
	c.posCount = position !== undefined ? position.count : - 1;
	c.stride = position !== undefined ? attrStride( position ) : 0;
	c.offset = position !== undefined ? attrOffset( position ) : 0;
	c.indexVersion = index !== null ? index.version : - 1;
	c.indexArray = ia;
	c.indexCount = index !== null ? index.count : - 1;
	c.indexSize = index !== null ? index.itemSize : 1; c.indexNormalized = index !== null && index.normalized;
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
	if ( ! ( pa instanceof Float32Array ) || pa.length === 0 ) return false; // (0: transferred to a worker, perhaps)
	const interleaved = position.isInterleavedBufferAttribute === true;
	if ( interleaved === false && position.isBufferAttribute !== true ) return false;
	if ( ! Number.isInteger( c.stride ) || ! Number.isInteger( c.offset ) || c.stride < 1 || c.offset < 0 ) return false;
	if ( interleaved === false && position.itemSize < 3 ) return false;
	c.verts = pa.length >= c.offset + 3 ? Math.floor( ( pa.length - c.offset - 3 ) / c.stride ) + 1 : 0;

	if ( index !== null ) {

		if ( index.isBufferAttribute !== true || index.normalized === true || index.itemSize !== 1 ) return false;
		const ia = index.array;
		if ( ! ( ia instanceof Uint16Array || ia instanceof Uint32Array || ia instanceof Uint8Array ) ) return false;
		if ( ! Number.isInteger( index.count ) || ! ( index.count <= ia.length ) ) return false;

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

	const t0 = performance.now();
	const index = geometry.index;
	const n = c.tris, nr = c.rangeTris.length, nv = c.verts, ni = index !== null ? index.count : 0;

	const hdrSize = 64, rangesSize = nr * 12, idxSize = ni * 4, posSize = nv * 12, primsSize = n * 4;
	const nodesMax = 2 * n * 32, itemsSize = n * 28;
	const size = hdrSize + rangesSize + idxSize + posSize + primsSize;

	// These may grow the memory: no view is read before this point. slab.malloc throws when the memory is
	// exhausted (a fixed-size slab, or the address space): the geometry then stays on the stock path.
	let ptr = 0, work = 0;

	try {

		if ( rayPtr === 0 ) boot();
		ptr = slab.malloc( size );
		work = slab.mallocRaw( nodesMax + itemsSize ); // the nodes stay at its head, the rest is given back below

	} catch ( e ) {

		if ( ptr !== 0 ) slab.free( ptr );
		stats.noMemory ++;
		return false;

	}

	const items = work + nodesMax;
	const ranges = ptr + hdrSize, idx = ranges + rangesSize, pos = idx + idxSize, prims = pos + posSize;

	let U32 = slab.U32;
	const F32 = slab.F32;

	for ( let r = 0; r < nr; r ++ ) {

		const o = ( ranges >>> 2 ) + 3 * r;
		U32[ o ] = c.rangeStart[ r ]; U32[ o + 1 ] = c.rangeTris[ r ]; U32[ o + 2 ] = c.rangeBase[ r ];

	}

	if ( index !== null ) U32.set( index.array.subarray( 0, ni ), idx >>> 2 );

	const pa = c.posArray, stride = c.stride, offset = c.offset;

	if ( stride === 3 && offset === 0 ) {

		F32.set( pa.subarray( 0, nv * 3 ), pos >>> 2 );

	} else {

		for ( let i = 0, o = pos >>> 2, s = offset; i < nv; i ++, o += 3, s += stride ) {

			F32[ o ] = pa[ s ]; F32[ o + 1 ] = pa[ s + 1 ]; F32[ o + 2 ] = pa[ s + 2 ];

		}

	}

	const h = ptr >>> 2;
	U32[ h ] = index !== null ? idx : 0;
	U32[ h + 1 ] = pos;
	U32[ h + 2 ] = nv;
	U32[ h + 3 ] = ranges;
	U32[ h + 4 ] = nr;
	U32[ h + 5 ] = prims;
	U32[ h + 8 ] = work;

	slab.crossings ++; stats.crossings ++;
	const nNodes = K().raycast_build( ptr, items );

	if ( nNodes < 0 ) {

		slab.free( work ); slab.free( ptr );
		return false;

	}

	const nodesPtr = work, nodesBytes = nNodes * 32;
	slab.shrink( work, nodesBytes );
	U32 = slab.U32;

	const b = c.block;
	b.ptr = ptr; b.nodesPtr = nodesPtr; b.size = size + nodesBytes;
	const F64 = slab.F64;
	c.maxAbs = F64[ ( ptr + 48 ) >>> 3 ];
	c.wMin = F64[ ( ptr + 56 ) >>> 3 ];
	c.nodes = nNodes; c.thin = U32[ h + 7 ];

	// spot-check samples (the trustVersion path)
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

	if ( c.watched === false ) watchArrays( c );
	stamp( c );
	stats.builds ++; stats.buildMs += performance.now() - t0;
	stats.liveBytes += b.size; stats.geometries ++;
	return true;

}

// The BVH of a geometry that has changed, or was disposed: did it pay for itself?
function retire( c ) {

	c.wait = c.queries * ( c.tris + RAY_COST ) >= buildCost * c.tris ? 1 : Math.min( MAX_WAIT, 2 * c.wait );
	c.strikes = c.asked && c.queries < 4 ? c.strikes + 1 : 0;
	c.state = 0;
	freeBlock( c.block );

}

/** A ray that this organ declined went to three's own loop, which is slower than the kernel's. */
export function raycastSlow( geometry ) {

	const c = caches.of( geometry );
	if ( c !== undefined && c.state === WAITING ) c.spent += ( STOCK_COST - 1 ) * c.tris;

}

// ---- the organ -------------------------------------------------------------------------------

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
// The ray, side-mode and hit blocks are module-wide: a query must not start while another is under way. User code
// inside one (a material's side getter, an index attribute's getX, ...) may raycast again; that inner raycast takes the
// stock path, which shares nothing with the outer one.
let busy = false;

export function raycastMesh( object, raycaster, intersects, ray, check ) {

	if ( busy === true ) { stats.stock ++; stats.reentered ++; coverage.declined ++; declineReasons.reentered = ( declineReasons.reentered || 0 ) + 1; return false; }
	const known = caches.of( object.geometry );
	if ( known !== undefined && known.skip > 0 ) { known.skip --; stats.stock ++; coverage.declined ++; declineReasons.small = ( declineReasons.small || 0 ) + 1; return false; }
	busy = true;
	let done;
	try {

		done = raycastMesh_( object, raycaster, intersects, ray, check );

	} finally {

		busy = false;
		if ( scratchSize > KEEP ) dropScratch();

	}

	if ( done === true ) { coverage.handled ++; return true; }
	if ( why === 'waiting' ) return false; // the picking organ's, and counted there
	coverage.declined ++;
	declineReasons[ why ] = ( declineReasons[ why ] || 0 ) + 1;
	return false;

}

function raycastMesh_( object, raycaster, intersects, ray, check ) {

	const geometry = object.geometry, material = object.material;

	why = 'off';
	if ( material == null || _wasm === null || organOff( 'raycast' ) || slab.organReady( 'raycast', _wasm ) === false ) return false; // false also while a fetched module is on its way

	// morph targets move vertices per mesh, per frame: stock path
	why = 'morph';
	if ( geometry.morphAttributes.position && object.morphTargetInfluences ) return false;

	// stock reads the vertices through these, whatever they are; asked on every ray, they can change at any time
	const position = geometry.attributes.position, index = geometry.index;
	why = 'accessor';
	if ( ( position !== undefined && stockReads( position ) === false ) || ( index !== null && stockReads( index ) === false ) ) return false;

	// the ray: finite, and small enough that no product inside intersectTriangle overflows.
	// Asked before anything is compared or counted: an instance whose matrix is all zeros brings such a ray, and there may be thousands
	const o = ray.origin, d = ray.direction;
	const ox = o.x, oy = o.y, oz = o.z, dx = d.x, dy = d.y, dz = d.z;
	const om = Math.max( Math.abs( ox ), Math.abs( oy ), Math.abs( oz ) );
	const dm = Math.max( Math.abs( dx ), Math.abs( dy ), Math.abs( dz ) );
	why = 'ray';
	if ( ! ( om <= RAY_MAX ) || ! ( dm <= RAY_MAX ) || ! ( dm >= DIR_MIN || dm === 0 ) ) { // (Math.max gives NaN if any is)

		stats.stock ++; return false;

	}

	const multi = Array.isArray( material );
	let c = caches.of( geometry );

	if ( c === undefined ) {

		c = {
			state: 0, block: { ptr: 0, nodesPtr: 0, size: 0 }, epoch: 0, queries: 0, asked: false, strikes: 0, spent: 0, wait: 1, skip: 0,
			multi: false, drStart: 0, drCount: 0,
			posVersion: 0, posArray: null, posCount: 0, indexVersion: 0, indexArray: null, indexCount: 0, indexSize: 1, indexNormalized: false, groupSig: null,
			rangeGroup: null, rangeStart: null, rangeTris: null, rangeBase: null, tris: 0,
			stride: 3, offset: 0, verts: 0, maxAbs: 0, wMin: 0, nodes: 0, thin: 0,
			posSamples: null, indexSamples: null, sr: NaN, sx: 0, sy: 0, sz: 0,
			held: false, known: false, trusted: false, names: null, watched: false, posKind: 0, posLength: - 1, indexKind: 0, indexLength: - 1
		};
		if ( caches.put( geometry, c ) === false ) { why = 'frozen'; return false; }
		if ( registry !== null ) registry.register( geometry, c.block );

	}

	if ( c.held === false ) hold( c );

	// how far the copies are trusted (see the head of this file)
	const pm = raycaster.params.Mesh;
	let trust = pm !== undefined ? pm.trustVersion : undefined;
	if ( trust === undefined ) trust = defaultTrust;
	const asked = trust === true || trust === 'task';

	if ( trust === true ) c.trusted = true;
	if ( c.state === READY && c.block.ptr === 0 ) c.state = 0; // the array they were made from is gone, and with it the copies
	let fresh = c.state !== 0 && ( c.known === true || recognise( c, geometry, trust === true ) ) && current( c, geometry, multi );

	if ( fresh === true && c.state === READY ) {

		if ( trust === true ) fresh = untouched( c, geometry );
		else if ( trust !== 'task' || c.epoch !== epoch ) {

			try {

				fresh = identical( c );

			} catch ( e ) { // no memory for the comparison workspace

				fresh = false; stats.noMemory ++;

			}

			if ( fresh === false ) stats.stale ++;
			else if ( trust === 'task' ) stamp( c );

		} else fresh = untouched( c, geometry ); // compared earlier in this turn: the cheap checks only

	}

	if ( fresh === false ) {

		const again = c.state !== 0 && c.queries < SKIP;
		if ( c.state === READY ) retire( c );
		c.spent = c.queries = 0;
		snapshot( c, geometry, multi );
		c.state = plan( c, geometry, multi ) === false || c.tris < minTriangles ? UNSUPPORTED : WAITING; // (small: testing them all is quicker)

		// changed again before the copies were of use, or none to be had: with few triangles, looking costs more than three's loop
		if ( ( again || c.state === UNSUPPORTED ) && buildCost > 0 && Math.min( ( index || position ).count, geometry.drawRange.count ) < FEW ) { c.skip = SKIP; if ( c.state === UNSUPPORTED ) c.state = 0; }

	}

	if ( c.state === WAITING ) {

		// Asked for, and yet the geometry changes with every ray (BatchedMesh re-ranges one per instance): after two builds
		// that served fewer than four rays each, not before it has held still for eight.
		if ( c.spent >= ( asked ? ( c.strikes < 2 ? 0 : 8 * c.tris ) : buildCost * c.wait * c.tris ) ) {

			if ( c.strikes >= 2 ) c.strikes = 0;
			c.queries = 0; c.asked = asked;
			if ( build( c, geometry ) ) c.state = READY;
			else { c.state = UNSUPPORTED; c.wait = Math.min( MAX_WAIT, 2 * c.wait ); }

		} else c.spent += c.tris + RAY_COST;

	}

	if ( c.state !== READY ) {

		why = c.state === WAITING ? 'waiting' : ( c.tris < minTriangles ? 'small' : 'unsupported' );
		stats.stock ++; return false;

	}

	// far enough away that a narrow triangle's verdict could be noise: stock path
	why = 'far';
	if ( c.wMin < W_SAFE * ( om + c.maxAbs ) ) {

		stats.stock ++; return false;

	}

	why = 'other';
	const nr = c.rangeTris.length;
	const groups = geometry.groups;

	if ( multi === true ) {

		if ( nr > modesCap ) {

			let p;

			try {

				p = slab.malloc( nr * 2 );

			} catch ( e ) {

				stats.stock ++; stats.noMemory ++; return false;

			}

			slab.free( modesPtr ); modesCap = nr * 2; modesPtr = p;

		}

		for ( let r = 0; r < nr; r ++ ) {

			const m = material[ groups[ c.rangeGroup[ r ] ].materialIndex ];
			if ( m == null ) {

				stats.stock ++; return false;

			} // stock throws on m.side; let it

			const side = m.side; // a getter here may allocate and grow the memory: the array is fetched after it
			slab.U8[ modesPtr + r ] = side === BackSide ? 1 : ( side === FrontSide ? 0 : 2 );

		}

	} else {

		if ( nr === 0 ) return true;
		const side = material.side;
		slab.U8[ modesPtr ] = side === BackSide ? 1 : ( side === FrontSide ? 0 : 2 );

	}

	if ( dm === 0 ) return true; // intersectTriangle returns null for a zero direction

	const r8 = rayPtr >>> 3, F64 = slab.F64;
	F64[ r8 ] = ox; F64[ r8 + 1 ] = oy; F64[ r8 + 2 ] = oz; F64[ r8 + 3 ] = dx; F64[ r8 + 4 ] = dy; F64[ r8 + 5 ] = dz;

	c.queries ++; stats.queries ++; stats.crossings ++; slab.crossings ++;
	let n = K().raycast_query( c.block.ptr, rayPtr, modesPtr, outPtr, outCap );

	if ( n === 0 ) return true;

	if ( n > outCap ) {

		let p;

		try {

			p = slab.malloc( n * 8 );

		} catch ( e ) {

			stats.stock ++; stats.noMemory ++; return false;

		}

		slab.free( outPtr );
		outCap = n * 2; outPtr = p;
		stats.crossings ++; slab.crossings ++;
		n = K().raycast_query( c.block.ptr, rayPtr, modesPtr, outPtr, outCap );

	}

	// stock's per-hit code, on the live attributes
	const attributes = geometry.attributes;
	const uv = attributes.uv, uv1 = attributes.uv1, normal = attributes.normal;
	const out = outPtr >>> 2;
	const rangeBase = c.rangeBase, rangeStart = c.rangeStart;
	let r = 0;

	for ( let k = 0; k < n; k ++ ) {

		const ordinal = slab.U32[ out + k ]; // read through slab each time: no view is held across three's code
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

	return Object.assign( { memoryBytes: slab.memory.buffer.byteLength, minTriangles }, stats );

}

export function raycastInfo( geometry ) {

	const c = caches.of( geometry );
	if ( c === undefined ) return null;
	return { state: c.state, triangles: c.tris, bytes: c.block.size, nodes: c.nodes, thin: c.thin, ranges: c.rangeTris ? c.rangeTris.length : 0, wMin: c.wMin, maxAbs: c.maxAbs };

}

export function raycastConfig( o ) {

	const was = { minTriangles, buildAfter: buildCost };
	if ( o.minTriangles !== undefined ) minTriangles = o.minTriangles;
	if ( o.buildAfter !== undefined ) buildCost = o.buildAfter;
	return was;

}

// Frees a geometry's block now (it is otherwise freed when the geometry is collected).
export function raycastRelease( geometry ) {

	const c = caches.of( geometry );
	if ( c !== undefined && c.state === READY ) retire( c );

}
