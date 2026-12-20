// 3rs organ "batched": the per-instance phases of BatchedMesh and InstancedMesh, in the kernel.
//
//   BatchedMesh._updateDrawParameters  frustum cull + depth sort + multi-draw list   1 call / mesh / render
//   BatchedMesh.computeBoundingBox/Sphere, InstancedMesh.computeBoundingBox/Sphere    1 call
//   BatchedMesh.raycast, InstancedMesh.raycast   broad phase (Mesh.raycast's sphere gate)   1 call,
//       then the stock per-instance Mesh.raycast runs in JS on the survivors only
//
// Switch: globalThis.__3RS = { off: true } or { off: [ 'batched' ] } gives stock three. It is read
// when a BatchedMesh is constructed (a mesh built while off is plain stock: plain arrays, plain
// objects) and again on every call, so one page can run both.
//
// MEMORY. BatchedMesh state lives in blocks of an arena: a short list of WebAssembly.Memory objects
// of fixed size (1 MB, 2 MB, 4 MB ... each new one twice the last, or as large as the mesh that
// needed it), each with its own kernel instance, and a first-fit allocator over them in this file.
// Fixed size is the point: the arrays three hands out (the matrices and indirect textures'
// image.data, _multiDrawStarts/Counts) are views into the block, and a memory that never grows never
// detaches a view. The core slab (slab.js) could not hold them: it is sized exactly for Object3D and
// its layout belongs to the seam branch. One memory per mesh, the simpler design, is not possible:
// Chrome refuses the 123rd WebAssembly.Memory of a page (measured, Chrome 159).
// A block is returned to the allocator when nothing refers to it any more: the mesh's state and
// every view handed out hold the same token object, and a FinalizationRegistry watches the token.
// setInstanceCount, copy(), ObjectLoader and a geometry table overflow all go through adopt(),
// which moves whatever arrays the mesh holds at that moment into a fresh block.
// InstancedMesh keeps its own instanceMatrix array (a public, replaceable attribute); its matrices
// are block-copied (one TypedArray.set) into a shared scratch instance per call.
//
// COLUMNS (per BatchedMesh block; i = instance id, g = geometry id; all declared here, none in slab.js)
//   name        type        width        written by                      read by
//   matrices    f32         16 / i (*)   JS: setMatrixAt, addInstance    kernel; WebGL texture upload
//   indirect    u32         1 / i (*)    kernel (JS on the stock path)   WebGL texture upload
//   mstarts     i32         1 / i        kernel (JS on the stock path)   renderer (multi draw)
//   mcounts     i32         1 / i        kernel (JS on the stock path)   renderer (multi draw)
//   gstarts, gcounts, ginst  i32  1 / i  kernel, 'merged' draw format    WebGPU backend
//   flags       u8          1 / i        JS: _instanceInfo[i].visible (bit 1) / .active (bit 2) setters    kernel, getters
//   geom        i32         1 / i        JS: _instanceInfo[i].geometryIndex setter                          kernel, getter
//   keysA/B     u64         1 / i        kernel (sort scratch)           kernel
//   idxA/B      u32         1 / i        kernel (sort scratch; raycast candidates)   kernel, JS (raycast)
//   gt_i        i32         4 / g        JS syncGeo: start, count, flags, -          kernel
//   gt_f        f64         10 / g       JS syncGeo: bounding sphere xyz r, bounding box min xyz max xyz   kernel
//   missing     u32         1 / g        kernel: geometries whose bounds three has not computed yet        JS (computes them as stock does, calls again)
//   params      f64         64           JS per call: frustum planes, camera, ray, matrixWorld; kernel: bounds out
//   header      u32         40           JS: scalars of a call and the column addresses; kernel: counts out
//   (*) sized as the texture, which is at least that.
// _instanceInfo[i] are view objects onto flags/geom; _geometryInfo stays three's plain objects and
// is copied into gt_* whenever _visibilityChanged is set on entry (every geometry mutation sets it).

import { KERNEL_WASM_BASE64 } from './kernel.wasm.js';
import { Matrix4 } from '../math/Matrix4.js';
import { Vector3 } from '../math/Vector3.js';
import { Frustum } from '../math/Frustum.js';
import { Sphere } from '../math/Sphere.js';
import { Box3 } from '../math/Box3.js';
import { Ray } from '../math/Ray.js';
import { Mesh } from '../objects/Mesh.js';

export const kBatched = Symbol( '3rs_batched' );
const kSt = Symbol( '3rs_b_st' );
const kIdx = Symbol( '3rs_b_i' );
const kOwner = Symbol( '3rs_b_owner' ); // on a texture's image: the state whose memory holds its data

/** Kernel calls made by this organ since load (O(1) per mesh per phase; 2 when bounds had to be filled in). */
export const batchedStats = { crossings: 0, adopts: 0, fallbacks: 0 };

function isOff() {

	const c = globalThis.__3RS;
	if ( c === undefined || c === null ) return false;
	const o = c.off;
	if ( o === undefined || o === false ) return false;
	return o === true || ( Array.isArray( o ) && o.includes( 'batched' ) );

}

let _module = null;

