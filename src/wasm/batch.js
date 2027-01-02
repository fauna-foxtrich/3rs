// 3rs organ "batch": of a render list, the objects that are drawn by instanced draws get no JavaScript of their own. Contract: 3rs/WEBGPU-SEAM.md, "Batches".
// Kernel: 3rs/kernel/src/batch.rs. The draws themselves: src/renderers/webgpu/utils/WebGPUBatcher.js, which also works without this ( `batch-list` off ).
//
// An object that was drawn together with others gets an entry in the list's plan: its draw record, its group, and a number for each thing that could change:
//
//   its matrix, and the plain values of its material    the draw record ( record.js, recordValues.js ): compared by the kernel
//   geometry, material, receiveShadow, callbacks, count   touched( object ), from their setters
//   the rest of its material                              a Cell for each material: looked at once for each user epoch
//   lights, environment, size of the target, geometry     notes of the group; the second object of each batch is looked at by three's rules, for all
//   the slot, the record                                  object.id, and a serial number for each time the record was learned
//
// After the sort the kernel goes along the rows. A run of valid entries of one group becomes one item of the list, a Batch. At its turn the first, the
// second and the last of its objects are drawn three's way ( shared uniforms are written, attributes looked at, nodes left as in stock ), and the kernel
// moves what has changed of all between into the uniform pool's pages. If anything is not as expected, all of them are drawn three's way.

import { slab, organOff, slabStats, kSlot, worldUnwritten, HANDED_WORLD, XF_WORLD, MEM_U32, MEM_F32 } from './slab.js';
import { epoch, kernel, kernelHere, current, listKnown, userRan, coverage, partCoverage, K_CW, R_FLAGS, R_SERIAL } from './record.js';
import { rowRead } from './recordValues.js';
import { materialNumber } from './pipestate.js';
import { LF_LIST, LIST_NONE, FL_STOCKPOS } from './render.js';
import { cullSub } from './cull.js';
import { touchColumn, setTouchColumn, touched } from './touch.js';
import { LessDepth, LessEqualDepth, NoBlending, UnsignedShortType } from '../constants.js';
import { Object3D } from '../core/Object3D.js';

const E_RECORD = 0, E_ID = 1, E_TOUCH = 2, E_MATERIAL = 3, E_STAMP = 4, E_GROUP = 5, E_SINCE = 6, E_ITEM = 7, E_DIRTY = 8, E_SERIAL = 9, E_FREE = 10, E_HELD = 11, E_WORDS = 12;
const O_CAMERA = 0, O_SQUARE = 3, O_FLAT = 4, O_COUNTS = 9, O_SPHERES = 10, O_PARENT = 11, O_GROUP = 12, O_NEXT = 13, O_SAVED = 14, O_HEADS = 15, O_MASK = 16, O_WORDS = 17;
const P_PERM = 0, P_SLOTS = 1, P_IDS = 2, P_ENTRIES = 3, P_ROOM = 4, P_GROUPS = 5, P_COLUMN = 6, P_SCAN = 7, P_FEW = 8, P_ITEMS = 9, P_RUNS = 10, P_COUNT = 11, P_MOVED = 12, P_VALUED = 13, P_HELD = 14, P_WORDS = 15;
const C_USED = 1, C_WORDS = 4;
const NONE = 0xffffffff, GROUPS = 1024, CELLS = 256;
const FEW = 8; // shorter runs are not worth a Batch: three of its objects are drawn three's way
export const ENOUGH = 80; // the same where src/wasm/bundles.js would draw them ( Mac: a Batch costs 13 us more than bundles, and saves 0.13 us for each object that stands still, 0.3 if it moves )
const WAIT = 32; // scans until the next try, where changing the order has not helped
const EMPTY = 4; // lists without a batch, one after the other, until only every WAITth is looked at
const KEEP = 1024; // scans for which a list that was made again while it was drawn keeps stock's order
const SMALL = 64; // nor is a list with fewer rows worth a scan
const LOOK = 1024, LOOK_LONG = 256; // members of a list looked at in each scan ( of a longer list: fewer, in turn; they are far apart in memory ): has the application put an accessor of its own, or a Proxy's answer, over what was the kernel's?
const LOOKS = 4; // at a batch that is being drawn
const SWEEP = 256; // scans after which groups and cells nobody has met are let go

/** scans: lists looked at by the kernel; planned: batches it found; members: objects in them; taken: of these, drawn without JavaScript; lent: of those, with an override material or into a shadow map; broken: batches drawn three's way after all; placed: rows that stand with their group, out of stock's order. */
export const planStats = { scans: 0, planned: 0, members: 0, taken: 0, lent: 0, broken: 0, placed: 0, entered: 0, touched: 0, why: {} };
const why = reason => { planStats.why[ reason ] = ( planStats.why[ reason ] ?? 0 ) + 1; };

let stamps = 0; // no two states of groups and cells have the same
const stamp = () => ( stamps = ( stamps + 1 >>> 0 ) || 1 );
const small = () => globalThis.__3RS?.smallScenes === true;

// ---- what a mesh does not report by itself ---------------------------------------------------------

const { onBeforeRender, onAfterRender, onBeforeShadow, onAfterShadow } = Object3D.prototype;
const value = v => ( { value: v, writable: true, enumerable: true, configurable: true } );

// An assignment comes by the setter once, and leaves the property stock would have
function report( target, name, get ) { Object.defineProperty( target, name, { configurable: true, enumerable: false, get, set( v ) { Object.defineProperty( this, name, value( v ) ); touched( this ); planStats.touched ++; } } ); }

