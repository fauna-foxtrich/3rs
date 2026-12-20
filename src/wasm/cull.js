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
// State owned by this organ (contract §10). Nothing is sized by MAX_NODES.
//
//   seam column "cull", 32 bytes per Object3D slot (zeroed by the seam when a slot is recycled):
//     +0  f64 RO    object.renderOrder                      writes: Object3D accessor            reads: kernel
//     +8  i32 LAY   object.layers.mask (ToInt32)            writes: Layers view of the object    reads: kernel
//     +12 u32 OID   object.id                               writes: build                        reads: kernel (sort)
//     +16 u32 GEOM  address of the geometry's record, 0 = none      writes: Mesh/Line/Points accessor   reads: kernel
//     +20 u32 MAT   address of the material's record, 0 = none or an array   writes: accessor    reads: kernel
//     +24 u8  CF    1 visible !== false, 2 frustumCulled truthy, 4 renderOrder is not a number, 8 object is in
//                   a cached order, 16 layers was reassigned, 32 (one render) the world Matrix4 user code holds
//                   differs from the slab            writes: Object3D accessors, build, per-render check   reads: kernel, glue
//     +25 u8  KIND  0 none, 1 Group, 2 fast Mesh/Line/Points, 3 stock JS per object   writes: build   reads: kernel
//
//   per BufferGeometry, slab.mallocFor( handle, 40 ): f64 x4 boundingSphere center xyz + radius, u32 render stamp
//     of the last sync (writes: per-render sync), u32 render stamp of the last E_UPDATE (writes: kernel)
//   per Material, slab.mallocFor( handle, 16 ): u32 material.id, u32 render stamp of the last sync, u8 flags
//     1 visible, 2 transmission > 0, 4 transparent === true (writes: per-render sync)
//   per cached order, slab.mallocFor: 3 x u32 per position: slot, subtree end position, parent position
//   one scratch / output block, slab.malloc, 84 bytes per position of the largest order seen:
//     GOS f64, VIS u32, VZ f64, VGO f64, SORTED u32, KEYS 52 bytes
//
// World matrices are read from the slab by the kernel ( crate::world( slot ) ). An object whose world Matrix4
// was handed to user code may have been written by hand since the seam last looked; those are compared with
// the slab before each call, and one that differs is decided by stock JS for that render.

import { kI, kF, kSlot, kForeign, kMatrixWorld, XF_WORLD, MEM_U8 as U8, MEM_F64, MEM_I32, MEM_U32, HANDED_WORLD, slab, organOff, worldOf, topologyVersion, treeChanged } from './slab.js';
import { Layers } from '../core/Layers.js';
import { Vector4 } from '../math/Vector4.js';

export const kVisible = Symbol( '3rs_visible' );
export const kFrustumCulled = Symbol( '3rs_frustumCulled' );
export const kRenderOrder = Symbol( '3rs_renderOrder' );
export const kLayers = Symbol( '3rs_layers' );
export const kGeometry = Symbol( '3rs_geometry' );
export const kMaterial = Symbol( '3rs_material' );
const kC = Symbol( '3rs_cullRecord' ); // byte address of the object's record in the "cull" column
const kMask = Symbol( '3rs_mask' );
const kP = Symbol( '3rs_maskIndex' );
const kHandle = Symbol( '3rs_slotHandle' );
const kGS = Symbol( '3rs_geometryRecord' );
const kMS = Symbol( '3rs_materialRecord' );
const kCull = Symbol( '3rs_cull' );
const kStock = Symbol( '3rs_stockFrustumTest' );

const ex = slab.kernel; // null if the kernel could not be instantiated: no object has a slot, everything is stock
const COL = ex !== null ? slab.addColumn( 'cull', Uint8Array, 32 ) : null;
const R_LAY = 8, R_OID = 12, R_GEOM = 16, R_MAT = 20, R_CF = 24, R_KIND = 25;

const bPARAMS = ex !== null ? slab.alloc( 400 ) : 0;
const P_F64 = bPARAMS >>> 3, P_U32 = ( bPARAMS + 328 ) >>> 2;

if ( ex !== null ) ex.cull_init( COL.id );

const CF_VISIBLE = 1, CF_FRUSTUM = 2, CF_ODD = 4, CF_INORDER = 8, CF_LAYERS = 16, CF_STALE = 32;
const K_NONE = 0, K_GROUP = 1, K_FAST = 2, K_ESC = 3;
const E_ESC = 1 << 24, E_TRANSMISSIVE = 2 << 24, E_TRANSPARENT = 4 << 24, E_NOITEM = 8 << 24, E_UPDATE = 16 << 24, E_POS = 0xffffff;
const R_Z = 1, R_SORT = 2, R_REVERSED = 4;