function kernelModule() {

	if ( _module === null ) {

		_module = new WebAssembly.Module( Uint8Array.from( atob( KERNEL_WASM_BASE64 ), c => c.charCodeAt( 0 ) ) );

	}

	return _module;

}

const meshRaycast = Mesh.prototype.raycast;

// header slots, params slots, flags: keep in step with 3rs/kernel/src/batched.rs
const H_N = 0, H_OPTS = 1, H_SMUL = 2, H_CMUL = 3, H_MERGED = 4, H_MISSING = 6, H_GCOUNT = 7;
const P_PARAMS = 16, HEADER_U32 = 40, PARAMS_F64 = 64;
const Q_PLANES = 0, Q_CAM = 24, Q_FWD = 27, Q_RAY = 30, Q_WORLD = 40, Q_OUT = 56;
const OPT_CULL = 1, OPT_SORT = 2, OPT_DESC = 4, OPT_MERGED = 8;
const F_VISIBLE = 1, F_ACTIVE = 2, X_VISIBLE = 4, X_ACTIVE = 8, X_GEOM = 16, X_ANY = 28;
const G_SPHERE = 1, G_BOX = 2, G_BAD = 4;
const R_MISSING = - 2;

// ---- instance info views --------------------------------------------------------------------------
// `visible` / `active` are one bit each and `geometryIndex` an i32 in the mesh's memory. A value that
// does not fit (stock stores whatever it is given) is kept on the side and sends the mesh to the JS path.

function InfoView( st, i ) {

	this[ kSt ] = st;
	this[ kIdx ] = i;

}

function defineFlag( name, bit, xbit, field ) {

	Object.defineProperty( InfoView.prototype, name, {
		enumerable: true,
		get() {

			const st = this[ kSt ], f = st.U8[ st.pFlags + this[ kIdx ] ];
			return ( f & xbit ) === 0 ? ( f & bit ) !== 0 : st.exoticValues.get( this[ kIdx ] * 3 + field );

		},
		set( v ) {

			const st = this[ kSt ], o = st.pFlags + this[ kIdx ];
			let f = st.U8[ o ];
			if ( ( f & xbit ) !== 0 ) {

				st.exotic --; f &= ~ xbit;

			}

			if ( v === true ) f |= bit;
			else if ( v === false ) f &= ~ bit;
			else {

				st.exotic ++; f |= xbit; st.exoticValues.set( this[ kIdx ] * 3 + field, v );

			}

			st.U8[ o ] = f;

		}
	} );

}

defineFlag( 'visible', F_VISIBLE, X_VISIBLE, 0 );
defineFlag( 'active', F_ACTIVE, X_ACTIVE, 1 );

Object.defineProperty( InfoView.prototype, 'geometryIndex', {
	enumerable: true,
	get() {

		const st = this[ kSt ], i = this[ kIdx ];
		return ( st.U8[ st.pFlags + i ] & X_GEOM ) === 0 ? st.I32[ st.pGeom + i ] : st.exoticValues.get( i * 3 + 2 );

	},
	set( v ) {

		const st = this[ kSt ], i = this[ kIdx ], o = st.pFlags + i;
		if ( ( st.U8[ o ] & X_GEOM ) !== 0 ) {

			st.exotic --; st.U8[ o ] &= ~ X_GEOM;

		}

		if ( ( v | 0 ) === v && ! Object.is( v, - 0 ) ) st.I32[ st.pGeom + i ] = v;
		else {

			st.exotic ++; st.U8[ o ] |= X_GEOM; st.exoticValues.set( i * 3 + 2, v );

		}

	}
} );

/** three's `{ ...info }`, which finds no data fields on a view. */
export function plainInstanceInfo( info ) {

	return info.constructor === Object ? { ...info } : { visible: info.visible, active: info.active, geometryIndex: info.geometryIndex };

}

// ---- per-mesh state -------------------------------------------------------------------------------

class BatchedState {

	constructor() {

		this.dead = false; // the mesh holds something this organ cannot mirror: stock path for good
		this.block = null; // token of the arena block; every view handed out holds it too
		this.ex = null;
		this.F64 = null; this.F32 = null; this.I32 = null; this.U32 = null; this.U8 = null;
		this.h = 0; this.H = 0; this.Q = 0; this.pFlags = 0; this.pGeom = 0; this.pGtI = 0; this.pGtF = 0; this.pMissing = 0; this.pIdxA = 0;
		this.cap = 0; this.gcap = 0;
		this.n = 0; // _instanceInfo entries that are views
		this.infos = null; this.geos = null;
		this.matrices = null; this.indirect = null;
		this.mstarts = null; this.mcounts = null; this.gstarts = null; this.gcounts = null; this.ginst = null;
		this.exotic = 0; this.exoticValues = new Map();
		this.geoSynced = false;

	}

}

let _BatchedProto = null;

/** Called once by BatchedMesh.js with its class: the methods the fast path assumes are un-overridden. */
export function batchedRegister( BatchedMesh ) {

	const p = BatchedMesh.prototype;
	_BatchedProto = {
		getMatrixAt: p.getMatrixAt, getBoundingSphereAt: p.getBoundingSphereAt,
		getBoundingBoxAt: p.getBoundingBoxAt, validateInstanceId: p.validateInstanceId
	};

}

