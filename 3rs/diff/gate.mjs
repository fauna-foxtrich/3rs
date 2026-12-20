// Adapter between this harness and the gate's convention (3rs/gate/lib/diff.mjs on branch `gate`):
// a file 3rs/diff/<organ>.scenario.mjs is three lines,
//
//   import { gateRun } from './gate.mjs';
//   export const name = 'matrix';
//   export const run = ( page, env ) => gateRun( page, env, { scenarios: [ 'matrix-tree.js', 'matrix-dirty.js' ], seeds: 4 } );
//
// options are those of runDifferential in lib.js (offA, offB, cfg, entry, seeds). Both sides run in ONE module
// graph (the tree served at env.rust), with the kill switch flipped between them: objects are born on the path
// that is live when they are constructed, so a second copy of the tree is not needed.
export async function gateRun( page, env, options ) {

	const out = await page.evaluate( async ( base, options ) => {

		const { runDifferential } = await import( base + '3rs/diff/lib.js' );
		return runDifferential( { ...options, base } );

	}, env.rust, options );

	let cases = 0, mismatches = 0, maxAbsDiff = 0;
	const notes = [];

	for ( const r of out.results ) {

		cases += r.numbers;
		mismatches += r.mismatchedNumbers + ( r.mismatchedRecords > 0 && r.mismatchedNumbers === 0 ? r.mismatchedRecords : 0 );
		maxAbsDiff = Math.max( maxAbsDiff, r.maxAbsDiff );
		if ( r.mismatchedRecords > 0 ) notes.push( `${r.scenario} seed ${r.seed}: ${r.first}` );

	}

	return { cases, mismatches, maxAbsDiff, notes: notes.length > 0 ? notes.slice( 0, 5 ).join( '; ' ) : `${out.results.length} runs bit-exact` };

}
