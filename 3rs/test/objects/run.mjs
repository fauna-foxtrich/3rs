// What an Object3D is to user code: objects of a second copy of three.js in the scene, class fields over the accessors,
// JSON, replaced arrays, frozen parts, patched methods, exceptions in the middle of a walk or a draw. cases.mjs is played on
// pristine stock three and on this tree, in Node over the recording WebGL2 stand-in of first-touch, and compared line for line.
//   node 3rs/test/objects/run.mjs [part of a case's name] [--tree DIR]
// The second copy is, in turn: this tree against r187 (each beside another instance of itself), r187 beside both and, if
// OTHER_TREE names a checkout of another release of three.js, that one beside both. Pristine stock three (3rs/stock.mjs) is taken from git (STOCK_REF)
// into the temp directory, as first-touch does, or from STOCK_TREE. Exit 1 on a difference.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STOCK_REF } from '../../stock.mjs'; // the stock release compared against (3rs/UPSTREAM.md)

const here = p => fileURLToPath( new URL( p, import.meta.url ) );
const at = process.argv.indexOf( '--tree' ), tree = at < 0 ? here( '../../..' ) : path.resolve( process.argv[ at + 1 ] );
const part = process.argv.slice( 2 ).filter( ( a, i ) => a !== '--tree' && i !== at - 1 )[ 0 ] || '';
const stock = pristine();

function pristine() {

	if ( process.env.STOCK_TREE ) return process.env.STOCK_TREE;
	const dir = path.join( os.tmpdir(), '3rs-pristine-' + STOCK_REF + '-' + os.userInfo().uid );
	if ( fs.existsSync( path.join( dir, 'src/Three.js' ) ) ) return dir;
	const tmp = fs.mkdtempSync( dir + '-' );
	fs.writeFileSync( path.join( tmp, 'a.tar' ), execFileSync( 'git', [ '-C', here( '../../..' ), 'archive', STOCK_REF, 'src', 'package.json' ], { maxBuffer: 1 << 30 } ) );
	execFileSync( 'tar', [ 'xf', 'a.tar' ], { cwd: tmp } );
	try { fs.renameSync( tmp, dir ); } catch ( e ) { fs.rmSync( tmp, { recursive: true } ); if ( ! fs.existsSync( path.join( dir, 'src/Three.js' ) ) ) throw e; } // another run was first
	return dir;

}

const play = ( t, second, which, shipped = '' ) => new Promise( done => {

	const chunks = []; let err = '';
	const p = spawn( process.execPath, [ here( './cases.mjs' ), t, second, which ], { env: { ...process.env, SHIPPED: shipped } } ), timer = setTimeout( () => p.kill( 'SIGKILL' ), 300000 );
	p.stdout.on( 'data', d => chunks.push( d ) ); p.stderr.on( 'data', d => err += d );
	p.on( 'close', ( code, signal ) => { clearTimeout( timer ); done( { code: code === null ? signal : code, err, kernel: JSON.parse( ( Buffer.concat( chunks ).toString().match( /^kernel (.*)$/m ) || [ '', '{}' ] )[ 1 ] ), rows: Buffer.concat( chunks ).toString().split( '\n' ).filter( l => l.startsWith( '[' ) ).map( l => JSON.parse( l ) ) } ); } );

} );

let cases = 0, lines = 0, bad = 0;
const other = process.env.OTHER_TREE;
const rounds = [ [ 'alone', '-', '-', part ], [ 'alone, sizes as shipped', '-', '-', part ], [ 'beside itself', tree, stock, 'copy: ' ], [ 'beside r187', stock, stock, 'copy: ' ], ...( other ? [ [ 'beside ' + path.basename( other ), other, other, 'copy: ' ] ] : [] ) ];

for ( const [ label, mine, theirs, which ] of rounds ) {

	const want = which === part ? part : ( part.startsWith( 'copy: ' ) ? part : which );
	if ( mine !== '-' && part !== '' && part.startsWith( 'copy' ) === false ) continue;
	const a = await play( stock, theirs, want ), b = await play( tree, mine, want, label.endsWith( 'shipped' ) ? '1' : '' );
	for ( const [ s, r ] of [ [ 'r187', a ], [ 'this tree', b ] ] ) if ( r.code !== 0 ) { bad ++; console.log( `FAIL ${label}: ${s} ended with ${r.code}\n${r.err.slice( - 1500 )}` ); }

	if ( part === '' ) for ( const k of label === 'alone' ? [ 'seam', 'cull', 'submit' ] : [ 'seam', 'cull' ] ) if ( ! ( b.kernel[ k ] > 0 ) ) { bad ++; console.log( `FAIL ${label}: the kernel did not run: no call to ${k}` ); }

	if ( part === '' && label === 'alone' ) for ( const [ k, yes, no ] of b.kernel.plain || [ [ 'nothing', 0, 0 ] ] ) if ( ! ( yes > 0 && no === 0 ) ) { bad ++; console.log( `FAIL ${label}: an ordinary lit scene with shadows is not all the kernel's: ${k} handled ${yes}, declined ${no}` ); }

	for ( let j = 0; j < Math.max( a.rows.length, b.rows.length ); j ++ ) {

		const [ name, x ] = a.rows[ j ] || [ 'nothing', [] ], [ other, y ] = b.rows[ j ] || [ 'nothing', [] ];
		cases ++; lines += x.length;
		let i = 0; while ( i < x.length && x[ i ] === y[ i ] ) i ++;
		if ( name === other && i === x.length && x.length === y.length ) { if ( x.some( l => l.startsWith( 'CASE THREW' ) ) ) { bad ++; console.log( `FAIL ${label}, ${name}: the case itself is broken: ${x[ x.length - 1 ]}` ); } continue; }
		bad ++; if ( process.env.DUMP ) { fs.writeFileSync( process.env.DUMP + '.a', x.join( '\n' ) ); fs.writeFileSync( process.env.DUMP + '.b', y.join( '\n' ) ); }
		console.log( `FAIL ${label}, ${name}: line ${i} of ${x.length}\n  r187 ${String( x[ i ] ).slice( 0, 300 )}\n  here ${String( y[ i ] ).slice( 0, 300 )}` );

	}

}

console.log( `${bad === 0 ? 'PASS' : 'FAIL'} objects: ${cases} cases, ${lines} lines compared; ${bad} differ` );
process.exit( bad === 0 ? 0 : 1 );
