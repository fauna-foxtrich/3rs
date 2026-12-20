// 3rs organ "shadow": the scene walk of the shadow pass (WebGLShadowMap.renderObject), one wasm call
// per (light, viewport) (kernel: 3rs/kernel/src/shadow.rs).
//
// The kernel walks the cull organ's cached pre-order of the scene and reads visible / layers /
// castShadow / receiveShadow / frustumCulled / world matrix / geometry sphere from linear memory. It
// returns, in stock's traversal order, the objects that pass every test stock makes before it draws.
// JS then does, per caster and exactly as stock: modelViewMatrix, objects.update (first user of a
// geometry only), getDepthMaterial, renderBufferDirect. Entries the kernel marks ESC get three's own
// per-object code. The first caster with an onBeforeShadow / onAfterShadow hook (or its own
// intersectsFrustum) hands the rest of that walk, and of that render's shadow pass, to stock.
//
// Runs only in a render whose visibility pass the cull organ took (same order cache, same geometry
// sphere sync); every scene cull sends to stock goes stock here too.
//
// Switch: globalThis.__3RS = { off: [ 'shadow' ] } (or off: true, or 'cull' off), read per walk.
//
// Columns owned by this organ (contract §10), allocated with slab.organAlloc():
//
//   SF   u8, per Object3D slot (MAX_NODES entries)
//        1 castShadow is truthy, 2 receiveShadow is truthy
//        writes: Object3D accessors castShadow / receiveShadow      reads: kernel
//
// Read from the cull organ (not written, except GSEEN and VIS): CF, KIND, LAY, GEOM, GS, GST, the
// order arena; GSEEN (first-use mark per geometry, same meaning as in cull); VIS (cull's output
// scratch, free once cullProject has returned) holds this organ's output list.

import { kI, MAX_NODES, MEMORY, organAlloc, _kernel as ex } from './slab.js';
import { cullShared, cullTake, cullValid } from './cull.js';
import { Frustum } from '../math/Frustum.js';
import { VSMShadowMap } from '../constants.js';

export const kCastShadow = Symbol( '3rs_castShadow' );
export const kReceiveShadow = Symbol( '3rs_receiveShadow' );

const U8 = new Uint8Array( MEMORY.buffer );
const U32 = new Uint32Array( MEMORY.buffer );
const I32 = new Int32Array( MEMORY.buffer );
const F64 = new Float64Array( MEMORY.buffer );

const SF = organAlloc( MAX_NODES );
const bPARAMS = organAlloc( 216 );
const P_F64 = bPARAMS >> 3, P_U32 = ( bPARAMS + 192 ) >> 2;

ex.shadow_init( SF );

const { bORD, ORD, VIS, kStock } = cullShared;

const SF_CAST = 1, SF_RECEIVE = 2;
const E_ESC = 1 << 24, E_UPDATE = 16 << 24, E_POS = 0xffffff;

export const shadowStats = { walks: 0, crossings: 0, stock: 0, casters: 0, escapes: 0, resumes: 0 };

// ---- Object3D state --------------------------------------------------------------------------

export function setCastShadow( o, v ) {

	o[ kCastShadow ] = v;
	if ( v ) U8[ SF + o[ kI ] ] |= SF_CAST; else U8[ SF + o[ kI ] ] &= ~ SF_CAST;

}

export function setReceiveShadow( o, v ) {

	o[ kReceiveShadow ] = v;
	if ( v ) U8[ SF + o[ kI ] ] |= SF_RECEIVE; else U8[ SF + o[ kI ] ] &= ~ SF_RECEIVE;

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

	c.shadowOK = ok;
	return ok;

}

// ---- per render ------------------------------------------------------------------------------

let _hookStamp = 0; // stamp of the render in which user code ran inside the shadow walk

// first statement of WebGLShadowMap.render: the cull organ's cache for this render, or null
export function shadowBegin() {

	return cullTake();

}

// WebGLShadowMap.renderObject for one object that is visible and whose ancestors are, without the
// descent into its children (r187, verbatim apart from the names of the shadow map's internals)
function stockOne( object, camera, shadowCamera, light, layers, type, frustum, renderer, objects, getDepthMaterial ) {

	const visible = object.layers.test( layers );

	if ( visible && ( object.isMesh || object.isLine || object.isPoints ) ) {

		if ( ( object.castShadow || ( object.receiveShadow && type === VSMShadowMap ) ) && ( ! object.frustumCulled || object.intersectsFrustum( frustum ) ) ) {

			object.modelViewMatrix.multiplyMatrices( shadowCamera.matrixWorldInverse, object.matrixWorld );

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

	const objs = c.objs, ord = ORD + c.ptr * 3;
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

	if ( c === null ) return false;

	const cfg = globalThis.__3RS;
	if ( cfg !== undefined && ( cfg.off === true || ( Array.isArray( cfg.off ) && cfg.off.includes( 'shadow' ) ) ) ) return false;

	shadowStats.walks ++;

	if ( c.stamp === _hookStamp || cullValid( c, scene ) === false || ( c.shadowOK === undefined ? check( c ) : c.shadowOK ) === false ||
		Object.getPrototypeOf( frustum ) !== Frustum.prototype || hasOwn.call( frustum, 'intersectsObject' ) || hasOwn.call( frustum, 'intersectsSphere' ) ) {

		shadowStats.stock ++;
		return false;

	}

	// parameters

	const planes = frustum.planes;

	for ( let j = 0; j < 6; j ++ ) {

		const plane = planes[ j ], n = plane.normal, p = P_F64 + j * 4;
		F64[ p ] = n.x; F64[ p + 1 ] = n.y; F64[ p + 2 ] = n.z; F64[ p + 3 ] = plane.constant;

	}

	U32[ P_U32 ] = bORD + c.ptr * 12;
	U32[ P_U32 + 1 ] = c.count;
	I32[ P_U32 + 2 ] = layers.mask;
	U32[ P_U32 + 3 ] = type === VSMShadowMap ? 1 : 0;
	U32[ P_U32 + 4 ] = c.stamp;

	ex.shadow_run( bPARAMS );
	shadowStats.crossings ++;

	const n = U32[ P_U32 + 5 ];
	const objs = c.objs, posGeometry = c.posGeometry, posMaterial = c.posMaterial;
	const renderer = ctx.renderer, objects = ctx.objects, getDepthMaterial = ctx.getDepthMaterial;

	shadowStats.casters += n;

	for ( let e = 0; e < n; e ++ ) {

		const v = U32[ VIS + e ];
		const k = v & E_POS;
		const object = objs[ k ];

		if ( object.onBeforeShadow !== noopBefore || object.onAfterShadow !== noopAfter ) {

			resume( c, k, camera, shadowCamera, light, layers, type, ctx );
			return true;

		}

		if ( ( v & E_ESC ) !== 0 ) {

			if ( ( object.isMesh || object.isLine || object.isPoints ) && object.intersectsFrustum[ kStock ] !== true ) {

				resume( c, k, camera, shadowCamera, light, layers, type, ctx );
				return true;

			}

			shadowStats.escapes ++;
			stockOne( object, camera, shadowCamera, light, layers, type, frustum, renderer, objects, getDepthMaterial );
			continue;

		}

		// the kernel has made stock's tests; what follows is the body of stock's `if`

		object.modelViewMatrix.multiplyMatrices( shadowCamera.matrixWorldInverse, object.matrixWorld );

		const geometry = ( v & E_UPDATE ) !== 0 ? objects.update( object ) : posGeometry[ k ]; // a no-op for every later user of the same geometry
		const material = posMaterial[ k ];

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

	}

	return true;

}
