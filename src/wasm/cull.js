// 3rs organ "cull": the visibility pass of WebGLRenderer (projectObject) and the render-list sort,
// one wasm call per render (kernel: 3rs/kernel/src/cull.rs).
//
// The kernel walks a cached pre-order of the scene, reads visible / layers / frustumCulled / kind /
// world matrix / geometry sphere / material class from linear memory and returns the entries that
// survive, with z and groupOrder, plus the three lists in stock sort order. JS then does only the
// per-visible-object work that needs JS (objects.update, pushing render items) and runs three's own
// per-object code for every entry the kernel marks ESC.
//
// Switch: globalThis.__3RS = { off: [ 'cull' ] } (or off: true) is read on every render and sends the
// render down three's stock projectObject + sort. __3RS.prof = true splits the time into cullStats.ms*.
//
// Columns owned by this organ (contract §10), all allocated with slab.organAlloc():
//
//   per Object3D slot (MAX_NODES entries)
//   CF      u8   flags: 1 visible !== false, 2 frustumCulled truthy, 4 renderOrder is not a number,
//                8 object is in a cached order, 16 layers was reassigned
//                writes: Object3D accessors (visible, frustumCulled, renderOrder, layers), build   reads: kernel, glue
//   KIND    u8   0 none, 1 Group, 2 fast Mesh/Line/Points, 3 stock JS per object   writes: build   reads: kernel
//   LAY     i32  object.layers.mask (ToInt32)             writes: Layers view of the object      reads: kernel
//   RO      f64  object.renderOrder                       writes: Object3D accessor              reads: kernel
//   OID     u32  object.id                                writes: build                          reads: kernel (sort)
//   GEOM    u32  geometry slot of object.geometry, 0 = none   writes: Mesh/Line/Points accessor  reads: kernel
//   MAT     u32  material slot of object.material, 0 = none or an array   writes: accessor       reads: kernel
//
//   per BufferGeometry slot (MAX_NODES / 2 entries; a geometry that gets none sends its objects to stock JS)
//   GS      f64 x4  boundingSphere center xyz, radius     writes: per-render sync (distinct geometries of the scene)   reads: kernel
//   GST     u32     render stamp of the last sync         writes: sync                           reads: kernel
//   GSEEN   u32     render stamp of the last E_UPDATE     writes: kernel                         reads: kernel
//
//   per Material slot (MAX_NODES / 4 entries)
//   MID     u32  material.id                              writes: slot allocation                reads: kernel (sort)
//   MF      u8   1 visible, 2 transmission > 0, 4 transparent === true   writes: per-render sync   reads: kernel
//   MST     u32  render stamp of the last sync            writes: sync                           reads: kernel
//
//   per cached order position (arena, 3 x u32): slot, subtree end position, parent position   writes: build   reads: kernel
//   scratch / output, per position: GOS f64, VIS u32, VZ f64, VGO f64, SORTED u32, KEYS 52 bytes

import { kI, kForeign, kH, MAX_NODES, MEMORY, organAlloc, topologyVersion, bumpTopology, _kernel as ex } from './slab.js';
import { Layers } from '../core/Layers.js';
import { Vector4 } from '../math/Vector4.js';

export const kVisible = Symbol( '3rs_visible' );
export const kFrustumCulled = Symbol( '3rs_frustumCulled' );
export const kRenderOrder = Symbol( '3rs_renderOrder' );
export const kLayers = Symbol( '3rs_layers' );
export const kGeometry = Symbol( '3rs_geometry' );
export const kMaterial = Symbol( '3rs_material' );
const kMask = Symbol( '3rs_mask' );
const kGS = Symbol( '3rs_geometrySlot' );
const kMS = Symbol( '3rs_materialSlot' );
const kCull = Symbol( '3rs_cull' );
const kStock = Symbol( '3rs_stockFrustumTest' );

const N = MAX_NODES;
const NG = Math.max( 1024, N >> 1 );
const NM = Math.max( 1024, N >> 2 );

const U8 = new Uint8Array( MEMORY.buffer );
const U32 = new Uint32Array( MEMORY.buffer );
const I32 = new Int32Array( MEMORY.buffer );
const F64 = new Float64Array( MEMORY.buffer );

