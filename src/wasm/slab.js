// 3rs seam: Object3D transform state lives in wasm linear memory ("the slab"), and
// Object3D.updateMatrixWorld() on a tree is one wasm call that recomputes only what changed.
//
// position / quaternion / scale are views: their components are accessors that read and write the slab.
// An object that no matrix pass or organ has reached yet, and whose updateMatrix() is called by hand, is taken for a
// calculator: its numbers move to a plain object on its handle, until a pass or an organ does reach it (detachTRS, settleTRS).
// matrix / matrixWorld are ordinary Matrix4 objects ("mirrors"). The slab holds the truth; a mirror is filled
// from it when somebody asks for it. Once user code has been handed a mirror (`obj.matrixWorld`), it may write
// it at any time, so from then on the glue compares it with the slab before every pass and copies it back out
// after, which is what makes direct writes to `matrix.elements` behave as in stock.
//
// Layout. Per-object state is kept in columns indexed by slot (obj[ kI ]). A column is a list of blocks of
// BLOCK_SLOTS slots; blocks are allocated as slots are handed out and never move, so every address and every
// index stays valid when the slab grows. Core columns (owned by this file and 3rs/kernel/src/lib.rs):
//   XF    Float64 x42  position 3, quaternion 4, scale 3, local matrix 16, world matrix 16
//         writers: JS views (TRS), kernel (matrices), JS (matrices written by hand). readers: everyone.
//   META  16 bytes     parent slot i32, world version u32, parent version u32, flags u8, exposed u8, local version u8,
//                      mv state u8 (modelViewMatrix / normalMatrix: handed out, column current; src/wasm/mv.js)
//         writers: JS (parent, flags, exposed), kernel (versions, flags). readers: kernel, organs (parent, flags).
// Organs add their own columns with slab.addColumn( name, ArrayType, width ); see the `slab` export.

// KERNEL_WASM: a hex string (instantiated now) or, in async bundles, a function returning the .wasm URL (3rs/build.sh).
// KERNEL_MAP: the fetched form's memory map (seam addresses, read from that very module by 3rs/build.sh); null when embedded.
import { KERNEL_WASM, KERNEL_MAP } from './kernel.wasm.js';
import { disposeRegister, materialNotes } from './dispose.js';
import { stamps } from './stamp.js';
import { kChildren, kParent, kidsOf, unquiet } from './kids.js';
import { Vector3 } from '../math/Vector3.js';
import { Quaternion } from '../math/Quaternion.js';
import { Matrix4 } from '../math/Matrix4.js';
import { Matrix3 } from '../math/Matrix3.js';

// internal fields are symbol-keyed: invisible to for-in / Object.keys / JSON / QUnit.deepEqual
export const kI = Symbol( '3rs_i' ); // slot index
export const kF = Symbol( '3rs_f' ); // byte address of the slot's flags
export const kC = Symbol( '3rs_cullRecord' ); // byte address of the object's record in the "cull" column (cull.js)
export const kMV = Symbol( '3rs_modelViewMatrix' ), kNM = Symbol( '3rs_normalMatrix' ); // (mv.js)
export const kSlot = Symbol( '3rs_slot' ); // slot handle { i, x, f, wv, mw, mv, nm }: x = Float64 index of the slot's XF record (see allocSlot)
export const kOrder = Symbol( '3rs_order' );
export const kForeign = Symbol( '3rs_foreign' );
export const kPivot = Symbol( '3rs_pivot' );
export const kMatrixWorld = Symbol( '3rs_matrixWorld' );
export const kMatrix = Symbol( '3rs_matrix' );
export const kO = Symbol( '3rs_o' );
export const kH = Symbol( '3rs_h' );

// Static configuration, read once when this module loads (the `off` switch below is read live):
//   maxNodes   hard cap on live Object3Ds. Default 4,194,304 when the slab can grow, 524,288 when it is pre-reserved.
//   growth     'grow' (default): memory.grow(), typed arrays over the memory are replaced (see slab.generation)
//              'resizable': memory.toResizableBuffer(), typed arrays stay valid but every access is slower
//              'fixed': everything reserved up front (maxNodes, organHeapMB), nothing ever grows or is replaced
//   trustMatrices  true: assume user code never writes into a matrix that three overwrites on the next update
//              (matrixWorld of an object with both auto-update flags, matrix of one with matrixAutoUpdate). Saves
//              copying every handed-out matrix on every pass; such a write then stays in the Matrix4 until the
//              object next moves, where stock would have overwritten it at once. Default false (exact).
//   organHeapMB  'fixed' only: bytes reserved for slab.malloc / slab.alloc / organ columns (default 256)
//   finalizer  false: never recycle slots (for measuring)
//   verifyTopology  true: rebuild the traversal order on every update (direct edits of .children are seen without it: kidsMoved)
const CFG = globalThis.__3RS || {};

// ---- kill switch (contract §3) --------------------------------------------------------------
// globalThis.__3RS = { off: true } or { off: [ 'matrix', ... ] }. Read live: an Object3D is born on
// one path and stays there, so one page can hold stock and slab-backed objects side by side.
// Replace the object or the array to change it; mutating the array in place is not noticed.

let wasmBroken = false; // set if the kernel could not be instantiated: everything stays stock
let kernelGone = false; // a fetched kernel failed to load: new objects are stock three, the pending ones stay pending

/** Is the named organ switched off? Organs call this once per phase, not per object. */
export function organOff( name ) {

	if ( wasmBroken === true ) return true;
	const c = globalThis.__3RS;
	if ( c === undefined || c === null ) return false;
	const off = c.off;
	if ( off === undefined || off === false ) return false;
	return off === true || ( Array.isArray( off ) && off.includes( name ) );

}

// ---- escape-hatch coverage (3rs/gate/README.md, "coverage") ------------------------------------
// Every organ module exports one `coverage` object: `handled` counts the units of work its wasm path did,
// `declined` the units it handed to three's stock JS (escape hatch, size policy, unsupported input). Plain
// integer increments where the decision is made; nothing reads them but the gate. The matrix organ's unit is
// one node visited by an updateMatrixWorld / updateWorldMatrix pass: kernel-covered positions of a traversal
// order are `handled`, a slab-backed node that three's own code drove (barrier, pivot, replaced matrix) is
// `declined` (counted in Object3D.js).

/** Matrix organ coverage: nodes updated by the kernel / slab-backed nodes driven by stock JS. */
export const coverage = { handled: 0, declined: 0 };

let _offSeen, _offMatrix = false;

/** organOff( 'matrix' ), cached on the identity of the `off` value (called per Object3D construction). */
export function matrixOff() {

	const c = globalThis.__3RS;
	const off = ( c === undefined || c === null ) ? undefined : c.off;
	if ( off !== _offSeen ) { _offSeen = off; _offMatrix = organOff( 'matrix' ); }
	return _offMatrix || wasmBroken || kernelGone;

}

// ---- memory ---------------------------------------------------------------------------------

const BLOCK_SHIFT = 12, BLOCK_SLOTS = 1 << BLOCK_SHIFT, BLOCK_MASK = BLOCK_SLOTS - 1;
// a resource space's blocks are smaller (its memory follows its use); the kernel's render.rs has the same constant
export const SPACE_SHIFT = 10, SPACE_SLOTS = 1 << SPACE_SHIFT;
const MAX_BLOCKS = 1024, MAX_COLS = 64, ABI = 5;
const PAGE = 65536;
const XF_BYTES = 42 * 8, META_BYTES = 16;

/** Float64 offsets inside a slot's XF record: F64[ obj[ kSlot ].x + XF_WORLD + 12 ] is the world x translation. */
export const XF_POS = 0, XF_QUAT = 3, XF_SCALE = 7, XF_LOCAL = 10, XF_WORLD = 26;

export const F_AUTO = 1, F_NEEDS = 2, F_WAUTO = 4, F_UPDATED = 8; // F_UPDATED: unused since ABI 2
/** dirty bits in the flags byte; see 3rs/kernel/src/lib.rs */
export const D_TRS = 16, D_LX = 32, D_WX = 64, D_W = 128;
const X_L = 1, X_W = 2, X_C = 4; // the `exposed` byte (flags address + 1): user code holds the local / world Matrix4, the children array

// Transcendental functions are not correctly rounded and differ between engines and from Rust's libm in the last
// bit (organ/anim measured ~3% of Math.sin and ~5.5% of Math.acos calls). A Rust organ that must match stock
// therefore calls the host's own: `crate::host::js_sin( x )` and friends. (sqrt, abs, floor, ceil, trunc, min/max
// with JS semantics aside, are exact in wasm and need no import.)
const HOST_MATH = {
	js_sin: Math.sin, js_cos: Math.cos, js_tan: Math.tan, js_asin: Math.asin, js_acos: Math.acos, js_atan: Math.atan,
	js_atan2: Math.atan2, js_pow: Math.pow, js_exp: Math.exp, js_log: Math.log, js_log2: Math.log2, js_log10: Math.log10,
	js_sinh: Math.sinh, js_cosh: Math.cosh, js_tanh: Math.tanh, js_cbrt: Math.cbrt, js_hypot: Math.hypot, js_expm1: Math.expm1, js_log1p: Math.log1p
};

let memory = null, ex = null, buf = null;
let growMode = 'fixed';
let memBytes = 0, heapTop = 0, heapHigh = 0, generation = 0;
const growListeners = [];

// ---- loading the kernel ------------------------------------------------------------------------
// The memory is created synchronously when this module loads, always. The kernel module comes one of two ways:
//   embedded (KERNEL_WASM is hex: src/ as it stands, the gate, the oracle, Node): instantiated here, now.
//   fetched  (KERNEL_WASM is a function returning a URL: bundles built with 3rs/build/wasm-async.mjs): compiled
//            in the background. Until it arrives `ex` is null and every Object3D is born *pending*: slab-backed
//            for its TRS, flags and organ columns, but with kForeign === null, so three's own code drives its
//            matrices exactly as it drives a replaced-matrix (foreign) object, and every organ takes its stock
//            path. When the kernel arrives it is installed between two tasks and takeOver() absorbs the pending
//            objects: their slots are initialised, the matrices stock computed are copied in, and they are marked
//            so that the kernel's next pass recomputes exactly what stock's would. No JS copy of the kernel exists.
//            In Node the file is read synchronously (process.getBuiltinModule), so Node never waits.
// Test hook (fetched form only): __3RS.deferKernel = true compiles every module as usual but holds each back until
// slab.arrive() installs it, synchronously; slab._compiled() resolves when everything asked for so far is compiled.
// That is how 3rs/diff/async.scenario.mjs makes the kernel and the organ modules arrive at chosen moments.
// `live`: the real kernel is installed. slab.kernel is null until then; slab.whenReady() resolves then.

const DEFER = CFG.deferKernel === true && KERNEL_MAP !== null; // only with the fetched form
const HOLD = DEFER || CFG.holdOrgans === true; // the same for the organ modules, also under an embedded kernel (3rs/test/fetched)
let live = false, _kernelLive = null;
const kernelListeners = [];
let _readyResolve = null, _readyPromise = null;
let _map = null; // seam addresses: from the kernel, or KERNEL_MAP until it arrives
const _pendingObjs = [], _pendingBlocks = []; // Object3Ds born before the kernel arrived, and the blocks it has not initialised
let _sphereCol = - 1; // the sphere column, registered with the kernel when it arrives
const _deferred = new Map(); // name -> source, held back by __3RS.deferKernel until slab.arrive()
const _ahead = new Map(), _aheadPending = []; // name -> compiled module of a held-back source; compiles in flight

function holdBack( name, src ) {

	_deferred.set( name, src );
	const m = compileNow( src );
	if ( m !== null ) _ahead.set( name, m ); else _aheadPending.push( compileLater( src ).then( c => { _ahead.set( name, c ); } ) );

}

function hexBytes( hex ) {

	if ( typeof Uint8Array.fromHex === 'function' ) return Uint8Array.fromHex( hex );
	const digit = i => { const c = hex.charCodeAt( i ); return c < 58 ? c - 48 : c - 87; }; // lower case only, as build.sh writes it
	return Uint8Array.from( { length: hex.length / 2 }, ( _, i ) => digit( 2 * i ) << 4 | digit( 2 * i + 1 ) );

}

// Bytes of a fetched-form source, if they can be had synchronously (Node, a file: URL); else null.
function syncBytes( src ) {

	const proc = globalThis.process;
	if ( proc === undefined || proc === null || typeof proc.getBuiltinModule !== 'function' ) return null;
	const url = src();
	if ( url.protocol !== 'file:' ) return null;
	return proc.getBuiltinModule( 'fs' ).readFileSync( url );

}

// A fetched-form source -> Promise of the compiled module, with one request. async: src() throws where a bundler left no
// import.meta.url. A server without application/wasm, and one that answers with a web page: compile from the bytes, or fail.
async function compileLater( src ) {

	const r = await fetched( src() );
	return typeof WebAssembly.compileStreaming === 'function' && r.headers.get( 'content-type' ) === 'application/wasm' ? WebAssembly.compileStreaming( r ) : WebAssembly.compile( await r.arrayBuffer() );

}

// Vite up to 7 bundles the packages of a project, in development, into <cacheDir>/deps/ and leaves the .wasm files behind, and
// answers a file it does not have with the app's page and 200. So a page is no answer; and where the address is in such a folder
// (or is what 3rs/build/wasm-async.mjs made of it) the module is looked for in the package itself: in the project's own node_modules/,
// then in the one Vite was installed in, above the project in a workspace, whose place on disk the text of Vite's client tells.
// Everything asked for is on the page's own development server. Tests: 3rs/test/bundlers ("vite 6 dev" and on).
export async function fetched( url ) {

	const good = async u => { const r = await fetch( u ); return r.ok && /^text\/html/.test( r.headers.get( 'content-type' ) ) === false ? r : ( lost = lost || r, null ); };
	let lost = null, r = await good( url );
	if ( r !== null ) return r;

	const path = url.pathname, deps = /\/deps\/[^/]+$/.test( path ), own = path.lastIndexOf( '/node_modules/' ), name = path.slice( path.lastIndexOf( '/' ) );

	if ( /^http/.test( url.protocol ) && ( deps || own >= 0 ) ) {

		const top = /^(.*?)\/(?:node_modules|@fs|\.vite)\//.exec( path ), base = url.origin + ( top !== null ? top[ 1 ] : '' );
		const homes = deps ? [ '/three/build', '/three/src/wasm' ] : [ path.slice( own + 13, path.lastIndexOf( '/' ) ) ];
		const look = async root => { for ( const home of homes ) if ( r === null ) r = await good( root + '/node_modules' + home + name ); };

		await look( base );

		if ( r === null ) {

			const client = await good( base + '/@vite/client' ), dir = client && /["'][^"']*\/@fs(\/[^"']*?)\/node_modules\//.exec( await client.text() );
			if ( dir ) await look( base + '/@fs' + dir[ 1 ] );

		}

	}

	if ( r === null ) throw new Error( url + ( lost.ok ? ': a page, not a module' : ': HTTP ' + lost.status ) );
	return r;

}

// A source -> instance exports, synchronously, or null if the source must be fetched.
function instantiateNow( src ) {

	const mod = compileNow( src );
	return mod === null ? null : new WebAssembly.Instance( mod, { env: { memory, ...HOST_MATH } } ).exports;

}

/** Installs the kernel and absorbs the objects born before it (takeOver). Called between tasks, never inside a pass. */
function install( k ) {

	if ( k.seam_abi() !== ABI ) throw new Error( 'kernel ABI ' + k.seam_abi() + ', glue expects ' + ABI + ' (run 3rs/build.sh)' );
	const m = { abi: ABI, heapBase: k.seam_heap_base(), dir: k.seam_dir(), any: k.seam_any(), outU: k.seam_out_u(), resMask: k.seam_res_mask() };
	if ( _map !== null && ( m.heapBase !== _map.heapBase || m.dir !== _map.dir || m.any !== _map.any || m.outU !== _map.outU || m.resMask !== _map.resMask ) ) throw new Error( 'kernel memory map differs from KERNEL_MAP (run 3rs/build.sh)' );
	_map = m;
	ex = k; _kernelLive = k; live = true;
	if ( _sphereCol >= 0 ) k.seam_sphere_col( _sphereCol );
	if ( _pendingObjs.length > 0 || _pendingBlocks.length > 0 ) takeOver( k );
	for ( const fn of kernelListeners.splice( 0 ) ) fn( k );
	if ( _readyResolve !== null ) _readyResolve( true );

}

