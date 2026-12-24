// Replays every oracle fixture against one tree under one __3RS configuration. Prints one JSON object.
//   node oracle-worker.mjs <tree> <oracleDir> '<__3RS json>'
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';

const [ tree, oracleDir, cfgJson ] = process.argv.slice( 2 );
const t0 = Date.now();
globalThis.__3RS = JSON.parse( cfgJson || '{}' );
register( new URL( './three-resolve.mjs', import.meta.url ), { data: { entry: pathToFileURL( path.join( tree, 'src/Three.js' ) ).href } } );
for ( const k of [ 'warn', 'error', 'log', 'info' ] ) console[ k ] = () => {};

const THREE = await import( 'three' );
await ( await import( '../pages/organs.js' ) ).organsHere( pathToFileURL( tree ).href + '/' ); // fetched organs: there from the first case on
const { ops } = await import( pathToFileURL( path.join( oracleDir, 'ops/index.mjs' ) ).href );
const { parse, wire } = await import( pathToFileURL( path.join( oracleDir, 'lib/codec.mjs' ) ).href );
const manifest = parse( fs.readFileSync( path.join( oracleDir, 'fixtures/manifest.json' ), 'utf8' ) );

// Tolerance classes, from 3rs/oracle/README.md "Recommended tolerances". `exact` admits nothing.
const DISCRETE = new Set( [ 'faceIndex', 'a', 'b', 'c', 'materialIndex', 'index', 'object', 'itemSize', 'start', 'count' ] );
function within( tol, a, e, key, edge ) {

	const d = Math.abs( a - e ), scale = Math.max( 1, Math.abs( a ), Math.abs( e ) );
	if ( ! ( d === d ) ) return false; // NaN against a number, or opposite infinities
	if ( a === e ) return true; // -0 against +0
	switch ( tol ) {

		case 'ulp': return d <= 1e-12 * scale;
		case 'cond': return d <= ( edge ? 1e-6 : 1e-9 );
		case 'f32': return ! DISCRETE.has( key ) && d <= 1e-6 * scale;
		case 'ray': return ! DISCRETE.has( key ) && d <= 1e-9 * scale;
		default: return false;

	}

}

// st: { exact, ok, maxAbs, where }
function compare( a, e, tol, edge, key, where, st ) {

	if ( typeof a === 'number' && typeof e === 'number' ) {

		if ( Object.is( a, e ) ) return;
		st.exact = false;
		const d = Math.abs( a - e );
		if ( d === d && d > st.maxAbs ) st.maxAbs = d;
		if ( ! within( tol, a, e, key, edge ) && st.ok ) { st.ok = false; st.where = `${where}: got ${a}, expected ${e}`; }
		return;

	}

	const bad = why => { st.exact = false; if ( st.ok ) { st.ok = false; st.where = `${where}: ${why}`; } };
	if ( typeof a !== typeof e || ( a === null ) !== ( e === null ) || Array.isArray( a ) !== Array.isArray( e ) ) return bad( 'different type' );
	if ( a === null || typeof a !== 'object' ) { if ( a !== e ) bad( `got ${JSON.stringify( a )}, expected ${JSON.stringify( e )}` ); return; }
	if ( Array.isArray( a ) ) {

		if ( a.length !== e.length ) return bad( `length ${a.length}, expected ${e.length}` );
		for ( let i = 0; i < a.length; i ++ ) compare( a[ i ], e[ i ], tol, edge, typeof a[ i ] === 'number' && where.endsWith( '.index' ) ? 'index' : null, `${where}[${i}]`, st );
		return;

	}

	const ka = Object.keys( a ), ke = Object.keys( e );
	if ( ka.length !== ke.length || ke.some( k => ! ( k in a ) ) ) return bad( 'different keys' );
	for ( const k of ke ) compare( a[ k ], e[ k ], tol, edge, k, `${where}.${k}`, st );

}

const out = { three: THREE.REVISION, cases: 0, bitExact: 0, drift: [], failed: [], byClass: {}, maxAbsDiff: 0, problems: [] };
for ( const f of manifest.files ) {

	const cases = parse( fs.readFileSync( path.join( oracleDir, 'fixtures', f.path ), 'utf8' ) );
	if ( cases.length !== f.cases ) out.problems.push( `${f.path}: ${cases.length} cases, manifest says ${f.cases}` );
	for ( const c of cases ) {

		out.cases ++;
		const op = ops[ c.op ], sig = manifest.ops[ c.op ];
		const tol = ( sig && sig.tol ) || 'exact';
		const cls = out.byClass[ tol ] = out.byClass[ tol ] || { cases: 0, bitExact: 0, drift: 0, failed: 0 };
		cls.cases ++;
		const st = { exact: true, ok: true, maxAbs: 0, where: '' };
		if ( ! op || ! sig ) { st.exact = st.ok = false; st.where = `unknown op ${c.op}`; } else {

			try { compare( wire( op.run( c.inputs ) ), c.expected, tol, ( c.tags || [] ).includes( 'edge' ), null, '$', st ); } catch ( e ) { st.exact = st.ok = false; st.where = 'threw: ' + String( e.message ).slice( 0, 200 ); }

		}

		if ( st.maxAbs > out.maxAbsDiff ) out.maxAbsDiff = st.maxAbs;
		if ( st.exact ) { out.bitExact ++; cls.bitExact ++; } else if ( st.ok ) { cls.drift ++; out.drift.push( { id: c.id, tol, maxAbs: st.maxAbs } ); } else { cls.failed ++; out.failed.push( { id: c.id, tol, where: st.where, maxAbs: st.maxAbs } ); }

	}

}

if ( out.cases !== manifest.totals.cases ) out.problems.push( `replayed ${out.cases} cases, manifest says ${manifest.totals.cases}` );
out.ms = Date.now() - t0;
process.stdout.write( JSON.stringify( out ) );