// byte offsets
const bCF = organAlloc( N ), bKIND = organAlloc( N ), bLAY = organAlloc( N * 4 ), bRO = organAlloc( N * 8 );
const bOID = organAlloc( N * 4 ), bGEOM = organAlloc( N * 4 ), bMAT = organAlloc( N * 4 );
const bGS = organAlloc( NG * 32 ), bGST = organAlloc( NG * 4 ), bGSEEN = organAlloc( NG * 4 );
const bMID = organAlloc( NM * 4 ), bMF = organAlloc( NM ), bMST = organAlloc( NM * 4 );
const bGOS = organAlloc( N * 8 ), bVIS = organAlloc( N * 4 ), bVZ = organAlloc( N * 8 ), bVGO = organAlloc( N * 8 );
const bSORTED = organAlloc( N * 4 ), bKEYS = ( organAlloc( N * 52 + 16 ) + 15 ) & ~ 15;
const ARENA_POS = N * 2;
const bORD = organAlloc( ARENA_POS * 12 );
const bPARAMS = organAlloc( 368 );
const bCOLS = organAlloc( 19 * 4 );

// typed-array indices
const CF = bCF, KIND = bKIND, LAY = bLAY >> 2, RO = bRO >> 3, OID = bOID >> 2, GEOM = bGEOM >> 2, MAT = bMAT >> 2;
const GS = bGS >> 3, GST = bGST >> 2, MID = bMID >> 2, MF = bMF, MST = bMST >> 2;
const VIS = bVIS >> 2, VZ = bVZ >> 3, VGO = bVGO >> 3, SORTED = bSORTED >> 2, ORD = bORD >> 2;
const P_F64 = bPARAMS >> 3, P_U32 = ( bPARAMS + 328 ) >> 2;

[ bCF, bKIND, bLAY, bRO, bOID, bGEOM, bMAT, bGS, bGST, bMID, bMF, bMST, bGOS, bVIS, bVZ, bVGO, bSORTED, bKEYS, bGSEEN ]
	.forEach( ( b, j ) => U32[ ( bCOLS >> 2 ) + j ] = b );
ex.cull_init( bCOLS );

const CF_VISIBLE = 1, CF_FRUSTUM = 2, CF_ODD = 4, CF_INORDER = 8, CF_LAYERS = 16;
const K_NONE = 0, K_GROUP = 1, K_FAST = 2, K_ESC = 3;
const E_ESC = 1 << 24, E_TRANSMISSIVE = 2 << 24, E_TRANSPARENT = 4 << 24, E_NOITEM = 8 << 24, E_UPDATE = 16 << 24, E_POS = 0xffffff;
const R_Z = 1, R_SORT = 2, R_REVERSED = 4;

if ( N > E_POS ) throw new Error( '3rs: cull supports at most 2^24 nodes' );

export const cullStats = { calls: 0, crossings: 0, builds: 0, collects: 0, stock: 0, escapes: 0, jsSorts: 0, kernelSorts: 0, msSync: 0, msKernel: 0, msJS: 0, msArrange: 0 };
let _prof = false;

// ---- Object3D state --------------------------------------------------------------------------

// called from the Object3D constructor, before any of the accessors below
export function cullInit( o ) {

	const i = o[ kI ];
	U8[ CF + i ] = 0;
	U8[ KIND + i ] = 0;
	U32[ GEOM + i ] = 0;
	U32[ MAT + i ] = 0;

}

export function setVisible( o, v ) {

	o[ kVisible ] = v;
	if ( v === false ) U8[ CF + o[ kI ] ] &= ~ CF_VISIBLE; else U8[ CF + o[ kI ] ] |= CF_VISIBLE;

}

export function setFrustumCulled( o, v ) {

	o[ kFrustumCulled ] = v;
	if ( v ) U8[ CF + o[ kI ] ] |= CF_FRUSTUM; else U8[ CF + o[ kI ] ] &= ~ CF_FRUSTUM;

}

export function setRenderOrder( o, v ) {

	o[ kRenderOrder ] = v;
	const i = o[ kI ];

	if ( typeof v === 'number' ) {

		F64[ RO + i ] = v;
		if ( ( U8[ CF + i ] & CF_ODD ) !== 0 ) { U8[ CF + i ] &= ~ CF_ODD; bumpTopology(); }

	} else {

		// stock subtracts whatever is there; such a scene takes the stock path
		if ( ( U8[ CF + i ] & CF_ODD ) === 0 ) { U8[ CF + i ] |= CF_ODD; bumpTopology(); }

	}

}

