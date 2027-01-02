// 3rs organ "pipestate": has anything changed that a render object's pipeline depends on? ( WebGPUBackend.needsRenderUpdate ) Contract: 3rs/WEBGPU-SEAM.md.
// Kernel: state_put in 3rs/kernel/src/record.rs.
//
// three compares some forty values for every object it draws. Most of them belong to the material or to the render context, and only user code changes
// them. So they are read once per user epoch ( record.js ); the kernel keeps the material's in a row, compares, and gives each new content a number.
// An object then compares numbers with those of the last time three's own code looked. "Nothing has changed" is the only answer given here: for all
// else three's code runs whole, and its notes stay as it would have them.
//
//   materialState( material )           number of what the material's row holds; 0: not known here
//   contextState( context, utils )      likewise for sample count, color space and formats
//   materialWritten( material )         three itself has written such a field ( side of a double pass, the override material )
//
// Nothing runs on import. Memory: 480 bytes per material, in chunks that are reused and not given back.

import { slab, organOff, MEM_F64, MEM_U32 } from './slab.js';
import { epoch, kernel, listKnown } from './record.js';

const FIELDS = 27, BYTES = 480, CHUNK = 32; // see record.rs, struct State
const S_KINDS = 2, S_NEXT = 6; // u32 words; the values as f64 from word 6

/** Objects of which three's own code need not look / looks. */
export const pipeCoverage = { handled: 0, declined: 0, rows: 0, rests: 0 };

const free = [];
const left = /*@__PURE__*/ new FinalizationRegistry( at => free.push( at ) );
const rows = new WeakMap(); // material -> Row
const contexts = new WeakMap(); // render context -> Context

class Row {

	constructor( at ) { this.at = at; this.epoch = NaN; this.number = 0; this.was = null; this.vain = 0; this.wait = 0; }

}

class Context {

	constructor() { this.epoch = NaN; this.number = 0; this.samples = 0; this.space = ''; this.colors = ''; this.depth = ''; }

}

let lastMaterial = null, lastRow = null, lastContext = null, lastFormats = null, contextNumbers = 0;

function rowOf( material ) {

	if ( material === lastMaterial ) return lastRow;
	let row = rows.get( material );

	if ( row === undefined ) {

		if ( free.length === 0 ) {

			const at = slab.tryMalloc( CHUNK * BYTES ) >>> 2;
			if ( at === 0 ) return null;
			for ( let i = CHUNK - 1; i >= 0; i -- ) free.push( at + i * BYTES / 4 );

		}

		row = new Row( free.pop() );
		MEM_U32.fill( 0, row.at, row.at + BYTES / 4 );
		rows.set( material, row );
		left.register( material, row.at );

	}

	lastMaterial = material; lastRow = row;
	return row;

}

const _v = new Array( FIELDS ).fill( 0 );

function read( m, row ) {

	const v = _v;
	v[ 0 ] = m.version; v[ 1 ] = m.transparent; v[ 2 ] = m.blending; v[ 3 ] = m.premultipliedAlpha;
	v[ 4 ] = m.blendSrc; v[ 5 ] = m.blendDst; v[ 6 ] = m.blendEquation; v[ 7 ] = m.blendSrcAlpha; v[ 8 ] = m.blendDstAlpha; v[ 9 ] = m.blendEquationAlpha;
	v[ 10 ] = m.colorWrite; v[ 11 ] = m.depthWrite; v[ 12 ] = m.depthTest; v[ 13 ] = m.depthFunc;
	v[ 14 ] = m.stencilWrite; v[ 15 ] = m.stencilFunc; v[ 16 ] = m.stencilFail; v[ 17 ] = m.stencilZFail; v[ 18 ] = m.stencilZPass;
	v[ 19 ] = m.stencilFuncMask; v[ 20 ] = m.stencilWriteMask;
	v[ 21 ] = m.polygonOffset; v[ 22 ] = m.polygonOffsetFactor; v[ 23 ] = m.polygonOffsetUnits;
	v[ 24 ] = m.side; v[ 25 ] = m.alphaToCoverage; v[ 26 ] = m.wireframe;

	const { at } = row, F64 = MEM_F64, to = at + S_NEXT >>> 1;
	let low = 0, high = 0; // two bits each: 0 a number, 1 a boolean, 2 null, 3 undefined

	for ( let i = 0; i < FIELDS; i ++ ) {

		const x = v[ i ]; let kind = 0, value = 0;
		if ( typeof x === 'number' ) value = x; else if ( x === true ) { kind = 1; value = 1; } else if ( x === false ) kind = 1; else if ( x === null ) kind = 2; else if ( x === undefined ) kind = 3; else return 0;
		F64[ to + i ] = value;
		if ( i < 16 ) low |= kind << i * 2; else high |= kind << i * 2 - 32;

	}

	MEM_U32[ at + S_KINDS ] = low; MEM_U32[ at + S_KINDS + 1 ] = high;
	slab.crossings ++;
	return kernel.state_put( at * 4, FIELDS ) >>> 0;

}

