// 3rs organ "parse": load-time parsing of mesh files in its own wasm module (3rs/kernel/src/parse.rs, feature
// `parse`, built by 3rs/build.sh into ./parse.wasm.js).
//
// One wasm call per file. The file's bytes are copied into scratch memory once, the kernel writes
// the output buffers next to them, and they are copied out once into the typed arrays the stock
// loader would have created. Graph assembly (BufferGeometry, groups, materials) stays in the loader.
// Each entry point returns null when the stock path must run instead (organ switched off, input the
// kernel does not reproduce exactly, or a case where stock throws or logs).
//
// This module imports nothing from three and nothing in three's core imports it: only the loaders
// under examples/jsm do, so a page without them carries neither this glue nor the addons wasm. The
// wasm is decoded, compiled and instantiated on the first parse, not at import.
//
// Columns: none. This organ has no per-object state.

import { PARSE_WASM } from './parse.wasm.js';

// crossings: calls into the kernel (allocation calls included); files: inputs the kernel path completed
export const parseStats = { crossings: 0, files: 0 };

// V8's longest string. Stock decodes an ASCII STL or PLY into one string first and throws beyond
// this; such files are left to it so that the outcome is the same.
const MAX_STRING = 0x1FFFFFE8;

/**
 * Escape-hatch coverage (3rs/gate/README.md): parse() calls of STLLoader, PLYLoader and OBJLoader that the
 * kernel answered / handed back to the stock code (below the first-parse size, unsupported format, too large).
 */
export const coverage = { handled: 0, declined: 0 };
/** Why the declined ones were declined (`<entry>:<reason>` -> count), for diagnosis (3rs/tools/cov-node.mjs). */
export const declineReasons = {};
let why = '';
function tally( r, entry ) {

	if ( r === false || r === null || r === undefined ) {

		coverage.declined ++;
		const k = entry + ':' + ( why || 'input' );
		declineReasons[ k ] = ( declineReasons[ k ] || 0 ) + 1;

	} else coverage.handled ++;

	why = '';
	return r;

}

// organ switch, read on every call so one page can run A/B
export function parseOn() {

	const cfg = globalThis.__3RS;
	if ( cfg === undefined || cfg === null ) return true;
	const off = cfg.off;
	return ! ( off === true || ( Array.isArray( off ) && off.includes( 'parse' ) ) );

}

// ---- first-parse policy ---------------------------------------------------------------------------
// A first call into the kernel is slow in two ways that a later one is not: the wasm has to be decoded,
// compiled and instantiated (about 3.5 ms in Chrome on the Mac bed, under 1 ms on hearth), and wasm has
// no on-stack replacement, so the whole of a first long call runs in the baseline tier. Stock has no
// fixed cost. So each kind of input takes the kernel on its first parse only from the size at which the
// kernel was measured to win in a fresh process on both machines (3rs/reports/parse.md, "Cold ladder";
// the thresholds are the Mac's, which sit well above hearth's crossovers). Once a kind has been through
// the kernel it stays there for every size: warm, the kernel wins from 100 triangles up.
// Binary STL without colours only ties stock cold (stock is one typed loop at memory speed, the kernel
// adds a copy in and a copy out), so it takes the kernel only once that entry point is warm.
// __3RS.alwaysWasm = true switches the policy off (tests and the bed, which must exercise the kernel).

const FIRST_BYTES = {
	// Mac bed, Chrome 159, fresh process per sample, kernel forced vs stock (3rs/reports/coverage-low.md; the round-one
	// crossovers were measured before binary STL was chunked and sat far higher):
	stlBinaryColor: 96 << 10, // 50 kB x1.10, 100 kB x1.27, colored.stl 108 kB x1.40 (hearth x1.6)
	stlAscii: 2 << 20, // slotted_disk 81 kB x0.67, pr2_head_pan 206 kB x1.00; round one: near 1.4 MB (7k triangles)
	plyBinary: 1400 << 10, // 1.5 MB x1.34, 2.0 MB x1.28, Lucy100k 1.9 MB x1.25 (hearth x1.74); 32 kB x0.96
	plyAscii: 1 << 20, // dolphins 45 kB x1.03 (a tie); round one: near 0.4 MB (7k triangles)
	obj: 96 << 10 // 56 kB x1.38 (positions), 79 kB x1.11 (v/vt/vn), tree.obj 125 kB x1.30, male02 465 kB x1.74
};