// object.layers of an Object3D: a Layers whose mask also lives in the LAY column
function SlabLayers( h ) {

	this[ kH ] = h;
	this[ kMask ] = 1;
	I32[ LAY + h.i ] = 1;

}

SlabLayers.prototype = Object.create( Layers.prototype, {
	constructor: { value: Layers, writable: true, configurable: true },
	mask: {
		get() { return this[ kMask ]; },
		set( v ) { this[ kMask ] = v; I32[ LAY + this[ kH ].i ] = v; }, // the store is ToInt32, as `&` in Layers.test
		enumerable: true
	}
} );

export function layersView( h ) { return new SlabLayers( h ); }

// object.layers = something else: the column no longer tracks it, the scene takes the stock path
export function setLayers( o, v ) {

	o[ kLayers ] = v;
	U8[ CF + o[ kI ] ] |= CF_LAYERS;
	bumpTopology();

}

// ---- geometry and material slots -------------------------------------------------------------

let bindVersion = 1;
let nextG = 1, nextM = 1; // slot 0 = none
const freeG = [], freeM = [];
const regG = new FinalizationRegistry( i => freeG.push( i ) );
const regM = new FinalizationRegistry( i => freeM.push( i ) );

function geometrySlot( g ) {

	if ( g === null || typeof g !== 'object' || g.isBufferGeometry !== true ) return 0;

	const h = g[ kGS ];
	if ( h !== undefined ) return h.i;

	let i;
	if ( freeG.length > 0 ) i = freeG.pop();
	else if ( nextG < NG ) i = nextG ++;
	else return 0; // table full: objects with this geometry take the stock path

	const handle = { i, epoch: 0 };

	try { g[ kGS ] = handle; } catch ( e ) { freeG.push( i ); return 0; } // frozen

	U32[ GST + i ] = 0;
	regG.register( handle, i );
	return i;

}

function materialSlot( m ) {

	if ( m === null || typeof m !== 'object' || m.isMaterial !== true ) return 0; // includes arrays

	const h = m[ kMS ];
	if ( h !== undefined ) return h.i;

	let i;
	if ( freeM.length > 0 ) i = freeM.pop();
	else if ( nextM < NM ) i = nextM ++;
	else return 0;

	const handle = { i, epoch: 0 };

	try { m[ kMS ] = handle; } catch ( e ) { freeM.push( i ); return 0; }

	U32[ MID + i ] = m.id;
	U32[ MST + i ] = 0;
	regM.register( handle, i );
	return i;

}

// Mesh / Line / Points: object.geometry and object.material are accessors that keep GEOM / MAT current

export function bindGeometry( o, g ) {

	o[ kGeometry ] = g;
	const i = o[ kI ];
	U32[ GEOM + i ] = geometrySlot( g );
	if ( ( U8[ CF + i ] & CF_INORDER ) !== 0 ) bindVersion ++;

}

export function bindMaterial( o, m ) {

	o[ kMaterial ] = m;
	const i = o[ kI ];
	U32[ MAT + i ] = materialSlot( m );
	if ( ( U8[ CF + i ] & CF_INORDER ) !== 0 ) bindVersion ++;

}

// three's own intersectsFrustum implementations (Mesh, Line, Points) are the ones the kernel reproduces
export function markStockFrustumTest( fn ) { fn[ kStock ] = true; }

// the accessors of Object3D.prototype; a class or an object that shadows one is left to stock
const SHADOWABLE = [ 'visible', 'frustumCulled', 'renderOrder', 'layers' ];
let accessors = null;
const protoOK = new Map();

export function registerObject3D( proto ) {

	accessors = SHADOWABLE.map( name => Object.getOwnPropertyDescriptor( proto, name ).get );

}

