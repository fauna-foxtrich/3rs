// 3rs parse organ: page side of the differential and speed bed. Driven by ../parse-bed.mjs.
// Every case is parsed twice on the same bytes, organ off (stock) and organ on, and the two
// outcomes (result tree, thrown error, console output) are compared bit for bit.

import { parseStats } from '/examples/jsm/wasm/parse.js';
import { formats } from './formats.js';

// ---- snapshot and compare ---------------------------------------------------------------------

function snap( v, depth = 0 ) {

	if ( v === null || typeof v !== 'object' ) return typeof v === 'function' ? '[function]' : v;
	if ( ArrayBuffer.isView( v ) ) return v;
	if ( depth > 40 ) return '[deep]';
	if ( Array.isArray( v ) ) return v.map( x => snap( x, depth + 1 ) );

	const o = { __class: v.constructor ? v.constructor.name : null };

	if ( v.isObject3D ) { // slab-backed in 3rs: read through the public interface

		o.type = v.type; o.name = v.name; o.visible = v.visible; o.userData = snap( v.userData, depth + 1 );
		o.matrix = Float64Array.from( v.matrix.elements );
		o.position = [ v.position.x, v.position.y, v.position.z ];
		if ( v.materialLibraries !== undefined ) o.materialLibraries = snap( v.materialLibraries, depth + 1 );
		if ( v.geometry !== undefined ) o.geometry = snap( v.geometry, depth + 1 );
		if ( v.material !== undefined ) o.material = snap( v.material, depth + 1 );
		o.children = v.children.map( x => snap( x, depth + 1 ) );
		return o;

	}

	for ( const k of Object.keys( v ) ) {

		if ( k === 'uuid' || k === 'parent' ) continue;
		o[ k ] = snap( v[ k ], depth + 1 );

	}

	return o;

}

// returns null when equal, else a path describing the first difference
function differ( a, b, path = '' ) {

	if ( ArrayBuffer.isView( a ) || ArrayBuffer.isView( b ) ) {

		if ( ! ArrayBuffer.isView( a ) || ! ArrayBuffer.isView( b ) ) return path + ': typed array vs not';
		if ( a.constructor !== b.constructor ) return `${path}: ${a.constructor.name} vs ${b.constructor.name}`;
		if ( a.length !== b.length ) return `${path}: length ${a.length} vs ${b.length}`;
		const x = new Uint8Array( a.buffer, a.byteOffset, a.byteLength ), y = new Uint8Array( b.buffer, b.byteOffset, b.byteLength );
		for ( let i = 0; i < x.length; i ++ ) if ( x[ i ] !== y[ i ] ) {

			const e = Math.floor( i / a.BYTES_PER_ELEMENT );
			const hex = u => Array.from( u.subarray( e * a.BYTES_PER_ELEMENT, ( e + 1 ) * a.BYTES_PER_ELEMENT ) ).reverse().map( v => v.toString( 16 ).padStart( 2, '0' ) ).join( '' );
			return `${path}[${e}]: ${a[ e ]} (${hex( x )}) vs ${b[ e ]} (${hex( y )})`;

		}

		return null;

	}

	if ( a === null || b === null || typeof a !== 'object' || typeof b !== 'object' ) {

		return Object.is( a, b ) ? null : `${path}: ${String( a )} vs ${String( b )}`;

	}

	if ( Array.isArray( a ) !== Array.isArray( b ) ) return path + ': array vs object';
	const ka = Object.keys( a ), kb = Object.keys( b );
	if ( ka.length !== kb.length || ka.some( ( k, i ) => k !== kb[ i ] ) ) return `${path}: keys [${ka}] vs [${kb}]`;

	for ( const k of ka ) {

		const d = differ( a[ k ], b[ k ], path + '.' + k );
		if ( d !== null ) return d;

	}

	return null;

}

function setOrgan( on ) {

	if ( ! globalThis.__3RS ) globalThis.__3RS = {};
	globalThis.__3RS.off = on ? [] : [ 'parse' ];

}