const warm = { stlBinary: false, stlAscii: false, plyBinary: false, plyAscii: false, obj: false };

function forced() {

	const cfg = globalThis.__3RS;
	return cfg !== undefined && cfg !== null && cfg.alwaysWasm === true;

}

// ---- scratch memory ------------------------------------------------------------------------------
// The rule for load-time organs: scratch is a separate growable WebAssembly.Memory owned by this
// module, not the slab's shared arena. Parsing needs hundreds of megabytes once; wasm memory never
// shrinks, so on the shared arena one large file would enlarge the slab for the life of the page.
// Here the instance and its memory are dropped after use (see scratchReset). Everything below
// allocates through scratchAlloc() / scratchReset() only (the kernel side through parse_alloc /
// parse_reset only).

const SCRATCH_LIMIT = 0xF0000000; // refuse beyond this many bytes for one file; stock path takes over
const SCRATCH_KEEP = 64 << 20; // an instance that grew past this is dropped once no file has followed for SCRATCH_GRACE ms
const SCRATCH_GRACE = 2000; // (first-touch page faults on fresh memory cost about as much as the parsing itself)

let held = false; // views onto scratch are with a loader (see OBJ below)
let wasmModule = null;
let memory = null;
let ex = null;
let RES = 0;

function boot() {

	if ( wasmModule === null ) {

		let bin;

		if ( typeof Uint8Array.fromHex === 'function' ) {

			bin = Uint8Array.fromHex( PARSE_WASM );

		} else {

			bin = new Uint8Array( PARSE_WASM.length / 2 );
			for ( let i = 0; i < bin.length; i ++ ) bin[ i ] = parseInt( PARSE_WASM.slice( 2 * i, 2 * i + 2 ), 16 );

		}

		wasmModule = new WebAssembly.Module( bin );

	}

	// the module is linked into window 4 of the kernel's memory map (its statics end near 2 MB); any function import
	// it may gain is stubbed, since nothing on the parse path calls one
	const env = { memory: new WebAssembly.Memory( { initial: 40 } ) };
	for ( const i of WebAssembly.Module.imports( wasmModule ) ) if ( i.kind === 'function' ) env[ i.name ] = () => 0;
	memory = env.memory;
	ex = new WebAssembly.Instance( wasmModule, { env } ).exports;
	RES = ex.parse_res() >>> 2;

}

let scratchUsed = 0;

// returns a byte offset into memory.buffer, or 0 when the request cannot be met
function scratchAlloc( bytes ) {

	if ( ex === null ) try { boot(); } catch ( e ) { return 0; } // no WebAssembly or no SIMD here, or a content security policy against it: three's own parser
	if ( ! ( scratchUsed + bytes <= SCRATCH_LIMIT ) ) return 0;
	scratchUsed += bytes;
	parseStats.crossings ++;
	return ex.parse_alloc( bytes ) >>> 0;

}

let scratchTimer = null;
let scratchStamp = 0;

function scratchDrop() {

	scratchTimer = null;
	if ( ex === null || scratchUsed !== 0 || held ) return;

	const idle = Date.now() - scratchStamp;

	if ( idle >= SCRATCH_GRACE ) {

		memory = null;
		ex = null;

	} else {

		scratchTimer = setTimeout( scratchDrop, SCRATCH_GRACE - idle );
		if ( scratchTimer.unref ) scratchTimer.unref();

	}

}

