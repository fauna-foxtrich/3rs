// Random renders and the "doors" by which user code gets into one, on pristine stock three and on this tree, compared call for call. No browser.
//   node 3rs/test/random-render/run.mjs [--seeds 1-60] [--tree DIR] [--doors | --scenes] [--one SEED --mode N] [--jobs 1]
// Scenes go in blocks of 10 seeds. One that takes longer than LIMIT on both trees (an object below itself, walked for ever) is left out and named;
// on one tree only it is a difference.
// scenes.mjs  whole random scenes: found that a hook's change to a mesh drawn earlier was missed when glass has the opaque list drawn twice
// doors.mjs   each place where three runs user code during a render, times each thing it may change for the draws after it
// Pristine stock three (3rs/stock.mjs) is STOCK_TREE, or taken from git into the temp directory. Exit 1 on a difference that KNOWN does not name.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STOCK_REF } from '../../stock.mjs'; // the stock release compared against (3rs/UPSTREAM.md)

const here = path.dirname( fileURLToPath( import.meta.url ) ), own = path.resolve( here, '../../..' );
const args = process.argv.slice( 2 ), has = k => args.includes( '--' + k ), opt = ( k, d ) => has( k ) ? args[ args.indexOf( '--' + k ) + 1 ] : d;
const tree = path.resolve( opt( 'tree', own ) ), MODES = [ {}, { FORCE: 1, MANY: 1 }, { THROW: 1, FORCE: 1, MANY: 1 }, { OWN: 1, FORCE: 1, MANY: 1 }, { FORCE: 1, MANY: 1, NO: 'hooks,kinds' }, { FORCE: 1, ARRAYS: 1 }, { FORCE: 1, ARRAYS: 1, NO: 'hooks' } ];
os.setPriority( Math.max( os.getPriority(), 15 ) );

// Doors that nobody is expected to use: three's own methods replaced on an object, to change other meshes from in there. And two things at others.
const KNOWN = [ /^\w+ \| (background\.updateMatrix|map\.updateMatrix|info\.reset|info\.update|renderer\.clear|renderer\.setRenderTarget|shadow\.getFrustum|shadow\.getViewport|spot map, updateMatrices|video texture update) \|/,
	/sort \| (held|matrix) / ]; // a sort function that is the first to read an object's matrixWorld, and writes it: that frame's shadow

function pristine() {

	if ( process.env.STOCK_TREE ) return process.env.STOCK_TREE;
	const dir = path.join( os.tmpdir(), '3rs-pristine-' + STOCK_REF + '-' + os.userInfo().uid );
	if ( fs.existsSync( path.join( dir, 'src/Three.js' ) ) ) return dir;
	const tmp = fs.mkdtempSync( dir + '-' );
	fs.writeFileSync( path.join( tmp, 'a.tar' ), execFileSync( 'git', [ '-C', own, 'archive', STOCK_REF, 'src', 'package.json' ], { maxBuffer: 1 << 30 } ) );
	execFileSync( 'tar', [ 'xf', 'a.tar' ], { cwd: tmp } );
	fs.renameSync( tmp, dir );
	return dir;

}

const FLAG = typeof Float16Array === 'undefined' && /^v2[23]\./.test( process.version ) ? [ '--js-float16array' ] : []; // browsers have Float16Array
const play = ( file, dir, env ) => new Promise( done => {

	const p = spawn( process.execPath, [ ...FLAG, path.join( here, file ), dir ], { env: { ...process.env, ...env }, stdio: [ 'ignore', 'pipe', 'inherit' ] } );
	let s = '', late = false, timer;
	const wait = () => { clearTimeout( timer ); if ( file === 'scenes.mjs' ) timer = setTimeout( () => { late = true; p.kill( 'SIGKILL' ); }, LIMIT ); }; // since the last line
	wait(); p.stdout.on( 'data', d => { s += d; wait(); } );
	p.on( 'close', code => { clearTimeout( timer ); done( { code, late, lines: s === '' ? [] : s.trimEnd().split( '\n' ) } ); } );

} );

const LIMIT = 60000, BLOCK = 10;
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
	for ( const i of diff.slice( 0, 5 ) ) console.log( '  stock ' + String( a.lines[ i ] ).slice( 0, 300 ) + '\n  here ' + String( b.lines[ i ] ).slice( 0, 300 ) );

}

if ( has( 'one' ) ) await compare( 'seed ' + opt( 'one' ), 'scenes.mjs', { ...MODES[ opt( 'mode', 0 ) ], A: opt( 'one' ), B: opt( 'one' ), V: 1 } );
else {

	// the scenes of one mode, block by block; what is printed is one line a mode and one for each scene that differs or is left out
	const scenes = async ( A, B, i, m ) => {

		const todo = [], out = []; let n = 0, failed = 0;
		for ( let a = A; a <= B; a += BLOCK ) todo.push( [ a, Math.min( B, a + BLOCK - 1 ) ] );
		await Promise.all( Array.from( { length: Number( opt( 'jobs', 1 ) ) }, async () => {

			while ( todo.length > 0 ) {

				const [ a, b ] = todo.shift(), env = { ...m, A: a, B: b };
				const [ x, y ] = await Promise.all( [ play( 'scenes.mjs', stock, env ), play( 'scenes.mjs', tree, env ) ] );
				const of = r => new Map( r.lines.map( l => l.split( ' ' ) ) ), p = of( x ), q = of( y );
				if ( ! x.late && ! y.late && ( x.code !== 0 || y.code !== 0 ) ) { failed ++; out.push( `  seeds ${a}-${b}: exit codes ${x.code} ${y.code}` ); }
				for ( let s = a; s <= b; s ++ ) {

					const u = p.get( String( s ) ), v = q.get( String( s ) );
					if ( u !== undefined && u === v ) { n ++; continue; }
					if ( u === undefined && v === undefined && x.late && y.late ) out.push( `  seed ${s} left out: over ${LIMIT / 1000} s on both` );
					else { failed ++; out.push( `  seed ${s} DIFFERS: stock ${u} (late ${x.late}, exit ${x.code}), here ${v} (late ${y.late}, exit ${y.code})` ); }
					if ( u === undefined || v === undefined ) { if ( s < b ) todo.push( [ s + 1, b ] ); break; } // the rest in new processes

				}

			}

		} ) );
		if ( failed > 0 || n === 0 ) bad ++;
		console.log( `${failed > 0 || n === 0 ? 'FAIL' : 'PASS'} scenes ${A}-${B} mode ${i} ${JSON.stringify( m )}: ${n} as stock, ${failed} differ` + ( out.length ? '\n' + out.join( '\n' ) : '' ) );

	};

	const [ A, B ] = opt( 'seeds', '1-60' ).split( '-' ).map( Number );
	if ( ! has( 'doors' ) ) for ( const [ i, m ] of MODES.entries() ) await scenes( A, B, i, m );
	if ( ! has( 'scenes' ) ) await compare( 'doors', 'doors.mjs', {} );

}

process.exitCode = bad > 0 ? 1 : 0;
