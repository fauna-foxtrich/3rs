// 3rs, organ "lights": a scene of WebGPURenderer with many point and spot lights is shaded with the lights near each fragment only.
//
// three's shader computes every light of the scene at every fragment. Here the plain point and spot lights lie in one storage buffer, with a list of
// lights for each cell of the view frustum ( lightgrid.js ), and the shader loops over the list of its cell. What is left out is exactly 0 in three.
//
//   three's LightsNode of the scene stays what it is: Lighting.getNode() and callbacks show it, and what is not for us is drawn with it. Beside it is one
//   node of ours per call depth of the renderer ( a scene drawn inside its own render must not write over the buffer of the outer one, which is not
//   submitted yet ). choose() decides once per render, when its lights are known; clusteredFor() once per draw, by the material.
//
// Switch: globalThis.__3RS = { off: [ 'lights' ] } (or off: true), read at every render. __3RS.lights = { on, off }: the numbers of lights below.
// Counters: coverage. Checks: 3rs/test/webgpu-lights/. Words: 3rs/WEBGPU-SEAM.md, "Many lights".
import { organOff } from './slab.js';
import { STRIDE, POS, DISTANCE, COLOR, DECAY, DIR, SPOT, CONE, PENUMBRA, HEADER, RECORD, ALL, EMPTY, FIRST, FIRST_WIDE, NX, NY, WIDE, WX, WY, projectionKind, bound, assign, sizeFor } from './lightgrid.js';
import Lighting from '../renderers/common/Lighting.js';
import { AttributeType } from '../renderers/common/Constants.js';
import StorageBufferAttribute from '../renderers/common/StorageBufferAttribute.js';
import LightsNode from '../nodes/lighting/LightsNode.js';
import { lightNodeOf } from '../nodes/lighting/lightNodeOf.js';
import PointLightNode, { directPointLight } from '../nodes/lighting/PointLightNode.js';
import SpotLightNode from '../nodes/lighting/SpotLightNode.js';
import { NodeUpdateType } from '../nodes/core/constants.js';
import { hash } from '../nodes/core/NodeUtils.js';
import { renderGroup } from '../nodes/core/UniformGroupNode.js';
import { storage } from '../nodes/accessors/StorageBufferNode.js';
import { positionView, positionViewDirection } from '../nodes/accessors/Position.js';
import { normalView } from '../nodes/accessors/Normal.js';
import { materialSpecularStrength } from '../nodes/accessors/MaterialNode.js';
import { Fn, If, float, int, vec2, select } from '../nodes/tsl/TSLBase.js';
import { Loop } from '../nodes/utils/LoopNode.js';
import { abs, clamp, dot, floor, log2, max, smoothstep } from '../nodes/math/MathNode.js';
import MeshLambertNodeMaterial from '../materials/nodes/MeshLambertNodeMaterial.js';
import MeshPhongNodeMaterial from '../materials/nodes/MeshPhongNodeMaterial.js';
import MeshStandardNodeMaterial from '../materials/nodes/MeshStandardNodeMaterial.js';
import MeshPhysicalNodeMaterial from '../materials/nodes/MeshPhysicalNodeMaterial.js';
import { Vector3 } from '../math/Vector3.js';

/** Renders with the grid / with many lights, but three's way, and why. `materials`: draws in clustered renders that took three's node; `full`: materials without room for our buffer. */
export const coverage = { handled: 0, declined: 0, reasons: {}, materials: 0, full: 0, updates: 0, everywhere: 0, wide: 0, listed: 0, grown: 0 };

// lights at which the grid begins, and at which it ends again: a change compiles the materials anew. One that reaches everywhere saves nothing but
// three's long shader, and counts two thirds: of those alone it takes 24 ( break-even: 3rs/LAB_NOTES-webgpu-lights.md ). UNTIL is less than two
// thirds of FROM: lights that only move apart and together never switch it off
const FROM = 16, UNTIL = 10;

const _v = /*@__PURE__*/ new Vector3(), _t = /*@__PURE__*/ new Vector3();

/** Plain point and spot lights: what PointLightNode and SpotLightNode make of numbers alone. All others stay with their own nodes. */
function isPlain( light ) {

	if ( light.castShadow === true || light.colorNode ) return false;
	const node = lightNodeOf( light ); return node === PointLightNode || ( node === SpotLightNode && ! light.map );

}

