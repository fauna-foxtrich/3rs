import { Quaternion } from '../math/Quaternion.js';
import { Vector3 } from '../math/Vector3.js';
import { Matrix4 } from '../math/Matrix4.js';
import { EventDispatcher } from './EventDispatcher.js';
import { Euler } from '../math/Euler.js';
import { Layers } from './Layers.js';
import { kPlain, kBase, READING, readQuietly, kI, kF, kSlot, kOrder, kForeign, kPivot, kMatrixWorld, kMatrix, allocSlot, positionView, scaleView, quaternionView, initMirrors, FLAG_BYTES, F_AUTO, F_NEEDS, F_WAUTO, D_TRS, D_W, matrixOff, setFlag, mark, methodSwapped, exposeLocal, exposeWorld, goForeign, absorb, localRewritten, composeLocal, composePlain, ownsTransform, copyMatrices, lent, shareWorld, giveMatrix, worldOf, treeChanged, kidsReplaced, bumpTopology, holdKids, pass, swapKids, noteLoop, mayRunUser, updateTree, updateOne, registerObject3D, pendingFields, matrixFields, parentFields, localOf, bornState, coverage as _matrixCoverage } from '../wasm/slab.js';
import { kChildren, kParent, QUIET, kidsOf, setParent } from '../wasm/kids.js';
import { kVisible, kFrustumCulled, kRenderOrder, kLayers, cullInit, setVisible, setFrustumCulled, setRenderOrder, setLayers, layersView, cullRegisterObject3D } from '../wasm/cull.js';
import { objectEuler, objectEulerBind, eulerStale, animRegisterObject3D } from '../wasm/anim.js';
import { kCastShadow, kReceiveShadow, setCastShadow, setReceiveShadow, shadowRegister } from '../wasm/shadow.js';
import { Matrix3 } from '../math/Matrix3.js';
import { mvDefaultHooks, kMV, kNM, mvHand, nmHand } from '../wasm/mv.js';
import { generateUUID } from '../math/MathUtils.js';
import { error, warnOnce } from '../utils.js';

let _object3DId = 0;

const _v1 = /*@__PURE__*/ new Vector3();
const _q1 = /*@__PURE__*/ new Quaternion();
const _m1 = /*@__PURE__*/ new Matrix4();
const _target = /*@__PURE__*/ new Vector3();

const _position = /*@__PURE__*/ new Vector3();
const _scale = /*@__PURE__*/ new Vector3();
const _quaternion = /*@__PURE__*/ new Quaternion();

const _xAxis = /*@__PURE__*/ new Vector3( 1, 0, 0 );
const _yAxis = /*@__PURE__*/ new Vector3( 0, 1, 0 );
const _zAxis = /*@__PURE__*/ new Vector3( 0, 0, 1 );

/**
 * Fires when the object has been added to its parent object.
 *
 * Adding 3D objects inside a listener of this event is not supported.
 *
 * @event Object3D#added
 * @type {Object}
 */
const _addedEvent = { type: 'added' };

/**
 * Fires when the object has been removed from its parent object.
 *
 * Removing 3D objects inside a listener of this event is not supported.
 *
 * @event Object3D#removed
 * @type {Object}
 */
const _removedEvent = { type: 'removed' };

/**
 * Fires when a new child object has been added.
 *
 * Adding 3D objects inside a listener of this event is not supported.
 *
 * @event Object3D#childadded
 * @type {Object}
 */
const _childaddedEvent = { type: 'childadded', child: null };

/**
 * Fires when a child object has been removed.
 *
 * Removing 3D objects inside a listener of this event is not supported.
 *
 * @event Object3D#childremoved
 * @type {Object}
 */
const _childremovedEvent = { type: 'childremoved', child: null };

// ---- 3rs seam -------------------------------------------------------------------------------
// A slab-backed Object3D keeps position / quaternion / scale, its matrices and its three matrix flags in wasm
// memory (src/wasm/slab.js). The six properties below are accessors on the prototype for those objects (own
// data properties in stock). They are installed when the first slab-backed object is constructed: a page that
// runs with the matrix organ switched off never sees them.
// - flags live in the slab so the kernel reads them without a per-node JS loop
// - matrix / matrixWorld are ordinary Matrix4 objects, filled from the slab when they are first asked for. From
//   then on user code may write them at any time, so the seam compares them with the slab before every pass
// - assigning matrix / matrixWorld (helpers alias matrix to another object's matrixWorld) drops the object
//   to the JS path, as does a pivot

// `o.updateMatrixWorld = v`. An accessor again: the next assignment (stock's method put back, patched once more) has to be seen too.
function _ownMethod( o, name, v ) {

	const was = o[ name ];
	Object.defineProperty( o, name, {
		configurable: true, enumerable: true,
		get() { return v; },
		set( w ) { if ( this === o ) { const was = v; v = w; _methodChanged( o, name, was, w ); } else _ownMethod( this, name, w ); } // (this: an object made with Object.create( o ))
	} );
	_methodChanged( o, name, was, v );

}

function _methodChanged( o, name, was, v ) {

	if ( o[ kI ] !== undefined ) treeChanged( o );
	else if ( o.isObject3D === true || methodSwapped( o, name, was, v ) === false ) bumpTopology(); // without a slot: a class patched late, whose objects are in any order

}


let _slabInstalled = false;
let _organsBound = false;

function _installSlabAccessors() {

	_slabInstalled = true;
	Object.defineProperty( Object3D.prototype, kBase, { value: true } ); // plain.js

	// An instance (or subclass prototype) that is assigned its own updateMatrixWorld / updateWorldMatrix must be
	// driven from JS from then on. Assignment cannot be observed on a plain method, so these two become accessors
	// that hand out the same functions; assigning defines an own property, as it would in stock (_ownMethod).
	for ( const name of [ 'updateMatrixWorld', 'updateWorldMatrix', 'updateMatrix' ] ) {

		const method = Object3D.prototype[ name ];
		Object.defineProperty( Object3D.prototype, name, {
			configurable: true,
			get() { return method; },
			set( v ) { _ownMethod( this, name, v ); }
		} );

	}

	for ( const name of [ 'visible', 'layers', 'castShadow', 'receiveShadow', 'frustumCulled', 'renderOrder' ] ) Object.defineProperty( Object3D.prototype, name, { enumerable: true } ); // for-in still lists them

	Object.defineProperties( Object3D.prototype, {
		matrix: {
			configurable: true, enumerable: true, // for-in still lists it
			get() { const t = this[ kSlot ].t; return t !== null ? t.lm || exposeLocal( this ) : ( FLAG_BYTES[ this[ kF ] + 1 ] & 1 ) !== 0 ? this[ kMatrix ] : exposeLocal( this ); },
			set( v ) { if ( lent( this ) ) { this.matrix = v; return; } if ( this[ kForeign ] !== true ) goForeign( this ); this[ kMatrix ] = v; giveMatrix( v ); const t = this[ kSlot ].t; if ( t !== null && t.p !== null ) t.lm = v; } // t.p null: the shared mark FRESH (slab.js)
		},
		matrixWorld: {
			configurable: true, enumerable: true, // for-in still lists it
			get() { if ( READING === this ) return readQuietly( this ); if ( ( FLAG_BYTES[ this[ kF ] + 1 ] & 2 ) === 0 ) exposeWorld( this ); return this[ kMatrixWorld ]; },
			set( v ) { if ( this[ kSlot ] === undefined ) { _stock( this, 'matrixWorld', v ); return; } shareWorld( this, v ); if ( lent( this ) ) { this.matrixWorld = v; return; } if ( this[ kForeign ] !== true ) goForeign( this ); this[ kMatrixWorld ] = v; }
		},
		matrixAutoUpdate: {
			configurable: true, enumerable: true, // for-in still lists it
			get() { return ( FLAG_BYTES[ this[ kF ] ] & F_AUTO ) !== 0; },
			set( v ) { if ( v && this[ kForeign ] === true && ( FLAG_BYTES[ this[ kF ] ] & F_AUTO ) === 0 ) treeChanged( this ); setFlag( this, F_AUTO, v ); } // (checkGiven)
		},
		matrixWorldAutoUpdate: {
			configurable: true, enumerable: true, // for-in still lists it
			get() { return ( FLAG_BYTES[ this[ kF ] ] & F_WAUTO ) !== 0; },
			set( v ) { setFlag( this, F_WAUTO, v === true ); } // three asks for `=== true`
		},
		matrixWorldNeedsUpdate: {
			configurable: true, enumerable: true, // for-in still lists it
			get() { return ( FLAG_BYTES[ this[ kF ] ] & F_NEEDS ) !== 0; },
			set( v ) { setFlag( this, F_NEEDS, v ); }
		},
		// 3rs S4: modelViewMatrix / normalMatrix are mirrors as matrixWorld is (src/wasm/mv.js): made with the object,
		// filled from the `mv` column when a kernel computed the last value. Not enumerable and without a setter, like
		// stock's non-writable own properties.
		modelViewMatrix: {
			configurable: true, enumerable: false,
			get() { return mvHand( this ); }
		},
		normalMatrix: {
			configurable: true, enumerable: false,
			get() { return nmHand( this ); }
		},
		// user code that has read `children` may edit the array at any time: it is watched from then on (src/wasm/kids.js)
		children: {
			configurable: true, enumerable: true, // for-in still lists it
			get() { if ( QUIET !== this && ( FLAG_BYTES[ this[ kF ] + 1 ] & 4 ) === 0 ) holdKids( this ); return this[ kChildren ]; },
			set( v ) {

				if ( this[ kI ] === undefined ) { _stock( this, 'children', v ); return; }
				if ( v === this[ kChildren ] ) return;
				holdKids( this ); // a pass or a traversal that is under way goes on with the old array, as in stock
				if ( pass.depth > 0 && this[ kChildren ] ) swapKids( this );
				const was = this[ kChildren ];
				this[ kChildren ] = v;
				kidsReplaced( this, was, v );

			}
		},
		parent: {
			configurable: true, enumerable: true, // for-in still lists it
			get() { return this[ kParent ]; },
			set( v ) {

				if ( this[ kI ] === undefined ) { _stock( this, 'parent', v ); return; }
				if ( QUIET === this ) { this[ kParent ] = v; return; } // add, remove, attach: they report it
				if ( v === this[ kParent ] ) return;
				treeChanged( this );
				this[ kParent ] = v;
				treeChanged( this );
				noteLoop( this );
				if ( v !== null && v !== undefined ) holdKids( v ); // its array may not name this object: what is below is then in no order of v's (listExposed)

			}
		},
		pivot: {
			configurable: true, enumerable: true, // for-in still lists it
			get() { return this[ kPivot ]; },
			set( v ) {

				if ( lent( this ) ) { this.pivot = v; return; }
				if ( ( v === null ) !== ( this[ kPivot ] === null ) ) { treeChanged( this ); mark( this, D_TRS | D_W ); }
				this[ kPivot ] = v;

			}
		}
	} );

}

