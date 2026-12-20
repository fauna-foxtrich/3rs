// 3rs organ "shadow": the scene walk of the shadow pass (WebGLShadowMap.renderObject), one wasm call
// per (light, viewport) (kernel: 3rs/kernel/src/shadow.rs).
//
// The kernel walks the cull organ's cached pre-order of the scene and reads visible / layers /
// castShadow / receiveShadow / frustumCulled / world matrix / geometry sphere from linear memory. It
// returns, in stock's traversal order, the objects that pass every test stock makes before it draws.
// JS then does, per caster and exactly as stock: modelViewMatrix (published, mv.js), objects.update (first user of a
// geometry only), getDepthMaterial, renderBufferDirect. Entries the kernel marks ESC get three's own
// per-object code. The first caster with an onBeforeShadow / onAfterShadow hook (or its own
// intersectsFrustum) hands the rest of that walk, and of that render's shadow pass, to stock.
//
// Runs only in a render whose visibility pass the cull organ took (same order cache, same geometry
// sphere sync); every scene cull sends to stock goes stock here too.
//
// Switch: globalThis.__3RS = { off: [ 'shadow' ] } (or off: true, or 'cull' off), read per walk.
//
// State owned by this organ (contract §10):
//
//   seam column "shadow", 1 byte per Object3D slot (zeroed by the seam when a slot is recycled):
//        1 castShadow is truthy, 2 receiveShadow is truthy
//        writes: Object3D accessors castShadow / receiveShadow      reads: kernel
//   one parameter block, slab.alloc( 352 ), and one output block, slab.malloc, 128 bytes per position of the
//   largest order seen, both made on the first walk. The kernel writes each caster's modelViewMatrix into the
//   object column `mv` (organ mv's mirrors, src/wasm/mv.js, RENDER-SEAM S4) and publication makes it public at
//   the stock moment; only a caster whose column holds a value not yet read (E_MVS) gets it in the output block.
//
// Read from the cull organ: its "cull" column (visible, frustumCulled, kind, layers, geometry slot), the render
// seam's geometry space (G_SPHERE, G_STAMP at cull's sync stamp; G_SEEN, the first-use mark, is written with
// cull's meaning and stamp; src/wasm/render.js), the
// order block of the scene, and cull's output scratch (free once cullProject has returned), which holds this
// organ's output list. The stale bit cull sets for one kernel call is set again for each of ours.
// World matrices are read by the kernel from the slab ( crate::world ) and by JS with worldOf( object ).

import { kI, MEM_U8, MEM_U32, slab, organOff, worldOf } from './slab.js';
import { cullShared, cullLast, cullValid } from './cull.js';
import { mvEpoch, mvW, mvColumn, mvPublishShadowAt } from './mv.js';
import { shadowCode } from './render.js';
import { Frustum } from '../math/Frustum.js';
import { VSMShadowMap } from '../constants.js';

export const kCastShadow = Symbol( '3rs_castShadow' );
export const kReceiveShadow = Symbol( '3rs_receiveShadow' );
const kS = Symbol( '3rs_shadowFlags' ); // byte address of the object's flags in the "shadow" column

let ex = null; // the kernel, once it is there (a fetched kernel arrives later: src/wasm/slab.js, "loading"); until then stock
let COL = null; // the seam column, added when the first slab-backed object is given its flags (nothing on import)

// parameter block (made on the first walk): f64 planes[ 24 ] @0, u32 order count mask flags stamp n vis mv @192,
// f64 matrixWorldInverse[ 16 ] @224
let bPARAMS = 0, P_F64 = 0, P_U32 = 0, P_MVI = 0;
let bMV = 0, mvCap = 0; // output block: 16 f64 per position

const { kStock, R_CF, CF_STALE } = cullShared;

const SF_CAST = 1, SF_RECEIVE = 2;
const E_ESC = 1 << 24, E_UPDATE = 16 << 24, E_MVS = 32 << 24, E_POS = 0xffffff;