/** End of the BatchedMesh constructor. Returns the mesh's state, or null when the organ is off. */
export function batchedInit( mesh ) {

	if ( isOff() ) return null;
	const st = new BatchedState();
	adopt( mesh, st, 0 );
	return st;

}

const align8 = v => ( v + 7 ) & ~ 7;

// ---- arena ----------------------------------------------------------------------------------------

const kBlock = Symbol( '3rs_b_block' ); // on a handed-out typed array: keeps its block's token alive
const chunks = [];
let nextChunkBytes = 1 << 20;
const MAX_CHUNK_BYTES = 1 << 28;

const blockRegistry = typeof FinalizationRegistry !== 'undefined' ? new FinalizationRegistry( arenaFree ) : null;

function arenaFree( held ) {

	const { chunk, at, bytes } = held;
	const free = chunk.free;
	let k = 0;
	while ( k < free.length && free[ k ].at < at ) k ++;
	free.splice( k, 0, { at, bytes } );
	// merge with the neighbours
	if ( k + 1 < free.length && at + bytes === free[ k + 1 ].at ) {

		free[ k ].bytes += free[ k + 1 ].bytes; free.splice( k + 1, 1 );

	}

	if ( k > 0 && free[ k - 1 ].at + free[ k - 1 ].bytes === at ) {

		free[ k - 1 ].bytes += free[ k ].bytes; free.splice( k, 1 );

	}

	// a memory with nothing in it goes back to the engine (unless it is the only one)
	if ( chunks.length > 1 && free.length === 1 && free[ 0 ].bytes === chunk.bytes - chunk.base ) {

		const k = chunks.indexOf( chunk );
		if ( k !== - 1 ) chunks.splice( k, 1 );
		nextChunkBytes = Math.max( 1 << 20, nextChunkBytes >> 1 );

	}

}

function arenaChunk( minBytes ) {

	const ex0 = chunks.length > 0 ? chunks[ 0 ] : null;
	const base = ex0 !== null ? ex0.base : align64( scratch().ex.__heap_base.value );
	const pages = Math.ceil( Math.max( nextChunkBytes, base + minBytes ) / 65536 );
	if ( nextChunkBytes < MAX_CHUNK_BYTES ) nextChunkBytes *= 2;
	const memory = new WebAssembly.Memory( { initial: pages, maximum: pages } );
	const ex = new WebAssembly.Instance( kernelModule(), { env: { memory } } ).exports;
	const buffer = memory.buffer;
	const chunk = {
		ex, buffer, base, bytes: pages * 65536, free: [ { at: base, bytes: pages * 65536 - base } ],
		F64: new Float64Array( buffer ), F32: new Float32Array( buffer ), I32: new Int32Array( buffer ), U32: new Uint32Array( buffer ), U8: new Uint8Array( buffer )
	};
	chunks.push( chunk );
	return chunk;

}

const align64 = v => ( v + 63 ) & ~ 63;

// Returns { chunk, at, token }. The block is freed when `token` is garbage.
function arenaAlloc( bytes ) {

	bytes = align64( bytes );

	for ( let pass = 0; pass < 2; pass ++ ) {

		for ( let c = 0; c < chunks.length; c ++ ) {

			const chunk = chunks[ c ], free = chunk.free;

			for ( let k = 0; k < free.length; k ++ ) {

				const f = free[ k ];

				if ( f.bytes >= bytes ) {

					const at = f.at;
					if ( f.bytes === bytes ) free.splice( k, 1 ); else {

						f.at += bytes; f.bytes -= bytes;

					}

					const token = {};
					if ( blockRegistry !== null ) blockRegistry.register( token, { chunk, at, bytes } );
					return { chunk, at, token };

				}

			}

		}

		arenaChunk( bytes );

	}

	throw new Error( '3rs: batched arena allocation failed' );

}

/** Arena occupancy, for reports and tests. */
export function batchedArenaStats() {

	let bytes = 0, free = 0;
	for ( const c of chunks ) {

		bytes += c.bytes; for ( const f of c.free ) free += f.bytes;

	}

	return { memories: chunks.length, bytes, free };

}

