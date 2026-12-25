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
// MEMORY. One block of the seam's shared arena (slab.malloc) per BatchedMesh, in the one kernel
// memory. The arrays three hands out (the matrices and indirect textures' image.data,
// _multiDrawStarts/Counts and the three merged-draw arrays) are typed arrays over that block.
// The memory grows (any slab allocation by anybody can do it: a new Object3D, another organ), and
// in the default growth mode that detaches every typed array over it. Addresses never change, so
// this file keeps addresses only and reads slab.F64 / slab.U32 ... where it uses them; and on every
// growth (slab.onGrow) it gives each live mesh fresh arrays over the same bytes, in the same
// properties. A reference to one of those arrays that was taken BEFORE a growth and is still held
// after it is dead (length 0); three itself always re-reads the property.
// A block is returned to the arena when nothing refers to it any more: the mesh's state and every
// array handed out for it hold the same token object, and a FinalizationRegistry watches the token.
// setInstanceCount, copy(), ObjectLoader and a geometry table overflow all go through adopt(),
// which moves whatever arrays the mesh holds at that moment into a fresh block.
// InstancedMesh keeps its own instanceMatrix array (a public, replaceable attribute); its matrices
// are block-copied (one TypedArray.set) into a scratch block per call.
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

import { slab, organOff, worldOf, FLAG_BYTES } from './slab.js';
import { quietGeometry, quietMaterial, quietMesh } from './getters.js';
import { Matrix4 } from '../math/Matrix4.js';
import { Vector3 } from '../math/Vector3.js';
import { Frustum } from '../math/Frustum.js';
import { Sphere } from '../math/Sphere.js';
import { Box3 } from '../math/Box3.js';
import { Ray } from '../math/Ray.js';
import { Mesh } from '../objects/Mesh.js';

// This organ's own wasm module, instantiated the first time it is needed (see slab.loadOrgan). The module's
// bytes are handed in by the classes the feature belongs to (their constructors call batchedWasm), not imported
// here: this file is reached from methods every page keeps, so an import here would put the bytes in every
// bundle. Until a constructor has run, the organ counts as off and three's own code does the work.
let _k = null, _wasm = null;
// They hand in their stock methods as well (taken when their module loaded), for the same reason: a module-level
// registration call would keep both classes in every bundle.
export function batchedWasm( source, batchedStock, instancedGetMatrixAt ) {

	_wasm = source;
	if ( batchedStock !== undefined ) _BatchedProto = batchedStock;
	if ( instancedGetMatrixAt !== undefined ) _instancedGetMatrixAt = instancedGetMatrixAt;

}
function K() { return _k !== null ? _k : ( _k = slab.loadOrgan( 'batched', _wasm ) ); } // null while a fetched module is on its way: see noKernel

export { worldOf };
export const kBatched = Symbol( '3rs_batched' );
const kSt = Symbol( '3rs_b_st' );
const kIdx = Symbol( '3rs_b_i' );
const kOwner = Symbol( '3rs_b_owner' ); // on a texture's image: the state whose memory holds its data

/** Kernel calls made by this organ since load (O(1) per mesh per phase; 2 when bounds had to be filled in). */
export const batchedStats = { crossings: 0, adopts: 0, fallbacks: 0 };

/**
 * Escape-hatch coverage (3rs/gate/README.md): BatchedMesh draw-list updates, bounds and raycast candidate
 * searches, and InstancedMesh bounds and candidate searches, done by the kernel / handed back to stock.
 */
export const coverage = { handled: 0, declined: 0 };
function tally( r ) { if ( r === false || r === null || r === undefined ) coverage.declined ++; else coverage.handled ++; return r; }

const isOff = () => _wasm === null || organOff( 'batched' ); // also true when the kernel could not be instantiated
// isOff decides at birth (a mesh's state lives in the slab's memory, which is always there); this decides per call,
// and is also true while a fetched module is on its way: that call takes the stock path
const noKernel = () => isOff() || slab.organReady( 'batched', _wasm ) === false;

// taken at load through a pure expression, so a bundle without BatchedMesh / InstancedMesh drops it (and Mesh with it)
const meshRaycast = /*@__PURE__*/ ( () => Mesh.prototype.raycast )();
// what Mesh.raycast calls of three's maths: patched, it is code of the user's
const _gate = /*@__PURE__*/ ( () => ( { hit: Ray.prototype.intersectSphere, box: Ray.prototype.intersectsBox, tri: Ray.prototype.intersectTriangle, move: Sphere.prototype.applyMatrix4, inside: Sphere.prototype.containsPoint } ) )();
// No code of the user's in the raycasts of the instances that are reached? It may move the mesh or an instance: those that come later are then tested as they are at their turn
const quiet = probe => quietMesh( probe ) && quietMaterial( probe.material ) && quietGeometry( probe.geometry );
const gateStock = () => Ray.prototype.intersectSphere === _gate.hit && Ray.prototype.intersectsBox === _gate.box && Ray.prototype.intersectTriangle === _gate.tri && Sphere.prototype.applyMatrix4 === _gate.move && Sphere.prototype.containsPoint === _gate.inside;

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

