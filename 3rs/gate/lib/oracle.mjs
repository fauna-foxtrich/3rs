// Component 2: replay 3rs/oracle/fixtures (dumped from stock three) against the tree's src/, Rust path on.
// A case of tolerance class `exact` must be bit-identical; the other classes (ulp, cond, f32, ray) may differ
// within the class's bound, and every such case is listed as drift so it is seen rather than absorbed.
import fs from 'node:fs';
import path from 'node:path';
import { sh, GATE_DIR } from './common.mjs';

// Each fixture set is replayed once per configuration of the runtime switch.
//   rust        the default path a user gets
//   rust-all    every node forced through wasm, including the childless ones the default path leaves to JS
//   stock       the JS path behind the switch (SEAM.md rule 3), which has to stay exactly stock
export const CONFIGS = { 'rust': {}, 'rust-all': { alwaysWasm: true }, 'stock': { off: true } };

export async function oracle( ctx ) {

	const dir = path.join( ctx.tree, '3rs/oracle' );
	if ( ! fs.existsSync( path.join( dir, 'fixtures/manifest.json' ) ) ) return { status: 'skip', summary: 'no 3rs/oracle/fixtures in this tree' };
	const res = { status: 'pass', configs: {}, cases: 0, failed: 0, drift: 0 };
	const runs = await Promise.all( Object.entries( CONFIGS ).map( async ( [ name, cfg ] ) => {

		const r = await sh( process.execPath, [ path.join( GATE_DIR, 'lib/oracle-worker.mjs' ), ctx.tree, dir, JSON.stringify( cfg ) ], { timeout: 10 * 60000 } );
		let out;
		try { out = JSON.parse( r.stdout ); } catch ( e ) { out = { crashed: true, error: ( r.stderr || r.stdout ).trim().split( '\n' ).slice( - 6 ).join( '\n' ), cases: 0, failed: [], drift: [], problems: [] }; }
		return [ name, out ];

	} ) );
	for ( const [ name, out ] of runs ) {

		res.configs[ name ] = { ...out, failedCount: out.failed.length, driftCount: out.drift.length, failed: out.failed.slice( 0, 40 ), drift: out.drift.slice( 0, 40 ) };
		res.cases = Math.max( res.cases, out.cases );
		res.failed += out.failed.length; res.drift += out.drift.length;
		if ( out.crashed || out.failed.length || out.problems.length ) res.status = 'fail';

	}

	res.summary = res.status === 'pass'
		? `${res.cases} cases × ${runs.length} configurations, ` + ( res.drift ? `${res.drift} within tolerance but not bit-exact` : 'all bit-exact' )
		: runs.map( ( [ n, o ] ) => `${n}: ${o.crashed ? 'crashed' : o.failed.length + ' wrong'}` ).join( ', ' );
	return res;

}