export function materialState( material ) {

	return listKnown() === false ? 0 : materialNumber( material );

}

/** The same, for a list that is about to be drawn ( src/wasm/batch.js ). */
export function materialNumber( material ) {

	if ( organOff( 'pipestate' ) ) return 0;
	const row = rowOf( material );
	if ( row === null ) return 0;

	if ( row.epoch !== epoch ) {

		// a material that was another one at each of the last looks is left to three for a while ( switch: 'pipestate-backoff' )

		if ( row.wait > 0 && organOff( 'pipestate-backoff' ) === false ) { row.wait --; pipeCoverage.rests ++; return 0; }

		if ( row.number !== 0 && row.was !== null && unchanged( material, row.was ) ) row.vain = 0; else {

			const was = row.number;
			row.number = read( material, row ); row.was = row.number === 0 ? null : _v.slice();
			if ( row.number === was && was !== 0 ) row.vain = 0; else if ( ++ row.vain >= 8 ) { row.vain = 6; row.wait = 128; }

		}

		row.epoch = epoch; pipeCoverage.rows ++;

	}

	return row.number;

}

// what read() found, field by field: most materials are as they were, and there can be ten thousand
function unchanged( m, v ) {

	return v[ 0 ] === m.version && v[ 1 ] === m.transparent && v[ 2 ] === m.blending && v[ 3 ] === m.premultipliedAlpha &&
		v[ 4 ] === m.blendSrc && v[ 5 ] === m.blendDst && v[ 6 ] === m.blendEquation && v[ 7 ] === m.blendSrcAlpha && v[ 8 ] === m.blendDstAlpha && v[ 9 ] === m.blendEquationAlpha &&
		v[ 10 ] === m.colorWrite && v[ 11 ] === m.depthWrite && v[ 12 ] === m.depthTest && v[ 13 ] === m.depthFunc &&
		v[ 14 ] === m.stencilWrite && v[ 15 ] === m.stencilFunc && v[ 16 ] === m.stencilFail && v[ 17 ] === m.stencilZFail && v[ 18 ] === m.stencilZPass &&
		v[ 19 ] === m.stencilFuncMask && v[ 20 ] === m.stencilWriteMask &&
		v[ 21 ] === m.polygonOffset && v[ 22 ] === m.polygonOffsetFactor && v[ 23 ] === m.polygonOffsetUnits &&
		v[ 24 ] === m.side && v[ 25 ] === m.alphaToCoverage && v[ 26 ] === m.wireframe;

}

export function materialWritten( material ) {

	const row = material === lastMaterial ? lastRow : rows.get( material );
	if ( row !== undefined ) row.epoch = NaN;

}

export function contextState( context, utils ) {

	let c = lastFormats;

	if ( context !== lastContext ) {

		c = contexts.get( context );
		if ( c === undefined ) contexts.set( context, c = new Context() );
		lastContext = context; lastFormats = c;

	}

	if ( c.epoch !== epoch ) {

		const samples = utils.getSampleCountRenderContext( context ), space = utils.getCurrentColorSpace( context ), colors = utils.getCurrentColorFormats( context ).join(), depth = utils.getCurrentDepthStencilFormat( context );

		if ( c.number === 0 || c.samples !== samples || c.space !== space || c.colors !== colors || c.depth !== depth ) {

			c.samples = samples; c.space = space; c.colors = colors; c.depth = depth;
			c.number = ++ contextNumbers;

		}

		c.epoch = epoch;

	}

	return c.number;

}