// a stock object born after the accessors went onto the prototype shadows them with plain data properties
const _stockProp = { value: undefined, writable: true, enumerable: true, configurable: true };

function _stock( object, name, value ) {

	_stockProp.value = value;
	Object.defineProperty( object, name, _stockProp );
	_stockProp.value = undefined;

}

// 3rs: world step of a pending object (born before the kernel arrived): stock's arithmetic on its own matrices,
// read without handing them out, so that the kernel can take it over cleanly (slab.js, takeOver)
function _pendingWorld( object ) {

	const parent = object.parent;
	if ( parent === null ) object[ kMatrixWorld ].copy( object[ kMatrix ] );
	else object[ kMatrixWorld ].multiplyMatrices( worldOf( parent ), object[ kMatrix ] );

}

// can this slab-backed object's matrices be computed by the kernel?
// ( with `below`, and an order of its own already: that has looked at the transform )
function _kernelDriven( object, below ) {

	if ( object[ kForeign ] === null ) pendingFields( object );
	if ( object[ kForeign ] !== false || object.updateMatrix !== _organStock.updateMatrix || ( ( below !== true || object[ kOrder ] === undefined ) && ownsTransform( object ) === false ) || object[ kPivot ] !== null ) return false;
	const parent = object.parent;
	if ( parent !== null ) parentFields( parent ); // it may never have been updated itself
	return ( parent === null || parent[ kForeign ] === false ) && lent( object ) === false;

}
let _defaultMatrixAutoUpdate = true;
let _defaultMatrixWorldAutoUpdate = true;

/**
 * This is the base class for most objects in three.js and provides a set of
 * properties and methods for manipulating objects in 3D space.
 *
 * @augments EventDispatcher
 */
class Object3D extends EventDispatcher {