export const cullStats = { calls: 0, crossings: 0, builds: 0, collects: 0, stock: 0, escapes: 0, stale: 0, jsSorts: 0, kernelSorts: 0, msSync: 0, msKernel: 0, msJS: 0, msArrange: 0 };
let _prof = false;

// ---- Object3D state --------------------------------------------------------------------------

// an object without a slot (matrix organ off) gets the plain own property stock has
const _ownProp = { value: undefined, writable: true, enumerable: true, configurable: true };

function own( o, name, v ) {

	_ownProp.value = v;
	Object.defineProperty( o, name, _ownProp );
	_ownProp.value = undefined;

}

// called from the Object3D constructor of a slab-backed object, before any of the accessors below
export function cullInit( o, slot ) {

	o[ kC ] = COL.ptr( slot.i ); // constant for the life of the slot; the record is zero

}

export function setVisible( o, v ) {

	const p = o[ kC ];
	if ( p === undefined ) { own( o, 'visible', v ); return; }
	o[ kVisible ] = v;
	if ( v === false ) U8[ p + R_CF ] &= ~ CF_VISIBLE; else U8[ p + R_CF ] |= CF_VISIBLE;

}

export function setFrustumCulled( o, v ) {

	const p = o[ kC ];
	if ( p === undefined ) { own( o, 'frustumCulled', v ); return; }
	o[ kFrustumCulled ] = v;
	if ( v ) U8[ p + R_CF ] |= CF_FRUSTUM; else U8[ p + R_CF ] &= ~ CF_FRUSTUM;

}

export function setRenderOrder( o, v ) {

	const p = o[ kC ];
	if ( p === undefined ) { own( o, 'renderOrder', v ); return; }
	o[ kRenderOrder ] = v;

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
		set( v ) { this[ kMask ] = v; MEM_I32[ this[ kP ] ] = v; }, // the store is ToInt32, as `&` in Layers.test
		enumerable: true
	}
} );

export function layersView( o ) { return new SlabLayers( o ); }

// object.layers = something else: the record no longer tracks it, the scene takes the stock path
export function setLayers( o, v ) {

	const p = o[ kC ];
	if ( p === undefined ) { own( o, 'layers', v ); return; }
	o[ kLayers ] = v;
	U8[ p + R_CF ] |= CF_LAYERS;
	treeChanged( o );

}

// ---- geometry and material records -----------------------------------------------------------

let bindVersion = 1;

// a block that is given back when `owner` is collected; 0 if the memory is full (the caller takes the stock path)
function record( owner, bytes ) {

	try {

		return slab.mallocFor( owner, bytes );

	} catch ( e ) {

		if ( e instanceof slab.OutOfMemory ) return 0;
		throw e;

	}

}

// address of the geometry's record, 0 if it cannot have one (its objects take the stock path)
function geometryRecord( g ) {

	if ( g === null || typeof g !== 'object' || g.isBufferGeometry !== true ) return 0;

	let h = g[ kGS ];

	if ( h === undefined ) {

		h = { p: 0, epoch: 0 };
		try { g[ kGS ] = h; } catch ( e ) { return 0; } // frozen
		if ( g[ kGS ] !== h ) return 0;
		h.p = record( h, 40 ); // zeroed: stamp 0 is never current

	}

	return h.p;

}

function materialRecord( m ) {

	if ( m === null || typeof m !== 'object' || m.isMaterial !== true ) return 0; // includes arrays

	let h = m[ kMS ];

	if ( h === undefined ) {

		h = { p: 0, epoch: 0 };
		try { m[ kMS ] = h; } catch ( e ) { return 0; }
		if ( m[ kMS ] !== h ) return 0;
		const p = record( h, 16 );
		h.p = p;
		if ( p !== 0 ) MEM_U32[ p >>> 2 ] = m.id;

	}

	return h.p;

}

// Mesh / Line / Points: object.geometry and object.material are accessors that keep GEOM / MAT current

export function bindGeometry( o, g ) {

	const p = o[ kC ];
	if ( p === undefined ) { own( o, 'geometry', g ); return; }
	o[ kGeometry ] = g;
	const r = geometryRecord( g ); // may grow the memory: fetch the array after it
	MEM_U32[ ( p + R_GEOM ) >>> 2 ] = r;
	if ( ( U8[ p + R_CF ] & CF_INORDER ) !== 0 ) bindVersion ++;

}

