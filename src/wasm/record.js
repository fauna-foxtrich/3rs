// 3rs organ "record": the draw records of WebGPURenderer. Contract: 3rs/WEBGPU-SEAM.md. Kernel: 3rs/kernel/src/record.rs.
//
// A record belongs to one render object. The kernel knows which world matrix its uniform block shows, says whether the object has moved, and computes
// the block's two matrices; three's own code keeps everything else, and takes over whole wherever something is not known.
//
//   recordList( context, list )         top of Renderer._renderObjects: one kernel call for what this list drew last time
//   recordTurn( renderObject )          at an object's turn: SAME, MOVED or ASK ( NodeMaterialObserver.needsRefresh )
//   recordPublish( renderObject, ... )  MOVED: the next numbers become the block's
//   recordLearn( renderObject, ... )    three has just refreshed the object: take over what it wrote
//   recordForget( renderObject )        three is about to write the block itself ( Bindings.updateForRender )
//   recordFree( renderObject )          RenderObject.dispose
//
// The plain values of materials: src/wasm/recordValues.js. Nothing runs on import. Memory: 552 bytes per render object, in chunks that are reused and not given back.

import { slab, organOff, worldIsSlabs, worldWritten, worldRead, liveHandle, kLive, kSlot, MEM_U32, MEM_F64, MEM_F32, XF_WORLD } from './slab.js';
import { Matrix4 } from '../math/Matrix4.js';
import ModelNode, { modelNormalMatrix } from '../nodes/accessors/ModelNode.js';
import { materialEnvIntensity, materialEnvRotation, materialRefractionRatio } from '../nodes/accessors/MaterialProperties.js';
import MaterialReferenceNode from '../nodes/accessors/MaterialReferenceNode.js';
import ReferenceNode from '../nodes/accessors/ReferenceNode.js';
import ReferenceBaseNode from '../nodes/accessors/ReferenceBaseNode.js';
import UniformGroupNode, { objectGroup } from '../nodes/core/UniformGroupNode.js';
import { NodeUpdateType } from '../nodes/core/constants.js';
import { answers } from './stockUpdate.js';
import { R_VALUES, valuesFind, valuesLearn, valuesDue, valuesFree, valuesList, valuesChanged, valuesSwap, valuesCatchUp, valuesBehind, wasLent } from './recordValues.js';
import { WEBGPU_WASM } from './webgpu.wasm.js';

// u32 words of a record, see record.rs
export const R_SLOT = 0, R_VERSION = 1, R_FLAGS = 2, R_RESULT = 3, R_RVERSION = 4, R_PARTS = 5, R_DST = 6, R_HALF = 8, R_BYTES = 108, R_BEHIND = 137, R_SERIAL = 138, R_SHOWN = 139, R_WORDS = 140;
export const K_HALF = 1, K_KNOWN = 2, K_NORMAL = 4, K_CW = 8, K_DUE = 16, K_USED = 32;
export const P_WORLD = 1, P_NORMAL = 2;
const CHUNK = 64;

export const SAME = 1, MOVED = 2, ASK = 3; // ( 0: not computed )

/** What needsRefresh answers for an object of which only the matrix has changed, beside three's RenderObjectRefreshType ( 0 to 2 ). */
export const MATRIX = 3;

/** Turns of objects outside bundles: answered by the kernel / by three. `same` + `moved` = `handled`; `again`: run a second time, at the turn. */
export const coverage = { handled: 0, declined: 0, same: 0, moved: 0, learned: 0, again: 0, rests: 0, idle: 0 };

// what else than plain objects in plain passes the kernel answers for: a switch each ( __3RS.off: 'record-shadow' and so on ), read once per list
const on = { shadow: true, instances: true, skins: true, sprites: true, materials: true };

/** Turns by part: `shadow`, `instances`, `sprites` answered whole; `assisted`: three refreshed the object, with the kernel's matrices. `faces`: likewise its front face.
 * `materials`: refreshes answered with the values of the material in wasm memory; `values`: of these, with some that had changed. */
export const partCoverage = { shadow: 0, instances: 0, sprites: 0, assisted: 0, skins: 0, faces: 0, materials: 0, values: 0 };

/** Moves whenever code that can be the user's has run inside a render: what was checked before is not known any more. */
export let epoch = 0;
export function userRan() { epoch = ( epoch + 1 ) | 0; renders = ( renders + 1 ) | 0; }

/** The same after a hook of the user's ( onBeforeRender, onBeforeShadow ... ), which may have edited a children array in place ( slab.js: orderOfAny ). */
export let hooks = 0;
export function hookRan() { hooks ++; userRan(); }

// An application may put a function of its own in the place of `renderer.renderObject`, or give one to setRenderObjectFunction(): to skip objects, to change what is
// drawn, to count. Then code of the user's runs between any two objects, and all that is read per epoch is read again at each. What is left of one question is
// whether the updates that come once a render have run: nothing between two objects undoes that but a render or a compute() of its own, which call userRan(),
// and another function put into a node, which is looked at ( facts.nodes, stillSo ). So they go by a count of their own. Switch: 'record-wrapped'.
/** Moves as `epoch` does, but not for the code between two objects of a list. */
export let renders = 0;
/** Is that so in the list being drawn? */
export let between = false;
/** At an object of such a list, before anything is looked at. */
export function gapRan() { epoch = ( epoch + 1 ) | 0; hooks ++; }
/** Such lists. */
export const wrapped = { lists: 0 };

/** Counts disposed textures: a bind group may name one. */
let disposed = 0;
export function textureGone() { disposed ++; }
export { disposed as disposedTextures };

const free = [];
const left = /*@__PURE__*/ new FinalizationRegistry( mem => { MEM_U32[ mem.at + R_FLAGS ] = MEM_U32[ mem.at + R_SERIAL ] = 0; valuesFree( mem ); free.push( mem.at ); } ); // a renderer that was dropped, not disposed

class Record {

