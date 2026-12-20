// 3rs organ/anim: Skeleton.update, CPU skinning bounds and AnimationMixer evaluation in the wasm kernel.
//
// Organs (names for `globalThis.__3RS.off`, read at every call so one page can run A/B):
//   'skeleton'  Skeleton.update            -> one kernel call per skeleton
//   'skinning'  SkinnedMesh.computeBoundingBox / computeBoundingSphere -> one kernel call per mesh
//   'mixer'     AnimationMixer.update      -> one kernel call per mixer (plus one per event that has listeners)
//
// Storage owned by this module (contract §10). Everything lives in the organ heap, the byte range
// [ORGAN_HEAP, ORGAN_HEAP_END) of the kernel's linear memory, sub-allocated here.
//
//   per-slot column
//     ROT_STALE   u8  x1 per slot   kernel (mixer apply) sets 1 when it writes a quaternion;
//                                   the lazy Euler accessors below read and clear it
//   per-skeleton blocks
//     boneMatrices  f32 x16 per bone (or the bone texture's size*size*4)   kernel writes; renderer reads
//     bone table    u32 x2 per bone: [slot, byte offset of the bone inverse]   glue writes; kernel reads
//   per-Matrix4 blocks
//     bone inverse  f64 x16 ("adopted": the Matrix4's `elements` becomes a view)   user writes; kernel reads
//   per-PropertyMixer blocks (see the mixer section)
//     cumulativeWeight, cumulativeWeightAdditive  f64 x2;  buffer  f64 x valueSize*6
//   per-keyframe-array blocks: a copy of track.times / track.values (f32), taken once
//   per-action track tables, per-mixer apply tables, one command buffer
//
// Nothing here touches the core slab layout.

import { ORGAN_HEAP, ORGAN_HEAP_END, MEMORY, MAX_NODES, _kernel as ex, kI, kF, kO, kH, kForeign, kMatrixWorld } from './slab.js';

const BUF = MEMORY.buffer; // never grows, never detaches
const F64 = new Float64Array( BUF );
const F32 = new Float32Array( BUF );
const U32 = new Uint32Array( BUF );
const U8 = new Uint8Array( BUF );

export const stats = { crossings: 0, skeletonJS: 0, skeletonWasm: 0, heapUsed: 0, heapFailed: 0 };

// ---- runtime switch ---------------------------------------------------------------------------

export function organOff( name ) {

	const cfg = globalThis.__3RS;
	if ( cfg === undefined ) return false;
	const off = cfg.off;
	if ( off === undefined || off === false ) return false;
	if ( off === true ) return true;
	return off.indexOf( name ) !== - 1;

}

// ---- organ heap -------------------------------------------------------------------------------
// Bump allocation with exact-size free lists. Sizes are rounded to 8 bytes. A failed allocation
// returns 0 and the caller stays on the stock JS path.

let heapTop = ORGAN_HEAP;
const freeLists = new Map(); // bytes -> [byte offsets]

export function heapAlloc( bytes ) {

	bytes = ( bytes + 7 ) & ~ 7;
	if ( bytes === 0 ) bytes = 8;

	const list = freeLists.get( bytes );

	if ( list !== undefined && list.length > 0 ) {

		const off = list.pop();
		U8.fill( 0, off, off + bytes );
		return off;

	}

	if ( heapTop + bytes > ORGAN_HEAP_END ) {

		stats.heapFailed ++;
		return 0;

	}

	const off = heapTop;
	heapTop += bytes;
	stats.heapUsed = heapTop - ORGAN_HEAP;
	return off;

}

export function heapFree( off, bytes ) {

	bytes = ( bytes + 7 ) & ~ 7;
	if ( bytes === 0 ) bytes = 8;
	let list = freeLists.get( bytes );
	if ( list === undefined ) freeLists.set( bytes, list = [] );
	list.push( off );

}

// A block is released when the JS object that stands for it (a view, or a state record) is collected.
const registry = new FinalizationRegistry( held => heapFree( held.off, held.bytes ) );

function allocFor( owner, bytes ) {

	const off = heapAlloc( bytes );
	if ( off !== 0 ) registry.register( owner, { off, bytes } );
	return off;

}

function isHeapView( a ) {

	return a.buffer === BUF;

}

// ---- Skeleton -----------------------------------------------------------------------------------

const kSkel = Symbol( '3rs_skel' );

// Skeleton.init / computeBoneTexture: boneMatrices as a view onto linear memory.
export function allocBoneMatrices( length ) {

	if ( length === 0 ) return new Float32Array( BUF, ORGAN_HEAP, 0 );

	const off = heapAlloc( length * 4 );
	if ( off === 0 ) return new Float32Array( length ); // heap exhausted: a plain array, the skeleton stays on the JS path

	const view = new Float32Array( BUF, off, length );
	registry.register( view, { off, bytes: length * 4 } );
	return view;

}