const getBefore = () => onBeforeRender, getAfter = () => onAfterRender, getOcclusion = () => undefined, getBeforeShadow = () => onBeforeShadow, getAfterShadow = () => onAfterShadow;
const LISTEN = [ [ 'onBeforeRender', getBefore ], [ 'onAfterRender', getAfter ], [ 'occlusionTest', getOcclusion ], [ 'onBeforeShadow', getBeforeShadow ], [ 'onAfterShadow', getAfterShadow ] ];

function listen() {

	if ( touchColumn !== null ) return;
	setTouchColumn( slab.addColumn( 'batch.touch', Uint32Array ) );
	for ( const [ name, get ] of LISTEN ) if ( Object3D.prototype[ name ] === get() ) report( Object3D.prototype, name, get );

}

let heard = 0; // moves when objects may have been given callbacks that nobody reported

// An application may replace the methods for all objects, which is an assignment to the prototype; and put them back, after which we listen again
function listening() {

	const p = Object3D.prototype;
	let all = true, back = false;

	for ( const [ name, get ] of LISTEN ) {

		const d = Object.getOwnPropertyDescriptor( p, name );
		if ( d !== undefined && d.get === get ) continue;
		if ( d !== undefined && d.get === undefined && d.value === get() && d.configurable === true ) { report( p, name, get ); back = true; } else all = false;

	}

	if ( back ) heard ++;
	return all;

}

function plain( object ) { return object.onBeforeRender === onBeforeRender && object.onAfterRender === onAfterRender && object.occlusionTest === undefined && object.static !== true && object.count === 1; }

/** In a shadow map three asks for more ( ShadowBaseNode ). Behind a WebGLRenderer a mesh may have a material for it ( renderers/auto ), which no setter reports: looked at with the others ( project.js, check ). */
function plainShadow( object, renderer ) { return object.onBeforeShadow === onBeforeShadow && object.onAfterShadow === onAfterShadow && ( ! renderer.facade || object.customDepthMaterial === undefined ); }
export function shadowOdd( list, object, renderer ) { const { override } = list[ kPlan ]; return override !== null && override.isShadowPassMaterial === true && !! renderer.facade && object.customDepthMaterial !== undefined; }

// ---- a plan for each render list -------------------------------------------------------------------

class Cell {

	constructor( at, row, source, scalars ) { this.at = at; this.row = row; this.source = source; this.scalars = scalars; this.epoch = NaN; this.number = 0; this.structure = 0; this.made = 0; this.over = 0; this.side = null; }

}

// What an override material is, but for what Renderer.renderObject lends it for each object. Those fields are asked of the object's own material.
const OVER = [ 'version', 'visible', 'blending', 'premultipliedAlpha', 'blendSrc', 'blendDst', 'blendEquation', 'blendSrcAlpha', 'blendDstAlpha', 'blendEquationAlpha', 'colorWrite', 'depthWrite', 'depthTest', 'depthFunc', 'stencilWrite', 'stencilFunc', 'stencilFail',
	'stencilZFail', 'stencilZPass', 'stencilFuncMask', 'stencilWriteMask', 'polygonOffset', 'polygonOffsetFactor', 'polygonOffsetUnits', 'side', 'alphaToCoverage', 'alphaHash', 'wireframe', 'forceSinglePass', 'colorNode', 'depthNode', 'positionNode', 'castShadowNode' ];

// A shadow map's material is three's own, and is lent these for each object, too: by what the object's material is, which is looked at ( lentNothing, shadowSide, side )
const LENT_IN_SHADOW = new Set( [ 'side', 'colorNode', 'depthNode', 'positionNode' ] ), OVER_SHADOW = OVER.filter( k => LENT_IN_SHADOW.has( k ) === false );

class Over {

	constructor( m ) { this.epoch = NaN; this.keys = m.isShadowPassMaterial === true ? OVER_SHADOW : OVER; this.was = this.keys.map( () => NaN ); this.number = 0; }

	look( m ) { const { was, keys } = this; let same = true; this.epoch = epoch; for ( let i = 0; i < keys.length; i ++ ) { const v = m[ keys[ i ] ]; if ( v !== was[ i ] ) { was[ i ] = v; same = false; } } if ( same === false ) this.number ++; }

}

const LENDS = [ 'positionNode', 'transmissionNode', 'backdropNode', 'castShadowNode', 'maskShadowNode', 'maskNode', 'colorNode', 'depthNode' ];

/** Is the override material the same for this one's objects as for all others ( Renderer.renderObject, _getShadowNodes ), but for the side? */
function lentNothing( m ) {

	if ( m.allowOverride !== true || m.transparent !== false || m.alphaTest !== 0 || m.alphaMap || m.displacementMap || m.transmission > 0 || m.alphaHash === true ) return false;
	if ( m.isNodeMaterial === true ) for ( const k of LENDS ) if ( m[ k ] ) return false;
	return true;

}

class Group {

	constructor( index, run, renderObject ) {

		this.index = index; this.stamp = 0; this.used = 0; this.notes = null;
		this.pipeline = run.pipeline; this.many = run.many; this.index_ = run.index; this.vertexBuffers = run.vertexBuffers; this.count = run.count; this.first = run.first; this.bindings = run.bindings;
		this.lights = renderObject.lightsNode; this.scene = renderObject.scene; this.geometry = renderObject.geometry;

	}

}

/** An item of the render list that stands for the rows `start .. start + rows` of its sorted table. */
class Batch {

	constructor() { this.isBatch = true; this.plan = null; this.start = 0; this.rows = 0; this.group = null; this.since = 0; this.epoch = 0; this.context = null; }

}