// Moves the mesh's arrays into a fresh arena block and makes its instance infos views. Everything the
// mesh held is copied, so this is also the path for setInstanceCount, copy() and ObjectLoader.
function adopt( mesh, st, minGcap ) {

	batchedStats.adopts ++;

	const infos = mesh._instanceInfo, geos = mesh._geometryInfo;
	const mt = mesh._matricesTexture, it = mesh._indirectTexture;
	const matrices = mt.image.data, indirect = it.image.data;
	const i32s = [ mesh._multiDrawStarts, mesh._multiDrawCounts, mesh._mergedDrawStarts, mesh._mergedDrawCounts, mesh._mergedDrawInstanceCounts ];

	let ok = Array.isArray( infos ) && Array.isArray( geos ) && matrices instanceof Float32Array && indirect instanceof Uint32Array;
	let cap = ok ? Math.min( Math.floor( matrices.length / 16 ), indirect.length ) : 0;

	for ( let k = 0; k < 5 && ok; k ++ ) {

		if ( i32s[ k ] instanceof Int32Array ) cap = Math.min( cap, i32s[ k ].length ); else ok = false;

	}

	if ( ok === false || infos.length > cap ) {

		// stock tolerates this (typed arrays ignore out-of-range writes); the kernel has no such slack
		st.dead = true;
		return false;

	}

	// A clone shares its textures' image (and so the matrices) with its source: Texture.copy shares
	// the Source. One array cannot live in two memories; the mesh that owns it keeps the fast path,
	// the other one works on the shared arrays through the stock path, as stock does.
	const o1 = mt.image[ kOwner ], o2 = it.image[ kOwner ];

	if ( ( o1 !== undefined && o1 !== st && o1.dead === false ) || ( o2 !== undefined && o2 !== st && o2.dead === false ) ) {

		st.dead = true;
		return false;

	}

	const gcap = Math.max( 8, minGcap, st.gcap, geos.length * 2 ); // 100 bytes per geometry; grows by re-adopting

	// layout, as offsets into the block
	let o = 0;
	const take = ( bytes ) => {

		const at = o; o = align8( o + bytes ); return at;

	};

	const rH = take( HEADER_U32 * 4 );
	const rQ = take( PARAMS_F64 * 8 );
	const rMatrices = take( matrices.length * 4 );
	const rIndirect = take( indirect.length * 4 );
	const rI32 = [ 0, 0, 0, 0, 0 ];
	for ( let k = 0; k < 5; k ++ ) rI32[ k ] = take( i32s[ k ].length * 4 );
	const rFlags = take( cap );
	const rGeom = take( cap * 4 );
	const rKeysA = take( cap * 8 ), rKeysB = take( cap * 8 );
	const rIdxA = take( cap * 4 ), rIdxB = take( cap * 4 );
	const rGtI = take( gcap * 16 ), rGtF = take( gcap * 80 ), rMissing = take( gcap * 4 );

	const block = arenaAlloc( o );
	const chunk = block.chunk, at = block.at, buffer = chunk.buffer;
	const U8 = chunk.U8, I32 = chunk.I32, U32 = chunk.U32;
	const H = at + rH, Q = at + rQ, pMatrices = at + rMatrices, pIndirect = at + rIndirect;
	const pI32 = rI32.map( r => at + r );
	const pFlags = at + rFlags, pGeom = at + rGeom, pKeysA = at + rKeysA, pKeysB = at + rKeysB, pIdxA = at + rIdxA, pIdxB = at + rIdxB;
	const pGtI = at + rGtI, pGtF = at + rGtF, pMissing = at + rMissing;

	U8.fill( 0, pFlags, pFlags + cap ); // a reused block holds an earlier mesh's flags

	// columns that already live in the old memory
	if ( st.U8 !== null ) {

		const keep = Math.min( st.n, cap );
		U8.set( st.U8.subarray( st.pFlags, st.pFlags + keep ), pFlags );
		I32.set( st.I32.subarray( st.pGeom, st.pGeom + keep ), pGeom >> 2 );

	}

	const nMatrices = new Float32Array( buffer, pMatrices, matrices.length );
	const nIndirect = new Uint32Array( buffer, pIndirect, indirect.length );
	nMatrices.set( matrices );
	nIndirect.set( indirect );
	nMatrices[ kBlock ] = nIndirect[ kBlock ] = block.token;
	const nI32 = [];

	for ( let k = 0; k < 5; k ++ ) {

		const a = new Int32Array( buffer, pI32[ k ], i32s[ k ].length );
		a.set( i32s[ k ] );
		a[ kBlock ] = block.token;
		nI32.push( a );

	}

	const hdr = H >> 2;
	const ptrs = [ Q, pMatrices, pFlags, pGeom, pIndirect, pI32[ 0 ], pI32[ 1 ], pI32[ 2 ], pI32[ 3 ], pI32[ 4 ], pKeysA, pKeysB, pIdxA, pIdxB, pGtI, pGtF, pMissing ];
	for ( let k = 0; k < ptrs.length; k ++ ) U32[ hdr + P_PARAMS + k ] = ptrs[ k ];

	st.block = block.token;
	st.ex = chunk.ex;
	st.F64 = chunk.F64; st.F32 = chunk.F32; st.I32 = I32; st.U32 = U32; st.U8 = U8;
	st.h = H; st.H = hdr; st.Q = Q >> 3; st.pFlags = pFlags; st.pGeom = pGeom >> 2;
	st.pGtI = pGtI >> 2; st.pGtF = pGtF >> 3; st.pMissing = pMissing >> 2; st.pIdxA = pIdxA >> 2;
	st.cap = cap; st.gcap = gcap;
	st.geoSynced = false; st.geos = geos;

	// instance infos: anything that is not already this state's view at its own index becomes one
	let pending = null;

	for ( let i = 0, l = infos.length; i < l; i ++ ) {

		const e = infos[ i ];
		if ( e !== null && typeof e === 'object' && e[ kSt ] === st && e[ kIdx ] === i && i < st.n ) continue;

		if ( e === null || typeof e !== 'object' ) {

			st.dead = true; // stock would throw on this entry; let it
			return false;

		}

		if ( pending === null ) pending = [];
		pending.push( i, e.visible, e.active, e.geometryIndex );

	}

	if ( pending !== null ) {

		for ( let k = 0; k < pending.length; k += 4 ) {

			const i = pending[ k ];
			// clear whatever the slot held (flags of a view that used to sit here, side values)
			if ( ( U8[ pFlags + i ] & X_ANY ) !== 0 ) {

				for ( let b = X_VISIBLE; b <= X_GEOM; b <<= 1 ) if ( ( U8[ pFlags + i ] & b ) !== 0 ) st.exotic --;

			}

			U8[ pFlags + i ] = 0;
			const v = new InfoView( st, i );
			v.visible = pending[ k + 1 ];
			v.active = pending[ k + 2 ];
			v.geometryIndex = pending[ k + 3 ];
			infos[ i ] = v;

		}

	}

	st.infos = infos;
	st.n = infos.length;

	// hand the views out
	st.matrices = mt.image.data = nMatrices;
	st.indirect = it.image.data = nIndirect;
	mt.image[ kOwner ] = st;
	it.image[ kOwner ] = st;
	st.mstarts = mesh._multiDrawStarts = nI32[ 0 ];
	st.mcounts = mesh._multiDrawCounts = nI32[ 1 ];
	st.gstarts = mesh._mergedDrawStarts = nI32[ 2 ];
	st.gcounts = mesh._mergedDrawCounts = nI32[ 3 ];
	st.ginst = mesh._mergedDrawInstanceCounts = nI32[ 4 ];

	return true;

}