// escape-hatch coverage (3rs/gate/README.md): the unit is one shadow walk, a (light, viewport) of a shadow pass.
// handled: the kernel walked it; declined: it went to three's JS (cull not taken, user code ran since the last
// pass, a shadowed castShadow, an unusual frustum, memory full). Not counted while the organ is switched off.
export const coverage = { handled: 0, declined: 0 };

export const shadowStats = { walks: 0, crossings: 0, stock: 0, casters: 0, escapes: 0, resumes: 0 };

// ---- Object3D state --------------------------------------------------------------------------

// an object without a slot (matrix organ off) gets the plain own property stock has
const _ownProp = { value: undefined, writable: true, enumerable: true, configurable: true };

function own( o, name, v ) {

	_ownProp.value = v;
	Object.defineProperty( o, name, _ownProp );
	_ownProp.value = undefined;

}

// address of the object's flags (constant for the life of its slot), - 1 for an object without a slot
function flagsOf( o ) {

	const i = o[ kI ];
	if ( i === undefined ) return - 1;

	if ( COL === null ) {

		COL = slab.addColumn( 'shadow', Uint8Array, 1 ); // the column needs no kernel; the kernel learns of it when it is there
		slab.onKernel( k => { k.shadow_init( COL.id ); ex = k; } );

	}

	return o[ kS ] = COL.ptr( i );

}

export function setCastShadow( o, v ) {

	let p = o[ kS ];
	if ( p === undefined && ( p = flagsOf( o ) ) === - 1 ) { own( o, 'castShadow', v ); return; }
	o[ kCastShadow ] = v;
	if ( v ) MEM_U8[ p ] |= SF_CAST; else MEM_U8[ p ] &= ~ SF_CAST;

}

export function setReceiveShadow( o, v ) {

	let p = o[ kS ];
	if ( p === undefined && ( p = flagsOf( o ) ) === - 1 ) { own( o, 'receiveShadow', v ); return; }
	o[ kReceiveShadow ] = v;
	if ( v ) MEM_U8[ p ] |= SF_RECEIVE; else MEM_U8[ p ] &= ~ SF_RECEIVE;

}

let getCast = null, getReceive = null, noopBefore = null, noopAfter = null;

export function shadowRegister( proto ) {

	getCast = Object.getOwnPropertyDescriptor( proto, 'castShadow' ).get;
	getReceive = Object.getOwnPropertyDescriptor( proto, 'receiveShadow' ).get;
	noopBefore = proto.onBeforeShadow;
	noopAfter = proto.onAfterShadow;

}

// a class or an object that shadows castShadow / receiveShadow leaves the column blind: such a scene is stock's
const hasOwn = Object.prototype.hasOwnProperty;
const protoOK = new Map();

function lookup( proto, name ) {

	let p = proto, d;
	while ( p !== null && ( d = Object.getOwnPropertyDescriptor( p, name ) ) === undefined ) p = Object.getPrototypeOf( p );
	return d !== undefined ? d.get : undefined;

}

function check( c ) {

	const objs = c.objs;
	let ok = true;

	for ( let k = 0, l = c.count; k < l; k ++ ) {

		const o = objs[ k ];
		const proto = Object.getPrototypeOf( o );
		let p = protoOK.get( proto );

		if ( p === undefined ) {

			p = lookup( proto, 'castShadow' ) === getCast && lookup( proto, 'receiveShadow' ) === getReceive;
			protoOK.set( proto, p );

		}

		if ( p === false || hasOwn.call( o, 'castShadow' ) || hasOwn.call( o, 'receiveShadow' ) ) { ok = false; break; }

	}

	c.shadowRec = c.rec; // cull makes a new record list at every build of the order
	c.shadowOK = ok;
	return ok;

}

// ---- per render ------------------------------------------------------------------------------

let _hookStamp = 0; // stamp of the render in which user code ran inside the shadow walk
let _epochSeen = 0; // mvEpoch when the last shadow pass began

