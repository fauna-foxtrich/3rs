// 3rs organ "cull": the visibility pass of WebGLRenderer (projectObject) and the render-list sort,
// one wasm call per render (kernel: 3rs/kernel/src/cull.rs).
//
// The kernel walks the seam's shared pre-order of the scene (orderOf, the order the matrix update walks), reads
// visible / layers / frustumCulled / kind / geometry sphere / material class from linear memory, tests the
// seam's per-slot world sphere against the frustum and returns the entries that survive, with z and groupOrder,
// plus the three lists in stock sort order. JS then does only the per-visible-object work that needs JS
// (objects.update, pushing render items) and runs three's own per-object code for every entry the kernel marks ESC.
//
// Switch: globalThis.__3RS = { off: [ 'cull' ] } (or off: true) is read on every render and sends the
// render down three's stock projectObject + sort. __3RS.prof = true splits the time into cullStats.ms*.
//
// State owned by this organ (contract §10). Nothing is sized by MAX_NODES; nothing is allocated on import.
//
//   seam column "cull", 32 bytes per Object3D slot (zeroed by the seam when a slot is recycled):
//     +0  f64 RO    object.renderOrder                      writes: Object3D accessor            reads: kernel
//     +8  i32 LAY   object.layers.mask (ToInt32)            writes: Layers view of the object    reads: kernel
//     +12 u32 OID   object.id                               writes: classify                     reads: kernel (sort)
//     +16 u32 GEOM  slot of the geometry in the render seam's geometry space, 0 = none   writes: Mesh/Line/Points accessor   reads: kernel
//     +20 u32 MAT   slot of the material in the material space, 0 = none or an array   writes: accessor    reads: kernel
//     +24 u8  CF    1 visible !== false, 2 frustumCulled truthy, 4 renderOrder is not a number, 8 kind and OID are
//                   known (classified), 16 layers was reassigned, 32 (one render) the world Matrix4 user code holds
//                   differs from the slab, 64 an LOD, 128 one of the four properties is shadowed
//                   writes: Object3D accessors, classify, per-render check   reads: kernel, glue
//     +25 u8  KIND  0 none, 1 Group, 2 fast Mesh/Line/Points, 3 stock JS per object   writes: classify   reads: kernel
//     +26 u8  CF2   1 (glue, classify) a BundleGroup, ClippingGroup or LineLoop: read for WebGPURenderer only (project.js), 2 (kernel) AFF is valid, 4 (glue,
//                   classify) a fast Mesh (not Line / Points): read by the submit kernel, and for KIND 3 (glue,
//                   classify): 8 a Sprite, 16 an object with a sphere of its own (skinned, instanced, batched), both
//                   decided by the kernel from their record in cullkinds.js; 32 a light
//     +27 u8  SF    (render seam S3: the shadow organ's bits, RENDER-SEAM §2.2 byte 26) 1 castShadow is truthy,
//                   2 receiveShadow is truthy (writes: Object3D accessors, src/wasm/shadow.js), 4 one of the two
//                   is shadowed by a class or an own property (writes: classify)        reads: shadow kernel
//     +28 u32 AFF   (kernel) the seam's world version at which the slot's world matrix was seen to be affine
//
//   geometries and materials: the render seam's resource spaces (src/wasm/render.js, RENDER-SEAM §2.1). This pass
//     is their per-render sync: G_SPHERE + G_STAMP, M_FLAGS + M_STAMP of every distinct geometry / material of
//     the scene's fast objects, at the stamp renderSync gives (render stamp of this depth). The kernel reads them
//     and G_SEEN (written by the kernel: first E_UPDATE of the geometry in this render), and M_ID (sort).
//     Own columns there: geometry.cull_mark, material.cull_mark, u32 collect mark (glue only).
//   the render list's DrawItem table (render seam, RENDER-SEAM §5; class DrawItems in render.js), one per
//     WebGLRenderList object, `list[ kDrawItems ]`: the kernel writes a row per entry of its walk (traversal
//     order) and the three lists' sorted order into PERM; this glue appends a row (FL_ESC) for every item stock
//     code pushes, and writes PERM itself when the order is not the kernel's (a JS sort: the `sort` wrapper in
//     WebGLRenderLists.js calls cullSorted; unsorted: push order). Sized by rows, not by order positions: when
//     the table (or the sort scratch) is full the kernel returns with the position it stopped at, the glue
//     grows it and calls again (one crossing per render once sizes have settled).
//   scratch, slab.malloc, sized for the largest order seen: GOS f64 per position (groupOrder)
//   sort scratch, slab.malloc: KEY_BYTES per row of the largest sorted table
//
//   read from the seam: the order block (orderOf), the "sphere" column through kernel world_sphere (the glue
//   registers the column if nobody has yet), the world matrix (crate::world) only for z of a moved or
//   non-affine object, and the handed-out byte of each fast object's flags.
//
// An object whose world Matrix4 was handed to user code may have been written by hand since the seam last
// looked; those are compared with the slab before each call, and one that differs is decided by stock JS for
// that render. Its CF_STALE bit stays set until the next cullProject starts, so the shadow kernel, later in the
// same render, reads the same verdict (render seam S3: no handover object), and so does the submit plan. Later in
// the render they are compared again where user code may have run that the epoch does not count: at the shadow
// pass (cullHeldRecheck) and before each replan of the submit replay (cullHeldRows); F1, 3rs/reports/held-matrix.md.

import { kidsOf } from './kids.js';
import { touchColumn, touched } from './touch.js';
import { kI, kF, kC, kSlot, lent, kForeign, kMatrixWorld, XF_WORLD, MEM_U8 as U8, MEM_F64, MEM_I32, MEM_U32, HANDED_WORLD, worldsHanded, slab, organOff, worldOf, orderOf, orderOfAny, kidsThen, pass, treeChanged, bumpTopology, setLocalSphere, clearLocalSphere, SPACE_SLOTS, adoptField, kOrder, slabStats } from './slab.js';
import { renderSync, renderUnsync, RENDER_MAX_DEPTH, geometrySpace, materialSpace, G, M, MF_VISIBLE, MF_TRANSMISSIVE, MF_TRANSPARENT, materialFlags, geometryFacts, userEpoch, shadowEpoch, userCode, beforeUserCode, shadowCode, DrawItems, kDrawItems, kRow, LF_LIST, LIST_NONE, FL_STOCKPOS, FL_UPDATE, NO_SLOT } from './render.js';
import { kindsNew, kindsClear, kindsAdd, kindsCollected, kindsSync, kindsFacts, kindsGeometry } from './cullkinds.js';
import { Layers } from '../core/Layers.js';
import { Vector4 } from '../math/Vector4.js';

export const kVisible = Symbol( '3rs_visible' );
export const kFrustumCulled = Symbol( '3rs_frustumCulled' );
export const kRenderOrder = Symbol( '3rs_renderOrder' );
export const kLayers = Symbol( '3rs_layers' );
export const kGeometry = Symbol( '3rs_geometry' );
export const kMaterial = Symbol( '3rs_material' );
const kMask = Symbol( '3rs_mask' );
const kP = Symbol( '3rs_maskIndex' );
const kHandle = Symbol( '3rs_slotHandle' );
const kCull = Symbol( '3rs_cull' );
export const kStock = Symbol( '3rs_stockFrustumTest' );

// Nothing happens on import (SEAM.md, bundle rules): the column, the parameter block and the kernel's column id
// are set up by the first cullInit, that is, when the first slab-backed Object3D is constructed. An object
// without a slot never reaches this module's state.
let ex = null, COL = null, META = null, bPARAMS = 0, P_F64 = 0, P_U32 = 0, bANY = 0;

function init() {

	// cullInit is only called for an object with a slot, so the memory is there; the kernel may still be on its
	// way (a fetched kernel: slab.js, "loading the kernel"). Until it is, cullProject returns 0 (stock).
	COL = slab.addColumn( 'cull', Uint8Array, 32 );
	META = slab.column( 'meta' );
	beforeUserCode( () => undoLods( _fillAt ) );
	bPARAMS = slab.alloc( 424 );
	P_F64 = bPARAMS >>> 3; P_U32 = ( bPARAMS + 328 ) >>> 2;
	slab.onKernel( k => {

		k.cull_init( COL.id );
		bANY = k.seam_any(); // the seam's "something changed since the last update pass" byte
		ex = k;

	} );

}

export const R_LAY = 8, R_GEOM = 16;
const R_OID = 12, R_MAT = 20, R_CF = 24, R_KIND = 25, R_CF2 = 26;
/** Byte of the object column the shadow organ's bits live in (SF_*); `recordOf( o ) + R_SF`. */
export const R_SF = 27;
export const SF_CAST = 1, SF_RECEIVE = 2, SF_BLIND = 4;

const CF_VISIBLE = 1, CF_FRUSTUM = 2, CF_ODD = 4, CF_KINDED = 8, CF_LAYERS = 16, CF_STALE = 32, CF_LOD = 64, CF_SHADOW = 128;
const CF2_SUB = 1, CF2_MESH = 4, CF2_SPRITE = 8, CF2_OWN = 16, CF2_LIGHT = 32, CF2_ODDVIS = 64, CF2_REC = CF2_SPRITE | CF2_OWN;
const FL_KIND = 64, FL_SPRITE = 128; // cull.rs: main-list rows written from a cullkinds.js record; of a Sprite
const K_NONE = 0, K_GROUP = 1, K_FAST = 2, K_ESC = 3;
const R_Z = 1, R_SORT = 2, R_REVERSED = 4, R_COMMON = 8;
/** Run flags project.js sets by its switches ( cull.rs ). */
export const R_CLIP = 16, R_LOOP = 32, R_NOCULL = 64, R_ARRAY = 128, R_MATERIAL = 256;
// render seam S7b: renders (stamps) a shadow walk's request for geometry facts holds (ord.shadowFacts, set by shadow.js)
const SHADOW_FACTS_SPAN = 8;

/**
 * Escape-hatch coverage (3rs/gate/README.md). Unit: one render's visibility pass (a cullProject call while the
 * organ is on). handled: the kernel decided it (objects it escapes per object to stock code still count here);
 * declined: the whole pass went to three's projectObject (scene not slab-backed, order partial or odd, mostly
 * escaping, no memory, no frame context).
 */
export const coverage = { handled: 0, declined: 0 };

export const cullStats = { calls: 0, crossings: 0, grows: 0, permKernel: 0, permPush: 0, permSort: 0, builds: 0, collects: 0, stock: 0, declined: 0, resumes: 0, escapes: 0, ownEscapes: 0, stale: 0, restale: 0, regrows: 0, jsSorts: 0, kernelSorts: 0, fullSorts: 0, kinds: 0, msDerive: 0, msPre: 0, msSync: 0, msKernel: 0, msJS: 0, msArrange: 0 };
let _prof = false;

// ---- Object3D state --------------------------------------------------------------------------

// Bumped by every write this module sees to what the kernel reads of an object (visible, frustumCulled,
// renderOrder, layers, geometry, material). fill() compares it around each call into three's code: user code
// that runs there (an attribute's onUpload, an overridden intersectsFrustum ...) may change objects stock has
// not visited yet, and stock would see the change.
let writes = 0;

// an object without a slot (matrix organ off) gets the plain own property stock has
const _ownProp = { value: undefined, writable: true, enumerable: true, configurable: true };

function own( o, name, v ) {

	_ownProp.value = v;
	Object.defineProperty( o, name, _ownProp );
	_ownProp.value = undefined;

}

// called from the Object3D constructor of a slab-backed object, before any of the accessors below
export function cullInit( o, slot ) {

	if ( COL === null ) init();
	o[ kC ] = COL.ptr( slot.i ); // constant for the life of the slot; the record is zero

}

// a write that changes something, on an object that only inherits its slot ( Object.create( mesh ): slab.js, lent )
export function borrows( o, was, v ) { return v !== was && was !== undefined && lent( o ); }

export function setVisible( o, v ) {

	const p = o[ kC ];
	if ( p === undefined ) { own( o, 'visible', v ); return; }
	if ( borrows( o, o[ kVisible ], v ) ) { own( o, 'visible', v ); return; }
	o[ kVisible ] = v;
	writes ++;
	if ( v === false ) U8[ p + R_CF ] &= ~ CF_VISIBLE;
	else {

		U8[ p + R_CF ] |= CF_VISIBLE;
		if ( v !== true ) U8[ p + R_CF2 ] |= CF2_ODDVIS; // from now on the bit does not say what the field holds (updateLods)

	}

}

export function setFrustumCulled( o, v ) {

	const p = o[ kC ];
	if ( p === undefined ) { own( o, 'frustumCulled', v ); return; }
	if ( borrows( o, o[ kFrustumCulled ], v ) ) { own( o, 'frustumCulled', v ); return; }
	o[ kFrustumCulled ] = v;
	writes ++;
	if ( v ) U8[ p + R_CF ] |= CF_FRUSTUM; else U8[ p + R_CF ] &= ~ CF_FRUSTUM;

}

export function setRenderOrder( o, v ) {

	const p = o[ kC ];
	if ( p === undefined ) { own( o, 'renderOrder', v ); return; }
	if ( borrows( o, o[ kRenderOrder ], v ) ) { own( o, 'renderOrder', v ); return; }
	o[ kRenderOrder ] = v;
	writes ++;

	if ( typeof v === 'number' ) {

		MEM_F64[ p >>> 3 ] = v;
		if ( ( U8[ p + R_CF ] & CF_ODD ) !== 0 ) { U8[ p + R_CF ] &= ~ CF_ODD; treeChanged( o ); }

	} else {

		// stock subtracts whatever is there; such a scene takes the stock path
		if ( ( U8[ p + R_CF ] & CF_ODD ) === 0 ) { U8[ p + R_CF ] |= CF_ODD; treeChanged( o ); }

	}

}