	/**
	 * Constructs a new 3D object.
	 */
	constructor() {

		super();

		// 3rs: transform storage for this object lives in the wasm slab, unless the matrix organ is
		// switched off (globalThis.__3RS.off), in which case this is a stock Object3D in every respect.
		if ( _organsBound === false ) _bindOrgans();
		const _slot = matrixOff() ? null : allocSlot( F_WAUTO );

		if ( _slot !== null ) {

			if ( _slabInstalled === false ) _installSlabAccessors();
			this[ kI ] = _slot.i;
			this[ kF ] = _slot.f;
			this[ kSlot ] = _slot;
			this[ kOrder ] = undefined;
			this[ kForeign ] = bornState( this ); // false, or null while the kernel is still on its way (slab.js, "loading")
			this[ kPivot ] = null;
			initMirrors( this );
			cullInit( this, _slot ); // 3rs cull: visible, frustumCulled, renderOrder and layers.mask live in the slab too

		}

		/**
		 * This flag can be used for type testing.
		 *
		 * @type {boolean}
		 * @readonly
		 * @default true
		 */
		this.isObject3D = true;

		/**
		 * The ID of the 3D object.
		 *
		 * @name Object3D#id
		 * @type {number}
		 * @readonly
		 */
		Object.defineProperty( this, 'id', { value: _object3DId ++ } );

		/**
		 * The UUID of the 3D object.
		 *
		 * @type {string}
		 * @readonly
		 */
		this.uuid = generateUUID();

		/**
		 * The name of the 3D object.
		 *
		 * @type {string}
		 */
		this.name = '';

		/**
		 * The type property is used for detecting the object type
		 * in context of serialization/deserialization.
		 *
		 * @type {string}
		 * @readonly
		 */
		this.type = 'Object3D';

		/**
		 * A reference to the parent object.
		 *
		 * @type {?Object3D}
		 * @default null
		 */
		if ( _slot !== null ) this[ kParent ] = null; else if ( _slabInstalled ) _stock( this, 'parent', null ); else this.parent = null;

		/**
		 * An array holding the child 3D objects of this instance.
		 *
		 * @type {Array<Object3D>}
		 */
		if ( _slot !== null ) this[ kChildren ] = []; else if ( _slabInstalled ) _stock( this, 'children', [] ); else this.children = [];

		/**
		 * Defines the `up` direction of the 3D object which influences
		 * the orientation via methods like {@link Object3D#lookAt}.
		 *
		 * The default values for all 3D objects is defined by `Object3D.DEFAULT_UP`.
		 *
		 * @type {Vector3}
		 */
		this.up = Object3D.DEFAULT_UP.clone();

		const position = _slot !== null ? positionView( _slot ) : new Vector3();
		const rotation = _slot !== null ? objectEuler( _slot.i ) : new Euler(); // 3rs organ/anim: an Euler that can be recomputed lazily from the quaternion
		const quaternion = _slot !== null ? quaternionView( _slot ) : new Quaternion();
		const scale = _slot !== null ? scaleView( _slot ) : new Vector3( 1, 1, 1 );

		function onRotationChange() {

			if ( _slot !== null ) quaternion._fromEuler( rotation, false ); else quaternion.setFromEuler( rotation, false );

		}

		function onQuaternionChange() {

			if ( _slot !== null ) eulerStale( rotation ); // 3rs: computed when next asked for (src/wasm/anim.js, lazy Euler)
			else rotation.setFromQuaternion( quaternion, undefined, false );

		}

		rotation._onChange( onRotationChange );
		quaternion._onChange( onQuaternionChange );
		if ( _slot !== null ) objectEulerBind( this, rotation, quaternion, onQuaternionChange );

		Object.defineProperties( this, {
			/**
			 * Represents the object's local position.
			 *
			 * @name Object3D#position
			 * @type {Vector3}
			 * @default (0,0,0)
			 */
			position: {
				configurable: true,
				enumerable: true,
				value: position
			},
			/**
			 * Represents the object's local rotation as Euler angles, in radians.
			 *
			 * @name Object3D#rotation
			 * @type {Euler}
			 * @default (0,0,0)
			 */
			rotation: {
				configurable: true,
				enumerable: true,
				value: rotation
			},
			/**
			 * Represents the object's local rotation as Quaternions.
			 *
			 * @name Object3D#quaternion
			 * @type {Quaternion}
			 */
			quaternion: {
				configurable: true,
				enumerable: true,
				value: quaternion
			},
			/**
			 * Represents the object's local scale.
			 *
			 * @name Object3D#scale
			 * @type {Vector3}
			 * @default (1,1,1)
			 */
			scale: {
				configurable: true,
				enumerable: true,
				value: scale
			}
		} );

		// 3rs S4: on a slab-backed object these two are accessors on the prototype (src/wasm/mv.js), backed by these.
		// Made here, as stock makes them, not on first need: made lazily at the first draw they land away from the object
		// in memory, and on the M1 that cost the shadow pass 1.2 ms a frame at 10k casters (3rs/reports/s4-shadow-cost.md).
		if ( _slot !== null ) { this[ kMV ] = _slot.mv = new Matrix4(); this[ kNM ] = _slot.nm = new Matrix3(); } else Object.defineProperties( this, {
			/**
			 * Represents the object's model-view matrix.
			 *
			 * @name Object3D#modelViewMatrix
			 * @type {Matrix4}
			 */
			modelViewMatrix: {
				value: new Matrix4()
			},
			/**
			 * Represents the object's normal matrix.
			 *
			 * @name Object3D#normalMatrix
			 * @type {Matrix3}
			 */
			normalMatrix: {
				value: new Matrix3()
			}
		} );
		if ( _slot === null ) { this[ kMV ] = this.modelViewMatrix; this[ kNM ] = this.normalMatrix; } // 3rs S4: the renderer reads kMV / kNM

		/**
		 * Represents the object's transformation matrix in local space.
		 *
		 * @type {Matrix4}
		 */
		if ( _slot === null ) { if ( _slabInstalled ) _stock( this, 'matrix', new Matrix4() ); else this.matrix = new Matrix4(); }

		/**
		 * Represents the object's transformation matrix in world space.
		 * If the 3D object has no parent, then it's identical to the local transformation matrix
		 *
		 * @type {Matrix4}
		 */
		if ( _slot === null ) { if ( _slabInstalled ) _stock( this, 'matrixWorld', new Matrix4() ); else this.matrixWorld = new Matrix4(); }

		/**
		 * When set to `true`, the engine automatically computes the local matrix from position,
		 * rotation and scale every frame. If set to `false`, the app is responsible for recomputing
		 * the local matrix by calling `updateMatrix()`.
		 *
		 * @type {boolean}
		 * @default true
		 */
		if ( _slot === null && _slabInstalled ) _stock( this, 'matrixAutoUpdate', _defaultMatrixAutoUpdate ); else this.matrixAutoUpdate = _defaultMatrixAutoUpdate;

		/**
		 * When set to `true`, the engine automatically computes the world matrix from the current local
		 * matrix and the object's transformation hierarchy. If set to `false`, the app is responsible for
		 * recomputing the world matrix by directly updating the `matrixWorld` property.
		 *
		 * @type {boolean}
		 * @default true
		 */
		if ( _slot === null && _slabInstalled ) _stock( this, 'matrixWorldAutoUpdate', _defaultMatrixWorldAutoUpdate ); else this.matrixWorldAutoUpdate = _defaultMatrixWorldAutoUpdate; // checked by the renderer

		/**
		 * When set to `true`, it calculates the world matrix in that frame and resets this property
		 * to `false`.
		 *
		 * @type {boolean}
		 * @default false
		 */
		if ( _slot === null && _slabInstalled ) _stock( this, 'matrixWorldNeedsUpdate', false ); else this.matrixWorldNeedsUpdate = false;

		/**
		 * The layer membership of the 3D object. The 3D object is only visible if it has
		 * at least one layer in common with the camera in use. This property can also be
		 * used to filter out unwanted objects in ray-intersection tests when using {@link Raycaster}.
		 *
		 * @type {Layers}
		 */
		if ( _slot !== null ) this[ kLayers ] = layersView( this ); else this.layers = new Layers();

		/**
		 * When set to `true`, the 3D object gets rendered.
		 *
		 * @type {boolean}
		 * @default true
		 */
		this.visible = true;

		/**
		 * When set to `true`, the 3D object gets rendered into shadow maps.
		 *
		 * @type {boolean}
		 * @default false
		 */
		this.castShadow = false;

		/**
		 * When set to `true`, the 3D object is affected by shadows in the scene.
		 *
		 * @type {boolean}
		 * @default false
		 */
		this.receiveShadow = false;

		/**
		 * When set to `true`, the 3D object is honored by view frustum culling.
		 *
		 * @type {boolean}
		 * @default true
		 */
		this.frustumCulled = true;

		/**
		 * This value allows the default rendering order of scene graph objects to be
		 * overridden although opaque and transparent objects remain sorted independently.
		 * When this property is set for an instance of {@link Group}, all descendants
		 * objects will be sorted and rendered together. Sorting is from lowest to highest
		 * render order.
		 *
		 * @type {number}
		 * @default 0
		 */
		this.renderOrder = 0;

		/**
		 * An array holding the animation clips of the 3D object.
		 *
		 * @type {Array<AnimationClip>}
		 */
		this.animations = [];

		/**
		 * Custom depth material to be used when rendering to the depth map. Can only be used
		 * in context of meshes, lines and points. When shadow-casting with a {@link DirectionalLight} or {@link SpotLight},
		 * if you are modifying vertex positions in the vertex shader you must specify a custom depth
		 * material for proper shadows.
		 *
		 * Only relevant in context of {@link WebGLRenderer}.
		 *
		 * @type {(Material|undefined)}
		 * @default undefined
		 */
		this.customDepthMaterial = undefined;

		/**
		 * Same as {@link Object3D#customDepthMaterial}, but used with {@link PointLight}.
		 *
		 * Only relevant in context of {@link WebGLRenderer}.
		 *
		 * @type {(Material|undefined)}
		 * @default undefined
		 */
		this.customDistanceMaterial = undefined;

		/**
		 * Whether the 3D object is supposed to be static or not. If set to `true`, it means
		 * the 3D object is not going to be changed after the first render. This includes
		 * world transform, geometry, and material settings. A static 3D object can be processed
		 * by the renderer slightly faster since certain state checks can be bypassed.
		 *
		 * The flag is not implicitly applied to children.
		 *
		 * Only relevant in context of {@link WebGPURenderer}.
		 *
		 * @type {boolean}
		 * @default false
		 */
		this.static = false;

		/**
		 * An object that can be used to store custom data about the 3D object. It
		 * should not hold references to functions as these will not be cloned.
		 *
		 * @type {Object}
		 */
		this.userData = {};

		/**
		 * The pivot point for rotation and scale transformations.
		 * When set, rotation and scale are applied around this point
		 * instead of the object's origin.
		 *
		 * @type {?Vector3}
		 * @default null
		 */
		if ( _slot === null ) { if ( _slabInstalled ) _stock( this, 'pivot', null ); else this.pivot = null; }

	}

	/**
	 * A callback that is executed immediately before a 3D object is rendered to a shadow map.
	 *
	 * @param {Renderer|WebGLRenderer} renderer - The renderer.
	 * @param {Object3D} object - The 3D object.
	 * @param {Camera} camera - The camera that is used to render the scene.
	 * @param {Camera} shadowCamera - The shadow camera.
	 * @param {BufferGeometry} geometry - The 3D object's geometry.
	 * @param {Material} depthMaterial - The depth material.
	 * @param {Object} group - The geometry group data.
	 */
	onBeforeShadow( /* renderer, object, camera, shadowCamera, geometry, depthMaterial, group */ ) {}

