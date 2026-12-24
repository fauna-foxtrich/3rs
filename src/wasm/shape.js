// 3rs organ `shape`: 2D shape and curve tessellation (3rs/kernel/src/shape.rs).
//
// Phases, one wasm call each:
//   earcut            Earcut.triangulate / ShapeUtils.triangulateShape: one call per polygon
//   toShapes          ShapePath.toShapes hole/solid classification: one call per ShapePath
//   curve sampling    Curve.getPoints / getSpacedPoints / getLengths: one call per curve per request
//   path sampling     CurvePath.getPoints / getSpacedPoints: one call per path per request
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

import { slab, organOff } from './slab.js';
import { SHAPE_WASM } from './shape.wasm.js';
import { Vector2 } from '../math/Vector2.js';
import { Vector3 } from '../math/Vector3.js';
import { Curve, _3rs } from '../extras/core/Curve.js';
import { CurvePath } from '../extras/core/CurvePath.js';
import { Shape } from '../extras/core/Shape.js';
import { LineCurve } from '../extras/curves/LineCurve.js';
import { LineCurve3 } from '../extras/curves/LineCurve3.js';
import { QuadraticBezierCurve } from '../extras/curves/QuadraticBezierCurve.js';
import { QuadraticBezierCurve3 } from '../extras/curves/QuadraticBezierCurve3.js';
import { CubicBezierCurve } from '../extras/curves/CubicBezierCurve.js';
import { CubicBezierCurve3 } from '../extras/curves/CubicBezierCurve3.js';
import { SplineCurve } from '../extras/curves/SplineCurve.js';
import { CatmullRomCurve3 } from '../extras/curves/CatmullRomCurve3.js';
import { EllipseCurve } from '../extras/curves/EllipseCurve.js';

// Read when this module loads, inside pure-annotated expressions so that a bundle that never reaches the
// organ drops them (a bare read of globalThis.__3RS is a side effect to a bundler).
const ALWAYS = /*@__PURE__*/ ( () => ( globalThis.__3RS || {} ).alwaysWasm === true )();

// crossings: wasm calls made; stock: inputs handed back to three's JS; traps: kernel traps caught
export const shapeStats = { crossings: 0, stock: 0, traps: 0, resets: 0 };

/**
 * Escape-hatch coverage (3rs/gate/README.md): calls through a door (earcut, shape / extrude / tube buffers,
 * sub-path classification, curve sampling) that the kernel answered, and those handed back to stock (null),
 * including the size checks in front of the doors.
 */
export const coverage = { handled: 0, declined: 0 };
function declined() { coverage.declined ++; return null; }

export function shapeOn() {

	return slab.memory !== null && organOff( 'shape' ) === false;

}

// ---- scratch memory ----------------------------------------------------------------------------
// This organ's own wasm module (src/wasm/shape.wasm.js, 3rs/kernel/src/shape.rs), instantiated against the
// seam's memory the first time it is needed (slab.loadOrgan). Scratch is a stack allocator over
// blocks of the shared arena: one small block kept for the life of the page, larger ones taken with
// slab.mallocRaw as a call needs them and given back when it ends. Blocks never move, so an address
// stays valid until it is freed.

// A fetched module (async bundles) may still be on its way: door() then answers null before anything is done
// (slab.organReady), and three's own JS does that call. Should K() ever find no module all the same, it throws
// NO_MEMORY, and the door gives the call's scratch back and answers null, as when memory runs out.
let _k = null;
function K() {

	if ( _k !== null ) return _k;
	_k = slab.loadOrgan( 'shape', SHAPE_WASM );
	if ( _k === null ) throw NO_MEMORY;
	return _k;

}

// Whole-memory views. slab replaces them whenever the memory grows: they are re-read in every alloc(), and
// they follow slab.onGrow (registered with the first block), since user code this module runs between two
// alloc()s (a point's getter, a curve's getSpacedPoints) may allocate. A value read from user code goes into a
// local before the view it is written to is named (`F64[ o ] = p.x` fetches F64 before the getter runs).
let U32, F32, F64;
let viewsFollow = false;
function takeViews() { U32 = slab.U32; F32 = slab.F32; F64 = slab.F64; }

const NO_MEMORY = { name: '3rs shape: no memory' }; // thrown by alloc(), caught by every door: stock path

const CHUNK0 = 1 << 18;
const _cs = [ 0 ], _ce = [ 0 ], _saved = [ 0 ]; // per block: aligned start, end, and `top` of the block below when this one was taken
const _raw = [ 0 ]; // per block: the address slab gave
let _n = - 1, top = 0;

function takeBlock( bytes ) {

	let ptr;

	try {

		ptr = slab.mallocRaw( bytes + 16 );

	} catch ( e ) {

		if ( e instanceof slab.OutOfMemory ) throw NO_MEMORY;
		throw e;

	}

	if ( viewsFollow === false ) { viewsFollow = true; slab.onGrow( takeViews ); }
	_n ++;
	_raw[ _n ] = ptr;
	_cs[ _n ] = ptr + ( 16 - ptr % 16 ) % 16;
	_ce[ _n ] = ptr + bytes + 16;
	_saved[ _n ] = top;
	top = _cs[ _n ];

}

// Returns a byte address, 16-byte aligned. May grow the memory: callers take all their blocks
// first and index U32 / F32 / F64 afterwards.
function alloc( bytes ) {

	if ( _n < 0 ) takeBlock( CHUNK0 );
	bytes += ( 16 - bytes % 16 ) % 16;
	if ( top + bytes > _ce[ _n ] ) takeBlock( Math.max( bytes, Math.min( ( _ce[ _n ] - _cs[ _n ] ) * 2, 1 << 26 ) ) );
	const p = top;
	top = p + bytes;
	U32 = slab.U32; F32 = slab.F32; F64 = slab.F64;
	return p;

}

// Stack discipline: releases `p` and everything allocated after it.
function free( p ) {

	while ( _n > 0 && ( p < _cs[ _n ] || p > _ce[ _n ] || p === _cs[ _n ] ) ) {

		top = _saved[ _n ];
		slab.free( _raw[ _n ] );
		_n --;

	}

	if ( p >= _cs[ _n ] && p <= top ) top = p;

}

// Every door runs through this: when the shared memory cannot hold the scratch a call needs, the
// call gives back what it took and answers null, and three's own JS runs instead.
let _hooked = false; // see hookCurves()

// A door is open. Between staging and the kernel call this module holds one call's numbers in shared places (S, _offs,
// _tris ..), and a getter of the user's may build another shape there: that one is three's own JS. The few calls this
// module makes back into three's curves (`busy = false` around them) hold nothing and may use the kernel.
let busy = false;

function door( fn ) {

	return function ( a, b, c, d, e ) {

		if ( _hooked === false ) hookCurves();
		if ( slab.organReady( 'shape', SHAPE_WASM ) === false ) { coverage.declined ++; return null; } // a fetched module on its way
		if ( busy === true ) { coverage.declined ++; return null; }
		const mark = _n < 0 ? - 1 : top;
		busy = true;

		try {

			const r = fn( a, b, c, d, e );
			if ( r === null || r === undefined || r === false ) coverage.declined ++; else coverage.handled ++;
			return r;

		} catch ( err ) {

			if ( err !== NO_MEMORY ) throw err;
			if ( _n >= 0 ) free( mark >= 0 ? mark : _cs[ 0 ] );
			shapeStats.stock ++;
			coverage.declined ++;
			return null;

		} finally {

			busy = false;

		}

	};

}

// A kernel call threw (a trap, or the engine's stack ran out; the kernel itself bails out long before
// that, see MAX_DEPTH in shape.rs). A trap leaves this module's shadow stack pointer and statics
// mid-flight, so the next call gets a fresh instance of the module on the same memory (its stack and
// statics live in its own window; the scratch contents are dead by then). Returns the kernel's error
// code (1: node buffer too small) or 0.
function recover() {

	shapeStats.traps ++;
	let err = 0;
	try {

		err = _k.shape_err();

	} catch ( e ) { /* instance unusable */ }

	_k = null;
	shapeStats.resets ++;
	return err;

}

// ---- earcut ------------------------------------------------------------------------------------

// Below this many vertices stock JS is at least as fast (measured, 3rs/reports/shape.md). The two
// doors differ because ShapeUtils.triangulateShape also saves stock its flatten and regroup loops.
const MIN_EARCUT = ALWAYS ? 0 : 96; // Earcut.triangulate( flat )
const MIN_EARCUT_RINGS = ALWAYS ? 0 : 12; // ShapeUtils.triangulateShape (8: x1.13 on the Mac, x0.69 and x0.97 on hearth; 12: x1.22 to x1.47)