// object.layers of a slab-backed Object3D: a Layers whose mask also lives in the object's record.
// It holds the slot handle, so the slot is not recycled while user code keeps the Layers.
function SlabLayers( o ) {

	this[ kHandle ] = o[ kSlot ];
	this[ kP ] = ( o[ kC ] + R_LAY ) >>> 2;
	this[ kMask ] = 1;
	MEM_I32[ this[ kP ] ] = 1;

}

SlabLayers.prototype = Object.create( Layers.prototype, {
	constructor: { value: Layers, writable: true, configurable: true },
	mask: {
		get() { return this[ kMask ]; },
		set( v ) { this[ kMask ] = v; const m = v | 0; MEM_I32[ this[ kP ] ] = m; writes ++; }, // ToInt32, as `&` in Layers.test (a valueOf() may grow the memory: before the array is named)
		enumerable: true
	},
	toJSON: { value: function toJSON() { return { mask: this[ kMask ], ...this }; }, writable: true, configurable: true } // `mask` is an own property in stock
} );

export function layersView( o ) { return new SlabLayers( o ); }

// object.layers = something else: the record no longer tracks it, the scene takes the stock path. A render under way
// may already have listed the object: its row becomes one that three's own code draws (and tests), and the Layers it
// had, which user code may still hold, writes its mask elsewhere from now on.
let bLOST = 0;
export function setLayers( o, v ) {

	const p = o[ kC ];
	if ( p === undefined || lent( o ) ) { own( o, 'layers', v ); return; }
	const old = o[ kLayers ];
	if ( old === v ) return;
	if ( old !== null && old !== undefined && old[ kP ] === ( p + R_LAY ) >>> 2 ) { if ( bLOST === 0 ) bLOST = slab.malloc( 8 ); old[ kP ] = bLOST >>> 2; }
	o[ kLayers ] = v;
	writes ++;
	MEM_I32[ ( p + R_LAY ) >>> 2 ] = - 1;
	if ( U8[ p + R_KIND ] === K_FAST ) U8[ p + R_KIND ] = K_ESC;
	U8[ p + R_CF ] |= CF_LAYERS;
	treeChanged( o );

}

// ---- geometries and materials: slots in the render seam's spaces ---------------------------------

let bindVersion = 1;
let GS = null, MS = null, GMARK = null, MMARK = null; // the two spaces and this organ's collect-mark columns

function spaces() {

	GS = geometrySpace(); MS = materialSpace();
	GMARK = GS.addColumn( 'cull_mark', Uint32Array, 1 );
	MMARK = MS.addColumn( 'cull_mark', Uint32Array, 1 );

}

// the geometry's slot, 0 if it cannot have one (its objects take the stock path)
function geometryRecord( g ) {

	if ( g === null || typeof g !== 'object' || g.isBufferGeometry !== true ) return 0;
	if ( GS === null ) spaces();
	return GS.slotOf( g );

}

function materialRecord( m ) {

	if ( m === null || typeof m !== 'object' || m.isMaterial !== true ) return 0; // includes arrays
	if ( MS === null ) spaces();
	return MS.slotOf( m );

}

// Mesh / Line / Points: object.geometry and object.material are accessors that keep GEOM / MAT current.
// Nothing here may hold the JS objects from a module-level table: a material or geometry that leads back to its mesh
// (onBeforeCompile, userData, a dispose listener) would keep all of them alive for good. The per-render code finds
// them by order position on the scene's own cache (c.geos, c.bmats: syncBound).
//
// Only the latest few thousand are noted here, until the running task ends. That is for the garbage collector: it lays
// objects out in the order it finds them, and found through the scene, each between its mesh and its attributes, they
// cost the per-render sync a cache miss more apiece (10,000 meshes with a geometry and a material each: 1.1 ms).

const RECENT = 4096;
const _geos = [], _mats = [];
let geoAt = 0, matAt = 0, noted = false;

function forget() { _geos.length = _mats.length = geoAt = matAt = 0; noted = false; }

function note() { noted = true; queueMicrotask( forget ); }

export function bindGeometry( o, g ) {

	const p = o[ kC ];
	if ( p === undefined || borrows( o, o[ kGeometry ], g ) ) { own( o, 'geometry', g ); return; }
	const was = o[ kGeometry ];
	o[ kGeometry ] = g;
	writes ++; if ( touchColumn !== null && was !== g ) touched( o );
	if ( noted === false ) note();
	_geos[ geoAt ++ & ( RECENT - 1 ) ] = g;
	const r = geometryRecord( g ); // may grow the memory: the arrays are read after it
	MEM_U32[ ( p + R_GEOM ) >>> 2 ] = r;
	const cf = U8[ p + R_CF ];

	if ( ( cf & CF_KINDED ) !== 0 ) {

		bindVersion ++;
		// the kind depends on there being a geometry property at all: look again
		if ( ( g === undefined ) !== ( was === undefined ) ) { U8[ p + R_CF ] = cf & ~ CF_KINDED; treeChanged( o ); }

	}

}

export function bindMaterial( o, m ) {

	const p = o[ kC ];
	if ( p === undefined || borrows( o, o[ kMaterial ], m ) ) { own( o, 'material', m ); return; }
	if ( touchColumn !== null && o[ kMaterial ] !== m ) touched( o );
	o[ kMaterial ] = m;
	writes ++;
	if ( noted === false ) note();
	_mats[ matAt ++ & ( RECENT - 1 ) ] = m;
	const r = materialRecord( m );
	MEM_U32[ ( p + R_MAT ) >>> 2 ] = r;
	if ( ( U8[ p + R_CF ] & CF_KINDED ) !== 0 ) bindVersion ++;

}

// three's own intersectsFrustum implementations (Mesh, Line, Points) are the ones the kernel reproduces
// ( proto: the class whose `geometry` and `material` accessors fill GEOM / MAT; Sprite has plain fields )
export function markStockFrustumTest( fn, proto ) {

	fn[ kStock ] = true;

	for ( const name of DRAWN ) {

		const d = Object.getOwnPropertyDescriptor( proto, name );
		if ( d !== undefined && d.get !== undefined ) { d.get[ kStock ] = true; Object.defineProperty( proto, name, { enumerable: true } ); } // for-in still lists them

	}

	// Given to a mesh that has been classified, either makes it another kind. The first assignment comes by here and leaves the
	// property stock would have; with one of its own, an object is asked for it at every render (classify).
	for ( const name of [ 'boundingSphere', 'intersectsFrustum' ] ) {

		const was = proto[ name ];
		Object.defineProperty( proto, name, { configurable: true, enumerable: false, get() { return was; }, set( v ) { own( this, name, v ); reclassify( this ); } } );

	}

}

// what decides an object's kind changed, after it may have been looked at. Without a slot: a class, whose objects are anywhere
function reclassify( o ) {

	const p = o[ kC ];
	if ( p !== undefined ) { if ( ( U8[ p + R_CF ] & CF_KINDED ) !== 0 ) { U8[ p + R_CF ] &= ~ CF_KINDED; writes ++; treeChanged( o ); } return; }
	if ( COL === null || o.uuid !== undefined ) return; // (an object made with the matrix organ off)
	for ( let i = 0, n = slabStats().next; i < n; i ++ ) U8[ COL.ptr( i ) + R_CF ] &= ~ CF_KINDED;
	writes ++;
	bumpTopology();

}

// three's own Skeleton.update: runs no user code, though it calls into the kernel (see fill)
export function markStockSkeletonUpdate( fn ) { fn[ kStock ] = true; }

// three's own LOD.update, which updateLods reproduces
export function markStockLodUpdate( fn ) { fn[ kStock ] = true; }

// the accessors of Object3D.prototype; a class or an object that shadows one is left to stock. The last two are
// the shadow organ's (the SF byte): one shadowed makes only that object's shadow-pass test stock's.
const SHADOWABLE = [ 'visible', 'frustumCulled', 'renderOrder', 'layers', 'castShadow', 'receiveShadow' ];
const SHADOW_KEYS = [ kVisible, kFrustumCulled, kRenderOrder, kLayers ];
const DRAWN = [ 'geometry', 'material' ];
let accessors = null, stockLayersTest = null;
const protoOK = new WeakMap();

export function cullRegisterObject3D( proto ) {

	accessors = SHADOWABLE.map( name => Object.getOwnPropertyDescriptor( proto, name ).get );
	stockLayersTest = Layers.prototype.test;

}

function own4( proto, j ) {

	let p = proto, d;
	while ( p !== null && ( d = Object.getOwnPropertyDescriptor( p, SHADOWABLE[ j ] ) ) === undefined ) p = Object.getPrototypeOf( p );
	return d !== undefined && d.get === accessors[ j ];

}

/** The fields of cull.js and shadow.js, and `geometry` and `material`, that objects of this class get from three's own accessors ( plain.js ). */
export function fieldsOfClass( proto ) { return SHADOWABLE.filter( ( name, j ) => own4( proto, j ) ).concat( DRAWN.filter( name => ownDrawn( proto, name ) ) ); }

// is what the class answers for `geometry` and `material` three's own? (troika's Text derives its material in a getter)
function ownDrawn( proto, name ) {

	let p = proto, d;
	while ( p !== null && ( d = Object.getOwnPropertyDescriptor( p, name ) ) === undefined ) p = Object.getPrototypeOf( p );
	return d !== undefined && d.get !== undefined && d.get[ kStock ] === true;

}

// bit 1: cull's four are Object3D's; bit 2: castShadow and receiveShadow are; bit 4: geometry and material are Mesh's, Line's, Points'
function checkProto( proto ) {

	let a = true, b = true;
	for ( let j = 0; j < 4 && a; j ++ ) a = own4( proto, j );
	for ( let j = 4; j < 6 && b; j ++ ) b = own4( proto, j );
	const ok = ( a ? 1 : 0 ) | ( b ? 2 : 0 ) | ( DRAWN.every( name => ownDrawn( proto, name ) ) ? 4 : 0 );
	protoOK.set( proto, ok );
	return ok;

}

// ---- what the organ derives from the seam's shared order ---------------------------------------
// The order itself ( slot, subtree end, parent position ) is the seam's: orderOf( scene ), the block the matrix
// update walks. What the kernel needs to know about an object is in the object's record and is worked out
// once, the first time the object turns up in an order ( classify ): that is the only step that touches the
// Object3D. Per order ( keyed by its stamp ) the glue keeps only what it can read from the records: the address
// of each position's record, the positions of the fast objects, the LODs, whether the scene must go stock.

const hasOwn = Object.prototype.hasOwnProperty;

// a field three's constructor made, still a plain one (a class may answer it with an accessor of its own)
function plain( o, name ) {

	const d = Object.getOwnPropertyDescriptor( o, name );
	return d !== undefined && d.get === undefined && d.set === undefined;

}

// class fields (`class Rock extends Mesh { frustumCulled = false }`) are given to the accessors (slab.js adoptField); what cannot be
// stays the object's own, and is then left to stock below. For `castShadow`, `receiveShadow`: the accessor's field has another symbol.
function adoptFields( o, ok ) {

	for ( let j = 0; j < 6; j ++ ) {

		const name = SHADOWABLE[ j ];
		if ( hasOwn.call( o, name ) && ( ok & ( j < 4 ? 1 : 2 ) ) !== 0 ) adoptField( o, name, j < 4 ? SHADOW_KEYS[ j ] : undefined );

	}

	if ( o[ kGeometry ] !== undefined ) {

		if ( hasOwn.call( o, 'geometry' ) ) adoptField( o, 'geometry', kGeometry );
		if ( hasOwn.call( o, 'material' ) ) adoptField( o, 'material', kMaterial );

	}

}

