// Mutation check for release 4's F1 (held world matrices through the submit plan) and F2 (an own renderOrder or
// frustumCulled accessor leaves only that object to stock); 3rs/reports/held-matrix.md. Each mutant removes one check,
// and the differential run of the scenes in scenes-f1.js (run.mjs --only held, heldmoving, ownaccessor; GL stream against
// pristine r187) must come out DIFFERENT (or, for the test's own counters, BELOW). Files are patched in place and restored
// in `finally`. Exit 0 when the scenes are IDENTICAL unmutated and every mutant is killed.
// A mutant is [ name, { file, scenes }, ...text pairs ]: `file` relative to src/.
//   node 3rs/test/render/submit/mutants-f1.mjs        env: PORT (default 8567), STOCK_TREE (as run.mjs), ONLY (a regular
//   expression on the mutants' names: those, and no unmutated run)
// Not here: plan.rs's CF_STALE check (a kernel mutant needs a build; 'rows recheck marks nothing' leaves the same rows
// to the plan without the bit), and the heldCompare skip of a record already CF_STALE (only work saved).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath( new URL( '.', import.meta.url ) );
const tree = path.resolve( here, '../../../..' );
const H = 'held:2000', F2 = 'ownaccessor:1500';
const MUTANTS = [
	// F1
	[ 'cull: a held matrix found changed not marked', { file: 'wasm/cull.js', scenes: H }, '\t\t\tU8[ r + R_CF ] |= CF_STALE;\n\t\t\tstale.push( r );', '' ],
	[ 'cull: held count 0 (every recheck skipped)', { file: 'wasm/cull.js', scenes: H }, '		held ++;\n		const r = c.rec[ c.fastPos[ j ] ];', '		const r = c.rec[ c.fastPos[ j ] ];' ],
	[ 'replay: rows recheck marks nothing', { file: 'wasm/cull.js', scenes: H }, 'if ( e[ j ] !== F64[ b + j ] ) { U8[ r + R_CF ] |= CF_STALE; _stale.push( r ); m ++; break; }', 'if ( false ) break;' ],
	[ 'replay: no rows recheck before a replan', { file: 'wasm/submit.js', scenes: H }, 'if ( held === true && ( valid === false || replans > 0 ) ) submitStats.heldStale', 'if ( false ) submitStats.heldStale' ],
	[ 'shadow: no recheck at a kernel walk', { file: 'wasm/shadow.js', scenes: H }, '	shadowStats.restale += cullHeldRecheck( ord, stamp );\n', '' ],
	[ 'shadow: recheck keyed on the stamp only (not the shadow epoch)', { file: 'wasm/cull.js', scenes: H }, '( _reAt === stamp && _reSh === shadowEpoch ) ) return 0;', '_reAt === stamp ) return 0;' ],
	[ 'sort: no recheck after a sort function of the user\'s', { file: 'wasm/cull.js', scenes: H }, 'if ( custom === true && _pending === true &&', 'if ( false && _pending === true &&' ],
	[ 'sort: custom flag not passed', { file: 'renderers/webgl/WebGLRenderLists.js', scenes: H }, '!! ( customOpaqueSort || customTransparentSort )', 'false' ],
	[ 'head: own matrix not compared after setProgram', { file: 'wasm/submit.js', scenes: H }, '( hw === true && heldMoved( o, PUB + k * W + 25 ) && ++ submitStats.heldLive > 0 )', 'false' ],
	// F2
	[ 'own accessor: renderOrder object kept on the kernels', { file: 'wasm/cull.js', scenes: F2 }, 'else if ( ( ownR || ownF ) && ( kind === K_FAST', 'else if ( ownF && ( kind === K_FAST' ],
	[ 'own accessor: frustumCulled object kept on the kernels', { file: 'wasm/cull.js', scenes: F2 }, 'else if ( ( ownR || ownF ) && ( kind === K_FAST', 'else if ( ownR && ( kind === K_FAST' ],
	[ 'own accessor: record kept (an instanced mesh decided by its record)', { file: 'wasm/cull.js', scenes: F2 }, '{ kind = K_ESC; rec = 0; cullStats.ownEscapes ++; }', '{ kind = K_ESC; cullStats.ownEscapes ++; }' ],
	[ 'own accessor: a Group\'s renderOrder not sent to stock', { file: 'wasm/cull.js', scenes: F2 }, ' || ( ownR && kind === K_GROUP ) ) cf |= CF_SHADOW;', ' ) cf |= CF_SHADOW;' ],
	[ 'own accessor: visible not sent to stock', { file: 'wasm/cull.js', scenes: F2 }, "|| hasOwn.call( o, 'visible' ) || hasOwn.call( o, 'layers' ) || ( ownR", "|| hasOwn.call( o, 'layers' ) || ( ownR" ]
];

const ALL = 'held:2000,heldmoving:3000,ownaccessor:1500';
const scenes = ( only = ALL ) => spawnSync( process.execPath, [ path.join( here, 'run.mjs' ), '--only', only ],
	{ env: { ...process.env, PORT: process.env.PORT || '8567' }, encoding: 'utf8' } );
// DIFFERENT first (run.mjs prints a scene's BELOW lines before its own line), then BELOW and errors
const why = r => { const l = ( r.stdout + r.stderr ).split( '\n' ); return [ ...l.filter( s => / DIFFERENT /.test( s ) ), ...l.filter( s => /BELOW|Error/.test( s ) ) ].map( s => s.slice( 0, 60 ) ).slice( 0, 2 ).join( ' / ' ); };
const killed = r => /DIFFERENT|Error/.test( r.stdout + r.stderr ) || r.status !== 0;

const files = [ ...new Set( MUTANTS.map( m => path.join( tree, 'src', m[ 1 ].file ) ) ) ];
const origs = files.map( f => fs.readFileSync( f, 'utf8' ) );
const restore = () => files.forEach( ( f, i ) => fs.writeFileSync( f, origs[ i ] ) );
let ok = true;
try {

	const only = process.env.ONLY ? new RegExp( process.env.ONLY ) : null;
	const r0 = only !== null ? { stdout: 'ALL IDENTICAL', status: 0 } : scenes();
	const pass0 = /ALL IDENTICAL/.test( r0.stdout ) && r0.status === 0;
	if ( only === null ) console.log( `unmutated: ${ pass0 ? 'IDENTICAL' : 'FAIL ' + why( r0 ) }` );
	ok = pass0;
	for ( const [ name, meta, ...pairs ] of MUTANTS ) {

		if ( only !== null && only.test( name ) === false ) continue;
		const target = path.join( tree, 'src', meta.file ), orig = origs[ files.indexOf( target ) ];
		let m = orig, there = true;
		for ( let j = 0; j < pairs.length; j += 2 ) { if ( m.split( pairs[ j ] ).length !== 2 ) there = false; else m = m.replace( pairs[ j ], pairs[ j + 1 ] ); }
		if ( there === false ) { console.log( `${ name }: the text to mutate is not there once` ); ok = false; continue; }
		fs.writeFileSync( target, m );
		const r = scenes( meta.scenes );
		restore();
		console.log( `${ name }: ${ killed( r ) ? 'killed (' + why( r ) + ')' : 'SURVIVED' }` );
		if ( ! killed( r ) ) ok = false;

	}

} finally {

	restore();

}

console.log( ok ? 'MUTANTS OK' : 'MUTANTS FAILED' );
process.exit( ok ? 0 : 1 );