	/**
	 * A callback that is executed immediately after a 3D object is rendered to a shadow map.
	 *
	 * @param {Renderer|WebGLRenderer} renderer - The renderer.
	 * @param {Object3D} object - The 3D object.
	 * @param {Camera} camera - The camera that is used to render the scene.
	 * @param {Camera} shadowCamera - The shadow camera.
	 * @param {BufferGeometry} geometry - The 3D object's geometry.
	 * @param {Material} depthMaterial - The depth material.
	 * @param {Object} group - The geometry group data.
	 */
	onAfterShadow( /* renderer, object, camera, shadowCamera, geometry, depthMaterial, group */ ) {}

	/**
	 * A callback that is executed immediately before a 3D object is rendered.
	 * Only invoked for renderable 3D objects like meshes, lines, points or sprites, and for
	 * the scene passed to `render()` (with different arguments).
	 *
	 * @param {Renderer|WebGLRenderer} renderer - The renderer.
	 * @param {Object3D} scene - The scene.
	 * @param {Camera} camera - The camera that is used to render the scene.
	 * @param {BufferGeometry} geometry - The 3D object's geometry.
	 * @param {Material} material - The 3D object's material.
	 * @param {Object} group - The geometry group data.
	 */
	onBeforeRender( /* renderer, scene, camera, geometry, material, group */ ) {}

	/**
	 * A callback that is executed immediately after a 3D object is rendered.
	 * Only invoked for renderable 3D objects like meshes, lines, points or sprites, and for
	 * the scene passed to `render()` (with different arguments).
	 *
	 * @param {Renderer|WebGLRenderer} renderer - The renderer.
	 * @param {Object3D} scene - The scene.
	 * @param {Camera} camera - The camera that is used to render the scene.
	 * @param {BufferGeometry} geometry - The 3D object's geometry.
	 * @param {Material} material - The 3D object's material.
	 * @param {Object} group - The geometry group data.
	 */
	onAfterRender( /* renderer, scene, camera, geometry, material, group */ ) {}

	/**
	 * Applies the given transformation matrix to the object and updates the object's position,
	 * rotation and scale.
	 *
	 * @param {Matrix4} matrix - The transformation matrix.
	 */
	applyMatrix4( matrix ) {

		if ( this.matrixAutoUpdate ) this.updateMatrix();

		this.matrix.premultiply( matrix );

		this.matrix.decompose( this.position, this.quaternion, this.scale );

		if ( this.pivot !== null ) {

			// the matrix maps the pivot to position + pivot, see updateMatrix()
			this.position.copy( this.pivot ).applyMatrix4( this.matrix ).sub( this.pivot );

		}

	}

	/**
	 * Applies a rotation represented by given the quaternion to the 3D object.
	 *
	 * @param {Quaternion} q - The quaternion.
	 * @return {Object3D} A reference to this instance.
	 */
	applyQuaternion( q ) {

		this.quaternion.premultiply( q );

		return this;

	}

	/**
	 * Sets the given rotation represented as an axis/angle couple to the 3D object.
	 *
	 * @param {Vector3} axis - The (normalized) axis vector.
	 * @param {number} angle - The angle in radians.
	 */
	setRotationFromAxisAngle( axis, angle ) {

		// assumes axis is normalized

		this.quaternion.setFromAxisAngle( axis, angle );

	}

	/**
	 * Sets the given rotation represented as Euler angles to the 3D object.
	 *
	 * @param {Euler} euler - The Euler angles.
	 */
	setRotationFromEuler( euler ) {

		this.quaternion.setFromEuler( euler, true );

	}

	/**
	 * Sets the given rotation represented as rotation matrix to the 3D object.
	 *
	 * @param {Matrix4} m - Although a 4x4 matrix is expected, the upper 3x3 portion must be
	 * a pure rotation matrix (i.e, unscaled).
	 */
	setRotationFromMatrix( m ) {

		// assumes the upper 3x3 of m is a pure rotation matrix (i.e, unscaled)

		this.quaternion.setFromRotationMatrix( m );

	}

	/**
	 * Sets the given rotation represented as a Quaternion to the 3D object.
	 *
	 * @param {Quaternion} q - The Quaternion
	 */
	setRotationFromQuaternion( q ) {

		// assumes q is normalized

		this.quaternion.copy( q );

	}

	/**
	 * Rotates the 3D object along an axis in local space.
	 *
	 * @param {Vector3} axis - The (normalized) axis vector.
	 * @param {number} angle - The angle in radians.
	 * @return {Object3D} A reference to this instance.
	 */
	rotateOnAxis( axis, angle ) {

		// rotate object on axis in object space
		// axis is assumed to be normalized

		_q1.setFromAxisAngle( axis, angle );

		this.quaternion.multiply( _q1 );

		return this;

	}

	/**
	 * Rotates the 3D object along an axis in world space. The method assumes the
	 * 3D object has no rotated parent; otherwise the axis is interpreted in the
	 * parent's space.
	 *
	 * @param {Vector3} axis - The (normalized) axis vector.
	 * @param {number} angle - The angle in radians.
	 * @return {Object3D} A reference to this instance.
	 */
	rotateOnWorldAxis( axis, angle ) {

		// rotate object on axis in world space
		// axis is assumed to be normalized
		// method assumes no rotated parent

		_q1.setFromAxisAngle( axis, angle );

		this.quaternion.premultiply( _q1 );

		return this;

	}

	/**
	 * Rotates the 3D object around its X axis in local space.
	 *
	 * @param {number} angle - The angle in radians.
	 * @return {Object3D} A reference to this instance.
	 */
	rotateX( angle ) {

		return this.rotateOnAxis( _xAxis, angle );

	}

	/**
	 * Rotates the 3D object around its Y axis in local space.
	 *
	 * @param {number} angle - The angle in radians.
	 * @return {Object3D} A reference to this instance.
	 */
	rotateY( angle ) {

		return this.rotateOnAxis( _yAxis, angle );

	}

	/**
	 * Rotates the 3D object around its Z axis in local space.
	 *
	 * @param {number} angle - The angle in radians.
	 * @return {Object3D} A reference to this instance.
	 */
	rotateZ( angle ) {

		return this.rotateOnAxis( _zAxis, angle );

	}

	/**
	 * Translate the 3D object by a distance along the given axis in local space.
	 *
	 * @param {Vector3} axis - The (normalized) axis vector.
	 * @param {number} distance - The distance in world units.
	 * @return {Object3D} A reference to this instance.
	 */
	translateOnAxis( axis, distance ) {

		// translate object by distance along axis in object space
		// axis is assumed to be normalized

		_v1.copy( axis ).applyQuaternion( this.quaternion );

		this.position.add( _v1.multiplyScalar( distance ) );

		return this;

	}

	/**
	 * Translate the 3D object by a distance along its X-axis in local space.
	 *
	 * @param {number} distance - The distance in world units.
	 * @return {Object3D} A reference to this instance.
	 */
	translateX( distance ) {

		return this.translateOnAxis( _xAxis, distance );

	}

	/**
	 * Translate the 3D object by a distance along its Y-axis in local space.
	 *
	 * @param {number} distance - The distance in world units.
	 * @return {Object3D} A reference to this instance.
	 */
	translateY( distance ) {

		return this.translateOnAxis( _yAxis, distance );

	}

	/**
	 * Translate the 3D object by a distance along its Z-axis in local space.
	 *
	 * @param {number} distance - The distance in world units.
	 * @return {Object3D} A reference to this instance.
	 */
	translateZ( distance ) {

		return this.translateOnAxis( _zAxis, distance );

	}

	/**
	 * Converts the given vector from this 3D object's local space to world space.
	 * The vector is interpreted as a position, so the translation is applied as well.
	 *
	 * @param {Vector3} vector - The vector to convert.
	 * @return {Vector3} The converted vector.
	 */
	localToWorld( vector ) {

		this.updateWorldMatrix( true, false );

		return vector.applyMatrix4( worldOf( this ) );

	}

	/**
	 * Converts the given vector from world space to this 3D object's local space.
	 * The vector is interpreted as a position, so the translation is applied as well.
	 *
	 * @param {Vector3} vector - The vector to convert.
	 * @return {Vector3} The converted vector.
	 */
	worldToLocal( vector ) {

		this.updateWorldMatrix( true, false );

		return vector.applyMatrix4( _m1.copy( worldOf( this ) ).invert() );

	}