function classify( o, p ) {

	const proto = Object.getPrototypeOf( o );
	let ok = protoOK.get( proto );
	if ( ok === undefined ) ok = checkProto( proto );
	adoptFields( o, ok );

	let cf = U8[ p + R_CF ] | CF_KINDED;
	let kind = K_NONE, rec = 0;

	// in the order projectObject tests it
	if ( o.isGroup ) kind = K_GROUP;
	else if ( o.isLOD ) cf |= CF_LOD;
	else if ( o.isLight ) { kind = K_ESC; rec = CF2_LIGHT; } else if ( o.isSprite ) {

		kind = K_ESC;
		if ( o[ kForeign ] === false && o.intersectsFrustum[ kStock ] === true && hasOwn.call( o, 'intersectsFrustum' ) === false && plain( o, 'center' ) && plain( o, 'geometry' ) && plain( o, 'material' ) ) rec = CF2_SPRITE;

	} else if ( o.isMesh || o.isLine || o.isPoints ) {

		kind = K_ESC;

		if ( ( ok & 4 ) !== 0 && o[ kGeometry ] !== undefined && o[ kMaterial ] !== undefined && o[ kForeign ] === false && o.intersectsFrustum[ kStock ] === true && hasOwn.call( o, 'intersectsFrustum' ) === false &&
			hasOwn.call( o, 'geometry' ) === false && hasOwn.call( o, 'material' ) === false ) {

			if ( hasOwn.call( o, 'boundingSphere' ) || o.boundingSphere !== undefined ) { if ( o.boundingSphere !== undefined && plain( o, 'boundingSphere' ) ) rec = CF2_OWN; } else if ( o.isInstancedMesh !== true && o.isSkinnedMesh !== true ) kind = K_FAST;

		}

	}

	// An own property the record cannot follow (an accessor: class fields were adopted above). visible gates the subtree, layers
	// and a Group's renderOrder (its children's groupOrder) the kernel's walk: the scene is stock's. renderOrder and
	// frustumCulled of an object that is not a Group matter to its own render item only (InstancedMesh2's LOD levels
	// define renderOrder): that object alone is left to stock code (K_ESC, no record), which reads them where three
	// does; its item's sort key is the one three's push read (F2).
	const ownR = hasOwn.call( o, 'renderOrder' ), ownF = hasOwn.call( o, 'frustumCulled' );
	if ( ( ok & 1 ) === 0 || hasOwn.call( o, 'visible' ) || hasOwn.call( o, 'layers' ) || ( ownR && kind === K_GROUP ) ) cf |= CF_SHADOW;
	else if ( ( ownR || ownF ) && ( kind === K_FAST || ( kind === K_ESC && rec !== CF2_LIGHT ) ) ) { kind = K_ESC; rec = 0; cullStats.ownEscapes ++; }
	if ( o[ kLayers ] && o[ kLayers ].test !== stockLayersTest ) cf |= CF_LAYERS; // `mesh.layers.test = ...`: the scene is stock's
	// castShadow / receiveShadow shadowed: the SF bits are blind for this object; the shadow pass asks stock code
	if ( ( ok & 2 ) === 0 || hasOwn.call( o, 'castShadow' ) || hasOwn.call( o, 'receiveShadow' ) ) U8[ p + R_SF ] |= SF_BLIND;

	U8[ p + R_KIND ] = kind;
	U8[ p + R_CF ] = cf;
	if ( kind === K_FAST && o.isMesh === true ) rec = CF2_MESH;
	if ( o.isBundleGroup === true || o.isClippingGroup || o.isLineLoop ) {

		// WebGPURenderer: a bundle (a Group alone), a clipping group (a Group with CF2_MESH), a LineLoop (not a Group). Anything else that says it is one of them: the scene is three's
		if ( kind === K_GROUP ) rec |= CF2_SUB | ( o.isBundleGroup === true ? 0 : CF2_MESH );
		else { rec |= CF2_SUB; if ( o.isBundleGroup === true || ! o.isLineLoop || ! ( kind === K_FAST || kind === K_ESC ) || o.isLight || o.isSprite ) U8[ p + R_CF ] = cf |= CF_SHADOW; }

	}

	U8[ p + R_CF2 ] = U8[ p + R_CF2 ] & ~ ( CF2_SUB | CF2_MESH | CF2_REC | CF2_LIGHT ) | rec;
	MEM_U32[ ( p + R_OID ) >>> 2 ] = o.id;

}

// three's, as a bundle is ( cull.rs: a K_GROUP with CF2_SUB and without CF2_MESH )
function isApart( p ) { return U8[ p + R_KIND ] === K_GROUP && ( U8[ p + R_CF2 ] & ( CF2_SUB | CF2_MESH ) ) === CF2_SUB && ( U8[ p + R_CF ] & CF_LOD ) === 0; }
function setApart( p ) { U8[ p + R_KIND ] = K_GROUP; U8[ p + R_CF2 ] = U8[ p + R_CF2 ] & ~ ( CF2_MESH | CF2_REC | CF2_LIGHT ) | CF2_SUB; U8[ p + R_CF ] &= ~ CF_LOD; }

function derive( c, ord ) {

	const count = ord.count, objs = ord.objs, at = ord.ptr >>> 2;
	if ( c.rec === null || c.rec.length < count ) c.rec = new Uint32Array( count + ( count >>> 3 ) );
	const rec = c.rec, fastPos = c.fastPos, fastFlags = c.fastFlags;
	const lods = [], lodPos = [], lodFlags = [], lodWorld = [];
	let stock = false, hard = false, own = null, esc = 0, sub = 0, subEnd = 0, clip = 0, clipEnd = 0, clips = null;
	fastPos.length = 0; fastFlags.length = 0; c.fastE = c.fastB = null;

	for ( let k = 0; k < count; k ++ ) {

		const slot = MEM_U32[ at + 3 * k ];
		const p = COL.ptr( slot );
		let cf = U8[ p + R_CF ];
		if ( ( cf & CF_KINDED ) === 0 ) { classify( objs[ k ], p ); cf = U8[ p + R_CF ]; }
		rec[ k ] = p;

		if ( ( U8[ p + R_CF2 ] & CF2_SUB ) !== 0 && U8[ p + R_KIND ] === K_GROUP ) {

			const end = MEM_U32[ at + 3 * k + 1 ];
			if ( ( U8[ p + R_CF2 ] & CF2_MESH ) !== 0 ) { ( clips || ( clips = [] ) ).push( k ); if ( k >= clipEnd && k >= subEnd ) { clipEnd = end; clip += end - k; } } // those inside a bundle too
			else if ( k >= subEnd ) { subEnd = end; sub += end - k; }

		}

		if ( ( cf & ( CF_ODD | CF_LAYERS | CF_SHADOW ) ) !== 0 ) {

			stock = true;
			if ( k === 0 || ( cf & CF_ODD ) !== 0 ) hard = true; else ( own || ( own = [] ) ).push( p );

		}

		if ( ( cf & CF_LOD ) !== 0 ) { lods.push( objs[ k ] ); lodPos.push( k ); lodFlags.push( META.ptr( slot ) + 12 ); lodWorld.push( objs[ k ][ kSlot ].x + XF_WORLD ); }
		else if ( U8[ p + R_KIND ] >= K_FAST ) {

			const cf2 = U8[ p + R_CF2 ];
			if ( U8[ p + R_KIND ] === K_FAST || ( cf2 & CF2_REC ) !== 0 ) { fastPos.push( k ); fastFlags.push( META.ptr( slot ) + 12 ); } // the seam's flags address
			else if ( ( cf2 & CF2_LIGHT ) === 0 ) esc ++;

		}

	}

	c.ordStamp = ord.stamp;
	c.lods = lods.length > 0 ? lods : null;
	c.lodPos = lodPos; c.lodFlags = lodFlags; c.lodWorld = lodWorld; c.lodObjs = null; c.lodRecs = null;
	c.stock = stock; c.hard = hard; c.own = own;
	c.escKinds = esc;
	c.sub = sub; c.clip = clip; c.clips = clips;
	c.bindVersion = 0;
	cullStats.builds ++;

}

// c.geos / c.bmats: the geometry and material bound at each position the kernel decides. An object is read only where its
// record names another slot than the one kept (c.geoSlot, c.matSlot; 0, no slot, is read every time): what is kept here
// is alive, so its slot is still its own, and the same slot is the same object whatever moved in the order meanwhile.
function syncBound( c, ord ) {

	const { geos, bmats: mats, geoSlot, matSlot, rec, fastPos } = c, objs = ord.objs, count = ord.count, U32 = MEM_U32;
	while ( geos.length < count ) { geos.push( null ); mats.push( null ); geoSlot.push( 0 ); matSlot.push( 0 ); } // dense
	geos.length = mats.length = geoSlot.length = matSlot.length = count;

	for ( let k = 0, j = 0; k < count; k ++ ) {

		if ( j < fastPos.length && fastPos[ j ] === k ) {

			j ++;
			const p = rec[ k ], g = U32[ ( p + R_GEOM ) >>> 2 ], m = U32[ ( p + R_MAT ) >>> 2 ];
			if ( g === 0 || g !== geoSlot[ k ] ) { geoSlot[ k ] = g; geos[ k ] = objs[ k ][ kGeometry ]; }
			if ( m === 0 || m !== matSlot[ k ] ) { matSlot[ k ] = m; mats[ k ] = objs[ k ][ kMaterial ]; }

		} else if ( geos[ k ] !== null || mats[ k ] !== null ) { geoSlot[ k ] = matSlot[ k ] = 0; geos[ k ] = mats[ k ] = null; }

	}

}

// The tree under this order changed and no render has followed (slab.js dropLapsed): hold none of its objects.
function lapse( ord ) {

	const c = ord.cache;
	if ( c.ordStamp === ord.stamp && ord.objs.length > 0 ) return; // rendered since
	c.ordStamp = - 1; c.bindVersion = 0;
	c.geos.length = c.bmats.length = c.geoSlot.length = c.matSlot.length = c.geoms.length = c.mats.length = 0;
	c.lods = c.lodObjs = c.fastE = null;
	kindsClear( c.kinds );

}

// the distinct geometries and materials bound to the fast objects of an order (read from the records)
let epoch = 0;

function collect( c, ord, scene ) {

	epoch = ( epoch + 1 ) >>> 0;
	if ( epoch === 0 ) epoch = 1;

	const geoms = c.geoms, geomSph = c.geomSph, geomSt = c.geomSt, geomDr = c.geomDr, geomFl = c.geomFl, mats = c.mats, matFl = c.matFl, matSt = c.matSt;
	const rec = c.rec, fastPos = c.fastPos, U32 = MEM_U32;
	geoms.length = 0; geomSph.length = 0; geomSt.length = 0; geomDr.length = 0; geomFl.length = 0; mats.length = 0; matFl.length = 0; matSt.length = 0;
	let esc = c.escKinds;
	const x = c.kinds, objs = ord.objs;
	kindsClear( x );
	syncBound( c, ord );
	const GEOS = c.geos, MATS = c.bmats;
	// a slot's index in a column is constant; slots under SPACE_SLOTS (block 0) are base + slot, no directory read
	const gm0 = GS !== null && GS.blocks > 0 ? GMARK.at( 0 ) : 0, mm0 = MS !== null && MS.blocks > 0 ? MMARK.at( 0 ) : 0;

	for ( let j = 0, l = fastPos.length; j < l; j ++ ) {

		const k = fastPos[ j ], p = rec[ k ];
		const g = U32[ ( p + R_GEOM ) >>> 2 ], m = U32[ ( p + R_MAT ) >>> 2 ];

		if ( m === 0 || U8[ p + R_KIND ] !== K_FAST ) { // decided from a record of its own (cullkinds.js), unless it has no slots

			const sprite = ( U8[ p + R_CF2 ] & CF2_SPRITE ) !== 0;
			if ( sprite || ( g !== 0 && ( m !== 0 || Array.isArray( MATS[ k ] ) ) ) ) kindsAdd( x, k, objs[ k ], sprite, ( U8[ p + R_CF2 ] & CF2_OWN ) !== 0, GEOS[ k ], g, MATS[ k ], m );
			else esc ++;
			if ( U8[ p + R_KIND ] !== K_FAST ) continue;

		} else if ( g === 0 ) esc ++; // no record: stock code every render

		// indices into the columns are constant for the life of a slot: kept for the per-render sync
		if ( g !== 0 ) { const q = g < SPACE_SLOTS ? gm0 + g : GMARK.at( g ); if ( U32[ q ] !== epoch ) { U32[ q ] = epoch; geoms.push( GEOS[ k ] ); geomSph.push( G.SPHERE.at( g ) ); geomSt.push( G.STAMP.at( g ) ); geomDr.push( G.DRAW.at( g ) ); geomFl.push( G.FLAGS.at( g ) ); } }
		if ( m !== 0 ) { const q = m < SPACE_SLOTS ? mm0 + m : MMARK.at( m ); if ( U32[ q ] !== epoch ) { U32[ q ] = epoch; mats.push( MATS[ k ] ); matFl.push( M.FLAGS.at( m ) ); matSt.push( M.STAMP.at( m ) ); } }

	}

	// Where most drawable objects go to three's per-object code anyway (sprites, material arrays, instanced /
	// skinned meshes ...) the walk, the entries and the extra pass cost more than they save. Measured at 50k
	// against this tree's own stock path (off: ['cull']): all of them 0.75x to 0.85x, three quarters 0.96x to
	// 1.6x (parity within the noise), half 1.15x to 1.45x. From three quarters on the scene takes the stock path.
	c.mostlyStock = esc * 4 >= ( c.escKinds + fastPos.length ) * 3 && esc > 0;
	if ( kindsCollected( x, scene ) === false ) { c.bindVersion = 0; return false; } // memory full: this render is stock's
	c.bindVersion = bindVersion;
	cullStats.collects ++;
	return true;

}

// the kernel's per-position scratch (GOS), sized for the largest order seen
let scratchCap = 0, bScratch = 0, bGOS = 0;

function ensureScratch( count ) {

	if ( count <= scratchCap ) return true;

	if ( bScratch !== 0 ) slab.free( bScratch );
	const n = Math.max( count, 1024, scratchCap + ( scratchCap >>> 1 ) );
	bScratch = slab.tryMalloc( n * 8 );
	if ( bScratch === 0 ) { scratchCap = 0; return false; } // memory full
	scratchCap = n;
	bGOS = bScratch;
	return true;

}

// the sort's scratch: KEY_BYTES per row (cull.rs), 16-aligned, sized for the largest table sorted
const KEY_BYTES = 36;
let keysCap = 0, bKeysBlock = 0, bKEYS = 0;

function ensureKeys( rows ) {

	if ( rows <= keysCap ) return true;

	if ( bKeysBlock !== 0 ) slab.free( bKeysBlock );
	const n = Math.max( rows, 256, keysCap * 2 );
	bKeysBlock = slab.tryMalloc( n * KEY_BYTES + 16 );
	if ( bKeysBlock === 0 ) { keysCap = 0; bKEYS = 0; return false; }
	keysCap = n;
	bKEYS = ( ( bKeysBlock + 15 ) & ~ 15 ) >>> 0;
	return true;

}

// ---- per render ------------------------------------------------------------------------------

