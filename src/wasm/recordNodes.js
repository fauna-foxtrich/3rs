// 3rs organ "record", second part: draw records of objects whose material has nodes of its own ( TSL ). Contract: 3rs/WEBGPU-SEAM.md, "Node materials".
//
// three refreshes such an object whole at every draw. Here the kernel answers for its two matrices ( and the front face ), and three's own code runs for
// the rest: every callback, in three's order, and every uniform that is not one of the two matrices is compared by three's own function.
//
//   nodesTurn( renderObject, nodeFrame )        NodeMaterialObserver.needsRefresh, with nodes: FULL ( three, whole ), NODES or QUICK
//   NODES: nodesUpdate(), then nodesBindings()  three's four steps, without computing, comparing and writing the two matrices
//   QUICK: nodesQuick()                         everything that comes once a render has run, and nothing per object is the user's: only what may differ from object to object
//   nodesRefreshed( renderObject, ... )         three has refreshed the object, or NODES has: learn, and what is known of the render from here
//
// Switches: 'record-nodes' ( all of it ), 'record-nodes-quick', 'record-nodes-shared' ( QUICK also when only another state with the same once-a-render updates was refreshed ),
// 'record-nodes-groups' ( of these, objects with buffers or arrays ), 'record-nodes-loud' ( objects with per-object callbacks of the user's ). Nothing runs on import.

import {
	SAME, MOVED, ASK, coverage, epoch, renders, between, userRan, current, disposedTextures, newRecord, recordTurn, recordForget, recordPublish, recordRefreshed, recordShows, recordShown, recordSettle, recordRests, assistEnd, known,
	R_SLOT, R_VERSION, R_FLAGS, R_RESULT, R_RVERSION, R_PARTS, R_DST, R_HALF, K_HALF, K_KNOWN, K_NORMAL, K_DUE, P_NORMAL
} from './record.js';
import { valuesLearn } from './recordValues.js';
import { organOff, worldIsSlabs, kSlot, kLive, MEM_U32, MEM_F64, XF_WORLD } from './slab.js';
import Node from '../nodes/core/Node.js';
import ModelNode, { modelNormalMatrix } from '../nodes/accessors/ModelNode.js';
import Object3DNode from '../nodes/accessors/Object3DNode.js';
import MaterialReferenceNode from '../nodes/accessors/MaterialReferenceNode.js';
import ReferenceNode from '../nodes/accessors/ReferenceNode.js';
import ReferenceBaseNode from '../nodes/accessors/ReferenceBaseNode.js';
import RendererReferenceNode from '../nodes/accessors/RendererReferenceNode.js';
import UserDataNode from '../nodes/accessors/UserDataNode.js';
import TextureNode from '../nodes/accessors/TextureNode.js';
import UniformGroupNode, { objectGroup } from '../nodes/core/UniformGroupNode.js';
import { NodeUpdateType } from '../nodes/core/constants.js';
import { Matrix3 } from '../math/Matrix3.js';
import { Matrix4 } from '../math/Matrix4.js';

const FULL = 2; // RenderObjectRefreshType.FULL
export const NODES = 4, QUICK = 5; // beside RenderObjectRefreshType and MATRIX

/** Turns of objects with nodes: by QUICK ( `groups`: of these, with buffers or arrays of the object's own ), by NODES ( `loud`: of these, with user callbacks per object ), begun and given back to three, three's from the start. */
export const nodeCoverage = { quick: 0, groups: 0, nodes: 0, loud: 0, back: 0, declined: 0, learned: 0 };

// ---- what the nodes of a builder state do ----------------------------------------------------------

/** Whether everything that this per-object update runs is three's ( an accessor on the user's own objects apart ). */
function quiet( n ) {

	if ( n._stockUpdates !== undefined ) return known( n );
	const c = n.constructor;
	return known( n ) && ( c === MaterialReferenceNode || c === ReferenceNode || c === ReferenceBaseNode || c === UserDataNode || c === RendererReferenceNode || c === Object3DNode || c === ModelNode || c === UniformGroupNode );

}

