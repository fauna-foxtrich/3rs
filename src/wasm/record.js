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
// Nothing runs on import. Memory: 544 bytes per render object, in chunks that are reused and not given back.

import { slab, organOff, worldIsSlabs, worldRead, liveHandle, kLive, kSlot, MEM_U32, MEM_F64, MEM_F32, XF_WORLD } from './slab.js';
import ModelNode, { modelNormalMatrix } from '../nodes/accessors/ModelNode.js';
import { materialEnvIntensity, materialEnvRotation, materialRefractionRatio } from '../nodes/accessors/MaterialProperties.js';
import MaterialReferenceNode from '../nodes/accessors/MaterialReferenceNode.js';
import ReferenceNode from '../nodes/accessors/ReferenceNode.js';
import UniformGroupNode, { objectGroup } from '../nodes/core/UniformGroupNode.js';
import { NodeUpdateType } from '../nodes/core/constants.js';

// u32 words of a record, see record.rs
export const R_SLOT = 0, R_VERSION = 1, R_FLAGS = 2, R_RESULT = 3, R_RVERSION = 4, R_PARTS = 5, R_DST = 6, R_HALF = 8, R_BYTES = 108, R_WORDS = 136;
export const K_HALF = 1, K_KNOWN = 2, K_NORMAL = 4, K_CW = 8, K_DUE = 16;
export const P_WORLD = 1, P_NORMAL = 2;
const CHUNK = 64;

export const SAME = 1, MOVED = 2, ASK = 3; // ( 0: not computed )

/** What needsRefresh answers for an object of which only the matrix has changed, beside three's RenderObjectRefreshType ( 0 to 2 ). */
export const MATRIX = 3;

/** Turns of objects outside bundles: answered by the kernel / by three. `same` + `moved` = `handled`; `again`: run a second time, at the turn. */
export const coverage = { handled: 0, declined: 0, same: 0, moved: 0, learned: 0, again: 0 };

/** Moves whenever code that can be the user's has run inside a render: what was checked before is not known any more. */
export let epoch = 0;
export function userRan() { epoch = ( epoch + 1 ) | 0; }

/** Counts disposed textures: a bind group may name one. */
let disposed = 0;
export function textureGone() { disposed ++; }
export { disposed as disposedTextures };

const free = [];
const left = /*@__PURE__*/ new FinalizationRegistry( at => { MEM_U32[ at + R_FLAGS ] = 0; free.push( at ); } ); // a renderer that was dropped, not disposed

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
		this.parts = 0; // what binding.values, and perhaps binding.buffer, does not have yet

	}

}

export function newRecord() {

	if ( free.length === 0 ) {

		const at = slab.tryMalloc( CHUNK * R_WORDS * 4 ) >>> 2;
		if ( at === 0 ) return null;
		for ( let i = CHUNK - 1; i >= 0; i -- ) free.push( at + i * R_WORDS );

	}

	const r = new Record( free.pop() );
	left.register( r, r.at, r );
	return r;

}

// ---- lists of record addresses in wasm memory ----------------------------------------------------

class List {

	constructor() { this.at = 0; this.size = 0; this.count = 0; }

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

/** Before a render list is drawn. `known`: by three's own function. Returns what recordListEnd wants back. */
export function recordList( context, renderList, known ) {

	const outer = current;
	current = null;
	if ( known === false || slab.kernel === null || organOff( 'record' ) ) { userRan(); return outer; }

	let of = lists.get( context );
	if ( of === undefined ) lists.set( context, of = new WeakMap() );
	let list = of.get( renderList );

	if ( list === undefined ) {

		of.set( renderList, list = new List() );
		registry.register( renderList, list );

	}

	if ( list.count > 0 ) {

		slab.crossings ++;
		slab.kernel.record_run( list.at * 4, list.count );

	}

	list.count = 0;
	current = list;
	return outer;

}

export function recordListEnd( outer ) { recordShown(); if ( current === null ) userRan(); current = outer; }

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
		slab.kernel.record_one( at * 4 );

	}

	current.push( at * 4 );

	const result = MEM_U32[ at + R_RESULT ];
	if ( result === ASK ) { coverage.declined ++; return ASK; }
	if ( result === SAME ) { coverage.handled ++; coverage.same ++; } // ( MOVED: in recordPublish or recordRefuse )
	return result;

}