	/**
	 * Rotates the object to face a point in world space.
	 *
	 * This method does not support objects having non-uniformly-scaled parent(s).
	 *
	 * @param {number|Vector3} x - The x coordinate in world space. Alternatively, a vector representing a position in world space
	 * @param {number} [y] - The y coordinate in world space.
	 * @param {number} [z] - The z coordinate in world space.
	 */
	lookAt( x, y, z ) {

		// This method does not support objects having non-uniformly-scaled parent(s)

		if ( x.isVector3 ) {

			_target.copy( x );

		} else {

			_target.set( x, y, z );

		}

		const parent = this.parent;

		this.updateWorldMatrix( true, false );

		_position.setFromMatrixPosition( worldOf( this ) );

		if ( this.isCamera || this.isLight ) {

			_m1.lookAt( _position, _target, this.up );

		} else {

			_m1.lookAt( _target, _position, this.up );

		}

		this.quaternion.setFromRotationMatrix( _m1 );

		if ( parent ) {

			_m1.extractRotation( worldOf( parent ) );
			_q1.setFromRotationMatrix( _m1 );
			this.quaternion.premultiply( _q1.invert() );

		}

	}

	/**
	 * Adds the given 3D object as a child to this 3D object. An arbitrary number of
	 * objects may be added. Any current parent on an object passed in here will be
	 * removed, since an object can have at most one parent.
	 *
	 * @fires Object3D#added
	 * @fires Object3D#childadded
	 * @param {Object3D} object - The 3D object to add.
	 * @return {Object3D} A reference to this instance.
	 */
	add( object ) {

		if ( arguments.length > 1 ) {

			for ( let i = 0; i < arguments.length; i ++ ) {

				this.add( arguments[ i ] );

			}

			return this;

		}

		if ( object === this ) {

			error( 'Object3D.add: object can\'t be added as a child of itself.', object );
			return this;

		}

		if ( object && object.isObject3D ) {

			object.removeFromParent();
			lent( object ); // 3rs: Object.create( mesh ) goes to three's own code (src/wasm/slab.js)
			if ( object.parent !== null ) treeChanged( object ); // it was not in its parent's array (another may list it: kidsReplaced)
			setParent( object, this );
			kidsOf( this ).push( object );
			treeChanged( this );
			if ( object[ kI ] !== undefined ) { if ( this[ kI ] === undefined && this[ kPlain ] !== undefined ) this[ kPlain ].join( object ); else mark( object, D_W ); }

			object.dispatchEvent( _addedEvent );

			_childaddedEvent.child = object;
			this.dispatchEvent( _childaddedEvent );
			_childaddedEvent.child = null;

		} else {

			error( 'Object3D.add: object not an instance of THREE.Object3D.', object );

		}

		return this;

	}

	/**
	 * Removes the given 3D object as child from this 3D object.
	 * An arbitrary number of objects may be removed.
	 *
	 * @fires Object3D#removed
	 * @fires Object3D#childremoved
	 * @param {Object3D} object - The 3D object to remove.
	 * @return {Object3D} A reference to this instance.
	 */
	remove( object ) {

		if ( arguments.length > 1 ) {

			for ( let i = 0; i < arguments.length; i ++ ) {

				this.remove( arguments[ i ] );

			}

			return this;

		}

		const children = kidsOf( this ), index = children.indexOf( object );

		if ( index !== - 1 ) {

			if ( object && object.parent !== this ) treeChanged( object ); // listed here, but said to be another's: that tree changes too
			setParent( object, null );
			children.splice( index, 1 );
			treeChanged( this );
			if ( object[ kI ] !== undefined ) mark( object, D_W );

			object.dispatchEvent( _removedEvent );

			_childremovedEvent.child = object;
			this.dispatchEvent( _childremovedEvent );
			_childremovedEvent.child = null;

		}

		return this;

	}

	/**
	 * Removes this 3D object from its current parent.
	 *
	 * @fires Object3D#removed
	 * @fires Object3D#childremoved
	 * @return {Object3D} A reference to this instance.
	 */
	removeFromParent() {

		const parent = this.parent;

		if ( parent !== null ) {

			parent.remove( this );

		}

		return this;

	}

	/**
	 * Removes all child objects.
	 *
	 * @fires Object3D#removed
	 * @fires Object3D#childremoved
	 * @return {Object3D} A reference to this instance.
	 */
	clear() {

		return this.remove( ... kidsOf( this ) );

	}

	/**
	 * Adds the given 3D object as a child of this 3D object, while maintaining the object's world
	 * transform. This method does not support scene graphs having non-uniformly-scaled nodes(s).
	 *
	 * @fires Object3D#added
	 * @fires Object3D#childadded
	 * @param {Object3D} object - The 3D object to attach.
	 * @return {Object3D} A reference to this instance.
	 */
	attach( object ) {

		// adds object as a child of this, while maintaining the object's world transform

		// Note: This method does not support scene graphs having non-uniformly-scaled nodes(s)

		this.updateWorldMatrix( true, false );

		_m1.copy( worldOf( this ) ).invert();

		if ( object.parent !== null ) {

			object.parent.updateWorldMatrix( true, false );

			_m1.multiply( worldOf( object.parent ) );

		}

		object.applyMatrix4( _m1 );

		object.removeFromParent();
		if ( object.parent !== null ) treeChanged( object );
		setParent( object, this );
		kidsOf( this ).push( object );
		treeChanged( this );
		if ( object[ kI ] !== undefined ) { if ( this[ kI ] === undefined && this[ kPlain ] !== undefined ) this[ kPlain ].join( object ); else mark( object, D_W ); }

		object.updateWorldMatrix( false, true );

		object.dispatchEvent( _addedEvent );

		_childaddedEvent.child = object;
		this.dispatchEvent( _childaddedEvent );
		_childaddedEvent.child = null;

		return this;

	}

	/**
	 * Searches through the 3D object and its children, starting with the 3D object
	 * itself, and returns the first with a matching ID.
	 *
	 * @param {number} id - The id.
	 * @return {Object3D|undefined} The found 3D object. Returns `undefined` if no 3D object has been found.
	 */
	getObjectById( id ) {

		return this.getObjectByProperty( 'id', id );

	}

	/**
	 * Searches through the 3D object and its children, starting with the 3D object
	 * itself, and returns the first with a matching name.
	 *
	 * @param {string} name - The name.
	 * @return {Object3D|undefined} The found 3D object. Returns `undefined` if no 3D object has been found.
	 */
	getObjectByName( name ) {

		return this.getObjectByProperty( 'name', name );

	}

	/**
	 * Searches through the 3D object and its children, starting with the 3D object
	 * itself, and returns the first with a matching property value.
	 *
	 * @param {string} name - The name of the property.
	 * @param {any} value - The value.
	 * @return {Object3D|undefined} The found 3D object. Returns `undefined` if no 3D object has been found.
	 */
	getObjectByProperty( name, value ) {

		if ( this[ name ] === value ) return this;

		const children = kidsOf( this );

		for ( let i = 0, l = children.length; i < l; i ++ ) {

			const child = children[ i ];
			const object = child.getObjectByProperty( name, value );

			if ( object !== undefined ) {

				return object;

			}

		}

		return undefined;

	}

	/**
	 * Searches through the 3D object and its children, starting with the 3D object
	 * itself, and returns all 3D objects with a matching property value.
	 *
	 * @param {string} name - The name of the property.
	 * @param {any} value - The value.
	 * @param {Array<Object3D>} [result=[]] - The method stores the result in this array.
	 * @return {Array<Object3D>} The found 3D objects.
	 */
	getObjectsByProperty( name, value, result = [] ) {

		if ( this[ name ] === value ) result.push( this );

		const children = kidsOf( this );

		for ( let i = 0, l = children.length; i < l; i ++ ) {

			children[ i ].getObjectsByProperty( name, value, result );

		}

		return result;

	}

	/**
	 * Returns a vector representing the position of the 3D object in world space.
	 *
	 * @param {Vector3} target - The target vector the result is stored to.
	 * @return {Vector3} The 3D object's position in world space.
	 */
	getWorldPosition( target ) {

		this.updateWorldMatrix( true, false );

		return target.setFromMatrixPosition( worldOf( this ) );

	}