const kPlan = Symbol( '3rs_batchPlan' ), kPlans = Symbol( '3rs_batchPlans' ); // of a render list: the plan it is being made for; all of them
const PLANS = 6; // an application draws one scene with one camera into several targets in turn ( depth, normals, the picture ), and all go by the same list
const left = /*@__PURE__*/ new FinalizationRegistry( ( { mem, blocks } ) => { for ( const k in mem ) if ( mem[ k ] !== 0 ) slab.free( mem[ k ] ); for ( const at of blocks ) slab.free( at ); } );

class Plan {

	constructor( list ) {

		this.mem = { params: 0, entries: 0, groups: 0, rows: 0, order: 0 }; // byte addresses
		this.room = 0; // entries
		this.rows = 0; // room for so many rows of a list
		this.few = 0; // ENOUGH, if bundles draw the rest of the list
		this.held = 0; // rows whose matrix user code holds, at the last scan
		this.dull = 0; // times that the list is drawn until its single items are offered to the batcher again
		this.empty = 0; // scans that found nothing, one after the other; from EMPTY on, negative: lists that are not looked at
		this.orders = 0; this.wait = 0; // likewise of `order`; scans until the order is looked at again
		this.groups = []; this.byPipeline = new Map();
		this.cells = new Map(); this.freeCells = []; this.blocks = []; // ( addresses )
		this.keep = - 1; // until that scan, stock's order
		this.scan = 0; this.epoch = NaN; this.looked = 0; // the row after the last one of LOOK
		this.heard = heard;
		this.ready = false; // a scan for the list that is being made
		this.hidden = 0; // rows of the list that have no item of their own
		this.busy = 0; this.made = 0; // the list is being drawn; how often it was made again meanwhile
		this.watched = false; // code of the user's has run meanwhile
		this.lights = []; // met on the walk
		this.table = null; this.objects = null; this.geometries = null; this.materials = null;
		this.pool = []; this.used = 0; // of Batch
		this.context = null; // the render context of its render objects
		this.override = null; // scene.overrideMaterial, as they were drawn
		this.turn = 0; // of the list, when it was last drawn by this plan
		this.lent = new Map(); // with an override material: row -> Map: the object's own material -> Cell
		this.over = null; // likewise: what the override material was ( Over )
		left.register( list, { mem: this.mem, blocks: this.blocks } );

	}

	memory( key, bytes ) {

		const at = slab.tryMalloc( bytes );
		if ( at === 0 ) return false;
		MEM_U32.fill( 0, at >>> 2, at + bytes >>> 2 );
		const was = this.mem[ key ];
		if ( key === 'entries' && was !== 0 ) MEM_U32.copyWithin( at >>> 2, was >>> 2, ( was >>> 2 ) + this.room * E_WORDS );
		if ( was !== 0 ) slab.free( was );
		this.mem[ key ] = at;
		return true;

	}

	/** Everything that was known is not. */
	clear() {

		if ( this.mem.entries !== 0 ) MEM_U32.fill( 0, this.mem.entries >>> 2, ( this.mem.entries >>> 2 ) + this.room * E_WORDS );
		if ( this.mem.groups !== 0 ) MEM_U32.fill( 0, this.mem.groups >>> 2, ( this.mem.groups >>> 2 ) + GROUPS * 2 );
		this.groups.length = 0; this.byPipeline.clear();

	}

	setGroup( g, cw = - 1 ) {

		const at = ( this.mem.groups >>> 2 ) + g.index * 2;
		MEM_U32[ at ] = g.stamp = stamp(); if ( cw >= 0 ) MEM_U32[ at + 1 ] = cw;

	}

	// ---- materials

	/** `source`: the object's own material, if it is drawn with the scene's override material. */
	cellOf( row, source, scalars ) {

		let { cells } = this, key = row;
		if ( source !== null ) { cells = this.lent.get( row ); if ( cells === undefined ) this.lent.set( row, cells = new Map() ); key = source; }
		let cell = cells.get( key );

		if ( cell === undefined ) {

			if ( this.freeCells.length === 0 ) {

				const at = slab.tryMalloc( CELLS * C_WORDS * 4 ); // ( kept: an entry may still name one )
				if ( at === 0 ) return null;
				this.blocks.push( at );
				MEM_U32.fill( 0, at >>> 2, ( at >>> 2 ) + CELLS * C_WORDS );
				for ( let i = CELLS - 1; i >= 0; i -- ) this.freeCells.push( ( at >>> 2 ) + i * C_WORDS );

			}

			cells.set( key, cell = new Cell( this.freeCells.pop(), row, source, scalars ) );
			cell.made = this.scan;

		}

		if ( source !== null && cell.scalars !== scalars && ( scalars === null || cell.scalars === null || same( cell.scalars, scalars ) === false ) ) return null; // ( another shader of the same two materials )
		if ( cell.epoch !== epoch ) this.look( cell );
		return cell;

	}

	look( cell ) {

		if ( cell.source !== null ) { this.lookLent( cell ); return; }
		const { row } = cell, good = rowRead( row ), number = good ? materialNumber( row.material ) : 0;
		cell.epoch = epoch;
		if ( number === 0 || cell.number !== number || cell.structure !== row.structure ) { cell.number = number; cell.structure = row.structure; MEM_U32[ cell.at ] = stamp(); }

	}