/** What the plain lights count, times 3. Without a range, or with one of half the space that all of them take up, a light reaches everywhere. */
function weigh( lights, enough ) {

	let n = 0, x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = - Infinity, y1 = - Infinity, z1 = - Infinity;
	for ( const light of lights ) if ( isPlain( light ) ) n ++;
	if ( 2 * n >= enough || 3 * n < enough ) return 2 * n >= enough ? 2 * n : 3 * n; // whatever they reach

	for ( const light of lights ) if ( isPlain( light ) ) {

		const e = light.matrixWorld.elements, x = e[ 12 ], y = e[ 13 ], z = e[ 14 ];
		x0 = Math.min( x0, x ); y0 = Math.min( y0, y ); z0 = Math.min( z0, z ); x1 = Math.max( x1, x ); y1 = Math.max( y1, y ); z1 = Math.max( z1, z );

	}

	const half = Math.hypot( x1 - x0, y1 - y0, z1 - z0 ) / 2;
	let sum = 0;
	for ( const light of lights ) if ( isPlain( light ) ) sum += light.distance > 0 && light.distance < half ? 3 : 2;
	return sum;

}

class ClusteredLights extends LightsNode {

	static get type() {

		return 'ClusteredLights3RS';

	}

	constructor( values ) {

		super();
		this.isClusteredLights = true;
		this.on = false; // the last choice of its scene at this depth
		this._three = null; // the node of three's that this one stands in for. The underscore keeps it, and the ids of all its lights, out of the cache key ( Node._getChildren )
		this.full = new WeakMap(); // materials that leave no room for the buffer -> their version
		this.fits = new WeakSet(); // what has been looked at: NodeBuilderStates
		this.plain = []; // the lights in the buffer, by id: three adds them up in this order
		this.others = [];
		this.all = [];
		this.values = values; // light -> what three's light node would show in this frame
		this.lights = new Float64Array( 0 );
		this.capacity = 0;
		this.attribute = null;
		this.buffer = null;
		this.updateType = NodeUpdateType.RENDER;

	}

	setLights( lights ) {

		this.plain.length = this.others.length = 0;
		for ( const light of lights ) ( isPlain( light ) ? this.plain : this.others ).push( light );
		this.plain.sort( ( a, b ) => a.id - b.id );

		if ( this.plain.length > this.capacity ) { // before any render object of this render is looked up: the new key builds them anew

			if ( this.attribute !== null ) { this.attribute.dispose(); coverage.grown ++; }
			this.capacity = Math.max( 64, 2 ** Math.ceil( Math.log2( this.plain.length ) ) );
			this.lights = new Float64Array( this.capacity * STRIDE );
			this.attribute = new StorageBufferAttribute( new Float32Array( 4 * sizeFor( this.capacity ) ), 4 );
			this.buffer = storage( this.attribute, 'vec4' ).toReadOnly().setGroup( renderGroup ).setName( 'clusteredLights' );

		}

		// a copy, as the two lists above are: three's array is that of the render list, which another render may have emptied by the time compileAsync builds a shader
		const { all } = this; all.length = 0; for ( const light of lights ) all.push( light );
		return super.setLights( all );

	}

	getBuiltinLights() {

		return this.others;

	}

	// the numbers of plain lights are data here: one more or less compiles nothing
	customCacheKey() {

		return hash( this.id, this.capacity, super.customCacheKey() );

	}