	/**
	 * Returns a Quaternion representing the rotation of the 3D object in world space.
	 *
	 * @param {Quaternion} target - The target Quaternion the result is stored to.
	 * @return {Quaternion} The 3D object's rotation in world space.
	 */
	getWorldQuaternion( target ) {

		this.updateWorldMatrix( true, false );

		worldOf( this ).decompose( _position, target, _scale );

		return target;

	}

	/**
	 * Returns a vector representing the scale of the 3D object in world space.
	 *
	 * @param {Vector3} target - The target vector the result is stored to.
	 * @return {Vector3} The 3D object's scale in world space.
	 */
	getWorldScale( target ) {

		this.updateWorldMatrix( true, false );

		worldOf( this ).decompose( _position, _quaternion, target );

		return target;

	}

	/**
	 * Returns a vector representing the ("look") direction of the 3D object in world space.
	 *
	 * @param {Vector3} target - The target vector the result is stored to.
	 * @return {Vector3} The 3D object's direction in world space.
	 */
	getWorldDirection( target ) {

		this.updateWorldMatrix( true, false );

		const e = worldOf( this ).elements;

		return target.set( e[ 8 ], e[ 9 ], e[ 10 ] ).normalize();

	}

	/**
	 * Abstract method to get intersections between a casted ray and this
	 * 3D object. Renderable 3D objects such as {@link Mesh}, {@link Line} or {@link Points}
	 * implement this method in order to use raycasting.
	 *
	 * @abstract
	 * @param {Raycaster} raycaster - The raycaster.
	 * @param {Array<Object>} intersects - An array holding the result of the method.
	 */
	raycast( /* raycaster, intersects */ ) {}

	/**
	 * Returns `true` if this 3D object intersects the given frustum. Renderable 3D objects
	 * such as {@link Mesh}, {@link Line} or {@link Points} override this method in order
	 * to use frustum culling. The default implementation always returns `true`.
	 *
	 * @param {Frustum|FrustumArray} frustum - The frustum to test.
	 * @return {boolean} Whether this 3D object intersects the given frustum or not.
	 */
	intersectsFrustum( /* frustum */ ) {

		return true;

	}

	/**
	 * Executes the callback on this 3D object and all descendants.
	 *
	 * Note: Modifying the scene graph inside the callback is discouraged.
	 *
	 * @param {Function} callback - A callback function that allows to process the current 3D object.
	 */
	traverse( callback ) {

		callback( this );

		const children = kidsOf( this );

		for ( let i = 0, l = children.length; i < l; i ++ ) {

			children[ i ].traverse( callback );

		}

	}

	/**
	 * Like {@link Object3D#traverse}, but the callback will only be executed for visible 3D objects.
	 * Descendants of invisible 3D objects are not traversed.
	 *
	 * Note: Modifying the scene graph inside the callback is discouraged.
	 *
	 * @param {Function} callback - A callback function that allows to process the current 3D object.
	 */
	traverseVisible( callback ) {

		if ( this.visible === false ) return;

		callback( this );

		const children = kidsOf( this );

		for ( let i = 0, l = children.length; i < l; i ++ ) {

			children[ i ].traverseVisible( callback );

		}

	}

	/**
	 * Like {@link Object3D#traverse}, but the callback will only be executed for all ancestors.
	 *
	 * Note: Modifying the scene graph inside the callback is discouraged.
	 *
	 * @param {Function} callback - A callback function that allows to process the current 3D object.
	 */
	traverseAncestors( callback ) {

		const parent = this.parent;

		if ( parent !== null ) {

			callback( parent );

			parent.traverseAncestors( callback );

		}

	}

	// 3rs cull: read by the kernel's visibility pass. On an object without a slot (matrix organ off) the
	// setters define the plain own property stock has.

	get visible() { return this[ kVisible ]; }
	set visible( v ) { setVisible( this, v ); }

	get frustumCulled() { return this[ kFrustumCulled ]; }
	set frustumCulled( v ) { setFrustumCulled( this, v ); }

	get renderOrder() { return this[ kRenderOrder ]; }
	set renderOrder( v ) { setRenderOrder( this, v ); }

	get layers() { return this[ kLayers ]; }
	set layers( v ) { setLayers( this, v ); }

	// 3rs shadow: read by the kernel's shadow walk

	get castShadow() { return this[ kCastShadow ]; }
	set castShadow( v ) { setCastShadow( this, v ); }

	get receiveShadow() { return this[ kReceiveShadow ]; }
	set receiveShadow( v ) { setReceiveShadow( this, v ); }

	/**
	 * Updates the transformation matrix in local space by computing it from the current
	 * position, rotation and scale values.
	 */
	updateMatrix() {

		// 3rs: a slab-backed object without a pivot composes straight into the slab
		if ( this[ kForeign ] === false && this[ kPivot ] === null && composeLocal( this ) === true ) return;

		// with a pivot: into its own Matrix4, without handing it out
		const slabbed = this[ kForeign ] === false;
		const matrix = slabbed || this[ kForeign ] === null ? this[ kMatrix ] : this.matrix; // pending: without handing it out

		const plain = this[ kPlain ]; // 3rs
		if ( plain === undefined || composePlain( plain.slot, this, matrix ) === false ) matrix.compose( this.position, this.quaternion, this.scale );

		const pivot = this.pivot;

		if ( pivot !== null ) {

			const px = pivot.x, py = pivot.y, pz = pivot.z;
			const te = matrix.elements;

			te[ 12 ] += px - te[ 0 ] * px - te[ 4 ] * py - te[ 8 ] * pz;
			te[ 13 ] += py - te[ 1 ] * px - te[ 5 ] * py - te[ 9 ] * pz;
			te[ 14 ] += pz - te[ 2 ] * px - te[ 6 ] * py - te[ 10 ] * pz;

		}

		if ( slabbed ) localRewritten( this, pivot === null ); else this.matrixWorldNeedsUpdate = true;

	}

	/**
	 * Updates the transformation matrix in world space of this 3D objects and its descendants.
	 *
	 * To ensure correct results, this method also recomputes the 3D object's transformation matrix in
	 * local space. The computation of the local and world matrix can be controlled with the
	 * {@link Object3D#matrixAutoUpdate} and {@link Object3D#matrixWorldAutoUpdate} flags which are both
	 * `true` by default.  Set these flags to `false` if you need more control over the update matrix process.
	 *
	 * @param {boolean} [force=false] - When set to `true`, a recomputation of world matrices is forced even
	 * when {@link Object3D#matrixWorldNeedsUpdate} is `false`.
	 */
	updateMatrixWorld( force ) {

		// 3rs: one wasm call for this node and everything below it. The stock code below remains for stock
		// objects (matrix organ off) and for objects with a replaced matrix / matrixWorld or a pivot.
		if ( this[ kI ] !== undefined && _kernelDriven( this, true ) ) {

			updateTree( this, force, false );
			return;

		}

		if ( this.matrixAutoUpdate ) this.updateMatrix();

		if ( this.matrixWorldNeedsUpdate || force ) {

			if ( this.matrixWorldAutoUpdate === true ) {

				if ( this[ kForeign ] === null ) {

					_pendingWorld( this );

				} else if ( this.parent === null ) {

					this.matrixWorld.copy( this.matrix );

				} else {

					this.matrixWorld.multiplyMatrices( this.parent.matrixWorld, this.matrix );

				}

			}

			this.matrixWorldNeedsUpdate = false;

			force = true;

		}

		// 3rs: three's own code drove a slab-backed object (pivot, or a parent with a replaced matrix)
		if ( this[ kI ] !== undefined ) { _matrixCoverage.declined ++; if ( this[ kForeign ] === false ) absorb( this ); }

		// make sure descendants are updated if required

		const children = kidsOf( this );
		if ( children.length > 0 ) mayRunUser(); // 3rs

		for ( let i = 0, l = children.length; i < l; i ++ ) {

			const child = children[ i ];

			child.updateMatrixWorld( force );

		}

	}