export function bindMaterial( o, m ) {

	const p = o[ kC ];
	if ( p === undefined ) { own( o, 'material', m ); return; }
	o[ kMaterial ] = m;
	const r = materialRecord( m );
	MEM_U32[ ( p + R_MAT ) >>> 2 ] = r;
	if ( ( U8[ p + R_CF ] & CF_INORDER ) !== 0 ) bindVersion ++;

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
// Built in JS memory, then copied into a block of its own. Per position the cache also keeps, on the JS
// side, the object, the address of its record and (fast objects) the address of its seam flags.

const hasOwn = Object.prototype.hasOwnProperty;
let _ord = new Uint32Array( 3 << 10 ), _rec = new Uint32Array( 1 << 10 );
let _n, _objs, _lods, _stock, _fastPos, _fastFlags, _U32;

function walk( o, parentPos ) {

	const p = o[ kC ];

	if ( p === undefined ) { _stock = true; return; } // a stock object (born with the matrix organ off), or not an Object3D

	const k = _n ++;

	if ( k === _rec.length ) {

		const ord = new Uint32Array( _ord.length * 2 ), rec = new Uint32Array( _rec.length * 2 );
		ord.set( _ord ); rec.set( _rec );
		_ord = ord; _rec = rec;

	}

	_U32[ ( p + R_OID ) >>> 2 ] = o.id;
	_ord[ k * 3 ] = o[ kI ];
	_ord[ k * 3 + 2 ] = parentPos;
	_rec[ k ] = p;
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

		if ( kind === K_FAST ) {

			_fastPos.push( k ); _fastFlags.push( o[ kF ] ); // the flags address: for the per-render check of handed-out world matrices

		}

	}

	const cf = U8[ p + R_CF ];
	U8[ p + R_KIND ] = kind;
	U8[ p + R_CF ] = cf | CF_INORDER;

	if ( ( cf & ( CF_ODD | CF_LAYERS ) ) !== 0 ) _stock = true;

	const proto = Object.getPrototypeOf( o );
	let ok = protoOK.get( proto );
	if ( ok === undefined ) ok = checkProto( proto );
	if ( ok === false || hasOwn.call( o, 'visible' ) || hasOwn.call( o, 'frustumCulled' ) || hasOwn.call( o, 'renderOrder' ) || hasOwn.call( o, 'layers' ) ) _stock = true;

	const children = o.children;
	for ( let c = 0, l = children.length; c < l; c ++ ) walk( children[ c ], k );

	_ord[ k * 3 + 1 ] = _n;

}

function build( root ) {

	let c = root[ kCull ];

	if ( c === undefined ) {

		c = root[ kCull ] = {
			version: 0, ptr: 0, cap: 0, token: null, count: 0, objs: [], rec: null, lods: null, stock: false,
			children: null, childCount: 0, fastPos: [], fastFlags: [], fastE: null, fastB: null, stale: [],
			bindVersion: 0, geoms: [], geomRecs: [], mats: [], matRecs: [],
			posGeometry: [], posMaterial: [] // object.geometry / object.material of the fast objects, by position
		};

	}

	const lods = [];
	c.fastPos.length = 0; c.fastFlags.length = 0; c.fastE = c.fastB = null;
	_n = 0; _objs = c.objs; _lods = lods; _stock = false; _fastPos = c.fastPos; _fastFlags = c.fastFlags; _U32 = slab.U32;

	try {

		walk( root, 0 );

	} finally {

		_objs = _lods = _fastPos = _fastFlags = _U32 = null;

	}

	const count = _n;
	c.objs.length = count;

	if ( count > c.cap ) {

		// a block of its own, given back when its token is collected (with the root, or after the next larger build)
		c.token = {};
		c.cap = count + ( count >> 3 );
		c.ptr = record( c.token, c.cap * 12 );
		if ( c.ptr === 0 ) { c.cap = 0; _stock = true; } // memory full: this scene is rendered by stock code

	}

	if ( c.ptr !== 0 ) MEM_U32.set( _ord.subarray( 0, count * 3 ), c.ptr >>> 2 );
	c.rec = _rec.slice( 0, count );

	c.version = topologyVersion();
	c.count = count;
	c.lods = lods.length > 0 ? lods : null;
	c.stock = _stock;
	c.children = root.children; c.childCount = root.children.length;
	c.bindVersion = 0;

	cullStats.builds ++;
	return c;

}