// A scene of this many nodes or fewer goes to stock: setting up the crossing costs more than it saves. The full-screen
// quads of post-processing are such scenes (one node), rendered many times a frame. Mac, bloom:1, whole frame, 10 fresh
// pages a side: 0.124 ms with the organ, 0.100 without (trunk 0.120).
// Raised from 4 to 24 in release 11. Mac, paced, 3rs/test/footprint/ab.mjs (two builds alternating in one page, both
// orders, an A/A control within about 3%), median render() of TINY 24 against 4, by nodes (the scene, two lights, meshes):
//   one shared material    5: 0.82   8: 0.81  12: 0.89  16: 0.93  20: 0.94  24: 1.00
//   a material each        5: 0.80   8: 0.81  12: 0.90  16: 0.93  20: 0.98  24: 1.01
//   varied, as `mixed`     5: 0.85   8: 0.84  12: 0.87  16: 0.88  20: 0.93  24: 0.94
//   a shadow light        12: 0.84  20: 0.90
// so stock's walk is no slower anywhere up to 24, and level there. Above it, nothing moved: mixed ~60, 50 meshes + 4
// quads, 1500 meshes and the o3dv-like groups scene all within the control.
// Under __3RS.alwaysWasm, and __3RS.smallScenes ( the other sizes as shipped ), read at load, it stays 4: the tests' scenes are
// small, and would test three's walk instead of this one.
const TINY_SHIPPED = 24;
export const TINY = /*@__PURE__*/ ( ( c = globalThis.__3RS || {} ) => c.alwaysWasm === true || c.smallScenes === true )() ? 4 : TINY_SHIPPED;

let sphereColumn = false;
const _v4 = /*@__PURE__*/ new Vector4();

// The renderer's WebGLObjects now. three's walk names the renderer's variable at every object: where user code on the way
// has had the context restored, the objects after it are the new one's.
function current( objects ) {

	while ( objects.next !== null ) objects = objects.next;
	return objects;

}

// three's projectObject for one object that has already passed the visible and layers tests
// (WebGLRenderer.js r187, verbatim apart from the names of the renderer's internals and worldOf( object )
// for object.matrixWorld, which reads the same Matrix4 without handing it out)
function projectStock( object, camera, groupOrder, sortObjects, list, state, objects, frustum, projScreenMatrix ) {

	if ( object.isLight ) {

		state.pushLight( object );

		if ( object.castShadow ) {

			state.pushShadow( object );

		}

	} else if ( object.isSprite ) {

		if ( ! object.frustumCulled || object.intersectsFrustum( frustum ) ) {

			if ( sortObjects ) {

				_v4.setFromMatrixPosition( worldOf( object ) )
					.applyMatrix4( projScreenMatrix );

			}

			const geometry = current( objects ).update( object );
			const material = object.material;

			if ( material.visible ) {

				list.push( object, geometry, material, groupOrder, _v4.z, null, camera );

			}

		}

	} else if ( object.isMesh || object.isLine || object.isPoints ) {

		if ( ! object.frustumCulled || object.intersectsFrustum( frustum ) ) {

			const geometry = current( objects ).update( object );
			const material = object.material;

			if ( sortObjects ) {

				if ( object.boundingSphere !== undefined ) {

					if ( object.boundingSphere === null ) object.computeBoundingSphere();
					_v4.copy( object.boundingSphere.center );

				} else {

					if ( geometry.boundingSphere === null ) geometry.computeBoundingSphere();
					_v4.copy( geometry.boundingSphere.center );

				}

				_v4
					.applyMatrix4( worldOf( object ) )
					.applyMatrix4( projScreenMatrix );

			}

			if ( Array.isArray( material ) ) {

				const groups = geometry.groups;

				for ( let i = 0, l = groups.length; i < l; i ++ ) {

					const group = groups[ i ];
					const groupMaterial = material[ group.materialIndex ];

					if ( groupMaterial && groupMaterial.visible ) {

						list.push( object, geometry, groupMaterial, groupOrder, _v4.z, group, camera );

					}

				}

			} else if ( material.visible ) {

				list.push( object, geometry, material, groupOrder, _v4.z, null, camera );

			}

		}

	}

}

// The LOD.update calls of the walk. three's own is reproduced here without touching the level objects (their visible
// flag is in their records) and without storing a flag that already has the value: with many LODs those stores and
// the cache misses behind them cost more than the rest of the pass. An update that is not three's, a level object
// this module knows nothing about or a world matrix user code holds: the LOD's own update().
let _lodDone = null; // those of this pass (a WeakSet, once there is one): a resumed walk does not call them again
const LOD_LEVELS = 8; // levels kept per LOD; one with more uses its own update()

function userLod( lods ) {

	for ( let j = 0, n = lods.length; j < n; j ++ ) if ( lods[ j ].autoUpdate === true && lods[ j ].update[ kStock ] !== true ) return true;
	return false;

}

// the skeleton's update is the user's own. three asks for the skeleton only where the mesh is drawn: one never bound has none
function ownSkeleton( o ) {

	if ( o.isSkinnedMesh !== true ) return false;
	const s = o.skeleton;
	return s !== undefined && s !== null && s.update !== undefined && s.update[ kStock ] !== true;

}

// What updateLods() wrote before three's walk would have got to the LOD: ( position, object, old value, true for a LOD's
// _currentLevel, null for its _transitionProgress, false for a level's `visible` ); only what changed. Taken back for the LODs the walk has not reached, when a
// render throws and before user code runs in there: it sees them as they were, what it writes stays, and the rest of the
// walk becomes three's own, which updates them at its own moment. All of it goes by userCode() (render.js) but a frustum
// test or bounds of the user's (fill). Not so for a getter that three's code reads: case lod-seen-by-getter.
const _lodLog = [];
let _fillAt = - 1; // the position whose object three's code has in hand (fill)

function undoLods( k ) {

	const L = _lodLog;

	for ( let j = L.length - 4; j >= 0; j -= 4 ) {

		if ( L[ j ] <= k ) break; // in the order of the walk
		const o = L[ j + 1 ], v = L[ j + 2 ];
		if ( L[ j + 3 ] === true ) { o._currentLevel = v; if ( _lodDone !== null ) _lodDone.delete( o ); } else if ( L[ j + 3 ] === null ) o._transitionProgress = v; else if ( o.visible !== v ) o.visible = v;

	}

	L.length = 0;

}

// a `visible` that runs none of the user's code when it is read or written: three's accessor, or a plain property
function plainVisible( o ) {

	let p = o, d;
	while ( p !== null && ( d = Object.getOwnPropertyDescriptor( p, 'visible' ) ) === undefined ) p = Object.getPrototypeOf( p );
	return d !== undefined && ( d.get === undefined ? d.set === undefined : d.get === accessors[ 0 ] );

}

// three's own update() of a LOD updateLods() does not do itself. A level whose `visible` is an accessor of the user's is not looked at.
function updateLogged( k, lod, camera ) {

	const levels = lod.levels, was = [], cur = lod._currentLevel, progress = lod._transitionProgress;

	for ( let i = 0, l = levels.length; i < l; i ++ ) {

		const o = levels[ i ].object, p = o[ kC ];
		if ( ( p === undefined || ( U8[ p + R_CF ] & ( CF_KINDED | CF_SHADOW ) ) !== CF_KINDED ) && plainVisible( o ) === false ) { lod.update( camera ); return; } // (classified and not shadowed: three's accessor)
		was.push( o, o.visible );

	}

	lod.update( camera );
	_lodLog.push( k, lod, cur, true, k, lod, progress, null );
	for ( let i = 0; i < was.length; i += 2 ) if ( was[ i ].visible !== was[ i + 1 ] ) _lodLog.push( k, was[ i ], was[ i + 1 ], false );

}

// `strict` (WebGPURenderer): false if one of them is left to its own update(); nothing of the user's is called then, and the caller takes
// back what was written. A LOD below a CF2_SUB object is updated by three's own walk of that.
function updateLods( c, ord, camera, strict, run ) {

	const lods = c.lods, lodPos = c.lodPos, lodFlags = c.lodFlags, lodWorld = c.lodWorld, rec = c.rec, order = ord.ptr >>> 2, cam = camera.layers.mask;
	// a level's object as last seen, and its record address (0: use its visible property)
	if ( c.lodObjs === null ) { c.lodObjs = new Array( lods.length * LOD_LEVELS ).fill( null ); c.lodRecs = new Uint32Array( lods.length * LOD_LEVELS ); }
	const seen = c.lodObjs, recs = c.lodRecs;

	next: for ( let j = 0, n = lods.length; j < n; j ++ ) {

		// reached by the walk: it and everything above it visible (parents come first, so theirs is settled)
		let k = lodPos[ j ];
		if ( ( MEM_I32[ ( rec[ k ] + R_LAY ) >>> 2 ] & cam ) === 0 ) continue;

		for ( ; ; ) {

			if ( ( U8[ rec[ k ] + R_CF ] & CF_VISIBLE ) === 0 || ( strict === true && whole( rec[ k ], run ) ) ) continue next;
			if ( k === 0 ) break;
			k = MEM_U32[ order + 3 * k + 2 ];

		}

		const lod = lods[ j ];
		if ( lod.autoUpdate !== true ) continue;

		const levels = lod.levels, l = levels.length, f = lodFlags[ j ], at = j * LOD_LEVELS;
		let own = lod.update[ kStock ] === true && l <= LOD_LEVELS && ( strict === true || ( U8[ f + 1 ] & HANDED_WORLD ) === 0 ) && ( lod.transition === false || ( strict === true && lod.transition === true && organOff( 'project-lod' ) === false ) ); // r188's transition: update()'s (3rs/UPSTREAM.md)

		for ( let i = 0; i < l && own; i ++ ) {

			const o = levels[ i ].object;

			if ( o !== seen[ at + i ] ) {

				// a level object given twice is written twice: left to update()
				for ( let q = 0; q < l; q ++ ) if ( q !== i && levels[ q ].object === o ) own = false;
				const p = o[ kC ];
				if ( own === false || p === undefined || ( U8[ p + R_CF ] & ( CF_KINDED | CF_SHADOW ) ) !== CF_KINDED ) { own = false; break; }
				seen[ at + i ] = o; recs[ at + i ] = p;

			}

			if ( ( U8[ recs[ at + i ] + R_CF2 ] & CF2_ODDVIS ) !== 0 ) own = false;

		}

		if ( own === false && strict === true ) return false;
		if ( own === false ) { ( _lodDone || ( _lodDone = new WeakSet() ) ).add( lod ); updateLogged( lodPos[ j ], lod, camera ); continue; }
		if ( l <= 1 ) continue;

		const e = worldOf( camera ).elements, m = strict === true ? worldOf( lod ).elements : MEM_F64, x = strict === true ? 0 : lodWorld[ j ];
		const dx = e[ 12 ] - m[ x + 12 ], dy = e[ 13 ] - m[ x + 13 ], dz = e[ 14 ] - m[ x + 14 ];
		const distance = Math.sqrt( dx * dx + dy * dy + dz * dz ) / camera.zoom;
		let i = 1;

		for ( ; i < l; i ++ ) {

			const level = levels[ i ];
			let levelDistance = level.distance;
			if ( lod.transition === false && ( U8[ recs[ at + i ] + R_CF ] & CF_VISIBLE ) !== 0 ) levelDistance -= levelDistance * level.hysteresis;
			if ( ! ( distance >= levelDistance ) ) break;

		}

		if ( lod._currentLevel !== i - 1 ) { _lodLog.push( lodPos[ j ], lod, lod._currentLevel, true ); lod._currentLevel = i - 1; }

		// r188: 0 out of transition; with it the next level fades in over its hysteresis band, before its distance
		let progress = 0, next = - 1;

		if ( lod.transition === true && i < l && levels[ i ].hysteresis > 0 ) {

			const end = levels[ i ].distance, start = end * ( 1 - Math.min( levels[ i ].hysteresis, 1 ) );
			if ( distance > start ) { next = i; progress = ( distance - start ) / ( end - start ); }

		}

		if ( lod._transitionProgress !== progress ) { _lodLog.push( lodPos[ j ], lod, lod._transitionProgress, null ); lod._transitionProgress = progress; }

		for ( let q = 0; q < l; q ++ ) {

			const v = q === i - 1 || q === next;
			if ( ( ( U8[ recs[ at + q ] + R_CF ] & CF_VISIBLE ) !== 0 ) !== v ) { _lodLog.push( lodPos[ j ], seen[ at + q ], ! v, false ); seen[ at + q ].visible = v; }

		}

	}

	return true;

}