function classify( state ) {

	const { OBJECT } = NodeUpdateType, proto = Node.prototype;
	const facts = { loud: false, quick: true, world: null, worldNode: null, normal: false, asked: [], seen: [], once: [], sync: null };

	for ( const n of state.updateBeforeNodes ) {

		facts.once.push( 'b' + n.id );
		if ( n.updateBeforeType === OBJECT || n.getUpdateBeforeType !== proto.getUpdateBeforeType ) facts.loud = true;
		else if ( n.updateReference !== proto.updateReference ) facts.quick = false; // once for each of something, not once a render

	}

	for ( const n of state.updateAfterNodes ) {

		facts.once.push( 'a' + n.id );
		if ( n.updateAfterType === OBJECT || n.getUpdateAfterType !== proto.getUpdateAfterType ) facts.loud = true;
		else if ( n.updateReference !== proto.updateReference ) facts.quick = false;

	}

	for ( const n of state.updateNodes ) {

		facts.seen.push( [ n, n.updateType, n.update, n.updateReference ] );

		if ( n.getUpdateType !== proto.getUpdateType ) { facts.loud = true; continue; }

		if ( n.updateType !== OBJECT ) {

			facts.once.push( 'u' + n.id );
			if ( n.updateReference !== proto.updateReference && n.updateReference !== TextureNode.prototype.updateReference ) facts.quick = false;
			continue;

		}

		if ( quiet( n ) === false ) facts.loud = true;

		if ( n === modelNormalMatrix ) facts.normal = true;
		else if ( n.constructor === ModelNode && n.scope === ModelNode.WORLD_MATRIX ) { facts.world = n.uniformNode; facts.worldNode = n; }
		else if ( n.constructor !== UniformGroupNode ) facts.asked.push( n );

	}

	if ( facts.loud ) facts.quick = false;
	return facts;

}

function factsOf( renderObject, observer ) {

	return observer.nodeFacts ?? ( observer.nodeFacts = classify( renderObject.getNodeBuilderState() ) );

}

/** User code can put another function into a node, or another type. */
function stillSo( facts ) {

	for ( const [ n, type, update, reference ] of facts.seen ) if ( n.updateType !== type || n.update !== update || n.updateReference !== reference ) return false;
	return true;

}

// ---- the turn ------------------------------------------------------------------------------------

export function nodesTurn( renderObject, nodeFrame ) {

	const r = renderObject._record;

	if ( r === null || r.known === false ) { coverage.declined ++; nodeCoverage.declined ++; return FULL; }

	const observer = renderObject.getMonitor(), facts = observer.nodeFacts;

	if ( organOff( 'record-nodes' ) || ( facts.loud && organOff( 'record-nodes-loud' ) ) || recordTurn( renderObject ) === ASK ) {

		nodeCoverage.declined ++;
		recordForget( renderObject );
		return FULL;

	}

	r.turn ++;

	const { sync } = facts;
	return facts.quick && r.quick && sync.render === nodeFrame.renderId && ( sync.epoch === epoch || ( between && sync.renders === renders && stillSo( facts ) ) ) && ( sync.observer === observer || organOff( 'record-nodes-shared' ) === false ) && sharedWritten( r ) && organOff( 'record-nodes-quick' ) === false ? QUICK : NODES;

}

/** Are the uniforms that the object shares with others written, for this render? As NodeManager.updateGroup. */
function sharedWritten( r ) {

	for ( let i = 0; i < r.shared.length; i ++ ) { const b = r.shared[ i ], g = b.groupData; if ( g === undefined || g.of !== b || g.version !== b.groupNode.version ) return false; }
	return true;

}

const _syncs = /*@__PURE__*/ new WeakMap(); // node frame -> updates that come once a render or a frame, by their ids -> when they were all known to have run

/** Builder states with the same such updates share one note: what ran for one has run for all. */
function syncOf( nodeFrame, facts ) {

	let all = _syncs.get( nodeFrame );
	if ( all === undefined ) _syncs.set( nodeFrame, all = new Map() );
	const key = facts.once.sort().join();
	let sync = all.get( key );
	if ( sync === undefined ) all.set( key, sync = { render: - 1, epoch: - 1, renders: - 1, observer: null } );
	return sync;

}