// the distinct geometries and materials bound to the fast objects of an order
let epoch = 0;

function collect( c ) {

	epoch ++;

	const objs = c.objs, geoms = c.geoms, geomRecs = c.geomRecs, mats = c.mats, matRecs = c.matRecs;
	const posGeometry = c.posGeometry, posMaterial = c.posMaterial, fastPos = c.fastPos;
	geoms.length = 0; geomRecs.length = 0; mats.length = 0; matRecs.length = 0;
	posGeometry.length = 0; posMaterial.length = 0;

	for ( let k = 0, j = 0, l = c.count; k < l; k ++ ) {

		if ( fastPos[ j ] !== k ) { posGeometry.push( null ); posMaterial.push( null ); continue; }

		j ++;
		const o = objs[ k ];
		const g = o[ kGeometry ], m = o[ kMaterial ];
		posGeometry.push( g );
		posMaterial.push( m );

		if ( g !== null && g !== undefined ) {

			const h = g[ kGS ];
			if ( h !== undefined && h.p !== 0 && h.epoch !== epoch ) { h.epoch = epoch; geoms.push( g ); geomRecs.push( h.p ); }

		}

		if ( m !== null && m !== undefined ) {

			const h = m[ kMS ];
			if ( h !== undefined && h.p !== 0 && h.epoch !== epoch ) { h.epoch = epoch; mats.push( m ); matRecs.push( h.p ); }

		}

	}

	c.bindVersion = bindVersion;
	cullStats.collects ++;

}

// one block for the kernel's scratch and output, sized for the largest order seen
let scratchCap = 0, bScratch = 0;
let bGOS = 0, bVIS = 0, bVZ = 0, bVGO = 0, bSORTED = 0, bKEYS = 0;
let VIS = 0, VZ = 0, VGO = 0, SORTED = 0;

function ensureScratch( count ) {

	if ( count <= scratchCap ) return true;

	if ( bScratch !== 0 ) slab.free( bScratch );
	const n = Math.max( count, 1024, scratchCap + ( scratchCap >> 1 ) );
	bScratch = slab.tryMalloc( n * 84 + 16 );
	if ( bScratch === 0 ) { scratchCap = 0; return false; } // memory full
	scratchCap = n;
	bKEYS = ( ( bScratch + 15 ) & ~ 15 ) >>> 0; // 52 n, rounded up to 8 below
	bGOS = bKEYS + ( ( n * 52 + 7 ) & ~ 7 );
	bVZ = bGOS + n * 8;
	bVGO = bVZ + n * 8;
	bVIS = bVGO + n * 8;
	bSORTED = bVIS + n * 4;
	VIS = bVIS >>> 2; VZ = bVZ >>> 3; VGO = bVGO >>> 3; SORTED = bSORTED >>> 2;
	return true;

}

// ---- per render ------------------------------------------------------------------------------

