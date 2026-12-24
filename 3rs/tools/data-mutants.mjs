// Mutants for the organ `data` and the module `image`: a fixed random sample of one-token changes in the glue, the kernel
// and the hooks, each run against scenarios/data-ops.js in Node (one seed). Run it in a throwaway copy of the tree:
//   WASM_OPT=... node 3rs/tools/data-mutants.mjs [count] [seed] [file:line,file:line,..]      with a list, only the sample's mutants on those lines
// Prints one line per mutant and the survivors at the end. Every file is put back afterwards.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const FILES = [ 'src/wasm/data.js', 'examples/jsm/wasm/image.js', '3rs/kernel/src/data.rs', '3rs/kernel/src/image.rs', '3rs/kernel/src/num.rs' ];
const RULES = [
	[ / < /g, ' <= ' ], [ / <= /g, ' < ' ], [ / > /g, ' >= ' ], [ / >= /g, ' > ' ], [ / === /g, ' !== ' ], [ / !== /g, ' === ' ], [ / == /g, ' != ' ], [ / != /g, ' == ' ],
	[ / && /g, ' || ' ], [ / \|\| /g, ' && ' ], [ / \+ /g, ' - ' ], [ / - /g, ' + ' ], [ / \* /g, ' + ' ], [ / % /g, ' + ' ], [ /\breturn (null|false);/g, 'void 0;' ],
	[ /\breturn STOCK;/g, 'return OK;' ], [ /\bcontinue;/g, '' ], [ /\bjmin\(/g, 'jmax(' ], [ /\bjmax\(/g, 'jmin(' ], [ /\bMath\.min\(/g, 'Math.max(' ]
];
const count = Number( process.argv[ 2 ] || 120 );
let s = Number( process.argv[ 3 ] || 7 );
const rnd = () => ( s = ( s * 48271 ) % 2147483647 ) / 2147483647;

const all = [];
for ( const file of FILES ) {

	const lines = fs.readFileSync( file, 'utf8' ).split( '\n' );
	lines.forEach( ( line, k ) => {

		const code = line.replace( /\/\/.*$/, '' );
		if ( /^\s*(\*|\/\*|import|export \{|#|unsafe fn|pub |fn )/.test( code ) || /tally|crossed|copiedIn/.test( code ) ) return;
		for ( const [ re, to ] of RULES ) for ( const m of code.matchAll( re ) ) all.push( { file, k, at: m.index, len: m[ 0 ].length, to: file.endsWith( '.rs' ) ? to.replace( 'void 0;', '' ) : to } );

	} );

}

const chosen = [];
while ( chosen.length < count && all.length > 0 ) chosen.push( all.splice( Math.floor( rnd() * all.length ), 1 )[ 0 ] );
console.log( `${chosen.length} of ${all.length + chosen.length} possible mutants` );
const run = ( cmd, args, timeout ) => spawnSync( cmd, args, { encoding: 'utf8', timeout, env: { ...process.env, CFG: '{"alwaysWasm":true}', GUARD: '1' } } );
// the differential with canaries around every scratch block (3rs/test/data/guard.mjs), then failed allocations, arrival and patches, then pristine three
const test = () => { const r = run( process.execPath, [ '--js-float16array', '3rs/diff/data-node.mjs', 'data-ops.js', '1' ], 2e5 ); if ( r.status !== 0 ) return r; const q = run( process.execPath, [ '3rs/test/data/run.mjs' ], 2e5 ); return q.status !== 0 ? q : run( process.execPath, [ '--js-float16array', '3rs/test/data/stock.mjs' ], 2e5 ); };

// control: the untouched tree must build and pass here, or every verdict below would read 'caught'
const build = run( 'sh', [ '3rs/build.sh' ], 3e5 ), control = test();
if ( build.status !== 0 || control.status !== 0 ) { console.log( 'CONTROL FAILED, no verdicts\n' + ( build.stderr || '' ).slice( - 1500 ) + control.stdout.slice( - 1500 ) + control.stderr.slice( - 1500 ) ); process.exit( 1 ); }
const only = process.argv[ 4 ] ? process.argv[ 4 ].split( ',' ) : null;
const survivors = [];
let caught = 0, invalid = 0;

for ( const m of chosen ) {

	if ( only !== null && ! only.some( l => `${m.file}:${m.k + 1}`.endsWith( l ) ) ) continue;
	const before = fs.readFileSync( m.file, 'utf8' ), lines = before.split( '\n' ), old = lines[ m.k ];
	lines[ m.k ] = old.slice( 0, m.at ) + m.to + old.slice( m.at + m.len );
	const label = `${m.file}:${m.k + 1}: ${lines[ m.k ].trim().slice( 0, 170 )}`;
	fs.writeFileSync( m.file, lines.join( '\n' ) );
	let verdict = 'caught';
	const rust = m.file.endsWith( '.rs' );
	if ( rust && run( 'sh', [ '3rs/build.sh' ], 3e5 ).status !== 0 ) verdict = 'does not compile';
	else if ( test().status === 0 ) verdict = 'SURVIVED';
	fs.writeFileSync( m.file, before );
	if ( verdict === 'caught' ) caught ++; else if ( verdict === 'SURVIVED' ) survivors.push( label ); else invalid ++;
	console.log( `${verdict}  ${label}` );
	if ( rust ) run( 'sh', [ '3rs/build.sh' ], 3e5 ); // the wasm of the untouched source again

}

console.log( `\ncaught ${caught}, survived ${survivors.length}, not compiling ${invalid}` );
for ( const v of survivors ) console.log( '  ' + v );
