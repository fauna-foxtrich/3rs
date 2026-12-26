// What a run of run.mjs says about a mutant. Only a run that reached its last line says anything: one that did not start (no
// browser, the port taken, no stock tree) or died on the way is no result, not a kill, and mutants*.mjs then fail.
export function verdict( r ) {

	const out = ( r.stdout || '' ) + ( r.stderr || '' ), lines = out.split( '\n' );
	const pass = r.status === 0 && /^ALL IDENTICAL/m.test( out ), killed = r.status === 1 && /^\d+ DIFFERENT or BELOW$/m.test( out );
	const what = killed ? [ ...lines.filter( s => / DIFFERENT /.test( s ) && ! /^\d+ DIFFERENT/.test( s ) ), ...lines.filter( s => /BELOW/.test( s ) && ! /^\d+ / .test( s ) ) ].map( s => s.replace( / +/g, ' ' ).replace( /draws .*(first differing)/, '$1' ).slice( 0, 90 ) ).slice( 0, 2 )
		: lines.filter( s => /Error/.test( s ) ).map( s => s.trim().slice( 0, 160 ) ).slice( 0, 1 );
	return { pass, killed, why: r.error ? String( r.error.message ) : what.join( ' / ' ) || `exit ${ r.status || r.signal }` };

}

/** Runs the scenes on the unchanged tree and ends the process if they do not pass: nothing after that would mean anything. */
export function control( r ) {

	const v = verdict( r );
	console.log( `unmutated: ${ v.pass ? 'IDENTICAL' : 'FAILS, no mutant was tried: ' + v.why }` );
	if ( ! v.pass ) process.exit( 2 );

}

/** One mutant's line; true if it was killed. */
export function judge( name, r ) {

	const v = verdict( r );
	console.log( `${ name }: ${ v.killed ? 'killed (' + v.why + ')' : v.pass ? 'SURVIVED' : 'NO RESULT (' + v.why + ')' }` );
	return v.killed;

}