// Lays out scratch for n vertices and nh holes and runs the kernel. Expects the caller to have
// written coordinates at F64[ dataPtr >>> 3 ] and hole starts at U32[ holesPtr >>> 2 ] through
// `fill( dataPtr, holesPtr )`, which returns false to abandon. Returns the triangle-index count
// (indices at U32[ _tris >>> 2 ]) or - 1 for "stock". The caller frees `_base`.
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
	let ncap = total * 3 + 4; // earcut's proven worst case: every split adds two nodes, at most total - 3 splits

	for ( let attempt = 0; ; attempt ++ ) {

		const mark = top;
		const nodes = alloc( ncap * 48 );

		if ( attempt === 0 ) {

			let ok;
			try {

				ok = fill( dataPtr, holesPtr );

			} catch ( e ) {

				free( _base ); throw e;

			} // a throwing getter: stock throws too

			if ( ok === false ) return - 1;

		}

		let count;

		try {

			shapeStats.crossings ++; slab.crossings ++;
			count = K().shape_earcut( dataPtr, n, holesPtr, nh, nodes, ncap, _tris, tcap, queue );

		} catch ( e ) {

			const err = recover();
			free( mark );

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
function earcutFlat_( data, holeIndices, dim ) {

	if ( dim !== 2 ) return null;

	const isArray = Array.isArray( data );
	if ( isArray === false && ! ( data instanceof Float64Array ) && ! ( data instanceof Float32Array ) ) return null;

	const len = data.length;
	if ( len < 6 || ( len & 1 ) !== 0 || len < MIN_EARCUT * 2 ) return null;

	const n = len >>> 1;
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

		const o = dataPtr >>> 3;

		if ( isArray ) {

			for ( let i = 0; i < len; i ++ ) {

				const v = data[ i ];
				if ( typeof v !== 'number' ) return false; // stock does string arithmetic on these
				F64[ o + i ] = v;

			}

		} else {

			F64.set( data, o );

		}

		const ho = holesPtr >>> 2;
		for ( let i = 0; i < nh; i ++ ) { const h = holeIndices[ i ]; U32[ ho + i ] = h; }
		return true;

	} );

	let out = null;

	if ( count >= 0 ) {

		out = new Array( count );
		const t = _tris >>> 2;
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
function triangulateRings_( contour, holes ) {

	if ( Array.isArray( contour ) === false || Array.isArray( holes ) === false ) return null;

	const nc = contour.length;
	const nh = holes.length;
	let n = nc;

	for ( let i = 0; i < nh; i ++ ) {

		const h = holes[ i ];
		if ( Array.isArray( h ) === false || h.length === 0 ) return null;
		n += h.length;

	}

	if ( nc < 3 || n < MIN_EARCUT_RINGS ) return null;

	const count = runEarcut( n, nh, ( dataPtr, holesPtr ) => {

		let o = dataPtr >>> 3;
		const ho = holesPtr >>> 2;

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
		const t = _tris >>> 2;
		for ( let i = 0; i < count; i += 3 ) faces.push( [ U32[ t + i ], U32[ t + i + 1 ], U32[ t + i + 2 ] ] );

	} else {

		shapeStats.stock ++;

	}

	free( _base );
	return faces;

}

// ---- curves ------------------------------------------------------------------------------------

// Stock methods, captured at load before user code can patch them. A curve takes the kernel path
// only while every method the stock algorithm would call on it is one of these very functions;
// a subclass override, a patched prototype or an own-property method sends it to stock.
// (each read wrapped in a pure-annotated call: a bare property read is a side effect to a bundler)
const C_getPoints = /*@__PURE__*/ ( () => Curve.prototype.getPoints )();
const C_getLengths = /*@__PURE__*/ ( () => Curve.prototype.getLengths )();
const C_getPointAt = /*@__PURE__*/ ( () => Curve.prototype.getPointAt )();
const C_getUtoTmapping = /*@__PURE__*/ ( () => Curve.prototype.getUtoTmapping )();
const C_getTangent = /*@__PURE__*/ ( () => Curve.prototype.getTangent )();
const C_getTangentAt = /*@__PURE__*/ ( () => Curve.prototype.getTangentAt )();
const C_getSpacedPoints = /*@__PURE__*/ ( () => Curve.prototype.getSpacedPoints )();
const C_computeFrenetFrames = /*@__PURE__*/ ( () => Curve.prototype.computeFrenetFrames )();
const GP_LINE2 = /*@__PURE__*/ ( () => LineCurve.prototype.getPoint )();
const GP_LINE3 = /*@__PURE__*/ ( () => LineCurve3.prototype.getPoint )();
const GP_QUAD2 = /*@__PURE__*/ ( () => QuadraticBezierCurve.prototype.getPoint )();
const GP_QUAD3 = /*@__PURE__*/ ( () => QuadraticBezierCurve3.prototype.getPoint )();
const GP_CUBIC2 = /*@__PURE__*/ ( () => CubicBezierCurve.prototype.getPoint )();
const GP_CUBIC3 = /*@__PURE__*/ ( () => CubicBezierCurve3.prototype.getPoint )();
const GP_SPLINE2 = /*@__PURE__*/ ( () => SplineCurve.prototype.getPoint )();
const GP_CATMULL3 = /*@__PURE__*/ ( () => CatmullRomCurve3.prototype.getPoint )();
const V3_distanceToSquared = /*@__PURE__*/ ( () => Vector3.prototype.distanceToSquared )();
const GP_ELLIPSE = /*@__PURE__*/ ( () => EllipseCurve.prototype.getPoint )();
const L2_getPointAt = /*@__PURE__*/ ( () => LineCurve.prototype.getPointAt )();
const L3_getPointAt = /*@__PURE__*/ ( () => LineCurve3.prototype.getPointAt )();
const L3_getTangent = /*@__PURE__*/ ( () => LineCurve3.prototype.getTangent )();
const L3_getTangentAt = /*@__PURE__*/ ( () => LineCurve3.prototype.getTangentAt )();
const PATH_getPoints = /*@__PURE__*/ ( () => CurvePath.prototype.getPoints )();
const SHAPE_extractPoints = /*@__PURE__*/ ( () => Shape.prototype.extractPoints )();
const SHAPE_getPointsHoles = /*@__PURE__*/ ( () => Shape.prototype.getPointsHoles )();

// kinds, as in shape.rs
const K_LINE2 = 1, K_QUAD2 = 2, K_CUBIC2 = 3, K_SPLINE2 = 4, K_ELLIPSE2 = 6,
	K_LINE3 = 11, K_QUAD3 = 12, K_CUBIC3 = 13, K_CATMULL3 = 14;

function kindOf( curve ) {

	const gp = curve.getPoint;
	if ( gp === GP_LINE2 ) return K_LINE2;
	if ( gp === GP_QUAD2 ) return K_QUAD2;
	if ( gp === GP_CUBIC2 ) return K_CUBIC2;
	if ( gp === GP_CATMULL3 ) return K_CATMULL3;
	if ( gp === GP_SPLINE2 ) return K_SPLINE2;
	if ( gp === GP_LINE3 ) return K_LINE3;
	if ( gp === GP_QUAD3 ) return K_QUAD3;
	if ( gp === GP_CUBIC3 ) return K_CUBIC3;
	if ( gp === GP_ELLIPSE ) return K_ELLIPSE2; // ArcCurve too
	return 0;

}

// Minimum sample counts below which stock JS is at least as fast (measured, 3rs/reports/shape.md:
// the Mac bed, Chrome 159, and hearth, Chrome 156, both in a fresh page where stock's curve code is
// monomorphic and fast, and after the whole bench; a size is routed only where it won on every run).
// The first of each pair is a floor checked before anything else; the per-kind table follows.
const MIN_POINTS = ALWAYS ? 0 : 12;
const MIN_LENGTHS = ALWAYS ? 0 : 50;
const MIN_SPACED = ALWAYS ? 0 : 5;
const MIN_FRAMES = ALWAYS ? 0 : 4; // CatmullRomCurve3: x1.5 to x2.2 at 4
const MIN_FRAMES_OTHER = ALWAYS ? 0 : 16; // CubicBezierCurve3 at 4: x1.44 Mac, x1.17 / x0.96 / x0.88 hearth; x1.54 at 16
const MIN_PATH = ALWAYS ? 0 : 24; // staged point bound; a Path of one quadratic (bound 14) was x0.95 on hearth, a lone triangle x0.4 in node
// indexed by kind (K_LINE2 1 .. K_CATMULL3 14). A line's stock sampling is one lerp per point: on hearth the
// kernel never won getPoints or getSpacedPoints clearly (x0.3 to x0.7 up to 50 in a fresh page, x0.96 to x1.03
// at 1000), so a lone line stays on JS for those two (the Mac had x1.7 to x4.3; a tie goes to stock).
const MIN_POINTS_K = /*@__PURE__*/ ( () => ALWAYS ? [] : [ 0, 1e9, 32, 16, 16, 0, 1e9, 0, 0, 0, 0, 1e9, 32, 16, 12 ] )(); // quadratic x0.97 at 24, x1.01 at 32; never a lone line or ellipse (see curvePoints_)
const MIN_LENGTHS_K = /*@__PURE__*/ ( () => ALWAYS ? [] : [ 0, 100, 64, 50, 50, 0, 50, 0, 0, 0, 0, 100, 64, 50, 50 ] )(); // line x0.97 / x1.02 at 50, x1.49 at 100; quadratic x0.96 at 32, x0.97 / x1.15 at 50, x1.33 at 100
const MIN_SPACED_K = /*@__PURE__*/ ( () => ALWAYS ? [] : [ 0, 1e9, 16, 16, 16, 0, 12, 0, 0, 0, 0, 1e9, 16, 16, 5 ] )(); // bezier / spline x0.44 to x0.97 at 5 to 12 after the bench; line x0.85 at 200, x0.89 at 500

function validDiv( d ) {

	return typeof d === 'number' && ( d | 0 ) === d && d >= 1 && d <= 4194304;

}

function isNum2( v ) {

	return v !== null && v !== undefined && typeof v.x === 'number' && typeof v.y === 'number';

}

function isNum3( v ) {

	return v !== null && v !== undefined && typeof v.x === 'number' && typeof v.y === 'number' && typeof v.z === 'number';

}

// Staging buffer: curve descriptors and path programs are written here first (plain JS memory,
// so nothing in wasm moves while user getters run), then copied into scratch in one set().
// Made on first use (nothing is allocated on import).
let S = null, sn = 0;

function sneed( n ) {

	const len = S === null ? 0 : S.length;

	if ( sn + n > len ) {

		const t = new Float64Array( Math.max( len * 2, 2048, sn + n ) );
		if ( S !== null ) t.set( S.subarray( 0, sn ) );
		S = t;

	}

}

// Appends [ kind, (resolution,) params... ] for a curve of a kernel kind. `res` < 0: single-curve
// descriptor (no resolution word). Returns false when the curve's data is not plain numbers.
function stageCurve( curve, kind, res ) {

	const start = sn;
	sneed( 16 );
	S[ sn ++ ] = kind;
	if ( res >= 0 ) S[ sn ++ ] = res;

	switch ( kind ) {

		case K_ELLIPSE2: {

			// EllipseCurve.getPoint's deltaAngle bookkeeping does not depend on t: done once, here
			const aX = curve.aX, aY = curve.aY, xRadius = curve.xRadius, yRadius = curve.yRadius,
				aStartAngle = curve.aStartAngle, aEndAngle = curve.aEndAngle, aRotation = curve.aRotation;
			if ( typeof aX !== 'number' || typeof aY !== 'number' || typeof xRadius !== 'number' || typeof yRadius !== 'number' ||
				typeof aStartAngle !== 'number' || typeof aEndAngle !== 'number' || typeof aRotation !== 'number' ) break;

			const twoPi = Math.PI * 2;
			let deltaAngle = aEndAngle - aStartAngle;
			if ( deltaAngle - deltaAngle !== 0 && deltaAngle === deltaAngle ) break; // infinite: stock never returns
			const samePoints = Math.abs( deltaAngle ) < Number.EPSILON;

			// ensures that deltaAngle is 0 .. 2 PI
			while ( deltaAngle < 0 ) deltaAngle += twoPi;
			while ( deltaAngle > twoPi ) deltaAngle -= twoPi;

			if ( deltaAngle < Number.EPSILON ) deltaAngle = samePoints ? 0 : twoPi;

			if ( curve.aClockwise === true && ! samePoints ) {

				deltaAngle = deltaAngle === twoPi ? - twoPi : deltaAngle - twoPi;

			}

			S[ sn ] = aX; S[ sn + 1 ] = aY; S[ sn + 2 ] = xRadius; S[ sn + 3 ] = yRadius;
			S[ sn + 4 ] = aStartAngle; S[ sn + 5 ] = deltaAngle; S[ sn + 6 ] = aRotation;
			S[ sn + 7 ] = Math.cos( aRotation ); S[ sn + 8 ] = Math.sin( aRotation ); // the same for every t
			sn += 9;
			return true;

		}

		case K_LINE2: {

			const a = curve.v1, b = curve.v2;
			if ( ! isNum2( a ) || ! isNum2( b ) ) break;
			S[ sn ] = a.x; S[ sn + 1 ] = a.y; S[ sn + 2 ] = b.x; S[ sn + 3 ] = b.y;
			sn += 4;
			return true;

		}

		case K_QUAD2: {

			const a = curve.v0, b = curve.v1, c = curve.v2;
			if ( ! isNum2( a ) || ! isNum2( b ) || ! isNum2( c ) ) break;
			S[ sn ] = a.x; S[ sn + 1 ] = a.y; S[ sn + 2 ] = b.x; S[ sn + 3 ] = b.y; S[ sn + 4 ] = c.x; S[ sn + 5 ] = c.y;
			sn += 6;
			return true;

		}

		case K_CUBIC2: {

			const a = curve.v0, b = curve.v1, c = curve.v2, d = curve.v3;
			if ( ! isNum2( a ) || ! isNum2( b ) || ! isNum2( c ) || ! isNum2( d ) ) break;
			S[ sn ] = a.x; S[ sn + 1 ] = a.y; S[ sn + 2 ] = b.x; S[ sn + 3 ] = b.y;
			S[ sn + 4 ] = c.x; S[ sn + 5 ] = c.y; S[ sn + 6 ] = d.x; S[ sn + 7 ] = d.y;
			sn += 8;
			return true;

		}

		case K_SPLINE2: {

			const points = curve.points;
			if ( ! Array.isArray( points ) || points.length < 1 ) break;
			const l = points.length;
			sneed( 1 + l * 2 );
			S[ sn ++ ] = l;
			let ok = true;

			for ( let i = 0; i < l; i ++ ) {

				const p = points[ i ];
				if ( ! isNum2( p ) ) {

					ok = false; break;

				}

				S[ sn ] = p.x; S[ sn + 1 ] = p.y;
				sn += 2;

			}

			if ( ok ) return true;
			break;

		}

		case K_LINE3: {

			const a = curve.v1, b = curve.v2;
			if ( ! isNum3( a ) || ! isNum3( b ) ) break;
			S[ sn ] = a.x; S[ sn + 1 ] = a.y; S[ sn + 2 ] = a.z; S[ sn + 3 ] = b.x; S[ sn + 4 ] = b.y; S[ sn + 5 ] = b.z;
			sn += 6;
			return true;

		}

		case K_QUAD3: {

			const a = curve.v0, b = curve.v1, c = curve.v2;
			if ( ! isNum3( a ) || ! isNum3( b ) || ! isNum3( c ) ) break;
			S[ sn ] = a.x; S[ sn + 1 ] = a.y; S[ sn + 2 ] = a.z; S[ sn + 3 ] = b.x; S[ sn + 4 ] = b.y; S[ sn + 5 ] = b.z;
			S[ sn + 6 ] = c.x; S[ sn + 7 ] = c.y; S[ sn + 8 ] = c.z;
			sn += 9;
			return true;

		}

		case K_CUBIC3: {

			const a = curve.v0, b = curve.v1, c = curve.v2, d = curve.v3;
			if ( ! isNum3( a ) || ! isNum3( b ) || ! isNum3( c ) || ! isNum3( d ) ) break;
			S[ sn ] = a.x; S[ sn + 1 ] = a.y; S[ sn + 2 ] = a.z; S[ sn + 3 ] = b.x; S[ sn + 4 ] = b.y; S[ sn + 5 ] = b.z;
			S[ sn + 6 ] = c.x; S[ sn + 7 ] = c.y; S[ sn + 8 ] = c.z; S[ sn + 9 ] = d.x; S[ sn + 10 ] = d.y; S[ sn + 11 ] = d.z;
			sn += 12;
			return true;

		}

		case K_CATMULL3: {

			// [ closed, uniform, tension, l, points..., dt... ]. Open curves store the two
			// extrapolated end points as well (l + 2 points). dt[ k ] = pow( |p[k] - p[k+1]|^2, e )
			// between consecutive stored points: Math.pow must be the host's, so it happens here.
			const points = curve.points;
			if ( ! Array.isArray( points ) ) break;
			const l = points.length;
			if ( l < 2 ) break;
			const type = curve.curveType;
			const uniform = type === 'catmullrom';
			if ( ! uniform && type !== 'centripetal' && type !== 'chordal' ) break; // stock reuses stale coefficients: its problem
			const tension = curve.tension;
			if ( uniform && typeof tension !== 'number' ) break;
			const closed = curve.closed ? true : false;
			const stored = closed ? l : l + 2;
			const nd = uniform ? 0 : ( closed ? l : l + 1 );
			sneed( 4 + stored * 3 + nd );
			S[ sn ] = closed ? 1 : 0; S[ sn + 1 ] = uniform ? 1 : 0; S[ sn + 2 ] = uniform ? tension : 0; S[ sn + 3 ] = l;
			const b = sn + 4;
			let o = closed ? b : b + 3;
			let ok = true;

			for ( let i = 0; i < l; i ++ ) {

				const p = points[ i ];
				if ( ! isNum3( p ) || ( ! uniform && p.distanceToSquared !== V3_distanceToSquared ) ) {

					ok = false; break;

				}

				S[ o ] = p.x; S[ o + 1 ] = p.y; S[ o + 2 ] = p.z;
				o += 3;

			}

			if ( ! ok ) break;

			if ( ! closed ) {

				// extrapolate first point: tmp2.subVectors( points[ 0 ], points[ 1 ] ).add( points[ 0 ] )
				S[ b ] = ( S[ b + 3 ] - S[ b + 6 ] ) + S[ b + 3 ];
				S[ b + 1 ] = ( S[ b + 4 ] - S[ b + 7 ] ) + S[ b + 4 ];
				S[ b + 2 ] = ( S[ b + 5 ] - S[ b + 8 ] ) + S[ b + 5 ];
				// extrapolate last point: tmp.subVectors( points[ l - 1 ], points[ l - 2 ] ).add( points[ l - 1 ] )
				S[ o ] = ( S[ o - 3 ] - S[ o - 6 ] ) + S[ o - 3 ];
				S[ o + 1 ] = ( S[ o - 2 ] - S[ o - 5 ] ) + S[ o - 2 ];
				S[ o + 2 ] = ( S[ o - 1 ] - S[ o - 4 ] ) + S[ o - 1 ];
				o += 3;

			}

			if ( ! uniform ) {

				const pow = type === 'chordal' ? 0.5 : 0.25;

				for ( let k = 0; k < nd; k ++ ) {

					const i0 = b + 3 * k;
					const i1 = closed ? b + 3 * ( ( k + 1 ) % l ) : i0 + 3;
					const dx = S[ i0 ] - S[ i1 ], dy = S[ i0 + 1 ] - S[ i1 + 1 ], dz = S[ i0 + 2 ] - S[ i1 + 2 ];
					S[ o + k ] = Math.pow( dx * dx + dy * dy + dz * dz, pow ); // p0.distanceToSquared( p1 )

				}

			}

			sn = o + nd;
			return true;

		}

	}

	sn = start;
	return false;

}

// Copies the staging buffer into fresh scratch; returns the byte offset.
function commitStage() {

	const ptr = alloc( sn * 8 );
	F64.set( S.subarray( 0, sn ), ptr >>> 3 );
	return ptr;

}

// curve.getLengths() as the stock arc-length mapping would see it, copied into scratch.
// Returns the byte offset, or - 1 (a table stock should interpret itself). Sets _il.
let _il = 0;

function commitLengths( lengths ) {

	if ( Array.isArray( lengths ) === false ) return - 1;
	const il = lengths.length;
	if ( il < 2 ) return - 1;
	const ptr = alloc( il * 8 );
	const o = ptr >>> 3;

	for ( let i = 0; i < il; i ++ ) {

		const v = lengths[ i ];
		if ( typeof v !== 'number' ) return - 1;
		F64[ o + i ] = v;

	}

	const total = F64[ o + il - 1 ];
	if ( total - total !== 0 || F64[ o ] !== 0 ) return - 1; // (stock's own table starts at 0)
	_il = il;
	return ptr;

}

/** Curve.prototype.getPoints. Returns an Array of Vector2 / Vector3, or null for stock. */
function curvePoints_( curve, divisions ) {

	if ( validDiv( divisions ) === false || divisions < MIN_POINTS || shapeOn() === false ) return null;
	const kind = kindOf( curve );
	if ( kind === 0 || divisions < ( MIN_POINTS_K[ kind ] | 0 ) ) return null;
	if ( kind === K_ELLIPSE2 && ALWAYS === false ) return null; // two host trig calls per point: x0.5 to x1.0 of stock
	sn = 0;
	if ( stageCurve( curve, kind, - 1 ) === false ) return null;

	const base = alloc( 0 );

	try {

		const desc = commitStage();
		const out = alloc( ( divisions + 1 ) * 24 );
		shapeStats.crossings ++; slab.crossings ++;
		K().shape_curve_points( desc, divisions, out );
		return readPoints( out, divisions + 1, kind < 10 );

	} finally {

		free( base );

	}

}

function readPoints( ptr, n, flat ) {

	const points = new Array( n );
	let o = ptr >>> 3;

	if ( flat ) {

		for ( let d = 0; d < n; d ++, o += 3 ) points[ d ] = new Vector2( F64[ o ], F64[ o + 1 ] );

	} else {

		for ( let d = 0; d < n; d ++, o += 3 ) points[ d ] = new Vector3( F64[ o ], F64[ o + 1 ], F64[ o + 2 ] );

	}

	return points;

}

/** The computation in Curve.prototype.getLengths (after its cache check). Array or null. */
function curveLengths_( curve, divisions ) {

	if ( validDiv( divisions ) === false || divisions < MIN_LENGTHS || shapeOn() === false ) return null;
	const kind = kindOf( curve );
	if ( kind === 0 || divisions < ( MIN_LENGTHS_K[ kind ] | 0 ) ) return null;
	sn = 0;
	if ( stageCurve( curve, kind, - 1 ) === false ) return null;

	const base = alloc( 0 );

	try {

		const desc = commitStage();
		const out = alloc( ( divisions + 1 ) * 8 );
		shapeStats.crossings ++; slab.crossings ++;
		K().shape_curve_lengths( desc, divisions, out );
		const cache = new Array( divisions + 1 );
		const o = out >>> 3;
		for ( let i = 0; i <= divisions; i ++ ) cache[ i ] = F64[ o + i ];
		return cache;

	} finally {

		free( base );

	}

}

// Whether getPointAt( u ) on this curve is the stock arc-length mapping (2), the LineCurve
// shortcut (1), or something else (0).
function spacedMode( curve, kind ) {

	if ( kind === K_LINE2 ) return curve.getPointAt === L2_getPointAt ? 1 : 0;
	if ( kind === K_LINE3 ) return curve.getPointAt === L3_getPointAt ? 1 : 0;
	return ( curve.getPointAt === C_getPointAt && curve.getUtoTmapping === C_getUtoTmapping && curve.getLengths === C_getLengths ) ? 2 : 0;

}

/** Curve.prototype.getSpacedPoints. Array of Vector2 / Vector3, or null for stock. */
function curveSpaced_( curve, divisions ) {

	if ( validDiv( divisions ) === false || divisions < MIN_SPACED || shapeOn() === false ) return null;
	const kind = kindOf( curve );
	if ( kind === 0 || divisions < ( MIN_SPACED_K[ kind ] | 0 ) ) return null;
	const mode = spacedMode( curve, kind );
	if ( mode === 0 ) return null;

	busy = false;
	const lengths = mode === 2 ? curve.getLengths() : null; // as getUtoTmapping does; fills the cache
	busy = true;

	sn = 0;
	if ( stageCurve( curve, kind, - 1 ) === false ) return null;

	const base = alloc( 0 );

	try {

		const desc = commitStage();
		let lp = 0;
		if ( mode === 2 && ( lp = commitLengths( lengths ) ) < 0 ) return null;
		const out = alloc( ( divisions + 1 ) * 24 );
		shapeStats.crossings ++; slab.crossings ++;
		K().shape_curve_spaced( desc, lp, _il, divisions, out );
		return readPoints( out, divisions + 1, kind < 10 );

	} finally {

		free( base );

	}

}

// Frames for a 3D kernel-kind curve, left in scratch: _tan, _nrm, _bin are byte offsets of
// ( segments + 1 ) * 3 f64. Returns false for stock. The caller owns the scratch stack.
let _tan = 0, _nrm = 0, _bin = 0;

function framesInScratch( curve, kind, segments, closed ) {

	let mode;

	if ( kind === K_LINE3 ) {

		mode = ( curve.getTangentAt === L3_getTangentAt && curve.getTangent === L3_getTangent ) ? 1 : 0;

	} else {

		mode = ( curve.getTangentAt === C_getTangentAt && curve.getTangent === C_getTangent &&
			curve.getUtoTmapping === C_getUtoTmapping && curve.getLengths === C_getLengths ) ? 2 : 0;

	}

	if ( mode === 0 ) return false;

	busy = false;
	const lengths = mode === 2 ? curve.getLengths() : null;
	busy = true;

	sn = 0;
	if ( stageCurve( curve, kind, - 1 ) === false ) return false;

	const desc = commitStage();
	let lp = 0;
	if ( mode === 2 && ( lp = commitLengths( lengths ) ) < 0 ) return false;

	const rows = segments + 1;
	_tan = alloc( rows * 24 );
	_nrm = alloc( rows * 24 );
	_bin = alloc( rows * 24 );
	const aux = alloc( rows * 56 );

	shapeStats.crossings ++; slab.crossings ++;
	K().shape_frames( desc, lp, _il, segments, closed === true ? 1 : 0, _tan, aux, _nrm, _bin );

	return true;

}

/** Curve.prototype.computeFrenetFrames. { tangents, normals, binormals } or null for stock. */
function curveFrames_( curve, segments, closed ) {

	if ( validDiv( segments ) === false || segments < MIN_FRAMES ) return null;
	const kind = kindOf( curve );
	if ( kind < 10 ) return null; // 2D curves give NaN z in stock: leave them there
	if ( ( kind !== K_CATMULL3 && segments < MIN_FRAMES_OTHER ) || shapeOn() === false ) return null;

	const base = alloc( 0 );

	try {

		if ( framesInScratch( curve, kind, segments, closed ) === false ) return null;

		return {
			tangents: readPoints( _tan, segments + 1, false ),
			normals: readPoints( _nrm, segments + 1, false ),
			binormals: readPoints( _bin, segments + 1, false )
		};

	} finally {

		free( base );

	}

}

// ---- path programs -------------------------------------------------------------------------------

// Appends one ring = CurvePath.getPoints( divisions ) of `path` to the staging buffer:
// [ ncurves, autoClose, [ kind, resolution, params... ]* ]. Returns an upper bound on the number
// of points, or - 1 when some curve is not the stock implementation with plain numeric data.
function stageRing( path, divisions ) {

	const curves = path.curves;
	if ( Array.isArray( curves ) === false ) return - 1;
	const nc = curves.length;
	sneed( 2 );
	S[ sn ] = nc; S[ sn + 1 ] = path.autoClose ? 1 : 0;
	sn += 2;
	let bound = 1;

	for ( let i = 0; i < nc; i ++ ) {

		const curve = curves[ i ];
		if ( curve === null || curve === undefined ) return - 1;

		const resolution = curve.isEllipseCurve ? divisions * 2
			: ( curve.isLineCurve || curve.isLineCurve3 ) ? 1
				: curve.isSplineCurve ? divisions * curve.points.length
					: divisions;

		if ( validDiv( resolution ) === false || curve.getPoints !== C_getPoints ) return - 1;

		const kind = kindOf( curve );

		if ( kind >= K_LINE2 && kind <= K_ELLIPSE2 ) {

			if ( stageCurve( curve, kind, resolution ) === false ) return - 1;
			bound += resolution + 1;

		} else {

			return - 1;

		}

	}

	return bound;

}

/** CurvePath.prototype.getPoints. Array of Vector2 or null for stock. */
function pathPoints_( path, divisions ) {

	if ( shapeOn() === false ) return null;
	sn = 0;
	sneed( 1 );
	S[ sn ++ ] = 1;
	const bound = stageRing( path, divisions );
	if ( bound < 0 || bound < MIN_PATH ) return null;

	const base = alloc( 0 );

	try {

		const prog = commitStage();
		const out = alloc( bound * 16 );
		shapeStats.crossings ++; slab.crossings ++;
		const r = K().shape_path_points( prog, out );
		const n = r & 0x3fffffff;
		const points = new Array( n );
		let o = out >>> 3;
		for ( let i = 0; i < n; i ++, o += 2 ) points[ i ] = new Vector2( F64[ o ], F64[ o + 1 ] );
		if ( ( r & 0x40000000 ) !== 0 ) points[ n - 1 ] = points[ 0 ]; // autoClose pushes the first point itself
		return points;

	} finally {

		free( base );

	}

}


// CurvePath.getPoint( u ) is a search over the curves' lengths, then the curve's own getPointAt.
const PATH_getPoint = /*@__PURE__*/ ( () => CurvePath.prototype.getPoint )();
const PATH_getLength = /*@__PURE__*/ ( () => CurvePath.prototype.getLength )();
const PATH_getCurveLengths = /*@__PURE__*/ ( () => CurvePath.prototype.getCurveLengths )();
const C_getLength = /*@__PURE__*/ ( () => Curve.prototype.getLength )();

/** CurvePath.prototype.getSpacedPoints. Array of Vector2 / Vector3 or null for stock. */
function pathSpaced_( path, divisions ) {

	if ( path.getPoint !== PATH_getPoint || path.getLength !== PATH_getLength || path.getCurveLengths !== PATH_getCurveLengths ) return null;
	const curves = path.curves;
	if ( Array.isArray( curves ) === false ) return null;
	const nc = curves.length;
	if ( nc === 0 ) return null;

	const kinds = new Array( nc );

	for ( let i = 0; i < nc; i ++ ) {

		const c = curves[ i ];
		if ( c === null || c === undefined || c.getLength !== C_getLength || c.getLengths !== C_getLengths ) return null;
		const kind = kinds[ i ] = kindOf( c );
		if ( kind === 0 || spacedMode( c, kind ) === 0 || ( kind < 10 ) !== ( kinds[ 0 ] < 10 ) ) return null;

	}

	busy = false;
	const ends = path.getCurveLengths(); // as getPoint does; fills the caches
	busy = true;
	if ( Array.isArray( ends ) === false || ends.length !== nc ) return null;
	for ( let i = 0; i < nc; i ++ ) if ( Number.isFinite( ends[ i ] ) === false ) return null;
	if ( ends[ nc - 1 ] < 0 ) return null;

	sn = 0;
	_offs.length = 0;
	const tables = new Array( nc );

	for ( let i = 0; i < nc; i ++ ) {

		// stock measures a curve only when a point falls on it: one whose table is stale is left to it
		const c = curves[ i ], t = c.cacheArcLengths;
		if ( ! t || t.length !== c.arcLengthDivisions + 1 || c.needsUpdate ) return null;
		tables[ i ] = t;
		_offs.push( sn );
		if ( stageCurve( c, kinds[ i ], - 1 ) === false ) return null;

	}

	const base = alloc( 0 );

	try {

		const desc = commitStage(), table = alloc( nc * 12 ), cum = alloc( nc * 8 );

		for ( let i = 0; i < nc; i ++ ) {

			const lp = commitLengths( tables[ i ] );
			if ( lp < 0 ) return null;
			const o = ( table >>> 2 ) + i * 3;
			U32[ o ] = desc + _offs[ i ] * 8; U32[ o + 1 ] = lp; U32[ o + 2 ] = _il;
			F64[ ( cum >>> 3 ) + i ] = ends[ i ];

		}

		const out = alloc( ( divisions + 1 ) * 24 );
		shapeStats.crossings ++; slab.crossings ++;
		if ( K().shape_path_spaced( table, nc, cum, divisions, out ) === 0 ) return null;
		const points = readPoints( out, divisions + 1, kinds[ 0 ] < 10 );
		if ( path.autoClose ) points.push( points[ 0 ] );
		return points;

	} finally {

		free( base );

	}

}

// Appends a shape's program [ nrings, contour ring, hole rings... ] (= shape.extractPoints(
// divisions )). Returns the point bound or - 1; _nh = number of holes.
let _nh = 0;

function stageShape( shape, divisions ) {

	if ( shape === null || shape === undefined ) return - 1;
	if ( shape.extractPoints !== SHAPE_extractPoints || shape.getPoints !== PATH_getPoints || shape.getPointsHoles !== SHAPE_getPointsHoles ) return - 1;
	const holes = shape.holes;
	if ( Array.isArray( holes ) === false ) return - 1;
	const nh = holes.length;
	sneed( 1 );
	S[ sn ++ ] = nh + 1;
	let bound = stageRing( shape, divisions );
	if ( bound < 0 ) return - 1;

	for ( let h = 0; h < nh; h ++ ) {

		const hole = holes[ h ];
		if ( hole === null || hole === undefined || hole.getPoints !== PATH_getPoints ) return - 1;
		const b = stageRing( hole, divisions );
		if ( b < 0 ) return - 1;
		bound += b;

	}

	_nh = nh;
	return bound;

}

const MAX_SCRATCH = 1 << 30;

// Stages every shape; fills _offs (word offset of each program), and the maxima / sums the
// callers size their scratch with. Returns false for stock.
const _offs = [];
let _maxPts = 0, _maxHoles = 0, _sumPts = 0, _sumHoles = 0;

function stageShapes( shapes, divisions ) {

	sn = 0;
	_offs.length = 0;
	_maxPts = 0; _maxHoles = 0; _sumPts = 0; _sumHoles = 0;

	for ( let i = 0, l = shapes.length; i < l; i ++ ) {

		_offs.push( sn );
		const bound = stageShape( shapes[ i ], divisions );
		if ( bound < 0 ) return false;
		if ( bound > _maxPts ) _maxPts = bound;
		if ( _nh > _maxHoles ) _maxHoles = _nh;
		_sumPts += bound;
		_sumHoles += _nh;

	}

	return true;

}

// Lays out the scratch every shape of one geometry shares and fills params 0..9.
// Returns the params word index. `extra` words of per-vertex f64 scratch follow at _extra.
function shapeScratch() {

	const total = _maxPts + 2 * _maxHoles;
	const params = alloc( 40 * 8 );
	const pts = alloc( _maxPts * 16 );
	const rings = alloc( ( _maxHoles + 1 ) * 8 );
	const ed = alloc( _maxPts * 16 );
	const hidx = alloc( _maxHoles * 4 );
	const queue = alloc( _maxHoles * 8 );
	const tcap = total * 3;
	const tris = alloc( tcap * 4 );
	const ncap = total * 3 + 4; // earcut's worst case
	const nodes = alloc( ncap * 48 );
	const P = params >>> 3;
	F64[ P + 1 ] = pts; F64[ P + 2 ] = rings; F64[ P + 3 ] = ed; F64[ P + 4 ] = hidx; F64[ P + 5 ] = queue;
	F64[ P + 6 ] = tris; F64[ P + 7 ] = tcap; F64[ P + 8 ] = nodes; F64[ P + 9 ] = ncap;
	return params;

}

// ---- ShapeGeometry ---------------------------------------------------------------------------------

/**
 * The buffers of ShapeGeometry for an Array of shapes.
 * Returns { index (Uint16Array | Uint32Array), position, normal, uv (Float32Array), counts
 * (index count per shape) } or null for stock.
 */
function shapeGeometryBuffers_( shapes, curveSegments ) {

	const ns = shapes.length;
	if ( ns === 0 ) return null;

	if ( ns === 1 && ALWAYS === false ) {

		// one tiny shape (a triangle, a quad): stock is faster, and staging it first would cost
		// more than the whole stock constructor saves
		const s = shapes[ 0 ];
		if ( s && Array.isArray( s.curves ) && s.curves.length <= 5 && Array.isArray( s.holes ) && s.holes.length === 0 ) return null;

	}

	const divisions = curveSegments === undefined ? 12 : curveSegments; // getPoints( divisions = 12 )
	if ( stageShapes( shapes, divisions ) === false ) return null;
	if ( _sumPts < MIN_SHAPE || _sumPts * 80 > MAX_SCRATCH ) return null;

	const base = alloc( 0 );

	try {

		for ( let attempt = 0; ; attempt ++ ) {

			const mark = top;
			const prog = commitStage();
			const progs = alloc( ns * 4 );
			const results = alloc( ns * 8 );
			const pos = alloc( _sumPts * 12 ), nrm = alloc( _sumPts * 12 ), uv = alloc( _sumPts * 8 );
			const idx = alloc( ( _sumPts + 2 * _sumHoles ) * 12 );
			const params = shapeScratch();
			const P = params >>> 3;
			F64[ P + 10 ] = pos; F64[ P + 11 ] = uv; F64[ P + 12 ] = nrm; F64[ P + 13 ] = idx;
			for ( let i = 0; i < ns; i ++ ) U32[ ( progs >>> 2 ) + i ] = prog + _offs[ i ] * 8;

			let r;

			try {

				shapeStats.crossings ++; slab.crossings ++;
				r = K().shape_flat_all( params, progs, ns, results );

			} catch ( e ) {

				const err = recover();
				free( mark );
				if ( err === 1 && attempt === 0 ) continue;
				shapeStats.stock ++;
				return null;

			}

			if ( r < 0 ) {

				shapeStats.stock ++; return null;

			}

			const nv = F64[ P + 30 ], ni = F64[ P + 31 ];
			const i0 = idx >>> 2;
			let need32 = false;
			for ( let i = i0 + ni - 1; i >= i0; i -- ) if ( U32[ i ] >= 65535 ) {

				need32 = true; break;

			} // arrayNeedsUint32

			const counts = new Array( ns );
			for ( let i = 0; i < ns; i ++ ) counts[ i ] = U32[ ( results >>> 2 ) + i * 2 + 1 ];

			return {
				index: need32 ? U32.slice( i0, i0 + ni ) : new Uint16Array( U32.subarray( i0, i0 + ni ) ),
				position: F32.slice( pos >>> 2, ( pos >>> 2 ) + nv * 3 ),
				normal: F32.slice( nrm >>> 2, ( nrm >>> 2 ) + nv * 3 ),
				uv: F32.slice( uv >>> 2, ( uv >>> 2 ) + nv * 2 ),
				counts
			};

		}

	} finally {

		free( base );

	}

}

const MIN_SHAPE = ALWAYS ? 0 : 16; // staged point bound ( 1 + 2 per line ); a triangle or 4-point glyph is x0.85 to x0.9
const MIN_EXTRUDE = ALWAYS ? 0 : 0; // faster even for a triangle

// ---- ExtrudeGeometry -------------------------------------------------------------------------------

// a 3D curve whose sampling and frames are three's own code from end to end
function stockPath( path ) {

	const kind = kindOf( path );
	if ( kind < 10 || path.getSpacedPoints !== C_getSpacedPoints || path.computeFrenetFrames !== C_computeFrenetFrames || spacedMode( path, kind ) === 0 ) return false;
	return kind === K_LINE3 ? path.getTangentAt === L3_getTangentAt && path.getTangent === L3_getTangent : path.getTangentAt === C_getTangentAt && path.getTangent === C_getTangent;

}

/**
 * The buffers of ExtrudeGeometry for an Array of shapes and stock's default UV generator.
 * Returns { position, uv (Float32Array), groups: [ lid count, side count ] per shape } or null
 * for stock. Calls options.extrudePath's getSpacedPoints / computeFrenetFrames as stock does.
 */
function extrudeBuffers_( shapes, options ) {

	const ns = shapes.length;
	if ( ns === 0 ) return null;

	// options, as in addShape
	const curveSegments = options.curveSegments !== undefined ? options.curveSegments : 12;
	const steps = options.steps !== undefined ? options.steps : 1;
	const depth = options.depth !== undefined ? options.depth : 1;
	let bevelEnabled = options.bevelEnabled !== undefined ? options.bevelEnabled : true;
	let bevelThickness = options.bevelThickness !== undefined ? options.bevelThickness : 0.2;
	let bevelSize = options.bevelSize !== undefined ? options.bevelSize : bevelThickness - 0.1;
	let bevelOffset = options.bevelOffset !== undefined ? options.bevelOffset : 0;
	let bevelSegments = options.bevelSegments !== undefined ? options.bevelSegments : 3;
	const extrudePath = options.extrudePath;

	if ( validDiv( steps ) === false || steps > 65536 || typeof depth !== 'number' ) return null;

	if ( extrudePath ) bevelEnabled = false; // bevels not supported for path extrusion

	if ( ! bevelEnabled ) {

		bevelSegments = 0;
		bevelThickness = 0;
		bevelSize = 0;
		bevelOffset = 0;

	}

	if ( typeof bevelThickness !== 'number' || typeof bevelSize !== 'number' || typeof bevelOffset !== 'number' ) return null;
	if ( typeof bevelSegments !== 'number' || ( bevelSegments | 0 ) !== bevelSegments || bevelSegments < 0 || bevelSegments > 4096 ) return null;

	let extrudePts = null, splineTube = null;

	if ( extrudePath ) {

		// Stock makes these two calls per shape, before it touches the shape; once gives the same result while they are
		// three's own code. A path of the user's is sampled as often as stock samples it: only for a single shape, and
		// only if the kernel will take that shape (staged again below: the sampling may use the same buffers).
		if ( stockPath( extrudePath ) === false && ( ns > 1 || stageShapes( shapes, curveSegments ) === false ) ) return null;

		busy = false;
		extrudePts = extrudePath.getSpacedPoints( steps );
		const isClosed = extrudePath.isCatmullRomCurve3 ? extrudePath.closed : false;
		splineTube = extrudePath.computeFrenetFrames( steps, isClosed );
		busy = true;
		if ( Array.isArray( extrudePts ) === false || splineTube === null || splineTube === undefined ) return null;
		if ( Array.isArray( splineTube.normals ) === false || Array.isArray( splineTube.binormals ) === false ) return null;

	}

	if ( stageShapes( shapes, curveSegments ) === false ) return null;
	if ( _sumPts < MIN_EXTRUDE ) return null;

	const layers = steps + 1 + 2 * bevelSegments;
	const sl = steps + bevelSegments * 2;
	const maxVerts = 6 * ( _sumPts + 2 * _sumHoles ) + 6 * _sumPts * sl;
	if ( maxVerts * 20 + _maxPts * layers * 24 > MAX_SCRATCH ) return null;

	const base = alloc( 0 );

	try {

		for ( let attempt = 0; ; attempt ++ ) {

			const mark = top;
			const prog = commitStage();
			const progs = alloc( ns * 4 );
			const results = alloc( ns * 12 );
			const pos = alloc( maxVerts * 12 ), uv = alloc( maxVerts * 8 );
			const mov = alloc( _maxPts * 16 ), tmp = alloc( _maxPts * 16 );
			const ph = alloc( _maxPts * layers * 24 );
			const ztab = alloc( bevelSegments * 8 ), bstab = alloc( bevelSegments * 8 );
			const rows = steps + 1;
			const pp = alloc( extrudePath ? rows * 72 : 0 );
			const params = shapeScratch();
			const P = params >>> 3;

			F64[ P + 10 ] = pos; F64[ P + 11 ] = uv; F64[ P + 12 ] = mov; F64[ P + 13 ] = ph;
			F64[ P + 14 ] = steps; F64[ P + 15 ] = depth; F64[ P + 16 ] = bevelEnabled ? 1 : 0;
			F64[ P + 17 ] = bevelSize; F64[ P + 18 ] = bevelOffset; F64[ P + 19 ] = bevelSegments;
			F64[ P + 20 ] = ztab; F64[ P + 21 ] = bstab; F64[ P + 22 ] = extrudePath ? 1 : 0;
			F64[ P + 23 ] = pp; F64[ P + 24 ] = pp + rows * 24; F64[ P + 25 ] = pp + rows * 48; F64[ P + 26 ] = tmp;
			F64[ P + 27 ] = bevelThickness; // the kernel fills ztab / bstab

			for ( let i = 0; i < ns; i ++ ) U32[ ( progs >>> 2 ) + i ] = prog + _offs[ i ] * 8;

			if ( extrudePath ) {

				const normals = splineTube.normals, binormals = splineTube.binormals;
				let o = pp >>> 3;

				for ( let k = 0; k < 3; k ++ ) {

					const src = k === 0 ? extrudePts : ( k === 1 ? normals : binormals );

					for ( let s = 0; s < rows; s ++, o += 3 ) {

						const v = src[ s ];
						if ( ! isNum3( v ) ) return null;
						const x = v.x, y = v.y, z = v.z;
						F64[ o ] = x; F64[ o + 1 ] = y; F64[ o + 2 ] = z;

					}

				}

			}

			let nv;

			try {

				shapeStats.crossings ++; slab.crossings ++;
				nv = K().shape_extrude_all( params, progs, ns, results );

			} catch ( e ) {

				const err = recover();
				free( mark );
				if ( err === 1 && attempt === 0 ) continue;
				shapeStats.stock ++;
				return null;

			}

			if ( nv < 0 ) {

				shapeStats.stock ++; return null;

			}

			const groups = new Array( ns * 2 );

			for ( let i = 0, r = results >>> 2; i < ns; i ++, r += 3 ) {

				groups[ i * 2 ] = U32[ r + 1 ];
				groups[ i * 2 + 1 ] = U32[ r + 2 ];

			}

			return {
				position: F32.slice( pos >>> 2, ( pos >>> 2 ) + nv * 3 ),
				uv: F32.slice( uv >>> 2, ( uv >>> 2 ) + nv * 2 ),
				groups
			};

		}

	} finally {

		free( base );

	}

}

// ---- TubeGeometry ----------------------------------------------------------------------------------

const MIN_TUBE = ALWAYS ? 0 : 0; // CatmullRomCurve3 2 x 3 is x4.5, QuadraticBezierCurve3 2 x 3 x2.0 (node, bench-node.mjs)
const MIN_TUBE_LINE = ALWAYS ? 0 : 16; // a LineCurve3 tube of 2 x 3 measured x0.81 and x1.18, 1 x 3 x0.92; from 3 x 3 (16 vertices) x1.11 up

/**
 * TubeGeometry for a stock 3D curve: frames and buffers.
 * Returns { tangents, normals, binormals (Arrays of Vector3), index, position, normal, uv } or null.
 */
function tubeBuffers_( path, tubularSegments, radius, radialSegments, closed ) {

	if ( path === null || path === undefined || path.computeFrenetFrames !== C_computeFrenetFrames ) return null;
	if ( validDiv( tubularSegments ) === false || validDiv( radialSegments ) === false || typeof radius !== 'number' ) return null;
	if ( typeof closed !== 'boolean' ) return null;
	const rows = tubularSegments + 1, cols = radialSegments + 1;
	const nv = rows * cols;
	if ( nv < MIN_TUBE || nv * 56 > MAX_SCRATCH ) return null;

	const kind = kindOf( path );
	if ( kind < 10 || ( kind === K_LINE3 && nv < MIN_TUBE_LINE ) ) return null;
	const mode = spacedMode( path, kind );
	if ( mode === 0 ) return null;

	const base = alloc( 0 );

	try {

		// path.computeFrenetFrames( tubularSegments, closed )
		if ( framesInScratch( path, kind, tubularSegments, closed ) === false ) return null;
		const tan = _tan, nrm = _nrm, bin = _bin;

		// P = path.getPointAt( i / tubularSegments ): the arc-length table is the one the frames just used
		const desc = commitStage(); // staged by framesInScratch
		let lp = 0;

		if ( mode === 2 ) {

			busy = false;
			const lengths = path.getLengths();
			busy = true;
			if ( ( lp = commitLengths( lengths ) ) < 0 ) return null;

		}

		const pts = alloc( rows * 24 );
		const sin = alloc( cols * 8 ), cos = alloc( cols * 8 );
		const pos = alloc( nv * 12 ), onrm = alloc( nv * 12 ), uv = alloc( nv * 8 );
		const ni = tubularSegments * radialSegments * 6;
		const idx = alloc( ni * 4 );

		shapeStats.crossings ++; slab.crossings ++;
		K().shape_curve_spaced( desc, lp, _il, tubularSegments, pts );

		shapeStats.crossings ++; slab.crossings ++;
		K().shape_tube( pts, nrm, bin, sin, cos, radius, tubularSegments, radialSegments, closed ? 1 : 0, pos, onrm, uv, idx );

		const i0 = idx >>> 2;

		return {
			tangents: readPoints( tan, rows, false ),
			normals: readPoints( nrm, rows, false ),
			binormals: readPoints( bin, rows, false ),
			index: nv - 1 >= 65535 ? U32.slice( i0, i0 + ni ) : new Uint16Array( U32.subarray( i0, i0 + ni ) ),
			position: F32.slice( pos >>> 2, ( pos >>> 2 ) + nv * 3 ),
			normal: F32.slice( onrm >>> 2, ( onrm >>> 2 ) + nv * 3 ),
			uv: F32.slice( uv >>> 2, ( uv >>> 2 ) + nv * 2 )
		};

	} finally {

		free( base );

	}

}

// ---- ShapePath.toShapes ----------------------------------------------------------------------------

const MIN_CLASSIFY = ALWAYS ? 0 : 0;

/**
 * The subpath analysis of ShapePath.toShapes (sampling, areas, containment, fill rule).
 * Returns an Int32Array of [ subPath index, role (0 excluded, 1 outer, 2 hole), container
 * (position in this list or - 1) ] per retained entry, largest area first, or null for stock.
 */
function classifySubPaths_( subPaths, evenodd ) {

	if ( Array.isArray( subPaths ) === false ) return null;
	const n = subPaths.length;
	if ( n === 0 ) return null;

	sn = 0;
	sneed( 1 );
	S[ sn ++ ] = n;
	let bound = 0;

	for ( let i = 0; i < n; i ++ ) {

		const sp = subPaths[ i ];
		if ( sp === null || sp === undefined || sp.getPoints !== PATH_getPoints ) return null;
		const b = stageRing( sp, 12 ); // subPath.getPoints(): divisions = 12
		if ( b < 0 ) return null;
		bound += b;

	}

	if ( bound < MIN_CLASSIFY || bound * 16 > MAX_SCRATCH ) return null;

	const base = alloc( 0 );

	try {

		const prog = commitStage();
		const pts = alloc( bound * 16 );
		const entries = alloc( n * 88 );
		const order = alloc( n * 8 );
		const out = alloc( n * 12 );
		shapeStats.crossings ++; slab.crossings ++;
		const ne = K().shape_classify( prog, evenodd ? 1 : 0, pts, entries, order, out );
		if ( ne < 0 ) {

			shapeStats.stock ++; return null;

		}

		return slab.I32.slice( out >>> 2, ( out >>> 2 ) + ne * 3 );

	} finally {

		free( base );

	}

}

/** Hands a typed array the kernel produced to a freshly made (empty) BufferAttribute, without the copy its constructor would make. */
export function adoptArray( attribute, array ) {

	attribute.array = array;
	attribute.count = array.length / attribute.itemSize;
	return attribute;

}

// bench hook: ShapeUtils.area through the kernel (copy in, one call). Not routed: see the report.
function _areaKernel_( contour ) {

	const n = contour.length;
	const base = alloc( 0 );
	const ptr = alloc( n * 16 );
	let o = ptr >>> 3;
	for ( let i = 0; i < n; i ++, o += 2 ) {

		const p = contour[ i ], x = p.x, y = p.y;
		F64[ o ] = x; F64[ o + 1 ] = y;

	}

	const a = K().shape_area( ptr, n );
	free( base );
	return a;

}

// test hook
export function _shapeKernel() {

	return { ex: K(), memory: slab.memory };

}

// ---- doors ---------------------------------------------------------------------------------------

const earcutDoor = /*@__PURE__*/ door( earcutFlat_ );

/**
 * Earcut.triangulate's door. The size and type checks come before anything else, so that a polygon
 * under the minimum size costs stock only these few comparisons (it is a 0.2 microsecond call there).
 */
export function earcutFlat( data, holeIndices, dim ) {

	if ( dim !== 2 || ( Array.isArray( data ) === false && ! ( data instanceof Float64Array ) && ! ( data instanceof Float32Array ) ) ) return null;
	if ( data.length < MIN_EARCUT * 2 ) return declined();
	if ( shapeOn() === false ) return null;
	return earcutDoor( data, holeIndices, dim );

}

const ringsDoor = /*@__PURE__*/ door( triangulateRings_ );

/** ShapeUtils.triangulateShape's door: the cheap size check first (see earcutFlat). */
export function triangulateRings( contour, holes ) {

	if ( Array.isArray( contour ) === false || Array.isArray( holes ) === false ) return null;
	let n = contour.length;
	for ( let i = 0, nh = holes.length; i < nh && n < MIN_EARCUT_RINGS; i ++ ) n += holes[ i ] ? holes[ i ].length | 0 : 0;
	if ( n < MIN_EARCUT_RINGS ) return declined();
	if ( shapeOn() === false ) return null;
	return ringsDoor( contour, holes );

}

export const shapeGeometryBuffers = /*@__PURE__*/ door( shapeGeometryBuffers_ );
export const extrudeBuffers = /*@__PURE__*/ door( extrudeBuffers_ );
export const tubeBuffers = /*@__PURE__*/ door( tubeBuffers_ );
export const classifySubPaths = /*@__PURE__*/ door( classifySubPaths_ );
export const _areaKernel = /*@__PURE__*/ door( _areaKernel_ );
const curvePoints = /*@__PURE__*/ door( curvePoints_ );
const curveLengths = /*@__PURE__*/ door( curveLengths_ );
const curveSpaced = /*@__PURE__*/ door( curveSpaced_ );
const curveFrames = /*@__PURE__*/ door( curveFrames_ );
const pathPoints = /*@__PURE__*/ door( pathPoints_ );
const pathSpaced = /*@__PURE__*/ door( pathSpaced_ );

// The hooks Curve.js and CurvePath.js call. Every size and kind check that can decline comes before
// shapeOn() and the door, so that a declined call costs stock only these comparisons.
function curveWorth( curve, divisions, floor, table ) {

	if ( validDiv( divisions ) === false || divisions < floor ) return false;
	const kind = kindOf( curve );
	return kind !== 0 && divisions >= ( table[ kind ] | 0 );

}

// Lower bound of the points CurvePath.getPoints( divisions ) makes, as stageRing counts them, without staging.
function pathWorth( path, divisions ) {

	const curves = path.curves;
	if ( Array.isArray( curves ) === false ) return false;
	let bound = 1;

	for ( let i = 0, n = curves.length; i < n && bound < MIN_PATH; i ++ ) {

		const c = curves[ i ];
		if ( c === null || c === undefined ) return false;
		bound += ( c.isEllipseCurve ? divisions * 2 : ( c.isLineCurve || c.isLineCurve3 ) ? 1 : c.isSplineCurve ? divisions * c.points.length : divisions ) + 1;

	}

	return bound >= MIN_PATH;

}

const curvePointsHook = ( c, d ) => curveWorth( c, d, MIN_POINTS, MIN_POINTS_K ) ? ( shapeOn() ? curvePoints( c, d ) : null ) : declined();
const curveLengthsHook = ( c, d ) => curveWorth( c, d, MIN_LENGTHS, MIN_LENGTHS_K ) ? ( shapeOn() ? curveLengths( c, d ) : null ) : declined();
const curveSpacedHook = ( c, d ) => curveWorth( c, d, MIN_SPACED, MIN_SPACED_K ) ? ( shapeOn() ? curveSpaced( c, d ) : null ) : declined();
const pathPointsHook = ( p, d ) => pathWorth( p, d ) ? ( shapeOn() ? pathPoints( p, d ) : null ) : declined();

// A call copies every curve's arc-length table: with 4 curves the kernel wins from about 18 points (Mac), and each curve
// more costs it about 4.
const pathSpacedHook = ( p, d ) => validDiv( d ) && ( ALWAYS || ( Array.isArray( p.curves ) && d >= 12 + 6 * p.curves.length ) ) ? ( shapeOn() ? pathSpaced( p, d ) : null ) : declined();

// Curve.js cannot import this module (it imports the curve classes), so the curve samplers are handed to it
// through its `_3rs` slots: on the first call through any door of this organ, never on import (SEAM.md bundle
// rules). Until then a lone curve samples on stock JS; results are the same either way, only the clock differs.
function hookCurves() {

	_hooked = true;
	_3rs.getPoints = curvePointsHook;
	_3rs.getLengths = curveLengthsHook;
	_3rs.getSpacedPoints = curveSpacedHook;
	_3rs.frames = curveFrames;
	_3rs.pathPoints = pathPointsHook;
	_3rs.pathSpaced = pathSpacedHook;

}