	lookLent( cell ) {

		const { row, source, scalars } = cell, { override, over } = this, m = lentNothing( source ) && ( row === null || rowRead( row ) ) ? materialNumber( source ) : 0;
		if ( over.epoch !== epoch ) over.look( override );
		let good = m !== 0;
		if ( scalars !== null ) for ( let i = 0; i < scalars.length; i += 2 ) if ( override[ scalars[ i ] ] !== scalars[ i + 1 ] ) good = false;
		const structure = row === null ? 0 : row.structure, number = good ? m : 0;
		cell.epoch = epoch;
		if ( number === 0 || cell.number !== number || cell.structure !== structure || cell.over !== over.number || cell.side !== source.shadowSide ) { cell.number = number; cell.structure = structure; cell.over = over.number; cell.side = source.shadowSide; MEM_U32[ cell.at ] = stamp(); }

	}

	lookAtMaterials() {

		if ( this.epoch === epoch ) return;
		this.epoch = epoch;
		for ( const cell of this.cells.values() ) if ( cell.epoch !== epoch ) this.look( cell );
		for ( const cells of this.lent.values() ) for ( const cell of cells.values() ) if ( cell.epoch !== epoch ) this.look( cell );

	}

	/** Code of the user's comes next, in the middle of the list. */
	watch() { this.watched = true; }

	sweep() {

		const old = this.scan - SWEEP;
		const go = cells => { for ( const [ key, cell ] of cells ) if ( MEM_U32[ cell.at + C_USED ] < old && cell.made < old ) { MEM_U32[ cell.at ] = stamp(); this.freeCells.push( cell.at ); cells.delete( key ); } };
		go( this.cells );
		for ( const [ row, cells ] of this.lent ) { go( cells ); if ( cells.size === 0 ) this.lent.delete( row ); }
		for ( const [ pipeline, list ] of this.byPipeline ) { const stay = list.filter( g => g.used >= old ); if ( stay.length < list.length ) { for ( const g of list ) if ( g.used < old ) { MEM_U32[ ( this.mem.groups >>> 2 ) + g.index * 2 ] = 0; this.groups[ g.index ] = null; } if ( stay.length > 0 ) this.byPipeline.set( pipeline, stay ); else this.byPipeline.delete( pipeline ); } }

	}

	// ---- an object has been drawn with others

	groupOf( run, renderObject, batcher ) {

		let list = this.byPipeline.get( run.pipeline );
		if ( list === undefined ) this.byPipeline.set( run.pipeline, list = [] );

		for ( const g of list ) if ( g.index_ === run.index && g.count === run.count && g.first === run.first && g.many === run.many && g.lights === renderObject.lightsNode && g.scene === renderObject.scene && g.geometry === renderObject.geometry && batcher.alike( g, run.bindings, run.vertexBuffers ) ) return g;

		let i = this.groups.indexOf( null ); if ( i < 0 ) i = this.groups.length;
		if ( i >= GROUPS ) return null;
		const g = this.groups[ i ] = new Group( i, run, renderObject );
		list.push( g );
		return g;

	}

	/** `quick`: three's rules have found nothing to refresh but the matrix and the material's values. */
	enter( run, renderObject, block, item, quick, batcher ) {

		let r = renderObject._record;

		// three's rules have found nothing to refresh, and the record has been given up at some time: a still object would never be learned again ( recordLearn compares all that the block shows )

		if ( ( r === null || r.known === false ) && quick && current !== null && epoch !== renderObject._tried && renderObject._tries < 4 ) {

			renderObject._tried = epoch;
			renderObject._tries ++;
			renderObject.getMonitor().learn( renderObject, epoch );
			r = renderObject._record;

		}

		const { _sourceMaterial: source } = renderObject, { override } = this;
		if ( r === null || r.known === false || ( r.row === null && ( override === null || r.scalars === null ) ) || ( source === null ) !== ( override === null ) || r.block !== block || block.own !== null || block.page.marksAt === 0 ) return;

		const { object } = renderObject, slot = r.handle.i, g = run.group ??= this.groupOf( run, renderObject, batcher );
		if ( g === null || g.geometry !== renderObject.geometry || g.lights !== renderObject.lightsNode ) return;
		g.used = this.scan;
		const at = ( this.mem.entries >>> 2 ) + slot * E_WORDS, inside = slot < this.room;

		if ( quick && inside && MEM_U32[ at + E_RECORD ] === r.at * 4 && MEM_U32[ at + E_SERIAL ] === MEM_U32[ r.at + R_SERIAL ] && MEM_U32[ at + E_SINCE ] === g.stamp && MEM_U32[ at + E_ID ] === object.id &&
			MEM_U32[ at + E_TOUCH ] === MEM_U32[ touchColumn.at( slot ) ] && MEM_U32[ at + E_STAMP ] === MEM_U32[ MEM_U32[ at + E_MATERIAL ] >>> 2 ] && MEM_U32[ at + E_ITEM ] === item ) return;

		if ( inside === false || renderObject.group !== null || renderObject.context !== this.context || plain( object ) === false || ( renderObject.material.isShadowPassMaterial === true && plainShadow( object, renderObject.renderer ) === false ) ) return;

		const notes = renderObject.getMonitor().notesOf( renderObject );
		if ( notes === null ) return;
		const cw = winding( r ), known = g.notes !== null && same( g.notes, notes );
		if ( g.stamp === 0 ) this.setGroup( g, cw ); else if ( known === false ) this.setGroup( g );
		if ( known === false ) g.notes = copy( notes );

		const cell = this.cellOf( r.row, source, r.row === null ? r.scalars : null );
		if ( cell === null || cell.number === 0 ) return;

		if ( MEM_U32[ r.at + R_SERIAL ] === 0 ) MEM_U32[ r.at + R_SERIAL ] = stamp(); // ( else another list has an entry for it already, and it has not been learned again since )
		MEM_U32[ at + E_RECORD ] = r.at * 4; MEM_U32[ at + E_SERIAL ] = MEM_U32[ r.at + R_SERIAL ]; MEM_U32[ at + E_ID ] = object.id; MEM_U32[ at + E_TOUCH ] = MEM_U32[ touchColumn.at( slot ) ];
		MEM_U32[ at + E_MATERIAL ] = cell.at * 4; MEM_U32[ at + E_STAMP ] = MEM_U32[ cell.at ]; MEM_U32[ at + E_GROUP ] = g.index; MEM_U32[ at + E_SINCE ] = g.stamp;
		MEM_U32[ at + E_ITEM ] = item; MEM_U32[ at + E_DIRTY ] = block.page.marksAt + ( block.offset >>> 10 ); MEM_U32[ at + E_FREE ] = free( renderObject, override !== null && depthAlone( override ) ) ? 1 : 0;
		r.joined = true; r.binding._ahead = r;
		planStats.entered ++;

	}

}