	// once a render, at the first object that three refreshes, as the uniforms of three's light nodes
	update( { renderer, camera, frameId } ) {

		const { plain, lights: L, values, attribute } = this, view = camera.matrixWorldInverse;

		for ( let i = 0, o = 0, l = plain.length; i < l; i ++, o += STRIDE ) {

			const light = plain[ i ], spot = light.isSpotLight === true;
			let v = values.get( light );
			if ( v === undefined ) values.set( light, v = { frame: - 1, r: 0, g: 0, b: 0, distance: 0, decay: 0, angle: 0, penumbra: 0 } );

			if ( v.frame !== frameId ) { // color, range and cone: once a frame ( NodeUpdateType.FRAME of AnalyticLightNode ). Positions: every render

				const { color, intensity } = light;
				v.frame = frameId; v.r = color.r * intensity; v.g = color.g * intensity; v.b = color.b * intensity;
				v.distance = light.distance; v.decay = light.decay;
				if ( spot ) { v.angle = light.angle; v.penumbra = light.penumbra; }

			}

			_v.setFromMatrixPosition( light.matrixWorld );

			if ( spot ) { // lightTargetDirection()

				_t.setFromMatrixPosition( light.target.matrixWorld ).sub( _v ).negate();
				const e = view.elements, x = e[ 0 ] * _t.x + e[ 4 ] * _t.y + e[ 8 ] * _t.z, y = e[ 1 ] * _t.x + e[ 5 ] * _t.y + e[ 9 ] * _t.z, z = e[ 2 ] * _t.x + e[ 6 ] * _t.y + e[ 10 ] * _t.z, n = Math.sqrt( x * x + y * y + z * z );
				L[ o + DIR ] = x / n; L[ o + DIR + 1 ] = y / n; L[ o + DIR + 2 ] = z / n; // no direction: NaN, as in three
				L[ o + CONE ] = Math.cos( v.angle ); L[ o + PENUMBRA ] = Math.cos( v.angle * ( 1 - v.penumbra ) );

			}

			_v.applyMatrix4( view );
			L[ o + POS ] = _v.x; L[ o + POS + 1 ] = _v.y; L[ o + POS + 2 ] = _v.z;
			L[ o + DISTANCE ] = v.distance; L[ o + DECAY ] = v.decay;
			L[ o + COLOR ] = v.r; L[ o + COLOR + 1 ] = v.g; L[ o + COLOR + 2 ] = v.b;
			L[ o + SPOT ] = spot ? 1 : 0;
			bound( L, o, v.angle, v.penumbra );

		}

		const used = assign( attribute.array, L, plain.length, camera.projectionMatrix.elements, camera.near, coverage );

		attribute.clearUpdateRanges();
		attribute.addUpdateRange( 0, used );
		attribute.needsUpdate = true;
		// here, not with the bindings: three does not look at storage buffers when it refreshes only what objects share
		renderer._attributes.update( attribute, AttributeType.STORAGE );
		coverage.updates ++;

	}

