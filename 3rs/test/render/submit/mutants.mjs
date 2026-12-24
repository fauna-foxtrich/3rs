// Mutation check for the gate's submit-lists scenario (lists.js, 3rs/diff/scenarios/submit-lists.js): each mutant
// puts back one half of what b0f4501 fixed, and the scenario must FAIL on it. src/wasm/submit.js is patched in place
// and restored in `finally`. Exit 0 when the scenario passes unmutated and every mutant fails.
//   node 3rs/test/render/submit/mutants.mjs        env: PORT (default 8565)
// Measured 2026-12-20: whole-table marking fails as "1 lists planned (want 2), 45 FAST draws" (the transparent list
// trusted facts nobody read, went STOCK and declined); no stale marking fails as a wrong draw count (18 vs 12).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const tree = path.resolve( fileURLToPath( new URL( '.', import.meta.url ) ), '../../../..' );
const file = path.join( tree, 'src/wasm/submit.js' );
const MUTANTS = [
	[ 'resync marks the whole table read', '\tt.fAt[ l ] = t.stamp; t.fEp[ l ] = userEpoch; t.fSh[ l ] = shadowEpoch;', '\tt.factsAt = t.stamp; t.factsEpoch = userEpoch; t.factsShadow = shadowEpoch;' ],
	[ 'a declined list leaves the facts valid', '\tif ( t !== null ) factsStale( t );', '\tif ( false ) factsStale( t );' ]
];

const scenario = () => spawnSync( process.execPath, [ path.join( tree, '3rs/diff/run.mjs' ), '--entry=/src/Three.js', '--seeds=1', 'submit-lists.js' ],
	{ env: { ...process.env, PORT: process.env.PORT || '8565' }, encoding: 'utf8' } );
const why = r => ( r.stdout + r.stderr ).split( '\n' ).filter( s => /DIFFERS|first:|Error:/.test( s ) ).slice( 0, 2 ).join( ' / ' );

const orig = fs.readFileSync( file, 'utf8' );
let ok = true;
try {

	const r0 = scenario();
	console.log( `unmutated: ${ r0.status === 0 ? 'PASS' : 'FAILS, no mutant was tried: ' + why( r0 ) }` );
	if ( r0.status !== 0 ) process.exit( 2 );
	for ( const [ name, from, to ] of MUTANTS ) {

		if ( orig.split( from ).length !== 2 ) { console.log( `${ name }: the line to mutate is not there once` ); ok = false; continue; }
		fs.writeFileSync( file, orig.replace( from, to ) );
		const r = scenario();
		fs.writeFileSync( file, orig );
		const killed = ( r.status === 1 && /DIFFERS/.test( r.stdout ) ) || ( r.status !== 0 && /Error: submit-lists /.test( r.stdout + r.stderr ) ); // the scenario's own checks throw; a run without a verdict is no kill
		console.log( `${ name }: ${ killed ? 'killed (' + why( r ) + ')' : r.status === 0 ? 'SURVIVED' : 'NO RESULT ' + why( r ) }` );
		if ( ! killed ) ok = false;

	}

} finally {

	fs.writeFileSync( file, orig );

}

console.log( ok ? 'MUTANTS OK' : 'MUTANTS FAILED' );
process.exit( ok ? 0 : 1 );