/** The textures and numbers of a moved object that nobody else looks at ( an environment map's ) are the ones its bind groups have. */
export function recordTextures( renderObject ) {

	const r = renderObject._record, { textures, numbers } = r;
	if ( r.disposed !== disposed ) return false;
	for ( let i = 0; i < textures.length; i ++ ) { const b = textures[ i ], t = b.texture; if ( b.textureNode.value !== t || t.version !== b.version ) return false; }
	if ( numbers.length > 0 ) { const a = r.binding.values; for ( let i = 0; i < numbers.length; i ++ ) { const u = numbers[ i ], { node } = u.nodeUniform; if ( a[ u.offset ] !== ( node._valueNow === undefined ? u.getValue() : node._valueNow() ) ) return false; } }
	return true;

}

const _due = /*@__PURE__*/ new List(); // published, not yet copied into the pages
const _held = []; // their records: the pages stay as long

/** MOVED, and nothing else has changed: the uniform block shows the next numbers from here on. */
export function recordPublish( renderObject, backend ) {

	coverage.handled ++; coverage.moved ++;
	const r = renderObject._record, { at, binding, block } = r, parts = MEM_U32[ at + R_PARTS ];

	MEM_U32[ at + R_VERSION ] = MEM_U32[ at + R_RVERSION ];
	MEM_U32[ at + R_RESULT ] = SAME;
	r.cw = true;

	if ( block !== null && block.own === null ) {

		MEM_U32[ at + R_FLAGS ] ^= K_HALF | K_DUE; // ( K_DUE was off: run() put what was due )
		_held[ _due.count ] = r;
		_due.push( at * 4 );
		block.page.mark( block.offset, block.offset + block.size );

	} else {

		binding._ahead = null; // `buffer` is written here; what else it lacks stays in `parts`
		MEM_U32[ at + R_FLAGS ] ^= K_HALF;

		const b = binding.buffer, F32 = MEM_F32, w = at + R_BYTES, n = w + 16, { world, normal } = r;
		if ( ( parts & P_NORMAL ) !== 0 && normal.index < world.index ) binding.addUniformUpdateRange( normal );
		binding.addUniformUpdateRange( world );
		if ( ( parts & P_NORMAL ) !== 0 && normal.index > world.index ) binding.addUniformUpdateRange( normal );

		for ( let i = 0, o = world.offset; i < 16; i ++ ) b[ o + i ] = F32[ w + i ];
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
	slab.kernel.record_put( _due.at * 4, _due.count );
	_held.fill( null, 0, _due.count );
	_due.count = 0;

}

/** `binding.values` or `binding.buffer` is asked for while the record is ahead of them. */
export function catchUp( binding ) {

	const r = binding._ahead, { at, parts, world, normal } = r, F64 = MEM_F64;
	binding._ahead = null; r.parts = 0;

	const a = binding.values, b = binding.buffer;
	const from = ( at + R_HALF >>> 1 ) + ( MEM_U32[ at + R_FLAGS ] & K_HALF ) * 25;

	if ( ( parts & P_WORLD ) !== 0 ) for ( let i = 0, o = world.offset; i < 16; i ++ ) b[ o + i ] = a[ o + i ] = F64[ from + i ];
	if ( ( parts & P_NORMAL ) !== 0 ) for ( let i = 0; i < 9; i ++ ) { const o = normal.offset + ( i / 3 | 0 ) * 4 + i % 3; b[ o ] = a[ o ] = F64[ from + 16 + i ]; }

}

/** The front face of the object's current matrix: 1 clockwise, 0 not, -1 not known here. */
export function recordFace( renderObject ) {

	const r = renderObject._record;
	if ( r === null || r.known === false || r.cw === false || current === null ) return - 1;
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

// ---- three takes over, and gives back --------------------------------------------------------------

/** three compares and writes from here on: the observer's matrix is the one the block shows. */
export function recordForget( renderObject ) {

	const r = renderObject._record;
	if ( r === null || r.known === false ) return;

	r.known = false;
	const { at, data } = r, F64 = MEM_F64, e = data.worldMatrix.elements;
	const from = ( at + R_HALF >>> 1 ) + ( MEM_U32[ at + R_FLAGS ] & K_HALF ) * 25;
	for ( let i = 0; i < 16; i ++ ) e[ i ] = F64[ from + i ];
	data.worldStamp = - 1;
	MEM_U32[ at + R_FLAGS ] &= ~ K_KNOWN; // the numbers stay until it is learned again: binding.values may still want them
	MEM_U32[ at + R_RESULT ] = 0;

}

/** MOVED, but something else has changed too, or may have. */
export function recordRefuse( renderObject ) { coverage.declined ++; recordForget( renderObject ); }

export function recordFree( renderObject ) {

	const r = renderObject._record;
	if ( r === null ) return;
	recordShown();
	recordSettle(); // the page may still be read by commands already recorded
	if ( r.binding !== null && r.binding._ahead === r ) catchUp( r.binding );
	MEM_U32[ r.at + R_FLAGS ] = 0;
	MEM_U32[ r.at + R_RESULT ] = 0;
	left.unregister( r );
	free.push( r.at );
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

	const facts = { world: null, normal: null, uniforms: new Set(), properties: [], matrices: [], nodes: [], environment: false, odd: false };

	for ( const n of state.updateNodes ) {

		if ( n.updateType !== OBJECT ) continue;
		if ( known( n ) === false ) return null;
		facts.nodes.push( n );

		if ( n === modelNormalMatrix ) facts.normal = n;
		else if ( n === materialEnvIntensity || n === materialEnvRotation ) { facts.uniforms.add( n ); facts.environment = true; }
		else if ( n === materialRefractionRatio ) facts.uniforms.add( n );
		else if ( n._textureOf !== undefined ) { facts.uniforms.add( n ); facts.matrices.push( n ); }
		else if ( n._valueNow !== undefined ) continue; // ( WebGL: is a texture upside down )
		else if ( n.constructor === UniformGroupNode ) continue;
		else if ( n.constructor === ModelNode && n.scope === ModelNode.WORLD_MATRIX ) facts.world = n.uniformNode;
		else if ( n.constructor === MaterialReferenceNode && n.material === null && n.properties.length === 1 && watched.includes( n.property ) ) { facts.uniforms.add( n.node ); facts.properties.push( n.property ); }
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

/** three has refreshed the object. `before`, `ran`: the epoch, and the frame's count of node updates, when it began. `whole`: its own uniforms too. */
export function recordRefreshed( renderObject, nodeFrame, before, ran, whole ) {

	if ( current === null ) return;
	const observer = renderObject.getMonitor();
	let facts = factsOf( renderObject, observer.refreshUniforms );

	// user code may have put a callback of its own into one of the nodes since: whoever it is from, the epoch has moved, and this comes before the next moved object

	if ( facts !== null && ( observer.syncedRender !== nodeFrame.renderId || observer.syncedEpoch !== epoch ) && facts.nodes.every( known ) === false ) facts = observer.recordFacts = null;

	if ( facts === null || nodeFrame.ran !== ran ) userRan();

	if ( nodeFrame.again === true ) nodeFrame.again = false; // an update that three tries again at the next object
	else if ( facts !== null ) { observer.syncedRender = nodeFrame.renderId; observer.syncedEpoch = epoch; }

	if ( whole && facts !== null ) observer.learn( renderObject, before );

}

/**
 * three has just refreshed the object by its own code, and nothing ran since that could have changed what it read. `data` and `material` are the observer's
 * notes, and current. Returns whether the kernel may answer for the object from here.
 */
export function recordLearn( renderObject, watched, data, material, backend ) {

	const { object, scene } = renderObject;
	if ( renderObject.bundle !== null || ( object.isMesh !== true && object.isLine !== true && object.isPoints !== true ) ||
		object.isSkinnedMesh === true || object.isInstancedMesh === true || object.isBatchedMesh === true || object.center !== undefined || data.morphTargetInfluences !== undefined ) return false;

	const h = object[ kSlot ];
	if ( h === undefined || h.wv < 0 || worldIsSlabs( object, h ) === false ) return false;

	const facts = factsOf( renderObject, watched );
	if ( facts === null || facts.world === null || facts.odd === true ) return false;
	if ( facts.environment && scene.environmentNode ) return false; // its rotation is not watched

	let r = renderObject._record;

	if ( r === null || r.binding === null || r.bindings !== renderObject.getBindings() ) {

		const found = look( renderObject, facts );
		if ( found === null ) { facts.odd = true; return false; }
		if ( r === null && ( r = newRecord() ) === null ) return false;
		renderObject._record = r;
		r.bindings = renderObject.getBindings();
		r.binding = found.binding; r.world = found.world; r.normal = found.normal; r.maps = found.maps; r.numbers = found.numbers;

	}

	// textures: the material's are watched with it; the others are looked at when the object has moved

	const { properties } = material, own = t => { for ( let i = 0; i < properties.length; i ++ ) if ( renderObject.material[ properties[ i ] ] === t ) return true; return false; };
	const textures = [];

	for ( const p of facts.properties ) if ( properties.includes( p ) === false ) return false;

	for ( const n of facts.matrices ) if ( own( n._textureOf() ) === false ) return false;

	for ( const b of r.maps ) {

		const t = b.texture;
		if ( b.textureNode.value !== t || t === null || b.version !== t.version || t.isStorageTexture === true || t.isVideoTexture === true || t.isExternalTexture === true ) return false;
		if ( own( t ) === false ) textures.push( b );

	}

	// the block shows the object's present matrix?

	const { at, binding, world, normal } = r, a = binding.values, x = h.x + XF_WORLD, to = at + R_HALF >>> 1, F64 = MEM_F64;
	for ( let i = 0, o = world.offset; i < 16; i ++ ) if ( a[ o + i ] !== F64[ x + i ] ) return false; // ( NaN: never )

	for ( let i = 0, o = world.offset; i < 16; i ++ ) F64[ to + i ] = a[ o + i ];
	for ( let i = 0; i < 9; i ++ ) F64[ to + 16 + i ] = normal === null ? 0 : a[ normal.offset + ( i / 3 | 0 ) * 4 + i % 3 ];

	const block = backend.get( binding ), page = block.page, pooled = page !== undefined && page.address !== 0;
	r.block = pooled ? block : null;
	const base = pooled ? page.address + block.offset : 0;

	const U32 = MEM_U32;
	U32[ at + R_SLOT ] = h.i;
	U32[ at + R_VERSION ] = U32[ ( h.f - 8 ) >>> 2 ];
	U32[ at + R_FLAGS ] = K_KNOWN | ( normal === null ? 0 : K_NORMAL );
	U32[ at + R_RESULT ] = 0;
	U32[ at + R_DST ] = pooled ? base + world.offset * 4 : 0;
	U32[ at + R_DST + 1 ] = pooled && normal !== null ? base + normal.offset * 4 : 0;

	r.handle = h; r.data = data; r.textures = textures; r.disposed = disposed;
	r.cw = false; r.parts = 0; r.known = true;
	coverage.learned ++;
	current.push( at * 4 );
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