let stamp = 0;
const _v4 = /*@__PURE__*/ new Vector4();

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
export function cullProject( scene, camera, sortObjects, customSort, list, state, objects, frustum, projScreenMatrix, frame ) {

	if ( organOff( 'cull' ) ) return 0;

	cullStats.calls ++;

	if ( scene[ kC ] === undefined ) { cullStats.stock ++; return 0; }

	let c = scene[ kCull ];

	if ( c === undefined || c.version !== topologyVersion() || c.children !== scene.children || c.childCount !== scene.children.length ) c = build( scene );

	if ( c.stock === true || ensureScratch( c.count ) === false ) { cullStats.stock ++; return 0; }

	// LOD.update() only writes the visible flag of the LOD's levels; stock runs it when the walk
	// reaches the LOD, before it descends. Run them up front, parents before children.

	const lods = c.lods;

	if ( lods !== null ) {

		for ( let j = 0, l = lods.length; j < l; j ++ ) {

			const lod = lods[ j ];
			if ( reachable( lod, scene ) && lod.layers.test( camera.layers ) && lod.autoUpdate === true ) lod.update( camera );

		}

	}

	const cfg = globalThis.__3RS;
	const prof = cfg !== undefined && cfg !== null && cfg.prof === true; // __3RS.prof: split the phase time into cullStats.ms*
	_prof = prof;
	const t0 = prof ? performance.now() : 0;

	if ( c.bindVersion !== bindVersion ) collect( c );

	// nothing below allocates until the kernel has returned: the arrays stay valid
	const F64 = slab.F64, U32 = slab.U32, I32 = slab.I32;

	// World matrices user code holds (obj.matrixWorld was read): the seam brings Matrix4 and slab together on
	// each of its passes, but the Matrix4 may have been written since (from scene.onBeforeRender, from an
	// updateMatrixWorld override, or with scene.matrixWorldAutoUpdate off). One that differs from the slab is
	// left to stock for this render. ( !== : a NaN counts as different, -0 as equal to +0, as in the seam. )

	const fastFlags = c.fastFlags, stale = c.stale;
	let fastE = c.fastE, fastB = c.fastB;

	for ( let j = 0, l = fastFlags.length; j < l; j ++ ) {

		if ( ( U8[ fastFlags[ j ] + 1 ] & HANDED_WORLD ) === 0 ) continue; // the byte isHandedOut() reads, by cached address

		// the object's Matrix4 elements and where its world matrix is in the slab, remembered once seen
		// (reading the symbol does not hand the matrix out)
		if ( fastE === null ) { fastE = c.fastE = new Array( l ).fill( null ); fastB = c.fastB = new Uint32Array( l ); }

		let e = fastE[ j ];

		if ( e === null ) {

			const o = c.objs[ c.fastPos[ j ] ];
			e = fastE[ j ] = o[ kMatrixWorld ].elements;
			fastB[ j ] = o[ kSlot ].x + XF_WORLD;

		}

		const b = fastB[ j ];

		if ( e[ 12 ] !== F64[ b + 12 ] || e[ 13 ] !== F64[ b + 13 ] || e[ 14 ] !== F64[ b + 14 ] || e[ 0 ] !== F64[ b ] ||
			e[ 1 ] !== F64[ b + 1 ] || e[ 2 ] !== F64[ b + 2 ] || e[ 3 ] !== F64[ b + 3 ] || e[ 4 ] !== F64[ b + 4 ] ||
			e[ 5 ] !== F64[ b + 5 ] || e[ 6 ] !== F64[ b + 6 ] || e[ 7 ] !== F64[ b + 7 ] || e[ 8 ] !== F64[ b + 8 ] ||
			e[ 9 ] !== F64[ b + 9 ] || e[ 10 ] !== F64[ b + 10 ] || e[ 11 ] !== F64[ b + 11 ] || e[ 15 ] !== F64[ b + 15 ] ) {

			const k = c.fastPos[ j ];
			U8[ c.rec[ k ] + R_CF ] |= CF_STALE;
			stale.push( k );

		}

	}

	// spheres and material classes of the distinct geometries / materials in this scene

	stamp = ( stamp + 1 ) >>> 0;
	if ( stamp === 0 ) stamp = 1;

	const geoms = c.geoms, geomRecs = c.geomRecs;

	for ( let j = 0, l = geoms.length; j < l; j ++ ) {

		const s = geoms[ j ].boundingSphere;
		if ( s === null || s === undefined ) continue; // stays stale: stock computes it for the first object that needs it

		const g = geomRecs[ j ], p = g >>> 3, center = s.center;
		F64[ p ] = center.x; F64[ p + 1 ] = center.y; F64[ p + 2 ] = center.z; F64[ p + 3 ] = s.radius;
		U32[ ( g + 32 ) >>> 2 ] = stamp;

	}

	const mats = c.mats, matRecs = c.matRecs;

	for ( let j = 0, l = mats.length; j < l; j ++ ) {

		const m = mats[ j ], r = matRecs[ j ];
		U8[ r + 8 ] = ( m.visible ? 1 : 0 ) | ( m.transmission > 0.0 ? 2 : ( m.transparent === true ? 4 : 0 ) );
		U32[ ( r + 4 ) >>> 2 ] = stamp;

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

	U32[ P_U32 ] = c.ptr;
	U32[ P_U32 + 1 ] = c.count;
	I32[ P_U32 + 2 ] = camera.layers.mask;
	U32[ P_U32 + 3 ] = ( sortObjects ? R_Z : 0 ) | ( byRust ? R_SORT : 0 ) | ( camera.reversedDepth === true ? R_REVERSED : 0 );
	U32[ P_U32 + 4 ] = stamp;
	U32[ P_U32 + 10 ] = bGOS; U32[ P_U32 + 11 ] = bVIS; U32[ P_U32 + 12 ] = bVZ; U32[ P_U32 + 13 ] = bVGO;
	U32[ P_U32 + 14 ] = bSORTED; U32[ P_U32 + 15 ] = bKEYS;

	// SCAFFOLD: remove at fusion (the handover to the shadow organ, see cullLast)
	c.stamp = stamp; c.scene = scene; c.objects = objects; c.frame = frame; c.lastStale = stale.length > 0 ? stale.slice() : null; _last = c;

	const t1 = prof ? performance.now() : 0;
	ex.cull_run( bPARAMS );
	cullStats.crossings ++;
	slab.crossings ++;
	const t2 = prof ? performance.now() : 0;

	if ( stale.length > 0 ) {

		cullStats.stale += stale.length;
		for ( let j = 0, l = stale.length; j < l; j ++ ) U8[ c.rec[ stale[ j ] ] + R_CF ] &= ~ CF_STALE;
		stale.length = 0;

	}

	const nvis = U32[ P_U32 + 5 ];
	const r = fill( c, nvis, camera, sortObjects, byRust, list, state, objects, frustum, projScreenMatrix );

	if ( prof ) { cullStats.msSync += t1 - t0; cullStats.msKernel += t2 - t1; cullStats.msJS += performance.now() - t2; }
	return r;

}

// SCAFFOLD: remove at fusion. What the shadow organ (src/wasm/shadow.js) shares with this one: the cache of
// the scene cullProject last took to the kernel (order block, objects, bindings, the stamp its geometry
// spheres were synced at, the fast objects found stale), stamped with the renderer and its frame number so
// that a later render cannot take it for its own; and the few internals it reads.
let _last = null;

export const cullShared = { kStock, R_CF, CF_STALE, vis: () => bVIS };

export function cullLast() { return _last; }

// true while that cache describes `scene` as cullProject left it in this render of this renderer
export function cullValid( c, scene, objects, frame ) {

	return c.scene === scene && c.objects === objects && c.frame === frame && scene[ kCull ] === c &&
		c.version === topologyVersion() && c.children === scene.children && c.childCount === scene.children.length &&
		c.bindVersion === bindVersion;

}

// SCAFFOLD: remove when the draw organ lands (render items exist because renderObjects is still JS)
function fill( c, nvis, camera, sortObjects, byRust, list, state, objects, frustum, projScreenMatrix ) {

	const objs = c.objs, rec = c.rec, posGeometry = c.posGeometry, posMaterial = c.posMaterial;
	const opaque = list.opaque, transmissive = list.transmissive, transparent = list.transparent;
	const reversed = camera.reversedDepth === true; // as WebGLRenderList.push: the projected z is inverted

	// three's own code runs inside this loop (objects.update, the stock path of an escape) and may allocate
	// slab memory, which replaces the arrays: they are fetched again whenever slab.generation has moved
	let F64 = slab.F64, U32 = slab.U32, gen = slab.generation;
	const sorted = U32[ P_U32 + 9 ] !== 0;

	if ( sorted && _pos.length < nvis ) _pos = new Uint32Array( Math.max( nvis, _pos.length * 2 ) );

	// one pass in traversal order, exactly the pushes stock makes: render items are created while
	// the objects are still hot in the cache; _pos remembers where each of the kernel's entries landed

	for ( let e = 0; e < nvis; e ++ ) {

		const v = U32[ VIS + e ];
		const k = v & E_POS;

		if ( ( v & E_ESC ) !== 0 ) {

			cullStats.escapes ++;
			projectStock( objs[ k ], camera, F64[ VGO + e ], sortObjects, list, state, objects, frustum, projScreenMatrix );
			if ( slab.generation !== gen ) { F64 = slab.F64; U32 = slab.U32; gen = slab.generation; }

		} else {

			if ( ( v & E_UPDATE ) !== 0 ) {

				objects.update( objs[ k ] ); // a no-op for every later user of the same geometry
				if ( slab.generation !== gen ) { F64 = slab.F64; U32 = slab.U32; gen = slab.generation; }

			}

			if ( ( v & E_NOITEM ) === 0 ) {

				// everything a render item holds is in the columns or cached by position: the object is not touched
				const cls = ( v & E_TRANSMISSIVE ) !== 0 ? 1 : ( ( v & E_TRANSPARENT ) !== 0 ? 2 : 0 );
				const p = rec[ k ];
				const z = F64[ VZ + e ];
				if ( sorted ) _pos[ e ] = ( cls === 0 ? opaque : ( cls === 1 ? transmissive : transparent ) ).length;
				list.pushItem( U32[ ( p + R_OID ) >>> 2 ], objs[ k ], posGeometry[ k ], posMaterial[ k ], F64[ VGO + e ], F64[ p >>> 3 ], reversed ? - z : z, cls );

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
	const U32 = slab.U32;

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