	setupLights( builder, lightNodes ) {

		const { directDiffuse, directSpecular } = builder.context.reflectedLight, buffer = this.buffer;

		directDiffuse.toStack();
		directSpecular.toStack();

		// what the lighting models take from the material at their first light ( the normal of a clear coat is there already ). In the loop its textures would have no derivatives
		const { lightingModel } = builder.context;
		normalView.toStack();
		positionViewDirection.toStack();
		if ( lightingModel.specular === true ) materialSpecularStrength.toStack();

		super.setupLights( builder, lightNodes );

		const at = i => buffer.element( i );

		Fn( () => {

			const position = ( builder.context.positionView || positionView ).toVar();

			// the cell ( lightgrid.js )
			const view = at( 0 ).toVar(), slices = at( 1 ).toVar(), grid = at( 2 ).toVar(), where = at( 3 ).toVar();
			const depth = position.z.negate().toVar(), persp = slices.x.greaterThan( .5 );
			const ndc = position.xy.mul( view.xy ).div( select( persp, depth, float( 1 ) ) ).add( view.zw ).toVar();
			const slice = floor( select( persp, log2( max( depth, 1e-30 ) ), depth ).mul( slices.z ).add( slices.w ) ).toVar();
			const tile = clamp( floor( ndc.mul( .5 ).add( .5 ).mul( vec2( NX, NY ) ) ), vec2( 0 ), vec2( NX - 1, NY - 1 ) );
			const cell = int( ALL ).toVar(), around = int( EMPTY ).toVar();

			If( depth.lessThan( slices.y ), () => {

				cell.assign( int( grid.y ) );

			} ).ElseIf( slice.greaterThanEqual( grid.x ), () => {

				cell.assign( int( EMPTY ) );

			} ).ElseIf( abs( ndc.x ).lessThanEqual( 1.002 ).and( abs( ndc.y ).lessThanEqual( 1.002 ) ), () => {

				const x = int( tile.x ).toVar(), y = int( tile.y ).toVar(), z = int( max( slice, 0 ) ).toVar();
				cell.assign( x.add( y.add( z.mul( NY ) ).mul( NX ) ).add( FIRST ) );
				around.assign( x.div( WIDE ).add( y.div( WIDE ).add( z.div( WIDE ).mul( WY ) ).mul( WX ) ).add( FIRST_WIDE ) );

			} );

			// one after the other: the first lights of the buffer ( those that reach everywhere, or all ), the list of the wide cell, that of the cell
			const list = c => { const pair = at( int( where.x ).add( c.div( 2 ) ) ).toVar(); return select( c.mod( 2 ).equal( 0 ), pair.xy, pair.zw ).toVar(); };
			const a = int( select( cell.equal( ALL ), grid.w, grid.z ) ).toVar(), wide = list( around ), own = list( cell ), base = int( where.y ).toVar();
			const b = a.add( int( wide.y ) ).toVar(), skip = vec2( wide.x.sub( float( a ) ), own.x.sub( float( b ) ) ).toVar();

			const ranged = d => select( d.lessThan( 1e-20 ), float( 0 ), d );

			// a light of a cell: often out of reach
			const near = light => {

				const place = at( light ).toVar(), shade = at( light.add( 1 ) ).toVar();
				const lightVector = place.xyz.sub( position ).toVar();

				const range = abs( place.w ).toVar();
				If( range.lessThan( 1e-20 ).or( dot( lightVector, lightVector ).lessThan( range.mul( range ) ) ), () => {

					const lit = float( 1 ).toVar();

					If( place.w.lessThan( 0 ), () => {

						const cone = at( light.add( 2 ) ).toVar(), edge = at( light.add( 3 ) ).toVar();
						lit.assign( smoothstep( edge.x, edge.y, lightVector.normalize().dot( cone.xyz ) ) );

					} );

					If( lit.notEqual( 0 ), () => {

						builder.lightsNode.setupDirectLight( builder, this, directPointLight( { color: shade.xyz.mul( lit ), lightVector, cutoffDistance: ranged( range ), decayExponent: shade.w } ) );

					} );

				} );

			};

			// one that reaches everywhere: as three does it, with no question asked. Around questions the compiler leaves what is the same for all lights inside the loop
			const always = light => {

				const place = at( light ).toVar(), shade = at( light.add( 1 ) ).toVar(), color = shade.xyz.toVar();
				const lightVector = place.xyz.sub( position ).toVar();
				const range = abs( place.w ).toVar();

				If( place.w.lessThan( 0 ), () => {

					const cone = at( light.add( 2 ) ).toVar(), edge = at( light.add( 3 ) ).toVar();
					color.mulAssign( smoothstep( edge.x, edge.y, lightVector.normalize().dot( cone.xyz ) ) );

				} );

				builder.lightsNode.setupDirectLight( builder, this, directPointLight( { color, lightVector, cutoffDistance: ranged( range ), decayExponent: shade.w } ) );

			};

			Loop( { start: int( 0 ), end: a, type: 'int', condition: '<' }, ( { i } ) => always( int( i ).mul( RECORD ).add( HEADER ).toVar() ) );
			Loop( { start: a, end: b.add( int( own.y ) ).toVar(), type: 'int', condition: '<' }, ( { i } ) => {

				const entry = base.add( i ).add( int( select( i.lessThan( b ), skip.x, skip.y ) ) ).toVar();
				near( int( at( entry.div( 4 ) ).element( entry.mod( 4 ) ) ).mul( RECORD ).add( HEADER ).toVar() );

			} );

		}, 'void' )();

	}

	dispose() {

		if ( this.attribute !== null ) this.attribute.dispose();
		super.dispose();

	}

}

// materials whose lighting model takes a light as a direction and a color, and no derivatives of them ( toon does: they mean nothing in this loop ).
// Others may ask for the light itself ( volumes, shadow catchers, models of the user's )
let _models = null;

function suits( material, library ) {

	// unlit ones keep three's node: nothing of them is built anew. ( three's plain materials do not say `lights`, their node classes do )
	if ( material.isNodeMaterial === true && ( material.lights !== true || material.lightsNode ) ) return false;

	_models ??= new Set( [ MeshLambertNodeMaterial, MeshPhongNodeMaterial, MeshStandardNodeMaterial, MeshPhysicalNodeMaterial ].map( c => c.prototype.setupLightingModel ) );

	const from = material.isNodeMaterial === true ? material : library.getMaterialNodeClass( material.type )?.prototype;
	return from != null && _models.has( from.setupLightingModel );

}

/** The node a draw of this render takes instead of three's `lightsNode`, whose `_clustered` is set. */
export function clusteredFor( lightsNode, material, library ) {

	const ours = lightsNode._clustered, dark = ours.facade ? ours.facade.unlit( material ) : null;
	if ( dark !== null ) return dark; // behind a WebGLRenderer ( renderers/auto/Twin.js )
	if ( suits( material, library ) && ours.full.get( material ) !== material.version ) return ours;
	coverage.materials ++;
	return lightsNode;

}

