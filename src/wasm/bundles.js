// 3rs organ "bundles": the draws of WebGPURenderer's render lists from GPURenderBundles that nobody asked for. Contract: 3rs/WEBGPU-SEAM.md, "Bundles". Kernel: bundle_* in
// 3rs/kernel/src/record.rs. Notes of materials and geometries: src/wasm/bundleNotes.js.
//
// Two questions are kept apart. Has anything of an object changed but its matrix ( a turn )? And are the draw calls those of a bundle ( a chunk )?
//
// The turn. An object that three has just drawn whole, and of which the draw records know that its uniform block shows everything ( NodeMaterialObserver.movedOnly ), is `good`.
// At its next turns a dozen of its own fields are looked at, and the notes of its material, its geometry and the scene, each read once. If all are the same, its matrix is
// the kernel's ( bundle_turn, one call for all of them ) and nothing else is done. If not, three draws it, in its place in the order; only its draw call is taken.
//
// The chunk. 128 draws in the order of the list. A bundle cannot name the objects' own uniform blocks: whenever the camera turns, the order is another. So the draws of a
// bundle read blocks that belong to positions in the list, and before the submit the kernel copies there what the blocks of the objects at these positions hold ( bundle_put ).
// What a bundle depends on is then only the kind of each draw ( `Key`: pipeline, textures, buffers, counts ) and not the object. Ten thousand boxes that move, are culled and
// sorted anew every frame are the same chunks. Where the kinds change places the chunk is drawn one by one, until it has been the same for some frames.
//
//   bundlesList( ... )           Renderer._renderObjects: draws the list, or says false: three's loop
//   bundlesTake( renderObject )  in place of backend.draw(), while `taking`
//   bundlesFlush( context )      before the pass is used by others: encodes what has been taken
//   bundlesSettle( context )     before the submit: blocks to their positions
//   bundlesForget( renderObject ) it is disposed
//
// Switch: 'bundles'. Needs the draw records and the uniform pool. Nothing runs on import.

import { slab, organOff, worldIsSlabs, kSlot, MEM_U32 } from './slab.js';
import { stockBeforeRender, stockAfterRender } from './mv.js';
import { epoch, kernel, listKnown, listHelped, coverage, recordShows, recordSettle, disposedTextures, recordTextures, texturesAre, R_VERSION } from './record.js';
import { valuesChanged } from './recordValues.js';
import { contextState } from './pipestate.js';
import { materialNote, geometryNote } from './bundleNotes.js';
import { batchDraw, planStats, ENOUGH } from './batch.js';
import { NodeUpdateType } from '../nodes/core/constants.js';
import { CustomBlending } from '../constants.js';

const tuning = globalThis.__3RS?.bundleTuning ?? {}; // for tests: small scenes of few frames that come this way too
const CHUNK = tuning.chunk ?? 128, LEAST = tuning.least ?? 64, SHORTEST = tuning.shortest ?? 16; // draws of a bundle; of a list; of a shorter bundle at the end of one
const PAGE = tuning.page ?? 8; // chunks of a page of positions
const AGAIN = tuning.again ?? 3; // a chunk is recorded when it has been the same for so many frames; more, if its bundles were not used
const YOUNG = tuning.young ?? 2; // times that a list is three's at first
const RESTS = tuning.rests ?? true;
const TRIES = 3; // to learn what the block of a still object shows, without a refresh
const BUDGET = 8; // bundles recorded per list and frame
const OFFERS = 1024; // objects offered to src/wasm/batch.js likewise
const AGAIN_OFFERS = 128; // frames until what is left in a list is offered again
const I_WORDS = 6; // of an Item, see record.rs

/** `lists` drawn here, `declined` whole ( `why` ). Turns: `kept` ( of these `moved` ) and `slow`, three's ( `changed` ). Draws: `replayed` from bundles, `single`. Bundles `recorded`, `dropped`. */
export const bundleCoverage = { lists: 0, declined: 0, kept: 0, moved: 0, slow: 0, replayed: 0, single: 0, recorded: 0, dropped: 0, replays: 0 };
/** Why lists were declined. */
export const bundleWhy = { short: 0, hooked: 0, pool: 0, pass: 0, override: 0, context: 0, memory: 0, young: 0, rest: 0 };
/** Why an object was three's: new or not `good`; its own fields; material; geometry; the scene; what a render shares; the kernel said so; a callback of its own. */
export const bundleChanged = { fresh: 0, object: 0, material: 0, geometry: 0, scene: 0, shared: 0, kernel: 0, loud: 0 };
/** Why a drawn object is not `good`: no draw record or no pooled block of its own; another kind of object; user nodes; three has not looked at it in this render as it does at an old one; the block is not up to date; notes that cannot be kept. */
export const bundleShy = { record: 0, kind: 0, nodes: 0, asked: 0, values: 0, notes: 0 };
/** Of draws that three made itself after all. */
export const bundleRefused = { state: 0, external: 0 };

const ids = new WeakMap(); let lastId = 0; // GPU objects by number
function idOf( o ) { let i = ids.get( o ); if ( i === undefined ) ids.set( o, i = ++ lastId ); return i; }

// ---- memory of Items -----------------------------------------------------------------------------

const free = [];
const left = /*@__PURE__*/ new FinalizationRegistry( at => free.push( at ) );

function newItem() {

	if ( free.length === 0 ) {

		const at = slab.tryMalloc( 64 * I_WORDS * 4 ) >>> 2;
		if ( at === 0 ) return 0;
		for ( let i = 63; i >= 0; i -- ) free.push( at + i * I_WORDS );

	}

	return free.pop();

}

// ---- kinds of draws ------------------------------------------------------------------------------

class Key {

	constructor( id ) {

		this.id = id;
		this.pipeline = null;
		this.groups = null; // the backend's data of each bind group; null: the object's own, which is another at every position
		this.slot = - 1; // where that is; -1: the object's own group is one of `groups`
		this.size = 0; // bytes of the object's block
		this.layout = null; this.rest = ''; // of its group: what else is in it
		this.index = null; this.indexBuffer = null; this.indexFormat = '';
		this.vertex = null; this.vertexBuffers = null;
		this.count = 0; this.first = 0; this.instances = 0;
		this.triangles = 0; this.lines = 0; this.points = 0;

	}

}

