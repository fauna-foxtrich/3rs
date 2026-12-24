// Component: bundle. Tree-shaking budget for a few small apps (lib/bundle-entries.mjs), built with rollup and
// terser from the working tree and from the organ reference (run.mjs --organ-base: the merge-base with trunk, so
// that 3rs is compared with 3rs, not with stock r187, which has no organs at all).
//
// Fails when, for any entry,
//   - the bundle contains an embedded wasm module (`<NAME>_WASM_HEX`, `_BASE64` before 2026-12-23) the reference's did not, or
//   - it is more than BUDGET bytes larger than the reference's, minified and gzipped,
// unless the change declares it, the way a draw-stream change does: a line added to 3rs/BUNDLE-CHANGES.md
//     <entry name or *>: +<N> KB <reason>        raises that entry's budget to N KB
//     <entry name or *>: +<MODULE> <reason>      allows that wasm module in that entry (e.g. `+Raycaster: +GEOM ...`)
// or the flag --bundle-grows (the workflow can pass it for a label), which excuses everything and says so.
import fs from 'node:fs';
import path from 'node:path';
import { sh, gitOk, refTree, cacheGet, cacheSet, GATE_DIR } from './common.mjs';
import { VERSION, ENTRIES } from './bundle-entries.mjs';

export const BUDGET = 2048; // bytes, min+gzip, per entry
export const LEDGER = '3rs/BUNDLE-CHANGES.md';

async function measure( tree ) {

	const r = await sh( process.execPath, [ path.join( GATE_DIR, 'lib/bundle-worker.mjs' ), tree ], { timeout: 5 * 60000 } );
	try { return JSON.parse( r.stdout ); } catch ( e ) { return { error: ( r.stderr || r.stdout ).trim().split( '\n' ).slice( - 5 ).join( '\n' ) }; }

}

function ledgerLines( text ) {

	return ( text || '' ).split( '\n' ).map( l => l.trim() ).filter( l => l && ! l.startsWith( '#' ) );

}

// what the change declares: lines in the ledger now that were not there at the reference
export function bundleDeclarations( ctx, refSha ) {

	const file = path.join( ctx.tree, LEDGER );
	const now = fs.existsSync( file ) ? ledgerLines( fs.readFileSync( file, 'utf8' ) ) : [];
	const before = new Set( ledgerLines( gitOk( ctx.tree, 'show', `${refSha}:${LEDGER}` ) ) );
	const budgets = {}, modules = {}, lines = [];
	for ( const l of now.filter( x => ! before.has( x ) ) ) {

		const m = /^[-*\s]*`?(.+?)`?\s*:\s*\+\s*(?:(\d+(?:\.\d+)?)\s*KB\b|([A-Z][A-Z0-9_]*)\b)/.exec( l );
		if ( ! m ) continue;
		lines.push( l );
		const entry = m[ 1 ].trim();
		if ( m[ 2 ] !== undefined ) budgets[ entry ] = Math.max( budgets[ entry ] || 0, Math.round( Number( m[ 2 ] ) * 1024 ) );
		else ( modules[ entry ] = modules[ entry ] || [] ).push( m[ 3 ] );

	}

	return { budgets, modules, lines };

}

export async function bundle( ctx ) {

	const ref = ctx.organBase;
	const key = 'bundle-v' + VERSION;
	let refRes = cacheGet( ctx, ref.sha, key );
	const headP = measure( ctx.tree );
	if ( ! refRes || refRes.error ) {

		refRes = await measure( await refTree( ctx, ref.sha ) );
		if ( ! refRes.error && ! Object.values( refRes ).some( e => e.error ) ) cacheSet( ctx, ref.sha, key, refRes );

	}

	const head = await headP;
	if ( head.error ) return { status: 'error', summary: 'bundle build failed: ' + head.error.split( '\n' ).pop(), ref: ref, rows: [] };

	const decl = bundleDeclarations( ctx, ref.sha );
	const waived = ctx.bundleGrows === true;
	const rows = [];
	let failing = 0, excused = 0;
	for ( const name of Object.keys( ENTRIES ) ) {

		const h = head[ name ], b = refRes.error ? null : refRes[ name ];
		const row = { entry: name, head: h, ref: b || null, delta: null, newWasm: [], budget: BUDGET, problems: [], declared: [] };
		if ( ! h || h.error ) { row.problems.push( 'does not build: ' + ( h ? h.error : 'missing' ) ); failing ++; rows.push( row ); continue; }
		if ( b && ! b.error ) {

			row.delta = h.gzip - b.gzip;
			row.budget = Math.max( BUDGET, decl.budgets[ name ] || 0, decl.budgets[ '*' ] || 0 );
			if ( row.budget > BUDGET ) row.declared.push( `budget +${( row.budget / 1024 ).toFixed( 1 )} KB` );
			const allowed = new Set( [ ...( decl.modules[ name ] || [] ), ...( decl.modules[ '*' ] || [] ) ] );
			row.newWasm = h.wasm.filter( w => ! b.wasm.includes( w ) );
			for ( const w of row.newWasm ) {

				if ( allowed.has( w ) ) row.declared.push( `+${w}` );
				else row.problems.push( `now contains wasm module ${w}, which it did not at the reference` );

			}

			if ( row.delta > row.budget ) row.problems.push( `+${row.delta.toLocaleString( 'en-US' )} B min+gzip, over the budget of ${row.budget.toLocaleString( 'en-US' )} B` );

		}

		if ( row.problems.length ) { if ( waived ) { excused ++; row.declared.push( 'waived by --bundle-grows' ); } else failing ++; }
		rows.push( row );

	}

	const status = failing ? 'fail' : 'pass';
	const worst = rows.filter( r => r.delta !== null ).sort( ( a, b ) => b.delta - a.delta )[ 0 ];
	const fmt = n => ( n >= 0 ? '+' : '−' ) + Math.abs( n ).toLocaleString( 'en-US' );
	const summary = refRes.error ? `reference ${ref.sha.slice( 0, 9 )} did not build; head measured only`
		: `${rows.length} entries against ${ref.label}: ${failing ? failing + ' over budget or with a new wasm module' : 'all within ' + ( BUDGET / 1024 ) + ' KB min+gzip and no new wasm module'}`
		+ ( worst ? `; largest change ${fmt( worst.delta )} B (${worst.entry})` : '' ) + ( excused ? `; ${excused} excused (${waived ? '--bundle-grows' : LEDGER})` : '' )
		+ ( decl.lines.length ? `; ${decl.lines.length} declared in ${LEDGER}` : '' );
	return { status, summary, ref, budget: BUDGET, rows, declarations: decl.lines, waived, refError: refRes.error || null };

}