// first statement of WebGLShadowMap.render: the cull organ's cache of its last render, or null.
// shadowWalk refuses it unless it was made in this render of this renderer for this scene.
export function shadowBegin() {

	if ( ex === null ) return null;

	// three called user code since the last shadow pass began (an attribute's upload callback inside the main
	// pass's objects.update, onBeforeCompile, ...: organ/mv's sites bump mvEpoch). It may have changed what cull
	// synced at the start of this render (a geometry's bounding sphere, a handed-out matrix): this render is stock's.
	// (A cull resume alone is not a reason: the columns the kernel reads here are written live by the accessors,
	// LOD.update's `visible` flips included, and the order is validated by its stamp.)
	if ( mvEpoch !== _epochSeen ) { _epochSeen = mvEpoch; return null; }
	return cullLast();

}

// WebGLShadowMap.renderObject for one object that is visible and whose ancestors are, without the
// descent into its children (r187, verbatim apart from the names of the shadow map's internals and worldOf( object ) for object.matrixWorld)
function stockOne( object, camera, shadowCamera, light, layers, type, frustum, renderer, objects, getDepthMaterial ) {

	const visible = object.layers.test( layers );

	if ( visible && ( object.isMesh || object.isLine || object.isPoints ) ) {

		if ( ( object.castShadow || ( object.receiveShadow && type === VSMShadowMap ) ) && ( ! object.frustumCulled || object.intersectsFrustum( frustum ) ) ) {

			mvW( object ).multiplyMatrices( shadowCamera.matrixWorldInverse, worldOf( object ) ); // 3rs S4: modelViewMatrix without handing it out

			const geometry = objects.update( object );
			const material = object.material;

			if ( Array.isArray( material ) ) {

				const groups = geometry.groups;

				for ( let k = 0, kl = groups.length; k < kl; k ++ ) {

					const group = groups[ k ];
					const groupMaterial = material[ group.materialIndex ];

					if ( groupMaterial && groupMaterial.visible ) {

						const depthMaterial = getDepthMaterial( object, groupMaterial, light, type );

						// onBeforeShadow / onAfterShadow are Object3D's empty ones here (the caller checked)

						renderer.renderBufferDirect( shadowCamera, null, geometry, depthMaterial, object, group );

					}

				}

			} else if ( material.visible ) {

				const depthMaterial = getDepthMaterial( object, material, light, type );

				renderer.renderBufferDirect( shadowCamera, null, geometry, depthMaterial, object, null );

			}

		}

	}

}

// User code is about to run at order position k (a hook, or an intersectsFrustum of the user's): from
// here on stock's own recursive walk finishes this traversal, so whatever that code changes is seen
// exactly as stock sees it. The path down to k is taken from the order arena before anything runs.
function resume( c, k, camera, shadowCamera, light, layers, type, ctx ) {

	_hookStamp = c.stamp;
	shadowStats.resumes ++;

	const objs = c.objs, ord = c.ptr / 4, U32 = MEM_U32; // nothing allocates before the path is read
	const chain = [];

	for ( let pos = k; pos !== 0; ) {

		const parentPos = U32[ ord + pos * 3 + 2 ];
		let index = 0;
		for ( let q = parentPos + 1; q !== pos; q = U32[ ord + q * 3 + 1 ] ) index ++;

		const children = objs[ parentPos ].children;
		chain.push( children, index, children.length );
		pos = parentPos;

	}

	const renderObject = ctx.renderObject;

	renderObject( objs[ k ], camera, shadowCamera, light, layers, type );

	for ( let j = 0; j < chain.length; j += 3 ) {

		const children = chain[ j ];

		for ( let i = chain[ j + 1 ] + 1, l = chain[ j + 2 ]; i < l; i ++ ) {

			renderObject( children[ i ], camera, shadowCamera, light, layers, type );

		}

	}

}

/**
 * The scene walk of the shadow pass for one light and one viewport (cube face, cascade).
 *
 * Returns false if nothing was done (the caller runs stock renderObject on the scene), true if
 * every caster has been drawn.
 */