/** A render object as it was drawn last. */
class Entry {

	constructor( renderObject, at ) {

		this.renderObject = renderObject;
		this.object = renderObject.object;
		this.at = at; // u32 index of its Item
		this.good = false;
		this.unseen = false; // the kernel has written its block since three last drew it: the page may have bytes that are not uploaded
		this.serial = 0; // of the queue it was last put in
		this.tries = 0; // to find out what its block shows, since it was good
		this.key = null;
		this.group = null; // the GPU's, of its own block
		this.bindGroup = null; // three's
		this.block = null;
		// as it was when it was found good
		this.record = null; this.handle = null; this.geometry = null; this.material = null; this.slotGroup = null; this.start = 0; this.count = 0;
		this.clip = null; this.clipKey = ''; this.receive = false; this.copies = undefined; this.observer = null; this.scene = - 1; this.looks = null;
		this.materialNote = null; this.materialVersion = 0; this.geometryNote = null; this.geometryVersion = 0;
		this.next = null; // another material or group of the object
		this.home = null; this.index = - 1; // the table that has it
		// of the key
		this.vertexBuffers = null; this.indexBuffer = null;

	}

}

let slowTurns = 0; // objects that three has drawn: any of them may leave another value in a node that others share

/** Textures and numbers in a block that the notes of its material do not have ( an environment's ), as recordTextures: the same ones for many objects, and looked at once for all. */
class Looks {

	constructor( { textures, numbers, binding } ) {

		this.textures = textures.map( b => [ b.textureNode, b.texture, b.version ] );
		this.numbers = numbers.map( u => [ u, binding.values[ u.offset ] ] );
		this.epoch = NaN; this.turn = 0; this.same = true;

	}

	look() {

		this.epoch = epoch; this.turn = slowTurns;
		const { textures, numbers } = this;
		for ( let i = 0; i < textures.length; i ++ ) { const [ node, t, version ] = textures[ i ]; if ( node.value !== t || t.version !== version ) return this.same = false; }
		for ( let i = 0; i < numbers.length; i ++ ) { const [ u, was ] = numbers[ i ], { node } = u.nodeUniform; if ( was !== ( node._valueNow === undefined ? u.getValue() : node._valueNow() ) ) return this.same = false; }
		return this.same = true;

	}

}

function looksOf( plan, record ) {

	const { textures, numbers, binding } = record;
	if ( textures.length + numbers.length === 0 ) return null;
	let id = '';
	for ( const b of textures ) id += idOf( b.textureNode ) + ':' + idOf( b.texture ) + ':' + b.version + ',';
	for ( const u of numbers ) id += idOf( u.nodeUniform ) + '=' + binding.values[ u.offset ] + ',';
	let looks = plan.looks.get( id );
	if ( looks === undefined ) { if ( plan.looks.size > 999 ) plan.looks.clear(); plan.looks.set( id, looks = new Looks( record ) ); }
	return looks;

}

// ---- positions and chunks ------------------------------------------------------------------------

class Positions { // CHUNK * PAGE blocks

	constructor( device, stride ) {

		const size = CHUNK * PAGE * stride;
		this.stride = stride;
		this.address = slab.mallocFor( this, size + CHUNK * PAGE );
		this.dirty = this.address + size;
		slab.U8.fill( 0, this.address, this.dirty + CHUNK * PAGE );
		this.buffer = device.createBuffer( { label: 'uniformPositions', size, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST } );
		this.isDirty = false;

	}

	write( queue ) {

		if ( this.isDirty === false ) return;
		this.isDirty = false;
		const { U8 } = slab, { dirty, stride } = this, l = CHUNK * PAGE;

		for ( let i = 0; i < l; i ++ ) {

			if ( U8[ dirty + i ] === 0 ) continue;
			let end = i + 1;
			for ( let k = end; k < l && k - end <= 16; k ++ ) if ( U8[ dirty + k ] !== 0 ) end = k + 1;
			queue.writeBuffer( this.buffer, i * stride, slab.buffer, this.address + i * stride, ( end - i ) * stride );
			i = end;

		}

		U8.fill( 0, dirty, dirty + l );

	}

}

class Chunk {

	constructor( number ) {

		this.number = number;
		this.items = slab.mallocFor( this, CHUNK * 4 ) >>> 2; // addresses, for the kernel
		this.keys = new Array( CHUNK ).fill( null );
		this.length = 0;
		this.seen = 0; this.wait = AGAIN; this.replays = 0;
		this.bundle = null;
		this.groups = new Array( CHUNK ).fill( null ); this.rests = new Array( CHUNK ).fill( '' ); // bind groups of the positions
		this.data = []; this.were = []; // bind groups it names that are not its own: the backend's data, and what they were
		this.copies = false; // it has positions
		this.draws = 0; this.triangles = 0; this.lines = 0; this.points = 0;

	}

	drop() {

		if ( this.bundle === null ) return;
		this.bundle = null; bundleCoverage.dropped ++;
		this.wait = this.replays < 8 ? Math.min( this.wait * 2, 256 ) : AGAIN;
		this.replays = 0;

	}

}

/** What is known of one list ( three keeps the arrays ). */
class Lane {

	constructor() {

		this.chunks = []; this.pages = []; this.stride = 256;
		this.next = 0; // chunk
		this.pending = []; // chunks that were replayed in a pass which has not ended
		this.age = 0; this.rest = 0; this.pause = 1; this.bad = 0;
		this.list = 0; this.size = 0; // of Items, for bundle_turn
		this.idle = 0;
		this.news = 0; this.offered = 0; this.entered = 0; this.offersAt = 0; // `offers`

	}

	room( n ) {

		if ( n <= this.size ) return;
		if ( this.list !== 0 ) slab.free( this.list * 4 );
		this.list = 0; this.size = 0;
		const size = Math.max( n, 256 ) * 2;
		this.list = slab.malloc( size * 8 + 8 ) >>> 2; // and as many answers
		this.size = size;

	}

}

const laneRegistry = /*@__PURE__*/ new FinalizationRegistry( lane => { if ( lane.list !== 0 ) slab.free( lane.list * 4 ); } );