function scratchReset() {

	scratchUsed = 0;
	if ( ex === null ) return;

	ex.parse_reset();

	if ( memory.buffer.byteLength > SCRATCH_KEEP ) {

		if ( typeof setTimeout !== 'function' ) {

			memory = null;
			ex = null;

		} else if ( scratchTimer === null ) {

			scratchStamp = Date.now();
			scratchTimer = setTimeout( scratchDrop, SCRATCH_GRACE );
			if ( scratchTimer.unref ) scratchTimer.unref();

		} else {

			scratchStamp = Date.now();

		}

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
const STL_CHUNK = 1 << 11; // faces per kernel call for binary STL: 250 kB of scratch, cache-resident (cold ladder: 2^10..2^13 tie, 2^14 loses)

// data: ArrayBuffer. linearize( r, g, b ) returns an object with r, g, b: the sRGB triple converted
// to the working colour space (the loader's Color.setRGB). build( description ) makes the geometry;
// typed arrays in an ASCII description are views onto scratch memory and die when build returns.
// The exported entry points are small on purpose: an input the first-parse policy leaves to stock
// must not pay for the engine compiling the large function behind them.
export function stlParse( data, linearize, build ) { return tally( stlParse_( data, linearize, build ), 'stl' ); }
function stlParse_( data, linearize, build ) {

	// nothing warm and under every STL threshold: stock, whatever kind of STL this turns out to be
	why = 'cold-small';
	if ( ! warm.stlBinary && ! warm.stlAscii && data.byteLength < FIRST_BYTES.stlBinaryColor && data.byteLength < FIRST_BYTES.stlAscii && ! forced() ) return null;
	why = '';
	return stlKernel( data, linearize, build );

}

function stlKernel( data, linearize, build ) {

	if ( held ) return null;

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

			if ( ! forced() ) {

				if ( hasColors ) {

					if ( ! warm.stlBinary && len < FIRST_BYTES.stlBinaryColor ) { why = 'cold-small'; return null; }

				} else if ( ! warm.stlBinary ) {

					why = 'cold-plain-binary'; return null;

				}

			}

			// In chunks of STL_CHUNK faces through one small scratch area: scratch stays a few MB whatever the file
			// size (no copy of the whole file in wasm memory, so the peak is stock's), its pages are touched once and
			// then reused, and the kernel function is entered often enough to tier up during a long first parse.
			const chunk = Math.min( faces, STL_CHUNK );
			const inp = scratchAlloc( chunk * 50 );
			const pos = scratchAlloc( chunk * 36 );
			const nor = scratchAlloc( chunk * 36 );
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

				col = scratchAlloc( chunk * 36 );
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

			const position = new Float32Array( floats );
			const normal = new Float32Array( floats );
			const color = hasColors ? new Float32Array( floats ) : null;
			const buffer = memory.buffer; // scratch is allocated: nothing below grows the memory
			const inView = new Uint8Array( buffer, inp, chunk * 50 );

			for ( let f = 0; f < faces; f += chunk ) {

				const n = Math.min( chunk, faces - f );
				inView.set( u8.subarray( 84 + f * 50, 84 + ( f + n ) * 50 ) );
				parseStats.crossings ++;
				ex.parse_stl_binary( inp, n, pos, nor, col, lut );
				position.set( new Float32Array( buffer, pos, n * 9 ), f * 9 );
				normal.set( new Float32Array( buffer, nor, n * 9 ), f * 9 );
				if ( hasColors ) color.set( new Float32Array( buffer, col, n * 9 ), f * 9 );

			}

			parseStats.files ++;
			warm.stlBinary = true;

			return build( { binary: true, position, normal, color, alpha } );

		} else {

			if ( len > MAX_STRING ) return null;
			if ( ! warm.stlAscii && len < FIRST_BYTES.stlAscii && ! forced() ) { why = 'cold-small'; return null; }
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
			warm.stlAscii = true;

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

// ---- PLY ---------------------------------------------------------------------------------------------

const PLY_TYPES = {
	int8: 0, char: 0, uint8: 1, uchar: 1, int16: 2, short: 2, uint16: 3, ushort: 3,
	int32: 4, int: 4, uint32: 5, uint: 5, float32: 6, float: 6, float64: 7, double: 7
};
const PLY_ARRAYS = [ Int8Array, Uint8Array, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array ];
const PLY_RANGE = [ [ - 128, 127 ], [ 0, 255 ], [ - 32768, 32767 ], [ 0, 65535 ] ];
const PLY_BUFFER_KEYS = [ 'indices', 'vertices', 'normals', 'uvs', 'faceVertexUvs', 'colors', 'faceVertexColors', 'descriptors' ];
const NONE = 0xFFFFFFFF;

const plyType = name => ( typeof name === 'string' && Object.prototype.hasOwnProperty.call( PLY_TYPES, name ) ) ? PLY_TYPES[ name ] : - 1;

// data: ArrayBuffer; header: PLYLoader's parsed header; describe: its getAttributeDescriptor;
// color: { linearize( r, g, b ), scale( type ) } (the loader's Color.setRGB and getColorScale);
// build( buffer ): the loader's post-processing, fed typed-array views that die when it returns.
export function plyParse( data, header, customPropertyMapping, describe, color, build ) { return tally( plyParse_( data, header, customPropertyMapping, describe, color, build ), 'ply' ); }
function plyParse_( data, header, customPropertyMapping, describe, color, build ) {

	const kind = header.format === 'ascii' ? 'plyAscii' : 'plyBinary';
	if ( ! warm[ kind ] && data.byteLength < FIRST_BYTES[ kind ] && ! forced() ) { why = 'cold-small'; return null; }
	return plyKernel( data, header, customPropertyMapping, describe, color, build );

}

function plyKernel( data, header, customPropertyMapping, describe, color, build ) {

	if ( held ) return null;

	if ( header.format === 'ascii' && data.byteLength > MAX_STRING ) return null;

	const kind = header.format === 'ascii' ? 'plyAscii' : 'plyBinary';
	if ( ! warm[ kind ] && data.byteLength < FIRST_BYTES[ kind ] && ! forced() ) return null;

	const prog = [ header.format === 'ascii' ? 0 : ( header.format === 'binary_little_endian' ? 1 : 2 ), header.headerLength, header.elements.length, 0 ];
	const customNames = Object.keys( customPropertyMapping );
	if ( customNames.length > 16 ) return null;
	for ( const name of customNames ) if ( PLY_BUFFER_KEYS.includes( name ) ) return null;

	const descriptors = [];
	const streamTypes = [ 5, 6, 6, 6, 1, 6, 1 ];
	for ( let i = 0; i < customNames.length; i ++ ) streamTypes.push( 6 );
	prog[ 3 ] = streamTypes.length;
	for ( let i = 0; i < streamTypes.length; i ++ ) prog.push( 0 ); // filled below

	const tables = []; // { at: index into prog of the table pointer, array }
	let seenVertex = false, seenFace = false;

	try {

		for ( const element of header.elements ) {

			const properties = element.properties;
			const kind = element.name === 'vertex' ? 1 : ( element.name === 'face' ? 2 : 0 );
			let count = element.count;
			if ( ! ( count > 0 ) ) count = 0; // NaN and negative counts run no iterations
			if ( count > 0xFFFFFFFF || ( count > 0 && properties.length === 0 ) ) return null;

			const index = new Map();

			for ( let i = 0; i < properties.length; i ++ ) {

				const p = properties[ i ];
				if ( typeof p.name !== 'string' || p.name in Object.prototype || index.has( p.name ) ) return null; // stock keys a plain object by these
				index.set( p.name, i );

			}

			prog.push( kind, count, properties.length );

			for ( const p of properties ) {

				if ( p.type === 'list' ) {

					const item = plyType( p.itemType ), counter = plyType( p.countType );
					if ( item < 0 || counter < 0 || counter > 5 ) return null; // unknown types throw in stock; float counts are left to it
					prog.push( 1, item, counter );

				} else {

					const type = plyType( p.type );
					if ( type < 0 ) return null;
					prog.push( 0, type, 0 );

				}

			}

			if ( kind === 0 ) { descriptors.push( null ); continue; }

			const descriptor = describe( properties );
			descriptors.push( descriptor );

			// a named property that must be a plain number
			const scalar = name => {

				// a list would be pushed as an array, a missing property as undefined (whose NaN bits
				// in the final typed array are the engine's business): both are left to stock
				const i = index.get( name );
				if ( i === undefined || properties[ i ].type === 'list' ) throw PLY_STOCK;
				return i;

			};

			let colorProps = null, colorTable = null;

			if ( descriptor.color.usage ) {

				// colours go through a table, so the three properties must share one 8 or 16 bit integer type
				const type = plyType( descriptor.color.type );
				colorProps = descriptor.color.names.map( scalar );
				if ( type < 0 || type > 3 ) return null;
				for ( const i of colorProps ) if ( plyType( properties[ i ].type ) !== type ) return null;
				colorTable = plyColorTable( color, descriptor.color.type, type, kind === 1 );
				if ( colorTable === null ) return null;

			}

			if ( kind === 1 ) {

				if ( seenVertex ) return null; // a second vertex element would be typed by the last descriptor
				seenVertex = true;

				const pushes = [];
				const group = ( stream, usage, names, type ) => {

					if ( usage ) for ( const name of names ) pushes.push( stream, scalar( name ) );
					if ( plyType( type ) < 0 ) throw PLY_STOCK;
					streamTypes[ stream ] = plyType( type );

				};

				group( 1, descriptor.position.usage, descriptor.position.names, descriptor.position.type );
				group( 2, descriptor.normal.usage, descriptor.normal.names, descriptor.normal.type );
				group( 3, descriptor.uv.usage, descriptor.uv.names, descriptor.uv.type );

				for ( let i = 0; i < customNames.length; i ++ ) {

					const names = customPropertyMapping[ customNames[ i ] ];
					if ( ! Array.isArray( names ) ) return null;
					group( 7 + i, true, names, descriptor.custom[ customNames[ i ] ].type );

				}

				prog.push( pushes.length / 2, ...pushes );

			} else {

				if ( seenFace ) return null;
				seenFace = true;

				// stock: element.vertex_indices || element.vertex_index, then .length
				let list = index.get( 'vertex_indices' );
				if ( list === undefined ) list = index.get( 'vertex_index' );
				if ( list === undefined || properties[ list ].type !== 'list' ) return null;

				let texcoord = index.get( 'texcoord' );
				if ( texcoord === undefined || properties[ texcoord ].type !== 'list' ) texcoord = NONE;
				else streamTypes[ 5 ] = plyType( properties[ texcoord ].itemType );

				prog.push( list, texcoord );

			}

			if ( colorProps !== null ) {

				streamTypes[ kind === 1 ? 4 : 6 ] = plyType( descriptor.color.type );
				prog.push( 1, colorProps[ 0 ], colorProps[ 1 ], colorProps[ 2 ] );
				tables.push( { at: prog.length, array: colorTable } );
				prog.push( 0, colorTable.length / 3 );

			} else {

				prog.push( 0, 0, 0, 0, 0, 0 );

			}

		}

	} catch ( e ) {

		if ( e === PLY_STOCK ) return null;
		throw e;

	}

	for ( let i = 0; i < streamTypes.length; i ++ ) prog[ 4 + i ] = streamTypes[ i ];

	try {

		const u8 = new Uint8Array( data );
		const inp = copyIn( u8 );
		if ( inp === 0 && u8.length > 0 ) return null;

		for ( const t of tables ) {

			const p = copyIn( new Uint8Array( t.array.buffer ) );
			if ( p === 0 ) return null;
			prog[ t.at ] = p;

		}

		const progPtr = scratchAlloc( prog.length * 4 );
		if ( progPtr === 0 ) return null;
		new Uint32Array( memory.buffer, progPtr, prog.length ).set( prog );

		parseStats.crossings ++;
		if ( ex.parse_ply( inp, u8.length, progPtr, prog.length ) !== 0 ) return null;

		const buffer = memory.buffer;
		const r = new Uint32Array( buffer, RES << 2, 64 );
		const view = k => new PLY_ARRAYS[ streamTypes[ k ] ]( buffer, r[ k * 2 ], r[ k * 2 + 1 ] );
		const reached = r[ 60 ];

		const out = {
			indices: view( 0 ),
			indicesNeedUint32: r[ 61 ] !== 0,
			vertices: view( 1 ),
			normals: view( 2 ),
			uvs: view( 3 ),
			colors: view( 4 ),
			faceVertexUvs: view( 5 ),
			faceVertexColors: view( 6 ),
			custom: {},
			descriptors: {}
		};

		for ( let i = 0; i < customNames.length; i ++ ) out.custom[ customNames[ i ] ] = view( 7 + i );

		// stock records an element's descriptor when its turn comes; an ASCII file that runs out of
		// tokens never gets to the later ones
		for ( let i = 0; i < reached; i ++ ) out.descriptors[ header.elements[ i ].name ] = descriptors[ i ] === null ? describe( header.elements[ i ].properties ) : descriptors[ i ];

		parseStats.files ++;
		warm[ kind ] = true;
		return build( out );

	} finally {

		scratchReset();

	}

}

const PLY_STOCK = { stock: true };

// table[ c * size + ( v & ( size - 1 ) ) ] = what stock stores for raw channel value v, c = 0 r, 1 g, 2 b
function plyColorTable( color, typeName, type, vertex ) {

	let c = color.linearize( 1, 0, 0 );
	let separable = c.g === 0 && c.b === 0;
	c = color.linearize( 0, 1, 0 );
	separable = separable && c.r === 0 && c.b === 0;
	c = color.linearize( 0, 0, 1 );
	separable = separable && c.r === 0 && c.g === 0;
	if ( ! separable ) return null;

	const [ lo, hi ] = PLY_RANGE[ type ];
	const size = hi - lo + 1;
	const table = new PLY_ARRAYS[ type ]( size * 3 );
	const scale = color.scale( typeName );
	const invScale = 1 / scale;

	for ( let v = lo; v <= hi; v ++ ) {

		c = color.linearize( v * scale, v * scale, v * scale );
		const i = v & ( size - 1 );

		if ( vertex ) {

			table[ i ] = Math.round( c.r * invScale );
			table[ size + i ] = Math.round( c.g * invScale );
			table[ 2 * size + i ] = Math.round( c.b * invScale );

		} else {

			table[ i ] = c.r * invScale;
			table[ size + i ] = c.g * invScale;
			table[ 2 * size + i ] = c.b * invScale;

		}

	}

	return table;

}

// ---- OBJ ---------------------------------------------------------------------------------------------

// OBJ hands the loader views onto scratch memory and gets them back through parseRelease().
// From the moment it starts until they are back (`held`), every entry point takes the stock path: a material
// creator, or a console.warn of the page's own, that loads another model from inside OBJLoader.parse() must not
// pull the memory from under it.

export function parseRelease() {

	if ( held ) {

		held = false;
		scratchReset();

	}

}

let encoder = null;

// text: the OBJ source. state: the loader's ParserState, which this fills exactly as the loader's
// line loop would: objects, materials and libraries through the state's own methods, the geometry
// arrays as Float32Array views onto scratch memory. cb: { linearize( r, g, b ), usemap(), unexpected( line ) }.
// Returns true when the state is ready for the loader's assembly code (which must call
// parseRelease() when it has copied the arrays), false when the stock loop must run instead.
export function objParse( text, state, cb ) { return tally( objParse_( text, state, cb ), 'obj' ); }
function objParse_( text, state, cb ) {

	if ( ! warm.obj && text.length < FIRST_BYTES.obj && ! forced() ) { why = 'cold-small'; return false; }
	return objKernel( text, state, cb );

}

function objKernel( text, state, cb ) {

	if ( held ) return false;

	let done = false;
	held = true;

	try {

		const len = text.length;
		if ( ! warm.obj && len < FIRST_BYTES.obj && ! forced() ) return false;
		const inp = scratchAlloc( len );
		if ( inp === 0 ) return false;

		// one byte per character or it is not ASCII; then Unicode whitespace and case rules could matter
		if ( encoder === null ) encoder = new TextEncoder();
		const encoded = encoder.encodeInto( text, new Uint8Array( memory.buffer, inp, len ) );
		if ( encoded.read !== len || encoded.written !== len ) return false;

		parseStats.crossings ++;
		if ( ex.parse_obj( inp, len ) !== 0 ) return false;

		const R = Array.from( new Uint32Array( memory.buffer, RES << 2, 17 ) );
		const objectCount = R[ 5 ], vertexCount = R[ 9 ], coloured = R[ 13 ];
		const noPrimitives = objectCount === 1 && new Uint32Array( memory.buffer, R[ 4 ], 6 )[ 0 ] === 0;

		// a file of bare vertices becomes one point cloud; if only some of them carry a colour, stock
		// builds the colour attribute from an array with undefined in it
		if ( noPrimitives && vertexCount > 0 && R[ 16 ] === 1 && coloured !== vertexCount ) return false;

		if ( coloured > 0 ) {

			const raw = new Float64Array( memory.buffer, R[ 10 ], vertexCount * 3 );
			const flag = new Uint8Array( memory.buffer, R[ 11 ], vertexCount );
			const lin = new Float32Array( memory.buffer, R[ 12 ], vertexCount * 3 );

			for ( let i = 0, j = 0; i < vertexCount; i ++, j += 3 ) {

				if ( flag[ i ] === 0 ) continue;
				const c = cb.linearize( raw[ j ], raw[ j + 1 ], raw[ j + 2 ] );
				lin[ j ] = c.r;
				lin[ j + 1 ] = c.g;
				lin[ j + 2 ] = c.b;

			}

			parseStats.crossings ++;
			ex.parse_obj_colors();

		}

		let points = 0;

		if ( noPrimitives && vertexCount > 0 ) {

			parseStats.crossings ++;
			points = ex.parse_obj_points() >>> 0;
			if ( points === 0 ) return false;

		}

		// nothing below can fail: the state is ours to fill now

		const buffer = memory.buffer;
		const u8 = new Uint8Array( buffer, inp, R[ 15 ] );
		const events = new Uint32Array( buffer, R[ 6 ], R[ 7 ] * 4 );

		for ( let e = 0; e < events.length; e += 4 ) {

			const a = events[ e + 1 ], b = events[ e + 2 ];

			// the state's methods close material groups at the current object's vertex count
			state.object.geometry.vertices = { length: events[ e + 3 ] };

			switch ( events[ e ] ) {

				case 1: state.startObject( ascii( u8, a, b ) ); break;
				case 2: state.object.startMaterial( ascii( u8, a, b ), state.materialLibraries ); break;
				case 3: state.materialLibraries.push( ascii( u8, a, b ) ); break;
				case 4: cb.usemap(); break;
				case 5: {

					state.object.smooth = a !== 0;
					const material = state.object.currentMaterial();
					if ( material ) material.smooth = state.object.smooth;
					break;

				}

				default: cb.unexpected( ascii( u8, a, b ) );

			}

		}

		if ( state.objects.length !== objectCount ) throw new Error( '3rs parse: OBJ object count mismatch' );

		const table = new Uint32Array( buffer, R[ 4 ], objectCount * 6 );
		let p = 0, n = 0, c = 0, t = 0;

		for ( let k = 0; k < objectCount; k ++ ) {

			const o = k * 6;
			const geometry = state.objects[ k ].geometry;
			geometry.vertices = new Float32Array( buffer, R[ 0 ] + p * 4, table[ o ] - p );
			geometry.normals = new Float32Array( buffer, R[ 1 ] + n * 4, table[ o + 1 ] - n );
			geometry.colors = new Float32Array( buffer, R[ 2 ] + c * 4, table[ o + 2 ] - c );
			geometry.uvs = new Float32Array( buffer, R[ 3 ] + t * 4, table[ o + 3 ] - t );
			if ( table[ o + 4 ] === 1 ) geometry.type = 'Points';
			if ( table[ o + 4 ] === 2 ) geometry.type = 'Line';
			geometry.hasUVIndices = table[ o + 5 ] !== 0;
			p = table[ o ]; n = table[ o + 1 ]; c = table[ o + 2 ]; t = table[ o + 3 ];

		}

		if ( noPrimitives ) {

			state.vertices = vertexCount > 0 ? new Float32Array( buffer, points, vertexCount * 3 ) : [];
			state.colors = R[ 16 ] === 1 ? new Float32Array( buffer, R[ 12 ], vertexCount * 3 ) : [];

		}

		parseStats.files ++;
		warm.obj = true;
		done = true;
		queueMicrotask( parseRelease ); // backstop, should the loader throw before releasing
		return true;

	} finally {

		if ( ! done ) parseRelease();

	}

}