/** addInstance: the info object for a new instance (a view; a plain object when it cannot be one). */
export function batchedNewInfo( mesh, drawId, geometryId ) {

	const st = mesh[ kBatched ];

	if ( st.dead === false && current( mesh, st ) && drawId < st.cap && drawId <= st.n ) {

		const o = st.pFlags + drawId;
		if ( drawId < st.n && ( st.U8[ o ] & X_ANY ) !== 0 ) for ( let b = X_VISIBLE; b <= X_GEOM; b <<= 1 ) if ( ( st.U8[ o ] & b ) !== 0 ) st.exotic --;
		st.U8[ o ] = F_VISIBLE | F_ACTIVE;
		const v = new InfoView( st, drawId );
		v.geometryIndex = geometryId;
		if ( drawId === st.n ) st.n ++; // addInstance pushes it
		return v;

	}

	st.dead = true;
	return { visible: true, active: true, geometryIndex: geometryId };

}

// Are the arrays the mesh holds still this state's views? (They are replaced by setInstanceCount,
// copy(), ObjectLoader, and by a clone, which shares its textures' image with its source.)
function current( mesh, st ) {

	const mt = mesh._matricesTexture, it = mesh._indirectTexture;
	if ( mt === null || it === null ) return false; // disposed: stock throws, let it

	if ( mesh._instanceInfo !== st.infos || st.infos.length !== st.n ||
		mt.image.data !== st.matrices || it.image.data !== st.indirect ||
		mesh._multiDrawStarts !== st.mstarts || mesh._multiDrawCounts !== st.mcounts ||
		mesh._mergedDrawStarts !== st.gstarts || mesh._mergedDrawCounts !== st.gcounts || mesh._mergedDrawInstanceCounts !== st.ginst ) {

		return adopt( mesh, st, 0 );

	}

	return true;

}

function ready( mesh, st ) {

	if ( st.dead === true || isOff() ) return false;

	const p = _BatchedProto;
	if ( mesh.getMatrixAt !== p.getMatrixAt || mesh.getBoundingSphereAt !== p.getBoundingSphereAt ||
		mesh.getBoundingBoxAt !== p.getBoundingBoxAt || mesh.validateInstanceId !== p.validateInstanceId ) return false;

	if ( current( mesh, st ) === false ) return false;
	if ( st.exotic > 0 ) return false;

	if ( st.geoSynced === false || mesh._visibilityChanged || mesh._geometryInfo !== st.geos ) return syncGeo( mesh, st );

	return true;

}

function writeGeo( st, g, info ) {

	const I32 = st.I32, F64 = st.F64, oi = st.pGtI + g * 4, of = st.pGtF + g * 10;
	let flags = 0;

	if ( info === null || typeof info !== 'object' ) {

		flags = G_BAD;

	} else {

		const start = info.start, count = info.count;
		if ( ( start | 0 ) !== start || ( count | 0 ) !== count ) flags = G_BAD;
		I32[ oi ] = start; I32[ oi + 1 ] = count;

		const s = info.boundingSphere, b = info.boundingBox;

		if ( s !== null && s !== undefined ) {

			flags |= G_SPHERE;
			F64[ of ] = s.center.x; F64[ of + 1 ] = s.center.y; F64[ of + 2 ] = s.center.z; F64[ of + 3 ] = s.radius;

		}

		if ( b !== null && b !== undefined ) {

			flags |= G_BOX;
			F64[ of + 4 ] = b.min.x; F64[ of + 5 ] = b.min.y; F64[ of + 6 ] = b.min.z;
			F64[ of + 7 ] = b.max.x; F64[ of + 8 ] = b.max.y; F64[ of + 9 ] = b.max.z;

		}

	}

	I32[ oi + 2 ] = flags;
	return flags;

}