/** Render objects of a scene in a render context: three has one for each object, material, context and lights. */
class Plan {

	constructor( scene, lightsNode ) {

		this.scene = scene; this.lightsNode = lightsNode;
		this.table = []; // slot -> Entry
		this.keys = new Map(); this.looks = new Map(); this.geometries = new WeakMap();
		this.lanes = new WeakMap();
		this.open = []; // lanes with something pending
		this.stamp = []; this.version = 0; this.epoch = NaN;
		this.render = - 1; this.disposals = 0; this.observer = null;

	}

}

const plans = new WeakMap(); // render context -> Plans

function planOf( context, scene, lightsNode ) {

	let list = plans.get( context );
	if ( list === undefined ) plans.set( context, list = [] );
	for ( let i = 0; i < list.length; i ++ ) if ( list[ i ].scene === scene && list[ i ].lightsNode === lightsNode ) return list[ i ];
	if ( list.length > 7 ) list.shift();
	const plan = new Plan( scene, lightsNode );
	list.push( plan );
	return plan;

}

// ---- the scene -----------------------------------------------------------------------------------

const _now = [];

/** What all objects of the list depend on: if it is another than before, every one is three's for this once. Only at the turn of an object of which three would ask the same: some answers hold for the whole render. */
function lookAtScene( run ) {

	const { plan, renderer, scene, lightsNode, context } = run, e = scene.environment, now = _now;
	plan.epoch = epoch;
	now.length = 0;

	const target = renderer.getRenderTarget(), rotation = scene.environmentRotation, contextNode = renderer.contextNode;
	now.push( contextState( context, renderer.backend.utils ), context.width, context.height, context.stencil, target !== null ? target : ( renderer.getOutputRenderTarget() || renderer.getCanvasTarget() ),
		contextNode.id, contextNode.version, renderer._nodes.getCacheKey( scene, lightsNode ), disposedTextures,
		scene.overrideMaterial, lightsNode._clustered ?? null, e, scene.environmentNode, scene.environmentIntensity, rotation.x, rotation.y, rotation.z, rotation.order, renderer._mrt );

	if ( plan.observer !== null ) { // what the notes of each object have of them

		if ( e !== null ) now.push( e.version, e.pmremVersion, plan.observer.getTextureData( e )._version );
		const lights = plan.observer.getLightsData( lightsNode.getBuiltinLights(), [] );
		for ( let i = 0; i < lights.length; i ++ ) { const l = lights[ i ]; now.push( l.map, l.cacheVersion, l.shadowMapWidth, l.shadowMapHeight ); }

	}

	// keys name attributes, which may be large

	const { disposeVersion } = renderer._attributes;
	if ( plan.disposals !== disposeVersion ) { plan.disposals = disposeVersion; for ( const [ id, k ] of plan.keys ) if ( ( k.index !== null && renderer._attributes.has( k.index ) === false ) || k.vertex.some( v => renderer._attributes.has( v ) === false ) ) plan.keys.delete( id ); }

	const was = plan.stamp;
	let same = was.length === now.length;
	for ( let i = 0; i < now.length; i ++ ) if ( was[ i ] !== now[ i ] ) { was[ i ] = now[ i ]; same = false; }
	was.length = now.length;
	if ( same === false ) plan.version ++;

}

// ---- a list --------------------------------------------------------------------------------------

class Run {

	constructor() {

		this.outer = null; this.renderer = null; this.backend = null; this.plan = null; this.lane = null; this.context = null; this.scene = null; this.camera = null; this.lightsNode = null; this.batches = null;
		this.queue = []; this.keys = []; this.length = 0; // entries whose draws have been taken, in order, and what was drawn of each ( one may be here several times, with other groups )
		this.batch = 0; this.from = 0; // those at the end of it that the kernel has not had yet
		this.takes = 0; this.taken = null; this.direct = false;
		this.budget = BUDGET;

	}

}

let serial = 1; // moves with every flush
let run = null; // the list being drawn; inside it another render may begin one
const runs = []; let depth = 0;
/** Is the draw of the next render object to be handed to bundlesTake? */
export let taking = false;

/** The list, by three's `f` where something has changed. False: not here. `batches`: its plan in src/wasm/batch.js; items that are a Batch are drawn there, and what three draws may join one. */
export function bundlesList( renderer, f, list, camera, scene, lightsNode, passId, batches = null ) {

	if ( list.length < LEAST ) { if ( list.length > 0 ) bundleWhy.short ++; return false; }
	if ( batches !== null ) batches.few = 0;
	if ( listKnown() === false || organOff( 'bundles' ) ) return false;
	const { backend } = renderer, pool = backend.uniformPool, context = renderer._currentRenderContext;
	if ( backend.isWebGPUBackend !== true || ! pool || slab.growth === 'resizable' ) return decline( 'pool' );
	if ( Object.hasOwn( backend, 'draw' ) ) return decline( 'hooked' ); // somebody wants to see every draw
	if ( passId !== null || renderer._currentRenderBundle !== null || renderer._handleObjectFunction !== renderer._renderObjectDirect || f !== renderer.renderObject ) return decline( 'pass' );
	if ( scene.overrideMaterial !== null ) return decline( 'override' );
	if ( camera.isArrayCamera === true || context.occlusionQueryCount > 0 || context.camera !== camera ) return decline( 'context' );

	const plan = planOf( context, scene, lightsNode );
	let lane = plan.lanes.get( list );
	if ( lane === undefined ) { plan.lanes.set( list, lane = new Lane() ); laneRegistry.register( list, lane ); }
	if ( lane.age < YOUNG ) { lane.age ++; return decline( 'young' ); }
	if ( lane.rest > 0 ) { lane.rest --; return decline( 'rest' ); }
	if ( batches !== null ) batches.few = ENOUGH;

	const { renderId } = renderer._nodes.nodeFrame;

	if ( plan.render !== renderId ) { // ( what is still pending is of a render that threw )

		for ( const l of plan.open ) { l.pending.length = 0; l.next = 0; }
		plan.open.length = 0;
		plan.render = renderId;
		if ( plan.keys.size > 8192 ) plan.keys.clear(); // ( most of them kinds nobody has any more )

	}

	try { lane.room( list.length ); } catch ( e ) { if ( e instanceof slab.OutOfMemory ) return decline( 'memory' ); throw e; }

	bundleCoverage.lists ++;
	const r = runs[ depth ] ?? ( runs[ depth ] = new Run() ), outer = run;
	depth ++;
	r.outer = outer; r.renderer = renderer; r.backend = backend; r.plan = plan; r.lane = lane; r.context = context; r.batches = batches; r.scene = scene; r.camera = camera; r.lightsNode = lightsNode;
	r.length = 0; r.batch = 0; r.from = 0; r.budget = BUDGET; r.direct = false;
	run = r; taking = false;
	if ( renderer._batcher !== null ) renderer._batcher.idle = true;

	try {

		const slow = draw( r, f, list );
		flush( r );
		if ( batches !== null && ( lane.news !== renderer._batcher.news || -- lane.offersAt < 0 ) ) offers( r, list );

		// nearly all of it three's, again and again: not worth looking for a while

		if ( slow * 2 > list.length && RESTS ) { if ( ++ lane.bad > 2 ) { lane.rest = lane.pause; lane.pause = Math.min( lane.pause * 2, 64 ); lane.bad = 1; } } else { lane.bad = 0; lane.pause = 1; }

	} finally {

		run = outer; depth --; taking = false;
		r.outer = r.renderer = r.backend = r.plan = r.lane = r.context = r.scene = r.camera = r.lightsNode = r.taken = r.batches = null;
		r.queue.fill( null, 0, Math.min( list.length + 8, r.queue.length ) );

	}

	return true;

}