/** Is what the kernel said at this turn still so? Callbacks may have moved the object, taken its matrix in hand, or drawn it in a render of their own. */
function holds( renderObject, r, turn ) {

	const { object } = renderObject, h = r.handle;
	return r.known && r.turn === turn && object[ kSlot ] === h && MEM_U32[ r.at + R_RVERSION ] === MEM_U32[ ( h.f - 8 ) >>> 2 ] && worldIsSlabs( object, h );

}

/** Where the numbers are that the block shows after this turn. */
function next( r ) { const { at } = r, half = MEM_U32[ at + R_FLAGS ] & K_HALF; return ( at + R_HALF >>> 1 ) + ( MEM_U32[ at + R_RESULT ] === MOVED ? half ^ 1 : half ) * 25; }

/** The kernel's normal matrix, in the node that has it in three. */
function showNormal( r ) {

	const e = modelNormalMatrix.value.elements, F64 = MEM_F64, from = next( r ) + 16;
	for ( let i = 0; i < 9; i ++ ) e[ i ] = F64[ from + i ];

}

/** The turn was begun as ours, and three does what is left of it. */
function back( renderObject, r, turn ) {

	nodeCoverage.back ++;
	if ( r.turn === turn && r.known ) { coverage.declined ++; if ( MEM_U32[ r.at + R_RESULT ] === SAME ) { coverage.handled --; coverage.same --; r.gain --; } }
	recordForget( renderObject );

}

/** NODES, third step: NodeManager.updateForRender. Every update in its place; the normal matrix comes from the kernel. */
export function nodesUpdate( renderObject, nodes, turn ) {

	const r = renderObject._record, frame = nodes.getNodeFrameForRender( renderObject ); // once, as three: a render inside an update leaves its own things in it

	for ( const n of renderObject.getNodeBuilderState().updateNodes ) {

		if ( n === modelNormalMatrix && r !== null && r.normal !== null && known( n ) && n.updateType === NodeUpdateType.OBJECT && frame.object === renderObject.object && holds( renderObject, r, turn ) ) showNormal( r );
		else frame.updateNode( n );

	}

}

/** NODES, last step: Bindings.updateForRender. */
export function nodesBindings( renderObject, bindings, turn ) {

	const r = renderObject._record;
	if ( r === null ) { bindings.updateForRender( renderObject ); return; }

	const facts = renderObject.getMonitor().nodeFacts, { world } = facts;

	if ( holds( renderObject, r, turn ) && r.bindings === renderObject.getBindings() && world.value === r.handle.mw && world[ kLive ] === r.handle && normalShown( r ) ) {

		const { binding } = r;
		binding._matrices = r; r.owner = renderObject;

		try { bindings._updateBindings( bindings.getForRender( renderObject ) ); } catch ( e ) { recordForget( renderObject ); throw e; } finally { binding._matrices = null; r.owner = null; }

		nodeCoverage.nodes ++;
		if ( facts.loud ) nodeCoverage.loud ++;

	} else {

		back( renderObject, r, turn );
		bindings.updateForRender( renderObject );

	}

}

/** Callbacks can write into the shared node itself. */
function normalShown( r ) {

	if ( r.normal === null ) return true;
	const { value } = modelNormalMatrix;
	if ( ! value || value.isMatrix3 !== true ) return false;
	const e = value.elements, F64 = MEM_F64, from = next( r ) + 16;
	for ( let i = 0; i < 9; i ++ ) if ( e[ i ] !== F64[ from + i ] ) return false;
	return true;

}

/** The object has moved: both matrices into `values` and `buffer`, as UniformsGroup.updateMatrix4 / updateMatrix3 leave them. */
function writeWorld( r, a, b, from ) { const F64 = MEM_F64; for ( let i = 0, o = r.world.offset; i < 16; i ++ ) b[ o + i ] = a[ o + i ] = F64[ from + i ]; }
function writeNormal( r, a, b, from ) { const F64 = MEM_F64; for ( let i = 0; i < 9; i ++ ) { const o = r.normal.offset + ( i / 3 | 0 ) * 4 + i % 3; b[ o ] = a[ o ] = F64[ from + 16 + i ]; } }