	constructor( at ) {

		this.at = at; // u32 index of the kernel's record
		this.known = false;
		this.handle = null; // the object's slot handle
		this.data = null; // the observer's data of the render object: its matrix is brought up to date in recordForget
		this.binding = null; // the uniform block
		this.world = null; // its uniforms, and where they are
		this.normal = null;
		this.bindings = null; // what they were found in
		this.maps = null; // its textures and samplers
		this.block = null; // its place in the uniform pool, if there
		this.textures = null; // bindings of textures the observer does not watch
		this.numbers = null; // uniforms likewise
		this.disposed = 0;
		this.cw = false; // K_CW is about the current matrix
		this.others = this.shared = null; this.groups = null; this.simple = this.own = this.quick = false; this.turn = 0; this.owner = null; // node materials: src/wasm/recordNodes.js
		this.scalars = null; // shadow pass: [ property, value ] of the numbers in the block
		this.fresh = false; // assist: the kernel's current half is what the block shows
		this.gain = 0; this.vain = 0; this.wait = 0; // back-off: recordRests
		this.parts = 0; // what binding.values, and perhaps binding.buffer, does not have yet
		this.mem = { at, values: 0, bytes: 0 }; // what goes back when it is dropped; `values`: what the block shows of its material ( u32 index, src/wasm/recordValues.js )
		this.row = null; // the material's; null: three's way, with the observer's notes
		this.auto = false; // the kernel publishes it unseen ( src/wasm/bundles.js ): what `values` lacks is in R_BEHIND too
		this.joined = false; // likewise: it is in the plan of a list ( src/wasm/batch.js )
		this.lendable = false; // it shows values that an override material is lent

	}

}

export function newRecord() {

	if ( free.length === 0 ) {

		const at = slab.tryMalloc( CHUNK * R_WORDS * 4 ) >>> 2;
		if ( at === 0 ) return null;
		for ( let i = CHUNK - 1; i >= 0; i -- ) free.push( at + i * R_WORDS );

	}

	const r = new Record( free.pop() );
	MEM_U32[ r.at + R_VALUES ] = MEM_U32[ r.at + R_BEHIND ] = MEM_U32[ r.at + R_SERIAL ] = 0;
	left.register( r, r.mem, r );
	return r;

}

// This organ's wasm module, shared with pipestate.js: instantiated at the first render list ( slab.loadOrgan ), so that pages with WebGLRenderer do not have it.
// While a fetched one is on its way the lists are three's. Everything below asks the kernel only inside a list for which it was there.
export let kernel = null;
// Two copies of this file can be in a page, three/webgpu and three.auto.js: the module's memory is one, and belongs to the first
export function kernelHere() { return kernel !== null || ( slab.kernel !== null && slab.loaded.includes( 'webgpu' ) === false && ( kernel = slab.loadOrgan( 'webgpu', WEBGPU_WASM ) ) !== null ); }

// ---- lists of record addresses in wasm memory ----------------------------------------------------

class List {

	constructor() { this.at = 0; this.size = 0; this.count = 0; this.rows = []; this.pass = 0; this.between = false; this.had = 0; this.vain = 0; this.wait = 0; this.trial = false; } // ( the last two: src/wasm/recordValues.js )

	push( address ) {

		if ( this.count === this.size ) this.grow();
		const i = this.at + this.count ++;
		if ( MEM_U32[ i ] !== address ) MEM_U32[ i ] = address;

	}

	grow() {

		const size = Math.max( 64, this.size * 2 ), at = slab.malloc( size * 4 ) >>> 2;

		if ( this.size > 0 ) {

			MEM_U32.copyWithin( at, this.at, this.at + this.count );
			slab.free( this.at * 4 );

		}

		this.at = at; this.size = size;

	}

}

const lists = new WeakMap(); // render context -> WeakMap: render list -> List
const registry = /*@__PURE__*/ new FinalizationRegistry( list => { if ( list.size > 0 ) slab.free( list.at * 4 ); } );
export let current = null; // the list being drawn; null: three's way

/** Is a list being drawn in which every call of user code moves the epoch? */
export function listKnown() { return current !== null && between === false; }

/** Before a render list is drawn. `known`: by three's own function; if not, every object of it comes through one of the user's. Returns what recordListEnd wants back. */
export function recordList( context, renderList, known ) {

	const outer = current;
	if ( outer !== null ) outer.between = between;
	current = null; between = false;
	assist = null;
	if ( ( known === false && organOff( 'record-wrapped' ) ) || kernelHere() === false || organOff( 'record' ) ) { userRan(); return outer; }
	for ( const part in on ) on[ part ] = organOff( 'record-' + part ) === false;

	let of = lists.get( context );
	if ( of === undefined ) lists.set( context, of = new WeakMap() );
	let list = of.get( renderList );

	if ( list === undefined ) {

		of.set( renderList, list = new List() );
		registry.register( renderList, list );

	}

	// Nothing of this list was the kernel's for IDLE draws of it on end: it is three's, whole, for a while. Then every object is tried again. Switch: 'record-backoff'
	if ( list.wait > 0 ) {

		if ( organOff( 'record-backoff' ) === false ) { list.wait --; coverage.idle ++; if ( list.wait === 0 ) list.trial = true; userRan(); return outer; }
		list.wait = 0;

	}

	valuesList( list );
	list.had = coverage.handled + partCoverage.assisted;

	if ( list.count > 0 ) {

		slab.crossings ++;
		kernel.record_run( list.at * 4, list.count );

	}

	list.count = 0;
	current = list; between = known === false;
	if ( between ) { wrapped.lists ++; userRan(); }
	return outer;

}

const shadowFunctions = /*@__PURE__*/ new WeakSet();

/** three's own function for the objects of a shadow map: it calls nothing of the user's but onBeforeShadow and onAfterShadow, and says so ( ShadowBaseNode ). */
export function shadowFunction( f ) { shadowFunctions.add( f ); return f; }
export function isShadowFunction( f ) { return shadowFunctions.has( f ) && organOff( 'record-shadow' ) === false; }

const IDLE = 32;

/** Draws of this list were replayed ( src/wasm/bundles.js ): it is worth going on, even if no record helps. */
export function listHelped() { if ( current !== null ) current.had = - 1; }