function decline( why ) { bundleCoverage.declined ++; bundleWhy[ why ] ++; return false; }

/** Around a list that is three's: draws inside it are not to be taken. */
export function bundlesPause() { const was = taking; taking = false; return was; }
export function bundlesResume( was ) { taking = was; }

function draw( r, f, renderList ) {

	const { plan, lane, queue, keys } = r, { table } = plan, { batches, renderer } = r, { renderId } = renderer._nodes.nodeFrame, changed = bundleChanged;
	const rows = batches === null ? 0 : renderList.length + batches.hidden;
	let slow = 0, l = renderList.length, done = 0, made = batches === null ? 0 : batches.made; // done: rows of the list, where a Batch is one item for many

	let i = 0;

	for ( ; i < l; i ++ ) {

		const item = renderList[ i ];

		if ( item.isBatch === true ) {

			if ( r.batch > 0 ) slow += turns( r, f, renderList, i );
			flush( r );
			done += batchDraw( item, renderer, r.camera, r.scene, r.lightsNode, null );
			renderer._batcher.flush(); renderer._batcher.idle = true;
			slowTurns ++;
			if ( batches.made !== made ) again();
			continue;

		}

		const { object } = item, h = object[ kSlot ];
		done ++;
		let e = h === undefined ? undefined : table[ h.i ], why = 'fresh';

		if ( e !== undefined && ( e.next === null || ( e.material === item.material && e.slotGroup === item.group ) || ( e = other( e, item ) ) !== null ) && e.good === true ) {

			const { record, materialNote: m, geometryNote: g, observer, slotGroup: group } = e;

			if ( object.onBeforeRender !== stockBeforeRender || object.onAfterRender !== stockAfterRender ) why = 'loud';
			else if ( e.object !== object || e.material !== item.material || e.geometry !== item.geometry || object.geometry !== e.geometry || group !== item.group || e.handle !== h || record.known === false ||
				e.clip !== item.clippingContext || e.clipKey !== e.clip.cacheKey || e.receive !== object.receiveShadow || object.static === true || e.copies !== object.count ||
				( group !== null && ( group.start !== e.start || group.count !== e.count ) ) || worldIsSlabs( object, h ) === false ) why = 'object';
			else {

				if ( plan.epoch !== epoch ) lookAtScene( r );
				if ( m.epoch !== epoch ) m.look();
				if ( g.epoch !== epoch ) g.look();

				if ( e.scene !== plan.version ) why = 'scene';
				else if ( m.version !== e.materialVersion ) why = 'material';
				else if ( g.version !== e.geometryVersion || g.odd ) why = 'geometry';
				else if ( observer.renderId !== renderId || ( e.looks !== null && ( ( e.looks.epoch !== epoch || e.looks.turn !== slowTurns ) ? e.looks.look() : e.looks.same ) === false ) || ( ( observer.syncedRender !== renderId || observer.syncedEpoch !== epoch ) && MEM_U32[ record.at + R_VERSION ] !== MEM_U32[ ( h.f - 8 ) >>> 2 ] ) ) why = 'shared';
				else {

					MEM_U32[ lane.list + r.batch ++ ] = e.at * 4;
					keys[ r.length ] = e.key; queue[ r.length ++ ] = e; e.serial = serial;
					continue;

				}

			}

		}

		if ( r.batch > 0 ) slow += turns( r, f, renderList, i );
		changed[ why ] ++; slow ++;
		three( r, f, item );
		if ( batches !== null && batches.made !== made ) again();

	}

	if ( r.batch > 0 ) slow += turns( r, f, renderList, l );
	bundleCoverage.slow += slow;
	return slow;

	// a render inside this one has made the list again, item by item

	function again() { made = batches.made; i = done - 1; l = rows; lane.room( l ); }

}

// A shader for many is ready: objects that stay as they are can be drawn together from now on. Some of them in each frame.
function offers( r, list ) {

	const { lane, renderer: { _batcher: batcher } } = r, { table } = r.plan, l = list.length, from = lane.offered, before = planStats.entered;
	let row = 0, n = 0, i = 0;

	for ( ; i < l && n < OFFERS; i ++ ) {

		const item = list[ i ]; // ( by rows: the list grows shorter as they join )
		if ( item.isBatch === true ) { row += item.rows; continue; }
		if ( row ++ < from ) continue;
		n ++;
		const h = item.object[ kSlot ];
		let e = h === undefined ? undefined : table[ h.i ];
		if ( e !== undefined && e.next !== null ) e = other( e, item );
		if ( e !== undefined && e !== null && e.good && e.object === item.object && e.material === item.material && e.scene === r.plan.version && e.materialNote.version === e.materialVersion && e.materialNote.epoch === epoch ) batcher.offer( e.renderObject, true );

	}

	lane.entered += planStats.entered - before;
	if ( i < l ) { lane.offered = row; return; }

	lane.offered = 0;
	if ( lane.entered < ENOUGH ) { lane.news = batcher.news; lane.offersAt = AGAIN_OFFERS; } // the whole list has been asked and nothing came of it
	lane.entered = 0;

}