// Make a bone inverse's 16 numbers live in linear memory; returns its Float64Array view or null.
function adoptMatrix( m ) {

	const e = m.elements;

	if ( e instanceof Float64Array && e.buffer === BUF && e.length >= 16 ) return e;

	const off = heapAlloc( 128 );
	if ( off === 0 ) return null;

	const view = new Float64Array( BUF, off, 16 );
	for ( let i = 0; i < 16; i ++ ) view[ i ] = e[ i ];
	registry.register( view, { off, bytes: 128 } );

	m.elements = view;
	if ( m.elements !== view ) return null; // frozen / accessor: leave it alone

	return view;

}

class SkeletonState {

	constructor() {

		this.n = - 1; // bones.length at build
		this.ok = false; // eligible for the kernel
		this.worlds = []; // per bone: the matrixWorld object the table was built from (null: no bone)
		this.inverses = []; // per bone: the elements view the table was built from
		this.table = 0; // byte offset
		this.tableBytes = 0;
		this.bm = null; // boneMatrices at build
		this.count = 0; // matrices that fit in boneMatrices

	}

}

function buildSkeleton( skeleton, st ) {

	const bones = skeleton.bones, inv = skeleton.boneInverses, bm = skeleton.boneMatrices;
	const n = bones.length;

	st.ok = false;
	st.n = n;
	st.bm = bm;
	st.worlds.length = n;
	st.inverses.length = n;

	// snapshot first, so that an ineligible skeleton is not rebuilt every frame

	for ( let i = 0; i < n; i ++ ) {

		const b = bones[ i ];
		st.worlds[ i ] = b ? b[ kMatrixWorld ] : null;
		st.inverses[ i ] = inv[ i ].elements;

	}

	if ( ! ( bm instanceof Float32Array ) || bm.buffer !== BUF || ( bm.length & 15 ) !== 0 ) return;

	if ( st.tableBytes < n * 8 ) {

		// the old table (if any) is released with the state object's previous registration token
		if ( st.table !== 0 ) { registry.unregister( st.token ); heapFree( st.table, st.tableBytes ); }
		st.tableBytes = n * 8;
		st.token = {};
		st.table = heapAlloc( st.tableBytes );
		if ( st.table === 0 ) { st.tableBytes = 0; return; }
		registry.register( st, { off: st.table, bytes: st.tableBytes }, st.token );

	}

	const t = st.table >> 2;

	for ( let i = 0; i < n; i ++ ) {

		const b = bones[ i ];

		if ( b ) {

			if ( b[ kForeign ] !== false ) return; // matrixWorld is not a slab view (or not an Object3D at all)
			U32[ t + i * 2 ] = b[ kI ];

		} else {

			U32[ t + i * 2 ] = 0xFFFFFFFF;

		}

		const view = adoptMatrix( inv[ i ] );
		if ( view === null ) return;
		st.inverses[ i ] = view;
		U32[ t + i * 2 + 1 ] = view.byteOffset;

	}

	st.count = Math.min( n, bm.length >> 4 ); // stock: writes past the end of a typed array are dropped
	st.ok = true;

}

// Returns the validated state, or null when this skeleton has to run stock JS this frame.
function skeletonState( skeleton ) {

	let st = skeleton[ kSkel ];
	if ( st === undefined ) st = skeleton[ kSkel ] = new SkeletonState();

	const bones = skeleton.bones, inv = skeleton.boneInverses;
	const n = bones.length;

	check: {

		if ( n !== st.n || skeleton.boneMatrices !== st.bm ) break check;

		const worlds = st.worlds, inverses = st.inverses;

		for ( let i = 0; i < n; i ++ ) {

			const b = bones[ i ];
			if ( ( b ? b[ kMatrixWorld ] : null ) !== worlds[ i ] || inv[ i ].elements !== inverses[ i ] ) break check;

		}

		return st.ok ? st : null;

	}

	buildSkeleton( skeleton, st );
	return st.ok ? st : null;

}

// Skeleton.update. Returns false when the caller must run the stock loop.
export function skeletonUpdate( skeleton ) {

	if ( organOff( 'skeleton' ) ) return false;

	const st = skeletonState( skeleton );
	if ( st === null ) { stats.skeletonJS ++; return false; }

	ex.anim_skel_update( st.table, st.count, st.bm.byteOffset );
	stats.crossings ++;
	stats.skeletonWasm ++;
	return true;

}

export { F64 as _F64, U8 as _U8, MAX_NODES as _MAX_NODES, kF as _kF, kO as _kO, kH as _kH, F32 as _F32, allocFor as _allocFor, isHeapView as _isHeapView };