export function recordListEnd( outer ) {

	recordShown();

	if ( current !== null ) {

		if ( coverage.handled + partCoverage.assisted !== current.had ) current.vain = 0; else if ( ++ current.vain >= IDLE ) { current.vain = IDLE - 4; current.wait = 64; }
		current.trial = false;

	}

	if ( current === null || between ) userRan(); current = outer; between = outer !== null && outer.between;

}

// ---- the turn ------------------------------------------------------------------------------------

/** Has the object moved since its uniform block was written? ASK: three has to find out. */
export function recordTurn( renderObject ) {

	const r = renderObject._record;
	if ( r === null || r.known === false ) { coverage.declined ++; return ASK; }

	const { object } = renderObject, h = r.handle, at = r.at;

	if ( current === null || renderObject.bundle !== null || object[ kSlot ] !== h || worldIsSlabs( object, h ) === false ) { coverage.declined ++; return ASK; }

	if ( MEM_U32[ at + R_RESULT ] === 0 || MEM_U32[ at + R_RVERSION ] !== MEM_U32[ ( h.f - 8 ) >>> 2 ] ) {

		coverage.again ++;
		slab.crossings ++;
		kernel.record_one( at * 4 );

	}

	current.push( at * 4 );

	const result = MEM_U32[ at + R_RESULT ];
	if ( result === ASK ) { coverage.declined ++; return ASK; }
	if ( result === SAME ) { coverage.handled ++; coverage.same ++; r.gain ++; } // ( MOVED: in recordPublish or recordRefuse )
	return result;

}

/** The number of the material's values that the object showed when it was last drawn without JavaScript ( src/wasm/batch.js ), once; 0: three's own notes are right. */
export function recordShowed( r ) { if ( MEM_U32[ r.at + R_SHOWN ] === 0 ) return false; MEM_U32[ r.at + R_SHOWN ] = 0; return true; }

/** The textures and numbers of a moved object that nobody else looks at ( an environment map's ) are the ones its bind groups have. */
export function recordTextures( renderObject ) {

	const r = renderObject._record, { textures, numbers } = r;
	if ( r.disposed !== disposed ) return false;
	for ( let i = 0; i < textures.length; i ++ ) { const b = textures[ i ], t = b.texture; if ( t === null || b.textureNode.value !== t || t.version !== b.version ) return false; }
	if ( numbers.length > 0 ) { const a = r.binding.values; for ( let i = 0; i < numbers.length; i ++ ) { const u = numbers[ i ], { node } = u.nodeUniform; if ( a[ u.offset ] !== ( node._valueNow === undefined ? u.getValue() : node._valueNow() ) ) return false; } }
	return true;

}

/** three's refresh brings `texture.matrix` up to date, which user code may look at. ( With the material's values in wasm memory: valuesTurn ) */
export function recordTransforms( renderObject ) {

	const { material } = renderObject, { recordFacts: facts } = renderObject.getMonitor();

	for ( const n of facts.matrices ) {

		const p = facts.propertyOf.get( n._textureNode ), t = p === undefined ? n._textureOf() : material[ p ];
		if ( t && t.matrixAutoUpdate === true ) t.updateMatrix();

	}

}

const _due = /*@__PURE__*/ new List(); // published, not yet copied into the pages
const _held = []; // their records: the pages stay as long

/** Nothing else has changed than the matrix, or values of the material ( then it may be SAME ): the uniform block shows the next numbers from here on. */
export function recordPublish( renderObject, backend ) {

	countPart( renderObject );
	const r = renderObject._record, { at, binding, block } = r, moved = MEM_U32[ at + R_RESULT ] === MOVED, valued = r.row !== null && valuesChanged( r );
	const parts = moved ? MEM_U32[ at + R_PARTS ] : 0;
	if ( r.row !== null ) partCoverage.materials ++;

	if ( moved ) {

		coverage.handled ++; coverage.moved ++; r.gain ++;
		MEM_U32[ at + R_VERSION ] = MEM_U32[ at + R_RVERSION ];
		MEM_U32[ at + R_RESULT ] = SAME;
		r.cw = true;

	} else if ( valued === false ) return;

	if ( block !== null && block.own === null ) {

		if ( moved ) MEM_U32[ at + R_FLAGS ] ^= K_HALF | K_DUE; // ( K_DUE was off: run() put what was due )
		if ( valued ) valuesSwap( r, true );
		_held[ _due.count ] = r;
		_due.push( at * 4 );
		block.page.mark( block.offset, block.offset + block.size );

	} else {

		binding._ahead = null; // `buffer` is written here; what else it lacks stays in `parts`
		if ( moved ) MEM_U32[ at + R_FLAGS ] ^= K_HALF;

		const b = binding.buffer, F32 = MEM_F32, w = at + R_BYTES, n = w + 16, { world, normal } = r;
		if ( ( parts & P_NORMAL ) !== 0 && normal.index < world.index ) binding.addUniformUpdateRange( normal );
		if ( moved ) binding.addUniformUpdateRange( world );
		if ( ( parts & P_NORMAL ) !== 0 && normal.index > world.index ) binding.addUniformUpdateRange( normal );
		if ( valued ) { valuesSwap( r, false ); binding.updateRanges.sort( ( x, y ) => x.start - y.start ); }

		if ( moved ) for ( let i = 0, o = world.offset; i < 16; i ++ ) b[ o + i ] = F32[ w + i ];
		if ( ( parts & P_NORMAL ) !== 0 ) for ( let c = 0, o = normal.offset; c < 12; c += 4 ) { b[ o + c ] = F32[ n + c ]; b[ o + c + 1 ] = F32[ n + c + 1 ]; b[ o + c + 2 ] = F32[ n + c + 2 ]; }

		backend.updateBinding( binding );
		binding.clearUpdateRanges();

	}

	r.parts |= parts;
	binding._ahead = r;

}

/** What was published goes into the pages of the uniform pool: before anybody reads or writes them. */
export function recordSettle() {

	if ( _due.count === 0 ) return;
	slab.crossings ++;
	kernel.record_put( _due.at * 4, _due.count );
	_held.fill( null, 0, _due.count );
	_due.count = 0;

}