function syncGeo( mesh, st ) {

	const geos = mesh._geometryInfo;
	if ( ! Array.isArray( geos ) ) return false;
	const G = geos.length;

	if ( G > st.gcap ) {

		if ( adopt( mesh, st, G * 2 ) === false ) return false;

	}

	for ( let g = 0; g < G; g ++ ) writeGeo( st, g, geos[ g ] );

	// stock: `geometryId >= this._geometryCount` has no bounds; an id past the list has no entry
	const gc = mesh._geometryCount;
	const h = st.H;
	st.U32[ h + H_GCOUNT ] = gc !== gc ? G : Math.max( 0, Math.min( G, Math.ceil( gc ) ) );
	st.geos = geos;
	st.geoSynced = true;
	return true;

}

const _sphere = /*@__PURE__*/ new Sphere();
const _box = /*@__PURE__*/ new Box3();

// The kernel found geometries, used by the instances of this call, whose bounds three has not
// computed yet. Stock computes and caches them lazily at exactly this point; do the same, in JS.
function fillMissing( mesh, st, need ) {

	const U32 = st.U32, geos = st.geos;
	const m = U32[ st.H + H_MISSING ];

	for ( let k = 0; k < m; k ++ ) {

		const g = U32[ st.pMissing + k ];
		if ( ( need & G_BOX ) !== 0 ) mesh.getBoundingBoxAt( g, _box );
		if ( ( need & G_SPHERE ) !== 0 ) mesh.getBoundingSphereAt( g, _sphere );
		writeGeo( st, g, geos[ g ] );

	}

}

// ---- BatchedMesh._updateDrawParameters --------------------------------------------------------------

const _matrix = /*@__PURE__*/ new Matrix4();
const _frustum = /*@__PURE__*/ new Frustum();
const _cameraPosition = /*@__PURE__*/ new Vector3();
const _forward = /*@__PURE__*/ new Vector3();

/**
 * The body of BatchedMesh._updateDrawParameters after its early return. Returns false when the
 * call has to take the stock path (nothing has been changed in that case).
 */
export function batchedUpdate( mesh, camera, geometry, material, drawFormat ) {

	const st = mesh[ kBatched ];
	const sort = !! mesh.sortObjects, cull = !! mesh.perObjectFrustumCulled;

	// escape hatches: a user sort callback sees and may reorder the list; an array camera culls per sub-camera
	if ( ( sort && mesh.customSort !== null ) || ( cull && camera.isArrayCamera ) || ready( mesh, st ) === false ) {

		batchedStats.fallbacks ++;
		return false;

	}

	const index = geometry.getIndex();
	let bytesPerElement = index === null ? 1 : index.array.BYTES_PER_ELEMENT;
	let multiDrawMultiplier = 1;

	if ( material.wireframe ) {

		multiDrawMultiplier = 2;
		bytesPerElement = geometry.attributes.position.count > 65535 ? 4 : 2;

	}

	const smul = bytesPerElement * multiDrawMultiplier;

	if ( ( smul | 0 ) !== smul ) {

		batchedStats.fallbacks ++;
		return false;

	}

	const F64 = st.F64, U32 = st.U32, q = st.Q, h = st.H;

	if ( cull ) {

		_matrix
			.multiplyMatrices( camera.projectionMatrix, camera.matrixWorldInverse )
			.multiply( mesh.matrixWorld );

		_frustum.setFromProjectionMatrix( _matrix, camera.coordinateSystem, camera.reversedDepth );

		const planes = _frustum.planes;

		for ( let k = 0; k < 6; k ++ ) {

			const plane = planes[ k ], n = plane.normal, o = q + Q_PLANES + k * 4;
			F64[ o ] = n.x; F64[ o + 1 ] = n.y; F64[ o + 2 ] = n.z; F64[ o + 3 ] = plane.constant;

		}

	}

	if ( sort ) {

		_matrix.copy( mesh.matrixWorld ).invert();
		_cameraPosition.setFromMatrixPosition( camera.matrixWorld ).applyMatrix4( _matrix );
		_forward.set( 0, 0, - 1 ).transformDirection( camera.matrixWorld ).transformDirection( _matrix );
		F64[ q + Q_CAM ] = _cameraPosition.x; F64[ q + Q_CAM + 1 ] = _cameraPosition.y; F64[ q + Q_CAM + 2 ] = _cameraPosition.z;
		F64[ q + Q_FWD ] = _forward.x; F64[ q + Q_FWD + 1 ] = _forward.y; F64[ q + Q_FWD + 2 ] = _forward.z;

	}

	U32[ h + H_N ] = st.n;
	U32[ h + H_OPTS ] = ( cull ? OPT_CULL : 0 ) | ( sort ? OPT_SORT : 0 ) | ( material.transparent ? OPT_DESC : 0 ) | ( drawFormat === 'merged' ? OPT_MERGED : 0 );
	U32[ h + H_SMUL ] = smul;
	U32[ h + H_CMUL ] = multiDrawMultiplier;

	batchedStats.crossings ++;
	let r = st.ex.batched_update( st.h );

	if ( r === R_MISSING ) {

		fillMissing( mesh, st, G_SPHERE );
		batchedStats.crossings ++;
		r = st.ex.batched_update( st.h );

	}

	if ( r < 0 ) {

		batchedStats.fallbacks ++;
		return false;

	}

	mesh._indirectTexture.needsUpdate = true;
	mesh._multiDrawCount = r;
	mesh._mergedDrawCount = U32[ h + H_MERGED ];
	mesh._multiDrawBytesPerElement = bytesPerElement;
	mesh._visibilityChanged = false;
	return true;

}