// Built inside a pure function so that the prototype writes are not module-level side effects: a bundle
// without BatchedMesh drops all of it.
const InfoView = /*@__PURE__*/ ( () => {

	function InfoView( st, i ) {

		this[ kSt ] = st;
		this[ kIdx ] = i;

	}

	function defineFlag( name, bit, xbit, field ) {

		Object.defineProperty( InfoView.prototype, name, {
			enumerable: true,
			get() {

				const st = this[ kSt ], f = FLAG_BYTES[ st.pFlags + this[ kIdx ] ];
				if ( this[ kIdx ] >= st.cap ) return false; // kept by user code while the mesh was given fewer (copy()): nothing of it is left
				return ( f & xbit ) === 0 ? ( f & bit ) !== 0 : st.exoticValues.get( this[ kIdx ] * 3 + field );

			},
			set( v ) {

				const st = this[ kSt ], o = st.pFlags + this[ kIdx ];
				if ( this[ kIdx ] >= st.cap ) return;
				let f = FLAG_BYTES[ o ];
				if ( ( f & xbit ) !== 0 ) {

					st.exotic --; f &= ~ xbit;

				}

				if ( v === true ) f |= bit;
				else if ( v === false ) f &= ~ bit;
				else {

					st.exotic ++; f |= xbit; st.exoticValues.set( this[ kIdx ] * 3 + field, v );

				}

				FLAG_BYTES[ o ] = f;

			}
		} );

	}

	defineFlag( 'visible', F_VISIBLE, X_VISIBLE, 0 );
	defineFlag( 'active', F_ACTIVE, X_ACTIVE, 1 );

	Object.defineProperty( InfoView.prototype, 'geometryIndex', {
		enumerable: true,
		get() {

			const st = this[ kSt ], i = this[ kIdx ];
			if ( i >= st.cap ) return - 1;
			return ( FLAG_BYTES[ st.pFlags + i ] & X_GEOM ) === 0 ? slab.I32[ st.pGeom + i ] : st.exoticValues.get( i * 3 + 2 );

		},
		set( v ) {

			const st = this[ kSt ], i = this[ kIdx ], o = st.pFlags + i;
			if ( i >= st.cap ) return;
			if ( ( FLAG_BYTES[ o ] & X_GEOM ) !== 0 ) {

				st.exotic --; FLAG_BYTES[ o ] &= ~ X_GEOM;

			}

			if ( ( v | 0 ) === v && ! Object.is( v, - 0 ) ) slab.I32[ st.pGeom + i ] = v;
			else {

				st.exotic ++; FLAG_BYTES[ o ] |= X_GEOM; st.exoticValues.set( i * 3 + 2, v );

			}

		}
	} );

	return InfoView;

} )();

/** setInstanceCount took this one off the end of the list: whoever holds it has a plain object from now on, as in stock. */
export function batchedLetGo( info ) {

	if ( info[ kSt ] === undefined ) return;
	const { visible, active, geometryIndex } = plainInstanceInfo( info ), plain = value => ( { value, writable: true, enumerable: true, configurable: true } );
	Object.defineProperties( info, { visible: plain( visible ), active: plain( active ), geometryIndex: plain( geometryIndex ) } );

}

/** three's `{ ...info }`, which finds no data fields on a view. */
export function plainInstanceInfo( info ) {

	return info.constructor === Object ? { ...info } : { visible: info.visible, active: info.active, geometryIndex: info.geometryIndex };

}

// ---- per-mesh state -------------------------------------------------------------------------------

class BatchedState {