function advance( r ) {

	const { at } = r, U32 = MEM_U32;
	U32[ at + R_VERSION ] = U32[ at + R_RVERSION ];
	U32[ at + R_RESULT ] = SAME;
	U32[ at + R_FLAGS ] ^= K_HALF;
	r.cw = true;
	coverage.handled ++; coverage.moved ++; r.gain ++;

}

/** NODES: UniformsGroup.update of the object's block, called by three's Bindings in its place among the other bindings. */
export function nodesBlock( binding ) {

	const r = binding._matrices;
	binding._matrices = null;

	if ( holds( r.owner, r, r.turn ) === false ) { back( r.owner, r, r.turn ); return binding.update(); } // ( a texture's onUpdate has moved it )

	const { world, normal, at } = r, moved = MEM_U32[ at + R_RESULT ] === MOVED, turned = moved && ( MEM_U32[ at + R_PARTS ] & P_NORMAL ) !== 0;
	const a = binding.values, b = binding.buffer, from = next( r ); // ( both up to date with the current half first )
	let updated = moved;

	for ( const u of binding.uniforms ) {

		if ( u === world ) { if ( moved ) { writeWorld( r, a, b, from ); binding.addUniformUpdateRange( u ); } }
		else if ( u === normal ) { if ( turned ) { writeNormal( r, a, b, from ); binding.addUniformUpdateRange( u ); } }
		else if ( binding.updateByType( u ) === true ) updated = true;

	}

	if ( moved ) advance( r );
	return updated;

}

const _geometries = /*@__PURE__*/ new WeakMap(); // geometry -> when three last looked at its attributes, and for which nodes

/** QUICK: three looks at each attribute once in a render call. Has it, for these nodes, with no user code since? */
export function nodesFirst( renderObject, call ) {

	const { geometry, material } = renderObject, observer = renderObject.getMonitor();
	let g = _geometries.get( geometry );
	if ( g === undefined ) _geometries.set( geometry, g = { call: - 1, epoch: - 1, observer: null, wireframe: false } );
	if ( g.call === call && g.epoch === epoch && g.observer === observer && g.wireframe === material.wireframe ) return false;
	g.call = call; g.epoch = epoch; g.observer = observer; g.wireframe = material.wireframe;
	return true;

}

/** QUICK. false: three has to write the bindings ( Bindings.updateForRender ); the nodes show what it needs. */
export function nodesQuick( renderObject, nodes, bindings, backend ) {

	const r = renderObject._record, facts = renderObject.getMonitor().nodeFacts, frame = nodes.getNodeFrameForRender( renderObject ), { turn, binding, maps, others, at } = r;

	for ( const n of facts.asked ) frame.updateNode( n );

	let good = ( r.groups !== null || r.disposed === disposedTextures ) && r.bindings === renderObject.getBindings() && ( facts.asked.length === 0 || holds( renderObject, r, turn ) );
	for ( let i = 0; good && r.groups === null && i < maps.length; i ++ ) { const b = maps[ i ], t = b.texture; good = b.textureNode.value === t && t.version === b.version; }

	if ( good === false ) {

		recordShown();
		facts.worldNode.update( frame );
		if ( facts.normal ) { if ( r.normal !== null && holds( renderObject, r, turn ) ) showNormal( r ); else modelNormalMatrix.update( frame ); }
		back( renderObject, r, turn );
		return false;

	}

	if ( r.groups !== null ) { // buffers, arrays and the like: three writes the object's own groups, and only those

		binding._matrices = r; r.owner = renderObject;
		try { for ( const g of r.groups ) bindings._update( g, r.bindings ); } catch ( e ) { recordForget( renderObject ); throw e; } finally { binding._matrices = null; r.owner = null; }
		nodeCoverage.quick ++; nodeCoverage.groups ++;
		if ( r.known ) recordShows( renderObject );
		return true;

	}

	let updated = false;

	if ( others.length > 0 ) {

		const ahead = binding._ahead; // none of these is a matrix that the record is ahead with
		binding._ahead = null;
		try { for ( let i = 0; i < others.length; i ++ ) if ( binding.updateByType( others[ i ] ) === true ) updated = true; } catch ( e ) { binding._ahead = ahead; recordForget( renderObject ); throw e; }
		binding._ahead = ahead;

	}

	nodeCoverage.quick ++;
	const moved = MEM_U32[ at + R_RESULT ] === MOVED;

	if ( updated === false ) {

		if ( moved ) recordPublish( renderObject, backend );
		recordShows( renderObject );
		return true;

	}

	if ( moved ) {

		const turned = ( MEM_U32[ at + R_PARTS ] & P_NORMAL ) !== 0, a = binding.values, b = binding.buffer, from = next( r );
		writeWorld( r, a, b, from ); binding.addUniformUpdateRange( r.world );
		if ( turned ) { writeNormal( r, a, b, from ); binding.addUniformUpdateRange( r.normal ); }
		binding.updateRanges.sort( ( x, y ) => x.start - y.start );
		advance( r );

	}

	backend.updateBinding( binding );
	binding.clearUpdateRanges();
	recordShows( renderObject );
	return true;

}

