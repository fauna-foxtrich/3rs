// 3rs organ "parse": load-time parsing of mesh files in the kernel (3rs/kernel/src/parse.rs).
//
// One wasm call per file. The file's bytes are copied into scratch memory once, the kernel writes
// the output buffers next to them, and they are copied out once into the typed arrays the stock
// loader would have created. Graph assembly (BufferGeometry, groups, materials) stays in the loader.
// Each entry point returns null when the stock path must run instead (organ switched off, input the
// kernel does not reproduce exactly, or a case where stock throws or logs).
//
// This module imports nothing from three: loaders under examples/jsm import it by relative path and
// must not drag in a second copy of the core.
//
// Columns: none. This organ has no per-object state.

import { KERNEL_WASM_BASE64 } from './kernel.wasm.js';

export const parseStats = { crossings: 0, files: 0, stock: 0 };

// organ switch, read on every call so one page can run A/B
export function parseOn() {

	const cfg = globalThis.__3RS;
	if ( cfg === undefined || cfg === null ) return true;
	const off = cfg.off;
	return ! ( off === true || ( Array.isArray( off ) && off.includes( 'parse' ) ) );

}

// ---- scratch memory ------------------------------------------------------------------------------
// SCAFFOLD: remove when the seam's shared growable arena lands. The slab's memory is fixed-size, so
// this organ runs a second instance of the kernel on its own growable WebAssembly.Memory. Everything
// below allocates through scratchAlloc() / scratchReset() only (the kernel side through
// parse_alloc / parse_reset only).

const SCRATCH_LIMIT = 0xF0000000; // refuse beyond this many bytes for one file; stock path takes over
const SCRATCH_KEEP = 64 << 20; // an instance that grew past this is dropped after the file, to give the memory back

let wasmModule = null;
let memory = null;
let ex = null;
let RES = 0;

function boot() {

	if ( wasmModule === null ) {

		const bin = Uint8Array.from( atob( KERNEL_WASM_BASE64 ), c => c.charCodeAt( 0 ) );
		wasmModule = new WebAssembly.Module( bin );

	}

	memory = new WebAssembly.Memory( { initial: 32 } );
	const imports = { env: { memory } };

	// host functions other organs import (trig and the like) are not used by this organ
	for ( const imp of WebAssembly.Module.imports( wasmModule ) ) {

		if ( imp.kind !== 'function' ) continue;
		if ( imports[ imp.module ] === undefined ) imports[ imp.module ] = {};
		imports[ imp.module ][ imp.name ] = () => {

			throw new Error( '3rs parse: unexpected host call ' + imp.name );

		};

	}

	ex = new WebAssembly.Instance( wasmModule, imports ).exports;
	RES = ex.parse_res() >>> 2;

}

let scratchUsed = 0;

// returns a byte offset into memory.buffer, or 0 when the request cannot be met
function scratchAlloc( bytes ) {

	if ( ex === null ) boot();
	if ( ! ( scratchUsed + bytes <= SCRATCH_LIMIT ) ) return 0;
	scratchUsed += bytes;
	parseStats.crossings ++;
	return ex.parse_alloc( bytes ) >>> 0;

}

function scratchReset() {

	scratchUsed = 0;
	if ( ex === null ) return;

	if ( memory.buffer.byteLength > SCRATCH_KEEP ) {

		memory = null;
		ex = null;

	} else {

		ex.parse_reset();

	}

}

// copies bytes into scratch; returns the offset or 0
function copyIn( u8 ) {

	const p = scratchAlloc( u8.length );
	if ( p === 0 && u8.length > 0 ) return 0;
	new Uint8Array( memory.buffer, p, u8.length ).set( u8 );
	return p;

}

const res = i => new Uint32Array( memory.buffer )[ RES + i ];

let decoder = null;

function ascii( u8, start, length ) {

	if ( decoder === null ) decoder = new TextDecoder();
	return decoder.decode( u8.subarray( start, start + length ) );

}

// ---- test hook -------------------------------------------------------------------------------------

// parses each (ASCII) string as JS would: mode 0 parseFloat, 1 parseInt, 2 parseFloat via the exact
// big-integer path only (plain decimal literals). Returns a Float64Array.
export function parseTestNumbers( strings, mode = 0 ) {

	let total = 0;
	for ( let i = 0; i < strings.length; i ++ ) total += strings[ i ].length;

	const n = strings.length;
	const text = scratchAlloc( total + 1 );
	const offs = scratchAlloc( ( n + 1 ) * 4 );
	const out = scratchAlloc( n * 8 );

	const u8 = new Uint8Array( memory.buffer, text, total + 1 );
	const o = new Uint32Array( memory.buffer, offs, n + 1 );
	let at = 0;

	for ( let i = 0; i < n; i ++ ) {

		const s = strings[ i ];
		o[ i ] = at;
		for ( let j = 0; j < s.length; j ++ ) u8[ at ++ ] = s.charCodeAt( j );

	}

	o[ n ] = at;
	ex.parse_test_numbers( text, offs, n, out, mode );
	const result = new Float64Array( memory.buffer, out, n ).slice();
	scratchReset();
	return result;

}

