// Is a copy that user code makes by hand (Object.assign, Object.create) its own object, as in three.js r187?   node 3rs/test/identity/run.mjs
// Runs cases.mjs on this tree (TREE: another) and on pristine r187; every line must be the same. Exit 1 on a difference.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { pristine } from '../retain/pristine.mjs';

const here = p => fileURLToPath( new URL( p, import.meta.url ) );
const [ a, b ] = [ pristine(), process.env.TREE || here( '../../..' ) ].map( tree => spawnSync( process.execPath, [ '--expose-gc', here( './cases.mjs' ), tree ], { encoding: 'utf8' } ) );
const [ was, now ] = [ a, b ].map( r => r.stdout.split( '\n' ).filter( l => l.startsWith( '[' ) ) );
let bad = a.status === 0 && b.status === 0 && was.length > 0 && was.length === now.length ? 0 : 1;
if ( bad > 0 ) console.log( `FAIL r187 exited with ${a.status} after ${was.length} cases, this tree with ${b.status} after ${now.length}\n${( a.stderr + b.stderr ).slice( - 1000 )}` );
now.forEach( ( l, j ) => { if ( l !== was[ j ] ) { bad ++; console.log( `FAIL ${l.slice( 0, 300 )}\n  r187 ${String( was[ j ] ).slice( 0, 300 )}` ); } } );
console.log( `${bad === 0 ? 'PASS' : 'FAIL'} identity: ${now.length} cases, ${bad} differ from r187` );
process.exitCode = bad === 0 ? 0 : 1;