// A module that does not come is no error: three's own code does its work. One message a page, whatever is missing.
// Vite up to 7 bundles packages into node_modules/.vite/deps/ in development and leaves the .wasm files behind; the published package
// looks for them in the folder next to that (3rs/build/wasm-async.mjs, home), which in a hoisted monorepo is not where three is.
let _told = false;
function lost( name, e ) {

	if ( _told === false ) console.warn( '3rs: ' + name + '.wasm did not load, three.js runs its own code instead. ' + e + ( /\/\.vite\/deps\//.test( new Error().stack ) ? "\nIn vite.config.js, optimizeDeps: { exclude: [ 'three' ] } gets the files served." : '' ) );
	_told = true;

}

function kernelLost( e ) {

	lost( 'kernel', e );
	_pendingObjs.length = 0; // they stay pending: driven by three's own code for good
	kernelGone = true; // and objects born from now on are stock (matrixOff)
	if ( _readyResolve !== null ) _readyResolve( false );

}

/** Runs fn( kernelExports ) once the real kernel is installed (now, if it is). For organs with kernel-side state to set up. */
function onKernel( fn ) {

	if ( live ) fn( ex ); else kernelListeners.push( fn );

}

try {

	growMode = CFG.growth === 'fixed' || CFG.growth === 'resizable' ? CFG.growth : 'grow';
	if ( growMode === 'resizable' && typeof WebAssembly.Memory.prototype.toResizableBuffer !== 'function' ) throw new Error( 'WebAssembly.Memory.prototype.toResizableBuffer is not available' );

	if ( growMode === 'fixed' ) {

		// Untouched pages cost address space, not RAM.
		const n = CFG.maxNodes || ( 1 << 19 );
		const organ = ( CFG.organHeapMB !== undefined ? CFG.organHeapMB : 256 ) * 1048576;
		const pages = Math.min( 65536, Math.ceil( ( n * ( XF_BYTES + META_BYTES + 96 ) + ( 8 << 20 ) + organ ) / PAGE ) );
		memory = new WebAssembly.Memory( { initial: pages, maximum: pages } );
		buf = memory.buffer;

	} else {

		memory = new WebAssembly.Memory( { initial: 48, maximum: 65536 } ); // the first 0x270000 bytes are the modules' own (memory map in 3rs/kernel/src/lib.rs)
		// A resizable buffer is not detached by memory.grow(): typed arrays over it simply see more memory.
		buf = growMode === 'resizable' ? memory.toResizableBuffer() : memory.buffer;

	}

	const k = DEFER ? null : instantiateNow( KERNEL_WASM );
	if ( k !== null ) install( k );
	else {

		if ( KERNEL_MAP === null || KERNEL_MAP.abi !== ABI ) throw new Error( 'the kernel must be fetched, and there is no memory map of ABI ' + ABI + ' (run 3rs/build.sh)' );
		_map = KERNEL_MAP;
		_readyPromise = new Promise( r => { _readyResolve = r; } );
		if ( DEFER ) holdBack( 'kernel', KERNEL_WASM );
		else compileLater( KERNEL_WASM ).then( m => install( new WebAssembly.Instance( m, { env: { memory, ...HOST_MATH } } ).exports ) ).catch( kernelLost );

	}

	memBytes = buf.byteLength;
	heapTop = _map.heapBase;

} catch ( e ) {

	wasmBroken = true; ex = null; live = false; memory = null; // slab.memory === null: no slab at all
	buf = new ArrayBuffer( 8 );
	console.warn( '3rs: wasm kernel unavailable, running stock three.js code paths. ' + e );

}

const _loaded = [];
const _modules = new Map(); // organ name -> compiled WebAssembly.Module, or null while a fetch is in flight / after it failed

// A source -> compiled module, synchronously, or null if the source must be fetched.
function compileNow( src ) {

	const bin = typeof src === 'string' ? hexBytes( src ) : syncBytes( src );
	return bin === null ? null : new WebAssembly.Module( bin );

}

/**
 * An off-frame organ's own wasm module (src/wasm/<organ>.wasm.js, or .wasm.url.js in async bundles), instantiated
 * against the slab's memory: returns a fresh instance's exports, or null if the module is not there yet. The
 * organ's glue calls it the first time it needs the kernel and keeps a non-null result, so a page that never uses
 * the organ never fetches or compiles it. An embedded module (hex) is compiled at once and never gives null. A
 * fetched one gives null on the first call, which starts the fetch, and on every call until it has been compiled:
 * the glue then does that piece of work on the stock path. The module shares the memory, the column directory and
 * the host Math imports with the core; it has its own stack and statics (3rs/build.sh). Calling again gives a new
 * instance of the same module (organ/shape does that after a trap).
 */
function loadOrgan( name, src ) {

	const mod = moduleOf( name, src );
	if ( mod === null ) return null;
	if ( ! _loaded.includes( name ) ) _loaded.push( name );
	return new WebAssembly.Instance( mod, { env: { memory, ...HOST_MATH } } ).exports;

}

/**
 * Can the organ's module be instantiated now (loadOrgan would not give null)? An embedded module always can and
 * is not compiled by this question; a fetched one is asked for here if it has not been yet. Glue asks this where it
 * commits to the kernel path, before it changes anything, and takes the stock path on false. `much` = false: the work is
 * too small to start a download for (it is done by the kernel all the same if the module is there).
 */
function organReady( name, src, much = true ) {

	if ( typeof src === 'string' && HOLD === false ) return memory !== null;
	if ( much === false && _modules.has( name ) === false ) return false;
	return moduleOf( name, src ) !== null;

}

function moduleOf( name, src ) {

	if ( memory === null ) return null;
	let mod = _modules.get( name );

	if ( mod === undefined ) {

		mod = null;
		_modules.set( name, null );
		if ( HOLD === false ) try { _modules.set( name, mod = compileNow( src ) ); } catch ( e ) { lost( name, e ); return null; }

		if ( mod === null ) {

			if ( HOLD ) holdBack( name, src );
			else _aheadPending.push( compileLater( src ).then( m => { _modules.set( name, m ); } ).catch( e => lost( name, e ) ) );

		}

	}

	return mod;

}

/**
 * Test hook (__3RS.deferKernel): installs the held-back modules now, synchronously: the core kernel and every
 * organ module asked for so far, or only those named. Call it between two frames, never inside a three.js call.
 */
function arrive( names ) {

	for ( const [ name, src ] of [ ..._deferred ] ) {

		if ( names !== undefined && ! names.includes( name ) ) continue;
		const mod = _ahead.has( name ) ? _ahead.get( name ) : compileNow( src );
		if ( mod === null ) throw new Error( '3rs: module ' + name + ' is not compiled yet (await slab._compiled() first)' );
		_deferred.delete( name );
		if ( name === 'kernel' ) install( new WebAssembly.Instance( mod, { env: { memory, ...HOST_MATH } } ).exports );
		else _modules.set( name, mod );

	}

}

const growable = wasmBroken === false && growMode !== 'fixed';
export const MAX_NODES = wasmBroken ? 0 : Math.min( MAX_BLOCKS * BLOCK_SLOTS, CFG.maxNodes || ( growable ? MAX_BLOCKS * BLOCK_SLOTS : 1 << 19 ) );
export const ALWAYS_WASM = true; // kept for trunk compatibility: childless nodes go through the kernel too
const USE_FINALIZER = CFG.finalizer !== false;
const VERIFY_TOPOLOGY = CFG.verifyTopology === true;
const ALWAYS_COPY = CFG.trustMatrices === true ? 0 : 1;

// Views over the whole memory. In 'grow' mode they are replaced when the memory grows (the old ones are
// detached), so nothing outside this module may keep one across a call that can allocate: read slab.F64 etc.
// again, or watch slab.generation. Code in this module always goes through these bindings.
let F64, F32, I32, U32, U16, I16, U8, I8;

function makeViews() {

	F64 = new Float64Array( buf ); F32 = new Float32Array( buf );
	I32 = new Int32Array( buf ); U32 = new Uint32Array( buf );
	U16 = new Uint16Array( buf ); I16 = new Int16Array( buf );
	U8 = new Uint8Array( buf ); I8 = new Int8Array( buf );

}

makeViews();

const DIR = wasmBroken ? 0 : _map.dir; // byte address: u32 base[ MAX_COLS ][ MAX_BLOCKS ], then u32 width[ MAX_COLS ]
const ANY = wasmBroken ? 0 : _map.any; // byte: something changed since the last update pass looked
const RES_MASK = wasmBroken ? 0 : _map.resMask; // u64 in SHARED: bit per column id that belongs to a resource space

/**
 * Thrown by slab.alloc / malloc / mallocFor / scratch / addColumn, and by `new Object3D`, when the wasm memory
 * cannot hold the request (4 GiB reached, the engine refusing to grow, or the 'fixed' reservation used up).
 * Nothing is changed when it is thrown. An organ catches it (or uses slab.tryMalloc) and takes the stock path.
 */
export class SlabOutOfMemory extends RangeError {

	constructor( message ) { super( message ); this.name = 'SlabOutOfMemory'; this.code = '3RS_OOM'; }

}

function heapAlloc( bytes, raw ) {

	const p = heapTop, end = p + Math.ceil( bytes / 8 ) * 8; // no bit operations on addresses: they pass 2^31

	if ( end > memBytes ) {

		// at least what is asked, and a quarter more than there is, so growth stays rare
		const pages = Math.min( 65536 - memBytes / PAGE, Math.max( Math.ceil( ( end - memBytes ) / PAGE ), Math.ceil( memBytes / PAGE / 4 ), 16 ) );
		if ( growable === false || memBytes + pages * PAGE < end ) throw new SlabOutOfMemory( '3rs: slab memory exhausted (' + Math.round( memBytes / 1048576 ) + ' MB' + ( growable ? '' : ', reserved up front: raise globalThis.__3RS.maxNodes / organHeapMB before three loads' ) + ')' );

		try {

			memory.grow( pages );

		} catch ( e ) { // the engine refused (address space, a memory cap): nothing has changed

			throw new SlabOutOfMemory( '3rs: could not grow the slab memory past ' + Math.round( memBytes / 1048576 ) + ' MB (' + e.message + ')' );

		}

		memBytes += pages * PAGE;

		if ( growMode === 'grow' ) {

			buf = memory.buffer;
			makeViews();
			generation ++;
			for ( let i = 0; i < growListeners.length; i ++ ) growListeners[ i ]();

		}

	}

	// memory above heapHigh has never been handed out and is zero; below it, a block freed off the top may have left bytes
	if ( p < heapHigh && raw !== true ) U8.fill( 0, p, Math.min( end, heapHigh ) );
	if ( end > heapHigh ) heapHigh = end;
	heapTop = end;
	return p;

}

// ---- shared arena -----------------------------------------------------------------------------
// One memory for the seam and every organ. malloc / free hand out variable-size blocks that never move.
// Size classes are quarter-octave steps (at most 25% slack), one free list per class. A request that finds its
// own list empty takes a larger free block and splits it; neighbours are never merged back, so memory that was
// cut small stays small. That is enough for BVHs, keyframe tables and traversal orders, which come and go in a
// few recurring sizes; it is not a general-purpose allocator.

const _freeLists = [];
const _blockClass = new Map(); // ptr -> class, for live blocks
let _arenaLive = 0;

// arithmetic, not shifts, wherever a size can pass 2^31
function _classOf( bytes ) {

	if ( ! ( bytes < 4294967296 ) ) throw new SlabOutOfMemory( '3rs: slab.malloc of ' + bytes + ' bytes (the memory is 4 GiB at most)' );
	if ( bytes <= 32 ) return 0;
	const e = 31 - Math.clz32( bytes - 1 ) - 2; // bytes in ( 4 * 2^e, 8 * 2^e ]
	return e * 4 + ( Math.floor( ( bytes - 1 ) / 2 ** e ) - 4 ) + 1 - 3 * 4;

}

function _classBytes( cls ) {

	if ( cls === 0 ) return 32;
	const c = cls - 1 + 3 * 4, e = c >>> 2, m = c & 3;
	return ( 5 + m ) * 2 ** e;

}

function malloc( bytes, raw ) {

	const cls = _classOf( bytes );
	const list = _freeLists[ cls ];
	let ptr;

	if ( list !== undefined && list.length > 0 ) {

		ptr = list.pop();
		if ( raw !== true ) U8.fill( 0, ptr, ptr + bytes );

	} else {

		// a larger free block, split: its head serves this request, its tail goes back onto the lists
		let from = - 1;
		for ( let c = cls + 1; c < _freeLists.length; c ++ ) { const l = _freeLists[ c ]; if ( l !== undefined && l.length > 0 ) { from = c; break; } }

		if ( from >= 0 ) {

			ptr = _freeLists[ from ].pop();
			giveBack( ptr + _classBytes( cls ), _classBytes( from ) - _classBytes( cls ) );
			if ( raw !== true ) U8.fill( 0, ptr, ptr + bytes );

		} else {

			ptr = heapAlloc( _classBytes( cls ), raw );

		}

	}

	_blockClass.set( ptr, cls );
	_arenaLive += _classBytes( cls );
	return ptr;

}

// cut [ at, at + left ) into free blocks of the arena's classes, largest first
function giveBack( at, left ) {

	while ( left >= 32 ) {

		let c = _classOf( left ); // the smallest class that holds `left`: exact, or one too large
		if ( _classBytes( c ) > left ) c --;
		const size = _classBytes( c );
		( _freeLists[ c ] || ( _freeLists[ c ] = [] ) ).push( at );
		at += size; left -= size;

	}

	// up to 31 bytes at the end stay unused

}

function mallocRaw( bytes ) { return malloc( bytes, true ); }

function tryMalloc( bytes ) {

	try {

		return malloc( bytes );

	} catch ( e ) {

		if ( e instanceof SlabOutOfMemory ) return 0;
		throw e;

	}

}

function release( ptr, cls ) {

	const size = _classBytes( cls );
	_arenaLive -= size;
	// the block at the very top of the heap is simply taken off it: that space can then serve any size again
	if ( ptr + size === heapTop ) heapTop = ptr;
	else ( _freeLists[ cls ] || ( _freeLists[ cls ] = [] ) ).push( ptr );

}

function free( ptr ) {

	const cls = _blockClass.get( ptr );
	if ( cls === undefined ) return; // not ours, or freed already
	_blockClass.delete( ptr );
	if ( ptr === _scratchPtr ) { _scratchPtr = 0; _scratchBytes = 0; }

	// a block that was tied to an owner must forget it: the address will be handed out again, and the
	// old owner's collection must not free whoever holds it then
	const token = _blockOwner.get( ptr );
	if ( token !== undefined ) { _blockOwner.delete( ptr ); _ownerRegistry.unregister( token ); }

	release( ptr, cls );

}

/**
 * Gives back the tail of a block: it keeps its address and at least `bytes`. The freed part is cut into
 * blocks of the arena's size classes, so less than 32 bytes or less than one class step frees nothing.
 * Returns the number of bytes given back.
 */
function shrink( ptr, bytes ) {

	const cls = _blockClass.get( ptr );
	if ( cls === undefined ) throw new Error( '3rs: slab.shrink of an address that is not a live block' );
	const keep = _classOf( bytes );
	if ( keep >= cls ) return 0;
	const given = _classBytes( cls ) - _classBytes( keep );
	_blockClass.set( ptr, keep );
	_arenaLive -= given;
	if ( ptr + _classBytes( cls ) === heapTop ) heapTop = ptr + _classBytes( keep ); // as in release()
	else giveBack( ptr + _classBytes( keep ), given );
	return given;

}

// One block that any organ may use as workspace for the duration of one synchronous call. It only grows.
let _scratchPtr = 0, _scratchBytes = 0;

function scratch( bytes ) {

	if ( bytes > _scratchBytes ) {

		const ptr = malloc( bytes, true ); // before the old one is let go: a failure changes nothing
		if ( _scratchPtr !== 0 ) free( _scratchPtr );
		_scratchPtr = ptr; _scratchBytes = _classBytes( _blockClass.get( ptr ) );

	}

	return _scratchPtr;

}

// owner -> block. The token is what free() uses to cancel the registration; the held value carries it too, so
// a callback that was already queued when the block was freed cannot touch the address's next holder either.
const _blockOwner = new Map(); // ptr -> token, for live blocks made by mallocFor
// Resource-space slots (Space below) are finalized through this registry too (their token names the space): one
// registry for owner-tracked memory, as when cull's records were mallocFor blocks (each registry is a separate
// cleanup job for V8; the churn gate's forced-collection timing was measured to depend on their number).
const _ownerRegistry = new FinalizationRegistry( token => { if ( token.space !== undefined ) token.space.finalize( token ); else if ( _blockOwner.get( token.ptr ) === token ) free( token.ptr ); } );

function mallocFor( owner, bytes ) {

	const ptr = malloc( bytes ), token = { space: undefined, slot: 0, ptr };
	_blockOwner.set( ptr, token );
	_ownerRegistry.register( owner, token, token );
	return ptr;

}

// ---- columns --------------------------------------------------------------------------------

const columns = [];
let nBlocks = 0;

class Column {

	constructor( id, name, type, width, space ) {

		/** Index of the column in the kernel's directory: pass it to Rust, `crate::col( id, slot )`. */
		this.id = id;
		/** The space whose slots index it: null for the Object3D slab (space 'object'), else a resource Space. */
		this.space = space;
		this.name = name;
		this.type = type;
		/** Elements per slot. */
		this.width = width;
		this.bytesPerSlot = width * type.BYTES_PER_ELEMENT;
		this._shift = Math.log2( type.BYTES_PER_ELEMENT );
		this._bs = space === null ? BLOCK_SHIFT : SPACE_SHIFT; // slots per block: 4096 (objects), 1024 (resource spaces)
		this._bm = ( 1 << this._bs ) - 1;

	}

	/** Typed array over the whole wasm memory, of the column's type. Read it afresh after anything that can allocate. */
	get array() { return viewOf( this.type ); }

	/** Index into `this.array` of the first element of `slot`. Constant for the life of the slot: cache it. */
	at( slot ) {

		return ( U32[ ( DIR >>> 2 ) + this.id * MAX_BLOCKS + ( slot >>> this._bs ) ] >>> this._shift ) + ( slot & this._bm ) * this.width;

	}

	/** Byte address of `slot` in wasm memory. */
	ptr( slot ) {

		return U32[ ( DIR >>> 2 ) + this.id * MAX_BLOCKS + ( slot >>> this._bs ) ] + ( slot & this._bm ) * this.bytesPerSlot;

	}

}

function viewOf( type ) {

	switch ( type ) {

		case Float64Array: return F64;
		case Float32Array: return F32;
		case Int32Array: return I32;
		case Uint32Array: return U32;
		case Uint16Array: return U16;
		case Int16Array: return I16;
		case Uint8Array: return U8;
		case Int8Array: return I8;

	}

}

function addColumn( name, type, width = 1, space = null ) {

	if ( wasmBroken ) throw new Error( '3rs: no slab (wasm kernel unavailable)' );
	if ( viewOf( type ) === undefined ) throw new Error( '3rs: addColumn type must be Float64Array, Float32Array, Int32Array, Uint32Array, Uint16Array, Int16Array, Uint8Array or Int8Array' );
	const have = columns.find( c => c.name === name );

	if ( have !== undefined ) {

		if ( have.type !== type || have.width !== width || have.space !== space ) throw new Error( '3rs: column "' + name + '" already exists as ' + have.type.name + ' x' + have.width );
		return have;

	}

	if ( columns.length === MAX_COLS ) throw new Error( '3rs: out of columns (' + MAX_COLS + ')' );
	const col = new Column( columns.length, name, type, width, space );
	const blocks = space === null ? nBlocks : space.blocks;
	const slots = space === null ? BLOCK_SLOTS : SPACE_SLOTS;
	for ( let b = 0; b < blocks; b ++ ) { const p = heapAlloc( slots * col.bytesPerSlot ); U32[ ( DIR >>> 2 ) + col.id * MAX_BLOCKS + b ] = p; } // fresh wasm memory is zero
	U32[ ( DIR >>> 2 ) + MAX_COLS * MAX_BLOCKS + col.id ] = col.bytesPerSlot;
	// seam_reset zeroes an Object3D slot in every column but these
	if ( space !== null ) U32[ ( RES_MASK >>> 2 ) + ( col.id >>> 5 ) ] |= 1 << ( col.id & 31 );
	columns.push( col );
	if ( space !== null ) space.columns.push( col );
	return col;

}

function addBlock() {

	if ( nBlocks * BLOCK_SLOTS >= MAX_NODES ) throw new Error( '3rs: Object3D slab exhausted (' + MAX_NODES + ' live objects; raise globalThis.__3RS.maxNodes before three loads)' );
	for ( const col of columns ) { if ( col.space !== null ) continue; const p = heapAlloc( BLOCK_SLOTS * col.bytesPerSlot ); U32[ ( DIR >>> 2 ) + col.id * MAX_BLOCKS + nBlocks ] = p; }
	if ( ex === null ) _pendingBlocks.push( nBlocks ); // its pending slots are set up by allocSlot, the rest by takeOver
	else { slab.crossings ++; ex.seam_init_block( nBlocks, F_WAUTO ); }
	nBlocks ++;

}

// ---- resource spaces (3rs/RENDER-SEAM.md §2.1, §3) --------------------------------------------
// A resource space gives JS objects other than Object3Ds (BufferGeometry, Material) slots of their own: its own
// slot counter, free list, blocks and FinalizationRegistry, over the same column directory (one more allocator,
// not a second memory scheme: Column.at / ptr, crate::col( id, slot ), growth and OOM are the slab's).
//   - slot 0 is never handed out: a zero in any column that names a resource means "none".
//   - every space has a column GEN (u32): bumped by the owner's dispose() (the slot is KEPT: three re-uploads
//     a disposed resource on its next use) and at finalization. Anything kept across renders stores (slot, gen).
//   - finalization (the handle held by the owner under the space's symbol is collected): GEN bumped, the other
//     columns zeroed, the slot onto the free list. The registry's held value is a token that must still be the
//     slot's current one, so a callback can never touch a slot that was handed out again.
//   - a frozen owner, or a slab that cannot grow, gets slot 0 (its users take the stock path).
// Nothing is created until slab.space( name ) is first called.

class Space {

	constructor( name, init ) {

		this.name = name;
		this.handles = name === 'material' ? materialNotes : stamps(); // owner -> { slot }, not copied with the owner (stamp.js)
		this.blocks = 0;
		this.next = 1; // slot 0 is never handed out
		this.freeSlots = [];
		this.columns = [];
		this.tokens = []; // slot -> the live owner's token (the late-finalizer guard)
		this.init = init || null; // ( owner, slot ) for a newly handed-out slot, after its columns are zeroed
		this.live = 0;
		this.registry = USE_FINALIZER ? _ownerRegistry : null; // shared with mallocFor's blocks (see there)
		this.GEN = addColumn( name + '.GEN', Uint32Array, 1, this );
		disposeRegister( this ); // the owner's dispose() bumps GEN (src/wasm/dispose.js)

	}

	/** Registers a column of this space ( named '<space>.<name>' in the directory ). */
	addColumn( name, type, width = 1 ) { return addColumn( this.name + '.' + name, type, width, this ); }

	/** The owner's slot, handed out on first call; 0 if it cannot have one (frozen, memory full). */
	slotOf( owner ) {

		const h = this.handles.of( owner );
		if ( h !== undefined ) return h.slot;
		return this.claim( owner );

	}

	claim( owner ) {

		const h = { slot: 0 };

		if ( this.handles.put( owner, h ) === false ) return 0; // frozen

		let slot;

		if ( this.freeSlots.length > 0 ) {

			slot = this.freeSlots.pop(); // zeroed when it was freed

		} else {

			if ( this.next >= this.blocks * SPACE_SLOTS ) {

				try { this.addBlock(); } catch ( e ) { if ( e instanceof SlabOutOfMemory ) return 0; throw e; } // h.slot stays 0: stock for good

			}

			slot = this.next ++;

		}

		h.slot = slot;
		const token = { space: this, slot, ptr: 0 };
		this.tokens[ slot ] = token;
		this.live ++;
		if ( this.registry !== null ) this.registry.register( h, token );
		if ( this.init !== null ) this.init( owner, slot );
		return slot;

	}

	addBlock() {

		if ( this.blocks === MAX_BLOCKS ) throw new SlabOutOfMemory( '3rs: resource space "' + this.name + '" full (' + MAX_BLOCKS * SPACE_SLOTS + ' slots)' );
		const b = this.blocks;
		// from the arena (zeroed): a block a churning scene freed is reused before the heap top moves (and grows the memory by a quarter)
		for ( const col of this.columns ) { const p = heapAlloc( SPACE_SLOTS * col.bytesPerSlot ); U32[ ( DIR >>> 2 ) + col.id * MAX_BLOCKS + b ] = p; }
		this.blocks = b + 1;

	}

	/** Current generation of a slot. */
	gen( slot ) { return U32[ this.GEN.at( slot ) ]; }

	bump( slot ) { const i = this.GEN.at( slot ); U32[ i ] = ( U32[ i ] + 1 ) >>> 0; }

	finalize( token ) {

		const slot = token.slot;
		if ( this.tokens[ slot ] !== token ) return; // not the slot's current owner: never touch it
		this.tokens[ slot ] = undefined;
		this.bump( slot );

		for ( const col of this.columns ) {

			if ( col === this.GEN ) continue;
			const p = col.ptr( slot );
			U8.fill( 0, p, p + col.bytesPerSlot );

		}

		this.live --;
		this.freeSlots.push( slot );

	}

}

const _spaces = new Map();
let _objectSpace = null;

/**
 * slab.space( name ): the resource space `name`, created on first call ( init( owner, slot ) runs for every newly
 * handed-out slot ). Space 'object' is the Object3D slab itself: { name, addColumn, slotOf( o ) = o[ kI ] }.
 * A resource space: { name, handles, GEN, addColumn( name, type, width ), slotOf( owner ), gen( slot ), live }.
 */
function space( name, init ) {

	if ( name === 'object' ) {

		if ( _objectSpace === null ) _objectSpace = { name: 'object', addColumn: ( n, t, w ) => addColumn( n, t, w ), slotOf: o => o[ kI ], gen: undefined };
		return _objectSpace;

	}

	let s = _spaces.get( name );

	if ( s === undefined ) {

		if ( wasmBroken ) throw new Error( '3rs: no slab (wasm kernel unavailable)' );
		s = new Space( name, init );
		_spaces.set( name, s );

	}

	return s;

}

// The same object in V8's fast mode. One accessor in an object literal is enough to make V8 keep all of it as a hash table (Node 22,
// Chrome 156), and then every slab.F64, slab.malloc( n ) and slab.crossings ++ is a lookup. Defined onto an object it is not.
export const fast = o => Object.defineProperties( {}, Object.getOwnPropertyDescriptors( o ) );

/**
 * The seam's interface for organ glue modules (src/wasm/<organ>.js).
 */
export const slab = fast( {

	/** Number of calls into wasm so far, every kind. Organs: `slab.crossings ++` at each of your own calls. */
	crossings: 0,

	/**
	 * Registers a per-object column: `width` elements of `ArrayType` per slot, zero-filled, zeroed again when a
	 * slot is recycled. Calling it again with the same name returns the same column. May be called at any time.
	 * JS: `col.array[ col.at( obj[ kI ] ) + k ]`.  Rust: `crate::col( id, slot )`.
	 *
	 * @param {string} name
	 * @param {Function} ArrayType - Float64Array, Float32Array, Int32Array, Uint32Array, Uint16Array, Int16Array, Uint8Array or Int8Array.
	 * @param {number} [width=1]
	 * @return {Column} { id, name, type, width, bytesPerSlot, array, at( slot ), ptr( slot ) }
	 */
	addColumn: ( name, type, width ) => addColumn( name, type, width ),

	/** Resource spaces (3rs/RENDER-SEAM.md §2.1): see `space` above. */
	space,

	/** Looks up a registered column by name ( 'xf' and 'meta' are the core ones ). */
	column: name => columns.find( c => c.name === name ),

	/** Slots that exist right now (grows in steps of 4096). */
	get capacity() { return nBlocks * BLOCK_SLOTS; },

	/** One more than the highest slot index ever handed out. */
	get slotsUsed() { return nextSlot; },

	/** true if the slab grows on demand, false if it was reserved up front for MAX_NODES ( growth: 'fixed' ). */
	get growable() { return growable; },
	/** 'grow' | 'resizable' | 'fixed' */
	get growth() { return growMode; },

	/**
	 * The wasm memory, and the kernel's exports (organ exports are prefixed `<organ>_`). The memory exists from the
	 * start; `kernel` is null until the kernel module is installed (at once when it is embedded, later when it is
	 * fetched) and for good if it could not be loaded. An organ that calls the core kernel takes its stock path
	 * while `kernel` is null, and sets up kernel-side state in onKernel( fn ), which runs when the kernel arrives.
	 */
	get memory() { return memory; },
	get kernel() { return _kernelLive; },
	/** true once the real kernel is installed. */
	get ready() { return live; },
	/** Resolves true when the kernel is installed (at once if it is), false if it could not be loaded. */
	whenReady() { return live ? Promise.resolve( true ) : _readyPromise !== null ? _readyPromise : Promise.resolve( false ); },
	onKernel,
	arrive,
	_compiled: () => Promise.all( _aheadPending ),

	/** loadOrgan( name, source ), organReady( name, source ): see above.  loaded: names of the organ modules instantiated so far. */
	loadOrgan,
	organReady,
	get loaded() { return _loaded.slice(); },

	/**
	 * The memory's ArrayBuffer and typed arrays over all of it. In the default 'grow' mode these are REPLACED
	 * when the memory grows (any allocation can do that: slab.malloc, slab.alloc, addColumn, new Object3D), and
	 * the old ones are detached (length 0). So: read them where you use them (`const F32 = slab.F32;` at the top
	 * of a function is fine), do not keep them in module variables or on objects. Addresses and indices never change.
	 */
	get buffer() { return buf; },
	get F64() { return F64; },
	get F32() { return F32; },
	get I32() { return I32; },
	get U32() { return U32; },
	get U16() { return U16; },
	get I16() { return I16; },
	get U8() { return U8; },
	get I8() { return I8; },

	/** Counts replacements of the arrays above. An organ that caches a view checks this before using it. */
	get generation() { return generation; },
	/** Calls fn() after each replacement of the arrays above (for organs that would rather be told). */
	onGrow( fn ) { growListeners.push( fn ); },

	/** Allocates `bytes` of zeroed wasm memory that is never freed or moved (8-aligned); returns its byte address. */
	alloc: heapAlloc,

	/**
	 * Shared arena for organ data of any size (BVHs, geometry copies, keyframes, bone tables).
	 * malloc returns the byte address of a zeroed, 8-aligned block that never moves; free returns it for reuse
	 * by later malloc calls. Memory is never returned to the page or the OS: a wasm memory cannot shrink. What
	 * a build needs only while it runs belongs in slab.scratch, or is given back with slab.shrink / slab.free.
	 * Read and write it through slab.F32 / slab.U32 / ... at index `ptr / BYTES_PER_ELEMENT` (see the note on those).
	 * mallocFor ties the block to a JS object: it is freed when that object is garbage collected
	 * (call slab.free yourself in dispose() to give it back sooner; freeing twice is harmless).
	 *
	 * When the memory cannot hold the request, malloc / mallocFor / alloc / scratch throw slab.OutOfMemory
	 * (a RangeError with code '3RS_OOM') and change nothing; tryMalloc returns 0 instead (0 is never a valid
	 * address). Either way the organ must then do that piece of work on the stock path.
	 */
	malloc( bytes ) { return malloc( bytes, false ); },
	/** malloc without the zero fill, for a block the caller overwrites at once. Contents are whatever was there. */
	mallocRaw,
	tryMalloc,
	free,
	mallocFor,
	OutOfMemory: SlabOutOfMemory,

	/** Gives back the tail of a block, keeping at least `bytes` at the same address (after a build that over-allocated). Returns bytes freed. */
	shrink,

	/**
	 * Workspace for one synchronous call: at least `bytes`, NOT zeroed, valid until the next slab.scratch()
	 * call by anyone. Do not hold it across a call into another organ or across an await. It is kept and reused,
	 * so a build's temporary arrays cost nothing once the build is over.
	 */
	scratch,

	/** Tell the seam that position / quaternion / scale of `obj` were written behind the views' back. */
	markTRS( obj ) { if ( obj[ kSlot ].t !== null ) settleTRS( obj[ kSlot ] ); U8[ obj[ kF ] ] |= D_TRS; U8[ ANY ] = 1; },

	/**
	 * Tell the seam that an organ wrote the local / world matrix of `obj` in the slab (Rust side:
	 * crate::mark_local_written / mark_world_written). Refreshes the Matrix4 objects user code may hold.
	 */
	matricesWritten( obj ) { pullExposed( obj ); },

	organOff

} );

const COL_XF = wasmBroken ? null : addColumn( 'xf', Float64Array, 42 );
const COL_META = wasmBroken ? null : addColumn( 'meta', Uint8Array, META_BYTES );

// ---- slots ----------------------------------------------------------------------------------

let nextSlot = 0;
const freeSlots = [];
// A slot is released only when the Object3D *and* every view handed out for it are dead:
// all of them hold the same handle object, and the handle is what the registry watches.
const registry = USE_FINALIZER ? new FinalizationRegistry( i => freeSlots.push( i ) ) : null;

export function allocSlot( flags ) {

	let i;

	if ( freeSlots.length > 0 && ex !== null ) {

		i = freeSlots.pop();
		slab.crossings ++;
		ex.seam_reset( i, flags );

	} else {

		if ( nextSlot === nBlocks * BLOCK_SLOTS ) addBlock();
		i = nextSlot ++; // fresh slots were initialised with their block

	}

	// One shape for every handle, whatever class its object is: the per-draw readers (worldOf, worldOfDraw, mv.js) make
	// one megamorphic load, object[ kSlot ], and read the rest from here monomorphically. On a scene that draws seven
	// classes the four symbol loads per worldOf on the object itself cost the M1 0.9 ms a frame at 6k draws
	// (3rs/reports/mixed.md).
	//   wv  world version the matrixWorld mirror was filled at (-1: never)
	//   mw  the matrixWorld mirror (object[ kMatrixWorld ]) while the kernel drives the object (kForeign false), else null
	//   mv  object[ kMV ], nm  object[ kNM ] (Object3D constructor, mv.js)
	//   t   FRESH until a matrix pass or an organ first reaches the object, null after; or, detached, its transform (Detached)
	// What a draw or a write to an attached object reads stays as small as it can be: a few fields more here and in the views
	// cost 2% of a frame of 10,000 meshes on the M1 (3rs/reports/inst-regression.md), hence the one field t.
	const handle = { i, x: COL_XF.at( i ), f: COL_META.ptr( i ) + 12, wv: - 1, mw: null, mv: null, nm: null, t: ex !== null ? FRESH : null };

	if ( ex === null ) { // no kernel yet to reset the slot: the stock defaults of what three's code reads (TRS, flags)

		const x = handle.x;
		F64.fill( 0, x, x + 6 ); F64[ x + 6 ] = 1; F64.fill( 1, x + 7, x + 10 );
		U8[ handle.f ] = flags; U8[ handle.f + 1 ] = 0;

	} else if ( flags !== F_WAUTO ) U8[ handle.f ] = flags;

	if ( registry !== null ) registry.register( handle, i );
	return handle;

}

/**
 * kForeign for a newly constructed slab-backed Object3D: false (the kernel drives it) or, before the kernel has
 * arrived, null (pending: three's own code drives its matrices until takeOver absorbs it).
 */
export function bornState( o ) {

	if ( ex !== null ) return false;
	_pendingObjs.push( o );
	return null;

}

// The kernel has arrived (between two tasks): absorb every Object3D born before it. Their slots were never reset by
// the kernel, so reset their blocks now, keeping what three's code wrote (TRS, flags, which matrices were handed
// out), and copy in the matrices stock computed. D_TRS | D_W make the kernel's next pass recompute every local and
// world matrix stock's would (its skips only ever cover recomputations whose result is known), and a reset slot's
// pv never equals its parent's wv, so no child relies on a version from before. Foreign objects keep their state.
function takeOver( k ) {

	// Slots are never reused before the kernel is there, so a pending block's live slots are its first `used`: their
	// XF records and flags / handed-out bytes are kept across the reset. Nothing here may allocate in the slab (a grow
	// would detach views organs hold between frames), and nothing may move doubles one by one (this runs once, cold,
	// and would box each): one bulk copy out per block, one back.
	for ( const b of _pendingBlocks ) {

		const s0 = b * BLOCK_SLOTS, used = Math.max( 0, Math.min( nextSlot - s0, BLOCK_SLOTS ) );
		const x0 = COL_XF.at( s0 ), m0 = COL_META.ptr( s0 ) + 12;
		const xs = F64.slice( x0, x0 + used * 42 ), ms = U8.slice( m0, m0 + used * 16 );
		slab.crossings ++;
		k.seam_init_block( b, F_WAUTO );
		F64.set( xs, x0 ); // TRS, and the never-used slab matrices, which are written below
		for ( let j = 0; j < used; j ++ ) { U8[ m0 + j * 16 ] = ms[ j * 16 ]; U8[ m0 + j * 16 + 1 ] = ms[ j * 16 + 1 ]; U8[ m0 + j * 16 + 3 ] = ms[ j * 16 + 3 ]; } // flags, handed-out matrices, modelView / normal state (mv.js)

	}

	for ( let j = 0, n = _pendingObjs.length; j < n; j ++ ) {

		const o = _pendingObjs[ j ], h = o[ kSlot ], f = h.f, seen = h.wv !== - 1; // pendingFields
		F64.set( o[ kMatrix ].elements, h.x + XF_LOCAL );
		F64.set( o[ kMatrixWorld ].elements, h.x + XF_WORLD );
		if ( o[ kForeign ] !== null ) continue; // went foreign meanwhile: stays with three's code
		U8[ f ] = ( U8[ f ] & ( F_AUTO | F_NEEDS | F_WAUTO ) ) | D_TRS | D_W;
		h.wv = U32[ ( f - 8 ) >>> 2 ];
		o[ kForeign ] = false;
		h.mw = o[ kMatrixWorld ];
		if ( seen === false ) ownFields( o );

	}

	_pendingObjs.length = 0; _pendingBlocks.length = 0;
	U8[ ANY ] = 1;
	bumpTopology();

}

export function slabStats() {

	// heapHigh: the heap top's high water (what the memory had to hold); blockBytes: heap bytes one block of slots
	// takes, over all columns of the space (objects: BLOCK_SLOTS slots, resource spaces: SPACE_SLOTS)
	let objectBlockBytes = 0;
	for ( const c of columns ) if ( c.space === null ) objectBlockBytes += BLOCK_SLOTS * c.bytesPerSlot;
	const spaces = [];
	for ( const sp of _spaces.values() ) { let b = 0; for ( const c of sp.columns ) b += SPACE_SLOTS * c.bytesPerSlot; spaces.push( { name: sp.name, blocks: sp.blocks, slotsPerBlock: SPACE_SLOTS, blockBytes: b, next: sp.next, live: sp.live } ); }
	return { next: nextSlot, free: freeSlots.length, max: MAX_NODES, capacity: nBlocks * BLOCK_SLOTS, growable, memoryBytes: memBytes, heapUsed: heapTop, heapHigh, arenaLive: _arenaLive,
		blocks: nBlocks, slotsPerBlock: BLOCK_SLOTS, blockBytes: objectBlockBytes, spaces, columns: columns.map( c => c.name ), topoVersion, crossings: slab.crossings };

}

// ---- views ----------------------------------------------------------------------------------

// A write to position / quaternion / scale marks the slot: its local matrix is stale. ( v = + v first: `F64[ o ] = v` takes
// the array before a valueOf() of the user's runs, which may grow the memory and so replace the array. )
// (The second store only happens on the first write since the kernel last looked.)

// position and scale carry x / y / z as own enumerable accessors, where stock has own data properties:
// Object.keys, JSON.stringify, spread, structuredClone and QUnit's propEqual all see what stock shows.
const _xyz = {
	x: {
		get() { const o = this[ kO ]; if ( o < 0 ) { const t = this[ kH ].t; return o === DETACHED_POS ? t.px : t.sx; } return F64[ o ]; },
		set( v ) { const o = this[ kO ]; if ( o < 0 ) { const t = this[ kH ].t; if ( o === DETACHED_POS ) t.px = v; else t.sx = v; return; } v = + v; F64[ o ] = v; const f = this[ kF ]; if ( ( U8[ f ] & D_TRS ) === 0 ) { U8[ f ] |= D_TRS; U8[ ANY ] = 1; } },
		enumerable: true, configurable: true
	},
	y: {
		get() { const o = this[ kO ]; if ( o < 0 ) { const t = this[ kH ].t; return o === DETACHED_POS ? t.py : t.sy; } return F64[ o + 1 ]; },
		set( v ) { const o = this[ kO ]; if ( o < 0 ) { const t = this[ kH ].t; if ( o === DETACHED_POS ) t.py = v; else t.sy = v; return; } v = + v; F64[ o + 1 ] = v; const f = this[ kF ]; if ( ( U8[ f ] & D_TRS ) === 0 ) { U8[ f ] |= D_TRS; U8[ ANY ] = 1; } },
		enumerable: true, configurable: true
	},
	z: {
		get() { const o = this[ kO ]; if ( o < 0 ) { const t = this[ kH ].t; return o === DETACHED_POS ? t.pz : t.sz; } return F64[ o + 2 ]; },
		set( v ) { const o = this[ kO ]; if ( o < 0 ) { const t = this[ kH ].t; if ( o === DETACHED_POS ) t.pz = v; else t.sz = v; return; } v = + v; F64[ o + 2 ] = v; const f = this[ kF ]; if ( ( U8[ f ] & D_TRS ) === 0 ) { U8[ f ] |= D_TRS; U8[ ANY ] = 1; } },
		enumerable: true, configurable: true
	}
};

// Detached storage. A scratch Object3D (set, updateMatrix, read .matrix; never in a scene) is not worth the slab: when
// updateMatrix() is called on an object that no matrix pass or organ has reached (h.t is FRESH), the numbers move out to a
// plain object on its handle, and the views' kO, negative, says so. What it costs from then on is near what a stock one costs.
// The first pass or organ to reach it moves them back, for good (settleTRS). The views are the same objects throughout, so a
// reference taken at any time stays good. Objects built and put into a scene never leave the slab and carry nothing extra:
// giving every object its numbers at birth cost 3 to 4% of a frame of 10,000 moving meshes, by the holes it left in the heap.
//   px .. sz   the transform        p, q, s   the views to point at the slab on settling
//   lm         the matrix mirror (object[ kMatrix ]) once user code holds it (X_L set), else null
const DETACHED_POS = - 1, DETACHED_SCALE = - 2, DETACHED_QUAT = - 3;

function Detached() {

	this.lm = null;
	this.px = 0; this.py = 0; this.pz = 0;
	this.qx = 0; this.qy = 0; this.qz = 0; this.qw = 1;
	this.sx = 1; this.sy = 1; this.sz = 1;
	this.p = null; this.q = null; this.s = null;

}

const FRESH = new Detached(); // shared mark, never written: its lm is null

/** updateMatrix() by hand on `o`, which nothing has reached yet: its transform moves out of the slab. Returns it, or null if it must stay. */
function detachTRS( o, h ) {

	const p = o.position, q = o.quaternion, s = o.scale, x = h.x;
	h.t = null;
	if ( p[ kO ] !== x || q[ kO ] !== x + XF_QUAT || s[ kO ] !== x + XF_SCALE ) return null; // user code put something else there

	const t = h.t = new Detached();
	t.px = F64[ x ]; t.py = F64[ x + 1 ]; t.pz = F64[ x + 2 ];
	t.qx = F64[ x + 3 ]; t.qy = F64[ x + 4 ]; t.qz = F64[ x + 5 ]; t.qw = F64[ x + 6 ];
	t.sx = F64[ x + 7 ]; t.sy = F64[ x + 8 ]; t.sz = F64[ x + 9 ];
	t.p = p; t.q = q; t.s = s;
	if ( ( U8[ h.f + 1 ] & X_L ) !== 0 ) t.lm = o[ kMatrix ];

	try { p[ kO ] = DETACHED_POS; q[ kO ] = DETACHED_QUAT; s[ kO ] = DETACHED_SCALE; } catch ( e ) { // one of them is frozen: all stay

		Reflect.set( p, kO, x ); Reflect.set( q, kO, x + XF_QUAT ); Reflect.set( s, kO, x + XF_SCALE );
		return h.t = null;

	}

	return t;

}

/**
 * A pass or an organ reaches `h`'s object: its transform, if it was out of the slab, moves back in, for good. Call it before
 * anything reads or writes TRS there. ANY is left alone: no cached order can contain a detached object (building one settles it), so no tree that calls
 * itself quiet has to look again.
 */
export function settleTRS( h ) {

	const t = h.t, x = h.x;
	h.t = null;
	if ( t.p !== null && ( Object.isFrozen( t.p ) || Object.isFrozen( t.q ) || Object.isFrozen( t.s ) ) ) { h.t = t; return; } // a frozen view cannot be told: the object is three's code's (ownsTransform), and stays detached
	if ( t.p === null ) return; // FRESH, also through a Proxy (an object held in Vue's reactive state), where identity fails
	F64[ x ] = t.px; F64[ x + 1 ] = t.py; F64[ x + 2 ] = t.pz;
	F64[ x + 3 ] = t.qx; F64[ x + 4 ] = t.qy; F64[ x + 5 ] = t.qz; F64[ x + 6 ] = t.qw;
	F64[ x + 7 ] = t.sx; F64[ x + 8 ] = t.sy; F64[ x + 9 ] = t.sz;
	t.p[ kO ] = x; t.q[ kO ] = x + XF_QUAT; t.s[ kO ] = x + XF_SCALE;
	U8[ h.f ] |= D_TRS;

}

function SlabVector3( o, h ) {

	this[ kO ] = o;
	this[ kF ] = h.f;
	this[ kH ] = h;
	Object.defineProperty( this, 'x', _xyz.x );
	Object.defineProperty( this, 'y', _xyz.y );
	Object.defineProperty( this, 'z', _xyz.z );

}

SlabVector3.prototype = Object.create( Vector3.prototype, {
	constructor: { value: Vector3, writable: true, configurable: true } // clone() yields a plain Vector3
} );

// Called with a slab quaternion whose change callback user code is about to replace (the anim organ, whose kernel path
// writes animated quaternions without calling it; null until that organ drives a quaternion).
let _rebindHook = null;
export function onQuaternionRebind( fn ) { _rebindHook = fn; }

function SlabQuaternion( o, h ) {

	this[ kO ] = o;
	this[ kF ] = h.f;
	this[ kH ] = h;
	this[ kEu ] = null; // the object's Euler ( object.rotation ), whose angles may be stale

}

// The angles of object.rotation are computed late from this quaternion (anim.js, lazy Euler), so what changes the quaternion
// without telling the Euler, or stops telling it, first has stale angles computed: reading one is enough.
export const kEu = Symbol( '3rs_eu' );
function settleEuler( q ) { return q[ kEu ]._x; }

// _x.._w stay prototype accessors (own data properties in stock): they are private by convention and
// own accessors cost ~0.3 us each at construction.
SlabQuaternion.prototype = Object.create( Quaternion.prototype, {
	constructor: { value: Quaternion, writable: true, configurable: true },
	isQuaternion: { value: true },
	_fromEuler: { value: Quaternion.prototype.setFromEuler }, // for onRotationChange (Object3D.js): stock's method, past the check below, which the setters of the Euler have made
	_onChange: { value: function _onChange( callback ) {

		if ( this[ kEu ] !== null ) { // null: the constructor's own call

			settleEuler( this );
			if ( _rebindHook !== null ) _rebindHook( this ); // a mixer may be driving it

		}

		return Quaternion.prototype._onChange.call( this, callback );

	}, writable: true, configurable: true },
	setFromEuler: { value: function setFromEuler( euler, update = true ) { if ( update !== true ) settleEuler( this ); return Quaternion.prototype.setFromEuler.call( this, euler, update ); }, writable: true, configurable: true },
	_x: { get() { const o = this[ kO ]; return o < 0 ? this[ kH ].t.qx : F64[ o ]; }, set( v ) { const o = this[ kO ]; if ( o < 0 ) { this[ kH ].t.qx = v; return; } v = + v; F64[ o ] = v; const f = this[ kF ]; if ( ( U8[ f ] & D_TRS ) === 0 ) { U8[ f ] |= D_TRS; U8[ ANY ] = 1; } } },
	_y: { get() { const o = this[ kO ]; return o < 0 ? this[ kH ].t.qy : F64[ o + 1 ]; }, set( v ) { const o = this[ kO ]; if ( o < 0 ) { this[ kH ].t.qy = v; return; } v = + v; F64[ o + 1 ] = v; const f = this[ kF ]; if ( ( U8[ f ] & D_TRS ) === 0 ) { U8[ f ] |= D_TRS; U8[ ANY ] = 1; } } },
	_z: { get() { const o = this[ kO ]; return o < 0 ? this[ kH ].t.qz : F64[ o + 2 ]; }, set( v ) { const o = this[ kO ]; if ( o < 0 ) { this[ kH ].t.qz = v; return; } v = + v; F64[ o + 2 ] = v; const f = this[ kF ]; if ( ( U8[ f ] & D_TRS ) === 0 ) { U8[ f ] |= D_TRS; U8[ ANY ] = 1; } } },
	_w: { get() { const o = this[ kO ]; return o < 0 ? this[ kH ].t.qw : F64[ o + 3 ]; }, set( v ) { const o = this[ kO ]; if ( o < 0 ) { this[ kH ].t.qw = v; return; } v = + v; F64[ o + 3 ] = v; const f = this[ kF ]; if ( ( U8[ f ] & D_TRS ) === 0 ) { U8[ f ] |= D_TRS; U8[ ANY ] = 1; } } }
} );

export function positionView( h ) { return new SlabVector3( h.x + XF_POS, h ); }
export function scaleView( h ) { return new SlabVector3( h.x + XF_SCALE, h ); }
export function quaternionView( h ) { return new SlabQuaternion( h.x + XF_QUAT, h ); }
// kept for trunk compatibility: the matrices of a slab-backed object are plain Matrix4 mirrors now
export function matrixView() { return new Matrix4(); }
export function matrixWorldView() { return new Matrix4(); }
export function flagsOffset( h ) { return h.f; }
/** Uint8Array over the wasm memory (a live binding: it is replaced when the memory grows). */
export { U8 as FLAG_BYTES };
/**
 * The whole-memory typed arrays as live bindings (replaced when the memory grows, like `slab.F64` etc., but
 * without the property load). Import them; never copy one into a variable that outlives a call that can allocate.
 */
export { F64 as MEM_F64, F32 as MEM_F32, I32 as MEM_I32, U32 as MEM_U32, U16 as MEM_U16, I16 as MEM_I16, U8 as MEM_U8, I8 as MEM_I8 };

/** Bits of isHandedOut(). */
export const HANDED_LOCAL = 1, HANDED_WORLD = 2;

/**
 * Which matrices of an Object3D user code holds: 0, HANDED_LOCAL, HANDED_WORLD or both. A handed-out matrix
 * is refreshed after every pass and may be written by JS. Stock and foreign objects answer both.
 */
export function isHandedOut( o ) {

	return o[ kForeign ] === false ? U8[ o[ kF ] + 1 ] & 3 : 3;

}

/** `obj.matrixWorldNeedsUpdate = true` without the accessor (the JS side of the kernel's mark_needs_update). */
export function needsWorldUpdate( o ) {

	if ( o[ kForeign ] === false ) { U8[ o[ kF ] ] |= F_NEEDS; U8[ ANY ] = 1; } else o.matrixWorldNeedsUpdate = true;

}

// ---- matrix mirrors ---------------------------------------------------------------------------

function out16( e, b ) { // slab -> Matrix4.elements

	e[ 0 ] = F64[ b ]; e[ 1 ] = F64[ b + 1 ]; e[ 2 ] = F64[ b + 2 ]; e[ 3 ] = F64[ b + 3 ];
	e[ 4 ] = F64[ b + 4 ]; e[ 5 ] = F64[ b + 5 ]; e[ 6 ] = F64[ b + 6 ]; e[ 7 ] = F64[ b + 7 ];
	e[ 8 ] = F64[ b + 8 ]; e[ 9 ] = F64[ b + 9 ]; e[ 10 ] = F64[ b + 10 ]; e[ 11 ] = F64[ b + 11 ];
	e[ 12 ] = F64[ b + 12 ]; e[ 13 ] = F64[ b + 13 ]; e[ 14 ] = F64[ b + 14 ]; e[ 15 ] = F64[ b + 15 ];

}

function in16( e, b ) { // Matrix4.elements -> slab (all read first: an accessor among them may grow the memory, which replaces F64)

	const a0 = + e[ 0 ], a1 = + e[ 1 ], a2 = + e[ 2 ], a3 = + e[ 3 ], a4 = + e[ 4 ], a5 = + e[ 5 ], a6 = + e[ 6 ], a7 = + e[ 7 ];
	const a8 = + e[ 8 ], a9 = + e[ 9 ], a10 = + e[ 10 ], a11 = + e[ 11 ], a12 = + e[ 12 ], a13 = + e[ 13 ], a14 = + e[ 14 ], a15 = + e[ 15 ];
	F64[ b ] = a0; F64[ b + 1 ] = a1; F64[ b + 2 ] = a2; F64[ b + 3 ] = a3;
	F64[ b + 4 ] = a4; F64[ b + 5 ] = a5; F64[ b + 6 ] = a6; F64[ b + 7 ] = a7;
	F64[ b + 8 ] = a8; F64[ b + 9 ] = a9; F64[ b + 10 ] = a10; F64[ b + 11 ] = a11;
	F64[ b + 12 ] = a12; F64[ b + 13 ] = a13; F64[ b + 14 ] = a14; F64[ b + 15 ] = a15;

}

// Object.is: -0 and +0 differ (stock would keep the sign), NaN equals NaN
function same16( e, b ) {

	return Object.is( e[ 0 ], F64[ b ] ) && Object.is( e[ 1 ], F64[ b + 1 ] ) && Object.is( e[ 2 ], F64[ b + 2 ] ) && Object.is( e[ 3 ], F64[ b + 3 ] ) &&
		Object.is( e[ 4 ], F64[ b + 4 ] ) && Object.is( e[ 5 ], F64[ b + 5 ] ) && Object.is( e[ 6 ], F64[ b + 6 ] ) && Object.is( e[ 7 ], F64[ b + 7 ] ) &&
		Object.is( e[ 8 ], F64[ b + 8 ] ) && Object.is( e[ 9 ], F64[ b + 9 ] ) && Object.is( e[ 10 ], F64[ b + 10 ] ) && Object.is( e[ 11 ], F64[ b + 11 ] ) &&
		Object.is( e[ 12 ], F64[ b + 12 ] ) && Object.is( e[ 13 ], F64[ b + 13 ] ) && Object.is( e[ 14 ], F64[ b + 14 ] ) && Object.is( e[ 15 ], F64[ b + 15 ] );

}

/** Slot fields of a freshly constructed slab-backed Object3D (called by its constructor). */
export function initMirrors( o ) {

	const h = o[ kSlot ];
	o[ kMatrix ] = new Matrix4();
	h.mw = null;
	h.wv = - 1;
	const m = o[ kMatrixWorld ] = new Matrix4();
	if ( o[ kForeign ] === false ) h.mw = m;

}

// user code wrote an exposed matrix: take it into the slab and leave a note for the kernel
function absorbWorld( o, h ) {

	const e = o[ kMatrixWorld ].elements, b = h.x + XF_WORLD;
	if ( same16( e, b ) ) return;
	in16( e, b );
	const f = h.f;
	U8[ f ] |= D_WX;
	h.wv = ++ U32[ ( f - 8 ) >>> 2 ]; // children must look
	U8[ ANY ] = 1;

}

function absorbLocal( o, h ) {

	const e = o[ kMatrix ].elements, b = h.x + XF_LOCAL;
	if ( same16( e, b ) ) return;
	in16( e, b );
	U8[ h.f ] |= D_LX;
	U8[ ANY ] = 1;

}

// A list of handed-out matrices: parallel arrays, so that a pass touches nothing but the elements themselves.
//   m  Matrix4 (its elements are read at each use: user code may put another array there)      b  Float64 index of the matrix in the slab      f  byte address of the slot's flags
//   w  1 world, 0 local      s  version of the slab matrix last copied out   pos  position in the traversal order
function mirrorList() { return { m: [], b: [], f: [], w: [], s: [], pos: [], doubt: false }; }

function listMirror( list, o, h, world, pos ) {

	list.m.push( world ? o[ kMatrixWorld ] : o[ kMatrix ] );
	list.b.push( h.x + ( world ? XF_WORLD : XF_LOCAL ) );
	list.f.push( h.f );
	list.w.push( world ? 1 : 0 );
	list.s.push( - 1 );
	list.pos.push( pos );

}

// Before a kernel pass: take in what user code wrote, where stock would read it. A world matrix of an object
// with matrixAutoUpdate and matrixWorldAutoUpdate, and a local matrix with matrixAutoUpdate, are overwritten by
// stock on every pass whatever they hold, so those are not even looked at here (see refreshList).
function absorbList( list, a, z ) {

	const M = list.m, B = list.b, FA = list.f, W = list.w;

	for ( let j = a; j < z; j ++ ) {

		const f = FA[ j ], fl = U8[ f ];

		if ( W[ j ] === 1 ) {

			if ( ( fl & 5 ) !== 5 ) {

				const e = M[ j ].elements, b = B[ j ];
				if ( same16( e, b ) === false ) { in16( e, b ); U8[ f ] = fl | D_WX; U32[ ( f - 8 ) >>> 2 ] ++; U8[ ANY ] = 1; }

			}

		} else if ( ( fl & 1 ) === 0 ) {

			const e = M[ j ].elements, b = B[ j ];
			if ( same16( e, b ) === false ) { in16( e, b ); U8[ f ] = fl | D_LX; U8[ ANY ] = 1; }

		}

	}

}

// After a kernel pass (or instead of one, when nothing was touched): hand the results out. The matrices stock
// overwrites on every pass are copied every time, which also undoes anything user code wrote into them. The others are
// written only where they differ: stock does not touch a matrix that user code keeps (it may be frozen).
function refreshList( list, a, z ) {

	const M = list.m, B = list.b, FA = list.f, W = list.w, S = list.s;

	for ( let j = a; j < z; j ++ ) {

		const f = FA[ j ], fl = U8[ f ];

		if ( W[ j ] === 1 ) {

			if ( ( fl & 5 ) === 5 && ALWAYS_COPY === 1 ) out16( M[ j ].elements, B[ j ] );
			else { const v = U32[ ( f - 8 ) >>> 2 ]; if ( v !== S[ j ] ) { const e = M[ j ].elements; if ( same16( e, B[ j ] ) === false ) out16( e, B[ j ] ); S[ j ] = v; } }

		} else if ( ( fl & 1 ) !== 0 && ALWAYS_COPY === 1 ) out16( M[ j ].elements, B[ j ] );
		else { const v = U8[ f + 2 ]; if ( v !== S[ j ] ) { const e = M[ j ].elements; if ( same16( e, B[ j ] ) === false ) out16( e, B[ j ] ); S[ j ] = v; } }

	}

}

// The matrices handed out while a pass was calling a JS-driven child: only those of the range that has just been computed.
// An object further up has had its turn in this pass: what user code writes into its matrix now stays there, as in stock.
function refreshLate( c, from, to ) {

	const { late, objs } = c, pos = late.pos, n = pos.length;

	if ( pos[ n - 1 ] === - 1 ) { // positions are looked up once per matrix

		const at = new Map();
		for ( let k = 0; k < c.count; k ++ ) { const h = objs[ k ][ kSlot ]; if ( h !== undefined ) at.set( h.f, k ); }
		for ( let j = n - 1; j >= 0 && pos[ j ] === - 1; j -- ) { const k = at.get( late.f[ j ] ); pos[ j ] = k === undefined ? - 2 : k; }

	}

	for ( let j = 0; j < n; j ++ ) if ( pos[ j ] >= from && pos[ j ] < to ) refreshList( late, j, j + 1 );

}

// the same two steps for one object
function absorbOne( o, h, xb ) {

	const fl = U8[ h.f ];
	if ( ( xb & X_W ) !== 0 && ( fl & 5 ) !== 5 ) absorbWorld( o, h );
	if ( ( xb & X_L ) !== 0 && ( fl & 1 ) === 0 ) absorbLocal( o, h );

}

function refreshOne( o, h, xb ) {

	const fl = U8[ h.f ];

	if ( ( xb & X_W ) !== 0 ) {

		const e = o[ kMatrixWorld ].elements, b = h.x + XF_WORLD;
		if ( ( fl & 5 ) === 5 || same16( e, b ) === false ) out16( e, b );
		h.wv = U32[ ( h.f - 8 ) >>> 2 ];

	}

	if ( ( xb & X_L ) !== 0 ) {

		const e = o[ kMatrix ].elements, b = h.x + XF_LOCAL;
		if ( ( fl & 1 ) !== 0 || same16( e, b ) === false ) out16( e, b );

	}

}

function pullExposed( o ) {

	if ( o[ kForeign ] !== false ) return;
	const h = o[ kSlot ];
	refreshOne( o, h, U8[ h.f + 1 ] );

}

// every traversal order that already contains `o` has to learn that it is exposed
function listExposed( o, h, world ) {

	let a = o, n = 0, doubt = false;

	while ( a !== null && a !== undefined ) {

		const c = a[ kOrder ];
		if ( c !== undefined && c.version === allOrders ) { listMirror( c.late, o, h, world, - 1 ); if ( doubt ) c.late.doubt = true; }
		if ( asides !== null ) for ( const { c } of asidesOf( a ) ) if ( c.version === allOrders ) { listMirror( c.late, o, h, world, - 1 ); if ( doubt ) c.late.doubt = true; }
		if ( _kept === true && a[ kKept ] !== undefined ) for ( const { c: k } of a[ kKept ] ) if ( k !== c && k.version === allOrders ) { listMirror( k.late, o, h, world, - 1 ); if ( doubt ) k.late.doubt = true; }
		if ( ++ n > 64 ) { allOrders ++; return; } // very deep: let the orders be rebuilt instead
		if ( isBarrier( a, a.parent ) ) return; // the passes from further up do not compute what is below it (see walkListed)
		a = a.parent;
		// user code has had this parent's array: it may have taken `o` out by hand, and then no pass from up here may write
		// its matrix. The next pass makes its order again, which lists what is really there.
		if ( a !== null && a !== undefined && a[ kF ] !== undefined && ( U8[ a[ kF ] + 1 ] & X_C ) !== 0 ) doubt = true;

	}

}

/** How many world matrices were handed out so far: unmoved, no other object's is held than at the last look (cull.js). */
export let worldsHanded = 0;

/** `obj.matrixWorld` was read: user code holds the Matrix4 from now on. */
export function exposeWorld( o ) {

	if ( o[ kForeign ] === null ) { U8[ o[ kF ] + 1 ] |= X_W; return; } // pending: three's code keeps it; remembered for takeOver
	const h = o[ kSlot ];
	if ( h === undefined ) return; // no slot, and its own matrixWorld deleted ( plain.js )
	const f = h.f, xb = U8[ f + 1 ];
	const v = U32[ ( f - 8 ) >>> 2 ];
	if ( v !== h.wv ) { out16( o[ kMatrixWorld ].elements, h.x + XF_WORLD ); h.wv = v; }
	U8[ f + 1 ] = xb | X_W;
	worldsHanded ++;
	listExposed( o, h, true );

}

/** `obj.matrix` was read for the first time: user code holds the Matrix4 from now on. Returns it. */
export function exposeLocal( o ) {

	const h = o[ kSlot ], f = h.f, xb = U8[ f + 1 ], m = o[ kMatrix ];

	if ( ( xb & X_L ) === 0 ) {

		if ( o[ kForeign ] === false ) out16( m.elements, h.x + XF_LOCAL );
		U8[ f + 1 ] = xb | X_L;
		if ( o[ kForeign ] === false ) listExposed( o, h, false );

	}

	if ( h.t !== null && h.t.p !== null ) h.t.lm = m;
	return m;

}

/** `obj.matrix = m` or `obj.matrixWorld = m`: the object leaves the kernel's care for good (three's own code drives it). */
export function goForeign( o ) {

	const h = o[ kSlot ], f = h.f, xb = U8[ f + 1 ];
	h.mw = null;
	if ( o[ kForeign ] === null ) { U8[ f + 1 ] = xb | X_L | X_W; o[ kForeign ] = true; ownFields( o ); return; } // pending: its matrices are three's already
	if ( ( xb & X_W ) === 0 ) out16( o[ kMatrixWorld ].elements, h.x + XF_WORLD );
	if ( ( xb & X_L ) === 0 ) out16( o[ kMatrix ].elements, h.x + XF_LOCAL );
	U8[ f + 1 ] = xb | X_L | X_W;
	if ( h.t !== null && h.t.p !== null ) h.t.lm = o[ kMatrix ];
	o[ kForeign ] = true;
	treeChanged( o );
	ownFields( o ); // class fields: nothing looks at them later

}

/**
 * three's own code computed the matrices of a slab-backed object (pivot, or a parent with a replaced matrix):
 * take them into the slab, where the kernel (for the children) and the organs read them.
 */
export function absorb( o ) {

	const h = o[ kSlot ], xb = U8[ h.f + 1 ];
	if ( ( xb & X_W ) !== 0 ) absorbWorld( o, h );
	if ( ( xb & X_L ) !== 0 ) absorbLocal( o, h );

}

// ---- what Object3D calls ----------------------------------------------------------------------

/** Sets or clears one of the public flag bits of a slab-backed Object3D. */
export function setFlag( o, bit, v ) {

	const f = o[ kF ], b = U8[ f ];
	let n = v ? ( b | bit ) : ( b & ~ bit );

	if ( n !== b ) {

		if ( bit !== F_NEEDS && lent( o ) ) { o[ bit === F_AUTO ? 'matrixAutoUpdate' : 'matrixWorldAutoUpdate' ] = v; return; } // (F_NEEDS is written per object and frame)
		if ( bit === F_AUTO && v ) n |= D_TRS; // local may have been written by hand meanwhile: stock composes it again
		U8[ f ] = n; U8[ ANY ] = 1;

	}

}

// Object.create( mesh ): the new object inherits the slot, and with it what the mesh is: a write to it would change the
// mesh. Asked where such an object could do harm (added to a tree, the root of a pass, a write that changes something), it
// becomes an object without a slot, as one born with the matrix organ off: three's own code in every respect. It keeps what it
// inherits (the views, the two matrices, visible ...), like in stock. True if `o` was one; its accessors are plain
// properties then. 13 ns on the M1, so not asked where it would be once per object and frame.
const _hasOwn = Object.prototype.hasOwnProperty;
export function lent( o ) {

	if ( _hasOwn.call( o, kI ) || o[ kI ] === undefined || Object.isExtensible( o ) === false ) return false;
	let source = o;
	do source = Object.getPrototypeOf( source ); while ( _hasOwn.call( source, kI ) === false );

	shareWorld( source, source.matrixWorld );
	const mv = _hasOwn.call( o, 'modelViewMatrix' ) ? o.modelViewMatrix : new Matrix4(), nm = _hasOwn.call( o, 'normalMatrix' ) ? o.normalMatrix : new Matrix3(), hidden = value => ( { value, configurable: true } ); // ( configurable: a proxy may not wrap the value of one that is not )
	const plain = name => Object.getOwnPropertyDescriptor( o, name ) || { value: source[ name ], writable: true, enumerable: true, configurable: true }; // ( Object.create( mesh, { ... } ) )
	Object.defineProperties( o, {
		matrix: plain( 'matrix' ), matrixWorld: plain( 'matrixWorld' ), pivot: plain( 'pivot' ),
		matrixAutoUpdate: plain( 'matrixAutoUpdate' ), matrixWorldAutoUpdate: plain( 'matrixWorldAutoUpdate' ), matrixWorldNeedsUpdate: plain( 'matrixWorldNeedsUpdate' ),
		modelViewMatrix: Object.getOwnPropertyDescriptor( o, 'modelViewMatrix' ) || hidden( mv ), normalMatrix: Object.getOwnPropertyDescriptor( o, 'normalMatrix' ) || hidden( nm ), [ kMV ]: hidden( mv ), [ kNM ]: hidden( nm ),
		[ kI ]: hidden( undefined ), [ kF ]: hidden( undefined ), [ kC ]: hidden( undefined ), [ kSlot ]: hidden( undefined ),
		[ kOrder ]: hidden( undefined ), [ kForeign ]: hidden( undefined ), [ kPivot ]: hidden( undefined ),
		[ kMatrix ]: hidden( undefined ), [ kMatrixWorld ]: hidden( undefined ) // (localOf: `matrix` is what counts, the source's kept value is not it once either has another)
	} );
	return true;

}

/** Sets internal dirty bits (D_*) on a slab-backed Object3D. */
export function mark( o, bits ) {

	U8[ o[ kF ] ] |= bits;
	U8[ ANY ] = 1;

}

/**
 * updateMatrix() by hand on a slab-backed object without a pivot: Matrix4.compose(), operation for operation.
 * Two targets. If nobody holds the Matrix4, the slab. If user code holds it, that Matrix4 alone:
 * the slab's local matrix is then stale until a pass wants it, and D_TRS stays set. Every reader copes: with
 * matrixAutoUpdate the kernel composes it again, without it the glue first takes the handed-out matrix in
 * (absorbList / absorbOne), and JS readers of a handed-out local read the Matrix4 (localOf, goForeign). An
 * Object3D used as a calculator (set, updateMatrix, read .matrix; never in a scene) goes from its views
 * straight into its Matrix4, as in stock.
 * Returns false, with nothing done, if the transform is not the slab's (ownsTransform): three's code composes it.
 */
export function composeLocal( o ) {

	const h = o[ kSlot ], f = h.f, x = h.x;
	let t = h.t;

	if ( t === null || t.p === null ) { // a detached one was looked at when it went: a scratch object pays nothing more per call

		if ( ownsTransform( o ) === false ) return false;
		if ( o[ kPivot ] !== null ) return false; // a class field of that name, seen just now
		if ( t !== null && t.p === null ) t = detachTRS( o, h );

	}

	if ( t !== null ) { // detached: no order can contain it (ANY)

		if ( t.lm !== null ) composeInto( t.lm.elements, t.px, t.py, t.pz, t.qx, t.qy, t.qz, t.qw, t.sx, t.sy, t.sz );
		else composeSlab( x + XF_LOCAL, t.px, t.py, t.pz, t.qx, t.qy, t.qz, t.qw, t.sx, t.sy, t.sz );
		U8[ f ] |= F_NEEDS | D_W; // D_TRS comes with settleTRS
		return true;

	}

	if ( ( U8[ f + 1 ] & X_L ) !== 0 ) {

		composeInto( o[ kMatrix ].elements, F64[ x ], F64[ x + 1 ], F64[ x + 2 ], F64[ x + 3 ], F64[ x + 4 ], F64[ x + 5 ], F64[ x + 6 ], F64[ x + 7 ], F64[ x + 8 ], F64[ x + 9 ] );
		U8[ f ] |= D_TRS | F_NEEDS | D_W;

	} else {

		composeSlab( x + XF_LOCAL, F64[ x ], F64[ x + 1 ], F64[ x + 2 ], F64[ x + 3 ], F64[ x + 4 ], F64[ x + 5 ], F64[ x + 6 ], F64[ x + 7 ], F64[ x + 8 ], F64[ x + 9 ] );
		U8[ f ] = ( U8[ f ] & ~ D_TRS ) | F_NEEDS | D_W;

	}

	U8[ ANY ] = 1;

	return true;

}

/** On an object given back to three ( plain.js ): { join, given, slot, matrix, matrixWorld, foreign }. kBase marks Object3D.prototype. */
export const kPlain = /*@__PURE__*/ Symbol( '3rs_plain' ), kBase = /*@__PURE__*/ Symbol( '3rs_base' );

/**
 * matrix.compose( o.position, o.quaternion, o.scale ) for an object that was given back to three ( plain.js ) and whose three are still the views of its slot
 * `h`: the ten numbers from where they are, without ten accessors. False: not so, and three's line runs.
 */
export function composePlain( h, o, matrix ) {

	const p = o.position, q = o.quaternion, s = o.scale, x = h.x;
	if ( h.t !== null || p[ kO ] !== x + XF_POS || q[ kO ] !== x + XF_QUAT || s[ kO ] !== x + XF_SCALE || p[ kH ] !== h || q[ kH ] !== h || s[ kH ] !== h || matrix.compose !== Matrix4.prototype.compose ) return false;
	composeInto( matrix.elements, F64[ x ], F64[ x + 1 ], F64[ x + 2 ], F64[ x + 3 ], F64[ x + 4 ], F64[ x + 5 ], F64[ x + 6 ], F64[ x + 7 ], F64[ x + 8 ], F64[ x + 9 ] );
	return true;

}

function composeInto( e, px, py, pz, x, y, z, w, sx, sy, sz ) {

	const x2 = x + x,	y2 = y + y, z2 = z + z;
	const xx = x * x2, xy = x * y2, xz = x * z2;
	const yy = y * y2, yz = y * z2, zz = z * z2;
	const wx = w * x2, wy = w * y2, wz = w * z2;

	e[ 0 ] = ( 1 - ( yy + zz ) ) * sx;
	e[ 1 ] = ( xy + wz ) * sx;
	e[ 2 ] = ( xz - wy ) * sx;
	e[ 3 ] = 0;

	e[ 4 ] = ( xy - wz ) * sy;
	e[ 5 ] = ( 1 - ( xx + zz ) ) * sy;
	e[ 6 ] = ( yz + wx ) * sy;
	e[ 7 ] = 0;

	e[ 8 ] = ( xz + wy ) * sz;
	e[ 9 ] = ( yz - wx ) * sz;
	e[ 10 ] = ( 1 - ( xx + yy ) ) * sz;
	e[ 11 ] = 0;

	e[ 12 ] = px;
	e[ 13 ] = py;
	e[ 14 ] = pz;
	e[ 15 ] = 1;

}

function composeSlab( te, px, py, pz, x, y, z, w, sx, sy, sz ) {

	const x2 = x + x,	y2 = y + y, z2 = z + z;
	const xx = x * x2, xy = x * y2, xz = x * z2;
	const yy = y * y2, yz = y * z2, zz = z * z2;
	const wx = w * x2, wy = w * y2, wz = w * z2;

	F64[ te ] = ( 1 - ( yy + zz ) ) * sx;
	F64[ te + 1 ] = ( xy + wz ) * sx;
	F64[ te + 2 ] = ( xz - wy ) * sx;
	F64[ te + 3 ] = 0;

	F64[ te + 4 ] = ( xy - wz ) * sy;
	F64[ te + 5 ] = ( 1 - ( xx + zz ) ) * sy;
	F64[ te + 6 ] = ( yz + wx ) * sy;
	F64[ te + 7 ] = 0;

	F64[ te + 8 ] = ( xz + wy ) * sz;
	F64[ te + 9 ] = ( yz - wx ) * sz;
	F64[ te + 10 ] = ( 1 - ( xx + yy ) ) * sz;
	F64[ te + 11 ] = 0;

	F64[ te + 12 ] = px;
	F64[ te + 13 ] = py;
	F64[ te + 14 ] = pz;
	F64[ te + 15 ] = 1;

}

/** updateMatrix() was run by hand on a slab-backed object (into its local mirror): local is current, world is not. */
export function localRewritten( o, composed ) {

	const h = o[ kSlot ], f = h.f;
	in16( o[ kMatrix ].elements, h.x + XF_LOCAL );
	U8[ f ] = ( composed ? U8[ f ] & ~ D_TRS : U8[ f ] ) | F_NEEDS | D_W;
	U8[ ANY ] = 1;

}

/** Object3D.copy(): both matrices of slab-backed `o` become those of `source`. */
export function copyMatrices( o, source ) {

	const h = o[ kSlot ], f = h.f;
	o[ kMatrix ].copy( localOf( source ) );
	o[ kMatrixWorld ].copy( worldOf( source ) );
	in16( o[ kMatrix ].elements, h.x + XF_LOCAL );
	in16( o[ kMatrixWorld ].elements, h.x + XF_WORLD );
	U8[ f ] |= D_TRS | D_W;
	h.wv = ++ U32[ ( f - 8 ) >>> 2 ];
	U8[ ANY ] = 1;

}

// foreign or pending: three's code keeps the matrix (pending: read without handing it out)
function threesWorld( o, h ) {

	if ( o[ kForeign ] === null && h.wv === - 1 && hasOwn.call( o, 'matrixWorld' ) ) pendingFields( o );
	return o[ kForeign ] === true ? o.matrixWorld : o[ kMatrixWorld ];

}

/**
 * World / local matrix of any Object3D for code that only READS it and does not keep the reference.
 * Unlike `obj.matrixWorld` this does not hand the matrix out, so the object costs nothing in later passes.
 */
export function worldOf( o ) {

	const h = o[ kSlot ]; // the only load from the object itself on the usual path (see allocSlot)
	if ( h === undefined ) return o.matrixWorld;
	const m = h.mw;
	if ( m === null ) return threesWorld( o, h );

	const f = h.f;

	if ( ( U8[ f + 1 ] & X_W ) === 0 ) { // a handed-out matrix is kept current, and may hold what user code just wrote

		const v = U32[ ( f - 8 ) >>> 2 ];
		if ( v !== h.wv ) {

			if ( h.wv === - 1 && hasOwn.call( o, 'matrixWorld' ) && ownFields( o ) === false ) return o.matrixWorld; // read before any update
			out16( m.elements, h.x + XF_WORLD ); h.wv = v;

		}

	}

	return m;

}

/**
 * worldOf for the renderer's per-draw sites (renderBufferDirect, setProgram). Same body, its own function: V8 keeps
 * inline-cache feedback per function, and worldOf is called with every class of the library (lights, cameras,
 * bones, groups) from dozens of sites, so its property loads are megamorphic. Here they see only what is drawn,
 * which keeps them monomorphic. Measured on the M1 Max: 3rs/reports/shadow-draws.md. Both read the object once
 * (kSlot) and the rest from the handle, which has one shape for every class (3rs/reports/mixed.md).
 */
export function worldOfDraw( o ) {

	const h = o[ kSlot ];
	if ( h === undefined ) return o.matrixWorld;
	const m = h.mw;
	if ( m === null ) return threesWorld( o, h );

	const f = h.f;

	if ( ( U8[ f + 1 ] & X_W ) === 0 ) {

		const v = U32[ ( f - 8 ) >>> 2 ];
		if ( v !== h.wv ) {

			if ( h.wv === - 1 && hasOwn.call( o, 'matrixWorld' ) && ownFields( o ) === false ) return o.matrixWorld; // read before any update
			out16( m.elements, h.x + XF_WORLD ); h.wv = v;

		}

	}

	return m;

}

/** The object whose matrixWorld a renderer is reading right now (worldRead): the accessor then does not hand the matrix out. */
export let READING = null;

/** Object3D.prototype.matrixWorld, asked by worldRead: ends the quiet read before anything else runs. */
export function readQuietly( o ) { READING = null; return _name ? o[ kMatrixWorld ] : worldOfDraw( o ); }

/**
 * o.matrixWorld for the code of WebGPURenderer, which reads it and does not keep it: by the public name, as three does, so
 * that an accessor of the user's own, a Proxy, a stock object and a matrix of the user's all answer as in r187, but without
 * handing the matrix out (the same way kids.js reads `children`). The numbers are those of this moment: whoever keeps the
 * Matrix4 across user code asks liveWorld() before reading it again.
 */
export function worldRead( o ) {

	READING = o;
	const m = o.matrixWorld; // if this throws, only `o` stays quiet, until the next read
	READING = null;
	return m;

}

let _name = false; // the reader wants to know which matrix it is, not its numbers

/**
 * Is `o.matrixWorld`, asked by its public name as in worldRead, the seam's matrix of the handle `h` = o[ kSlot ], with the numbers of the slab? In nobody
 * else's hands it may be behind them: then it is as good as they are. One that the application has read ( most do, of most objects ) may have been written
 * since: its sixteen numbers are compared, which costs a small part of what three does for a draw. Switch: 'record-held'.
 */
export function worldIsSlabs( o, h ) {

	const own = h.mw;
	if ( own === null ) return false;
	READING = o; _name = true;
	let m = null;
	try { m = o.matrixWorld; } finally { READING = null; _name = false; }
	return m === own && ( ( U8[ h.f + 1 ] & X_W ) === 0 || ( organOff( 'record-held' ) === false && worldHeld( m.elements, h.x + XF_WORLD ) ) ); // ( a Proxy may ask the object itself: handed out )

}

/** Has somebody who holds the seam's matrix of `h` written it, and the slab does not know yet? */
export function worldWritten( h ) { return ( U8[ h.f + 1 ] & X_W ) !== 0 && h.mw !== null && worldHeld( h.mw.elements, h.x + XF_WORLD ) === false; }

/** Is the seam's matrix of `h` in place, with the numbers of the slab? */
export function worldUnwritten( h ) { return h.mw !== null && worldHeld( h.mw.elements, h.x + XF_WORLD ); }

function worldHeld( e, b ) {

	return e[ 12 ] === F64[ b + 12 ] && e[ 13 ] === F64[ b + 13 ] && e[ 14 ] === F64[ b + 14 ] && e[ 0 ] === F64[ b ] && e[ 1 ] === F64[ b + 1 ] && e[ 2 ] === F64[ b + 2 ] &&
		e[ 3 ] === F64[ b + 3 ] && e[ 4 ] === F64[ b + 4 ] && e[ 5 ] === F64[ b + 5 ] && e[ 6 ] === F64[ b + 6 ] && e[ 7 ] === F64[ b + 7 ] && e[ 8 ] === F64[ b + 8 ] &&
		e[ 9 ] === F64[ b + 9 ] && e[ 10 ] === F64[ b + 10 ] && e[ 11 ] === F64[ b + 11 ] && e[ 15 ] === F64[ b + 15 ];

}

/** Where a uniform that shows an object's own world matrix keeps the object's handle. */
export const kLive = Symbol( '3rs_live' );

/** What liveWorld() needs to know of `m` = worldRead( o ): null if the matrix is not the seam's, and so is always current. */
export function liveHandle( o, m ) {

	const h = o[ kSlot ];
	if ( h === undefined || h.mw === null ) return null;
	if ( h.mw === m ) return h;
	void o.matrixWorld; // somebody's own answer (a deep Proxy's, of the seam's matrix): handed out, and so kept current by the seam
	return null;

}

/** `m`, with the numbers its object has now: in stock it is the object's matrix, and a callback may have moved the object since. */
export function liveWorld( h, m ) {

	if ( h.mw === m && ( U8[ h.f + 1 ] & X_W ) === 0 ) {

		const v = U32[ ( h.f - 8 ) >>> 2 ];
		if ( v !== h.wv ) { out16( m.elements, h.x + XF_WORLD ); h.wv = v; }

	}

	return m;

}

/**
 * A number for the contents of `m` = worldRead( o ), just read: the same number again, for the same object, means the same
 * 16 elements. - 1: nothing is known (user code holds the matrix, or it is not the seam's).
 */
export function worldStamp( o, m ) {

	const h = o[ kSlot ];
	return h !== undefined && h.mw === m && ( U8[ h.f + 1 ] & X_W ) === 0 ? h.wv : - 1;

}

export function localOf( o ) {

	const m = o[ kMatrix ];
	if ( m === undefined ) return o.matrix;

	if ( o[ kForeign ] === false ) {

		const h = o[ kSlot ];
		if ( ( U8[ h.f + 1 ] & X_L ) === 0 ) out16( m.elements, h.x + XF_LOCAL );

	}

	return m;

}

// ---- tree update ----------------------------------------------------------------------------

let topoVersion = 1;
let allOrders = 1; // an order cache is current if its .version equals this; 0 marks one cache stale
let orderStamp = 0;
let epoch = 1; // bumped whenever ANY was found set: "something changed since"

/** Every cached order everywhere is rebuilt at its next use. Prefer treeChanged( o ). */
export function bumpTopology() { topoVersion ++; allOrders ++; }

// A class gets another updateMatrixWorld for a while ( an application's render: its own matrices are ready, so for its length nothing is to be updated ) and then
// its own again. Which children are driven from JS depends on that, the order itself does not: an order notes the methods it was built with, and is good
// for a matrix pass while they are the same. `methods`: 0 as long as every class has those it had before its first change. Switch: 'method-swaps'.
let methods = 0, _methodsNext = 0, _away = 0;
const _firstMethods = new WeakMap(); // class prototype -> name -> the method it had

/** `proto[ name ]` was `was` and is `now`. False: the caller has every order made again. */
export function methodSwapped( proto, name, was, now ) {

	let first = _firstMethods.get( proto );
	if ( first === undefined ) _firstMethods.set( proto, first = new Map() );
	if ( first.has( name ) === false ) first.set( name, was );
	const own = first.get( name );
	_away += ( now === own ? 0 : 1 ) - ( was === own ? 0 : 1 );
	topoVersion ++;
	methods = _away === 0 ? 0 : ++ _methodsNext;
	return organOff( 'method-swaps' ) === false;

}

/** Changes whenever any object anywhere is added, removed, given a pivot or a replaced matrix. */
export function topologyVersion() { return topoVersion; }

/**
 * Something about the tree at `o` changed (a child added or removed, a pivot, a replaced matrix or method):
 * only the cached orders that can contain `o`, those of `o` and of its ancestors, are rebuilt at their next use.
 */
export function treeChanged( o ) {

	topoVersion ++;
	let n = 0;

	for ( let a = o; a !== null && a !== undefined; a = a.parent ) {

		const c = a[ kOrder ];
		if ( c !== undefined && c.version !== 0 ) lapse( c );
		if ( asides !== null ) for ( const r of asidesOf( a ) ) r.c.version = 0;
		if ( _kept === true && a[ kKept ] !== undefined ) dropKept( a );
		if ( ++ n > 64 ) { allOrders ++; return; } // very deep: rebuild them all instead

	}

}

// Objects whose parent, set by hand, is the object itself or something below it. Three then multiplies the object by a
// matrix that depends on its own last result, so it moves on with every pass although nobody touches it.
let _loops = null;

/** `o.parent` was set by hand. */
export function noteLoop( o ) {

	let n = 0, a = o[ kParent ];
	while ( a !== null && a !== undefined && a !== o && ++ n < 1000 ) a = a.parent;
	if ( a === o ) ( _loops ??= new WeakSet() ).add( o ); else if ( _loops !== null ) _loops.delete( o );

}

// An order that is not rebuilt would hold what was removed from the tree for as long as its root lives. Once the code
// that changed the tree has returned (never inside a render or a pass, whose arrays these are), the orders nothing has
// rebuilt let go of their objects, and a visibility cache that no render has renewed of its own (cull.js lapse).
let _lapsed = [];

function lapse( c ) { c.version = 0; if ( _lapsed.push( c ) === 1 ) queueMicrotask( dropLapsed ); }

function dropLapsed() {

	const a = _lapsed;
	_lapsed = [];

	for ( let j = 0; j < a.length; j ++ ) {

		const c = a[ j ];
		if ( c.version !== allOrders ) { c.version = 0; c.objs.length = 0; c.barriers = null; c.kids = kidList(); c.prev = null; }
		if ( c.lapse !== null ) c.lapse( c );

	}

}

// ---- a children array replaced and put back -----------------------------------------------------
// `scene.children = some; renderer.render( scene, camera ); scene.children = all;`, as an app does it that draws a part of its
// scene for an effect, several times a frame: both orders would be made again each time. So the order of the array that goes
// is set aside, and taken back with it. Meanwhile it hears of every change of its tree as the current one does (treeChanged,
// holdKids, listExposed: an object it lists has the root above it, whether the array of the moment names it or not), and
// kidsMoved looks at its arrays when it is used again. Only what is swapped back before the code that did it returns is
// found again: a list that stays would else keep the objects of the old one. Switch: __3RS.off with 'asides'.
//   asides   null (as a rule: one test is all that others pay), or for each root, by its slot, its orders set aside: { arr, c }
let asides = null;
const NONE = [];
const ASIDES_MAX = 4; // for a root
const ASIDE_MIN = CFG.alwaysWasm === true || CFG.smallScenes === true ? 1 : 64; // of fewer objects an order is as quickly made
const _raw = new WeakSet(); // the records: not what a deep Proxy makes of one (Vue's reactive state), which would then be kept in its place
export const asideStats = { kept: 0, back: 0, evicted: 0, borrowed: 0 };

function asidesOf( o ) { const l = asides.get( o[ kI ] ); return l === undefined ? NONE : l; }

/** `o.children` was `was`, and is `now`. */
export function kidsReplaced( o, was, now ) {

	const c = o[ kOrder ];
	// no order yet; a pass or a walk is under way, which goes on with its record (buildOrder, holdKids); not its own slot (lent)
	if ( c === undefined || pass.depth > 0 || inUse( c ) || _raw.has( c ) === false || hasOwn.call( o, kI ) === false || organOff( 'asides' ) ) { treeChanged( o ); return; }

	const i = o[ kI ], l = asides !== null ? asidesOf( o ) : NONE, j = l.findIndex( r => r.arr === now );
	const keep = c.version === allOrders && c.odd === false && c.count >= ASIDE_MIN;
	const own = keep === true && c.partial === true && c.short === false; // objects lent to `o`
	if ( own === true ) keepBorrowed( o, c );
	let back = null;

	if ( j !== - 1 ) { const r = l.splice( j, 1 )[ 0 ]; if ( r.c.version === allOrders ) back = r.c; else letGo( r.c ); }
	if ( back === null ) { back = backBorrowed( o, now ); if ( back === c ) return; }

	if ( own === true ) asideStats.borrowed ++; else if ( keep === true ) {

		if ( asides === null ) { asides = new Map(); queueMicrotask( dropAsides ); }
		if ( l === NONE ) asides.set( i, [ { arr: was, c } ] ); else {

			if ( l.length === ASIDES_MAX ) { // the one that is quickest made again

				let k = 0;
				for ( let q = 1; q < l.length; q ++ ) if ( cost( l[ q ].c ) < cost( l[ k ].c ) ) k = q;
				letGo( l.splice( k, 1 )[ 0 ].c );
				asideStats.evicted ++;

			}

			l.push( { arr: was, c } );

		}

		asideStats.kept ++;

	} else if ( c.version !== 0 ) lapse( c );

	// what was made of it holds (the stamp is its own again), but for the matrices: other passes may have been through its objects
	if ( back !== null ) { o[ kOrder ] = back; back.quietEpoch = - 1; asideStats.back ++; } else if ( keep === true ) { o[ kOrder ] = record( null ); o[ kOrder ].fresh = true; }
	treeChanged( o.parent ); // those above have both lists in one order

}

// The same with another array each time: `scene.children = lights.concat( some )`, every frame. An order with objects lent to its root is kept by the root for
// the next array that names the same ones ( `names`, in the same sequence ). It holds no object that the tree of the root does not: a change of that tree that
// reaches the root lets go of it ( treeChanged ). `asides` are for the one array, and end with the code that runs.
const kKept = Symbol( '3rs_keptOrders' );

let _kept = false; // has any root some?

function keepBorrowed( o, c ) {

	const l = o[ kKept ] || ( o[ kKept ] = [] ), e = c.kids.i.indexOf( o[ kI ] );
	_kept = true;
	if ( e === - 1 || l.some( r => r.c === c ) ) return;
	if ( l.length === ASIDES_MAX ) { const { c } = l.shift(); if ( inUse( c ) ) c.version = 0; else letGo( c ); }
	l.push( { names: c.kids.snap[ e ], c } ); // ( not the array as it is now: that may have been edited since )

}

function backBorrowed( o, now ) {

	const l = o[ kKept ];
	if ( l === undefined || Array.isArray( now ) === false ) return null;
	const j = l.findIndex( r => r.c.version === allOrders && inUse( r.c ) === false && sameKids( now, r.names ) );
	if ( j === - 1 ) return null;
	const r = l.splice( j, 1 )[ 0 ], e = r.c.kids.i.indexOf( o[ kI ] );
	if ( e === - 1 ) { letGo( r.c ); return null; }
	l.push( r ); // the last is the youngest
	r.c.kids.arr[ e ] = now;
	return r.c;

}

function dropKept( o ) { for ( const { c } of o[ kKept ] ) if ( c !== o[ kOrder ] ) { if ( inUse( c ) ) c.version = 0; else letGo( c ); } o[ kKept ] = undefined; }

function inUse( c ) { for ( let p = c; p !== null; p = p.prev ) if ( p.busy !== 0 ) return true; return false; }
function cost( c ) { return c.version === allOrders ? c.count : 0; }

// an order that will not be used again: it holds no object and no memory
function letGo( c ) {

	c.version = 0; c.objs.length = 0; c.barriers = null; c.kids = kidList(); c.ex = c.late = null; c.prev = null;
	if ( c.lapse !== null ) c.lapse( c );
	if ( c.seg.ptr !== 0 ) { free( c.seg.ptr ); c.seg.ptr = 0; c.seg.cap = 0; }

}

function dropAsides() {

	const a = asides;
	asides = null;
	for ( const l of a.values() ) for ( const r of l ) letGo( r.c );

}

// order block: (slot, end, parent position) x count. See seam_update in 3rs/kernel/src/lib.rs.
const OUT_U = wasmBroken ? 0 : _map.outU >>> 2;
const segRegistry = new FinalizationRegistry( seg => free( seg.ptr ) );

let _scratch = new Uint32Array( 3 << 11 );
let _n = 0, _barriers = null, _bat = null, _bend = null, _bup = null, _ex = null, _objs = null, _partial = false, _kids = null, _odd = false, _short = false;
let _base3D = null;
let _baseUMW, _baseUWM, _baseUM; // Object3D.prototype.updateMatrixWorld / updateWorldMatrix: a node that overrides either is driven from JS

/** Called once by Object3D.js. */
export function registerObject3D( proto, base ) { _base3D = base; _baseUMW = proto.updateMatrixWorld; _baseUWM = proto.updateWorldMatrix; _baseUM = proto.updateMatrix; }

// The update methods of three's own classes that add something to Object3D's (Camera, SkinnedMesh): they write no other
// object's matrix. Known by the function: a subclass of the user's, or a method of one object, has another.
const kThrees = Symbol( '3rs_threesUpdate' );
export function markThreesUpdate( fn ) { fn[ kThrees ] = true; }

function threesOwn( o ) {

	const a = o.updateMatrixWorld, b = o.updateWorldMatrix;
	return o[ kForeign ] === false && ( a === _baseUMW || a[ kThrees ] === true ) && ( b === _baseUWM || b[ kThrees ] === true ) && o.updateMatrix === _baseUM;

}

// Counts the places in a tree pass where code that is not three's may have run: a JS-driven child that is not threesOwn(),
// the loops of three's own JS (whose children nobody has looked at), a matrix with methods of the user's.
let _ran = 0;
export function mayRunUser() { _ran ++; }

const _M = /*@__PURE__*/ ( () => { const { copy, invert, compose } = Matrix4.prototype; return { copy, invert, compose }; } )();

/** The matrix those methods write ( bindMatrixInverse, matrixWorldInverse ): it may be one of the user's, with its own methods. */
export function inverseOf( m ) {

	if ( m.copy !== _M.copy || m.invert !== _M.invert || m.compose !== _M.compose ) _ran ++;
	return m;

}

function enter( o, parentPos ) {

	const k = _n ++, h = o[ kSlot ];
	if ( h.t !== null ) settleTRS( h );
	if ( 3 * k + 2 >= _scratch.length ) { const s = new Uint32Array( _scratch.length * 2 ); s.set( _scratch ); _scratch = s; }
	_scratch[ 3 * k ] = o[ kI ];
	_scratch[ 3 * k + 2 ] = parentPos;
	_objs[ k ] = o;
	return k;

}

/**
 * Is `o`'s transform still in the slab? Object.defineProperty( o, 'position', { value: v } ) (quaternion, scale) is how user code
 * shares a vector between objects. Such an object goes foreign: three's code composes it from what is there. Looked at where a
 * single object is updated, in the first order of a tree, and when an object is new in it (three loads more per object: not
 * per pass, not per rebuild). Replaced later than that, it is not noticed (3rs/TEST-DEVIATIONS.md).
 * With `attached` (new in an order), or as long as nothing has reached the object, its class fields are looked at too.
 */
export function ownsTransform( o, attached ) {

	const h = o[ kSlot ], t = h.t;
	if ( ( attached === true || t !== null ) && ownFields( o ) === false ) return false;
	if ( o.position[ kH ] === h && o.quaternion[ kH ] === h && o.scale[ kH ] === h &&
		( t === null || t.p === null || ( Object.isFrozen( t.p ) || Object.isFrozen( t.q ) || Object.isFrozen( t.s ) ) === false ) ) return true;
	goForeign( o );
	return false;

}

const hasOwn = Object.prototype.hasOwnProperty;

/**
 * `class Rock extends Mesh { matrixAutoUpdate = false }`: a class field (TypeScript and the build tools emit them) does not
 * assign, it defines a data property on the object, over the accessor of the same name. Such a property is taken off again and
 * its value given to the accessor (`o[ name ] = value`), after which the object is like any other. False if that cannot be
 * done exactly: it is an accessor itself, read-only, fixed, or a class of the user's has put something else in between.
 * `key` is the symbol the accessor keeps its value under, if it has one: how it is told from another.
 */
export function adoptField( o, name, key ) {

	const d = Object.getOwnPropertyDescriptor( o, name );
	if ( d === undefined || d.writable !== true || d.configurable !== true ) return false;
	let p = Object.getPrototypeOf( o ), q;
	while ( p !== null && ( q = Object.getOwnPropertyDescriptor( p, name ) ) === undefined ) p = Object.getPrototypeOf( p );
	if ( p === null || q.get === undefined || q.set === undefined ) return false;
	if ( key === undefined ? p !== _base3D : q.get.call( o ) !== o[ key ] ) return false;
	if ( Reflect.deleteProperty( o, name ) === false ) return false;
	o[ name ] = d.value;
	return true;

}

// A class of the user's may also answer one of the names itself (`get matrixAutoUpdate() { return ! this.asleep; }`).
const FIELDS = [ 'matrixAutoUpdate', 'matrixWorldAutoUpdate', 'matrixWorldNeedsUpdate', 'pivot', 'matrix', 'matrixWorld' ];
const plainClass = new WeakMap();

function checkClass( proto ) {

	let ok = true;
	for ( let p = proto; p !== null && p !== _base3D; p = Object.getPrototypeOf( p ) ) for ( const name of FIELDS ) if ( hasOwn.call( p, name ) ) ok = false;
	plainClass.set( proto, ok );
	return ok;

}

// The fields the matrix kernel goes by. False: `o` is three's own code's from now on, which reads the public properties.
function ownFields( o ) {

	if ( hasOwn.call( o, kI ) === false && lent( o ) ) return false; // Object.create( mesh, { ... } ): its fields are not the mesh's
	const proto = Object.getPrototypeOf( o ), ok = plainClass.get( proto );
	if ( ( ok === undefined ? checkClass( proto ) : ok ) === false ||
		( hasOwn.call( o, 'matrixAutoUpdate' ) && ( typeof o.matrixAutoUpdate !== 'boolean' || adoptField( o, 'matrixAutoUpdate' ) === false ) ) ||
		( hasOwn.call( o, 'matrixWorldAutoUpdate' ) && ( typeof o.matrixWorldAutoUpdate !== 'boolean' || adoptField( o, 'matrixWorldAutoUpdate' ) === false ) ) ||
		( hasOwn.call( o, 'matrixWorldNeedsUpdate' ) && ( typeof o.matrixWorldNeedsUpdate !== 'boolean' || adoptField( o, 'matrixWorldNeedsUpdate' ) === false ) ) ||
		( hasOwn.call( o, 'pivot' ) && adoptField( o, 'pivot' ) === false ) ||
		( hasOwn.call( o, 'matrix' ) && adoptField( o, 'matrix' ) === false ) || // the setter: goes foreign, with the user's Matrix4
		( hasOwn.call( o, 'matrixWorld' ) && adoptField( o, 'matrixWorld' ) === false ) ) { if ( o[ kForeign ] !== true ) goForeign( o ); }

	// (kids.js; what cannot be given back is followed there, more slowly)
	if ( hasOwn.call( o, 'children' ) ) adoptField( o, 'children', kChildren );
	if ( hasOwn.call( o, 'parent' ) ) adoptField( o, 'parent', kParent );

	return o[ kForeign ] === false;

}

/** The same for an object born before the kernel arrived, the first time three's own code updates it (h.wv, unused until then, says so). */
export function pendingFields( o ) {

	const h = o[ kSlot ];
	if ( h.wv === - 1 ) { h.wv = 0; ownFields( o ); }

}

/** For code that reads or writes the matrices of `o` outside an update: are they class fields of the user's, not looked at yet? */
export function matrixFields( o ) {

	if ( o[ kSlot ] === undefined ) return;

	while ( hasOwn.call( o, kI ) === false ) { // Object.create( mesh ): matrices of its own, or those of the mesh, which it inherits

		if ( ( hasOwn.call( o, 'matrix' ) || hasOwn.call( o, 'matrixWorld' ) ) && lent( o ) ) return;
		o = Object.getPrototypeOf( o );

	}

	if ( o[ kForeign ] !== true && ( hasOwn.call( o, 'matrix' ) || hasOwn.call( o, 'matrixWorld' ) ) ) ownFields( o );

}

/** The same for the parent of an object that is updated alone: once ( h.wv = - 2: looked at, its world never read; a version is >= 0 ). */
export function parentFields( o ) {

	const h = o[ kSlot ];
	if ( h !== undefined && h.wv === - 1 && o[ kForeign ] === false ) { h.wv = - 2; matrixFields( o ); }

}

// `child.matrixWorld = parent.matrixWorld`: the update of one object writes over the other's world, and what three updates after
// that is placed by it. So the object the matrix was born with goes to three's own code too. Which one that is comes out where
// an order is made: it has handed its matrix out. (Undone later, it stays there: as in stock, only slower.)
let _shared = null;

/** `o.matrixWorld = v`. Its tree is ordered again; an owner elsewhere is not in the way of what is updated after `o`. */
export function shareWorld( o, v ) {

	if ( v === null || typeof v !== 'object' || ( _shared !== null && _shared.has( v ) ) ) return; // ( InstancedMesh.raycast assigns the same one at every call )
	( _shared || ( _shared = new WeakSet() ) ).add( v );
	treeChanged( o );

}

// `o.matrix = other.matrixWorld`, as three's light helpers do it: harmless, and the other stays with the kernel, as long as
// o.matrixAutoUpdate is false. If it is not, the update of `o` writes over the other's world in the same way.
let _given = null, _again = false;

/** `v` is assigned as the matrix of some object. */
export function giveMatrix( v ) { if ( v !== null && typeof v === 'object' ) ( _given || ( _given = new WeakSet() ) ).add( v ); }

function checkGiven( o ) {

	if ( o[ kForeign ] !== true || ( U8[ o[ kF ] ] & F_AUTO ) === 0 || _given.has( o[ kMatrix ] ) === false || ( _shared !== null && _shared.has( o[ kMatrix ] ) ) ) return;
	( _shared || ( _shared = new WeakSet() ) ).add( o[ kMatrix ] );
	_again = true; // the owner may be listed already

}

function checkShared( o ) {

	if ( o[ kForeign ] === false && ( U8[ o[ kF ] + 1 ] & X_W ) !== 0 && _shared.has( o[ kMatrixWorld ] ) ) goForeign( o );

}

// a child of `o` that a tree pass drives from JS instead of computing it
function isBarrier( child, o ) {

	// null or undefined in the array: three would call it and throw there; so does the pass, at the same point
	// ( kParent: a class field `parent` over the accessor leaves it at null, so such an object is always driven from JS )
	return child === null || child === undefined || child[ kForeign ] !== false || child[ kPivot ] !== null || child[ kParent ] !== o || child.updateMatrixWorld !== _baseUMW || child.updateWorldMatrix !== _baseUWM || child.updateMatrix !== _baseUM;

}

// isNew: no order has listed `o` here before, so its transform is looked at, and that of everything below it
function walk( o, parentPos, isNew ) {

	const k = enter( o, parentPos ), i = o[ kI ];
	const xb = U8[ o[ kF ] + 1 ];
	if ( xb !== 0 ) { const h = o[ kSlot ]; if ( ( xb & X_W ) !== 0 ) listMirror( _ex, o, h, true, k ); if ( ( xb & X_L ) !== 0 ) listMirror( _ex, o, h, false, k ); }

	const children = kidsOf( o );
	if ( ( xb & X_C ) !== 0 || children !== o[ kChildren ] ) listKids( _kids, o, children, k );

	for ( let c = 0, l = children.length; c < l; c ++ ) {

		const child = children[ c ];
		if ( child === null || child === undefined ) { _barriers.push( child ); _bat.push( _n ); _bup.push( k, c ); _bend.push( _n ); _partial = _short = true; continue; } // three calls it, and throws, at this point of the pass

		const fresh = isNew || ( child[ kForeign ] === false && ( child[ kSlot ].t !== null || I32[ ( child[ kF ] - 12 ) >>> 2 ] !== i ) );
		if ( fresh && child[ kForeign ] === false ) ownsTransform( child, true );
		if ( _shared !== null ) checkShared( child );
		if ( _given !== null && child[ kI ] !== undefined ) checkGiven( child );

		if ( isBarrier( child, o ) ) {

			// escape hatch ("barrier"): this subtree is driven from JS (stock object, replaced matrix, pivot,
			// overridden method, or a parent pointer that disagrees with the children list). It is called at
			// this point of the traversal, as in stock, and its own call re-enters the kernel below it. Its
			// positions are in the order for the other readers; the matrix pass steps over them.
			_barriers.push( child );
			_bat.push( _n ); _bup.push( k, c );
			if ( child[ kI ] !== undefined && child[ kParent ] === o ) walkListed( child, k, fresh );
			else { _partial = true; if ( k === 0 && borrowed( child, o, children ) ) walkListed( child, k, fresh ); else _short = true; }
			_bend.push( _n );

		} else {

			const pm = ( child[ kF ] - 12 ) >>> 2;
			if ( I32[ pm ] !== i ) { I32[ pm ] = i; U8[ child[ kF ] ] |= D_W; U8[ ANY ] = 1; } // new parent: world is stale
			walk( child, k, fresh );

		}

	}

	_scratch[ 3 * k + 1 ] = _n;

}

// `scene.children = lights.concat( some );`: objects that hang further down in the same tree, lent to the scene for one picture. Three draws what the array
// names, whoever the parent is. Such an object may be listed in the order of `root`, for the readers that draw ( `short` is false then, `partial` true ), if
// what changes below it is reported to `root`, which is above it, and if it is listed once: not itself twice, nor also below another that is listed. ( A light
// without children may come twice, as often as three would count it. ) Switch: 'borrowed'
let _listed = null;

function borrowed( child, root, children ) {

	if ( child[ kI ] === undefined || lent( child ) || organOff( 'borrowed' ) ) return false;

	if ( _listed === null ) {

		_listed = new Set( children );
		if ( _listed.size !== children.length ) { const seen = new Set(); for ( const o of children ) { if ( seen.has( o ) && aLight( o ) === false ) { _listed = NONE_LISTED; break; } seen.add( o ); } }

	}

	if ( _listed === NONE_LISTED ) return false;

	for ( let p = child[ kParent ], n = 0; p !== null && p !== undefined; p = p.parent ) {

		if ( p === root ) return true;
		if ( ++ n > 64 || ( _listed.has( p ) && aLight( child ) === false ) ) return false;

	}

	return false;

}

const NONE_LISTED = new Set();
function aLight( o ) { return o !== null && o !== undefined && o.isLight === true && kidsOf( o ).length === 0; }

// below a barrier: listed, nothing else
function walkListed( o, parentPos, isNew ) {

	const k = enter( o, parentPos );
	const children = kidsOf( o );
	if ( ( U8[ o[ kF ] + 1 ] & X_C ) !== 0 || children !== o[ kChildren ] ) listKids( _kids, o, children, k );

	for ( let c = 0, l = children.length; c < l; c ++ ) {

		const child = children[ c ];
		if ( child !== null && child !== undefined && child[ kI ] !== undefined && child[ kParent ] === o ) { const fresh = isNew || child[ kSlot ].t !== null; if ( fresh && child[ kForeign ] === false ) ownsTransform( child, true ); if ( _given !== null ) checkGiven( child ); walkListed( child, k, fresh ); } else _partial = _short = true;

	}

	_scratch[ 3 * k + 1 ] = _n;

}

// ---- children arrays user code holds ------------------------------------------------------------
// add(), remove() and the setters report what they do (treeChanged). An array that user code has read (object.children,
// kids.js) can be edited in place without a word: an order therefore keeps a copy of each such array in its tree and
// compares the elements, by identity, before it is used. An array nobody has read costs nothing.
//   i, arr, snap, pos   the object's slot, its array, a copy of that, the object's position in the order (- 1: read since the build)
//   late                how many of them were read since the build
//   next, open, ci, cp  a pass with JS-driven children: the next entry to begin, those begun and not finished, and for
//                       each entry the child to look at next and that child's position (kidsHold); run counts such passes
// An object held in a deep Proxy (Vue's reactive state) gives a proxy of its array, whose elements are proxies: array and copy
// are taken by the same road, so they agree; objects are told apart by slot, orders by stamp, never by identity.

function kidList() { return { made: ++ _lists, i: [], arr: [], snap: [], pos: [], late: 0, run: 0, next: 0, open: [], ci: [], cp: [] }; }
const NO_KIDS = [];

function listKids( list, o, children, pos ) {

	if ( list === _kids && children !== o[ kChildren ] ) { // a proxy, or a class field or getter over the accessor: what that gives next is not reported

		for ( let p = o; p !== null && p !== _base3D; p = Object.getPrototypeOf( p ) ) if ( Object.prototype.hasOwnProperty.call( p, 'children' ) ) { _odd = true; break; }

	}

	list.i.push( o[ kI ] ); list.arr.push( children ); list.snap.push( copyKids( children ) ); list.pos.push( pos );
	if ( pos === - 1 ) list.late ++;

}

function copyKids( a ) {

	if ( a === null || a === undefined || a.length === 0 ) return NO_KIDS; // (three throws where it reads the length: so does the walk)
	return Array.isArray( a ) ? a.slice() : Array.from( a );

}

/** `object.children` was read, or is about to be replaced: user code holds the array from now on. */
export function holdKids( o ) {

	const f = o[ kF ];
	if ( f === undefined || ( U8[ f + 1 ] & X_C ) !== 0 ) return;
	U8[ f + 1 ] |= X_C;
	if ( ex === null ) return; // no order yet
	const children = o[ kChildren ];
	let n = 0;

	for ( let a = o; a !== null && a !== undefined; a = a.parent ) {

		for ( let c = a[ kOrder ]; c !== undefined && c !== null; c = c.prev ) if ( c.version === allOrders || c.busy !== 0 ) listKids( c.kids, o, children, - 1 );
		if ( asides !== null ) for ( const r of asidesOf( a ) ) if ( r.c.version === allOrders ) listKids( r.c.kids, o, children, - 1 );
		if ( _kept === true && a[ kKept ] !== undefined ) for ( const r of a[ kKept ] ) if ( r.c !== a[ kOrder ] && r.c.version === allOrders ) listKids( r.c.kids, o, children, - 1 );
		if ( ++ n > 64 ) { allOrders ++; return; }

	}

}

// has user code edited an array of this order in place?
function kidsMoved( c ) {

	const { arr, snap } = c.kids;

	for ( let j = 0, n = arr.length; j < n; j ++ ) {

		if ( sameKids( arr[ j ], snap[ j ] ) === false ) { topoVersion ++; c.version = 0; return true; }

	}

	return c.odd;

}

function sameKids( a, b ) {

	const l = b.length;
	if ( a.length !== l ) return false;
	for ( let i = 0; i < l; i ++ ) if ( a[ i ] !== b[ i ] ) return false;
	return true;

}

// In a pass with JS-driven children, before the kernel range [ from, to ) and the JS-driven child b at `to` (b past the last:
// the end): do the held arrays still name what the order has there? Looks at each element once per pass, when the pass gets to it, as three's loops do. A
// loop that has begun goes by the length the array had then: an element that is gone differs, one added at the end does not count.
function kidsHold( c, from, to, b ) {

	const { arr, snap, pos, open, ci, cp } = c.kids, objs = c.objs, at = c.ptr >>> 2;
	const last = b === c.bat.length, holder = last ? - 1 : c.bup[ 2 * b ], index = last ? 0 : c.bup[ 2 * b + 1 ]; // whose loop calls b, and at which element
	let ok = true;

	for ( let e = c.kids.next; e < pos.length && pos[ e ] < to; e = ++ c.kids.next ) {

		if ( pos[ e ] < from ) continue; // below a JS-driven child: that child's own pass looks at it
		if ( arr[ e ].length !== snap[ e ].length ) ok = false;
		ci[ e ] = 0; cp[ e ] = pos[ e ] + 1;
		open.push( e );

	}

	for ( let j = open.length - 1; j >= 0; j -- ) {

		const e = open[ j ], a = arr[ e ], s = snap[ e ], l = s.length, own = pos[ e ] === holder, end = U32[ at + 3 * pos[ e ] + 1 ];
		let i = ci[ e ], p = cp[ e ];

		// up to b, and not a step further: b's code may change what comes after it
		while ( i < l && ( own ? i <= index : p < to || last ) ) {

			if ( a[ i ] !== s[ i ] ) ok = false;
			if ( p < end && objs[ p ] === s[ i ] ) p = U32[ at + 3 * p + 1 ]; // (one that is not in the order takes no position)
			i ++;

		}

		ci[ e ] = i; cp[ e ] = p;
		if ( i >= l ) open.splice( j, 1 );

	}

	return ok;

}

/** The children array `node` had when the order was made (user code that ran since may have given it another). */
export function kidsThen( c, node ) {

	const j = c.kids.i.indexOf( node[ kI ] );
	if ( j !== - 1 ) return c.kids.arr[ j ];
	const l = pass.swapped !== null ? pass.swapped.get( node ) : undefined;
	if ( l !== undefined ) for ( const x of l ) if ( x.lists >= c.kids.made ) return x.was;
	return kidsOf( node );

}

// A pass or a traversal goes on with the arrays it began with. holdKids() reports one that is replaced meanwhile to the passes
// it finds by way of the parents, and user code may have cut that way first ( p.removeFromParent(); p.children = []; from inside a
// child's update ). So while one is under way ( pass.depth > 0 ) the array replaced is noted with its object too, once for each order
// made since: the first is the one that order had. When the outermost ends, or throws, the notes go. ( Counted in place, not by
// functions: every render does it. )
export const pass = { depth: 0, swapped: null };
let _lists = 0; // how many kidList() were made

export function swapKids( o ) {

	if ( pass.swapped === null ) pass.swapped = new Map();
	const l = pass.swapped.get( o );
	if ( l === undefined ) pass.swapped.set( o, [ { lists: _lists, was: o[ kChildren ] } ] ); else if ( l[ l.length - 1 ].lists !== _lists ) l.push( { lists: _lists, was: o[ kChildren ] } );

}

function record( prev ) {

	const c = { prev, kids: null, odd: false, version: 0, methods: 0, seen: 0, stamp: 0, ptr: 0, count: 0, covered: 0, objs: [], partial: false, short: false, seg: { ptr: 0, cap: 0 }, barriers: null, bat: null, bend: null, bup: null, bu: null, bq: null, ex: null, late: null, quietEpoch: - 1, quietForce: 0, rootPwv: 0, shadowFacts: 0, cache: null, lapse: null, fresh: false, busy: 0 };
	segRegistry.register( c, c.seg );
	_raw.add( c );
	return c;

}

function buildOrder( root, c ) {

	const isNew = c === undefined;

	if ( isNew || c.busy !== 0 ) { // busy: a pass is under way with it (a render inside an override), and goes on with what it has

		// a pass or a traversal that goes on with the old record has to hear of arrays user code gets hold of (holdKids)
		let prev = isNew ? null : c;
		for ( let p = c, n = 0; p !== null && p !== undefined; p = p.prev ) if ( ++ n === 8 ) p.prev = null;

		c = root[ kOrder ] = record( prev );
		if ( root[ kForeign ] === false ) ownsTransform( root, true );

	}

	// A getter or a Proxy of the user's may run in the walk, and update another tree: that build has these variables for
	// itself and gives them back. Whatever happens they are let go of: they hold the scene.
	const n0 = _n, b0 = _barriers, bat0 = _bat, bend0 = _bend, bup0 = _bup, ex0 = _ex, objs0 = _objs, p0 = _partial, k0 = _kids, d0 = _odd, h0 = _short, l0 = _listed, s0 = _scratch;
	if ( objs0 !== null ) _scratch = new Uint32Array( 3 << 11 );

	try {

		return buildInto( root, c, isNew );

	} finally {

		unquiet();
		_n = n0; _barriers = b0; _bat = bat0; _bend = bend0; _bup = bup0; _ex = ex0; _objs = objs0; _partial = p0; _kids = k0; _odd = d0; _short = h0; _listed = l0;
		if ( objs0 !== null ) _scratch = s0;

	}

}

function buildInto( root, c, isNew ) {

	_n = 0; _barriers = []; _bat = []; _bend = []; _bup = []; _ex = mirrorList(); _objs = c.objs; _partial = false; _kids = c.kids = kidList(); _odd = _again = _short = false; _listed = null;
	if ( _shared !== null ) checkShared( root );

	walk( root, 0, isNew );
	if ( _again === true ) return buildInto( root, c, true ); // once for each such matrix

	const count = _n, nb = _barriers.length;
	c.objs.length = count;
	let covered = count; // positions the kernel pass itself updates: all but the barrier subtrees
	for ( let j = 0; j < nb; j ++ ) covered -= _bend[ j ] - _bat[ j ];
	c.covered = covered;

	if ( c.seg.cap < 3 * count ) {

		if ( c.seg.ptr !== 0 ) { free( c.seg.ptr ); c.seg.ptr = 0; c.seg.cap = 0; }
		const cap = c.count === 0 ? 3 * count : Math.ceil( 3.75 * count );
		c.seg.ptr = malloc( 4 * cap ); c.seg.cap = cap;

	}

	U32.set( _scratch.subarray( 0, 3 * count ), c.seg.ptr >>> 2 );
	c.version = allOrders; c.methods = methods; c.stamp = ++ orderStamp; c.ptr = c.seg.ptr; c.count = count; c.partial = _partial; c.short = _short; c.odd = _odd;
	c.barriers = nb > 0 ? _barriers : null;
	c.bat = _bat; c.bend = _bend; c.bup = _bup; c.bu = nb > 0 ? new Uint32Array( nb ) : null; c.bq = _partial ? unlisted( _bat, _bend, _bup ) : null;
	c.ex = _ex; c.late = mirrorList(); // handed-out matrices of the objects in the order, and those handed out since it was built
	c.quietEpoch = - 1;
	return c;

}

// JS-driven children that have no position in the order (`parent` set by hand, a stock object). Whether three would force them
// says their parent: `at` is their place, but may be the end of its subtree, where the updated set has nothing to reach.
//   pos   positions of such parents, ascending      on   were they in the updated set?      of   per barrier: index in pos, - 1 if listed
function unlisted( bat, bend, bup ) {

	const set = new Set();
	for ( let j = 0; j < bat.length; j ++ ) if ( bat[ j ] === bend[ j ] ) set.add( bup[ 2 * j ] );
	if ( set.size === 0 ) return null;
	const pos = Uint32Array.from( set ).sort(), at = new Map();
	pos.forEach( ( q, i ) => at.set( q, i ) );
	return { pos, on: new Uint8Array( pos.length ), of: bat.map( ( a, j ) => a === bend[ j ] ? at.get( bup[ 2 * j ] ) : - 1 ), at };

}

/**
 * The shared traversal order of the tree at `root`: the one block the matrix update walks, for every organ
 * that visits the same nodes (rebuilt here if the tree changed). null for an object without a slot.
 *
 *   ptr      byte address of 3 u32 per position, in the order of Object3D.traverse(): slot, position one past the
 *            node's subtree, position of the parent (0 for the root). Read-only. The address changes only when
 *            `stamp` does; fetch slab.U32 where you read it.
 *   count    positions
 *   objs     the Object3D at each position
 *   partial  true if something below root is not in the order: an object without a slot (born with the matrix
 *            organ off), a non-Object3D child, or a child whose .parent is not the node listing it
 *   stamp    a number no other build of any order has: keep it next to whatever you derive from the order
 *
 * Do not hold on to the returned object's other fields. Every call looks for direct edits of the `children` arrays
 * user code has got hold of (kidsMoved): call it again where such code may have run. Code that goes on using a record
 * while user code runs keeps `busy` up meanwhile: an order built then is a new record.
 */
export function orderOf( root ) {

	if ( root[ kI ] === undefined || lent( root ) ) return null;
	const c = root[ kOrder ];
	return ( c === undefined || c.version !== allOrders || c.methods !== methods || VERIFY_TOPOLOGY || kidsMoved( c ) ) ? buildOrder( root, c ) : c;

}

/**
 * The same for a reader to whom it is all one which children are driven from JS ( `barriers`, `covered` ). `seen`, if not 0: nothing of the user's
 * has run since the last call with this number, so the arrays were looked at then ( the faces of a cube of shadows: project.js ).
 */
export function orderOfAny( root, seen = 0 ) {

	if ( root[ kI ] === undefined || lent( root ) ) return null;
	let c = root[ kOrder ];
	if ( c !== undefined && c.version === allOrders && seen !== 0 && c.seen === seen && c.odd === false && VERIFY_TOPOLOGY === false ) return c;
	if ( c === undefined || c.version !== allOrders || VERIFY_TOPOLOGY || kidsMoved( c ) ) c = buildOrder( root, c );
	c.seen = seen;
	return c;

}

/** Is `c`, a record orderOf() gave, still what it would give? For code that asks between two calls of user code. */
export function orderHolds( c ) { return c.version === allOrders && c.methods === methods && VERIFY_TOPOLOGY === false && kidsMoved( c ) === false; }

// ---- world-space bounding spheres: see world_sphere in 3rs/kernel/src/lib.rs ----------------------

let COL_SPHERE = null;

/**
 * Gives a slab-backed object a local bounding sphere (its geometry's, usually). From then on its world-space
 * sphere, Sphere.copy( local ).applyMatrix4( matrixWorld ) bit for bit, is kept per slot and recomputed only
 * after the object's world matrix changed. Call it again when the local sphere changes.
 */
export function setLocalSphere( o, x, y, z, r ) {

	if ( COL_SPHERE === null ) {

		const col = addColumn( 'sphere', Float64Array, 9 ); // local xyz r, world xyz r, u32 world version + u32 state
		_sphereCol = col.id;
		if ( ex !== null ) { slab.crossings ++; ex.seam_sphere_col( col.id ); }
		COL_SPHERE = col;

	}

	const p = COL_SPHERE.at( o[ kI ] );
	F64[ p ] = x; F64[ p + 1 ] = y; F64[ p + 2 ] = z; F64[ p + 3 ] = r;
	U32[ 2 * p + 17 ] = 1;

}

export function clearLocalSphere( o ) {

	if ( COL_SPHERE !== null ) U32[ 2 * COL_SPHERE.at( o[ kI ] ) + 17 ] = 0;

}

/**
 * Index into slab.F64 of the object's world-space sphere (center x, y, z, radius) for the world matrix the
 * slab holds now, or - 1 if it has no local sphere or its matrix was replaced (kForeign). One wasm call; Rust organs use kernel::world_sphere( slot ).
 */
export function worldSphereOf( o ) {

	if ( COL_SPHERE === null || o[ kForeign ] !== false ) return - 1; // a replaced matrix is not in the slab
	slab.crossings ++;
	const p = ex.seam_world_sphere( o[ kI ] ) >>> 0;
	return p === 0 ? - 1 : p / 8;

}

slab.orderOf = orderOf; slab.treeChanged = treeChanged;
slab.setLocalSphere = setLocalSphere; slab.clearLocalSphere = clearLocalSphere; slab.worldSphereOf = worldSphereOf;

function updateLeaf( o, h, f ) {

	if ( h.t !== null ) settleTRS( h );
	const xb = U8[ h.f + 1 ];
	// a root nobody touched: node() in the kernel would change nothing and answer with matrixAutoUpdate alone
	// (no parent to follow, no local or world written, nothing pending, not forced)
	if ( xb === 0 && f === 0 && ( U8[ h.f ] & ( F_NEEDS | D_TRS | D_LX | D_WX | D_W ) ) === 0 && I32[ ( h.f - 12 ) >>> 2 ] < 0 ) return U8[ h.f ] & F_AUTO;
	if ( xb !== 0 ) absorbOne( o, h, xb );
	slab.crossings ++;
	const r = ex.seam_update_one( h.i, f );
	if ( xb !== 0 ) refreshOne( o, h, xb );
	return r;

}

/**
 * updateMatrixWorld( force ) on `root` and everything below it, or, with viaUWM, the equivalent
 * updateWorldMatrix( false, true, force ). One wasm call plus one per JS-driven child reached, or none at all
 * if nothing was touched since the last time.
 */
export function updateTree( root, force, viaUWM ) {

	const rh = root[ kSlot ], rf = rh.f;
	const parent = root.parent;
	let ps = - 1, pw = 0;

	if ( parent !== null ) {

		const ph = parent[ kSlot ];
		ps = ph.i; pw = ( ph.f - 8 ) >>> 2;
		if ( ( U8[ ph.f + 1 ] & X_W ) !== 0 ) absorbWorld( parent, ph ); // user code may have written the parent's world

	}

	const pm = ( rf - 12 ) >>> 2;
	if ( I32[ pm ] !== ps ) { I32[ pm ] = ps; U8[ rf ] |= D_W; U8[ ANY ] = 1; } // new parent: world is stale
	if ( _loops !== null && _loops.has( root ) && root.matrixAutoUpdate ) { U8[ rf ] |= D_W; U8[ ANY ] = 1; }
	const f = force ? 1 : 0;
	const pwv = ps >= 0 ? U32[ pw ] : 0; // what this pass goes by: the parent may be below the root (set by hand) and move during it

	if ( kidsOf( root ).length === 0 ) {

		coverage.handled ++;
		// updateLeaf's quiet root, asked here first (a pass's quad, a scene without children: every render, so one function less)
		// rh.t is implied today: a transform is detached (or FRESH) only on an object no pass has reached, and such a slot still has
		// the D_W it was born with (grow's 'detached' case: dropping rh.t alone changes nothing). Kept so the guard stays updateLeaf's own.
		if ( rh.t !== null || U8[ rf + 1 ] !== 0 || f !== 0 || ( U8[ rf ] & ( F_NEEDS | D_TRS | D_LX | D_WX | D_W ) ) !== 0 || ps >= 0 ) updateLeaf( root, rh, f );
		if ( U8[ ANY ] !== 0 ) { U8[ ANY ] = 0; epoch ++; }
		return;

	}

	let c = root[ kOrder ];
	if ( c === undefined || c.version !== allOrders || c.methods !== methods || VERIFY_TOPOLOGY || kidsMoved( c ) || c.late.doubt === true || ( c.barriers !== null && ( c.late.m.length > 0 || c.kids.late > 0 ) ) ) {

		c = buildOrder( root, c );
		if ( root[ kForeign ] !== false ) { // it came out only now that the root is three's own code's

			// three's own method, not the root's: an override of the user's has called it, and is still running
			if ( viaUWM === true ) _baseUWM.call( root, false, true, force ); else _baseUMW.call( root, force );
			return;

		}

	}

	const count = c.count, p = c.seg.ptr;
	coverage.handled += c.covered;
	const exl = c.ex, late = c.late, barriers = c.barriers;
	const nex = exl.m.length;

	if ( barriers === null ) {

		const nlate = late.m.length;
		if ( nex > 0 ) absorbList( exl, 0, nex );
		if ( nlate > 0 ) absorbList( late, 0, nlate );
		if ( U8[ ANY ] !== 0 ) { U8[ ANY ] = 0; epoch ++; }

		if ( c.quietEpoch !== epoch || c.quietForce !== f || ( ps >= 0 && pwv !== c.rootPwv ) ) {

			slab.crossings ++;
			const st = ex.seam_update( p, 0, count, f, 0 );
			if ( ( st & 1 ) === 0 ) { c.quietEpoch = epoch; c.quietForce = f; c.rootPwv = pwv; } else c.quietEpoch = - 1;

		}

		if ( nex > 0 ) refreshList( exl, 0, nex );
		if ( nlate > 0 ) refreshList( late, 0, nlate );
		return;

	}

	// With JS-driven children the pass comes in pieces: kernel range, child, kernel range, ... Each piece
	// takes in what user code wrote just before it runs and hands its results out before the child is called.
	const busy = c.busy;
	pass.depth ++;

	try {

		if ( U8[ ANY ] !== 0 ) { U8[ ANY ] = 0; epoch ++; }
		let quiet = c.quietEpoch === epoch && c.quietForce === f && ( ps < 0 || pwv === c.rootPwv );
		const whole = ! quiet;
		const bat = c.bat, bend = c.bend, bu = c.bu, bq = c.bq, on = bq !== null ? ( bq.on = bq.on.slice() ) : null, epos = exl.pos, nb = barriers.length;
		const e1 = epoch;
		let from = 0, u = 0, st = 0, cur = 0, e0 = epoch, iq = 0;
		let above = null, aboveOf = - 1, aboveLate = 0; // the objects above a JS-driven child whose world matrix user code holds
		const kids = c.kids, nk = kids.i.length, run = ++ kids.run, stamp = c.stamp;
		if ( nk > 0 ) { kids.next = 0; kids.open.length = 0; kidsHold( c, 0, bat[ 0 ], 0 ); } // puts the cursors where the first child is reached

		for ( let j = 0; j <= nb; j ++ ) {

			const at = j < nb ? bat[ j ] : count;
			let end = cur;
			while ( end < nex && epos[ end ] < at ) end ++;
			if ( end > cur ) absorbList( exl, cur, end );
			if ( late.m.length > 0 ) absorbList( late, 0, late.m.length ); // handed out by a child's code during this pass

			if ( quiet === true && ( U8[ ANY ] !== 0 || epoch !== e0 ) ) {

				// something was touched since this traversal began: the rest of it has to look
				quiet = false; from = j > 0 ? bend[ j - 1 ] : 0; u = j > 0 ? bu[ j - 1 ] : 0;
				if ( U8[ ANY ] !== 0 ) { U8[ ANY ] = 0; epoch ++; }

			}

			if ( quiet === false ) {

				while ( bq !== null && iq < bq.pos.length && bq.pos[ iq ] < at ) { // stop right behind the parent of an unlisted one: only its own subtree reaches further

					const q = bq.pos[ iq ];

					if ( q >= from ) {

						slab.crossings ++;
						st |= ex.seam_update( p, from, q + 1, f, u );
						u = U32[ OUT_U ]; from = q + 1;
						on[ iq ] = u > q ? 1 : 0;

					}

					iq ++;

				}

				if ( at > from ) {

					slab.crossings ++;
					st |= ex.seam_update( p, from, at, f, u );
					u = U32[ OUT_U ];

				}

				if ( j < nb ) bu[ j ] = u;

			}

			if ( end > cur ) refreshList( exl, cur, end );
			if ( late.m.length > 0 ) refreshLate( c, j > 0 ? bend[ j - 1 ] : 0, at );

			cur = end;
			if ( j === nb ) break;

			// the JS-driven child, at the place stock's traversal reaches it
			// (its parent is in the updated set, so stock would pass force = true, exactly if the set reaches past here)
			const uj = bu[ j ], forced = bq !== null && bq.of[ j ] !== - 1 ? on[ bq.of[ j ] ] === 1 : at < uj;
			from = bend[ j ];
			e0 = epoch;
			c.busy ++;
			const ran = _ran, b = barriers[ j ];
			if ( b === null || b === undefined || threesOwn( b ) === false ) _ran ++;
			if ( viaUWM === true ) b.updateWorldMatrix( false, true, forced ); else b.updateMatrixWorld( forced );
			c.busy --;

			if ( _ran !== ran && ( nex > 0 || late.m.length > 0 ) ) {

				// (one handed out since is on the late list, or the order is out of date)
				const q = c.bup[ 2 * j ];
				if ( q !== aboveOf || late.m.length !== aboveLate || c.version !== allOrders ) { above = heldAbove( c, q ); aboveOf = q; aboveLate = late.m.length; }
				for ( let i = 0; i < above.length; i ++ ) absorbWorld( above[ i ], above[ i ][ kSlot ] );

			}

			bu[ j ] = uj; // (a pass over this same order inside that call writes its own)
			if ( on !== null ) bq.on = on;

			// its code changed the tree, or the arrays: the rest goes as three's own loops would go on (also where it got hold of
			// an array for the first time: once per array, the next pass knows it)
			if ( c.version !== allOrders || c.methods !== methods || root[ kOrder ].stamp !== stamp || c.odd === true || kids.i.length !== nk || kids.run !== run || ( nk > 0 && kidsHold( c, bend[ j ], j + 1 < nb ? bat[ j + 1 ] : count, j + 1 ) === false ) ) {

				c.quietEpoch = - 1;
				c.busy ++; // the record is read between calls that may run user code
				finishByHand( root, c, j, uj, viaUWM );
				c.busy --;
				return;

			}

		}

		// ( something changed while a child's code ran, perhaps behind the place it was at: the next pass has to look, even if
		// a nested pass has already taken the mark away )
		if ( whole === true && ( st & 1 ) === 0 && epoch === e1 && U8[ ANY ] === 0 ) {

			c.quietEpoch = epoch; c.quietForce = f;
			c.rootPwv = pwv;

		} else if ( quiet === false || epoch !== e1 || U8[ ANY ] !== 0 ) {

			c.quietEpoch = - 1;

		}

	} finally {

		c.busy = busy;
		if ( -- pass.depth === 0 ) pass.swapped = null;

	}

}

// A JS-driven child may have written the world matrix of an object above it ( q: its parent's position ), by whatever name it
// has the Matrix4. Those have had their turn, and three multiplies the children that still follow by what stands there now.
// Children of one parent come one after the other: heldAbove finds those handed out, once for them all.
function heldAbove( c, q ) {

	const held = [];

	for ( ; ; ) {

		const o = c.objs[ q ];
		if ( o[ kForeign ] === false && ( U8[ o[ kF ] + 1 ] & X_W ) !== 0 ) held.push( o );
		if ( q === 0 ) return held;
		q = U32[ ( c.ptr >>> 2 ) + 3 * q + 2 ];

	}

}

// A JS-driven child (barrier j) changed the tree in the middle of a pass: added, removed or replaced something, or gave an
// object its own method. The order no longer says what three would visit, so what is left of the pass is made with three's
// own loops, entered where they stand now: the children after j's object, then those after each ancestor up to the root,
// by index and with the length each array had when its loop began, as in stock (which throws where an array has shrunk).
function finishByHand( root, c, j, u, viaUWM ) {

	_ran ++;

	let q = c.bup[ 2 * j ], i = c.bup[ 2 * j + 1 ];

	for ( ; ; ) {

		const node = c.objs[ q ], children = kidsThen( c, node ), end = U32[ ( c.ptr >>> 2 ) + 3 * q + 1 ];
		const iq = c.bq !== null ? c.bq.at.get( q ) : undefined;
		const force = iq !== undefined ? c.bq.on[ iq ] === 1 : end <= u; // the updated set reaches the end of this node's subtree: the node is in it
		let l = 0;
		for ( let s = q + 1; s < end; s = U32[ ( c.ptr >>> 2 ) + 3 * s + 1 ] ) l ++;
		if ( c.partial === true ) for ( let b = 0; b < c.bat.length; b ++ ) if ( c.bup[ 2 * b ] === q && c.bat[ b ] === c.bend[ b ] ) l ++; // those not in the order

		for ( i ++; i < l; i ++ ) if ( viaUWM === true ) children[ i ].updateWorldMatrix( false, true, force ); else children[ i ].updateMatrixWorld( force );

		if ( node === root ) return;

		const p = U32[ ( c.ptr >>> 2 ) + 3 * q + 2 ];
		i = 0;
		for ( let s = p + 1; s !== q; s = U32[ ( c.ptr >>> 2 ) + 3 * s + 1 ] ) i ++;
		if ( c.partial === true ) for ( let b = 0; b < j; b ++ ) if ( c.bup[ 2 * b ] === p && c.bat[ b ] === c.bend[ b ] ) i ++;
		q = p;

	}

}

/** The node step of updateWorldMatrix() for a slab-backed object. Returns the `force` stock would pass on. */
export function updateOne( o, force ) {

	const h = o[ kSlot ], rf = h.f;
	const parent = o.parent;
	let ps = - 1;

	if ( parent !== null ) {

		const ph = parent[ kSlot ];
		ps = ph.i;
		if ( ( U8[ ph.f + 1 ] & X_W ) !== 0 ) absorbWorld( parent, ph );

	}

	const pm = ( rf - 12 ) >>> 2;
	if ( I32[ pm ] !== ps || ( _loops !== null && _loops.has( o ) && o.matrixAutoUpdate ) ) { I32[ pm ] = ps; U8[ rf ] |= D_W; }
	U8[ ANY ] = 1; // a single-node update can leave children behind their parent: no tree may call itself quiet
	coverage.handled ++;
	return ( updateLeaf( o, h, force ? 1 : 0 ) & 1 ) !== 0;

}

/** The wasm memory (also slab.memory). MEMORY.buffer changes when the memory grows: see slab.buffer. */
export { memory as MEMORY };
/** organ/cull's name for slab.alloc. */
export { heapAlloc as organAlloc };

// the real kernel's exports, null until it is installed (a live binding)
export { _kernelLive as _kernel };