/** `binding.values` or `binding.buffer` is asked for while the record is ahead of them. */
export function catchUp( binding ) {

	const r = binding._ahead, { at, world, normal } = r, F64 = MEM_F64, parts = r.parts | MEM_U32[ at + R_BEHIND ], stays = r.auto || r.joined;
	if ( stays && parts === 0 && ( r.row === null || valuesBehind( r ) === false ) ) return;
	binding._ahead = null; r.parts = MEM_U32[ at + R_BEHIND ] = 0;

	const a = binding.values, b = binding.buffer;
	const from = ( at + R_HALF >>> 1 ) + ( MEM_U32[ at + R_FLAGS ] & K_HALF ) * 25;

	if ( ( parts & P_WORLD ) !== 0 ) for ( let i = 0, o = world.offset; i < 16; i ++ ) b[ o + i ] = a[ o + i ] = F64[ from + i ];
	if ( ( parts & P_NORMAL ) !== 0 ) for ( let i = 0; i < 9; i ++ ) { const o = normal.offset + ( i / 3 | 0 ) * 4 + i % 3; b[ o ] = a[ o ] = F64[ from + 16 + i ]; }
	if ( r.row !== null ) valuesCatchUp( r, a, b );
	if ( stays ) binding._ahead = r;

}

function countPart( { object, material } ) {

	if ( material.isShadowPassMaterial === true ) partCoverage.shadow ++;
	if ( object.isInstancedMesh === true ) partCoverage.instances ++;
	else if ( object.isSprite === true ) partCoverage.sprites ++;

}

/** The front face of the object's current matrix: 1 clockwise, 0 not, -1 not known here. */
export function recordFace( renderObject ) {

	let r = renderObject._record;
	if ( r === null || r.known === false ) { r = renderObject._assist; if ( r === null || r.fresh === false || r.cw === false || current === null ) return - 1; partCoverage.faces ++; }
	if ( r.cw === false || current === null ) return - 1;
	const h = r.handle;
	if ( MEM_U32[ r.at + R_VERSION ] !== MEM_U32[ ( h.f - 8 ) >>> 2 ] || worldIsSlabs( renderObject.object, h ) === false ) return - 1;
	return ( MEM_U32[ r.at + R_FLAGS ] & K_CW ) !== 0 ? 1 : 0;

}

// The nodes modelWorldMatrix and modelNormalMatrix are shared by all materials: in three they show the object that was refreshed last. Of an object the kernel
// answered for they are told only if somebody may look: before user code runs, and before three goes on.

let _worldOf = null, _worldIn = null, _normalOf = null, _normalAt = null; // the object and its uniform; the record whose current half has the numbers

export function recordShows( renderObject ) {

	const r = renderObject._record;
	_worldOf = renderObject.object; _worldIn = r.world.nodeUniform.node;
	if ( r.normal !== null ) { _normalOf = r.normal.nodeUniform.node; _normalAt = r; }

}

export function recordShown() {

	if ( _worldOf === null ) return;
	const o = _worldOf, w = _worldIn, n = _normalOf, r = _normalAt;
	_worldOf = _worldIn = _normalOf = _normalAt = null;

	w.value = worldRead( o ); w[ kLive ] = liveHandle( o, w.value );

	if ( n !== null ) {

		const e = n.value.elements, F64 = MEM_F64, from = ( r.at + R_HALF >>> 1 ) + ( MEM_U32[ r.at + R_FLAGS ] & K_HALF ) * 25 + 16;
		for ( let i = 0; i < 9; i ++ ) e[ i ] = F64[ from + i ];

	}

}

/** Learning costs about as much as it saves at one draw. An object that was learned some times on end, and each time something else had changed before the
 * next draw, is left to three for a while, longer each time, 256 refreshes at most. Switch: 'record-backoff'. */
export function recordRests( r ) {

	if ( r === null || r.vain < 4 || ( current !== null && current.trial ) || organOff( 'record-backoff' ) ) return false;
	if ( r.wait === 0 ) r.wait = r.vain < 8 ? 1 << r.vain : 256;
	if ( -- r.wait === 0 ) return false;
	coverage.rests ++;
	return true;

}

// ---- three takes over, and gives back --------------------------------------------------------------

/** three compares and writes from here on: the observer's matrix is the one the block shows. */
export function recordForget( renderObject ) {

	const r = renderObject._record;
	if ( r === null || r.known === false ) return;

	r.known = false; r.auto = false;
	if ( r.gain > 0 || ( MEM_U32[ r.at + R_FLAGS ] & K_USED ) !== 0 ) r.vain = 0; else r.vain ++;
	const { at, data } = r, F64 = MEM_F64, e = data.worldMatrix.elements;
	const from = ( at + R_HALF >>> 1 ) + ( MEM_U32[ at + R_FLAGS ] & K_HALF ) * 25;
	for ( let i = 0; i < 16; i ++ ) e[ i ] = F64[ from + i ];
	data.worldStamp = - 1;
	MEM_U32[ at + R_FLAGS ] &= ~ K_KNOWN; // the numbers stay until it is learned again: binding.values may still want them
	MEM_U32[ at + R_RESULT ] = 0;

}

/** MOVED, but something else has changed too, or may have. */
export function recordRefuse( renderObject ) { coverage.declined ++; recordForget( renderObject ); }

/** SAME, but something else has changed or may have. */
export function recordTakeBack( renderObject ) { coverage.handled --; coverage.same --; renderObject._record.gain --; recordRefuse( renderObject ); }

/** Shadow pass: every number of the block is what the shadow material says at this turn ( some are the drawn object's own material's, lent to it ). */
export function recordScalars( renderObject ) {

	const { scalars } = renderObject._record, { material } = renderObject;
	for ( let i = 0; i < scalars.length; i += 2 ) if ( material[ scalars[ i ] ] !== scalars[ i + 1 ] ) return false;
	return true;

}

/** Shadow pass, and the object has not moved: three would have refreshed it all the same. */
export function recordSame( renderObject ) { countPart( renderObject ); }

