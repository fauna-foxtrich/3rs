// Teeth of the children tests: each mutant takes out one thing that makes 3rs see a direct edit of children or parent, a
// proxy, a restored context or an address above 2 GiB. It goes into a copy of src/; run.mjs, or failing that the random
// programs of ../first-touch with --kids, must then differ from r187.
//   node 3rs/test/children/mutants.mjs [--cases 1500] [--seed 1] [--only text]
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname( fileURLToPath( import.meta.url ) ), tree = path.resolve( here, '../../..' );
const opt = ( k, d ) => { const i = process.argv.indexOf( '--' + k ); return i < 0 ? d : process.argv[ i + 1 ]; };
const W = 'src/wasm/', S = W + 'slab.js', O = 'src/core/Object3D.js';

const MUTANTS = [ // what is broken, file, from, to
	[ 'a held array is not compared before the order is used', S, 'VERIFY_TOPOLOGY || kidsMoved( c ) ||', 'VERIFY_TOPOLOGY ||' ],
	[ 'only its length is compared', S, 'for ( let i = 0; i < l; i ++ ) if ( a[ i ] !== b[ i ] ) return false;\n', '' ],
	[ 'the last element is not compared', S, 'for ( let i = 0; i < l; i ++ ) if ( a[ i ] !== b[ i ] ) return false;', 'for ( let i = 0; i < l - 1; i ++ ) if ( a[ i ] !== b[ i ] ) return false;' ],
	[ 'an array read after the build is not listed', S, 'if ( c.version === allOrders || c.busy !== 0 ) listKids( c.kids, o, children, - 1 );', ';' ],
	[ 'it is listed in the order of its own object only', S, 'if ( c.version === allOrders || c.busy !== 0 ) listKids( c.kids, o, children, - 1 );', 'if ( a === o && ( c.version === allOrders || c.busy !== 0 ) ) listKids( c.kids, o, children, - 1 );' ],
	[ 'reading children does not count as holding them', O, 'get() { if ( QUIET !== this && ( FLAG_BYTES[ this[ kF ] + 1 ] & 4 ) === 0 ) holdKids( this ); return', 'get() { return' ],
	[ 'children = array is not reported', O, 'this[ kChildren ] = v;\n\t\t\t\ttreeChanged( this );', 'this[ kChildren ] = v;' ],
	[ 'parent = object is not reported', O, 'treeChanged( this );\n\t\t\t\tthis[ kParent ] = v;\n\t\t\t\ttreeChanged( this );', 'this[ kParent ] = v;' ],
	[ 'only the new parent hears of it', O, 'treeChanged( this );\n\t\t\t\tthis[ kParent ] = v;', 'this[ kParent ] = v;' ],
	[ 'a parent below its own child is taken for a normal one', O, 'noteLoop( this );', '', 'the pass keeps the version its parent had when it began, so a parent that moved in it is seen anyway; from one that did not move the result is the same' ],
	[ 'an object whose parent is not the holder is placed under the holder', S, 'child[ kParent ] !== o || child.updateMatrixWorld', 'child.updateMatrixWorld' ],
	[ 'whether an unlisted object is forced is read off its place in the order', S, 'bq !== null && bq.of[ j ] !== - 1 ?', 'false ?' ],
	[ 'a class field over the accessor is trusted', S, '{ _odd = true; break; }', 'break;' ],
	[ 'an update method edits an array the pass is in', S, ' || ( nk > 0 && kidsHold( c, bend[ j ], j + 1 < nb ? bat[ j + 1 ] : count, j + 1 ) === false )', '' ],
	[ 'an update method reads an array for the first time and edits it', S, ' || kids.i.length !== nk', '' ],
	[ 'an update method replaces an array: the rest goes by the new one', S, 'if ( j !== - 1 ) return c.kids.arr[ j ];\n\tconst l', 'return kidsOf( node );\n\tconst l' ],
	[ 'the submit organ keeps the managers of a lost context', 'src/renderers/WebGLRenderer.js', 'if ( _parts !== null ) Object.assign( _parts, parts() );', '' ],
	[ 'a signed shift of an address', W + 'raycast.js', 'for ( let i = 0, o = idx >>> 2;', 'for ( let i = 0, o = idx >> 2;' ]
];

os.setPriority( Math.max( os.getPriority(), 15 ) );
const only = opt( 'only', '' ), cases = opt( 'cases', '1500' ), seed = opt( 'seed', '1' );
const copy = fs.mkdtempSync( path.join( os.tmpdir(), '3rs-children-mutant-' ) );
fs.cpSync( path.join( tree, 'src' ), path.join( copy, 'src' ), { recursive: true } );
fs.copyFileSync( path.join( tree, 'package.json' ), path.join( copy, 'package.json' ) );
const play = () => {

	let r = spawnSync( process.execPath, [ path.join( here, 'run.mjs' ), '--tree', copy ], { encoding: 'utf8', timeout: 120000 } );
	if ( r.status !== 0 ) return { ok: false, ran: /^children: \d+ cases/m.test( r.stdout ) || ( r.error !== undefined && r.error.code === 'ETIMEDOUT' ), what: r.stdout.split( '\n' )[ 0 ].slice( 0, 140 ) || ( r.error || r.stderr.trim().split( '\n' )[ 0 ] ) };
	r = spawnSync( process.execPath, [ path.join( here, '../first-touch/run.mjs' ), '--tree', copy, '--kids', '--nocases', '--noshrink', '--keep', '1', '--cases', cases, '--seed', seed ], { encoding: 'utf8' } );
	const m = r.stdout.match( /^seed \d+: .*$/m );
	return { ok: r.status === 0, ran: r.status === 0 || m !== null || / does not end$/m.test( r.stdout ), what: m ? m[ 0 ].slice( 0, 140 ) : r.stderr.trim().split( '\n' )[ 0 ] };

};
let bad = 0, caught = 0, n = 0;

try {

	const r0 = play();
	console.log( `unchanged: ${r0.ok ? 'passes' : 'FAILS ' + r0.what}` );
	if ( ! r0.ok ) { bad ++; MUTANTS.length = 0; console.log( 'no mutant was tried' ); } // each would look caught

	for ( const [ what, file, from, to, missed ] of MUTANTS ) {

		if ( ! what.includes( only ) ) continue;
		const f = path.join( copy, file ), src = fs.readFileSync( path.join( tree, file ), 'utf8' ), froms = [ from ].flat(), tos = [ to ].flat();
		if ( froms.some( t => src.split( t ).length !== 2 ) ) { console.log( `${what}: the text to change is not there exactly once` ); bad ++; continue; }
		fs.writeFileSync( f, froms.reduce( ( t, x, i ) => t.replace( x, () => tos[ i ] ), src ) );
		const r = play();
		fs.writeFileSync( f, src );
		n ++;
		if ( ! r.ok && ! r.ran ) bad ++; else if ( ! r.ok ) caught ++; else if ( missed === undefined ) bad ++;
		console.log( `${what}: ${! r.ok && ! r.ran ? 'NO RESULT, ' + r.what : r.ok ? 'MISSED' + ( missed ? ' (known: ' + missed + ')' : '' ) : 'caught by ' + r.what}` );

	}

} finally { fs.rmSync( copy, { recursive: true, force: true } ); }

console.log( `${caught} of ${n} mutants caught` );
process.exit( bad > 0 ? 1 : 0 );