// ---- after a refresh -------------------------------------------------------------------------------

/** As recordRefreshed(), for an object with nodes. */
export function nodesRefreshed( renderObject, nodeFrame, before, ran, whole, nested ) {

	if ( current === null ) { assistEnd( renderObject, whole ); return; }
	if ( organOff( 'record-nodes' ) ) { recordRefreshed( renderObject, nodeFrame, before, ran, whole, nested ); return; }

	const observer = renderObject.getMonitor();
	const facts = factsOf( renderObject, observer );
	if ( facts.sync === null ) facts.sync = syncOf( nodeFrame, facts );
	const { sync } = facts;

	if ( facts.loud === false && stillSo( facts ) === false ) { facts.loud = true; facts.quick = false; }

	if ( facts.loud || nodeFrame.ran !== ran ) userRan();

	if ( nodeFrame.again === true ) nodeFrame.again = false;
	else if ( facts.quick && nested === false ) { sync.render = nodeFrame.renderId; sync.epoch = epoch; sync.renders = renders; sync.observer = observer; }

	const r = renderObject._record;
	if ( whole && ( r === null || r.known === false ) ) learn( renderObject, facts );
	assistEnd( renderObject, whole ); // ( skins, instances: only where there is no record )

}

/** After the draw: did an update that comes after it run user code? */
export function nodesLoud( renderObject ) { const f = renderObject.getMonitor().nodeFacts; return f !== undefined ? f.loud : renderObject.getNodeBuilderState().updateAfterNodes.length > 0; } // ( without facts: a shadow material with nodes of the user's )

const _nothing = { worldMatrix: /*@__PURE__*/ new Matrix4(), worldStamp: - 1 }; // three keeps no notes of these objects
const _normal = /*@__PURE__*/ new Matrix3(), _world = /*@__PURE__*/ new Matrix4();

