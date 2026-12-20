// 3rs organ `shape`: 2D shape and curve tessellation (3rs/kernel/src/shape.rs).
//
// Phases, one wasm call each:
//   earcut            Earcut.triangulate / ShapeUtils.triangulateShape: one call per polygon
//   toShapes          ShapePath.toShapes hole/solid classification: one call per ShapePath
//   curve sampling    Curve.getPoints / getSpacedPoints / getLengths: one call per curve per request
//   frenet frames     Curve.computeFrenetFrames: two calls (the angles between need the host's acos)
//   shape / extrude   ShapeGeometry / ExtrudeGeometry: one call per shape
//   tube              TubeGeometry: frames as above + one call for the buffers
//
// Every entry point returns null (or false) when the Rust path cannot honour the input exactly;
// the caller then runs three's own JS, untouched, on the same input.
//
// Trig and pow never run in Rust (libm differs from the host in the last bit): this module
// computes them with Math.* and hands tables to the kernel.
//
// Columns: none. This organ keeps no per-object state.
//
// Switches (read at call time, so one page can A/B):
//   __3RS.off = true | [ 'shape', ... ]   stock JS path
// Read once at load:
//   __3RS.alwaysWasm = true               no minimum sizes (tests)
//   __3RS.shapeKeepMB = N                 scratch memory kept between calls (default 64)

import { KERNEL_WASM_BASE64 } from './kernel.wasm.js';

const CFG = globalThis.__3RS || {};
const ALWAYS = CFG.alwaysWasm === true;
const TIGHT = CFG.shapeTightNodes === true; // tests: force the node-buffer retry path
const KEEP_BYTES = ( CFG.shapeKeepMB !== undefined ? CFG.shapeKeepMB : 64 ) * 1048576;

// crossings: wasm calls made; stock: inputs handed back to three's JS; traps: kernel traps caught
export const shapeStats = { crossings: 0, stock: 0, traps: 0, resets: 0 };

export function shapeOn() {

	const c = globalThis.__3RS;
	if ( c === undefined ) return true;
	const off = c.off;
	if ( off === undefined ) return true;
	return ! ( off === true || ( Array.isArray( off ) && off.includes( 'shape' ) ) );

}

// ---- instance and scratch memory ---------------------------------------------------------------
// SCAFFOLD: remove when the seam's shared arena lands. slab.js fixes its memory at the size of the
// Object3D slab, so this organ instantiates the same kernel module a second time on its own
// growable memory and runs a stack allocator over it (alloc / free below).

const _module = new WebAssembly.Module( Uint8Array.from( atob( KERNEL_WASM_BASE64 ), c => c.charCodeAt( 0 ) ) );

let memory = null, ex = null, buf = null, U8, U32, F32, F64;
let heapBase = 0, top = 0;

function views() {

	buf = memory.buffer;
	U8 = new Uint8Array( buf );
	U32 = new Uint32Array( buf );
	F32 = new Float32Array( buf );
	F64 = new Float64Array( buf );

}

function instantiate( fresh ) {

	if ( fresh ) memory = new WebAssembly.Memory( { initial: 32 } );
	ex = new WebAssembly.Instance( _module, { env: { memory } } ).exports;
	heapBase = ( ex.__heap_base.value + 15 ) & ~ 15;
	top = heapBase;
	views();

}

// SCAFFOLD: alloc. Returns a byte offset, 16-byte aligned. May grow the memory, which detaches
// every view: callers take all their blocks first and index the module-level views afterwards.
function alloc( bytes ) {

	if ( ex === null ) instantiate( true );
	const p = top;
	top = ( p + bytes + 15 ) & ~ 15;

	if ( top > buf.byteLength ) {

		const need = top - buf.byteLength;
		memory.grow( Math.ceil( Math.max( need, buf.byteLength >> 2 ) / 65536 ) ); // RangeError when the address space is gone
		views();

	} else if ( memory.buffer !== buf ) {

		views();

	}

	return p;

}

// SCAFFOLD: free. Stack discipline: releases `p` and everything allocated after it.
function free( p ) {

	top = p;

	if ( p === heapBase && buf.byteLength > KEEP_BYTES ) {

		// a wasm memory cannot shrink: drop it
		instantiate( true );
		shapeStats.resets ++;

	}

}

// A trap can leave the kernel's shadow stack pointer and statics mid-flight: start a clean
// instance on the same memory (the scratch contents are dead by then).
function recover() {

	shapeStats.traps ++;
	let err = 0;
	try { err = ex.shape_err(); } catch ( e ) { /* instance unusable */ }
	instantiate( false );
	return err;

}

// ---- earcut ------------------------------------------------------------------------------------

// Below this many vertices stock JS is at least as fast (measured, 3rs/reports/shape.md).
const MIN_EARCUT = ALWAYS ? 0 : 0;

// Lays out scratch for n vertices and nh holes and runs the kernel. Expects the caller to have
// written coordinates at F64[ dataPtr >> 3 ] and hole starts at U32[ holesPtr >> 2 ] through
// `fill( dataPtr, holesPtr )`, which returns false to abandon. Returns the triangle-index count
// (indices at U32[ _tris >> 2 ]) or - 1 for "stock". The caller frees `_base`.
let _base = 0, _tris = 0;