	constructor( mesh ) {

		this.mesh = new WeakRef( mesh ); // a texture image leads here (kOwner), and a clone shares it: it must not hold the source mesh
		this.dead = false; // the mesh holds something this organ cannot mirror: stock path for good
		this.block = null; // token of the arena block; every array handed out holds it too
		// addresses in the kernel memory (h: bytes; the rest: indices into the slab array of their type)
		this.h = 0; this.H = 0; this.Q = 0; this.pFlags = 0; this.pGeom = 0; this.pGtI = 0; this.pGtF = 0; this.pMissing = 0; this.pIdxA = 0;
		this.pViews = null; this.viewLens = null; // byte addresses and lengths of the seven handed-out arrays
		this.mImage = null; this.iImage = null; // the textures' image objects that hold two of them
		this.inStock = false; // stock's body is running on JS copies of the arrays (stockOnCopies)
		this.ref = new WeakRef( this ); // in `live` from its first block until its last block is freed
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
	const st = new BatchedState( mesh );
	adopt( mesh, st, 0 );
	return st;

}

const align8 = v => ( ( v + 7 ) & ~ 7 ) >>> 0;

// ---- blocks ---------------------------------------------------------------------------------------

const kBlock = Symbol( '3rs_b_block' ); // on a handed-out typed array: keeps its block's token alive
let liveBlocks = 0, liveBytes = 0;

// slab.mallocFor is not used: a block is re-allocated while its owner lives (re-adopt), and a
// finalizer that frees "the pointer the owner was registered with" would then free a stranger's block.
const blockRegistry = /*@__PURE__*/ new FinalizationRegistry( held => {

	liveBlocks --; liveBytes -= held.bytes;
	slab.free( held.at );
	if ( held.ref.deref() === undefined ) live.delete( held.ref ); // a state's last block outlives it

} );

/** This organ's share of the kernel memory, for reports and tests. */
export function batchedArenaStats() {

	return { memories: 1, blocks: liveBlocks, used: liveBytes, bytes: slab.buffer.byteLength, generation: slab.generation };

}

// Every state that may have arrays handed out, weakly: growth has to reach all of them.
const live = new Set();

const VIEW_TYPES = [ Float32Array, Uint32Array, Int32Array, Int32Array, Int32Array, Int32Array, Int32Array ];

// Fresh arrays over the state's block (the memory grew and the old ones are detached), put where
// the old ones were. A property that no longer holds this state's array is left alone.
function review( st ) {

	const mesh = st.mesh.deref() || {}, buffer = slab.buffer, p = st.pViews, token = st.block;
	const old = [ st.matrices, st.indirect, st.mstarts, st.mcounts, st.gstarts, st.gcounts, st.ginst ];
	const lens = st.viewLens, now = [];

	for ( let k = 0; k < 7; k ++ ) {

		const a = new VIEW_TYPES[ k ]( buffer, p[ k ], lens[ k ] );
		a[ kBlock ] = token;
		now.push( a );

	}

	// a clone shares the image, so the image is reached through the state, not only through the mesh
	// (no image yet: a growth between taking the first block and handing its arrays out)
	if ( st.mImage !== null && st.mImage.data === old[ 0 ] ) st.mImage.data = now[ 0 ];
	if ( st.iImage !== null && st.iImage.data === old[ 1 ] ) st.iImage.data = now[ 1 ];
	if ( mesh._multiDrawStarts === old[ 2 ] ) mesh._multiDrawStarts = now[ 2 ];
	if ( mesh._multiDrawCounts === old[ 3 ] ) mesh._multiDrawCounts = now[ 3 ];
	if ( mesh._mergedDrawStarts === old[ 4 ] ) mesh._mergedDrawStarts = now[ 4 ];
	if ( mesh._mergedDrawCounts === old[ 5 ] ) mesh._mergedDrawCounts = now[ 5 ];
	if ( mesh._mergedDrawInstanceCounts === old[ 6 ] ) mesh._mergedDrawInstanceCounts = now[ 6 ];
	st.matrices = now[ 0 ]; st.indirect = now[ 1 ];
	st.mstarts = now[ 2 ]; st.mcounts = now[ 3 ]; st.gstarts = now[ 4 ]; st.gcounts = now[ 5 ]; st.ginst = now[ 6 ];

}

// registered when the first block is handed out (adopt), not at load: a module-level call would keep this
// file in every bundle
let _growHooked = false;
function onGrowBatched() {

	for ( const ref of live ) {

		const st = ref.deref();
		if ( st === undefined ) live.delete( ref );
		else if ( st.block !== null ) review( st );

	}

}

// Moves the mesh's arrays into a fresh arena block and makes its instance infos views. Everything the
// mesh held is copied, so this is also the path for setInstanceCount, copy() and ObjectLoader.
function adopt( mesh, st, minGcap ) {

	batchedStats.adopts ++;

	const infos = mesh._instanceInfo, geos = mesh._geometryInfo;
	const mt = mesh._matricesTexture, it = mesh._indirectTexture;
	const held = () => [ mt.image.data, it.image.data, mesh._multiDrawStarts, mesh._multiDrawCounts, mesh._mergedDrawStarts, mesh._mergedDrawCounts, mesh._mergedDrawInstanceCounts ];
	let src = held();

	let ok = Array.isArray( infos ) && Array.isArray( geos ) && src[ 0 ] instanceof Float32Array && src[ 1 ] instanceof Uint32Array;
	let cap = ok ? Math.min( Math.floor( src[ 0 ].length / 16 ), src[ 1 ].length ) : 0;

	for ( let k = 2; k < 7 && ok; k ++ ) {

		if ( src[ k ] instanceof Int32Array ) cap = Math.min( cap, src[ k ].length ); else ok = false;

	}

	// stock tolerates arrays shorter than the instance list (typed arrays ignore out-of-range
	// writes), and throws on an entry that is not an object; the kernel has no such slack
	if ( ok ) for ( let i = 0, l = infos.length; i < l && ok; i ++ ) ok = infos[ i ] !== null && typeof infos[ i ] === 'object';

	if ( ok === false || infos.length > cap ) {

		st.dead = true;
		return false;

	}

	// A clone shares its textures' image (and so the matrices) with its source: Texture.copy shares
	// the Source. One array cannot live in two blocks; the mesh that owns it keeps the fast path,
	// the other one works on the shared arrays through the stock path, as stock does.
	const o1 = mt.image[ kOwner ], o2 = it.image[ kOwner ];

	if ( ( o1 !== undefined && o1 !== st && o1.dead === false ) || ( o2 !== undefined && o2 !== st && o2.dead === false ) ) {

		st.dead = true;
		return false;

	}

	const gcap = Math.max( 8, minGcap, st.gcap, geos.length * 2 ); // 100 bytes per geometry; grows by re-adopting
	const lens = src.map( a => a.length );

	// layout, as offsets into the block
	let o = 0;
	const take = ( bytes ) => {

		const at = o; o = align8( o + bytes ); return at;

	};

	const rH = take( HEADER_U32 * 4 );
	const rQ = take( PARAMS_F64 * 8 );
	const rViews = lens.map( l => take( l * 4 ) );
	const rFlags = take( cap );
	const rGeom = take( cap * 4 );
	const rKeysA = take( cap * 8 ), rKeysB = take( cap * 8 );
	const rIdxA = take( cap * 4 ), rIdxB = take( cap * 4 );
	const rGtI = take( gcap * 16 ), rGtF = take( gcap * 80 ), rMissing = take( gcap * 4 );

	// instance infos that are not already this state's views at their own index: read now, before the block is
	// taken, since a plain info object (ObjectLoader, copy) may have getters, and user code may allocate and grow the
	// memory, which would detach the views made below
	let pending = null;

	for ( let i = 0, l = infos.length; i < l; i ++ ) {

		const e = infos[ i ];
		if ( e[ kSt ] === st && e[ kIdx ] === i && i < st.n ) continue;
		if ( pending === null ) pending = [];
		pending.push( i, e.visible, e.active, e.geometryIndex );

	}

	const bytes = o;
	const at = slab.tryMalloc( bytes ); // zeroed. May grow the memory: every array read before this line may be dead,

	if ( at === 0 ) {

		// the memory cannot hold it: nothing has been changed, the mesh stays on the stock path
		st.dead = true;
		return false;

	}

	src = held(); // so the mesh's arrays (which growth has just replaced, if they were ours) are read again
	const token = {};
	blockRegistry.register( token, { at, bytes, ref: st.ref } );
	live.add( st.ref );
	if ( _growHooked === false && slab.memory !== null ) { _growHooked = true; slab.onGrow( onGrowBatched ); }
	liveBlocks ++; liveBytes += bytes;

	const buffer = slab.buffer, U8 = slab.U8, I32 = slab.I32, U32 = slab.U32;
	const H = at + rH, Q = at + rQ;
	const pViews = rViews.map( r => at + r );
	const pFlags = at + rFlags, pGeom = at + rGeom, pKeysA = at + rKeysA, pKeysB = at + rKeysB, pIdxA = at + rIdxA, pIdxB = at + rIdxB;
	const pGtI = at + rGtI, pGtF = at + rGtF, pMissing = at + rMissing;

	// columns that already live in the state's old block
	if ( st.block !== null ) {

		const keep = Math.min( st.n, cap );
		U8.copyWithin( pFlags, st.pFlags, st.pFlags + keep );
		I32.copyWithin( pGeom >>> 2, st.pGeom, st.pGeom + keep );

	}

	const now = [];

	for ( let k = 0; k < 7; k ++ ) {

		const a = new VIEW_TYPES[ k ]( buffer, pViews[ k ], lens[ k ] );
		a.set( src[ k ] );
		a[ kBlock ] = token;
		now.push( a );

	}

	const hdr = H >>> 2;
	const ptrs = [ Q, pViews[ 0 ], pFlags, pGeom, pViews[ 1 ], pViews[ 2 ], pViews[ 3 ], pViews[ 4 ], pViews[ 5 ], pViews[ 6 ], pKeysA, pKeysB, pIdxA, pIdxB, pGtI, pGtF, pMissing ];
	for ( let k = 0; k < ptrs.length; k ++ ) U32[ hdr + P_PARAMS + k ] = ptrs[ k ];

	st.block = token;
	st.h = H; st.H = hdr; st.Q = Q >>> 3; st.pFlags = pFlags; st.pGeom = pGeom >>> 2;
	st.pGtI = pGtI >>> 2; st.pGtF = pGtF >>> 3; st.pMissing = pMissing >>> 2; st.pIdxA = pIdxA >>> 2;
	st.pViews = pViews; st.viewLens = lens;
	st.cap = cap; st.gcap = gcap;
	st.geoSynced = false; st.geos = geos;

	// instance infos: anything that is not already this state's view at its own index becomes one (read above)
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

	// hand the arrays out
	st.mImage = mt.image; st.iImage = it.image;
	st.matrices = mt.image.data = now[ 0 ];
	st.indirect = it.image.data = now[ 1 ];
	mt.image[ kOwner ] = st;
	it.image[ kOwner ] = st;
	st.mstarts = mesh._multiDrawStarts = now[ 2 ];
	st.mcounts = mesh._multiDrawCounts = now[ 3 ];
	st.gstarts = mesh._mergedDrawStarts = now[ 4 ];
	st.gcounts = mesh._mergedDrawCounts = now[ 5 ];
	st.ginst = mesh._mergedDrawInstanceCounts = now[ 6 ];

	return true;

}

/** addInstance: the info object for a new instance (a view; a plain object when it cannot be one). */
export function batchedNewInfo( mesh, drawId, geometryId ) {

	const st = mesh[ kBatched ];

	if ( st.dead === false && current( mesh, st ) && drawId < st.cap && drawId <= st.n ) {

		const o = st.pFlags + drawId;
		if ( drawId < st.n && ( FLAG_BYTES[ o ] & X_ANY ) !== 0 ) for ( let b = X_VISIBLE; b <= X_GEOM; b <<= 1 ) if ( ( FLAG_BYTES[ o ] & b ) !== 0 ) st.exotic --;
		FLAG_BYTES[ o ] = F_VISIBLE | F_ACTIVE;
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

	if ( st.dead === true || noKernel() ) return false;

	const p = _BatchedProto;
	if ( mesh.getMatrixAt !== p.getMatrixAt || mesh.getBoundingSphereAt !== p.getBoundingSphereAt ||
		mesh.getBoundingBoxAt !== p.getBoundingBoxAt || mesh.validateInstanceId !== p.validateInstanceId ) return false;

	if ( current( mesh, st ) === false ) return false;
	if ( st.exotic > 0 ) return false;

	if ( st.geoSynced === false || mesh._visibilityChanged || mesh._geometryInfo !== st.geos ) return syncGeo( mesh, st );

	return true;

}

function writeGeo( st, g, info ) {

	const I32 = slab.I32, F64 = slab.F64, oi = st.pGtI + g * 4, of = st.pGtF + g * 10;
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
	slab.U32[ h + H_GCOUNT ] = gc !== gc ? G : Math.max( 0, Math.min( G, Math.ceil( gc ) ) );
	st.geos = geos;
	st.geoSynced = true;
	return true;

}

const _sphere = /*@__PURE__*/ new Sphere();
const _box = /*@__PURE__*/ new Box3();

// The kernel found geometries, used by the instances of this call, whose bounds three has not
// computed yet. Stock computes and caches them lazily at exactly this point; do the same, in JS.
function fillMissing( mesh, st, need ) {

	const geos = st.geos;
	const m = slab.U32[ st.H + H_MISSING ];

	for ( let k = 0; k < m; k ++ ) {

		const g = slab.U32[ st.pMissing + k ];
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
	if ( st.inStock === true ) return false; // the stock body below, run by stockOnCopies
	const r = tally( batchedUpdate_( mesh, camera, geometry, material, drawFormat ) );
	if ( r === true ) return true;

	// stock's body clears _visibilityChanged, the sign of a changed geometry, and the kernel's table has not seen the change
	if ( mesh._visibilityChanged ) st.geoSynced = false;
	if ( userCodeInStock( mesh, st ) === false ) return false;
	stockOnCopies( mesh, st, camera, geometry, material, drawFormat );
	st.geoSynced = false; // the user's code in there may have picked (which syncs) and changed a geometry after that
	return true;

}

// Stock's body writes the draw list through locals it read at its top, and in between it can call user code
// (customSort, an overridden getMatrixAt / getBoundingSphereAt). That code may allocate, and an allocation may
// grow the memory: the locals, this state's views, are then detached and the writes vanish. So when the arrays
// are still ours and user code can run, stock writes into JS copies instead, and they are copied back afterwards.
function userCodeInStock( mesh, st ) {

	if ( _BatchedProto === null || _BatchedProto.updateDrawParameters === undefined || st.block === null || st.dead === true ) return false;
	if ( mesh._multiDrawStarts !== st.mstarts || mesh._indirectTexture === null || mesh._indirectTexture.image.data !== st.indirect ) return false;
	return ( !! mesh.sortObjects && mesh.customSort !== null ) || mesh.getMatrixAt !== _BatchedProto.getMatrixAt || mesh.getBoundingSphereAt !== _BatchedProto.getBoundingSphereAt;

}

function stockOnCopies( mesh, st, camera, geometry, material, drawFormat ) {

	const image = st.iImage;
	const js = [ st.mstarts.slice(), st.mcounts.slice(), st.gstarts.slice(), st.gcounts.slice(), st.ginst.slice(), st.indirect.slice() ];
	mesh._multiDrawStarts = js[ 0 ]; mesh._multiDrawCounts = js[ 1 ];
	mesh._mergedDrawStarts = js[ 2 ]; mesh._mergedDrawCounts = js[ 3 ]; mesh._mergedDrawInstanceCounts = js[ 4 ];
	image.data = js[ 5 ];
	st.inStock = true;

	try {

		_BatchedProto.updateDrawParameters.call( mesh, camera, geometry, material, drawFormat );

	} finally {

		st.inStock = false;
		// the views as they are now (a growth inside has replaced them on the state, not on the mesh, which held the copies)
		const views = [ st.mstarts, st.mcounts, st.gstarts, st.gcounts, st.ginst, st.indirect ];
		const held = [ mesh._multiDrawStarts, mesh._multiDrawCounts, mesh._mergedDrawStarts, mesh._mergedDrawCounts, mesh._mergedDrawInstanceCounts, mesh._indirectTexture !== null ? mesh._indirectTexture.image.data : null ]; // (setInstanceCount makes a new texture, dispose() leaves none)
		// A user's array is left alone. An instance added by the callback may have moved the state to a fresh block: the
		// mesh then holds its new views, copied from ours before stock had finished with them.
		for ( let k = 0; k < 6; k ++ ) if ( held[ k ] === js[ k ] || ( held[ k ] === views[ k ] && held[ k ].length === js[ k ].length ) ) views[ k ].set( js[ k ] );
		if ( held[ 0 ] === js[ 0 ] ) mesh._multiDrawStarts = st.mstarts;
		if ( held[ 1 ] === js[ 1 ] ) mesh._multiDrawCounts = st.mcounts;
		if ( held[ 2 ] === js[ 2 ] ) mesh._mergedDrawStarts = st.gstarts;
		if ( held[ 3 ] === js[ 3 ] ) mesh._mergedDrawCounts = st.gcounts;
		if ( held[ 4 ] === js[ 4 ] ) mesh._mergedDrawInstanceCounts = st.ginst;
		if ( held[ 5 ] === js[ 5 ] ) image.data = st.indirect;

	}

}

function batchedUpdate_( mesh, camera, geometry, material, drawFormat ) {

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

	const world = worldOf( mesh ), opts = ( cull ? OPT_CULL : 0 ) | ( sort ? OPT_SORT : 0 ) | ( material.transparent ? OPT_DESC : 0 ) | ( drawFormat === 'merged' ? OPT_MERGED : 0 );

	if ( cull ) {

		_matrix
			.multiplyMatrices( camera.projectionMatrix, camera.matrixWorldInverse )
			.multiply( world );

		_frustum.setFromProjectionMatrix( _matrix, camera.coordinateSystem, camera.reversedDepth );

		const planes = _frustum.planes, F64 = slab.F64, q = st.Q; // after the last read of a user's object: a getter may grow the memory

		for ( let k = 0; k < 6; k ++ ) {

			const plane = planes[ k ], n = plane.normal, o = q + Q_PLANES + k * 4;
			F64[ o ] = n.x; F64[ o + 1 ] = n.y; F64[ o + 2 ] = n.z; F64[ o + 3 ] = plane.constant;

		}

	}

	if ( sort ) {

		const cameraWorld = worldOf( camera );
		_matrix.copy( world ).invert();
		_cameraPosition.setFromMatrixPosition( cameraWorld ).applyMatrix4( _matrix );
		_forward.set( 0, 0, - 1 ).transformDirection( cameraWorld ).transformDirection( _matrix );
		const F64 = slab.F64, q = st.Q;
		F64[ q + Q_CAM ] = _cameraPosition.x; F64[ q + Q_CAM + 1 ] = _cameraPosition.y; F64[ q + Q_CAM + 2 ] = _cameraPosition.z;
		F64[ q + Q_FWD ] = _forward.x; F64[ q + Q_FWD + 1 ] = _forward.y; F64[ q + Q_FWD + 2 ] = _forward.z;

	}

	const U32 = slab.U32, h = st.H;
	U32[ h + H_N ] = st.n;
	U32[ h + H_OPTS ] = opts;
	U32[ h + H_SMUL ] = smul;
	U32[ h + H_CMUL ] = multiDrawMultiplier;

	const ex = K();
	batchedStats.crossings ++; slab.crossings ++;
	let r = ex.batched_update( st.h );

	if ( r === R_MISSING ) {

		fillMissing( mesh, st, G_SPHERE );
		batchedStats.crossings ++; slab.crossings ++;
		r = ex.batched_update( st.h );

	}

	if ( r < 0 ) {

		batchedStats.fallbacks ++;
		return false;

	}

	mesh._indirectTexture.needsUpdate = true;
	mesh._multiDrawCount = r;
	mesh._mergedDrawCount = slab.U32[ h + H_MERGED ];
	mesh._multiDrawBytesPerElement = bytesPerElement;
	mesh._visibilityChanged = false;
	return true;

}

// ---- BatchedMesh bounds ---------------------------------------------------------------------------

function batchedBounds( mesh, kind ) {

	const st = mesh[ kBatched ];

	if ( gateStock() === false || ready( mesh, st ) === false ) {

		batchedStats.fallbacks ++;
		return - 1;

	}

	const ex = K();
	slab.U32[ st.H + H_N ] = st.n;
	batchedStats.crossings ++; slab.crossings ++;
	let r = ex.batched_bounds( st.h, kind );

	if ( r === R_MISSING ) {

		fillMissing( mesh, st, kind === 0 ? G_BOX : G_SPHERE );
		batchedStats.crossings ++; slab.crossings ++;
		r = ex.batched_bounds( st.h, kind );

	}

	if ( r < 0 ) {

		batchedStats.fallbacks ++;
		return - 1;

	}

	return st.Q + Q_OUT;

}

/** BatchedMesh.computeBoundingBox after `this.boundingBox` exists. False: take the stock loop. */
export function batchedComputeBoundingBox( mesh ) { return tally( batchedComputeBoundingBox_( mesh ) ); }
function batchedComputeBoundingBox_( mesh ) {

	const o = batchedBounds( mesh, 0 );
	if ( o < 0 ) return false;
	const F64 = slab.F64, box = mesh.boundingBox;
	box.min.x = F64[ o ]; box.min.y = F64[ o + 1 ]; box.min.z = F64[ o + 2 ];
	box.max.x = F64[ o + 3 ]; box.max.y = F64[ o + 4 ]; box.max.z = F64[ o + 5 ];
	return true;

}

/** BatchedMesh.computeBoundingSphere after `this.boundingSphere` exists. False: take the stock loop. */
export function batchedComputeBoundingSphere( mesh ) { return tally( batchedComputeBoundingSphere_( mesh ) ); }
function batchedComputeBoundingSphere_( mesh ) {

	const o = batchedBounds( mesh, 1 );
	if ( o < 0 ) return false;
	const F64 = slab.F64, sphere = mesh.boundingSphere;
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
export function batchedRaycastCandidates( mesh, raycaster, probe ) { return tally( batchedRaycastCandidates_( mesh, raycaster, probe ) ); }
function batchedRaycastCandidates_( mesh, raycaster, probe ) {

	const st = mesh[ kBatched ];

	if ( st === null || probe.raycast !== meshRaycast || gateStock() === false || probe.material === undefined || ready( mesh, st ) === false ) {

		if ( st !== null ) batchedStats.fallbacks ++;
		return null;

	}

	const F64 = slab.F64, q = st.Q, ex = K();
	writeRay( F64, q + Q_RAY, raycaster );
	F64.set( worldOf( mesh ).elements, q + Q_WORLD );
	slab.U32[ st.H + H_N ] = st.n;

	batchedStats.crossings ++; slab.crossings ++;
	let r = ex.batched_raycast( st.h );

	if ( r === R_MISSING ) {

		fillMissing( mesh, st, G_SPHERE | G_BOX );
		batchedStats.crossings ++; slab.crossings ++;
		r = ex.batched_raycast( st.h );

	}

	if ( r < 0 || ( r > 0 && quiet( probe ) === false ) ) {

		batchedStats.fallbacks ++;
		return null;

	}

	return slab.U32.slice( st.pIdxA, st.pIdxA + r );

}

// ---- InstancedMesh (one scratch block) --------------------------------------------------------------

let _scratchAt = 0, _scratchBytes = 0;

// scratch layout: [ 32 f64 params | matrices f32 x16n | candidates u32 xn ]. Returns its byte address.
function scratchReserve( n ) {

	const need = 256 + n * 68;

	if ( need > _scratchBytes ) {

		if ( _scratchBytes > 0 ) slab.free( _scratchAt );
		_scratchBytes = 0;
		const bytes = Math.max( need, 4096 );
		const at = slab.tryMalloc( bytes );
		if ( at === 0 ) return 0; // the memory cannot hold it: stock loop
		_scratchAt = at; _scratchBytes = bytes;

	}

	return _scratchAt;

}

let _instancedGetMatrixAt = null;

/** Called once by InstancedMesh.js with its class. */
export function instancedRegister( InstancedMesh ) {

	_instancedGetMatrixAt = InstancedMesh.prototype.getMatrixAt;

}

// The matrices of the first `count` instances as one Float32Array, or null when the mesh is not in
// the shape the kernel reads (then stock's per-instance getMatrixAt loop decides what happens).
function instanceMatrices( mesh, count ) {

	if ( noKernel() || mesh.getMatrixAt !== _instancedGetMatrixAt ) return null;
	const attribute = mesh.instanceMatrix;
	if ( attribute === null || attribute === undefined ) return null;
	const array = attribute.array;
	if ( ! ( array instanceof Float32Array ) || ( count | 0 ) !== count || count < 0 || array.length < count * 16 ) return null;
	return array;

}

// count, geometry: as three read them before geometry.computeBoundingSphere() / computeBoundingBox(), which may be the user's
function instancedBounds( mesh, count, kind, geo ) {

	const array = geo && gateStock() ? instanceMatrices( mesh, count ) : null; // (a geometry's own method may make none)
	if ( array === null ) return null;

	const base = scratchReserve( count );
	if ( base === 0 ) return null;
	const q = base >>> 3, F64 = slab.F64;

	if ( kind === 0 ) {

		F64[ q ] = geo.min.x; F64[ q + 1 ] = geo.min.y; F64[ q + 2 ] = geo.min.z;
		F64[ q + 3 ] = geo.max.x; F64[ q + 4 ] = geo.max.y; F64[ q + 5 ] = geo.max.z;

	} else {

		F64[ q ] = geo.center.x; F64[ q + 1 ] = geo.center.y; F64[ q + 2 ] = geo.center.z; F64[ q + 3 ] = geo.radius;

	}

	const pm = base + 256;
	slab.F32.set( count * 16 === array.length ? array : array.subarray( 0, count * 16 ), pm >>> 2 );
	batchedStats.crossings ++; slab.crossings ++;
	K().batched_im_bounds( kind, pm, count, base, base + 64 );
	return q + 8;

}

/** InstancedMesh.computeBoundingBox after both boxes exist. False: take the stock loop. */
export function instancedComputeBoundingBox( mesh, geometry, count ) { return tally( instancedComputeBoundingBox_( mesh, geometry, count ) ); }
function instancedComputeBoundingBox_( mesh, geometry, count ) {

	const o = instancedBounds( mesh, count, 0, geometry.boundingBox );
	if ( o === null ) return false;
	const F64 = slab.F64, box = mesh.boundingBox;
	box.min.x = F64[ o ]; box.min.y = F64[ o + 1 ]; box.min.z = F64[ o + 2 ];
	box.max.x = F64[ o + 3 ]; box.max.y = F64[ o + 4 ]; box.max.z = F64[ o + 5 ];
	return true;

}

/** InstancedMesh.computeBoundingSphere after both spheres exist. False: take the stock loop. */
export function instancedComputeBoundingSphere( mesh, geometry, count ) { return tally( instancedComputeBoundingSphere_( mesh, geometry, count ) ); }
function instancedComputeBoundingSphere_( mesh, geometry, count ) {

	const o = instancedBounds( mesh, count, 1, geometry.boundingSphere );
	if ( o === null ) return false;
	const F64 = slab.F64, sphere = mesh.boundingSphere;
	sphere.center.x = F64[ o ]; sphere.center.y = F64[ o + 1 ]; sphere.center.z = F64[ o + 2 ];
	sphere.radius = F64[ o + 3 ];
	return true;

}

/**
 * InstancedMesh.raycast: ids (ascending) of the instances whose bounding sphere passes the gate at
 * the top of Mesh.raycast. Null: loop over every instance as stock does. `probe` is the module's
 * scratch Mesh, already given the geometry and material.
 */
export function instancedRaycastCandidates( mesh, raycaster, probe, count ) { return tally( instancedRaycastCandidates_( mesh, raycaster, probe, count ) ); }
function instancedRaycastCandidates_( mesh, raycaster, probe, count ) {

	if ( probe.raycast !== meshRaycast || gateStock() === false ) return null;
	if ( ! ( count > 0 ) ) return new Uint32Array( 0 );

	const geometry = probe.geometry;
	if ( geometry.boundingSphere === null ) return null; // Mesh.raycast computes it at the first instance, perhaps by a method of the user's
	const array = instanceMatrices( mesh, count );
	if ( array === null ) return null;
	const gs = geometry.boundingSphere;

	const base = scratchReserve( count );
	if ( base === 0 ) return null;
	const q = base >>> 3, F64 = slab.F64;
	writeRay( F64, q, raycaster );
	F64.set( worldOf( mesh ).elements, q + 8 );
	F64[ q + 24 ] = gs.center.x; F64[ q + 25 ] = gs.center.y; F64[ q + 26 ] = gs.center.z; F64[ q + 27 ] = gs.radius;

	const pm = base + 256, pc = pm + count * 64;
	slab.F32.set( count * 16 === array.length ? array : array.subarray( 0, count * 16 ), pm >>> 2 );
	batchedStats.crossings ++; slab.crossings ++;
	const r = K().batched_im_raycast( pm, count, base, pc );
	if ( r > 0 && quiet( probe ) === false ) return null;
	return slab.U32.slice( pc >>> 2, ( pc >>> 2 ) + r );

}