function learn( renderObject, facts ) {

	const { object } = renderObject, h = object[ kSlot ];
	if ( object.isSprite === true && organOff( 'record-sprites' ) ) return;
	if ( facts.world === null || renderObject.bundle !== null || h === undefined || h.wv < 0 || worldIsSlabs( object, h ) === false || renderObject.getMonitor().nodesOdd === true || recordRests( renderObject._record ) ) return;

	let r = renderObject._record;

	if ( r === null || r.binding === null || r.bindings !== renderObject.getBindings() ) {

		const found = look( renderObject, facts );
		if ( found === null ) { renderObject.getMonitor().nodesOdd = true; return; }
		if ( r === null && ( r = newRecord() ) === null ) return;
		renderObject._record = r;
		Object.assign( r, found );
		r.bindings = renderObject.getBindings();

	}

	// does the block show the object's present matrices? ( a callback may have moved it after three read the one and before it read the other )

	if ( ( MEM_U32[ r.at + R_FLAGS ] & K_DUE ) !== 0 ) recordSettle(); // as takeOver() in record.js
	valuesLearn( r, null, 0 ); // ( three's functions read the material at every draw )

	const { at, binding, world, normal } = r, a = binding.values, F64 = MEM_F64, from = h.x + XF_WORLD, to = at + R_HALF >>> 1;

	for ( let i = 0, o = world.offset; i < 16; i ++ ) if ( a[ o + i ] !== ( _world.elements[ i ] = F64[ from + i ] ) ) return; // ( NaN: never )

	if ( normal !== null ) {

		const e = _normal.getNormalMatrix( _world ).elements;
		for ( let i = 0; i < 9; i ++ ) if ( a[ normal.offset + ( i / 3 | 0 ) * 4 + i % 3 ] !== e[ i ] ) return;

	}

	for ( let i = 0, o = world.offset; i < 16; i ++ ) F64[ to + i ] = a[ o + i ];
	for ( let i = 0; i < 9; i ++ ) F64[ to + 16 + i ] = normal === null ? 0 : a[ normal.offset + ( i / 3 | 0 ) * 4 + i % 3 ];

	// QUICK: textures that three would do nothing with

	let quick = r.own && object.isSkinnedMesh !== true && object.isInstancedMesh !== true && object.isBatchedMesh !== true && object.morphTargetInfluences === undefined;
	for ( const { texture: t } of r.maps ) if ( ! t || t.isStorageTexture === true || t.isVideoTexture === true || t.isExternalTexture === true ) r.simple = false;
	r.quick = quick && ( r.simple || organOff( 'record-nodes-groups' ) === false );
	r.groups = r.simple ? null : r.bindings.filter( g => g.bindings.some( b => b.groupNode === objectGroup ) );

	const block = renderObject.renderer.backend.get( binding ), { page } = block, pooled = page !== undefined && page.address !== 0, base = pooled ? page.address + block.offset : 0, U32 = MEM_U32;

	U32[ at + R_SLOT ] = h.i;
	U32[ at + R_VERSION ] = U32[ ( h.f - 8 ) >>> 2 ];
	U32[ at + R_FLAGS ] = K_KNOWN | ( normal === null ? 0 : K_NORMAL );
	U32[ at + R_RESULT ] = 0;
	U32[ at + R_DST ] = pooled ? base + world.offset * 4 : 0;
	U32[ at + R_DST + 1 ] = pooled && normal !== null ? base + normal.offset * 4 : 0;

	r.block = pooled ? block : null;
	r.handle = h; r.data = _nothing; r.disposed = disposedTextures;
	r.cw = false; r.parts = 0; r.gain = 0; r.known = true;
	coverage.learned ++; nodeCoverage.learned ++;
	current.push( at * 4 );

}

// The object's uniform block with the world matrix in it. `own`: whatever else is written per object is in three's object group; `simple`: and is a texture. null: three's.
function look( renderObject, facts ) {

	let binding = null, world = null, normal = null, simple = true, own = true;
	const maps = [], others = [], shared = [];

	for ( const group of renderObject.getBindings() ) for ( const b of group.bindings ) {

		const { groupNode } = b;

		if ( groupNode !== undefined && groupNode !== objectGroup && groupNode.shared === true && groupNode.updateType !== NodeUpdateType.OBJECT ) { shared.push( b ); continue; }
		if ( groupNode !== objectGroup ) { own = false; continue; }

		if ( b.isSampledTexture === true || b.isSampler === true ) maps.push( b );
		else if ( b.isNodeUniformsGroup === true && binding === null ) binding = b;
		else simple = false;

	}

	if ( binding === null ) return null;

	for ( const u of binding.uniforms ) {

		const { node } = u.nodeUniform;
		if ( node === facts.world ) { if ( world !== null || u.isMatrix4Uniform !== true ) return null; world = u; }
		else if ( node === modelNormalMatrix && facts.normal ) { if ( normal !== null || u.isMatrix3Uniform !== true ) return null; normal = u; }
		else others.push( u );

	}

	return world === null || ( facts.normal && normal === null ) ? null : { binding, world, normal, maps, others, shared, simple, own };

}