	/**
	 * An alternative version of {@link Object3D#updateMatrixWorld} with more control over the
	 * update of ancestor and descendant nodes.
	 *
	 * @param {boolean} [updateParents=false] Whether ancestor nodes should be updated or not.
	 * @param {boolean} [updateChildren=false] Whether descendant nodes should be updated or not.
	 * @param {boolean} [force=false] - When set to `true`, a recomputation of world matrices is forced even
	 * when {@link Object3D#matrixWorldNeedsUpdate} is `false`.
	 * @return {boolean} Whether the world matrix has changed or not.
	 */
	updateWorldMatrix( updateParents, updateChildren, force = false ) {

		const parent = this.parent;

		if ( updateParents === true && parent !== null ) {

			if ( parent.updateWorldMatrix( true, false ) === true ) force = true;

		}

		// 3rs: as in updateMatrixWorld()
		if ( this[ kI ] !== undefined && _kernelDriven( this, updateChildren ) ) {

			// r188: whether this world matrix was computed, for the children's force (updateMatrix sets matrixWorldNeedsUpdate)
			const computed = force || this.matrixAutoUpdate || this.matrixWorldNeedsUpdate ? true : force;
			if ( updateChildren === true ) updateTree( this, force, true ); else updateOne( this, force );
			return computed;

		}

		if ( this.matrixAutoUpdate ) this.updateMatrix();

		if ( this.matrixWorldNeedsUpdate || force ) {

			if ( this.matrixWorldAutoUpdate === true ) {

				if ( this[ kForeign ] === null ) {

					_pendingWorld( this );

				} else if ( this.parent === null ) {

					this.matrixWorld.copy( this.matrix );

				} else {

					this.matrixWorld.multiplyMatrices( this.parent.matrixWorld, this.matrix );

				}

			}

			this.matrixWorldNeedsUpdate = false;

			force = true;

		}

		// 3rs: three's own code drove a slab-backed object (pivot, or a parent with a replaced matrix)
		if ( this[ kI ] !== undefined ) { _matrixCoverage.declined ++; if ( this[ kForeign ] === false ) absorb( this ); }

		// make sure descendants are updated

		if ( updateChildren === true ) {

			const children = kidsOf( this );
			if ( children.length > 0 ) mayRunUser(); // 3rs

			for ( let i = 0, l = children.length; i < l; i ++ ) {

				const child = children[ i ];

				child.updateWorldMatrix( false, true, force );

			}

		}

		return force;

	}

	/**
	 * Serializes the 3D object into JSON.
	 *
	 * @param {?(Object|string)} meta - An optional value holding meta information about the serialization.
	 * @return {Object} A JSON object representing the serialized 3D object.
	 * @see {@link ObjectLoader#parse}
	 */
	toJSON( meta ) {

		// meta is a string when called from JSON.stringify
		const isRootObject = ( meta === undefined || typeof meta === 'string' );

		const output = {};

		// meta is a hash used to collect geometries, materials.
		// not providing it implies that this is the root object
		// being serialized.
		if ( isRootObject ) {

			// initialize meta obj
			meta = {
				geometries: {},
				materials: {},
				textures: {},
				images: {},
				shapes: {},
				skeletons: {},
				animations: {},
				nodes: {}
			};

			output.metadata = {
				version: 4.7,
				type: 'Object',
				generator: 'Object3D.toJSON'
			};

		}

		// standard Object3D serialization

		const object = {};

		object.uuid = this.uuid;
		object.type = this.type;

		object.name = this.name;
		object.castShadow = this.castShadow;
		object.receiveShadow = this.receiveShadow;
		object.visible = this.visible;
		object.frustumCulled = this.frustumCulled;
		object.renderOrder = this.renderOrder;
		object.static = this.static;
		object.matrixAutoUpdate = this.matrixAutoUpdate;
		object.matrixWorldAutoUpdate = this.matrixWorldAutoUpdate;

		if ( Object.keys( this.userData ).length > 0 ) object.userData = this.userData;

		object.layers = this.layers.mask;
		matrixFields( this ); // 3rs: a class field nothing has looked at yet
		object.matrix = localOf( this ).toArray();
		object.up = this.up.toArray();

		if ( this.pivot !== null ) object.pivot = this.pivot.toArray();

		if ( this.morphTargetDictionary !== undefined ) object.morphTargetDictionary = Object.assign( {}, this.morphTargetDictionary );
		if ( this.morphTargetInfluences !== undefined ) object.morphTargetInfluences = this.morphTargetInfluences.slice();

		// object specific properties

		if ( this.isMesh ) object.count = this.count;

		if ( this.isInstancedMesh ) {

			object.type = 'InstancedMesh';
			object.instanceMatrix = this.instanceMatrix.toJSON();
			if ( this.instanceColor !== null ) object.instanceColor = this.instanceColor.toJSON();
			if ( this.morphTexture !== null ) object.morphTexture = this.morphTexture.toJSON( meta );

		}

		if ( this.isBatchedMesh ) {

			object.type = 'BatchedMesh';
			object.perObjectFrustumCulled = this.perObjectFrustumCulled;
			object.sortObjects = this.sortObjects;

			object.drawRanges = this._drawRanges;
			object.reservedRanges = this._reservedRanges;

			object.geometryInfo = this._geometryInfo.map( info => ( {
				...info,
				boundingBox: info.boundingBox ? info.boundingBox.toJSON() : undefined,
				boundingSphere: info.boundingSphere ? info.boundingSphere.toJSON() : undefined
			} ) );
			// 3rs: instance infos may be views onto wasm columns (src/wasm/batched.js), which have no own data fields to spread
			object.instanceInfo = this._instanceInfo.map( info => ( info.constructor === Object ? { ...info } : { visible: info.visible, active: info.active, geometryIndex: info.geometryIndex } ) );

			object.availableInstanceIds = this._availableInstanceIds.slice();
			object.availableGeometryIds = this._availableGeometryIds.slice();

			object.nextIndexStart = this._nextIndexStart;
			object.nextVertexStart = this._nextVertexStart;
			object.geometryCount = this._geometryCount;

			object.maxInstanceCount = this._maxInstanceCount;
			object.maxVertexCount = this._maxVertexCount;
			object.maxIndexCount = this._maxIndexCount;

			object.geometryInitialized = this._geometryInitialized;

			object.matricesTexture = this._matricesTexture.toJSON( meta );

			object.indirectTexture = this._indirectTexture.toJSON( meta );

			if ( this._colorsTexture !== null ) {

				object.colorsTexture = this._colorsTexture.toJSON( meta );

			}

			if ( this.boundingSphere !== null ) {

				object.boundingSphere = this.boundingSphere.toJSON();

			}

			if ( this.boundingBox !== null ) {

				object.boundingBox = this.boundingBox.toJSON();

			}

		}

		//

		function serialize( library, element ) {

			if ( library[ element.uuid ] === undefined ) {

				library[ element.uuid ] = element.toJSON( meta );

			}

			return element.uuid;

		}

		if ( this.isScene ) {

			if ( this.background ) {

				if ( this.background.isColor ) {

					object.background = this.background.toJSON();

				} else if ( this.background.isTexture ) {

					object.background = this.background.toJSON( meta ).uuid;

				}

			}

			if ( this.environment && this.environment.isTexture && this.environment.isRenderTargetTexture !== true ) {

				object.environment = this.environment.toJSON( meta ).uuid;

			}

		} else if ( this.isMesh || this.isLine || this.isPoints ) {

			object.geometry = serialize( meta.geometries, this.geometry );

			const parameters = this.geometry.parameters;

			if ( parameters !== undefined && parameters.shapes !== undefined ) {

				const shapes = parameters.shapes;

				if ( Array.isArray( shapes ) ) {

					for ( let i = 0, l = shapes.length; i < l; i ++ ) {

						const shape = shapes[ i ];

						serialize( meta.shapes, shape );

					}

				} else {

					serialize( meta.shapes, shapes );

				}

			}

		}

		if ( this.isSkinnedMesh ) {

			object.bindMode = this.bindMode;
			object.bindMatrix = this.bindMatrix.toArray();

			if ( this.skeleton !== undefined ) {

				serialize( meta.skeletons, this.skeleton );

				object.skeleton = this.skeleton.uuid;

			}

		}

		if ( this.material !== undefined ) {

			if ( Array.isArray( this.material ) ) {

				const uuids = [];

				for ( let i = 0, l = this.material.length; i < l; i ++ ) {

					uuids.push( serialize( meta.materials, this.material[ i ] ) );

				}

				object.material = uuids;

			} else {

				object.material = serialize( meta.materials, this.material );

			}

		}

		//

		const children = kidsOf( this );

		if ( children.length > 0 ) {

			object.children = [];

			for ( let i = 0; i < children.length; i ++ ) {

				object.children.push( children[ i ].toJSON( meta ).object );

			}

		}

		//

		if ( this.animations.length > 0 ) {

			object.animations = [];

			for ( let i = 0; i < this.animations.length; i ++ ) {

				const animation = this.animations[ i ];

				object.animations.push( serialize( meta.animations, animation ) );

			}

		}

		if ( isRootObject ) {

			const geometries = extractFromCache( meta.geometries );
			const materials = extractFromCache( meta.materials );
			const textures = extractFromCache( meta.textures );
			const images = extractFromCache( meta.images );
			const shapes = extractFromCache( meta.shapes );
			const skeletons = extractFromCache( meta.skeletons );
			const animations = extractFromCache( meta.animations );
			const nodes = extractFromCache( meta.nodes );

			if ( geometries.length > 0 ) output.geometries = geometries;
			if ( materials.length > 0 ) output.materials = materials;
			if ( textures.length > 0 ) output.textures = textures;
			if ( images.length > 0 ) output.images = images;
			if ( shapes.length > 0 ) output.shapes = shapes;
			if ( skeletons.length > 0 ) output.skeletons = skeletons;
			if ( animations.length > 0 ) output.animations = animations;
			if ( nodes.length > 0 ) output.nodes = nodes;

		}

		output.object = object;

		return output;

		// extract data from the cache hash
		// remove metadata on each item
		// and return as array
		function extractFromCache( cache ) {

			const values = [];
			for ( const key in cache ) {

				const data = cache[ key ];
				delete data.metadata;
				values.push( data );

			}

			return values;

		}

	}