// ---- BatchedMesh bounds ---------------------------------------------------------------------------

function batchedBounds( mesh, kind ) {

	const st = mesh[ kBatched ];

	if ( ready( mesh, st ) === false ) {

		batchedStats.fallbacks ++;
		return - 1;

	}

	st.U32[ st.H + H_N ] = st.n;
	batchedStats.crossings ++;
	let r = st.ex.batched_bounds( st.h, kind );

	if ( r === R_MISSING ) {

		fillMissing( mesh, st, kind === 0 ? G_BOX : G_SPHERE );
		batchedStats.crossings ++;
		r = st.ex.batched_bounds( st.h, kind );

	}

	if ( r < 0 ) {

		batchedStats.fallbacks ++;
		return - 1;

	}

	return st.Q + Q_OUT;

}

/** BatchedMesh.computeBoundingBox after `this.boundingBox` exists. False: take the stock loop. */
export function batchedComputeBoundingBox( mesh ) {

	const o = batchedBounds( mesh, 0 );
	if ( o < 0 ) return false;
	const F64 = mesh[ kBatched ].F64, box = mesh.boundingBox;
	box.min.x = F64[ o ]; box.min.y = F64[ o + 1 ]; box.min.z = F64[ o + 2 ];
	box.max.x = F64[ o + 3 ]; box.max.y = F64[ o + 4 ]; box.max.z = F64[ o + 5 ];
	return true;

}

/** BatchedMesh.computeBoundingSphere after `this.boundingSphere` exists. False: take the stock loop. */
export function batchedComputeBoundingSphere( mesh ) {

	const o = batchedBounds( mesh, 1 );
	if ( o < 0 ) return false;
	const F64 = mesh[ kBatched ].F64, sphere = mesh.boundingSphere;
	sphere.center.x = F64[ o ]; sphere.center.y = F64[ o + 1 ]; sphere.center.z = F64[ o + 2 ];
	sphere.radius = F64[ o + 3 ];
	return true;

}

// ---- raycast broad phase --------------------------------------------------------------------------

const _ray = /*@__PURE__*/ new Ray();

// Mesh.raycast: `_ray.copy( raycaster.ray ).recast( raycaster.near )` and `( far - near ) ** 2`
function writeRay( F64, o, raycaster ) {

	_ray.copy( raycaster.ray ).recast( raycaster.near );
	F64[ o ] = _ray.origin.x; F64[ o + 1 ] = _ray.origin.y; F64[ o + 2 ] = _ray.origin.z;
	F64[ o + 3 ] = _ray.direction.x; F64[ o + 4 ] = _ray.direction.y; F64[ o + 5 ] = _ray.direction.z;
	F64[ o + 6 ] = ( raycaster.far - raycaster.near ) ** 2;

}

/**
 * BatchedMesh.raycast: ids (ascending) of the visible, active instances whose bounding sphere passes
 * the gate at the top of Mesh.raycast; stock's per-instance raycast returns there for all others.
 * Null: loop over every instance as stock does. `probe` is the module's scratch Mesh.
 */
export function batchedRaycastCandidates( mesh, raycaster, probe ) {

	const st = mesh[ kBatched ];

	if ( st === null || probe.raycast !== meshRaycast || probe.material === undefined || ready( mesh, st ) === false ) {

		if ( st !== null ) batchedStats.fallbacks ++;
		return null;

	}

	const F64 = st.F64, q = st.Q;
	writeRay( F64, q + Q_RAY, raycaster );
	F64.set( mesh.matrixWorld.elements, q + Q_WORLD );
	st.U32[ st.H + H_N ] = st.n;

	batchedStats.crossings ++;
	let r = st.ex.batched_raycast( st.h );

	if ( r === R_MISSING ) {

		fillMissing( mesh, st, G_SPHERE | G_BOX );
		batchedStats.crossings ++;
		r = st.ex.batched_raycast( st.h );

	}

	if ( r < 0 ) {

		batchedStats.fallbacks ++;
		return null;

	}

	return st.U32.slice( st.pIdxA, st.pIdxA + r );

}

// ---- InstancedMesh (shared scratch instance) --------------------------------------------------------

let _scratch = null;

function scratch() {

	if ( _scratch === null ) {

		const memory = new WebAssembly.Memory( { initial: 4 } );
		const ex = new WebAssembly.Instance( kernelModule(), { env: { memory } } ).exports;
		const base = align8( ex.__heap_base.value );
		_scratch = { memory, ex, base, F64: null, F32: null, U32: null, bytes: 0 };
		scratchViews();

	}

	return _scratch;

}

function scratchViews() {

	const b = _scratch.memory.buffer;
	_scratch.F64 = new Float64Array( b ); _scratch.F32 = new Float32Array( b ); _scratch.U32 = new Uint32Array( b );
	_scratch.bytes = b.byteLength;

}