function checkProto( proto ) {

	let ok = true;

	for ( let j = 0; j < SHADOWABLE.length && ok; j ++ ) {

		let p = proto, d;
		while ( p !== null && ( d = Object.getOwnPropertyDescriptor( p, SHADOWABLE[ j ] ) ) === undefined ) p = Object.getPrototypeOf( p );
		ok = d !== undefined && d.get === accessors[ j ];

	}

	protoOK.set( proto, ok );
	return ok;

}

// ---- cached order ----------------------------------------------------------------------------

const OVERFLOW = {};
const hasOwn = Object.prototype.hasOwnProperty;
let arenaTop = 0, arenaGen = 0;
let _ptr, _n, _cap, _objs, _lods, _stock;

function walk( o, parentPos ) {

	if ( _n >= _cap ) throw OVERFLOW;

	const k = _n ++;
	const i = o[ kI ];
	const b = ORD + ( _ptr + k ) * 3;

	if ( i === undefined ) { _stock = true; return; } // not an Object3D

	U32[ b ] = i;
	U32[ b + 2 ] = parentPos;
	_objs[ k ] = o;

	// kind, in the order projectObject tests it
	let kind = K_NONE;

	if ( o.isGroup ) kind = K_GROUP;
	else if ( o.isLOD ) _lods.push( o );
	else if ( o.isLight || o.isSprite ) kind = K_ESC;
	else if ( o.isMesh || o.isLine || o.isPoints ) {

		kind = ( o[ kGeometry ] !== undefined && o[ kForeign ] === false && o.boundingSphere === undefined &&
			o.isInstancedMesh !== true && o.isSkinnedMesh !== true && o.intersectsFrustum[ kStock ] === true &&
			hasOwn.call( o, 'geometry' ) === false && hasOwn.call( o, 'material' ) === false ) ? K_FAST : K_ESC;

	}

	U8[ KIND + i ] = kind;
	U32[ OID + i ] = o.id;

	const cf = U8[ CF + i ];
	U8[ CF + i ] = cf | CF_INORDER;

	if ( ( cf & ( CF_ODD | CF_LAYERS ) ) !== 0 ) _stock = true;

	const proto = Object.getPrototypeOf( o );
	let ok = protoOK.get( proto );
	if ( ok === undefined ) ok = checkProto( proto );
	if ( ok === false || hasOwn.call( o, 'visible' ) || hasOwn.call( o, 'frustumCulled' ) || hasOwn.call( o, 'renderOrder' ) || hasOwn.call( o, 'layers' ) ) _stock = true;

	const children = o.children;
	for ( let c = 0, l = children.length; c < l; c ++ ) walk( children[ c ], k );

	U32[ b + 1 ] = _n;

}

function build( root ) {

	let c = root[ kCull ];
	const reuse = c !== undefined && c.gen === arenaGen;
	let ptr = reuse ? c.ptr : arenaTop;
	let cap = reuse ? c.cap : ARENA_POS - arenaTop;
	const objs = c !== undefined ? c.objs : [];
	const lods = [];

	for ( let attempt = 0; ; attempt ++ ) {

		_ptr = ptr; _n = 0; _cap = cap; _objs = objs; _lods = lods; _stock = false;

		try {

			walk( root, 0 );
			break;

		} catch ( e ) {

			if ( e !== OVERFLOW || attempt > 1 ) { _objs = _lods = null; throw e; }
			lods.length = 0;

			if ( ptr !== arenaTop ) { // the segment this root had is too small

				ptr = arenaTop; cap = ARENA_POS - arenaTop;

			} else { // arena full: drop every cached order

				arenaTop = 0; arenaGen ++;
				ptr = 0; cap = ARENA_POS;

			}

		}

	}

	const count = _n;
	objs.length = count;
	if ( ptr === arenaTop ) { arenaTop += count; cap = count; }

	c = root[ kCull ] = {
		version: topologyVersion(), gen: arenaGen, ptr, cap, count, objs,
		lods: lods.length > 0 ? lods : null,
		stock: _stock,
		children: root.children, childCount: root.children.length,
		bindVersion: 0, geoms: [], geomSlots: [], mats: [], matSlots: [],
		posGeometry: [], posMaterial: [] // object.geometry / object.material of the fast objects, by position
	};

	_objs = _lods = null;
	cullStats.builds ++;
	return c;

}

// the distinct geometries and materials bound to the fast objects of an order
let epoch = 0;