	/**
	 * Returns a new 3D object with copied values from this instance.
	 *
	 * @param {boolean} [recursive=true] - When set to `true`, descendants of the 3D object are also cloned.
	 * @return {Object3D} A clone of this instance.
	 */
	clone( recursive ) {

		return new this.constructor().copy( this, recursive );

	}

	/**
	 * Copies the values of the given 3D object to this instance.
	 *
	 * @param {Object3D} source - The 3D object to copy.
	 * @param {boolean} [recursive=true] - When set to `true`, descendants of the 3D object are cloned.
	 * @return {Object3D} A reference to this instance.
	 */
	copy( source, recursive = true ) {

		this.name = source.name;

		this.up.copy( source.up );

		this.position.copy( source.position );
		this.rotation.order = source.rotation.order;
		this.quaternion.copy( source.quaternion );
		this.scale.copy( source.scale );

		this.pivot = ( source.pivot !== null ) ? source.pivot.clone() : null;

		matrixFields( this ); // 3rs: class fields, before anything of them is copied
		matrixFields( source );

		if ( this[ kForeign ] === false ) {

			// 3rs: copy without handing out either object's matrices
			copyMatrices( this, source );

		} else if ( this[ kForeign ] === null ) {

			this[ kMatrix ].copy( localOf( source ) ); // pending: as below, without handing anything out
			this[ kMatrixWorld ].copy( worldOf( source ) );

		} else {

			this.matrix.copy( source.matrix );
			this.matrixWorld.copy( source.matrixWorld );

		}

		this.matrixAutoUpdate = source.matrixAutoUpdate;

		this.matrixWorldAutoUpdate = source.matrixWorldAutoUpdate;
		this.matrixWorldNeedsUpdate = source.matrixWorldNeedsUpdate;

		this.layers.mask = source.layers.mask;
		this.visible = source.visible;

		this.castShadow = source.castShadow;
		this.receiveShadow = source.receiveShadow;

		this.frustumCulled = source.frustumCulled;
		this.renderOrder = source.renderOrder;

		this.static = source.static;

		this.animations = source.animations.slice();

		this.userData = JSON.parse( JSON.stringify( source.userData ) );

		if ( recursive === true ) {

			const children = kidsOf( source );

			for ( let i = 0; i < children.length; i ++ ) {

				const child = children[ i ];
				this.add( child.clone() );

			}

		}

		return this;

	}

	/**
	 * Frees the GPU-related resources allocated by this instance. Call this
	 * method whenever this instance is no longer used in your app.
	 *
	 * Geometries, materials and textures are potentially shared with other
	 * 3D objects and must be disposed of separately.
	 *
	 * @fires Object3D#dispose
	 */
	dispose() {

		/**
		 * Fires when the 3D object has been disposed of.
		 *
		 * @event Object3D#dispose
		 * @type {Object}
		 */
		this.dispatchEvent( { type: 'dispose' } );

	}

	/**
	 * The default setting for {@link Object3D#matrixAutoUpdate} for
	 * newly created 3D objects.
	 *
	 * @static
	 * @type {boolean}
	 * @default true
	 * @deprecated since r188. Set {@link Object3D#matrixAutoUpdate} per object instead.
	 */
	static get DEFAULT_MATRIX_AUTO_UPDATE() {

		warnOnce( 'Object3D: "DEFAULT_MATRIX_AUTO_UPDATE" has been deprecated. Set "matrixAutoUpdate" per object instead.' ); // @deprecated r188

		return _defaultMatrixAutoUpdate;

	}

	static set DEFAULT_MATRIX_AUTO_UPDATE( value ) {

		warnOnce( 'Object3D: "DEFAULT_MATRIX_AUTO_UPDATE" has been deprecated. Set "matrixAutoUpdate" per object instead.' ); // @deprecated r188

		_defaultMatrixAutoUpdate = value;

	}

	/**
	 * The default setting for {@link Object3D#matrixWorldAutoUpdate} for
	 * newly created 3D objects.
	 *
	 * @static
	 * @type {boolean}
	 * @default true
	 * @deprecated since r188. Set {@link Object3D#matrixWorldAutoUpdate} per object instead.
	 */
	static get DEFAULT_MATRIX_WORLD_AUTO_UPDATE() {

		warnOnce( 'Object3D: "DEFAULT_MATRIX_WORLD_AUTO_UPDATE" has been deprecated. Set "matrixWorldAutoUpdate" per object instead.' ); // @deprecated r188

		return _defaultMatrixWorldAutoUpdate;

	}

	static set DEFAULT_MATRIX_WORLD_AUTO_UPDATE( value ) {

		warnOnce( 'Object3D: "DEFAULT_MATRIX_WORLD_AUTO_UPDATE" has been deprecated. Set "matrixWorldAutoUpdate" per object instead.' ); // @deprecated r188

		_defaultMatrixWorldAutoUpdate = value;

	}

}

/**
 * The default up direction for objects, also used as the default
 * position for {@link DirectionalLight} and {@link HemisphereLight}.
 *
 * @static
 * @type {Vector3}
 * @default (0,1,0)
 */
Object3D.DEFAULT_UP = /*@__PURE__*/ new Vector3( 0, 1, 0 );

// 3rs: the stock members the organs compare against (a node or class that overrides one is driven from JS),
// taken when this module loads, as before, but through a pure expression and handed over on the first
// construction: a module-level registration call would keep Object3D in every bundle.
const _organStock = /*@__PURE__*/ ( () => {

	const p = Object3D.prototype, o = {};
	for ( const name of [ 'updateMatrixWorld', 'updateWorldMatrix', 'updateMatrix', 'visible', 'frustumCulled', 'renderOrder', 'layers', 'onBeforeRender', 'onAfterRender', 'onBeforeShadow', 'onAfterShadow', 'castShadow', 'receiveShadow' ] ) Object.defineProperty( o, name, Object.getOwnPropertyDescriptor( p, name ) );
	return o;

} )();

function _bindOrgans() {

	_organsBound = true;
	registerObject3D( _organStock, Object3D.prototype );
	cullRegisterObject3D( _organStock );
	animRegisterObject3D( Object3D.prototype );
	shadowRegister( _organStock );
	mvDefaultHooks( _organStock ); // 3rs organ mv: three's own empty hooks, as they were when this module loaded

}

export { Object3D };