// cullProject's per-render inputs: geometry spheres and facts, material flags, the frustum, the run's parameters.
// Fetches its own arrays: the caller runs it again if the memory grew meanwhile (a getter that allocates).
function syncInputs( c, t, ord, camera, frustum, projScreenMatrix, sortObjects, customSort, stamp, how ) {

	if ( how !== null && sortObjects === true ) kindsGeometry( c.kinds, stamp ); // before the arrays are fetched: it may allocate
	const F64 = slab.F64, U32 = slab.U32, I32 = slab.I32;
	const facts = t.facts === true;
	// render seam S7b: the shadow walks of a recent render of this scene had plain casters sharing geometry (shadow.js):
	// their runs need the geometry facts too, so they are synced in the same pass (one read of each geometry), materials untouched
	const gfacts = facts || ( ord.shadowFacts !== 0 && stamp - ord.shadowFacts <= SHADOW_FACTS_SPAN );
	const byRust = sortObjects === true && customSort === false;

	const geoms = c.geoms, geomSph = c.geomSph, geomSt = c.geomSt, geomDr = c.geomDr, geomFl = c.geomFl;
	c.gfacts = gfacts;

	for ( let j = 0, l = geoms.length; j < l; j ++ ) {

		const g = geoms[ j ];
		U32[ geomFl[ j ] ] = gfacts ? geometryFacts( g, geomDr[ j ] ) : 0;
		const s = g.boundingSphere;
		if ( s === null || s === undefined ) continue; // stays stale: stock computes it for the first object that needs it

		const p = geomSph[ j ], center = s.center;
		F64[ p ] = center.x; F64[ p + 1 ] = center.y; F64[ p + 2 ] = center.z; F64[ p + 3 ] = s.radius;
		U32[ geomSt[ j ] ] = stamp;

	}

	const mats = c.mats, matFl = c.matFl, matSt = c.matSt;

	if ( facts ) {

		for ( let j = 0, l = mats.length; j < l; j ++ ) { U32[ matFl[ j ] ] = materialFlags( mats[ j ] ); U32[ matSt[ j ] ] = stamp; }
		if ( c.kinds.ng > 0 ) kindsFacts( c.kinds, stamp );
		t.factsAt = stamp; t.factsEpoch = userEpoch; t.factsShadow = shadowEpoch; // the facts hold while no user code has run since (submit re-syncs otherwise)

	} else if ( how !== null ) {

		for ( let j = 0, l = mats.length; j < l; j ++ ) { const f = how.flags( mats[ j ] ); MEM_U32[ matFl[ j ] ] = f; MEM_U32[ matSt[ j ] ] = stamp; }
		t.factsAt = 0;

	} else {

		for ( let j = 0, l = mats.length; j < l; j ++ ) {

			const m = mats[ j ];
			U32[ matFl[ j ] ] = ( m.visible ? MF_VISIBLE : 0 ) | ( m.transmission > 0.0 ? MF_TRANSMISSIVE : ( m.transparent === true ? MF_TRANSPARENT : 0 ) );
			U32[ matSt[ j ] ] = stamp;

		}

		t.factsAt = 0;

	}

	// parameters

	const planes = frustum.planes;

	for ( let j = 0; j < 6; j ++ ) {

		const plane = planes[ j ], n = plane.normal, p = P_F64 + j * 4;
		F64[ p ] = n.x; F64[ p + 1 ] = n.y; F64[ p + 2 ] = n.z; F64[ p + 3 ] = plane.constant;

	}

	if ( how !== null && how.array !== null ) how.putFrusta( how.array );

	const pe = projScreenMatrix.elements;
	for ( let j = 0; j < 16; j ++ ) F64[ P_F64 + 24 + j ] = pe[ j ];
	F64[ P_F64 + 40 ] = 0; // groupOrder at the root

	U32[ P_U32 ] = ord.ptr;
	U32[ P_U32 + 1 ] = ord.count;
	I32[ P_U32 + 2 ] = camera.layers.mask;
	U32[ P_U32 + 3 ] = ( sortObjects ? R_Z : 0 ) | ( byRust ? R_SORT : 0 ) | ( camera.reversedDepth === true ? R_REVERSED : 0 ) | ( how !== null ? R_COMMON | how.run : 0 );
	U32[ P_U32 + 4 ] = stamp;
	U32[ P_U32 + 5 ] = 0; U32[ P_U32 + 6 ] = 0; U32[ P_U32 + 7 ] = 0; U32[ P_U32 + 8 ] = 0; // rows, list counts
	U32[ P_U32 + 10 ] = bGOS; U32[ P_U32 + 11 ] = t.h; U32[ P_U32 + 12 ] = bKEYS; U32[ P_U32 + 13 ] = keysCap;
	U32[ P_U32 + 14 ] = 0; U32[ P_U32 + 16 ] = 1; // walk from the root; sortable until a NaN key
	const kinds = c.kinds; // their records: kindsSync, before this
	U32[ P_U32 + 17 ] = kinds.ptr; U32[ P_U32 + 18 ] = kinds.n; U32[ P_U32 + 19 ] = kinds.gptr; U32[ P_U32 + 20 ] = 0; U32[ P_U32 + 21 ] = kinds.pptr;

}

/**
 * The visibility pass and the sort for renderer.render( scene, camera ).
 *
 * Returns 0 if nothing was done (the caller runs stock projectObject and sort), 1 if the render
 * list is filled in traversal order (the caller runs the stock sort if sortObjects), 2 if the
 * render list is filled and already in stock sort order.
 */
export function cullProject( scene, camera, sortObjects, customSort, list, state, objects, frustum, projScreenMatrix, frame, depth ) {

	// the list's DrawItem table is not valid for this render unless the kernel path below finishes it
	const tbl = list[ kDrawItems ];
	if ( tbl !== undefined ) tbl.drop();
	_pending = false; _lodDone = null; _heldOrd = null; _lodLog.length = 0; _fillAt = - 1;

	// the stale verdicts of the last pass (kept for that render's shadow pass) end here
	if ( _stale.length > 0 ) { for ( let j = 0, l = _stale.length; j < l; j ++ ) U8[ _stale[ j ] + R_CF ] &= ~ CF_STALE; _stale.length = 0; }

	// organOff( 'cull' ) only where __3RS is set: without it the organ is off only with no kernel, and then ex is null (one function
	// less on every render's path)
	const cfg = globalThis.__3RS;
	if ( ex === null || ( cfg !== undefined && cfg !== null && organOff( 'cull' ) ) ) return 0;

	cullStats.calls ++;

	if ( scene[ kC ] === undefined ) { cullStats.stock ++; coverage.declined ++; return 0; }

	// a root without children is one node, under TINY: declined below, but without building it an order first
	if ( lent( scene ) === false && kidsOf( scene ).length === 0 ) { cullStats.stock ++; coverage.declined ++; return 0; }

	const ord = orderOf( scene ); // the seam's order: as a rule the matrix update of this very render has it ready

	if ( ord === null || ord.partial === true || ord.count <= TINY ) { cullStats.stock ++; coverage.declined ++; return 0; }

	return cullTaken( scene, camera, sortObjects, customSort, list, state, objects, frustum, projScreenMatrix, frame, depth, tbl, ord, null );

}

/**
 * The same for WebGPURenderer ( project.js ). `how`: what differs there: { coverage, lods ( false: they are not updated, a shadow pass ),
 * flags( material ) and listOf( material ), check( c, ord, t ) (true if the rows still
 * stand for their objects), stats, fill (the render items, in place of fill() below) }. `state` and `objects` are its own.
 */
export function cullCommon( scene, camera, sortObjects, customSort, list, state, objects, frustum, projScreenMatrix, depth, how ) {

	const tbl = list[ kDrawItems ];
	if ( tbl !== undefined ) tbl.drop();
	_pending = false; _lodDone = null; _heldOrd = null; _lodLog.length = 0; _fillAt = - 1;
	if ( _stale.length > 0 ) { for ( let j = 0, l = _stale.length; j < l; j ++ ) U8[ _stale[ j ] + R_CF ] &= ~ CF_STALE; _stale.length = 0; }

	const ord = ex === null || scene[ kC ] === undefined || ( lent( scene ) === false && kidsOf( scene ).length === 0 ) ? null : orderOfAny( scene, how.seen );
	if ( ord === null || ord.short === true || ord.count <= TINY ) { how.coverage.declined ++; if ( ord === null || ord.count <= TINY ) how.stats.small ++; return 0; }
	if ( how.array !== null && how.roomFor( how.array._count ) === false ) { how.coverage.declined ++; return 0; }
	return cullTaken( scene, camera, sortObjects, customSort, list, state, objects, frustum, projScreenMatrix, 0, depth, tbl, ord, how );

}

// cullProject past its declines: kept apart, so that the part every render runs is small (a page's pace runs it cold)
function cullTaken( scene, camera, sortObjects, customSort, list, state, objects, frustum, projScreenMatrix, frame, depth, tbl, ord, how ) {

	const cov = how === null ? coverage : how.coverage;
	let c = ord.cache !== null ? ord.cache : scene[ kCull ];

	if ( c === undefined || ( ord.cache === null && ord.fresh === true ) ) { // fresh: the scene's other list is set aside with its own (slab.js kidsReplaced)

		c = scene[ kCull ] = {
			ordStamp: - 1, rec: null, lods: null, lodPos: null, lodFlags: null, lodWorld: null, lodObjs: null, lodRecs: null, stock: false, hard: false, own: null,
			fastPos: [], fastFlags: [], fastE: null, fastB: null, held: 0, handed: 0, escKinds: 0, sub: 0, clip: 0, clips: null, mostlyStock: false,
			bindVersion: 0, geos: [], bmats: [], geoSlot: [], matSlot: [], geoms: [], geomSph: [], geomSt: [], geomDr: [], geomFl: [], mats: [], matFl: [], matSt: [], kinds: kindsNew()
		};

	}

	ord.cache = scene[ kCull ] = c; ord.lapse = lapse;
	const tp = _prof ? performance.now() : 0; // _prof: as the last render saw __3RS.prof
	if ( c.ordStamp !== ord.stamp ) derive( c, ord );
	if ( _prof ) cullStats.msDerive += performance.now() - tp; // derive alone

	// objects that answer for `visible`, `layers` or `renderOrder` themselves ( an accessor of the user's ): for WebGPURenderer three walks those, with all below
	// them, at their place; the rest is the kernel's. Whether such an object is visible is for three to ask: in the record it always is ( the user's accessor
	// may write through to three's ).
	let stock = c.stock;

	if ( stock === true && how !== null && c.hard === false && organOff( 'project-own' ) === false ) {

		if ( c.own.some( p => isApart( p ) === false ) ) { c.own.forEach( setApart ); derive( c, ord ); }
		for ( let i = 0; i < c.own.length; i ++ ) U8[ c.own[ i ] + R_CF ] |= CF_VISIBLE;
		how.stats.own += c.own.length;
		stock = false;

	}

	// most of it in bundles and clipping groups, which are three's own there: what is synced below would be for nothing
	if ( stock === true || ( how !== null && ( ( how.run & R_CLIP ) !== 0 ? c.sub : c.sub + c.clip ) * 2 >= ord.count ) ) { cullStats.stock ++; cov.declined ++; return 0; }

	if ( c.bindVersion !== bindVersion && collect( c, ord, scene ) === false ) { cullStats.stock ++; cov.declined ++; return 0; }
	if ( _prof ) cullStats.msPre += performance.now() - tp; // derive and collect (before msSync's span)

	// a LOD with an update() of the user's: three calls it when its walk gets there, with what stands before it in the lists
	// already and what comes after not read yet. It may change either: the walk is three's
	const lods = c.lods !== null && ( how === null || how.lods === true );
	if ( lods === true && userLod( c.lods ) ) { cullStats.stock ++; cov.declined ++; return 0; }

	if ( c.mostlyStock === true ) { cullStats.declined ++; cullStats.stock ++; cov.declined ++; return 0; }

	if ( ! ( depth >= 0 && depth < RENDER_MAX_DEPTH ) ) { cullStats.stock ++; cov.declined ++; return 0; } // no frame context at this depth

	if ( ensureScratch( ord.count ) === false ) { cullStats.stock ++; cov.declined ++; return 0; }

	let t = tbl;
	if ( t === undefined ) t = list[ kDrawItems ] = new DrawItems( list );
	// rows: what the last render used (the kernel asks for more if it runs out); the lists' items so far (XR's
	// depth-sensing mesh, pushed before this pass) get rows after the kernel's
	if ( t.begin() === false || t.reserve( Math.min( ord.count + 1, 256 ) ) === false ) { cullStats.stock ++; cov.declined ++; return 0; }

	if ( sphereColumn === false ) {

		// the seam registers its world-sphere column with the first local sphere anybody sets
		if ( slab.column( 'sphere' ) === undefined ) { setLocalSphere( scene, 0, 0, 0, 0 ); clearLocalSphere( scene ); }
		sphereColumn = true;

	}

	// LOD.update() only writes the visible flag of the LOD's levels; stock runs it when the walk
	// reaches the LOD, before it descends. Run them up front, parents before children.

	const ep = userEpoch; // it moves before the walk if a getter renders: what is written here has then been taken back

	if ( lods === true ) {

		let all = true;
		ord.busy ++; // a user's LOD.update() may change the tree and have it updated: this record stays as it is
		try { all = updateLods( c, ord, camera, how !== null, how === null ? 0 : how.run ); } finally { ord.busy --; }
		if ( all === false ) { undoLods( - 1 ); t.drop(); cullStats.stock ++; cov.declined ++; return 0; }

		if ( _lodDone !== null && ( ( how === null ? orderOf( scene ) : orderOfAny( scene ) ) !== ord || c.ordStamp !== ord.stamp || c.bindVersion !== bindVersion ) ) {

			// code of the user's in there (a level's own `visible`) changed the tree, or gave an object another geometry or material: three's walk makes this list, without calling those again
			t.drop(); userCode(); undoLods( - 1 );
			cullStats.stock ++; cov.declined ++;
			projectRec( scene, camera, 0, sortObjects, list, state, objects, frustum, projScreenMatrix );
			return 1;

		}

	}

	const kinds = c.kinds;

	if ( kinds.n > 0 ) {

		let ok = false;
		ord.busy ++;
		try { ok = kindsSync( kinds, scene, geometryRecord, materialRecord, how ); } catch ( e ) { /* see syncInputs below */ } finally { ord.busy --; }
		if ( ok === false || userEpoch !== ep || scene[ kOrder ] !== ord || c.ordStamp !== ord.stamp ) { undoLods( - 1 ); t.drop(); cullStats.stock ++; cov.declined ++; return 0; }

	}

	const cfg = globalThis.__3RS;
	const prof = cfg !== undefined && cfg !== null && cfg.prof === true; // __3RS.prof: split the phase time into cullStats.ms*
	if ( cfg !== undefined && cfg !== null ) cfg.cullStats = cullStats; // bench / test hook: only when the page set __3RS up
	_prof = prof;
	const t0 = prof ? performance.now() : 0;

	// world matrices user code holds (obj.matrixWorld was read), compared with the slab (heldCompare)
	const stale = _stale;
	c.held = heldCompare( c, ord );

	// spheres and material classes of the distinct geometries / materials in this scene; with the submit organ's
	// facts (draw range, attributes, material state: render.js materialFlags / geometryFacts) when it plans this
	// list's table (t.facts, its decline state), else G_FLAGS 0 and M_FLAGS without MF_FACTS

	const stamp = renderSync( depth, ord.ptr, ord.count, ord.stamp, how === null ? objects : null ); // this render's stamp (frame context of its depth)
	_reAt = _geAt = stamp; _reSh = _geSh = shadowEpoch; // what heldCompare saw is this render's (F1: the rechecks)
	// for the recheck after a sort function of the user's (cullSorted), weakly: a module field must not keep the last scene alive
	_heldOrd = how === null && c.held > 0 && sortObjects === true && customSort === true ? new WeakRef( ord ) : null;
	// The writes below read user-reachable properties (a geometry's bounds and attributes, a material's flags, the
	// camera's layers): a getter there may allocate and grow the memory, after which the rest of the writes would go
	// to dead arrays and the kernel would read the last render's values. They are made again with fresh arrays if the
	// memory moved under them (the same reads again, so the same values); moved twice: this render is stock's.

	// It reads the geometry and material of every object, hidden ones too, which stock does not: if a getter there throws, this
	// render is stock's, and it is stock that throws, if it gets there.
	// The same if one changes the tree and has it updated, or renders this scene: the order and what is kept by its positions
	// (c) would then be of two different trees.
	let good = false;
	ord.busy ++;

	try {

		for ( let pass = 0; pass < 2 && good === false; pass ++ ) {

			const g0 = slab.generation;
			if ( pass > 0 ) cullStats.regrows ++;
			syncInputs( c, t, ord, camera, frustum, projScreenMatrix, sortObjects, customSort, stamp, how );
			good = slab.generation === g0;

		}

	} catch ( e ) { good = false; } finally { ord.busy --; }

	if ( good === false || userEpoch !== ep || scene[ kOrder ] !== ord || c.ordStamp !== ord.stamp || c.bindVersion !== bindVersion ) { undoLods( - 1 ); renderUnsync( depth ); t.drop(); cullStats.stock ++; cov.declined ++; return 0; }

	const byRust = sortObjects === true && customSort === false;

	const t1 = prof ? performance.now() : 0;
	let room = true;

	for ( ; ; ) {

		ex.cull_run( bPARAMS );
		_runs ++;
		cullStats.crossings ++;
		slab.crossings ++;
		const status = slab.U32[ P_U32 + 15 ];
		if ( status === 0 ) break;
		// the table (1) or the sort scratch (2) is full: grow it, the kernel goes on where it stopped
		t.kernelRows();
		room = status === 1 ? t.reserve( t.cap * 2 ) : ensureKeys( slab.U32[ P_U32 + 5 ] );
		if ( room === false ) break;
		cullStats.grows ++;
		const U = slab.U32;
		U[ P_U32 + 12 ] = bKEYS; U[ P_U32 + 13 ] = keysCap;

	}

	const t2 = prof ? performance.now() : 0;

	cullStats.kinds += kinds.n;
	cullStats.stale += stale.length; // their CF_STALE bits stay set for this render's shadow pass (cleared at the next call)

	if ( room === false ) {

		// memory full: this render is stock's; nothing was pushed yet, and the shadow pass may not use this sync
		undoLods( - 1 ); renderUnsync( depth ); t.drop();
		cullStats.stock ++; cov.declined ++;
		return 0;

	}

	t.kernelRows();

	if ( how !== null && how.check( c, ord, t ) === false ) {

		// one of its items has got a property of the user's own over three's accessor (Object.defineProperty, a Proxy's trap) since it was
		// classified: check() has marked it, and this scene is three's from now on
		c.ordStamp = - 1; undoLods( - 1 ); renderUnsync( depth ); t.drop(); // ( derive() finds the mark )
		cullStats.stock ++; cov.declined ++;
		return 0;

	}

	cov.handled ++;
	ord.busy ++; // user code may run in there and have the tree traversed: the record stays as it is (slab.js, buildOrder)
	let r;
	_fillAt = - 1; pass.depth ++;
	try { r = ( how === null ? fill : how.fill )( c, ord, t, camera, sortObjects, byRust, list, state, objects, frustum, projScreenMatrix, stamp, depth ); } catch ( e ) { undoLods( _fillAt ); throw e; } finally { ord.busy --; if ( -- pass.depth === 0 ) pass.swapped = null; _lodDone = null; } // (the walk around it, if this was a render inside one, has LODs of its own to do)
	_lodLog.length = 0; // hold no objects

	if ( prof ) { cullStats.msSync += t1 - t0; cullStats.msKernel += t2 - t1; cullStats.msJS += performance.now() - t2; }
	return r;

}