// May the object change places with others that it does not touch ( batch.rs )? Its depths are those of a surface inside its bounding sphere, the nearer one wins, and it shows.
// ( A mesh that is never culled may have a sphere that is not true. ) Whatever is asked here of the material moves its number ( pipestate.js ) or its structure.
// Where all are drawn with one material that writes depth alone, the nearest depth is left in any order.
function free( { object, material }, depth ) { // ( stencil and other depth functions: WebGPUBatcher.refuse, and below; an alpha test of the object's own: lentNothing )

	return ( depth || material.transparent === false || material.blending === NoBlending ) && object.frustumCulled === true && ( material.colorWrite === true || depth ) && material.polygonOffset !== true && ! material.displacementMap && ( material.depthFunc === LessEqualDepth || material.depthFunc === LessDepth );

}

const depthAlone = m => m.colorWrite === false && m.alphaHash !== true && m.alphaToCoverage !== true && m.maskNode == null && m.opacityNode == null && m.alphaTestNode == null;

// K_CW is right once the kernel has computed a matrix; for an object that has not moved since it was learned it is not
function winding( r ) {

	if ( r.cw === false ) {

		r.cw = true; const { F64 } = slab, x = r.handle.x + XF_WORLD;
		const n11 = F64[ x ], n21 = F64[ x + 1 ], n31 = F64[ x + 2 ], n12 = F64[ x + 4 ], n22 = F64[ x + 5 ], n32 = F64[ x + 6 ], n13 = F64[ x + 8 ], n23 = F64[ x + 9 ], n33 = F64[ x + 10 ];
		const det = n11 * ( n22 * n33 - n23 * n32 ) - n12 * ( n21 * n33 - n23 * n31 ) + n13 * ( n21 * n32 - n22 * n31 );
		if ( det < 0 ) MEM_U32[ r.at + R_FLAGS ] |= K_CW; else MEM_U32[ r.at + R_FLAGS ] &= ~ K_CW;

	}

	return MEM_U32[ r.at + R_FLAGS ] & K_CW;

}

// notes: a flat array of numbers, strings and references ( NodeMaterialObserver.notesOf )
const same = ( a, b ) => { if ( a.length !== b.length ) return false; for ( let i = 0; i < a.length; i ++ ) if ( a[ i ] !== b[ i ] ) return false; return true; };
const copy = a => a.slice();

// ---- the list is made ( project.js ) ---------------------------------------------------------------

let batching = 0; // renderers that batch: without one nothing here costs anything
export function batchesWanted() { batching ++; }

function planFor( plans, context, override ) { for ( let i = 0; i < plans.length; i ++ ) if ( plans[ i ].context === context && plans[ i ].override === override ) return plans[ i ]; return undefined; }

/**
 * After the kernel has walked and sorted: which rows are drawn together? Returns whether batchFill() is to make the list.
 * `sorted`: the kernel's order is final, and every row is its own.
 */
