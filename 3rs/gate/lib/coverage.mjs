// Component: coverage. How much of the gate's own workload (pages/coverage.js) each organ does in wasm, against
// the organ reference (run.mjs --organ-base). An organ may decline any input to the stock JS path (SEAM.md §6),
// and a change that only declines more can pass every equality check while moving work back to JS. So:
//
//   every organ glue module (src/wasm/<organ>.js, examples/jsm/wasm/<organ>.js) exports
//       coverage = { handled: 0, declined: 0 }
//   and counts, where it decides, the units of work its wasm path did and those it handed to three's JS.
//
// Fails when an organ's handled share (handled / (handled + declined)) on the workload drops by more than
// TOLERANCE against the reference, when an organ that counted at the reference no longer exports a counter or is
// no longer reached, or when the workload throws on the working tree where it did not at the reference.
import fs from 'node:fs';
import path from 'node:path';
import { launch, serve, gitOk, cacheGet, cacheSet, GATE_DIR, portAt } from './common.mjs';

export const TOLERANCE = 0.03; // three points of share
const VERSION = 2; // of pages/coverage.js: bump when the workload changes, so cached reference results are not reused

// organ name -> module path, for a tree on disk or a commit
export function organModules( files ) {

	const out = {};
	for ( const f of files ) {

		const m = /^(src\/wasm|examples\/jsm\/wasm)\/([A-Za-z0-9_-]+)\.js$/.exec( f );
		if ( ! m || f.endsWith( '.wasm.js' ) ) continue;
		out[ m[ 2 ] === 'slab' ? 'matrix' : m[ 2 ] ] = f;

	}

	return out;

}

function listTree( tree ) {

	const files = [];
	for ( const d of [ 'src/wasm', 'examples/jsm/wasm' ] ) if ( fs.existsSync( path.join( tree, d ) ) ) for ( const f of fs.readdirSync( path.join( tree, d ) ) ) files.push( d + '/' + f );
	return files;

}

async function measure( browser, srv, prefix, modules ) {

	const page = await browser.newPage();
	try {

		await page.goto( `${srv.url}/@gate/organ.html?t=${encodeURIComponent( prefix )}` );
		const urls = Object.fromEntries( Object.entries( modules ).map( ( [ k, f ] ) => [ k, prefix + f ] ) );
		return await page.evaluate( async ( t, urls ) => ( await import( '/@gate/coverage.js' ) ).run( t, urls ), prefix, urls );

	} catch ( e ) {

		return { error: String( e && e.message || e ).split( '\n' )[ 0 ].slice( 0, 300 ) };

	} finally {

		await page.close().catch( () => {} );

	}

}

export async function coverage( ctx ) {

	const ref = ctx.organBase;
	const headModules = organModules( listTree( ctx.tree ) );
	const refModules = organModules( ( gitOk( ctx.tree, 'ls-tree', '-r', '--name-only', ref.sha, 'src/wasm', 'examples/jsm/wasm' ) || '' ).split( '\n' ) );
	const key = 'coverage-v' + VERSION;
	let refRes = cacheGet( ctx, ref.sha, key );

	const srv = await serve( [ [ '/@gate/', path.join( GATE_DIR, 'pages' ) ], [ '/@head/', ctx.tree ], [ '/@ref/', 'git:' + ref.sha ] ], portAt( ctx, 9 ), { gitDir: ctx.tree } );
	const browser = await launch( ctx, 'swiftshader' );
	let head;
	try {

		[ head, refRes ] = await Promise.all( [ measure( browser, srv, '/@head/', headModules ), refRes ? refRes : measure( browser, srv, '/@ref/', refModules ) ] );

	} finally {

		await browser.close();
		srv.close();

	}

	if ( ! refRes.error && ! cacheGet( ctx, ref.sha, key ) ) cacheSet( ctx, ref.sha, key, refRes );
	if ( head.error ) return { status: 'error', summary: 'the workload page failed: ' + head.error, ref, rows: [] };

	const share = c => c && c.handled + c.declined > 0 ? c.handled / ( c.handled + c.declined ) : null;
	const rows = [];
	const names = [ ...new Set( [ ...Object.keys( refRes.organs || {} ), ...Object.keys( head.organs ) ] ) ].sort();
	for ( const name of names ) {

		const h = head.organs[ name ], r = refRes.organs ? refRes.organs[ name ] : undefined;
		const row = { organ: name, head: h === undefined ? null : h, ref: r === undefined ? null : r, headShare: share( h ), refShare: share( r ), problem: null };
		if ( r && r.handled + r.declined > 0 ) {

			if ( ! h ) row.problem = h === undefined ? 'the organ module is gone' : 'no longer exports a coverage counter';
			else if ( h.handled + h.declined === 0 ) row.problem = 'no longer reached by the workload';
			else if ( row.headShare < row.refShare - TOLERANCE ) row.problem = `handled share fell from ${( row.refShare * 100 ).toFixed( 1 )}% to ${( row.headShare * 100 ).toFixed( 1 )}%`;

		}

		rows.push( row );

	}

	const refErrors = new Set( refRes.errors || [] );
	const newErrors = head.errors.filter( e => ! refErrors.has( e ) );
	const bad = rows.filter( r => r.problem );
	const status = bad.length || newErrors.length ? 'fail' : 'pass';
	const counted = rows.filter( r => r.head && r.head.handled + r.head.declined > 0 );
	const summary = ( refRes.error ? `reference ${ref.sha.slice( 0, 9 )} could not be measured (${refRes.error}); ` : '' )
		+ `${counted.length} organs counted: ` + counted.map( r => `${r.organ} ${( r.headShare * 100 ).toFixed( 0 )}%` + ( r.refShare !== null ? ` (${( r.refShare * 100 ).toFixed( 0 )}%)` : '' ) ).join( ', ' )
		+ ( bad.length ? `; ${bad.map( r => r.organ + ': ' + r.problem ).join( '; ' )}` : '' )
		+ ( newErrors.length ? `; the workload throws: ${newErrors.join( '; ' ).slice( 0, 300 )}` : '' )
		+ ( rows.some( r => r.refShare === null && r.headShare !== null ) && ! refRes.error ? `; no reference count for ${rows.filter( r => r.refShare === null && r.headShare !== null ).map( r => r.organ ).join( ', ' )}` : '' );
	return { status, summary, ref, tolerance: TOLERANCE, rows, errors: head.errors, refErrors: refRes.errors || [], refError: refRes.error || null };

}