// World matrices user code holds (obj.matrixWorld was read): the seam brings Matrix4 and slab together on each of its
// passes, but the Matrix4 may have been written since (from scene.onBeforeRender, from an updateMatrixWorld override,
// or with scene.matrixWorldAutoUpdate off). One that differs from the slab is left to stock for this render: CF_STALE
// on its record, which the cull kernel, the shadow walk and the submit plan read. ( !== : a NaN counts as different,
// -0 as equal to +0, as in the seam. ) Returns how many of the order's fast objects are held: none, and the
// shadow pass's recheck (cullHeldRecheck) costs nothing, unless a matrix was handed out since (c.handed): the code that
// runs in between (a sort function, a shadow hook) may be the first to read one, and write it.
function heldCompare( c, ord ) {

	const F64 = slab.F64, fastFlags = c.fastFlags, stale = _stale;
	let fastE = c.fastE, fastB = c.fastB, held = 0;
	c.handed = worldsHanded;

	for ( let j = 0, l = fastFlags.length; j < l; j ++ ) {

		if ( ( U8[ fastFlags[ j ] + 1 ] & HANDED_WORLD ) === 0 ) continue; // the byte isHandedOut() reads, by cached address

		// the object's Matrix4 and where its world matrix is in the slab, remembered once seen
		// (reading the symbol does not hand the matrix out)
		if ( fastE === null ) { fastE = c.fastE = new Array( l ).fill( null ); fastB = c.fastB = new Uint32Array( l ); }

		let e = fastE[ j ];

		if ( e === null ) {

			const k = c.fastPos[ j ], o = ord.objs[ k ];

			if ( o[ kForeign ] !== false ) {

				// its matrix was replaced since it was classified: three's own code has it from now on, for good
				U8[ c.rec[ k ] + R_KIND ] = K_ESC;
				U8[ c.rec[ k ] + R_CF2 ] &= ~ CF2_REC;
				continue;

			}

			if ( U8[ c.rec[ k ] + R_KIND ] !== K_FAST && ( U8[ c.rec[ k ] + R_CF2 ] & CF2_REC ) === 0 ) continue;
			e = fastE[ j ] = o[ kMatrixWorld ];
			fastB[ j ] = o[ kSlot ].x + XF_WORLD;

		}

		held ++;
		const r = c.rec[ c.fastPos[ j ] ];
		if ( ( U8[ r + R_CF ] & CF_STALE ) !== 0 ) continue; // already seen to differ in this render

		const b = fastB[ j ];
		e = e.elements; // read each time: user code may put another array there

		if ( e[ 12 ] !== F64[ b + 12 ] || e[ 13 ] !== F64[ b + 13 ] || e[ 14 ] !== F64[ b + 14 ] || e[ 0 ] !== F64[ b ] ||
			e[ 1 ] !== F64[ b + 1 ] || e[ 2 ] !== F64[ b + 2 ] || e[ 3 ] !== F64[ b + 3 ] || e[ 4 ] !== F64[ b + 4 ] ||
			e[ 5 ] !== F64[ b + 5 ] || e[ 6 ] !== F64[ b + 6 ] || e[ 7 ] !== F64[ b + 7 ] || e[ 8 ] !== F64[ b + 8 ] ||
			e[ 9 ] !== F64[ b + 9 ] || e[ 10 ] !== F64[ b + 10 ] || e[ 11 ] !== F64[ b + 11 ] || e[ 15 ] !== F64[ b + 15 ] ) {

			U8[ r + R_CF ] |= CF_STALE;
			stale.push( r );

		}

	}

	return held;

}

/**
 * The shadow pass's check of the held world matrices (src/wasm/shadow.js, a walk the kernel takes): three's own walk of
 * a light the kernel declined runs onBeforeShadow / onAfterShadow, which the user epoch does not count (the shadow epoch
 * does), and may have written one since cull compared them. Once per shadow epoch after cull's compare, and only for an
 * order with held fast objects; a matrix found changed gets CF_STALE for the rest of this render, as at cull (the walk
 * leaves it to stock, the submit plan too). Returns how many.
 */
let _reAt = 0, _reSh = 0, _heldOrd = null; // _heldOrd: a WeakRef to this render's order, from cull to its sort

export function cullHeldRecheck( ord, stamp ) {

	const c = ord.cache;
	if ( c === undefined || c === null || ( c.held === 0 && c.handed === worldsHanded ) || c.ordStamp !== ord.stamp || ( _reAt === stamp && _reSh === shadowEpoch ) ) return 0;
	_reAt = stamp; _reSh = shadowEpoch;
	const n = _stale.length;
	c.held = heldCompare( c, ord );
	return _stale.length - n; // found changed now

}

/**
 * The same for what cull read of the geometries (syncInputs): draw range, index, attributes, bounding sphere. Again after
 * the user's code that only the shadow epoch counts (a hook in three's own walk of an earlier light, a sort function).
 * False if a getter among them threw: the walk is three's then.
 */
let _geAt = 0, _geSh = 0;

export function cullGeometryRecheck( ord, stamp ) {

	const c = ord.cache;
	if ( ( _geAt === stamp && _geSh === shadowEpoch ) || c === undefined || c === null ) return true;
	if ( c.ordStamp !== ord.stamp ) return false;
	_geAt = stamp; _geSh = shadowEpoch;
	const { geoms, geomSph, geomSt, geomDr, geomFl } = c;

	try {

		for ( let j = 0, l = geoms.length; j < l; j ++ ) {

			const g = geoms[ j ], f = c.gfacts === true ? geometryFacts( g, geomDr[ j ] ) : 0, s = g.boundingSphere;
			slab.U32[ geomFl[ j ] ] = f;
			if ( s === null || s === undefined ) { slab.U32[ geomSt[ j ] ] = 0; continue; } // three computes it for the first object that needs it
			const q = s.center, x = + q.x, y = + q.y, z = + q.z, r = + s.radius, p = geomSph[ j ], F64 = slab.F64; // a getter may grow the memory
			F64[ p ] = x; F64[ p + 1 ] = y; F64[ p + 2 ] = z; F64[ p + 3 ] = r;
			slab.U32[ geomSt[ j ] ] = stamp;

		}

	} catch ( e ) { _geAt = 0; return false; }

	return true;

}

/** F1: how many of the scene's fast objects had a held world matrix at its last cull (0: none, nothing to check). */
export function cullHeld( scene ) { const c = scene[ kCull ]; return c === undefined ? 0 : c.held; }

/**
 * F1, the submit replay (src/wasm/submit.js): before it plans the rest of a list again after user code ran, the world
 * matrices held among the objects of list[ from, n ) are compared with the slab; one that differs gets CF_STALE for the
 * rest of this render (the plan leaves it to three), so that one write does not cost a replan per object. Returns how many.
 */
export function cullHeldRows( list, from, n ) {

	const F64 = slab.F64;
	let m = 0;

	for ( let i = from; i < n; i ++ ) {

		const o = list[ i ].object, r = o[ kC ];
		if ( r === undefined || ( U8[ r + R_CF ] & CF_STALE ) !== 0 ) continue;
		if ( o[ kForeign ] !== false ) { U8[ r + R_CF ] |= CF_STALE; _stale.push( r ); m ++; continue; } // another Matrix4 since cull: three reads that one
		if ( ( U8[ o[ kF ] + 1 ] & HANDED_WORLD ) === 0 ) continue;
		const h = o[ kSlot ], mw = h.mw;
		if ( mw === null ) continue;
		const e = mw.elements, b = h.x + XF_WORLD;
		for ( let j = 0; j < 16; j ++ ) if ( e[ j ] !== F64[ b + j ] ) { U8[ r + R_CF ] |= CF_STALE; _stale.push( r ); m ++; break; }

	}

	return m;

}

// Records (byte addresses in the column) whose CF_STALE bit the last pass set: cleared when the next starts.
const _stale = [];

// ---- what the shadow organ reads (render seam S3) ----------------------------------------------------
// Validity is the frame context's (render.js renderCurrent), not this module's; these are plain lookups.

/** The byte address of a slab-backed object's record in the object column (undefined without a slot). */
export function recordOf( o ) { return o[ kC ]; }

/** Marks three's own intersectsFrustum implementations (Mesh, Line, Points), which the kernels reproduce. */
export { kStock as kStockFrustum };

// The part of projectObject for a single-material Mesh / Line / Points after objects.update (r187, verbatim
// apart from worldOf): the material, z and the push read the object again.
function finishStock( object, geometry, camera, groupOrder, sortObjects, list, projScreenMatrix ) {

	const material = object.material;

	if ( sortObjects ) {

		if ( object.boundingSphere !== undefined ) {

			if ( object.boundingSphere === null ) object.computeBoundingSphere();
			_v4.copy( object.boundingSphere.center );

		} else {

			if ( geometry.boundingSphere === null ) geometry.computeBoundingSphere();
			_v4.copy( geometry.boundingSphere.center );

		}

		_v4
			.applyMatrix4( worldOf( object ) )
			.applyMatrix4( projScreenMatrix );

	}

	if ( Array.isArray( material ) ) {

		const groups = geometry.groups;

		for ( let i = 0, l = groups.length; i < l; i ++ ) {

			const group = groups[ i ];
			const groupMaterial = material[ group.materialIndex ];
			if ( groupMaterial && groupMaterial.visible ) list.push( object, geometry, groupMaterial, groupOrder, _v4.z, group, camera );

		}

	} else if ( material.visible ) {

		list.push( object, geometry, material, groupOrder, _v4.z, null, camera );

	}

}