// ---- assist: three refreshes the object whole, with the kernel's numbers ----------------------------------
//
// Skinned meshes, morphs, batches and dynamic instances are refreshed at every draw, for what else they bring. three's code does that, unchanged; only
// "has the world matrix changed" and the normal matrix come from the kernel. Each number is checked where it is used: the slot's version, and that the
// uniform shows the object's own matrix. Where that fails three's lines run. Nothing depends on the epoch.

let assist = null; // the record of the object three is refreshing now
let took = 0; // P_WORLD, P_NORMAL: what of it three has used
let began = null, beganAt = 0; // the object three is refreshing whole, and its slot's version when that began

const isCurrent = r => MEM_U32[ r.at + R_RVERSION ] === MEM_U32[ ( r.handle.f - 8 ) >>> 2 ] && worldWritten( r.handle ) === false;

function wantsAssist( { object, bundle } ) {

	if ( bundle !== null ) return false;
	if ( object.isSkinnedMesh === true || object.morphTargetInfluences ) return on.skins;
	return ( object.isInstancedMesh === true || object.isBatchedMesh === true ) && on.instances;

}

/** Right before three updates the nodes and bindings of an object it refreshes whole. */
export function assistBegin( renderObject ) {

	assist = null; took = 0; began = null;
	answers.normal = assistNormal;
	if ( current === null || wantsAssist( renderObject ) === false ) { if ( renderObject._assist !== null ) renderObject._assist.fresh = false; return; }

	const { object } = renderObject, h = object[ kSlot ], r = renderObject._assist;
	if ( h === undefined || h.wv < 0 ) { if ( r !== null ) r.fresh = false; return; }
	began = renderObject; beganAt = MEM_U32[ ( h.f - 8 ) >>> 2 ];
	if ( r === null || r.fresh === false ) return;

	r.fresh = false; // until assistEnd
	if ( r.handle !== h || r.bindings !== renderObject.getBindings() || worldIsSlabs( object, h ) === false ) return;

	if ( MEM_U32[ r.at + R_RESULT ] === 0 || isCurrent( r ) === false ) {

		coverage.again ++;
		slab.crossings ++;
		kernel.record_one( r.at * 4 );

	}

	if ( MEM_U32[ r.at + R_RESULT ] !== ASK ) assist = r;

}

const nextHalf = r => ( r.at + R_HALF >>> 1 ) + ( ( MEM_U32[ r.at + R_FLAGS ] & K_HALF ) ^ ( MEM_U32[ r.at + R_RESULT ] === MOVED ? 1 : 0 ) ) * 25;

/** modelNormalMatrix: Matrix3.getNormalMatrix( object.matrixWorld ), if the kernel has it. */
export function assistNormal( object, target ) {

	const r = assist;
	if ( r === null || r.normal === null || object[ kSlot ] !== r.handle || isCurrent( r ) === false ) return false;
	const e = target.elements, from = nextHalf( r ) + 16, F64 = MEM_F64;
	for ( let i = 0; i < 9; i ++ ) e[ i ] = F64[ from + i ];
	took |= P_NORMAL;
	return true;

}

/** UniformsGroup.updateMatrix4 for the world matrix: 0 the block shows it, 1 it has been written, -1 not known here. */
export function assistWorld( binding, uniform ) {

	const r = assist;
	if ( r === null || r.world !== uniform || r.binding !== binding || isCurrent( r ) === false || uniform.getValue() !== r.handle.mw || isCurrent( r ) === false ) return - 1;

	took |= P_WORLD;
	if ( MEM_U32[ r.at + R_RESULT ] === SAME ) return 0;

	const a = binding.values, b = binding.buffer, from = nextHalf( r ), F64 = MEM_F64;
	for ( let i = 0, o = uniform.offset; i < 16; i ++ ) b[ o + i ] = a[ o + i ] = F64[ from + i ];
	return 1;

}

/** three is done with it. `whole`: it was a refresh of everything. */
export function assistEnd( renderObject, whole ) {

	const r = assist, same = began === renderObject; assist = began = null;
	if ( whole === false || same === false ) return; // ( another refresh ran inside this one )

	const { _record: own } = renderObject;
	if ( current === null || ( own !== null && own.known === true ) || wantsAssist( renderObject ) === false ) return; // ( fresh is false )

	if ( r !== null && r === renderObject._assist && isCurrent( r ) && ( took & P_WORLD ) !== 0 && ( r.normal === null || ( took & P_NORMAL ) !== 0 ) ) {

		if ( MEM_U32[ r.at + R_RESULT ] === MOVED ) {

			MEM_U32[ r.at + R_VERSION ] = MEM_U32[ r.at + R_RVERSION ];
			MEM_U32[ r.at + R_FLAGS ] ^= K_HALF;
			MEM_U32[ r.at + R_RESULT ] = SAME;
			r.cw = true;

		}

		partCoverage.assisted ++;
		if ( renderObject.object.isSkinnedMesh === true || renderObject.object.morphTargetInfluences ) partCoverage.skins ++;
		r.fresh = true;

	} else if ( assistLearn( renderObject ) === false ) return;

	current.push( renderObject._assist.at * 4 );

}

function assistLearn( renderObject ) {

	const { object } = renderObject, h = object[ kSlot ];
	if ( h === undefined || h.wv < 0 || worldIsSlabs( object, h ) === false ) return false;
	if ( MEM_U32[ ( h.f - 8 ) >>> 2 ] !== beganAt ) return false; // it moved meanwhile: the block may have the normal matrix of before

	let r = renderObject._assist;

	if ( r === null || r.bindings !== renderObject.getBindings() ) {

		const observer = renderObject.getMonitor();
		if ( observer.assistFacts === undefined ) observer.assistFacts = matrixNodes( renderObject.getNodeBuilderState() );
		const found = observer.assistFacts === null ? null : findMatrices( renderObject, observer.assistFacts );
		if ( found === null || ( r === null && ( r = newRecord() ) === null ) ) return false;
		renderObject._assist = r;
		r.bindings = renderObject.getBindings(); r.binding = found.binding; r.world = found.world; r.normal = found.normal;

	}

	if ( r.normal !== null && known( r.normal.nodeUniform.node ) === false ) return false; // user code has put its own update in
	r.handle = h; r.cw = false;
	return r.fresh = takeOver( r, h );

}