// scratch layout: [ base: 32 f64 params | matrices f32 x16n | candidates u32 xn ]
function scratchReserve( n ) {

	const s = scratch();
	const need = s.base + 256 + n * 68;

	if ( need > s.bytes ) {

		s.memory.grow( Math.ceil( ( need - s.bytes ) / 65536 ) );
		scratchViews();

	}

	return s;

}

let _instancedGetMatrixAt = null;

/** Called once by InstancedMesh.js with its class. */
export function instancedRegister( InstancedMesh ) {

	_instancedGetMatrixAt = InstancedMesh.prototype.getMatrixAt;

}

// The matrices of the first `count` instances as one Float32Array, or null when the mesh is not in
// the shape the kernel reads (then stock's per-instance getMatrixAt loop decides what happens).
function instanceMatrices( mesh ) {

	if ( isOff() || mesh.getMatrixAt !== _instancedGetMatrixAt ) return null;
	const attribute = mesh.instanceMatrix, count = mesh.count;
	if ( attribute === null || attribute === undefined ) return null;
	const array = attribute.array;
	if ( ! ( array instanceof Float32Array ) || ( count | 0 ) !== count || count < 0 || array.length < count * 16 ) return null;
	return array;

}

function instancedBounds( mesh, kind, geo ) {

	const array = instanceMatrices( mesh );
	if ( array === null ) return null;

	const count = mesh.count;
	const s = scratchReserve( count );
	const q = s.base >> 3, F64 = s.F64;

	if ( kind === 0 ) {

		F64[ q ] = geo.min.x; F64[ q + 1 ] = geo.min.y; F64[ q + 2 ] = geo.min.z;
		F64[ q + 3 ] = geo.max.x; F64[ q + 4 ] = geo.max.y; F64[ q + 5 ] = geo.max.z;

	} else {

		F64[ q ] = geo.center.x; F64[ q + 1 ] = geo.center.y; F64[ q + 2 ] = geo.center.z; F64[ q + 3 ] = geo.radius;

	}

	const pm = s.base + 256;
	s.F32.set( count * 16 === array.length ? array : array.subarray( 0, count * 16 ), pm >> 2 );
	batchedStats.crossings ++;
	s.ex.batched_im_bounds( kind, pm, count, s.base, s.base + 64 );
	return s;

}

/** InstancedMesh.computeBoundingBox after both boxes exist. False: take the stock loop. */
export function instancedComputeBoundingBox( mesh ) {

	const s = instancedBounds( mesh, 0, mesh.geometry.boundingBox );
	if ( s === null ) return false;
	const F64 = s.F64, o = ( s.base >> 3 ) + 8, box = mesh.boundingBox;
	box.min.x = F64[ o ]; box.min.y = F64[ o + 1 ]; box.min.z = F64[ o + 2 ];
	box.max.x = F64[ o + 3 ]; box.max.y = F64[ o + 4 ]; box.max.z = F64[ o + 5 ];
	return true;

}

/** InstancedMesh.computeBoundingSphere after both spheres exist. False: take the stock loop. */
export function instancedComputeBoundingSphere( mesh ) {

	const s = instancedBounds( mesh, 1, mesh.geometry.boundingSphere );
	if ( s === null ) return false;
	const F64 = s.F64, o = ( s.base >> 3 ) + 8, sphere = mesh.boundingSphere;
	sphere.center.x = F64[ o ]; sphere.center.y = F64[ o + 1 ]; sphere.center.z = F64[ o + 2 ];
	sphere.radius = F64[ o + 3 ];
	return true;

}

/**
 * InstancedMesh.raycast: ids (ascending) of the instances whose bounding sphere passes the gate at
 * the top of Mesh.raycast. Null: loop over every instance as stock does. `probe` is the module's
 * scratch Mesh, already given the geometry and material.
 */
export function instancedRaycastCandidates( mesh, raycaster, probe ) {

	if ( probe.raycast !== meshRaycast ) return null;
	const array = instanceMatrices( mesh );
	if ( array === null ) return null;

	const count = mesh.count;
	if ( count === 0 ) return new Uint32Array( 0 );

	// Mesh.raycast computes this on the first instance
	const geometry = probe.geometry;
	if ( geometry.boundingSphere === null ) geometry.computeBoundingSphere();
	const gs = geometry.boundingSphere;

	const s = scratchReserve( count );
	const q = s.base >> 3, F64 = s.F64;
	writeRay( F64, q, raycaster );
	F64.set( mesh.matrixWorld.elements, q + 8 );
	F64[ q + 24 ] = gs.center.x; F64[ q + 25 ] = gs.center.y; F64[ q + 26 ] = gs.center.z; F64[ q + 27 ] = gs.radius;

	const pm = s.base + 256, pc = pm + count * 64;
	s.F32.set( count * 16 === array.length ? array : array.subarray( 0, count * 16 ), pm >> 2 );
	batchedStats.crossings ++;
	const r = s.ex.batched_im_raycast( pm, count, s.base, pc );
	return s.U32.slice( pc >> 2, ( pc >> 2 ) + r );

}