// The same for a Sprite: stock computed z before objects.update (it is in the row).
function finishSprite( object, geometry, camera, groupOrder, z, list ) {

	const material = object.material;
	if ( material.visible ) list.push( object, geometry, material, groupOrder, camera.reversedDepth === true ? - z : z, null, camera );

}

// three's projectObject (r187), whole: what stock does for an object and its subtree
function projectRec( object, camera, groupOrder, sortObjects, list, state, objects, frustum, projScreenMatrix ) {

	if ( object.visible === false ) return;

	const visible = object.layers.test( camera.layers );

	if ( visible ) {

		if ( object.isGroup ) {

			groupOrder = object.renderOrder;

		} else if ( object.isLOD ) {

			if ( object.autoUpdate === true && ( _lodDone === null || _lodDone.has( object ) === false ) ) { if ( object.update[ kStock ] !== true ) userCode(); object.update( camera ); }

		} else {

			if ( ownTest( object ) || ownBounds( object ) || ownSkeleton( object ) ) userCode(); // as in fill: the shadow pass cannot go by what was read before
			projectStock( object, camera, groupOrder, sortObjects, list, state, objects, frustum, projScreenMatrix );

		}

	}

	const children = kidsOf( object );

	for ( let i = 0, l = children.length; i < l; i ++ ) {

		projectRec( children[ i ], camera, groupOrder, sortObjects, list, state, objects, frustum, projScreenMatrix );

	}

}

// Stock's traversal from the point where it has just processed `o`, at position k of the order (its subtree
// not yet entered): o's children, then the remaining children of each ancestor, innermost first, as stock's
// unwinding recursion visits them. Every ancestor of o was entered (o was reached), so its loop goes on over the array
// and the length it began with (kidsThen, the count in the order), reading the elements live. The groupOrder an ancestor
// passes on is the kernel's (GOS), unless user code had another scene culled meanwhile ( runs0: _runs after our run ).
// Returns 1: the list is in traversal order, the caller sorts.
let _runs = 0;

// `visit` (project.js): the walk of a child, in place of projectRec; `below` false: three has been through o's subtree already.
export function resume( ord, runs0, user, k, o, camera, sortObjects, list, state, objects, frustum, projScreenMatrix, visit = projectRec, below = true ) {

	// what was synced for submit was read before what brought us here. If that is known to be the user's code, the shadow
	// pass cannot go by it either (a wasm call alone may be three's own: a bounding sphere computed by the geom organ)
	if ( user ) userCode(); else shadowCode();
	cullStats.resumes ++;
	undoLods( k ); // three updates those itself, below

	const objs = ord.objs, at = ord.ptr >>> 2, GOS = bGOS >>> 3;
	const own = _runs === runs0; // read now: what follows may run user code too
	const go = [];

	for ( let q = k; ; q = slab.U32[ at + 3 * q + 2 ] ) {

		if ( own ) go.push( slab.F64[ GOS + q ] );
		else {

			let g = 0;
			for ( let p = q; ; p = slab.U32[ at + 3 * p + 2 ] ) { const a = objs[ p ]; if ( a.isGroup && a.layers.test( camera.layers ) ) { g = a.renderOrder; break; } if ( p === 0 ) break; }
			go.push( g );

		}

		if ( q === 0 ) break;

	}

	const kids = kidsOf( o );
	if ( below === true ) for ( let i = 0, l = kids.length; i < l; i ++ ) visit( kids[ i ], camera, go[ 0 ], sortObjects, list, state, objects, frustum, projScreenMatrix, k );

	for ( let q = k, d = 1; q !== 0; d ++ ) {

		// position of the parent; index of q among its children and how many there were, from the order
		const U32 = slab.U32, pa = U32[ at + 3 * q + 2 ], end = U32[ at + 3 * pa + 1 ], children = kidsThen( ord, objs[ pa ] );
		let i = 0, l = 0;
		for ( let s = pa + 1; s < end; s = U32[ at + 3 * s + 1 ] ) { if ( s === q ) i = l; l ++; }

		for ( i ++; i < l; i ++ ) visit( children[ i ], camera, go[ d ], sortObjects, list, state, objects, frustum, projScreenMatrix, pa );

		q = pa;

	}

	return 1;

}

// Rows of the items stock code pushed. Push appends, so they are each list's tail beyond its length before the
// stock call (b0, b1, b2): FL_ESC rows, `opos` the order position they came from (NO_SLOT: not known). Where they
// fall among the kernel's items of the same list is kept for the push order (_before: kernel items pushed onto
// that list before it), so the kernel's own items cost nothing here.
let _before = new Uint32Array( 256 );
const _stockN = [ 0, 0, 0 ]; // stock items given rows so far, per list
const _lists = [ null, null, null ];

function account( t, list, opos, b0, b1, b2, runs0 ) {

	if ( _runs !== runs0 ) return false; // user code had another scene culled meanwhile: _before and _stockN are that one's

	const lists = _lists;
	lists[ 0 ] = list.opaque; lists[ 1 ] = list.transmissive; lists[ 2 ] = list.transparent;

	for ( let l = 0; l < 3; l ++ ) {

		const items = lists[ l ], jl = items.length;

		for ( let j = l === 0 ? b0 : ( l === 1 ? b1 : b2 ); j < jl; j ++ ) {

			const s = t.n - t.nk;
			if ( s >= _before.length ) { const a = new Uint32Array( _before.length * 2 ); a.set( _before ); _before = a; }
			_before[ s ] = j - _stockN[ l ];
			_stockN[ l ] ++;
			if ( t.addStock( items[ j ], l, opos ) === false ) return false;

		}

	}

	return true;

}

// The rows of the three lists in push order, into _order (list 0, then 1, then 2; `len` items each): the kernel's
// items in row order, with the stock rows of the same list merged in where they were pushed.
let _order = new Uint32Array( 0 );
const _cursor = [ 0, 0, 0 ], _stockRow = [ 0, 0, 0 ], _kseen = [ 0, 0, 0 ];

function pushOrder( t, len ) {

	const total = len[ 0 ] + len[ 1 ] + len[ 2 ];
	if ( _order.length < total ) _order = new Uint32Array( Math.max( total, _order.length * 2 ) );
	const out = _order, U8 = slab.U8, LF = t.LF, nk = t.nk, n = t.n;
	_cursor[ 0 ] = 0; _cursor[ 1 ] = len[ 0 ]; _cursor[ 2 ] = len[ 0 ] + len[ 1 ];
	_kseen[ 0 ] = _kseen[ 1 ] = _kseen[ 2 ] = 0;

	// the first stock row of each list
	for ( let l = 0; l < 3; l ++ ) { let s = nk; while ( s < n && ( U8[ LF + s ] & LF_LIST ) !== l ) s ++; _stockRow[ l ] = s; }

	const emitStock = ( l, upTo ) => {

		let s = _stockRow[ l ];
		while ( s < n && _before[ s - nk ] <= upTo ) {

			out[ _cursor[ l ] ++ ] = s;
			s ++;
			while ( s < n && ( U8[ LF + s ] & LF_LIST ) !== l ) s ++;

		}

		_stockRow[ l ] = s;

	};

	for ( let r = 0; r < nk; r ++ ) {

		const l = U8[ LF + r ] & LF_LIST;
		if ( l === LIST_NONE ) continue;
		if ( _stockRow[ l ] < n ) emitStock( l, _kseen[ l ] );
		out[ _cursor[ l ] ++ ] = r;
		_kseen[ l ] ++;

	}

	for ( let l = 0; l < 3; l ++ ) emitStock( l, 0xffffffff );
	return out;

}

// a JS sort follows: each item carries its row (the lists are in push order here)
function markRows( t, list ) {

	const lists = _lists;
	lists[ 0 ] = list.opaque; lists[ 1 ] = list.transmissive; lists[ 2 ] = list.transparent;
	const len = _len3;
	len[ 0 ] = lists[ 0 ].length; len[ 1 ] = lists[ 1 ].length; len[ 2 ] = lists[ 2 ].length;
	const rows = pushOrder( t, len );
	let w = 0;

	for ( let l = 0; l < 3; l ++ ) {

		const items = lists[ l ];
		for ( let j = 0, jl = items.length; j < jl; j ++ ) items[ j ][ kRow ] = rows[ w ++ ];

	}

}

const _len3 = [ 0, 0, 0 ];

// PERM from the push order: unsorted lists
function permFromRows( t, list ) {

	const len = t.len;
	len[ 0 ] = list.opaque.length; len[ 1 ] = list.transmissive.length; len[ 2 ] = list.transparent.length;
	const rows = pushOrder( t, len );
	slab.U32.set( rows.subarray( 0, len[ 0 ] + len[ 1 ] + len[ 2 ] ), t.PERM );
	t.perm = true;

}

// The table is complete for this render: PERM from the kernel when the lists are in the kernel's order, from the lists when they are unsorted, from the `sort` wrapper (cullSorted) after a JS sort.
let _pending = false; // the table of _shifted waits for the JS sort of its list (its PERM)
export { _pending as cullSortPending }; // read by WebGLRenderList.sort: a live binding, no call
// the last table finished (background may unshift into its list later in the same render). Held weakly: a strong
// reference kept the last frame's table and opaque list, and with them every object of that frame, alive after the
// scene had dropped them and the renderer had been disposed (the gate's churn check: a whole burst, 13,940 slots).
let _shifted = null, _shiftedOpaque = null;

function finishTable( t, ok, r, list, sortObjects, stamp, depth ) {

	if ( ok === false ) { _lists[ 0 ] = _lists[ 1 ] = _lists[ 2 ] = null; t.drop(); return r; } // memory full while giving stock's items rows
	if ( r === 1 && sortObjects === true ) markRows( t, list ); // the lists are still in push order
	_lists[ 0 ] = _lists[ 1 ] = _lists[ 2 ] = null;

	if ( r === 2 ) {

		t.len[ 0 ] = list.opaque.length; t.len[ 1 ] = list.transmissive.length; t.len[ 2 ] = list.transparent.length;
		t.perm = true;
		cullStats.permKernel ++;

	} else if ( sortObjects !== true ) {

		permFromRows( t, list );
		cullStats.permPush ++;

	} else {

		_pending = true; // the caller sorts next (the items carry their rows)

	}

	t.finish( stamp, depth );
	_shifted = new WeakRef( t ); _shiftedOpaque = new WeakRef( list.opaque );
	return r;

}

/** 3RS-HOOK (WebGLRenderList.sort wrapper): the list was sorted by three's code; its table's PERM follows. */
export function cullSorted( opaque, transmissive, transparent, custom ) {

	// F1: a sort function of the user's ran (the epoch does not count it): the held world matrices again, before the
	// shadow pass and the submit plan read the slab
	const ho = _heldOrd === null ? undefined : _heldOrd.deref(); _heldOrd = null;
	if ( custom === true && _pending === true && ho !== undefined && ho.cache.held > 0 ) { const n = _stale.length; ho.cache.held = heldCompare( ho.cache, ho ); cullStats.restale += _stale.length - n; }
	if ( custom === true ) shadowCode(); // and the geometries' and materials' facts, by those who read them (the shadow walk, the submit plan); also after a render inside the function, which took _pending
	if ( _pending === true && _shiftedOpaque.deref() === opaque ) { _shifted.deref().permFrom( opaque, transmissive, transparent ); cullStats.permSort ++; } // the list holds its table
	_pending = false;

}

/** 3RS-HOOK (WebGLRenderList.unshift wrapper): background.addToRenderList put an item at the front of a list. */
export function cullUnshifted( opaque, transmissive, transparent ) {

	const t = _shifted === null ? undefined : _shifted.deref();
	if ( t === undefined || _shiftedOpaque.deref() !== opaque || t.live !== true ) return;
	const len = t.len;
	const l = opaque.length === len[ 0 ] + 1 ? 0 : ( transmissive.length === len[ 1 ] + 1 ? 1 : ( transparent.length === len[ 2 ] + 1 ? 2 : - 1 ) );
	if ( l < 0 ) { t.drop(); return; }
	t.unshifted( l, ( l === 0 ? opaque : ( l === 1 ? transmissive : transparent ) )[ 0 ] );

}