function other( e, item ) {

	for ( e = e.next; e !== null; e = e.next ) if ( e.material === item.material && e.slotGroup === item.group ) return e;
	return null;

}

function put( r, e, key ) { e.serial = serial; r.keys[ r.length ] = key; r.queue[ r.length ++ ] = e; }

/** The matrices of the last `batch` entries of the queue, which are those of the items before `end`. */
function turns( r, f, list, end ) {

	const { lane, queue, batch: n } = r, first = r.length - n, out = lane.list + lane.size;
	r.batch = 0;
	slab.crossings ++;
	const refused = kernel.bundle_turn( lane.list * 4, n, out * 4 ), moved = MEM_U32[ out ], last = MEM_U32[ out + 1 ];

	bundleCoverage.kept += n - refused; bundleCoverage.moved += moved;
	coverage.handled += n - refused; coverage.moved += moved; coverage.same += n - refused - moved;
	if ( moved > 0 ) recordShows( queue[ first + last ].renderObject );
	if ( refused === 0 ) return 0;

	// NaN, a matrix in user hands, another front face: three's, in their place

	const at = Array.from( MEM_U32.subarray( out + 2, out + 2 + refused ) ), rest = queue.slice( first, r.length ), were = r.keys.slice( first, r.length ), shows = moved > 0 && last > at[ refused - 1 ] ? rest[ last ].renderObject : null;
	const items = at.map( k => list[ end - n + k ] );
	let from = 0;
	r.length = first;

	for ( let i = 0; i < at.length; i ++ ) {

		const k = at[ i ];

		for ( ; from < k; from ++ ) put( r, rest[ from ], were[ from ] );
		from = k + 1;
		bundleChanged.kernel ++;
		three( r, f, items[ i ] );

	}

	for ( ; from < n; from ++ ) put( r, rest[ from ], were[ from ] );
	if ( shows !== null ) recordShows( shows );
	return refused;

}

function three( r, f, item ) {

	const { renderer, scene, camera, lightsNode } = r, { object, geometry, material, group, clippingContext } = item, before = epoch;
	r.takes = 0; r.taken = null; slowTurns ++;

	if ( object.onBeforeRender !== stockBeforeRender || object.onAfterRender !== stockAfterRender ) { // may do anything with the pass: what was before it has to be in there

		flush( r );
		f.call( renderer, object, scene, camera, geometry, material, group, lightsNode, clippingContext, null );
		return;

	}

	taking = true;

	try {

		f.call( renderer, object, scene, camera, geometry, material, group, lightsNode, clippingContext, null );

	} finally { taking = false; }

	if ( r.takes === 1 && r.taken !== null && epoch === before ) learn( r, r.taken, item );

}

/** Is there anything that the next turns could not see? If not, the entry is good. */
function learn( r, e, item ) {

	const { renderObject, object } = e, { plan, backend } = r, h = object[ kSlot ], { material, geometry, group, clippingContext: clip } = item;
	e.good = false;
	if ( renderObject.material !== material || object.geometry !== geometry ) { bundleShy.asked ++; return; } // an override, or changed by its own callback

	// a still object is never refreshed again: if something ran during its one refresh ( an upload ), or its record was given up, we have to find out ourselves

	if ( ( renderObject._record === null || renderObject._record.known === false ) && h !== undefined && e.tries < TRIES && object.static !== true ) {

		e.tries ++;
		renderObject.getMonitor().learn( renderObject, epoch, true );

	}

	const record = renderObject._record;
	if ( record === null || record.known === false || h === undefined || record.handle !== h || record.block === null || record.block !== e.block || e.block.own !== null || clip === null || object.isInstancedMesh === true || object.static === true ) { bundleShy.record ++; return; }
	if ( object.isMesh !== true && object.isLine !== true && object.isPoints !== true ) { bundleShy.kind ++; return; }

	const observer = renderObject.getMonitor(), data = observer.renderObjects.get( renderObject ), { renderId } = r.renderer._nodes.nodeFrame;
	if ( observer.hasNode || data === undefined || data.record === undefined ) { bundleShy.nodes ++; return; }

	// a texture was disposed since three last refreshed it: none of its own?

	if ( record.disposed !== disposedTextures && texturesAre( record.maps, r.renderer._textures ) ) record.disposed = disposedTextures;

	const lights = observer.lightsAsked( renderObject.lightsNode, renderId ); // ( not the render's: that of many lights is another, src/wasm/lights.js )
	if ( lights === null || observer.movedOnly( renderObject, data, lights ) === false || recordTextures( renderObject ) === false ) { bundleShy.asked ++; return; }
	if ( record.row !== null && ( valuesChanged( record ) || MEM_U32[ record.mem.values + 2 ] !== record.row.number ) ) { bundleShy.values ++; return; } // ( V_SEEN: three left the block as it is: it is stale, there as here )

	const g = geometryNote( plan.geometries, r.renderer._attributes, observer, geometry ), m = materialNote( material, observer );
	if ( g.odd || m.odd || record.block.page.watch() === false ) { bundleShy.notes ++; return; }
	if ( plan.observer === null ) { plan.observer = observer; plan.epoch = NaN; }
	if ( plan.epoch !== epoch ) lookAtScene( r );

	const { page, offset, size } = record.block, U32 = MEM_U32, { at } = e, from = Math.floor( offset / 1024 );
	U32[ at ] = record.at * 4;
	U32[ at + 3 ] = page.unseen + from; U32[ at + 4 ] = Math.ceil( ( offset + size ) / 1024 ) - from;
	U32[ at + 5 ] = object.isMesh === true ? ( backend.get( renderObject ).frontFaceCW === true ? 1 : 0 ) : 2;

	e.record = record; e.handle = h; e.geometry = geometry; e.material = material; e.slotGroup = group; if ( group !== null ) { e.start = group.start; e.count = group.count; }
	e.clip = clip; e.clipKey = clip.cacheKey; e.receive = object.receiveShadow; e.copies = object.count; e.observer = observer; e.scene = plan.version; e.looks = looksOf( plan, record );

	// three notes one change of an object each time it looks, though it refreshes all of it: it may be long before it looks at this one again, and then has to know what the block shows

	data.materialVersion = observer.materialOnce( material, renderId );
	data.outputTargetVersion = observer.getOutputTargetData( data.outputTarget, renderObject.context )._version;
	data.geometryId = geometry.id; data.geometryVersion = observer.geometryOnce( geometry, renderId );

	e.materialNote = m; e.materialVersion = m.version; e.geometryNote = g; e.geometryVersion = g.version;

	record.auto = true;
	if ( record.binding._ahead === null ) record.binding._ahead = record;
	e.unseen = true;
	record.block.entry = e; backend.get( e.bindGroup ).entry = e;
	e.good = true; e.tries = 0;

	if ( e.home !== plan.table || e.index !== h.i || entered( plan.table[ h.i ], e ) === false ) {

		leave( e );
		const first = plan.table[ h.i ];
		e.next = first !== undefined && first.object === object ? first : null;
		if ( first !== undefined && first.object !== object ) for ( let x = first; x !== null; ) { const { next } = x; x.home = null; x.next = null; x = next; } // the slot has another object now
		plan.table[ h.i ] = e; e.home = plan.table; e.index = h.i;

	}

}