// ---- STL ---------------------------------------------------------------------------------------------

const SOLID = [ 115, 111, 108, 105, 100 ];

// data: ArrayBuffer. linearize( r, g, b ) returns an object with r, g, b: the sRGB triple converted
// to the working colour space (the loader's Color.setRGB). build( description ) makes the geometry;
// typed arrays in an ASCII description are views onto scratch memory and die when build returns.
export function stlParse( data, linearize, build ) {

	const len = data.byteLength;
	if ( len < 84 ) return null; // stock throws a RangeError; let it

	const u8 = new Uint8Array( data );
	const faces = new DataView( data ).getUint32( 80, true );
	const expect = 84 + faces * 50;

	let binary = ( expect === len );

	if ( ! binary ) {

		binary = true;

		for ( let off = 0; off < 5 && binary; off ++ ) {

			let match = true;
			for ( let i = 0; i < 5; i ++ ) if ( u8[ off + i ] !== SOLID[ i ] ) { match = false; break; }
			if ( match ) binary = false;

		}

	}

	try {

		if ( binary ) {

			if ( expect > len ) return null; // truncated: stock throws a RangeError

			let hasColors = false, defaultR, defaultG, defaultB, alpha;

			for ( let index = 0; index <= 80 - 10; index ++ ) {

				if ( u8[ index ] === 0x43 && u8[ index + 1 ] === 0x4F && u8[ index + 2 ] === 0x4C && u8[ index + 3 ] === 0x4F &&
					u8[ index + 4 ] === 0x52 && u8[ index + 5 ] === 0x3D ) {

					hasColors = true;
					defaultR = u8[ index + 6 ] / 255;
					defaultG = u8[ index + 7 ] / 255;
					defaultB = u8[ index + 8 ] / 255;
					alpha = u8[ index + 9 ] / 255;

				}

			}

			const floats = faces * 9;
			const inp = copyIn( u8.subarray( 84, expect ) );
			const pos = scratchAlloc( floats * 4 );
			const nor = scratchAlloc( floats * 4 );
			let col = 0, lut = 0;
			if ( faces > 0 && ( inp === 0 || pos === 0 || nor === 0 ) ) return null;

			if ( hasColors ) {

				// the conversion must act on each channel alone for a table to stand in for it
				let c = linearize( 1, 0, 0 );
				let separable = c.g === 0 && c.b === 0;
				c = linearize( 0, 1, 0 );
				separable = separable && c.r === 0 && c.b === 0;
				c = linearize( 0, 0, 1 );
				separable = separable && c.r === 0 && c.g === 0;
				if ( ! separable ) return null;

				col = scratchAlloc( floats * 4 );
				lut = scratchAlloc( 99 * 4 );
				if ( lut === 0 || ( faces > 0 && col === 0 ) ) return null;

				const table = new Float32Array( memory.buffer, lut, 99 );

				for ( let i = 0; i < 32; i ++ ) {

					c = linearize( i / 31, i / 31, i / 31 );
					table[ i ] = c.r;
					table[ 32 + i ] = c.g;
					table[ 64 + i ] = c.b;

				}

				c = linearize( defaultR, defaultG, defaultB );
				table[ 96 ] = c.r;
				table[ 97 ] = c.g;
				table[ 98 ] = c.b;

			}

			parseStats.crossings ++;
			ex.parse_stl_binary( inp, faces, pos, nor, col, lut );

			const buffer = memory.buffer;
			parseStats.files ++;

			return build( {
				binary: true,
				position: new Float32Array( buffer, pos, floats ).slice(),
				normal: new Float32Array( buffer, nor, floats ).slice(),
				color: hasColors ? new Float32Array( buffer, col, floats ).slice() : null,
				alpha: alpha
			} );

		} else {

			const inp = copyIn( u8 );
			if ( inp === 0 ) return null;

			parseStats.crossings ++;
			if ( ex.parse_stl_ascii( inp, len ) !== 0 ) return null;

			const buffer = memory.buffer;
			const count = res( 2 ) * 3;
			const groupCount = res( 4 );
			const g = new Uint32Array( buffer, res( 3 ), groupCount * 4 );
			const groups = [];

			for ( let i = 0; i < groupCount; i ++ ) {

				groups.push( { start: g[ i * 4 ], count: g[ i * 4 + 1 ], name: ascii( u8, g[ i * 4 + 2 ], g[ i * 4 + 3 ] ) } );

			}

			parseStats.files ++;

			return build( {
				binary: false,
				position: new Float32Array( buffer, res( 0 ), count ),
				normal: new Float32Array( buffer, res( 1 ), count ),
				groups: groups
			} );

		}

	} finally {

		scratchReset();

	}

}