export function batchScan( c, ord, t, list, renderer, camera, run ) {

	const plans = list[ kPlans ];
	if ( plans === undefined ) return false;
	for ( const p of plans ) if ( p.busy > 0 ) return false; // batchMade
	const plan = list[ kPlan ] = planFor( plans, renderer._currentRenderContext, ord.objs[ 0 ].overrideMaterial ?? null );
	if ( plan === undefined ) return false;
	plan.ready = false;
	if ( renderer._batcher === null || plan.groups.length === 0 || kernel === null || organOff( 'batch-list' ) || organOff( 'record' ) ) return false;
	if ( plan.empty < 0 ) { plan.empty ++; return false; }

	// positions that three's code decides: lights, which only have to be told ( fill() in project.js ), or objects, which we leave to it

	const { U8 } = slab, { n } = t, { lights } = plan;
	let opaque = 0, rest = 0;
	lights.length = 0;
	for ( let e = 0; e < n; e ++ ) { const lf = U8[ t.LF + e ]; if ( ( lf & FL_STOCKPOS ) !== 0 ) { const k = slab.U32[ t.OPOS + e ], o = ord.objs[ k ]; if ( o.isLight !== true || cullSub( c, k, run ) ) { why( 'an object of three\'s' ); return false; } lights.push( o ); continue; } const k = lf & LF_LIST; if ( k === LIST_NONE ) continue; if ( k === 0 ) opaque ++; else rest ++; }
	if ( opaque < ( small() ? 4 : SMALL ) ) return false;
	if ( listening() === false ) { why( 'callbacks for all' ); return false; }
	if ( plan.heard !== heard ) { plan.heard = heard; plan.clear(); return false; }

	if ( plan.rows < opaque ) { let rows = 256; while ( rows < opaque ) rows *= 2; if ( plan.memory( 'rows', rows * 16 ) === false ) { plan.rows = 0; return false; } plan.rows = rows; }

	userRan(); // scene.onBeforeRender has run since anything was looked at
	plan.scan ++;
	if ( plan.scan % SWEEP === 0 ) plan.sweep();
	// materials are as they were at the last look: the next one is just before the draw ( batchDraw ), which finds what has changed
	if ( plan.over !== null ) { const { number } = plan.over; plan.over.look( plan.override ); if ( number !== plan.over.number ) plan.lookAtMaterials(); } // but one for all is soon looked at, and may have been free to be drawn in any order

	const { U32 } = slab, p = plan.mem.params >>> 2;
	U32[ p + P_PERM ] = t.PERM * 4; U32[ p + P_SLOTS ] = t.OSLOT * 4; U32[ p + P_IDS ] = t.OID * 4; U32[ p + P_ENTRIES ] = plan.mem.entries; U32[ p + P_ROOM ] = plan.room; U32[ p + P_GROUPS ] = plan.mem.groups;
	U32[ p + P_COLUMN ] = touchColumn.id; U32[ p + P_SCAN ] = plan.scan; U32[ p + P_FEW ] = small() ? 4 : plan.few || FEW; U32[ p + P_ITEMS ] = plan.mem.rows; U32[ p + P_RUNS ] = plan.mem.rows + plan.rows * 4;

	slab.crossings ++; planStats.scans ++;
	if ( plan.held > 0 ) lookAtHeld( plan, ord, t );
	let members = kernel.batch_scan( plan.mem.params, 0, opaque );
	plan.held = MEM_U32[ p + P_HELD ];

	if ( opaque - members > opaque / 8 && plan.groups.length > 1 && plan.scan > plan.keep && organOff( 'batch-order' ) === false ) {

		if ( plan.wait > 0 ) plan.wait --;
		else if ( orderFor( plan, renderer, camera, opaque ) ) {

			slab.crossings += 2;
			planStats.placed += kernel.batch_order( plan.mem.params, plan.mem.order, opaque );
			const was = members;
			members = kernel.batch_scan( plan.mem.params, 0, opaque );
			if ( members - was < opaque / 8 ) plan.wait = small() ? 0 : WAIT;

		} else plan.wait = small() ? 0 : WAIT;

	}

	if ( members === 0 ) { if ( ++ plan.empty >= EMPTY && small() === false ) plan.empty = - WAIT; return false; }
	plan.empty = 0;

	plan.table = t; plan.objects = ord.objs; plan.geometries = c.geos; plan.materials = c.bmats; plan.opaque = opaque; plan.rest = rest;
	planStats.members += members;
	return plan.ready = true;

}

/** An application that has read `object.matrixWorld` may write into it, and no setter tells: its numbers are compared with the slab's. ( After that, in this list: seen by the next. ) */
function lookAtHeld( plan, ord, t ) {

	const { U8, U32 } = slab, at = ( plan.mem.entries >>> 2 ) + E_HELD;

	for ( let e = 0; e < t.n; e ++ ) {

		const slot = U32[ t.OSLOT + e ], h = ord.objs[ U32[ t.OPOS + e ] ][ kSlot ];
		if ( slot < plan.room && h !== undefined && ( U8[ h.f + 1 ] & HANDED_WORLD ) !== 0 && worldUnwritten( h ) ) MEM_U32[ at + slot * E_WORDS ] = plan.scan;

	}

}

/** What the kernel needs to know before it changes the order: how far apart must two surfaces be for the depth buffer to tell them apart? */
function orderFor( plan, renderer, camera, rows ) {

	const p = camera.projectionMatrix.elements, v = renderer._renderTarget !== null ? renderer._renderTarget.viewport : renderer._canvasTarget._viewport, perspective = p[ 11 ] === - 1 && p[ 15 ] === 0, slope = Math.abs( perspective ? p[ 14 ] : p[ 10 ] );
	if ( renderer.logarithmicDepthBuffer === true || camera.isArrayCamera === true || ( perspective === false && ( p[ 11 ] !== 0 || p[ 15 ] !== 1 ) ) || p[ 3 ] !== 0 || p[ 7 ] !== 0 || slope > 0 === false || ( v.minDepth ?? 0 ) !== 0 || ( v.maxDepth ?? 1 ) !== 1 ) return false;

	if ( plan.orders < rows ) {

		const room = plan.rows; let heads = 256; while ( heads < room ) heads *= 2;
		plan.orders = 0;
		if ( plan.memory( 'order', O_WORDS * 4 + 12 + GROUPS * 4 + room * 32 + heads * 4 ) === false ) return false;
		plan.orders = room;
		const o = plan.mem.order >>> 2; let at = ( ( plan.mem.order + O_WORDS * 4 + 15 ) & ~ 15 ) >>> 0; // (above 2 GiB & gives a negative number)
		for ( const [ k, bytes ] of [ [ O_SPHERES, room * 16 ], [ O_COUNTS, GROUPS * 4 ], [ O_PARENT, room * 4 ], [ O_GROUP, room * 4 ], [ O_NEXT, room * 4 ], [ O_SAVED, room * 4 ], [ O_HEADS, heads * 4 ] ] ) { MEM_U32[ o + k ] = at; at += bytes; }
		MEM_U32[ o + O_MASK ] = heads - 1;

	}

	// eight steps of the depth buffer, along the steepest ray of the picture

	const depth = plan.context.depthTexture, step = 8 / ( depth && depth.type === UnsignedShortType ? 65536 : 16777216 ) / slope, { elements: e } = camera.matrixWorld, o = plan.mem.order >>> 2;
	const x = ( 1 + Math.abs( p[ 8 ] ) ) / Math.abs( p[ 0 ] ), y = ( 1 + Math.abs( p[ 9 ] ) ) / Math.abs( p[ 5 ] );
	MEM_F32[ o + O_CAMERA ] = e[ 12 ]; MEM_F32[ o + O_CAMERA + 1 ] = e[ 13 ]; MEM_F32[ o + O_CAMERA + 2 ] = e[ 14 ];
	MEM_F32[ o + O_SQUARE ] = perspective ? step * Math.sqrt( 1 + x * x + y * y ) : 0; MEM_F32[ o + O_FLAT ] = perspective ? 0 : step;
	return true;

}