/**
 * The shader of a render object with our node is known, its pipeline not made yet: is there room for one more storage buffer in the fragment stage?
 * Of all limits only this one is nearer with our node than with three's: no texture, sampler, uniform buffer, varying or bind group is added ( three's
 * light nodes are in `renderGroup` too ). If there is none, the material goes three's way until it changes, and the render object is given up.
 */
export function crowded( renderObject, lightsNode, backend ) {

	const state = renderObject.getNodeBuilderState();
	if ( lightsNode.fits.has( state ) ) return false;

	const { maxStorageBuffersPerShaderStage: most, maxStorageBuffersInFragmentStage: here = most } = backend.device.limits;
	let n = 0;
	for ( const group of state.bindings ) for ( const binding of group.bindings ) if ( binding.isStorageBuffer === true && ( binding.visibility & GPUShaderStage.FRAGMENT ) !== 0 ) n ++;
	if ( n <= Math.min( most, here ) ) { lightsNode.fits.add( state ); return false; }

	const { material } = renderObject;
	lightsNode.full.set( material, material.version );
	coverage.full ++; coverage.materials ++;
	renderObject.dispose();
	return true;

}

const _stock = /*@__PURE__*/ ( () => [ 'createNode', 'getNode', 'beginRender', 'finishRender' ].map( name => [ name, Lighting.prototype[ name ] ] ) )();

/** Why three's way, or null. */
function against( renderer, scene, camera, lightsNode, lights ) {

	const { lighting, backend } = renderer;
	if ( lighting.constructor !== Lighting || lightsNode.constructor !== LightsNode || _stock.some( ( [ name, f ] ) => lighting[ name ] !== f ) ) return 'lighting';
	if ( backend.isWebGPUBackend !== true ) return 'backend';
	if ( backend.compatibilityMode === true || ! ( backend.device.limits.maxStorageBuffersPerShaderStage >= 4 ) || backend.device.limits.maxStorageBufferBindingSize < 16 * sizeFor( Math.max( 64, 2 * lights ) ) ) return 'limits';
	if ( scene.isScene !== true && scene.isGroup !== true ) return 'scene'; // they share one node, in all renderers
	if ( camera.isArrayCamera === true ) return 'array camera';
	if ( projectionKind( camera.projectionMatrix.elements ) === 0 ) return 'projection';
	return null;

}

const _values = /*@__PURE__*/ new WeakMap(); // renderer -> light -> values

/**
 * 3RS-HOOK (Renderer._renderScene, compileAsync): the list of this render is complete. Sets `_clustered` on three's lights node and returns what it
 * was, for the end of the render.
 */
export function choose( renderer, scene, camera, lightsNode ) {

	const before = lightsNode._clustered ?? null, lights = lightsNode.getLights(), cfg = globalThis.__3RS;
	if ( before !== null ) lightsNode._clustered = null;

	const from = cfg?.lights?.on ?? FROM, until = cfg?.lights?.off ?? UNTIL;
	if ( cfg !== undefined && cfg !== null ) cfg.lightStats = coverage;

	const nodes = lightsNode._clusters, depth = renderer._callDepth; // ours, by call depth
	let node = nodes?.[ depth ];

	if ( lights.length <= until || organOff( 'lights' ) ) {

		if ( node !== undefined ) node.on = false;
		return before;

	}

	if ( scene.overrideMaterial && suits( scene.overrideMaterial, renderer.library ) === false ) return before; // shadow maps, depth passes: no light is asked for

	const enough = 3 * ( node?.on === true ? until : from ) + ( node?.on === true ? 1 : 0 );
	let why = weigh( lights, enough ) >= enough ? null : 'few';
	if ( why === 'few' ) { if ( node !== undefined ) node.on = false; }
	else why = against( renderer, scene, camera, lightsNode, lights.length );

	if ( why !== null ) {

		coverage.declined ++; coverage.reasons[ why ] = ( coverage.reasons[ why ] ?? 0 ) + 1;
		return before;

	}

	if ( node === undefined ) {

		let values = _values.get( renderer );
		if ( values === undefined ) _values.set( renderer, values = new WeakMap() );
		node = ( lightsNode._clusters ??= [] )[ depth ] = new ClusteredLights( values );
		renderer.lighting._track( node );

	}

	node.on = true;
	node._three = lightsNode; node.facade = renderer.facade;
	node.setLights( lights );
	lightsNode._clustered = node;
	coverage.handled ++;
	return before;

}