function entered( x, e ) { for ( ; x !== undefined && x !== null; x = x.next ) if ( x === e ) return true; return false; }

function leave( e ) {

	const { home, index } = e;
	if ( home === null ) return;
	e.home = null;
	let x = home[ index ];
	if ( x === e ) { if ( e.next === null ) delete home[ index ]; else home[ index ] = e.next; }
	else for ( ; x !== undefined && x !== null; x = x.next ) if ( x.next === e ) { x.next = e.next; break; }
	e.next = null;

}

/** three takes the object over, whatever comes after: to be asked where `good` is. */
export function bundlesSpoil( e ) { e.good = false; e.record.auto = false; }

/** A draw of three's own reads the object's block where it is. ( `unseen` ) */
export function bundlesRead( e ) { e.unseen = false; e.renderObject.renderer.backend.uniformPool.wantOf( e.renderObject ); }

export function bundlesForget( renderObject ) {

	const e = renderObject._entry;
	if ( e === null ) return;
	renderObject._entry = null;
	e.good = false;
	leave( e );

}

// ---- the draw of one object ----------------------------------------------------------------------

/** True: it is drawn with the others, or there is nothing to draw. */
export function bundlesTake( renderObject, quick ) {

	const r = run, { backend, context } = r, { object, material, geometry } = renderObject;
	r.takes ++;

	if ( object.isBatchedMesh === true || ( geometry.indirect !== null && geometry.indirect !== undefined ) || material.blending === CustomBlending || ( context.stencil === true && material.stencilWrite === true ) ) { bundleRefused.state ++; flush( r ); return false; }
	const params = renderObject.getDrawParameters();
	if ( params === null || backend.get( renderObject.pipeline ).error === true ) return true;

	let e = renderObject._entry;

	if ( e === null ) {

		const at = newItem();
		if ( at === 0 ) { flush( r ); return false; }
		e = renderObject._entry = new Entry( renderObject, at );
		left.register( e, at );
		MEM_U32.fill( 0, at, at + I_WORDS );

	}

	e.good = false;
	if ( describe( r, e, params ) === false ) { bundleRefused.external ++; flush( r ); return false; }

	if ( e.block === null && e.unseen ) bundlesRead( e );
	r.taken = e;
	put( r, e, e.key );
	if ( r.batches !== null ) r.renderer._batcher.offer( renderObject, quick );
	return true;

}

// Does a bind group belong to the object? The others are the same for all of a render.
function isOwn( bindGroup, data ) {

	if ( data.isOwn === undefined ) data.isOwn = bindGroup.bindings.some( ( { groupNode: g } ) => g === undefined || g.shared !== true || g.updateType === NodeUpdateType.OBJECT );
	return data.isOwn;

}