function outcome( parse, data, on ) {

	setOrgan( on );
	const logs = [];
	const saved = {};

	for ( const m of [ 'log', 'warn', 'error', 'info' ] ) {

		saved[ m ] = console[ m ];
		console[ m ] = ( ...args ) => logs.push( m + ': ' + args.map( x => x !== null && typeof x === 'object' ? '[' + ( x.constructor ? x.constructor.name : 'object' ) + ']' : String( x ) ).join( ' ' ) );

	}

	const out = { result: null, error: null, logs };

	try {

		out.result = snap( parse( data ) );

	} catch ( e ) {

		out.error = e.name; // messages of engine-thrown RangeErrors name sizes; the class is what callers see

	} finally {

		for ( const m in saved ) console[ m ] = saved[ m ];
		setOrgan( true );

	}

	return out;

}

// one case: returns { ok, fast, detail }
function compareCase( fmt, c ) {

	const parse = c.parse || fmt.parse;
	const stock = outcome( parse, c.data, false );
	const before = parseStats.files;
	const ours = outcome( parse, c.data, true );
	const fast = parseStats.files > before;
	const d = differ( stock, ours, '' );
	return { ok: d === null, fast, threw: stock.error !== null, detail: d };

}

function summarise( name, results ) {

	const bad = results.filter( r => ! r.ok );
	return {
		set: name,
		cases: results.length,
		identical: results.length - bad.length,
		fastPath: results.filter( r => r.fast ).length,
		stockThrew: results.filter( r => r.threw ).length,
		failures: bad.slice( 0, 8 ).map( r => r.name + ' ' + r.detail )
	};

}

async function diffFiles( format ) {

	const fmt = formats[ format ];
	const results = [];

	for ( const url of fmt.files ) {

		const response = await fetch( url );
		const data = fmt.text ? await response.text() : await response.arrayBuffer();
		results.push( { name: url, ...compareCase( fmt, { data } ) } );

	}

	return summarise( format + ' example files', results );

}

function diffSet( format, set, seed, count ) {

	const fmt = formats[ format ];
	const results = [];

	for ( let i = 0; i < count; i ++ ) {

		if ( globalThis.gc ) globalThis.gc();
		const c = fmt.sets[ set ]( seed + i, i );
		results.push( { name: `${set}#${seed + i} ${c.name || ''}`, ...compareCase( fmt, c ) } );

	}

	return summarise( `${format} ${set}`, results );

}

// ---- speed --------------------------------------------------------------------------------------

const median = a => { const s = [ ...a ].sort( ( x, y ) => x - y ); return s.length % 2 ? s[ ( s.length - 1 ) / 2 ] : ( s[ s.length / 2 - 1 ] + s[ s.length / 2 ] ) / 2; };

function timeOnce( parse, data, on ) {

	setOrgan( on );
	if ( globalThis.gc ) globalThis.gc();
	const t0 = performance.now();
	let r;
	try { r = parse( data ); } catch ( e ) { r = null; }
	const t = performance.now() - t0;
	setOrgan( true );
	return r === null ? NaN : t;

}

function makeBench( format, variant, triangles ) {

	const fmt = formats[ format ];
	const c = fmt.bench[ variant ]( triangles );
	window.__bench = { parse: c.parse || fmt.parse, data: c.data };
	return { bytes: typeof c.data === 'string' ? c.data.length : c.data.byteLength };

}

function runBench( reps, warm, which ) {

	const { parse, data } = window.__bench;
	const stock = [], ours = [];
	// the first parse of this input in this page: fresh memory on both sides
	const first = warm > 0 ? { stock: timeOnce( parse, data, false ), ours: timeOnce( parse, data, true ) } : null;
	for ( let i = 1; i < warm; i ++ ) { timeOnce( parse, data, false ); timeOnce( parse, data, true ); }

	for ( let i = 0; i < reps; i ++ ) {

		if ( which !== 'ours' ) stock.push( timeOnce( parse, data, false ) );
		if ( which !== 'stock' ) ours.push( timeOnce( parse, data, true ) );

	}

	return { stock: median( stock ), ours: median( ours ), first, stockAll: stock, oursAll: ours };

}

// parses once and keeps the result alive so the driver can read the process's peak memory
function holdOne( on ) {

	const { parse, data } = window.__bench;
	setOrgan( on );
	try { window.__held = parse( data ); } catch ( e ) { window.__held = String( e ); }
	setOrgan( true );
	return typeof window.__held === 'string' ? window.__held : 'ok';

}

window.bed = { diffFiles, diffSet, makeBench, runBench, holdOne, sets: f => Object.keys( formats[ f ].sets ), benches: f => Object.keys( formats[ f ].bench ), stats: () => ( { ...parseStats } ) };
window.bedReady = true;