// the nodes of the two matrices. null: there is no world matrix, or not by three's own node
function matrixNodes( state ) {

	let world = null, normal = null;

	for ( const n of state.updateNodes ) {

		if ( n === modelNormalMatrix ) { if ( known( n ) ) normal = n; }
		else if ( n.constructor === ModelNode && n.scope === ModelNode.WORLD_MATRIX && known( n ) ) { if ( world !== null ) return null; world = n.uniformNode; }

	}

	return world === null ? null : { world, normal };

}

function findMatrices( renderObject, facts ) {

	let binding = null, world = null, normal = null;

	for ( const group of renderObject.getBindings() ) for ( const b of group.bindings ) {

		if ( b.isNodeUniformsGroup !== true || b.groupNode !== objectGroup ) continue;

		for ( const u of b.uniforms ) {

			const { node } = u.nodeUniform;
			if ( node === facts.world ) { if ( world !== null || u.isMatrix4Uniform !== true ) return null; world = u; binding = b; }
			else if ( node === facts.normal ) { if ( normal !== null || u.isMatrix3Uniform !== true ) return null; normal = u; }

		}

		if ( normal !== null && binding !== b ) return null;

	}

	return world === null ? null : { binding, world, normal };

}

// the kernel's current half becomes what the block shows, if that is the object's present matrix
function takeOver( r, h ) {

	if ( valuesDue( r ) ) recordSettle();
	if ( ( MEM_U32[ r.at + R_FLAGS ] & K_DUE ) !== 0 ) recordSettle(); // published and still to be copied into the page: three saw the block as it should be, and wrote nothing
	const { at, binding, world, normal } = r, a = binding.values, x = h.x + XF_WORLD, to = at + R_HALF >>> 1, F64 = MEM_F64, U32 = MEM_U32;
	U32[ at + R_FLAGS ] = 0; U32[ at + R_RESULT ] = 0;
	for ( let i = 0, o = world.offset; i < 16; i ++ ) if ( a[ o + i ] !== F64[ x + i ] ) return false; // ( NaN: never )

	for ( let i = 0, o = world.offset; i < 16; i ++ ) F64[ to + i ] = a[ o + i ];
	for ( let i = 0; i < 9; i ++ ) F64[ to + 16 + i ] = normal === null ? 0 : a[ normal.offset + ( i / 3 | 0 ) * 4 + i % 3 ];

	U32[ at + R_SLOT ] = h.i;
	U32[ at + R_VERSION ] = U32[ ( h.f - 8 ) >>> 2 ];
	U32[ at + R_FLAGS ] = K_KNOWN | ( normal === null ? 0 : K_NORMAL );
	return true;

}

/** The record is in no plan any more: the kernel leaves it alone. */
export function recordLeave( binding ) {

	const r = binding._ahead;
	if ( r !== null && r.joined ) { catchUp( binding ); binding._ahead = null; r.joined = false; MEM_U32[ r.at + R_SERIAL ] = 0; }

}

function free1( r ) {

	MEM_U32[ r.at + R_SERIAL ] = MEM_U32[ r.at + R_SHOWN ] = 0;
	MEM_U32[ r.at + R_FLAGS ] = 0;
	MEM_U32[ r.at + R_RESULT ] = 0;
	left.unregister( r );
	valuesFree( r.mem );
	free.push( r.at );

}

export function recordFree( renderObject ) {

	if ( renderObject._assist !== null ) { if ( assist === renderObject._assist ) assist = null; free1( renderObject._assist ); renderObject._assist = null; }

	const r = renderObject._record;
	if ( r === null ) return;
	recordShown();
	recordSettle(); // the page may still be read by commands already recorded
	r.auto = false;
	if ( r.binding !== null && r.binding._ahead === r ) catchUp( r.binding );
	free1( r );
	renderObject._record = null;

}

// What the node graph of a builder state does per object. null: something we do not know, which may be the user's.
// uniforms: nodes of the object's block that show plain values of its material, which the observer watches.
export function known( n ) {

	const s = n._stockUpdates;
	return s !== undefined ? n.update === s[ 0 ] && n.updateReference === s[ 1 ] : Object.hasOwn( n, 'update' ) === false && Object.hasOwn( n, 'updateReference' ) === false;

}

function classify( state, watched ) {

	const { OBJECT } = NodeUpdateType;
	for ( const n of state.updateBeforeNodes ) if ( n.updateBeforeType === OBJECT ) return null;
	for ( const n of state.updateAfterNodes ) if ( n.updateAfterType === OBJECT ) return null;

	const facts = { world: null, normal: null, uniforms: new Set(), properties: [], matrices: [], nodes: [], updates: [], environment: false, center: false, propertyOf: new Map(), odd: false };

	for ( const n of state.updateNodes ) {

		if ( n.updateType !== OBJECT ) continue;
		if ( known( n ) === false ) return null;
		facts.nodes.push( n ); facts.updates.push( n.update, n.updateReference );

		if ( n === modelNormalMatrix ) facts.normal = n;
		else if ( n === materialEnvIntensity || n === materialEnvRotation ) { facts.uniforms.add( n ); facts.environment = true; }
		else if ( n === materialRefractionRatio ) facts.uniforms.add( n );
		else if ( n._textureOf !== undefined ) { facts.uniforms.add( n ); facts.matrices.push( n ); }
		else if ( n._valueNow !== undefined ) continue; // ( WebGL: is a texture upside down )
		else if ( n.constructor === UniformGroupNode ) continue;
		else if ( n.constructor === ModelNode && n.scope === ModelNode.WORLD_MATRIX ) facts.world = n.uniformNode;
		else if ( n.constructor === MaterialReferenceNode && n.material === null && n.properties.length === 1 && watched.includes( n.property ) ) { facts.uniforms.add( n.node ); facts.properties.push( n.property ); facts.propertyOf.set( n.node, n.property ); }
		else if ( n.constructor === ReferenceBaseNode && n.object === null && n.property === 'center' && n.node !== null ) { facts.uniforms.add( n.node ); facts.center = true; } // ( a sprite's )
		else if ( n.constructor === ReferenceNode && n.node !== null && n.node.groupNode !== undefined && n.node.groupNode !== objectGroup ) continue; // ( a light's shadow: in the block of the render )
		else return null;

	}

	return facts;

}