// Its key: found again as long as all it was made from is the same.
function describe( r, e, params ) {

	const { backend, plan } = r, { renderObject, object } = e, bindings = renderObject.getBindings(), pipeline = backend.get( renderObject.pipeline ).pipeline;
	const index = renderObject.getIndex(), vertex = renderObject.getVertexBuffers(), { vertexCount: count, firstVertex: first, instanceCount: instances } = params;
	const indexBuffer = index === null ? null : backend.get( index ).buffer, k = e.key;

	let same = k !== null && plan.keys.get( k.id ) === k && k.pipeline === pipeline && k.count === count && k.first === first && k.instances === instances && k.index === index && k.indexBuffer === indexBuffer && k.vertex.length === vertex.length && k.groups.length === bindings.length;
	for ( let i = 0; same && i < vertex.length; i ++ ) same = k.vertex[ i ] === vertex[ i ] && k.vertexBuffers[ i ] === backend.get( vertex[ i ] ).buffer;
	for ( let i = 0; same && i < bindings.length; i ++ ) same = k.slot === i ? backend.get( bindings[ i ] ).group === e.group && e.block.own === null : k.groups[ i ] === backend.get( bindings[ i ] );
	if ( same ) return true;

	if ( ! pipeline || indexBuffer === undefined || vertex.some( v => backend.get( v ).buffer === undefined ) || bindings.some( b => ! backend.get( b ).group || b.bindings.some( x => gone( x, backend ) ) ) ) return false; // whatever three does with these

	// the object's own group, if it has its uniforms in the pool and else only textures and samplers

	let slot = - 1, own = 0, block = null, rest = '';

	for ( let i = 0; i < bindings.length; i ++ ) if ( isOwn( bindings[ i ], backend.get( bindings[ i ] ) ) ) { own ++; slot = i; }

	if ( own === 1 ) for ( const b of bindings[ slot ].bindings ) {

		if ( b.isNodeUniformsGroup === true && block === null ) {

			block = backend.get( b );
			if ( block.page === undefined || block.page.address === 0 || block.own !== null || block.size % 16 !== 0 ) { slot = - 1; break; }

		} else if ( b.isSampledTexture === true ) {

			const t = backend.get( b.texture );
			if ( t.externalTexture !== undefined ) return false;
			rest += idOf( t.texture ) + ( b.store === true ? 's' + b.mipLevel : '' ) + ',';

		} else if ( b.isSampler === true ) rest += idOf( backend.get( b ).sampler ) + ',';
		else { slot = - 1; break; }

	}

	if ( own !== 1 || block === null ) slot = - 1;

	if ( slot === - 1 ) for ( const { bindings: list } of bindings ) for ( const b of list ) if ( b.isSampledTexture === true && backend.get( b.texture ).externalTexture !== undefined ) return false;

	const data = bindings.map( b => backend.get( b ) ), layout = slot === - 1 ? null : data[ slot ].layout.layoutGPU;
	const id = [ idOf( pipeline ), count, first, instances, index === null ? 0 : idOf( index ), index === null ? 0 : idOf( indexBuffer ), object.isPoints === true ? 1 : object.isLineSegments === true ? 2 : object.isLine === true ? 3 : 0,
		...vertex.map( v => idOf( v ) + ':' + idOf( backend.get( v ).buffer ) ), ...data.map( ( d, i ) => i === slot ? 'p' + idOf( layout ) + '/' + block.size + '/' + rest : idOf( d ) ) ].join();

	let key = plan.keys.get( id );

	if ( key === undefined ) {

		plan.keys.set( id, key = new Key( id ) );
		key.pipeline = pipeline; key.count = count; key.first = first; key.instances = instances;
		key.index = index; key.indexBuffer = indexBuffer; if ( index !== null ) key.indexFormat = index.array instanceof Uint16Array ? 'uint16' : 'uint32';
		key.vertex = vertex.slice(); key.vertexBuffers = vertex.map( v => backend.get( v ).buffer );
		key.groups = data.map( ( d, i ) => i === slot ? null : d );
		key.slot = slot; key.layout = layout; key.rest = layout === null ? '' : idOf( layout ) + '/' + block.size + '/' + rest; key.size = slot === - 1 ? 0 : block.size;
		if ( object.isMesh || object.isSprite ) key.triangles = instances * ( count / 3 ); // as Info.update
		else if ( object.isPoints ) key.points = instances * count;
		else if ( object.isLineSegments ) key.lines = instances * ( count / 2 );
		else key.lines = instances * ( count - 1 );

	}

	const group = slot === - 1 ? null : data[ slot ].group;
	if ( e.key !== null && ( e.group !== group || e.block !== ( slot === - 1 ? null : block ) ) && e.serial === serial ) flush( r ); // drawn before in this list, with others
	e.key = key;
	e.bindGroup = slot === - 1 ? null : bindings[ slot ];
	e.group = group;
	e.block = slot === - 1 ? null : block;
	MEM_U32[ e.at + 1 ] = slot === - 1 ? 0 : block.page.address + block.offset;
	MEM_U32[ e.at + 2 ] = slot === - 1 ? 0 : block.size;
	return true;

}

// ---- encoding ------------------------------------------------------------------------------------

/** Somebody else is about to use the pass of this context. */
export function bundlesFlush( context ) { for ( let r = run; r !== null; r = r.outer ) if ( r.context === context && r.length > 0 ) { if ( r.batch > 0 ) throw new Error( '3rs: bundles' ); flush( r ); } }

const _bundles = [];

function flush( r ) {

	const { queue, keys: kinds, length: n, lane, plan, backend, context } = r;
	if ( n === 0 ) return;
	r.length = 0; serial ++;
	const contextData = backend.get( context ), { info } = r.renderer;
	if ( lane.next === 0 && n >= SHORTEST ) plan.open.push( lane );

	for ( let start = 0; start < n; start += CHUNK ) {

		const l = Math.min( CHUNK, n - start );
		if ( l < SHORTEST ) { singles( r, contextData, start, l ); continue; } // ( between two objects with callbacks, or at the end )
		const number = lane.next ++;
		const c = lane.chunks[ number ] ?? ( lane.chunks[ number ] = new Chunk( number ) ), { keys } = c;
		let same = c.length === l;
		for ( let i = 0; i < l; i ++ ) { const k = kinds[ start + i ]; if ( keys[ i ] !== k ) { keys[ i ] = k; same = false; } }
		if ( l < c.length ) keys.fill( null, l, c.length );

		if ( same === false ) { c.length = l; c.seen = 0; c.drop(); }
		else if ( c.bundle !== null ) { for ( let i = 0; i < c.data.length; i ++ ) if ( c.data[ i ].group !== c.were[ i ] ) { c.drop(); c.seen = 0; break; } }

		if ( c.bundle === null && ++ c.seen > c.wait && r.budget > 0 && whole( r, c, start ) ) { r.budget --; record( r, c, start ); }

		if ( c.bundle !== null ) {

			c.replays ++;
			_bundles.push( c.bundle );
			if ( c.copies ) { const { items } = c, U32 = MEM_U32; for ( let i = 0; i < l; i ++ ) U32[ items + i ] = queue[ start + i ].at * 4; lane.pending.push( c ); }
			const { render } = info;
			render.drawCalls += c.draws; render.triangles += c.triangles; render.lines += c.lines; render.points += c.points;
			bundleCoverage.replayed += l; listHelped();

		} else {

			singles( r, contextData, start, l );

		}

	}

	execute( contextData );

}

// A texture that was disposed though an object that stays as it is has it: three goes on with the object's old bind group, but its binding is empty and no new one can be made.
const gone = ( b, backend ) => b.isSampledTexture === true && ( b.texture === null || ( backend.get( b.texture ).texture === undefined && backend.get( b.texture ).externalTexture === undefined ) );

// Can all bind groups of a chunk be made?
function whole( { queue, backend }, c, start ) {

	for ( let i = 0; i < c.length; i ++ ) if ( c.keys[ i ].slot !== - 1 ) for ( const b of queue[ start + i ].bindGroup.bindings ) if ( gone( b, backend ) ) return false;
	return true;

}

