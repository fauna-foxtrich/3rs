// Does anything 3rs holds keep a user's object alive longer than three.js r187 does?   node 3rs/test/retain/run.mjs [part of a name]
// Runs cases.mjs on this tree and on pristine r187 (two processes) and compares, case by case and name by name, how many of
// the watched objects are still alive after full collections. Fails where this tree keeps more. Exit 1 on a failure.
// Pristine r187 is taken from git (7e89746) into the temp directory, as first-touch's run.mjs does, or from STOCK_TREE.
// TREE: another tree to check in place of this one.
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = p => fileURLToPath( new URL( p, import.meta.url ) );
const tree = process.env.TREE || here( '../../..' ), stock = pristine(), part = process.argv[ 2 ] || '';

function pristine() {

	if ( process.env.STOCK_TREE ) return process.env.STOCK_TREE;
	const R187 = '7e89746a687b', dir = path.join( os.tmpdir(), '3rs-pristine-' + R187 + '-' + os.userInfo().uid );
	if ( fs.existsSync( path.join( dir, 'src/Three.js' ) ) ) return dir;
	const tmp = fs.mkdtempSync( dir + '-' );
	fs.writeFileSync( path.join( tmp, 'a.tar' ), execFileSync( 'git', [ '-C', here( '../../..' ), 'archive', R187, 'src', 'package.json' ], { maxBuffer: 1 << 30 } ) );
	execFileSync( 'tar', [ 'xf', 'a.tar' ], { cwd: tmp } );
	try { fs.renameSync( tmp, dir ); } catch ( e ) { fs.rmSync( tmp, { recursive: true } ); if ( ! fs.existsSync( path.join( dir, 'src/Three.js' ) ) ) throw e; } // another run was first
	return dir;

}

const play = ( t, again ) => new Promise( done => {

	let out = '', err = '';
	const p = spawn( process.execPath, [ '--expose-gc', here( './cases.mjs' ), t, part, JSON.stringify( again ) ] );
	p.stdout.on( 'data', d => out += d ); p.stderr.on( 'data', d => err += d );
	p.on( 'close', code => done( { code, err, rows: out.split( '\n' ).filter( l => l.startsWith( '[' ) ).map( l => JSON.parse( l ) ) } ) );

} );

const count = l => l.reduce( ( m, n ) => m.set( n, ( m.get( n ) || 0 ) + 1 ), new Map() );
async function compare( again ) {

	const [ a, b ] = await Promise.all( [ play( stock, again ), play( tree, again ) ] );
	let bad = 0, watched = 0, keptHere = 0, keptStock = 0;
	const names = [];

	for ( const [ s, r ] of [ [ 'r187', a ], [ 'this tree', b ] ] ) if ( r.code !== 0 || r.rows.length === 0 ) { bad ++; console.log( `FAIL ${s} exited with ${r.code} after ${r.rows.length} cases\n${r.err.slice( - 1500 )}` ); }

	b.rows.forEach( ( [ name, n, alive ], j ) => {

		const [ other, m, was ] = a.rows[ j ] || [ '', 0, [] ];
		watched += n; keptHere += alive.length; keptStock += was.length;
		if ( other !== name || n !== m ) { bad ++; console.log( `FAIL ${name}: r187 ran ${other} with ${m} objects, not ${n}` ); return; }
		const before = count( was ), more = [ ...count( alive ) ].filter( ( [ k, c ] ) => c > ( before.get( k ) || 0 ) );
		if ( more.length > 0 ) { bad ++; names.push( name ); console.log( `FAIL ${name}: kept alive ${more.map( ( [ k, c ] ) => `${k} ${c} (r187 ${before.get( k ) || 0})` ).join( ', ' )}` ); }

	} );

	console.log( `${bad === 0 ? 'PASS' : 'FAIL'} retain: ${b.rows.length} cases, ${watched} objects watched, still alive here ${keptHere}, in r187 ${keptStock}; ${bad} cases keep more than r187` );
	return { bad, names };

}

// The collector sometimes needs more than a few turns (seen in both trees, about one run in ten). The cases that failed are
// looked at again, in the same run of all of them, with 40 collections; that decides. An object really held passes neither.
let r = await compare( [] );
if ( r.names.length > 0 ) { console.log( 'again, with 40 collections for those' ); r = await compare( r.names ); }
const after = spawnSync( process.execPath, [ here( './after.mjs' ), tree, stock ], { encoding: 'utf8' } ); // and the next frame is still r187's
console.log( after.status === 0 ? after.stdout.trim() : ( after.stdout + after.stderr ).slice( - 1500 ) );
process.exitCode = r.bad === 0 && after.status === 0 ? 0 : 1;
