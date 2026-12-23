// Mutation check for the render seam S8's HEAD draws (submit.js replay, submit/plan.rs): each mutant drops one rule, and the
// differential run of the scenes `heads` and `nested` (run.mjs, against pristine r187) must come out DIFFERENT. Files are patched in place and
// restored in `finally`; the kernel mutants rebuild src/wasm/kernel.wasm.js (3rs/build.sh), which is restored as well.
// Not a mutant: letting a FAST draw continue a ShaderMaterial's HEAD changes nothing visible (measured: the scene stays identical, three
// clears uniformsNeedUpdate at the first draw); the plan excludes it to keep S5's continuation lemma to the classes it was argued for.
//   node 3rs/test/render/submit/mutants-s8-heads.mjs        env: PORT (default 8567), STOCK_TREE (as run.mjs)
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath( new URL( '.', import.meta.url ) );
const tree = path.resolve( here, '../../../..' );
const J = path.join( tree, 'src/wasm/submit.js' ), K = path.join( tree, '3rs/kernel/src/submit/plan.rs' );
const MUTANTS = [
	[ 'user code inside setProgram not seen', J, 'if ( userEpoch !== epoch0 || planSeq !== seq ) {\n\n\t\t\t\t\tif', 'if ( false ) {\n\n\t\t\t\t\tif' ],
	[ 'user code inside setup not seen', J, '( bits & B_GEO ) !== 0 && ( userEpoch !== epoch0 || planSeq !== seq )', 'false' ],
	[ 'matrix caches not compared', J, 'if ( j === n ) return;\n\tif ( n === 16 )', 'if ( n === 16 )' ],
	[ 'matrix caches not written', J, 'for ( j = 0; j < n; j ++ ) c[ j ] = F64[ b + j ];', '' ],
	[ 'front face not taken from the plan', J, 'state.setMaterial( material, ( bits & B_FLIP ) !== 0 );', 'state.setMaterial( material, false );' ],
	[ 'material properties of the previous run kept', J, 'material = it.material; mp = null;', 'material = it.material;' ],
	[ 'after user code: wireframe not read again', J, 'const wire = material.wireframe === true', 'const wire = false' ],
	[ 'after user code: the rest of the list not planned again', J, 'nHead ++; from = pos + 1; replans ++; submitStats.replans ++; MEM_U32[ Q + 12 ] = 0;\n\t\t\t\t\tplan = true; continue;', 'nHead ++; last = k; k ++; continue;' ],
	[ 'after user code: the model matrix not uploaded', J, 'if ( ctx.mmU !== null ) ctx.mmU.setValue( gl, worldOfDraw( o ) );', '' ],
	[ 'after user code: the normal matrix not uploaded', J, 'if ( ctx.nmU !== null ) ctx.nmU.setValue( gl, o[ kNM ] );', '' ],
	[ 'no SYNC before a HEAD', K, 'if state & PS_RUN != 0 {\n                enc.sync();\n            }\n            if p.heads', 'if p.heads' ],
	[ 'wireframe materials planned', K, 'const MF_NOT: u32 = MF_HOOK | MF_WIRE | ', 'const MF_NOT: u32 = MF_HOOK | ' ],
	// renders inside renders (scene `nested`). The block's count written once is an endless loop, so no mutant here; its list word is not read by the kernel
	[ 'the parameter block written once per list', J, 'U32[ Q + 2 ] = base;', 'if ( replans === 0 ) U32[ Q + 2 ] = base;' ],
	[ 'caches of an open run not written before user code', J, 'openCtx = null; syncCaches( c, openK );', 'openCtx = null;' ],
	[ 'a nested plan in setProgram not seen', J, 'if ( userEpoch !== epoch0 || planSeq !== seq ) {\n\n\t\t\t\t\tif', 'if ( userEpoch !== epoch0 ) {\n\n\t\t\t\t\tif' ],
	[ 'the buffer record of whatever state is bound', J, 'bind !== null && bind.index === index', 'bind !== null' ]
];

const scenes = () => spawnSync( process.execPath, [ path.join( here, 'run.mjs' ), '--only', 'heads:700,nested:600' ],
	{ env: { ...process.env, PORT: process.env.PORT || '8567' }, encoding: 'utf8', timeout: 300000 } );
const why = r => ( r.stdout + r.stderr ).split( '\n' ).filter( s => /DIFFERENT|Error/.test( s ) ).map( s => ( /first differing frame \d+/.exec( s ) || [ s.slice( 0, 60 ) ] )[ 0 ] ).slice( 0, 2 ).join( ' / ' );
const killed = r => r.error === undefined && /TimeoutError|SyntaxError/.test( r.stdout + r.stderr ) === false && ( /DIFFERENT|Error/.test( r.stdout + r.stderr ) || r.status !== 0 ); // a page that never loads, or never ends, is a broken mutant, not a kill

const wasm = fs.readdirSync( path.join( tree, 'src/wasm' ) ).filter( f => /\.wasm/.test( f ) ).map( f => path.join( tree, 'src/wasm', f ) );
const addon = path.join( tree, 'examples/jsm/wasm/parse.wasm.js' );
const orig = new Map( [ J, K, addon, ...wasm ].map( f => [ f, fs.readFileSync( f ) ] ) );
const restore = () => { for ( const [ f, s ] of orig ) fs.writeFileSync( f, s ); };
let ok = true;
try {

	const only = process.argv[ 2 ]; // part of a mutant's name
	const r0 = scenes();
	ok = /ALL IDENTICAL/.test( r0.stdout ) && r0.status === 0;
	console.log( `unmutated: ${ ok ? 'IDENTICAL' : 'FAIL ' + why( r0 ) }` );
	if ( ok === false ) MUTANTS.length = 0; // no kill means anything then
	for ( const [ name, file, from, to ] of MUTANTS ) {

		if ( only !== undefined && name.includes( only ) === false ) continue;

		const src = orig.get( file ).toString();
		if ( src.split( from ).length !== 2 ) { console.log( `${ name }: the text to mutate is not there once` ); ok = false; continue; }
		fs.writeFileSync( file, src.replace( from, () => to ) );
		if ( file === K && spawnSync( 'sh', [ path.join( tree, '3rs/build.sh' ) ], { encoding: 'utf8' } ).status !== 0 ) { console.log( `${ name }: does not build` ); ok = false; restore(); continue; }
		const r = scenes();
		restore();
		console.log( `${ name }: ${ killed( r ) ? 'killed (' + why( r ) + ')' : ( r.error ? 'DOES NOT END' : 'SURVIVED' ) }` );
		if ( ! killed( r ) ) ok = false;

	}

} finally {

	restore();

}

console.log( ok ? 'ALL KILLED' : 'NOT ALL KILLED' );
process.exit( ok ? 0 : 1 );
