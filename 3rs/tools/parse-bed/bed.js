// 3rs parse organ: page side of the differential and speed bed. Driven by ../parse-bed.mjs.
// Every case is parsed twice on the same bytes, organ off (stock) and organ on, and the two
// outcomes (result tree, thrown error, console output) are compared bit for bit.

const { parseStats } = new URLSearchParams( location.search ).get( 'three' ) ? { parseStats: { files: 0 } } : await import( '/examples/jsm/wasm/parse.js' ); // ?three=<prefix>: another tree, no organ
import { formats } from './formats.js';
import { L } from './loaders.js';
import { differ, capture } from './compare.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { MeshBasicMaterial } from 'three';

Object.assign( L, { STLLoader, PLYLoader, OBJLoader, MeshBasicMaterial } );

let policy = false; // cold mode measures with the first-parse policy in force

function setOrgan( on ) {

	if ( ! globalThis.__3RS ) globalThis.__3RS = {};
	globalThis.__3RS.off = on ? [] : [ 'parse' ];
	globalThis.__3RS.alwaysWasm = ! policy; // the first-parse policy would send small and first files to stock

}

function outcome( parse, data, on ) {

	setOrgan( on );
	try { return capture( parse, data ); } finally { setOrgan( true ); }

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

// a real file as the bench input (cold-files mode of ../parse-bed.mjs)
async function loadFile( url, format ) {

	const res = await fetch( url );
	const data = format === 'obj' ? await res.text() : await res.arrayBuffer();
	window.__bench = { parse: formats[ format ].parse, data };
	return { bytes: typeof data === 'string' ? data.length : data.byteLength };

}

window.bed = { loadFile, setPolicy: p => { policy = p; }, diffFiles, diffSet, makeBench, runBench, holdOne, sets: f => Object.keys( formats[ f ].sets ), benches: f => Object.keys( formats[ f ].bench ), stats: () => ( { ...parseStats } ) };
window.bedReady = true;