function collect( c ) {

	epoch ++;

	const objs = c.objs, geoms = c.geoms, geomSlots = c.geomSlots, mats = c.mats, matSlots = c.matSlots;
	const posGeometry = c.posGeometry, posMaterial = c.posMaterial;
	geoms.length = 0; geomSlots.length = 0; mats.length = 0; matSlots.length = 0;
	posGeometry.length = 0; posMaterial.length = 0;

	for ( let k = 0, l = c.count; k < l; k ++ ) {

		const o = objs[ k ];
		if ( U8[ KIND + o[ kI ] ] !== K_FAST ) { posGeometry.push( null ); posMaterial.push( null ); continue; }

		const g = o[ kGeometry ];
		posGeometry.push( g );
		posMaterial.push( o[ kMaterial ] );

		// a slot table that was full when the object was bound may have room now
		const i = o[ kI ];
		if ( U32[ GEOM + i ] === 0 ) U32[ GEOM + i ] = geometrySlot( g );
		if ( U32[ MAT + i ] === 0 ) U32[ MAT + i ] = materialSlot( o[ kMaterial ] );

		if ( g !== null && g !== undefined ) {

			const h = g[ kGS ];
			if ( h !== undefined && h.epoch !== epoch ) { h.epoch = epoch; geoms.push( g ); geomSlots.push( h.i ); }

		}

		const m = o[ kMaterial ];

		if ( m !== null && m !== undefined ) {

			const h = m[ kMS ];
			if ( h !== undefined && h.epoch !== epoch ) { h.epoch = epoch; mats.push( m ); matSlots.push( h.i ); }

		}

	}

	c.bindVersion = bindVersion;
	cullStats.collects ++;

}

// ---- per render ------------------------------------------------------------------------------

let stamp = 0;
const _v4 = new Vector4();