function factsOf( renderObject, watched ) {

	const observer = renderObject.getMonitor(); // one for each builder state
	if ( observer.recordFacts === undefined ) observer.recordFacts = classify( renderObject.getNodeBuilderState(), watched );
	return observer.recordFacts;

}

/**
 * three has refreshed the object. `before`, `ran`: the epoch, and the frame's count of node updates, when it began. `whole`: its own uniforms too. `nested`: one of its
 * updates has rendered or computed. Nodes that had their turn before it may have had another one in there, and three runs them again at the next object.
 */
export function recordRefreshed( renderObject, nodeFrame, before, ran, whole, nested ) {

	if ( current === null ) { assistEnd( renderObject, whole ); return; }
	const observer = renderObject.getMonitor();
	let facts = factsOf( renderObject, observer.refreshUniforms );

	// user code may have put a callback of its own into one of the nodes since: whoever it is from, the epoch has moved, and this comes before the next moved object

	if ( facts !== null && ( observer.syncedRender !== nodeFrame.renderId || observer.syncedEpoch !== epoch ) && stillKnown( facts ) === false ) facts = observer.recordFacts = null;

	if ( facts === null || nodeFrame.ran !== ran ) userRan();

	if ( nodeFrame.again === true ) nodeFrame.again = false; // an update that three tries again at the next object
	else if ( facts !== null && nested === false ) { observer.syncedRender = nodeFrame.renderId; observer.syncedEpoch = epoch; observer.syncedRenders = renders; }

	if ( whole && facts !== null ) observer.learn( renderObject, before );
	assistEnd( renderObject, whole );

}

/** Have the updates that come once a render run, and are the uniforms of the render written, for the objects with these nodes? */
export function recordSynced( observer, renderObject, renderId ) {

	if ( observer.syncedRender !== renderId ) return false;
	if ( observer.syncedEpoch === epoch ) return true;
	if ( between === false || observer.syncedRenders !== renders ) return false;
	const { recordFacts: facts } = observer;
	if ( facts === null || facts === undefined ) return false;
	if ( stillKnown( facts ) === false ) return false;

	const r = renderObject._record;
	if ( r === null || r.bindings !== renderObject.getBindings() ) return false;
	if ( r.shared === null ) r.shared = sharedOf( r.bindings );

	for ( let i = 0; i < r.shared.length; i ++ ) { // ( `group.needsUpdate = true`: written at the next object three refreshes )

		const b = r.shared[ i ], g = b.groupData;
		if ( g === undefined || g.of !== b || g.version !== b.groupNode.version ) return false;

	}

	return true;

}

/** known(), for each of the nodes, at the price of a comparison. */
function stillKnown( { nodes, updates } ) {

	for ( let i = 0; i < nodes.length; i ++ ) { const n = nodes[ i ]; if ( n.update !== updates[ i * 2 ] || n.updateReference !== updates[ i * 2 + 1 ] ) return false; }
	return true;

}

/** What an object's bindings share with others and is written once a render. */
function sharedOf( bindings ) {

	const shared = [];
	for ( const group of bindings ) for ( const b of group.bindings ) { const { groupNode } = b; if ( groupNode !== undefined && groupNode.shared === true && groupNode.updateType !== NodeUpdateType.OBJECT ) shared.push( b ); }
	return shared;

}

const LENT = [ 'alphaTest', 'alphaMap', 'displacementMap', 'displacementScale', 'displacementBias' ]; // see Renderer.renderObject

/**
 * three has just refreshed the object by its own code, and nothing ran since that could have changed what it read. `data` and `material` are the observer's
 * ( matrix ) and current; `material` null: that of a shadow map. Returns whether the kernel may answer for the object from here.
 * `late`: three has looked at it and found nothing to do. Then nothing is taken on trust: what the block shows is compared with what a refresh would write.
 * ( A binding that was given another texture was brought up to date with it, and has version -1 until the next refresh. )
 */