function singles( { queue, keys, backend, renderer }, contextData, start, l ) {

	execute( contextData );
	const { render } = renderer.info, { currentPass: pass, currentSets: sets } = contextData;

	for ( let i = start; i < start + l; i ++ ) {

		const e = queue[ i ], key = keys[ i ];
		encode( pass, sets, key, e.group );
		if ( e.block !== null ) backend.uniformPool.want( e.block.page );
		render.drawCalls ++; render.triangles += key.triangles; render.lines += key.lines; render.points += key.points;

	}

	bundleCoverage.single += l;

}

function execute( contextData ) {

	if ( _bundles.length === 0 ) return;
	contextData.currentPass.executeBundles( _bundles );
	_bundles.length = 0;
	bundleCoverage.replays ++;
	const sets = contextData.currentSets; // the pass has forgotten them
	sets.pipeline = null; sets.index = null; sets.attributes = {}; sets.bindingGroups = [];

}

// as WebGPUBackend._draw
function encode( pass, sets, key, group ) {

	if ( sets.pipeline !== key.pipeline ) { pass.setPipeline( key.pipeline ); sets.pipeline = key.pipeline; }
	const { groups, vertex } = key, { bindingGroups, attributes } = sets;

	for ( let i = 0; i < groups.length; i ++ ) {

		const g = groups[ i ] === null ? group : groups[ i ].group;
		if ( bindingGroups[ i ] !== g ) { pass.setBindGroup( i, g ); bindingGroups[ i ] = g; }

	}

	if ( key.index !== null && sets.index !== key.index ) { pass.setIndexBuffer( key.indexBuffer, key.indexFormat ); sets.index = key.index; }
	for ( let i = 0; i < vertex.length; i ++ ) if ( attributes[ i ] !== vertex[ i ] ) { pass.setVertexBuffer( i, key.vertexBuffers[ i ] ); attributes[ i ] = vertex[ i ]; }
	if ( key.index !== null ) pass.drawIndexed( key.count, key.instances, key.first, 0, 0 ); else pass.draw( key.count, key.instances, key.first, 0 );

}

function record( r, c, start ) {

	const { lane, backend, queue, context } = r, { device } = backend, l = c.length;
	let stride = lane.stride;
	for ( let i = 0; i < l; i ++ ) while ( c.keys[ i ].size > stride ) stride *= 2;

	if ( stride !== lane.stride ) { // larger blocks than any before: other positions for all

		for ( const x of lane.chunks ) if ( x !== c && x.bundle !== null ) return;
		lane.stride = stride; lane.pages.length = 0;
		for ( const x of lane.chunks ) { x.groups.fill( null ); x.rests.fill( '' ); }

	}

	const at = Math.floor( c.number / PAGE ), base = c.number % PAGE * CHUNK;
	let page = lane.pages[ at ];

	if ( page === undefined ) {

		try { page = lane.pages[ at ] = new Positions( device, stride ); } catch ( e ) { if ( e instanceof slab.OutOfMemory ) { c.wait = Infinity; return; } throw e; }

	}

	const encoder = backend.pipelineUtils.createBundleEncoder( context, 'bundle_' + c.number ), sets = { attributes: {}, bindingGroups: [], pipeline: null, index: null };
	c.data.length = c.were.length = 0;
	c.copies = false; c.draws = l; c.triangles = c.lines = c.points = 0;

	for ( let i = 0; i < l; i ++ ) {

		const key = c.keys[ i ], e = queue[ start + i ];
		let group = null;

		if ( key.slot !== - 1 ) {

			c.copies = true;
			if ( c.groups[ i ] === null || c.rests[ i ] !== key.rest ) { c.rests[ i ] = key.rest; c.groups[ i ] = backend.bindingUtils.createBindGroup( e.bindGroup, key.layout, { buffer: page.buffer, offset: ( base + i ) * stride, size: key.size } ); }
			group = c.groups[ i ];

		}

		if ( i === 0 || c.keys[ i - 1 ] !== key ) for ( const d of key.groups ) if ( d !== null && c.data.includes( d ) === false ) { c.data.push( d ); c.were.push( d.group ); }
		encode( encoder, sets, key, group );
		c.triangles += key.triangles; c.lines += key.lines; c.points += key.points;

	}

	c.bundle = encoder.finish();
	c.replays = 0;
	bundleCoverage.recorded ++;

}

/** The pass of this context is about to be submitted. */
export function bundlesSettle( context, { device, uniformPool: pool } ) {

	const list = plans.get( context );
	if ( list === undefined ) return;

	for ( const plan of list ) {

		for ( const lane of plan.open ) {

			if ( lane.chunks.length > lane.next ) { if ( ++ lane.idle > 600 ) { lane.chunks.length = lane.next; lane.idle = 0; } } else lane.idle = 0;
			lane.next = 0;
			if ( lane.pending.length === 0 ) continue;
			recordSettle();

			for ( const c of lane.pending ) {

				const page = lane.pages[ Math.floor( c.number / PAGE ) ], at = c.number % PAGE * CHUNK;
				slab.crossings ++;
				if ( kernel.bundle_put( c.items * 4, c.length, page.address + at * lane.stride, lane.stride, page.dirty + at ) !== 0 ) page.isDirty = true;

			}

			for ( const page of lane.pages ) if ( page !== undefined ) page.write( device.queue ); // ( made in any order )
			if ( pool.detached.size > 0 ) copyDetached( lane, device, pool );
			lane.pending.length = 0;

		}

		plan.open.length = 0;

	}

}

// Somebody has asked for the buffer of a block after its draw had been taken: what they write there is seen too ( WebGPUUniformPool.copy ).
function copyDetached( lane, device, pool ) {

	let encoder = null;

	for ( const { own, entry, size } of pool.detached ) {

		if ( entry === null ) continue;

		for ( const c of lane.pending ) {

			const i = MEM_U32.subarray( c.items, c.items + c.length ).indexOf( entry.at * 4 );
			if ( i === - 1 ) continue;
			const page = lane.pages[ Math.floor( c.number / PAGE ) ];
			if ( encoder === null ) encoder = device.createCommandEncoder( { label: 'uniformCopies' } );
			encoder.copyBufferToBuffer( own, 0, page.buffer, ( c.number % PAGE * CHUNK + i ) * lane.stride, size );

		}

	}

	if ( encoder !== null ) device.queue.submit( [ encoder.finish() ] );

}