// three's projectObject for one object that has already passed the visible and layers tests
// (WebGLRenderer.js r187, verbatim apart from the names of the renderer's internals)
function projectStock( object, camera, groupOrder, sortObjects, list, state, objects, frustum, projScreenMatrix ) {

	if ( object.isLight ) {

		state.pushLight( object );

		if ( object.castShadow ) {

			state.pushShadow( object );

		}

	} else if ( object.isSprite ) {

		if ( ! object.frustumCulled || object.intersectsFrustum( frustum ) ) {

			if ( sortObjects ) {

				_v4.setFromMatrixPosition( object.matrixWorld )
					.applyMatrix4( projScreenMatrix );

			}

			const geometry = objects.update( object );
			const material = object.material;

			if ( material.visible ) {

				list.push( object, geometry, material, groupOrder, _v4.z, null, camera );

			}

		}

	} else if ( object.isMesh || object.isLine || object.isPoints ) {

		if ( ! object.frustumCulled || object.intersectsFrustum( frustum ) ) {

			const geometry = objects.update( object );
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
					.applyMatrix4( object.matrixWorld )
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

function reachable( o, root ) {

	for ( ; ; ) {

		if ( o.visible === false ) return false;
		if ( o === root ) return true;
		o = o.parent;
		if ( o === null ) return false;

	}

}

/**
 * The visibility pass and the sort for renderer.render( scene, camera ).
 *
 * Returns 0 if nothing was done (the caller runs stock projectObject and sort), 1 if the render
 * list is filled in traversal order (the caller runs the stock sort if sortObjects), 2 if the
 * render list is filled and already in stock sort order.
 */
export function cullProject( scene, camera, sortObjects, customSort, list, state, objects, frustum, projScreenMatrix ) {

	const cfg = globalThis.__3RS;
	if ( cfg !== undefined && ( cfg.off === true || ( Array.isArray( cfg.off ) && cfg.off.includes( 'cull' ) ) ) ) return 0;

	cullStats.calls ++;

	if ( scene[ kI ] === undefined ) { cullStats.stock ++; return 0; }

	let c = scene[ kCull ];

	if ( c === undefined || c.version !== topologyVersion() || c.gen !== arenaGen || c.children !== scene.children || c.childCount !== scene.children.length ) c = build( scene );

	if ( c.stock === true ) { cullStats.stock ++; return 0; }

	// LOD.update() only writes the visible flag of the LOD's levels; stock runs it when the walk
	// reaches the LOD, before it descends. Run them up front, parents before children.

	const lods = c.lods;

	if ( lods !== null ) {

		for ( let j = 0, l = lods.length; j < l; j ++ ) {

			const lod = lods[ j ];
			if ( reachable( lod, scene ) && lod.layers.test( camera.layers ) && lod.autoUpdate === true ) lod.update( camera );

		}

	}

	const prof = cfg !== undefined && cfg.prof === true; // __3RS.prof: split the phase time into cullStats.ms*
	_prof = prof;
	const t0 = prof ? performance.now() : 0;

	// spheres and material classes of the distinct geometries / materials in this scene

	if ( c.bindVersion !== bindVersion ) collect( c );

	stamp = ( stamp + 1 ) >>> 0;
	if ( stamp === 0 ) stamp = 1;

	const geoms = c.geoms, geomSlots = c.geomSlots;

	for ( let j = 0, l = geoms.length; j < l; j ++ ) {

		const s = geoms[ j ].boundingSphere;
		if ( s === null || s === undefined ) continue; // stays stale: stock computes it for the first object that needs it

		const gi = geomSlots[ j ], p = GS + gi * 4, center = s.center;
		F64[ p ] = center.x; F64[ p + 1 ] = center.y; F64[ p + 2 ] = center.z; F64[ p + 3 ] = s.radius;
		U32[ GST + gi ] = stamp;

	}

	const mats = c.mats, matSlots = c.matSlots;

	for ( let j = 0, l = mats.length; j < l; j ++ ) {

		const m = mats[ j ], mi = matSlots[ j ];
		U8[ MF + mi ] = ( m.visible ? 1 : 0 ) | ( m.transmission > 0.0 ? 2 : ( m.transparent === true ? 4 : 0 ) );
		U32[ MST + mi ] = stamp;

	}

	// parameters

	const planes = frustum.planes;

	for ( let j = 0; j < 6; j ++ ) {

		const plane = planes[ j ], n = plane.normal, p = P_F64 + j * 4;
		F64[ p ] = n.x; F64[ p + 1 ] = n.y; F64[ p + 2 ] = n.z; F64[ p + 3 ] = plane.constant;

	}

	const pe = projScreenMatrix.elements;
	for ( let j = 0; j < 16; j ++ ) F64[ P_F64 + 24 + j ] = pe[ j ];
	F64[ P_F64 + 40 ] = 0; // groupOrder at the root

	const byRust = sortObjects === true && customSort === false;

	U32[ P_U32 ] = bORD + c.ptr * 12;
	U32[ P_U32 + 1 ] = c.count;
	I32[ P_U32 + 2 ] = camera.layers.mask;
	U32[ P_U32 + 3 ] = ( sortObjects ? R_Z : 0 ) | ( byRust ? R_SORT : 0 ) | ( camera.reversedDepth === true ? R_REVERSED : 0 );
	U32[ P_U32 + 4 ] = stamp;

	c.stamp = stamp; c.scene = scene; _last = c; // SCAFFOLD: remove at fusion (shadow organ)

	const t1 = prof ? performance.now() : 0;
	ex.cull_run( bPARAMS );
	cullStats.crossings ++;
	const t2 = prof ? performance.now() : 0;

	const nvis = U32[ P_U32 + 5 ];
	const r = fill( c, nvis, camera, sortObjects, byRust, list, state, objects, frustum, projScreenMatrix );

	if ( prof ) { cullStats.msSync += t1 - t0; cullStats.msKernel += t2 - t1; cullStats.msJS += performance.now() - t2; }
	return r;

}

// SCAFFOLD: remove at fusion. What the shadow organ (src/wasm/shadow.js) shares with this one: the
// order, object and binding caches of the scene cullProject last ran on (with the stamp its geometry
// spheres were synced at), and the offsets of the columns it reads.
let _last = null;

export const cullShared = { bORD, bVIS, ORD, VIS, kStock };

// the cache of the last cullProject that reached the kernel, once
export function cullTake() {

	const c = _last;
	_last = null;
	return c;

}

// true while that cache still describes the scene
export function cullValid( c, scene ) {

	return c.scene === scene && scene[ kCull ] === c && c.version === topologyVersion() && c.gen === arenaGen &&
		c.children === scene.children && c.childCount === scene.children.length && c.bindVersion === bindVersion;

}

// SCAFFOLD: remove when the draw organ lands (render items exist because renderObjects is still JS)
function fill( c, nvis, camera, sortObjects, byRust, list, state, objects, frustum, projScreenMatrix ) {

	const objs = c.objs, posGeometry = c.posGeometry, posMaterial = c.posMaterial;
	const opaque = list.opaque, transmissive = list.transmissive, transparent = list.transparent;
	const sorted = U32[ P_U32 + 9 ] !== 0;
	const reversed = camera.reversedDepth === true; // as WebGLRenderList.push: the projected z is inverted
	const ord = ORD + c.ptr * 3;

	if ( sorted && _pos.length < nvis ) _pos = new Uint32Array( Math.max( nvis, _pos.length * 2 ) );

	// one pass in traversal order, exactly the pushes stock makes: render items are created while
	// the objects are still hot in the cache; _pos remembers where each of the kernel's entries landed

	for ( let e = 0; e < nvis; e ++ ) {

		const v = U32[ VIS + e ];
		const k = v & E_POS;

		if ( ( v & E_ESC ) !== 0 ) {

			cullStats.escapes ++;
			projectStock( objs[ k ], camera, F64[ VGO + e ], sortObjects, list, state, objects, frustum, projScreenMatrix );

		} else {

			if ( ( v & E_UPDATE ) !== 0 ) objects.update( objs[ k ] ); // a no-op for every later user of the same geometry

			if ( ( v & E_NOITEM ) === 0 ) {

				// everything a render item holds is in the columns or cached by position: the object is not touched
				const cls = ( v & E_TRANSMISSIVE ) !== 0 ? 1 : ( ( v & E_TRANSPARENT ) !== 0 ? 2 : 0 );
				const slot = U32[ ord + k * 3 ];
				const z = F64[ VZ + e ];
				if ( sorted ) _pos[ e ] = ( cls === 0 ? opaque : ( cls === 1 ? transmissive : transparent ) ).length;
				list.pushItem( U32[ OID + slot ], objs[ k ], posGeometry[ k ], posMaterial[ k ], F64[ VGO + e ], F64[ RO + slot ], reversed ? - z : z, cls );

			}

		}

	}

	if ( sorted === false ) {

		// the caller sorts (custom sort function, NaN keys) or does not (sortObjects = false)
		if ( byRust ) cullStats.jsSorts ++;
		return 1;

	}

	// put the kernel's entries in the kernel's order; items pushed by stock code follow them and,
	// if there are any, the stock sort merges them in (its input is one long sorted run and a tail)

	const tA = _prof ? performance.now() : 0;
	const nOpaque = U32[ P_U32 + 6 ], nTransmissive = U32[ P_U32 + 7 ], nTransparent = U32[ P_U32 + 8 ];
	const a = arrange( opaque, SORTED, nOpaque );
	const b = arrange( transmissive, SORTED + nOpaque, nTransmissive );
	const d = arrange( transparent, SORTED + nOpaque + nTransmissive, nTransparent );

	if ( _prof ) cullStats.msArrange += performance.now() - tA;
	if ( a || b || d ) { cullStats.jsSorts ++; return 1; }
	cullStats.kernelSorts ++;
	return 2;

}

let _pos = new Uint32Array( 1024 );
const _tmp = [];

// SCAFFOLD: remove when the draw organ lands
// items[ 0 .. m ) become the kernel's m entries in sorted order, the rest keep their relative order
// after them; returns true if there is a rest
function arrange( items, sorted, m ) {

	const l = items.length;

	if ( m === 0 ) return l > 1;

	for ( let j = 0; j < l; j ++ ) _tmp[ j ] = items[ j ];

	for ( let j = 0; j < m; j ++ ) {

		const p = _pos[ U32[ sorted + j ] ];
		items[ j ] = _tmp[ p ];
		_tmp[ p ] = null;

	}

	if ( l === m ) return false;

	let w = m;

	for ( let j = 0; j < l; j ++ ) {

		const item = _tmp[ j ];
		if ( item !== null ) { items[ w ++ ] = item; _tmp[ j ] = null; }

	}

	return true;

}