export function shadowWalk( c, scene, camera, shadowCamera, light, layers, type, frustum, ctx ) {

	const r = walk( c, scene, camera, shadowCamera, light, layers, type, frustum, ctx );
	if ( r === false ) shadowCode(); // three's own walk draws this pass: onBeforeShadow / onAfterShadow may run (render seam)
	return r;

}

function walk( c, scene, camera, shadowCamera, light, layers, type, frustum, ctx ) {

	if ( organOff( 'shadow' ) ) return false;
	if ( c === null || COL === null || ex === null ) { coverage.declined ++; return false; }

	shadowStats.walks ++;

	const renderer = ctx.renderer, objects = ctx.objects, getDepthMaterial = ctx.getDepthMaterial;

	if ( c.stamp === _hookStamp || cullValid( c, scene, objects, renderer.info.render.frame ) === false ||
		( c.shadowRec !== c.rec ? check( c ) : c.shadowOK ) === false ||
		Object.getPrototypeOf( frustum ) !== Frustum.prototype || hasOwn.call( frustum, 'intersectsObject' ) || hasOwn.call( frustum, 'intersectsSphere' ) ) {

		shadowStats.stock ++;
		coverage.declined ++;
		return false;

	}

	if ( bPARAMS === 0 ) {

		bPARAMS = slab.tryMalloc( 352 );
		if ( bPARAMS === 0 ) { shadowStats.stock ++; coverage.declined ++; return false; }
		P_F64 = bPARAMS / 8; P_U32 = ( bPARAMS + 192 ) / 4; P_MVI = ( bPARAMS + 224 ) / 8;

	}

	if ( mvCap < c.count ) {

		const cap = Math.ceil( c.count * 1.25 ), b = slab.tryMalloc( cap * 128 );
		if ( b === 0 ) { shadowStats.stock ++; coverage.declined ++; return false; } // memory full: this walk is stock's
		if ( bMV !== 0 ) slab.free( bMV );
		bMV = b; mvCap = cap;

	}

	mvColumn(); // the object column the kernel writes the casters' modelView into (registered once; may allocate)

	// parameters. Nothing below allocates until the kernel has returned: the arrays stay valid.

	const F64 = slab.F64, I32 = slab.I32, U8 = MEM_U8;
	let U32 = MEM_U32, gen = slab.generation;
	const planes = frustum.planes;

	for ( let j = 0; j < 6; j ++ ) {

		const plane = planes[ j ], n = plane.normal, p = P_F64 + j * 4;
		F64[ p ] = n.x; F64[ p + 1 ] = n.y; F64[ p + 2 ] = n.z; F64[ p + 3 ] = plane.constant;

	}

	const bVIS = cullShared.vis();

	U32[ P_U32 ] = c.ptr;
	U32[ P_U32 + 1 ] = c.count;
	I32[ P_U32 + 2 ] = layers.mask;
	U32[ P_U32 + 3 ] = type === VSMShadowMap ? 1 : 0;
	U32[ P_U32 + 4 ] = c.stamp;
	U32[ P_U32 + 6 ] = bVIS;
	U32[ P_U32 + 7 ] = bMV;
	const mvi = shadowCamera.matrixWorldInverse.elements;
	for ( let j = 0; j < 16; j ++ ) F64[ P_MVI + j ] = mvi[ j ];

	// fast objects whose world Matrix4, held by user code, differed from the slab when cull looked: stock's
	const stale = c.lastStale, rec = c.rec;
	if ( stale !== null ) for ( let j = 0, l = stale.length; j < l; j ++ ) U8[ rec[ stale[ j ] ] + R_CF ] |= CF_STALE;

	ex.shadow_run( bPARAMS );
	shadowStats.crossings ++;
	slab.crossings ++;
	coverage.handled ++;

	if ( stale !== null ) for ( let j = 0, l = stale.length; j < l; j ++ ) U8[ rec[ stale[ j ] ] + R_CF ] &= ~ CF_STALE;

	const n = U32[ P_U32 + 5 ];
	const VIS = bVIS / 4;
	const objs = c.objs, geometryAt = cullShared.geometryAt, materialAt = cullShared.materialAt;
	const epoch = mvEpoch;

	shadowStats.casters += n;

	for ( let e = 0; e < n; e ++ ) {

		// three's own code runs inside this loop (objects.update, the stock path of an escape) and may allocate
		// slab memory, which replaces the arrays
		if ( slab.generation !== gen ) { U32 = MEM_U32; gen = slab.generation; }

		const v = U32[ VIS + e ];
		const k = v & E_POS;
		const object = objs[ k ];

		if ( object.onBeforeShadow !== noopBefore || object.onAfterShadow !== noopAfter ) {

			shadowCode(); // user code runs in this pass from here on (render seam: the submit organ re-reads its facts)
			resume( c, k, camera, shadowCamera, light, layers, type, ctx );
			return true;

		}

		if ( ( v & E_ESC ) !== 0 ) {

			if ( ( object.isMesh || object.isLine || object.isPoints ) && object.intersectsFrustum[ kStock ] !== true ) {

				shadowCode(); // an overridden intersectsFrustum is user code
				resume( c, k, camera, shadowCamera, light, layers, type, ctx );
				return true;

			}

			shadowStats.escapes ++;
			stockOne( object, camera, shadowCamera, light, layers, type, frustum, renderer, objects, getDepthMaterial );
			if ( epoch !== mvEpoch ) { resumeAfter( c, object, camera, shadowCamera, light, layers, type, ctx ); return true; }
			continue;

		}

		// the kernel has made stock's tests; what follows is the body of stock's `if`. The kernel has also
		// computed object.modelViewMatrix.multiplyMatrices( shadowCamera.matrixWorldInverse, matrixWorld ) into the
		// object's `mv` column (or, E_MVS, into this walk's block): made public here, at the stock moment (mv.js)

		mvPublishShadowAt( object, ( v & E_MVS ) === 0 ? - 1 : ( bMV >>> 3 ) + e * 16 );

		const geometry = ( v & E_UPDATE ) !== 0 ? objects.update( object ) : geometryAt( c, k ); // a no-op for every later user of the same geometry
		const material = materialAt( c, k );

		if ( Array.isArray( material ) ) {

			const groups = geometry.groups;

			for ( let g = 0, gl = groups.length; g < gl; g ++ ) {

				const group = groups[ g ];
				const groupMaterial = material[ group.materialIndex ];

				if ( groupMaterial && groupMaterial.visible ) {

					const depthMaterial = getDepthMaterial( object, groupMaterial, light, type );

					renderer.renderBufferDirect( shadowCamera, null, geometry, depthMaterial, object, group );

				}

			}

		} else if ( material.visible ) {

			const depthMaterial = getDepthMaterial( object, material, light, type );

			renderer.renderBufferDirect( shadowCamera, null, geometry, depthMaterial, object, null );

		}

		// three ran user code inside that caster's update or draw (an upload callback, onBeforeCompile, ...;
		// organ/mv's sites bump mvEpoch): nothing the kernel decided ahead of it stands
		if ( epoch !== mvEpoch ) { resumeAfter( c, object, camera, shadowCamera, light, layers, type, ctx ); return true; }

	}

	return true;

}

// User code ran inside the update or draw of `node`: stock's recursive walk takes over right after it (its
// children, then the later siblings of it and of each ancestor), read live, since that code may have changed
// the tree. The remaining walks of this render are stock's.
function resumeAfter( c, node, camera, shadowCamera, light, layers, type, ctx ) {

	_hookStamp = c.stamp;
	shadowStats.resumes ++;

	const renderObject = ctx.renderObject, root = c.objs[ 0 ];
	const children = node.children;

	for ( let i = 0, l = children.length; i < l; i ++ ) renderObject( children[ i ], camera, shadowCamera, light, layers, type );

	while ( node !== root ) {

		const parent = node.parent;
		if ( parent === null ) return; // detached by that code

		const siblings = parent.children;
		for ( let i = siblings.indexOf( node ) + 1, l = siblings.length; i < l; i ++ ) renderObject( siblings[ i ], camera, shadowCamera, light, layers, type );
		node = parent;

	}

}
