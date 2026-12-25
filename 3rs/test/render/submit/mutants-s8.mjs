// Mutation check for the render seam S8 (binding records: src/wasm/bind.js and its wrapper in WebGLBindingStates.js): each
// mutant drops one comparison or one invalidation, and the differential run of the scene `bindings` (run.mjs; GL stream with
// every attribute, buffer and VAO call, against pristine r187) must come out DIFFERENT. Files are patched in place and
// restored in `finally`. Exit 0 when the scene is IDENTICAL unmutated and every mutant is killed.
//   node 3rs/test/render/submit/mutants-s8.mjs        env: PORT (default 8567), STOCK_TREE (as run.mjs)
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath( new URL( '.', import.meta.url ) );
const tree = path.resolve( here, '../../../..' );
const B = path.join( tree, 'src/wasm/bind.js' ), S = path.join( tree, 'src/renderers/webgl/WebGLBindingStates.js' ), A = path.join( tree, 'src/renderers/webgl/WebGLAttributes.js' );
const MUTANTS = [
	// the comparison is written out in bindFind (one function less per draw): each mutant makes one equality always hold
	[ 'index not compared', B, 'r.index === index && ', '' ],
	...[ [ 'p', 'position' ], [ 'n', 'normal' ], [ 'u', 'uv' ], [ 'c', 'color' ], [ 't', 'tangent' ], [ 'u1', 'uv1' ] ].map( ( [ f, a ] ) => [ a + ' not compared', B, `r.${ f } === a.${ a }`, 'true' ] ),
	[ 'index version not compared', B, '( index === null || r.ib.version >= index.version ) && ', '' ],
	[ 'interleaved data not compared', B, '( r.il === null || holdsData( r.il, a ) )', 'true' ],
	[ 'program not compared', B, 'if ( r.pid === pid ) {', 'if ( true ) {' ],
	[ 'record written though user code ran in setup', B, 'if ( quiet === false ) return;', '' ],
	[ 'record never voided', B, "clear( r ); // void: three's setup is about to change what the state was set up from", '', 'if ( state.b !== null ) clear( state.b );', '' ],
	// (not a mutant: 'InstancedMesh recorded'. A program with instanceMatrix is not plain; only a user's shader without one gets as far as that check)
	[ 'RawShaderMaterial recorded', B, 'material.isRawShaderMaterial !== true && ', '' ],
	[ 'any program recorded', B, 'plain = false;', 'plain = true;' ],
	[ 'released states still found', B, 'if ( i !== - 1 ) r.list.splice( i, 1 );', '' ],
	[ 'forceUpdate ignored', S, 'if ( forceUpdate === false ) {', 'if ( true ) {' ],
	[ 'removed buffer not marked', A, 'data.version = - 1;', '' ]
];

const scenes = () => spawnSync( process.execPath, [ path.join( here, 'run.mjs' ), '--only', 'bindings:400' ],
	{ env: { ...process.env, PORT: process.env.PORT || '8567' }, encoding: 'utf8' } );
const why = r => ( r.stdout + r.stderr ).split( '\n' ).filter( s => /DIFFERENT|Error/.test( s ) ).map( s => ( /first differing frame \d+/.exec( s ) || [ s.slice( 0, 60 ) ] )[ 0 ] ).slice( 0, 2 ).join( ' / ' );
const killed = r => /TimeoutError|SyntaxError/.test( r.stdout + r.stderr ) === false && ( /DIFFERENT|Error/.test( r.stdout + r.stderr ) || r.status !== 0 ); // a page that never loads is a broken mutant, not a kill

const orig = new Map( [ B, S, A ].map( f => [ f, fs.readFileSync( f, 'utf8' ) ] ) );
let ok = true;
try {

	const r0 = scenes();
	ok = /ALL IDENTICAL/.test( r0.stdout ) && r0.status === 0;
	console.log( `unmutated: ${ ok ? 'IDENTICAL' : 'FAIL ' + why( r0 ) }` );
	if ( ok === false ) MUTANTS.length = 0; // no kill means anything then
	for ( const [ name, file, ...pairs ] of MUTANTS ) {

		const src = orig.get( file );
		let m = src, there = true;
		for ( let j = 0; j < pairs.length; j += 2 ) { if ( m.split( pairs[ j ] ).length !== 2 ) there = false; else m = m.replace( pairs[ j ], pairs[ j + 1 ] ); }
		if ( there === false ) { console.log( `${ name }: the text to mutate is not there once` ); ok = false; continue; }
		fs.writeFileSync( file, m );
		const r = scenes();
		fs.writeFileSync( file, src );
		console.log( `${ name }: ${ killed( r ) ? 'killed (' + why( r ) + ')' : 'SURVIVED' }` );
		if ( ! killed( r ) ) ok = false;

	}

} finally {

	for ( const [ f, s ] of orig ) fs.writeFileSync( f, s );

}

console.log( ok ? 'ALL KILLED' : 'NOT ALL KILLED' );
process.exit( ok ? 0 : 1 );
