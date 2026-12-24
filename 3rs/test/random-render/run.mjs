// Random renders and the "doors" by which user code gets into one, on pristine r187 and on this tree, compared call for call. No browser.
//   node 3rs/test/random-render/run.mjs [--seeds 1-60] [--tree DIR] [--doors | --scenes] [--one SEED --mode N]
// scenes.mjs  whole random scenes: found that a hook's change to a mesh drawn earlier was missed when glass has the opaque list drawn twice
// doors.mjs   each place where three runs user code during a render, times each thing it may change for the draws after it
// Pristine r187 is STOCK_TREE, or taken from git into the temp directory. Exit 1 on a difference that KNOWN does not name.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname( fileURLToPath( import.meta.url ) ), own = path.resolve( here, '../../..' ), R187 = '7e89746a687b';
const args = process.argv.slice( 2 ), has = k => args.includes( '--' + k ), opt = ( k, d ) => has( k ) ? args[ args.indexOf( '--' + k ) + 1 ] : d;
const tree = path.resolve( opt( 'tree', own ) ), MODES = [ {}, { FORCE: 1, MANY: 1 }, { THROW: 1, FORCE: 1, MANY: 1 }, { OWN: 1, FORCE: 1, MANY: 1 }, { FORCE: 1, MANY: 1, NO: 'hooks,kinds' } ];
os.setPriority( Math.max( os.getPriority(), 15 ) );

// Doors that nobody is expected to use: three's own methods replaced on an object, to change other meshes from in there. And two things at others.
const KNOWN = [ /^\w+ \| (background\.updateMatrix|map\.updateMatrix|info\.reset|info\.update|renderer\.clear|renderer\.setRenderTarget|shadow\.getFrustum|shadow\.getViewport|spot map, updateMatrices|video texture update) \|/,
	/LOD\.update \| (attribute|geometry|material|sphere) /, // LODs choose before the walk (TEST-DEVIATIONS.md, "Getters are asked at other times")
	/sort \| (held|matrix) / ]; // a sort function that is the first to read an object's matrixWorld, and writes it: that frame's shadow

function pristine() {

	if ( process.env.STOCK_TREE ) return process.env.STOCK_TREE;
	const dir = path.join( os.tmpdir(), '3rs-pristine-' + R187 + '-' + os.userInfo().uid );
	if ( fs.existsSync( path.join( dir, 'src/Three.js' ) ) ) return dir;
	const tmp = fs.mkdtempSync( dir + '-' );
	fs.writeFileSync( path.join( tmp, 'a.tar' ), execFileSync( 'git', [ '-C', own, 'archive', R187, 'src', 'package.json' ], { maxBuffer: 1 << 30 } ) );
	execFileSync( 'tar', [ 'xf', 'a.tar' ], { cwd: tmp } );
	fs.renameSync( tmp, dir );
	return dir;

}

const play = ( file, dir, env ) => new Promise( done => {

	const p = spawn( process.execPath, [ path.join( here, file ), dir ], { env: { ...process.env, ...env }, stdio: [ 'ignore', 'pipe', 'inherit' ] } );
	let s = ''; p.stdout.on( 'data', d => { s += d; } ); p.on( 'close', code => done( { code, lines: s.trimEnd().split( '\n' ) } ) );

} );

const stock = pristine();
let bad = 0;
async function compare( name, file, env ) {

	const [ a, b ] = await Promise.all( [ play( file, stock, env ), play( file, tree, env ) ] );
	const diff = [];
	let known = 0;
	for ( let i = 0; i < Math.max( a.lines.length, b.lines.length ); i ++ ) if ( a.lines[ i ] !== b.lines[ i ] ) { if ( file === 'doors.mjs' && KNOWN.some( k => k.test( a.lines[ i ] ) ) ) known ++; else diff.push( i ); }
	const ok = diff.length === 0 && a.code === 0 && b.code === 0 && a.lines.length > 1;
	if ( ! ok ) bad ++;
	console.log( `${ok ? 'PASS' : 'FAIL'} ${name}: ${a.lines.length} lines, ${diff.length} differ${known ? `, ${known} known` : ''}, exit codes ${a.code} ${b.code}` );
	for ( const i of diff.slice( 0, 5 ) ) console.log( '  r187 ' + String( a.lines[ i ] ).slice( 0, 300 ) + '\n  here ' + String( b.lines[ i ] ).slice( 0, 300 ) );

}

if ( has( 'one' ) ) await compare( 'seed ' + opt( 'one' ), 'scenes.mjs', { ...MODES[ opt( 'mode', 0 ) ], A: opt( 'one' ), B: opt( 'one' ), V: 1 } );
else {

	const [ A, B ] = opt( 'seeds', '1-60' ).split( '-' );
	if ( ! has( 'doors' ) ) for ( const [ i, m ] of MODES.entries() ) await compare( `scenes ${A}-${B} mode ${i} ${JSON.stringify( m )}`, 'scenes.mjs', { ...m, A, B } );
	if ( ! has( 'scenes' ) ) await compare( 'doors', 'doors.mjs', {} );

}

process.exitCode = bad > 0 ? 1 : 0;