/** Members of batches, at most LOOK of them: f( row ) false stops. */
export function batchLook( list, f ) {

	const plan = list[ kPlan ], { U32 } = slab, { PERM } = plan.table, runs = ( plan.mem.rows >>> 2 ) + plan.rows, n = U32[ ( plan.mem.params >>> 2 ) + P_COUNT ], all = plan.opaque <= LOOK;
	const from = all || plan.looked >= plan.opaque ? 0 : plan.looked, to = plan.looked = Math.min( from + ( all ? LOOK : LOOK_LONG ), plan.opaque );

	for ( let i = 0; i < n; i ++ ) {

		const start = U32[ runs + i * 3 + 1 ], end = start + U32[ runs + i * 3 + 2 ];
		if ( U32[ runs + i * 3 ] === NONE || end <= from ) continue;
		if ( start >= to ) break;
		for ( let j = Math.max( start, from ), l = Math.min( end, to ); j < l; j ++ ) if ( f( U32[ PERM + j ] ) === false ) return false;

	}

	return true;

}

/** The rows that get an item of their own: f( row ) false stops. */
export function batchSingles( list, f ) {

	const plan = list[ kPlan ], { U32 } = slab, { PERM } = plan.table, runs = ( plan.mem.rows >>> 2 ) + plan.rows, n = U32[ ( plan.mem.params >>> 2 ) + P_COUNT ];

	for ( let i = 0; i < n; i ++ ) if ( U32[ runs + i * 3 ] === NONE ) for ( let j = U32[ runs + i * 3 + 1 ], l = j + U32[ runs + i * 3 + 2 ]; j < l; j ++ ) if ( f( U32[ PERM + j ] ) === false ) return false;
	for ( let j = plan.opaque, l = j + plan.rest; j < l; j ++ ) if ( f( U32[ PERM + j ] ) === false ) return false;
	return true;

}

/** A list begins to be made, by whatever way: inside itself, if a callback renders the same scene. The loop around it goes on in the new list where it was in the old one, so both need one order. */
export function batchMade( list ) { const plans = list[ kPlans ]; if ( plans === undefined ) return; for ( const plan of plans ) { plan.hidden = 0; if ( plan.busy > 0 ) { plan.made ++; plan.keep = plan.scan + KEEP; } } }

/** The list is made without batchFill(). */
export function batchNot( list ) { const plan = list[ kPlan ]; if ( plan !== undefined ) plan.ready = false; return false; }

export const batchReady = list => list[ kPlan ] !== undefined && list[ kPlan ].ready;

/** The render list, in its final order. push( row ): makes the item of one row. */
export function batchFill( list, context, push ) {

	const plan = list[ kPlan ], { U32 } = slab, { PERM } = plan.table, runs = ( plan.mem.rows >>> 2 ) + plan.rows, n = U32[ ( plan.mem.params >>> 2 ) + P_COUNT ];
	plan.ready = false; plan.used = 0;
	for ( const light of plan.lights ) list.pushLight( light );

	for ( let i = 0; i < n; i ++ ) {

		const g = U32[ runs + i * 3 ], start = U32[ runs + i * 3 + 1 ], rows = U32[ runs + i * 3 + 2 ];
		if ( g === NONE ) { for ( let j = start; j < start + rows; j ++ ) push( U32[ PERM + j ] ); continue; }

		const b = plan.pool[ plan.used ++ ] ??= new Batch();
		b.plan = plan; b.start = start; b.rows = rows; b.group = plan.groups[ g ]; b.since = b.group.stamp; b.epoch = NaN; b.context = context;
		list.opaque.push( b );
		plan.hidden += rows - 1;
		planStats.planned ++;

	}

	for ( let j = plan.opaque, l = j + plan.rest; j < l; j ++ ) push( U32[ PERM + j ] );

}

// ---- the list is drawn ( Renderer._renderObjects ) ---------------------------------------------------

let turns = 0;

/** The plan of a list that is about to be drawn, or null. `list`: the RenderList whose opaque items these are. */
export function batchList( list, context, batcher, override ) {

	if ( batching === 0 || batcher === null || listKnown() === false || kernelHere() === false || organOff( 'batch-list' ) ) return null;
	const plans = list[ kPlans ];
	let plan = plans === undefined ? undefined : planFor( plans, context, override );

	if ( plan === undefined ) {

		if ( small() === false && list.opaque.length < SMALL ) return null;

		if ( plans !== undefined && plans.length === PLANS ) { // the one that has not been drawn for the longest time

			for ( const p of plans ) if ( p.busy === 0 && ( plan === undefined || p.turn < plan.turn ) ) plan = p;
			if ( plan === undefined ) return null;
			plan.clear();
			for ( const cells of plan.lent.values() ) for ( const cell of cells.values() ) plan.freeCells.push( cell.at );
			plan.lent.clear();

		} else {

			listen();
			plan = new Plan( list );
			if ( plan.memory( 'params', P_WORDS * 4 ) === false || plan.memory( 'groups', GROUPS * 8 ) === false ) return null;
			if ( plans === undefined ) list[ kPlans ] = [ plan ]; else plans.push( plan );

		}

		plan.context = context; plan.override = override; plan.over = override === null ? null : new Over( override ); plan.empty = plan.wait = plan.held = plan.dull = 0;

	}

	plan.turn = ++ turns;
	list[ kPlan ] = plan;

	const slots = slabStats().next;
	if ( plan.room < slots ) { let room = 1024; while ( room < slots ) room *= 2; if ( plan.memory( 'entries', room * E_WORDS * 4 ) === false ) return null; plan.room = room; }
	plan.watched = false;
	return plan;

}