export function recordLearn( renderObject, watched, data, material, backend, late = false ) {

	if ( current === null ) return false; // a list that is three's, or that rests

	const { object, scene } = renderObject;
	const sprite = object.isSprite === true && on.sprites && object.center.isVector2 === true, instances = object.isInstancedMesh === true;
	if ( renderObject.bundle !== null || ( object.isMesh !== true && object.isLine !== true && object.isPoints !== true && sprite === false ) ||
		object.isSkinnedMesh === true || object.isBatchedMesh === true || ( object.center !== undefined && sprite === false ) || object.morphTargetInfluences ) return false;
	if ( instances && ( on.instances === false || object.morphTexture !== null || ( material !== null && renderObject.getMonitor().hasDynamicInstancing( object ) ) ) ) return false;

	const h = object[ kSlot ];
	if ( h === undefined || h.wv < 0 || worldIsSlabs( object, h ) === false || recordRests( renderObject._record ) ) return false;

	const facts = factsOf( renderObject, watched );
	if ( facts === null || facts.world === null || facts.odd === true ) return false;
	if ( facts.environment && scene.environmentNode ) return false; // its rotation is not watched
	if ( facts.center && sprite === false ) return false;

	// an override material is lent these for each object: looking at it once does not tell

	const lendable = material !== null && facts.properties.some( p => LENT.includes( p ) );
	if ( lendable && ( renderObject._sourceMaterial !== null || wasLent( renderObject.material ) ) ) return false;

	let r = renderObject._record;

	if ( r === null || r.binding === null || r.bindings !== renderObject.getBindings() ) {

		const found = look( renderObject, facts );
		if ( found === null ) { facts.odd = true; return false; }
		if ( r === null && ( r = newRecord() ) === null ) return false;
		renderObject._record = r;
		r.bindings = renderObject.getBindings(); r.shared = null;
		r.binding = found.binding; r.world = found.world; r.normal = found.normal; r.maps = found.maps; r.numbers = found.numbers;

	}

	// textures: the material's are watched with it; the others are looked at when the object has moved

	if ( material === null ) { // a shadow map: the two matrices and numbers of the material, nothing else

		if ( r.maps.length > 0 || r.numbers.length > 0 ) return false;
		const scalars = [], shown = r.binding.values;

		for ( const u of r.binding.uniforms ) {

			if ( u === r.world || u === r.normal ) continue;
			const p = facts.propertyOf.get( u.nodeUniform.node ), v = shown[ u.offset ];
			if ( p === undefined || u.isNumberUniform !== true || renderObject.material[ p ] !== v ) return false;
			scalars.push( p, v );

		}

		r.scalars = scalars;

	}

	// its values: in wasm memory, or by the observer's notes

	const row = material === null || on.materials === false ? null : valuesFind( r, renderObject, facts );
	const properties = material === null || row !== null ? facts.properties : renderObject.getMonitor().materialNote( material ).data.properties, own = t => { for ( let i = 0; i < properties.length; i ++ ) if ( renderObject.material[ properties[ i ] ] === t ) return true; return false; };
	const textures = [];

	for ( const p of facts.properties ) if ( properties.includes( p ) === false ) return false;

	for ( const n of facts.matrices ) if ( own( late ? valueFor( n._textureNode, facts, material ) : n._textureOf() ) === false ) return false;

	if ( late ) for ( const b of r.maps ) if ( b.texture !== null && b.version === - 1 && r.maps.some( c => c.isSampledTexture === true && c.texture === b.texture && c.generation === b.texture.version ) ) b.version = b.texture.version;

	for ( const b of r.maps ) {

		const t = b.texture;
		if ( ( late ? valueFor( b.textureNode, facts, material ) : b.textureNode.value ) !== t || t === null || b.version !== t.version || t.isStorageTexture === true || t.isVideoTexture === true || t.isExternalTexture === true ) return false;
		if ( own( t ) === false ) textures.push( b );

	}

	if ( late && ( row === null || ( facts.environment && showsEnvironment( r.binding, material, scene ) === false ) || texturesAre( r.maps, renderObject.renderer._textures ) === false ) ) return false;

	// the block shows the object's present matrix?

	if ( takeOver( r, h ) === false ) return false;
	const { at, binding, world, normal } = r, U32 = MEM_U32;

	const block = backend.get( binding ), page = block.page, pooled = page !== undefined && page.address !== 0;
	r.block = pooled ? block : null;
	const base = pooled ? page.address + block.offset : 0;

	U32[ at + R_DST ] = pooled ? base + world.offset * 4 : 0;
	U32[ at + R_DST + 1 ] = pooled && normal !== null ? base + normal.offset * 4 : 0;

	valuesLearn( r, row, base );
	r.lendable = lendable;
	r.handle = h; r.data = data; r.textures = textures; r.disposed = disposed;
	r.cw = false; r.parts = 0; r.gain = 0; r.known = true;
	r.joined = false; U32[ at + R_BEHIND ] = U32[ at + R_SERIAL ] = 0; // ( R_SHOWN stays: three's notes are still behind )
	coverage.learned ++;
	current.push( at * 4 );
	return true;

}

// The texture that a refresh would put into the node: the node has that of the object that was refreshed last.
function valueFor( node, facts, material ) {

	let n = node;
	while ( n.referenceNode !== null && n.referenceNode !== undefined ) n = n.referenceNode;
	const p = facts.propertyOf.get( n );
	return p === undefined ? node.value : material[ p ];

}

const _turned = /*@__PURE__*/ new Matrix4();

/** As the two nodes in MaterialProperties.js. */
function showsEnvironment( { uniforms, values }, material, scene ) {

	for ( const u of uniforms ) {

		const { node } = u.nodeUniform, { offset } = u;

		if ( node === materialEnvIntensity ) { if ( values[ offset ] !== ( material.envMap ? material.envMapIntensity : scene.environmentIntensity ) ) return false; }
		else if ( node === materialEnvRotation ) {

			const rotation = scene.environment !== null && material.envMap === null ? scene.environmentRotation : material.envMapRotation;
			if ( rotation ) _turned.makeRotationFromEuler( rotation ).transpose(); else _turned.identity();
			for ( let i = 0; i < 16; i ++ ) if ( values[ offset + i ] !== _turned.elements[ i ] ) return false;

		}

	}

	return true;

}

/** The maps are those on the GPU: none was disposed since. */
export function texturesAre( maps, textures ) {

	for ( const b of maps ) if ( b.isSampledTexture === true && ( textures.has( b.texture ) === false || textures.get( b.texture ).generation !== b.generation ) ) return false;
	return true;

}

// The object's uniform block, with only what we know in it. null: three's.
function look( renderObject, facts ) {

	let binding = null, world = null, normal = null;
	const maps = [], numbers = [];

	for ( const group of renderObject.getBindings() ) {

		for ( const b of group.bindings ) {

			const { groupNode } = b;
			if ( groupNode === undefined ) return null;
			if ( groupNode.shared === true && groupNode.updateType !== NodeUpdateType.OBJECT ) continue; // written once per render, for all
			if ( groupNode !== objectGroup ) return null;

			if ( b.isSampledTexture === true || b.isSampler === true ) maps.push( b );
			else if ( b.isNodeUniformsGroup === true && binding === null ) binding = b;
			else return null;

		}

	}

	if ( binding === null ) return null;

	for ( const u of binding.uniforms ) {

		const { node } = u.nodeUniform;
		if ( node === facts.world ) { if ( world !== null || u.isMatrix4Uniform !== true ) return null; world = u; }
		else if ( node === facts.normal ) { if ( normal !== null || u.isMatrix3Uniform !== true ) return null; normal = u; }
		else if ( facts.uniforms.has( node ) === false ) { if ( u.isNumberUniform !== true ) return null; numbers.push( u ); }

	}

	return world === null ? null : { binding, world, normal, maps, numbers };

}