// SCAFFOLD: remove when the draw organ lands (render items exist because renderObjects is still JS)
function fill( c, ord, t, camera, sortObjects, byRust, list, state, objects, frustum, projScreenMatrix, stamp, depth ) {

	objects = current( objects );
	const objs = ord.objs;
	const opaque = list.opaque, transmissive = list.transmissive, transparent = list.transparent;
	const nvis = t.n; // the kernel's rows
	const GEOS = c.geos, MATS = c.bmats;

	// three's own code runs inside this loop (objects.update, the stock path of an escape) and may allocate
	// slab memory, which replaces the arrays: they are fetched again whenever slab.generation has moved.
	// Giving stock-built items rows may move the table's columns: their indices are fetched again after that.
	let F64 = slab.F64, U32 = slab.U32, U8m = slab.U8, gen = slab.generation;
	let OPOS = t.OPOS, LF = t.LF, GO = t.GO, RO = t.RO, Z = t.Z, OID = t.OID, blk = t.block;
	// the kernel's order will be the lists' (byRust: no sort function of the user's; not a NaN key among its rows): it
	// has it already, unless stock code decides some position: then it sorts when those items have rows too (cull_sort)
	const sorted = byRust && U32[ P_U32 + 16 ] !== 0;

	if ( sorted && _pos.length < nvis ) _pos = new Uint32Array( Math.max( nvis, _pos.length * 2 ) );

	// items already in the lists (pushed before this pass: XR's depth-sensing mesh) get the first stock rows
	_stockN[ 0 ] = _stockN[ 1 ] = _stockN[ 2 ] = 0;
	const runs0 = _runs;
	let ok = account( t, list, NO_SLOT, 0, 0, 0, runs0 );
	if ( t.block !== blk ) { OPOS = t.OPOS; LF = t.LF; GO = t.GO; RO = t.RO; Z = t.Z; OID = t.OID; blk = t.block; }

	// one pass in traversal order, exactly the pushes stock makes: render items are created while
	// the objects are still hot in the cache; _pos remembers where each of the kernel's entries landed.
	// After each call into three's code: if it changed anything the kernel had read (user code fired from inside,
	// an attribute's onUpload for one), the kernel's verdicts for the objects after this one are void, and the
	// rest of the traversal is three's own, from here (resume). Those rows stop being items (LIST_NONE).

	// userEpoch moves when an upload callback of the user's is about to run in there.

	const w0 = writes, a0 = U8[ bANY ], ep0 = userEpoch;
	let x0 = slab.crossings;

	for ( let e = 0; e < nvis; e ++ ) {

		const k = U32[ OPOS + e ], lf = U8m[ LF + e ];

		if ( ( lf & FL_STOCKPOS ) !== 0 ) {

			cullStats.escapes ++; _fillAt = k;
			const o = objs[ k ];
			const b0 = opaque.length, b1 = transmissive.length, b2 = transparent.length;
			const bounds = ownTest( o ) || ownBounds( o ); // before the call: it computes them
			if ( bounds ) undoLods( k );
			projectStock( o, camera, F64[ GO + e ], sortObjects, list, state, objects, frustum, projScreenMatrix );
			if ( ok ) ok = account( t, list, k, b0, b1, b2, runs0 );
			const user = bounds || ownSkeleton( o ); // see below

			if ( user || writes !== w0 || slab.crossings !== x0 || U8[ bANY ] !== a0 || userEpoch !== ep0 ) {

				if ( ok ) noItems( t, e + 1, nvis );
				const c0 = opaque.length, c1 = transmissive.length, c2 = transparent.length;
				const r = resume( ord, runs0, user || writes !== w0 || U8[ bANY ] !== a0, k, o, camera, sortObjects, list, state, objects, frustum, projScreenMatrix );
				if ( ok ) ok = account( t, list, NO_SLOT, c0, c1, c2, runs0 );
				return finishTable( t, ok, r, list, sortObjects, stamp, depth );

			}

			if ( slab.generation !== gen ) { F64 = slab.F64; U32 = slab.U32; U8m = slab.U8; gen = slab.generation; }
			if ( t.block !== blk ) { OPOS = t.OPOS; LF = t.LF; GO = t.GO; RO = t.RO; Z = t.Z; OID = t.OID; blk = t.block; }

		} else {

			if ( ( lf & FL_UPDATE ) !== 0 ) {

				const o = objs[ k ]; _fillAt = k;
				const geometry = objects.update( o ); // a no-op for every later user of the same geometry

				// a skeleton's update is a kernel call too, not user code (unless it is the user's own)
				// and the user's own may change anything, the spheres already read included, without a trace
				let user = false;
				if ( ( lf & FL_KIND ) !== 0 && o.isSkinnedMesh === true ) { if ( ownSkeleton( o ) ) user = true; else if ( userEpoch === ep0 ) x0 = slab.crossings; }

				if ( user || writes !== w0 || slab.crossings !== x0 || U8[ bANY ] !== a0 || userEpoch !== ep0 ) {

					// what stock does after objects.update, then three's own code for the rest
					noItems( t, e, nvis );
					const b0 = opaque.length, b1 = transmissive.length, b2 = transparent.length;
					if ( ( lf & FL_SPRITE ) !== 0 ) finishSprite( o, geometry, camera, slab.F64[ t.GO + e ], slab.F64[ t.Z + e ], list );
					else finishStock( o, geometry, camera, slab.F64[ t.GO + e ], sortObjects, list, projScreenMatrix );
					if ( ok ) ok = account( t, list, k, b0, b1, b2, runs0 );
					const c0 = opaque.length, c1 = transmissive.length, c2 = transparent.length;
					const r = resume( ord, runs0, user || writes !== w0 || U8[ bANY ] !== a0, k, o, camera, sortObjects, list, state, objects, frustum, projScreenMatrix );
					if ( ok ) ok = account( t, list, NO_SLOT, c0, c1, c2, runs0 );
					return finishTable( t, ok, r, list, sortObjects, stamp, depth );

				}

				if ( slab.generation !== gen ) { F64 = slab.F64; U32 = slab.U32; U8m = slab.U8; gen = slab.generation; }

			}

			const cls = lf & LF_LIST;

			if ( cls !== LIST_NONE ) {

				// everything a render item holds is in the row or cached by position: the object is not touched
				if ( sorted ) _pos[ e ] = ( cls === 0 ? opaque : ( cls === 1 ? transmissive : transparent ) ).length;

				if ( ( lf & FL_KIND ) === 0 ) list.pushItem( U32[ OID + e ], objs[ k ], GEOS[ k ], MATS[ k ], F64[ GO + e ], F64[ RO + e ], F64[ Z + e ], cls, 0, null );
				else if ( ( lf & FL_SPRITE ) !== 0 ) { const o = objs[ k ]; list.pushItem( U32[ OID + e ], o, o.geometry, o.material, F64[ GO + e ], F64[ RO + e ], F64[ Z + e ], cls, 0, null ); } else {

					const geometry = GEOS[ k ], material = MATS[ k ], g = U32[ t.GROUP + e ];
					const group = g === NO_SLOT ? null : geometry.groups[ g ]; // - 1: a single material
					list.pushItem( U32[ OID + e ], objs[ k ], geometry, group === null ? material : material[ group.materialIndex ], F64[ GO + e ], F64[ RO + e ], F64[ Z + e ], cls, U8m[ t.VAR + e ], group );

				}

			}

		}

	}

	if ( sorted === false ) {

		// the caller sorts (custom sort function, NaN keys) or does not (sortObjects = false)
		if ( byRust ) cullStats.jsSorts ++;
		return finishTable( t, ok, 1, list, sortObjects, stamp, depth );

	}

	// put the lists in the kernel's order

	const tA = _prof ? performance.now() : 0;
	const l0 = opaque.length, l1 = transmissive.length, l2 = transparent.length;

	if ( U32[ P_U32 + 9 ] === 0 || t.n !== t.nk ) {

		// stock code decided some positions: the whole table is sorted now, its items included (a second crossing).
		// Without rows for them, or with a key the kernel cannot take, the lists (still in push order) go to three's sort.
		if ( ok === false || stockKeys( t ) === false ) { cullStats.jsSorts ++; return finishTable( t, ok, 1, list, sortObjects, stamp, depth ); }
		sortTable( t.n, l0, l1, l2 );

	}

	const PERM = t.PERM;
	arrange( opaque, PERM, l0, t );
	arrange( transmissive, PERM + l0, l1, t );
	arrange( transparent, PERM + l0 + l1, l2, t );

	if ( _prof ) cullStats.msArrange += performance.now() - tA;
	cullStats.kernelSorts ++;
	return finishTable( t, ok, 2, list, sortObjects, stamp, depth );

}

// the kernel sorts the whole table, the rows of stock's items included
function sortTable( n, l0, l1, l2 ) {

	const U = slab.U32;
	U[ P_U32 + 5 ] = n; U[ P_U32 + 6 ] = l0; U[ P_U32 + 7 ] = l1; U[ P_U32 + 8 ] = l2;
	U[ P_U32 + 12 ] = bKEYS; U[ P_U32 + 13 ] = keysCap;
	ex.cull_sort( bPARAMS );
	slab.crossings ++; cullStats.crossings ++; cullStats.fullSorts ++;

}

// What project.js needs of this module's state (live bindings, all read only).
export { P_U32 as cullParams, bANY as cullAny, writes as cullWrites, _runs as cullRuns, ensureKeys, stockKeys, sortTable, undoLods, ownTest, ownBounds };
/** The order position whose object three's code has in hand (undoLods). */
export function cullFillAt( k ) { _fillAt = k; }
/** The object at position k answers for itself: its scene is three's (derive). */
export function cullBlind( c, k ) { U8[ c.rec[ k ] + R_CF ] |= CF_SHADOW; }
// Is the object of record r one that WebGPURenderer's own code walks with all below it, in a run with these flags? (cull.rs)
function whole( r, run ) { const b = U8[ r + R_CF2 ]; return ( b & CF2_SUB ) !== 0 && ( U8[ r + R_KIND ] === K_GROUP ? ( b & CF2_MESH ) === 0 || ( run & R_CLIP ) === 0 : ( run & R_LOOP ) === 0 ); }
export function cullSub( c, k, run ) { return whole( c.rec[ k ], run ); }
/** Is it three's because it answers for a field itself? */
export function cullOwn( c, k ) { return ( U8[ c.rec[ k ] + R_CF ] & ( CF_SHADOW | CF_LAYERS ) ) !== 0; }

/**
 * A bundle's inside, from project.js's fill, after the scene's own rows are done with: the walk of [ k + 1, end ) of the order that render has synced,
 * nothing culled, into the table of the bundle's list, not sorted. `go`: the group order below it. Null: no memory.
 */
export function cullInside( c, ord, k, end, go, list, flags ) {

	let t = list[ kDrawItems ];
	if ( t === undefined ) t = list[ kDrawItems ] = new DrawItems( list );
	if ( t.begin() === false || t.reserve( Math.min( end - k, 256 ) ) === false ) return null;
	slab.F64[ ( bGOS >>> 3 ) + k ] = go;
	const U = slab.U32;
	U[ P_U32 + 1 ] = end; U[ P_U32 + 3 ] = ( U[ P_U32 + 3 ] & ~ R_SORT ) | flags;
	U[ P_U32 + 5 ] = 0; U[ P_U32 + 6 ] = 0; U[ P_U32 + 7 ] = 0; U[ P_U32 + 8 ] = 0;
	U[ P_U32 + 11 ] = t.h; U[ P_U32 + 14 ] = k + 1; U[ P_U32 + 15 ] = 0; U[ P_U32 + 20 ] = 0;

	for ( ; ; ) {

		ex.cull_run( bPARAMS );
		_runs ++; cullStats.crossings ++; slab.crossings ++;
		if ( slab.U32[ P_U32 + 15 ] === 0 ) break;
		t.kernelRows();
		if ( t.reserve( t.cap * 2 ) === false ) { t.drop(); return null; }
		cullStats.grows ++;

	}

	t.kernelRows();
	return t;

}

// Will stock's frustum test call a computeBoundingSphere of the user's? It may change the spheres and materials already read.
// three's own is the topmost definition in the prototype chain (BufferGeometry's; that of InstancedMesh, SkinnedMesh, BatchedMesh).
const boundsOK = new WeakMap();

// a frustum test of the user's: it may change a sphere, a material or a draw range without a trace
function ownTest( o ) { return ( o.isMesh || o.isLine || o.isPoints || o.isSprite ) && !! o.frustumCulled && o.intersectsFrustum[ kStock ] !== true; }

function ownBounds( o, s = o.boundingSphere !== undefined ? o : o.geometry ) {

	if ( s === undefined || s === null || s.boundingSphere !== null || typeof s.computeBoundingSphere !== 'function' ) return false;
	if ( hasOwn.call( s, 'computeBoundingSphere' ) ) return true;

	const proto = Object.getPrototypeOf( s );
	let own = boundsOK.get( proto );

	if ( own === undefined ) {

		let n = 0;
		for ( let p = proto; p !== null; p = Object.getPrototypeOf( p ) ) if ( hasOwn.call( p, 'computeBoundingSphere' ) ) n ++;
		own = n !== 1;
		boundsOK.set( proto, own );

	}

	return own;

}

// rows [ from, to ) of the kernel's stop being items: user code ran, the rest of the traversal is stock's
function noItems( t, from, to ) {

	const U8 = slab.U8, LF = t.LF;
	for ( let r = from; r < to; r ++ ) U8[ LF + r ] |= LIST_NONE;

}

// The sort scratch for all rows of the table, with the material ids of the rows stock code's items got (the kernel
// has no slot for those). False: a key the kernel's sort cannot reproduce (NaN: stock's comparator then gives an
// engine-defined order that depends on the input's), or no memory.
function stockKeys( t ) {

	const n = t.n, nk = t.nk, side = t.side;
	if ( ensureKeys( n ) === false ) return false;
	const at = ( bKEYS + 32 * n ) >>> 2, U32 = slab.U32;

	for ( let r = nk; r < n; r ++ ) {

		const it = side[ r ], id = it.material.id;
		if ( it.z !== it.z || it.renderOrder !== it.renderOrder || it.groupOrder !== it.groupOrder || id >>> 0 !== id ) return false;
		U32[ at + r ] = id;

	}

	return true;

}

let _pos = new Uint32Array( 1024 );
const _tmp = [];

// SCAFFOLD: remove when the draw organ lands
// the list's items into the order of its segment of PERM (rows): a kernel row's item is where fill pushed it
// (_pos), a stock row's is in the table's side array
function arrange( items, perm, l, t ) {

	const U32 = slab.U32, nk = t.nk, side = t.side;

	for ( let j = 0; j < l; j ++ ) _tmp[ j ] = items[ j ];

	for ( let j = 0; j < l; j ++ ) {

		const r = U32[ perm + j ];
		items[ j ] = r < nk ? _tmp[ _pos[ r ] ] : side[ r ];

	}

	for ( let j = 0; j < l; j ++ ) _tmp[ j ] = null;

}