/** So short a list is drawn one by one: looking for runs costs more than they save ( Mac: 16 objects 0.02 ms more, 64 objects 0.04 less ). */
export const batchFew = rows => rows < 32 && small() === false;

/** The list is drawn: of `items` rows with an item of their own, `single` were drawn by themselves after all. Then asking for each is not worth it for a while. */
export function batchListEnd( plan, items, single ) {

	plan.busy --;
	if ( plan.dull > 0 ) plan.dull --; else if ( small() === false && items >= SMALL && single > items * 0.75 && plan.scan > 2 ) plan.dull = WAIT;

}

/** Draws the objects of a Batch. Returns how many rows of the list are done: fewer only if the list was made again meanwhile. */
export function batchDraw( b, renderer, camera, scene, lightsNode, passId ) {

	const { plan, start, rows, group: g, context } = b, { table: t, objects, geometries, materials } = plan, batcher = renderer._batcher, end = start + rows;

	const one = j => {

		const k = slab.U32[ t.OPOS + slab.U32[ t.PERM + j ] ];
		renderer._currentRenderObjectFunction( objects[ k ], scene, camera, geometries[ k ], materials[ k ], null, lightsNode, context, passId );

	};

	// How many rows from j on are still good? Looked at again whenever code ran that may have changed something: once as a rule, a few times at most.

	const runs = ( plan.mem.rows >>> 2 ) + plan.rows;
	let looks = 0, at = 0;
	batcher.idle = false;

	const holds = j => {

		const { run } = batcher;
		if ( run === null || run.group !== g || run.data !== batcher.backend.get( plan.context ) || b.since !== g.stamp ) return 0;

		if ( b.epoch !== epoch ) {

			if ( looks ++ === LOOKS ) return 0;
			plan.lookAtMaterials();
			b.epoch = epoch; at = 0;
			if ( plan.watched ) for ( let i = j; i < end; i ++ ) { const o = objects[ slab.U32[ t.OPOS + slab.U32[ t.PERM + i ] ] ]; if ( o.count !== 1 || o.static === true ) touched( o ); } // a callback of the user's has run since the list was begun ( touch.js: not every mesh reports these )
			slab.crossings ++;
			const few = ( plan.mem.params >>> 2 ) + P_FEW, was = MEM_U32[ few ];
			MEM_U32[ few ] = 1;
			kernel.batch_scan( plan.mem.params, j, end );
			MEM_U32[ few ] = was;

		}

		while ( MEM_U32[ runs + at + 1 ] + MEM_U32[ runs + at + 2 ] <= j ) at += 3;
		return MEM_U32[ runs + at ] === g.index ? MEM_U32[ runs + at + 1 ] + MEM_U32[ runs + at + 2 ] - j : 0;

	};

	const { made } = plan;
	let j = start;

	if ( batcher !== null && current !== null && scene.overrideMaterial === plan.override && renderer._currentRenderBundle === null && renderer._handleObjectFunction === renderer._renderObjectDirect && batcher.replaced() === false ) {

		one( j ++ );
		if ( plan.made !== made ) return j - start;

		// the first object of a frame is often not known to the kernel ( nodes that are updated once for all had their turn with it ): the next one tells the group

		if ( batcher.run !== null && batcher.run.group === null && j < end - 2 ) { one( j ++ ); if ( plan.made !== made ) return j - start; }

		while ( j < end - 2 ) {

			if ( holds( j ) < 3 ) {

				if ( b.since !== g.stamp || looks > LOOKS || batcher.run === null || batcher.run.group !== g ) break;
				one( j ++ ); // it has changed, or its neighbours have
				if ( plan.made !== made ) return j - start;
				continue;

			}

			batcher.quick = false;
			one( j ++ );
			if ( plan.made !== made ) return j - start;
			if ( batcher.quick === false ) { plan.setGroup( g ); break; } // what has changed for this one has for all

			// all but the last

			const n = holds( j ) - 1;
			if ( n < 1 ) continue;
			const p = plan.mem.params >>> 2;
			slab.crossings ++;
			kernel.batch_take( plan.mem.params, j, j + n );
			const moved = MEM_U32[ p + P_MOVED ], valued = MEM_U32[ p + P_VALUED ];
			if ( moved + valued > 0 ) batcher.pool.changed();
			coverage.handled += n; coverage.moved += moved; coverage.same += n - moved; if ( plan.override !== null && plan.override.isShadowPassMaterial === true ) partCoverage.shadow += n; else partCoverage.materials += n; partCoverage.values += valued;
			planStats.taken += n; if ( plan.override !== null ) planStats.lent += n; g.used = plan.scan;
			batcher.extend( ( plan.mem.rows >>> 2 ) + j, n, renderer.info );
			j += n;
			one( j ++ );
			if ( plan.made !== made ) return j - start;

		}

		if ( j < end - 2 ) { planStats.broken ++; plan.lookAtMaterials(); } // ( if the first of them was refused nobody has looked: the next list would be ordered by what the materials were )

	} else planStats.broken ++;

	for ( ; j < end; j ++ ) { one( j ); if ( plan.made !== made ) return j + 1 - start; }

	return rows;

}