function runEarcut( n, nh, fill ) {

	const total = n + 2 * nh;
	_base = alloc( 0 );
	const dataPtr = alloc( n * 16 );
	const holesPtr = alloc( nh * 4 );
	const queue = alloc( nh * 8 );
	const tcap = total * 3;
	_tris = alloc( tcap * 4 );

	// Splits (earcut's last resort) each add two nodes; they are rare, so start small.
	let ncap = TIGHT ? total + 1 : total + ( total >> 3 ) + 18;

	for ( let attempt = 0; ; attempt ++ ) {

		const mark = top;
		const nodes = alloc( ncap * 48 );

		if ( attempt === 0 ) {

			let ok;
			try { ok = fill( dataPtr, holesPtr ); } catch ( e ) { free( _base ); throw e; } // a throwing getter: stock throws too
			if ( ok === false ) return - 1;

		}

		let count;

		try {

			shapeStats.crossings ++;
			count = ex.shape_earcut( dataPtr, n, holesPtr, nh, nodes, ncap, _tris, tcap, queue );

		} catch ( e ) {

			const err = recover();
			top = mark;

			if ( err === 1 && attempt === 0 ) { // node buffer too small: the worst case is 3 nodes per input node

				ncap = total * 3 + 4;
				continue;

			}

			return - 1; // stack overflow (stock overflows on the same input, or not: its call), or a bug

		}

		return count;

	}

}

/**
 * earcut( data, holeIndices, dim ) for dim 2. Returns a plain Array of indices, or null for stock.
 */
export function earcutFlat( data, holeIndices, dim ) {

	if ( dim !== 2 ) return null;

	const isArray = Array.isArray( data );
	if ( isArray === false && ! ( data instanceof Float64Array ) && ! ( data instanceof Float32Array ) ) return null;

	const len = data.length;
	if ( len < 6 || ( len & 1 ) !== 0 || len < MIN_EARCUT * 2 ) return null;

	const n = len >> 1;
	let nh = 0;

	if ( holeIndices !== undefined && holeIndices !== null ) {

		if ( Array.isArray( holeIndices ) === false ) return null;
		nh = holeIndices.length;

		// 0 < h0 < h1 < ... < n, integers: anything else (empty rings, overlaps) is stock's to interpret
		let prev = 0;

		for ( let i = 0; i < nh; i ++ ) {

			const h = holeIndices[ i ];
			if ( typeof h !== 'number' || ( h | 0 ) !== h || h <= prev || h >= n ) return null;
			prev = h;

		}

	}

	const count = runEarcut( n, nh, ( dataPtr, holesPtr ) => {

		const o = dataPtr >> 3;

		if ( isArray ) {

			for ( let i = 0; i < len; i ++ ) {

				const v = data[ i ];
				if ( typeof v !== 'number' ) return false; // stock does string arithmetic on these
				F64[ o + i ] = v;

			}

		} else {

			F64.set( data, o );

		}

		const ho = holesPtr >> 2;
		for ( let i = 0; i < nh; i ++ ) U32[ ho + i ] = holeIndices[ i ];
		return true;

	} );

	let out = null;

	if ( count >= 0 ) {

		out = new Array( count );
		const t = _tris >> 2;
		for ( let i = 0; i < count; i ++ ) out[ i ] = U32[ t + i ];

	} else {

		shapeStats.stock ++;

	}

	free( _base );
	return out;

}

/**
 * The body of ShapeUtils.triangulateShape after removeDupEndPts: contour is an Array of
 * { x, y }, holes an Array of such Arrays. Returns [ [ a, b, c ], ... ] or null for stock.
 */
export function triangulateRings( contour, holes ) {

	if ( Array.isArray( contour ) === false || Array.isArray( holes ) === false ) return null;

	const nc = contour.length;
	const nh = holes.length;
	let n = nc;

	for ( let i = 0; i < nh; i ++ ) {

		const h = holes[ i ];
		if ( Array.isArray( h ) === false || h.length === 0 ) return null;
		n += h.length;

	}

	if ( nc < 3 || n < MIN_EARCUT ) return null;

	const count = runEarcut( n, nh, ( dataPtr, holesPtr ) => {

		let o = dataPtr >> 3;
		const ho = holesPtr >> 2;

		for ( let i = 0; i < nc; i ++ ) {

			const p = contour[ i ];
			const x = p.x, y = p.y;
			if ( typeof x !== 'number' || typeof y !== 'number' ) return false;
			F64[ o ] = x; F64[ o + 1 ] = y;
			o += 2;

		}

		let start = nc;

		for ( let h = 0; h < nh; h ++ ) {

			const hole = holes[ h ];
			U32[ ho + h ] = start;
			start += hole.length;

			for ( let i = 0, l = hole.length; i < l; i ++ ) {

				const p = hole[ i ];
				const x = p.x, y = p.y;
				if ( typeof x !== 'number' || typeof y !== 'number' ) return false;
				F64[ o ] = x; F64[ o + 1 ] = y;
				o += 2;

			}

		}

		return true;

	} );

	let faces = null;

	if ( count >= 0 ) {

		faces = [];
		const t = _tris >> 2;
		for ( let i = 0; i < count; i += 3 ) faces.push( [ U32[ t + i ], U32[ t + i + 1 ], U32[ t + i + 2 ] ] );

	} else {

		shapeStats.stock ++;

	}

	free( _base );
	return faces;

}

// test hook
export function _shapeKernel() {

	if ( ex === null ) instantiate( true );
	return { ex, memory };

}
