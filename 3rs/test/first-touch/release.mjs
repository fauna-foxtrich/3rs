// The first-touch run for a release: the fixed cases in both settings, then every kind of program run.mjs has, for a set time.
//   node 3rs/test/first-touch/release.mjs [--minutes 14] [--jobs 4] [--seed N] [--tree DIR]
// Blocks of 500 programs are dealt out in the order below, over and over, so a shorter run has the same mix. A kind is in the list
// as often as it has earned (3rs/reports/first-touch-2.md). Seeds are new each time and printed; a difference is replayed with
//   node 3rs/test/first-touch/run.mjs <kind> [--default] --one SEED
// Exit 1 on any difference, on a fixed case that is not as expected, and on a block without a result.
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const opt = ( k, d ) => { const i = process.argv.indexOf( '--' + k ); return i < 0 ? d : process.argv[ i + 1 ]; };
const run = path.join( path.dirname( fileURLToPath( import.meta.url ) ), 'run.mjs' );
const minutes = Number( opt( 'minutes', 14 ) ), jobs = Number( opt( 'jobs', 4 ) ), base = Number( opt( 'seed', Math.floor( Date.now() / 1000 ) % 1000000000 ) ), BLOCK = 500;
const FLAG = typeof Float16Array === 'undefined' && /^v2[23]\./.test( process.version ) ? [ '--js-float16array' ] : []; // (run.mjs would start itself again for it)
const tree = process.argv.includes( '--tree' ) ? [ '--tree', opt( 'tree' ) ] : [];

const S = '--default'; // the shipped thresholds
const DEAL = [ '--mix', '', '--depth', '--ports', `--mix ${S}`, `${S}`, '--fields', '--mix', '--copies', `--ports ${S}`, '', '--kids', `--depth ${S}`, '--mix', '--proxies', '--ports', '', `--mix ${S}`, `--fields ${S}`, `${S}`, '--news', `--news ${S}` ];

os.setPriority( Math.max( os.getPriority(), 15 ) );
const t0 = Date.now(), end = t0 + minutes * 60000, table = new Map(), found = [];
let failed = 0, next = 0, sum = 0;

const play = ( flags, more ) => new Promise( done => {

	let out = '';
	const c = spawn( process.execPath, [ ...FLAG, run, ...tree, ...flags.split( ' ' ).filter( Boolean ), ...more ], { stdio: [ 'ignore', 'pipe', 'pipe' ] } );
	c.stdout.on( 'data', d => out += d ); c.stderr.on( 'data', d => out += d );
	c.on( 'close', ( code, signal ) => done( { code: code === null ? signal : code, out } ) );

} );

async function block() {

	const kind = DEAL[ next % DEAL.length ], seed = base + next * BLOCK, name = kind || 'plain';
	next ++;
	const r = await play( kind, [ '--nocases', '--cases', String( BLOCK ), '--seed', String( seed ) ] ), m = r.out.match( /, (\d+) cases, .* (\d+) different/ );
	const t = table.get( name ) || { n: 0, bad: 0 }; table.set( name, t );
	if ( m === null ) { failed ++; console.log( `\n${name}: seeds ${seed}..${seed + BLOCK - 1}: NO RESULT ( ${r.code} )\n${r.out.slice( - 1500 )}` ); return; }
	t.n += Number( m[ 1 ] ); t.bad += Number( m[ 2 ] ); sum += Number( m[ 1 ] );
	if ( m[ 2 ] === '0' && r.code !== 0 ) { failed ++; console.log( `\n${name}: seeds ${seed}..${seed + BLOCK - 1}: nothing differs, but the run failed ( ${r.code} )\n${( r.out.match( /^first-touch: (?!seeds).*$/mg ) || [ r.out.slice( - 800 ) ] ).join( '\n' )}` ); }
	if ( m[ 2 ] !== '0' ) { console.log( `\n==== ${name}\n${r.out.replace( /^first-touch: seeds.*$/m, '' ).trim()}` ); found.push( ...r.out.match( /^ +\d+ {2}seed \d+ .*$/mg ).map( l => `${name}: ${l.trim()}` ) ); }

}

console.log( `first-touch release run: ${minutes} minutes, ${jobs} at a time, seeds from ${base}` );
const said = setInterval( () => console.log( `  ${Math.round( ( Date.now() - t0 ) / 60000 )} min: ${sum} programs, ${found.length} kinds of difference` ), 60000 );

const first = await play( '', [ '--cases', '0' ] ); // alone: it unpacks r187 if need be
for ( const [ name, r ] of [ [ 'alwaysWasm', first ], [ 'shipped thresholds', await play( S, [ '--cases', '0' ] ) ] ] ) {

	if ( r.code !== 0 ) failed ++;
	console.log( `${name}: ${( r.code === 0 ? r.out.match( /^first-touch: \d+ fixed.*$/m )[ 0 ] : r.out ).trim()}` );

}

await Promise.all( Array.from( { length: jobs }, async () => { while ( Date.now() < end ) await block(); } ) );
clearInterval( said );

console.log( '\nkind                    programs  different' );
let bad = 0;
for ( const [ k, t ] of [ ...table ].sort() ) { bad += t.bad; console.log( `${k.padEnd( 24 )}${String( t.n ).padStart( 8 )}${String( t.bad ).padStart( 11 )}` ); }
if ( found.length > 0 ) console.log( '\n' + found.join( '\n' ) );
console.log( `first-touch release run: ${sum} programs, seeds ${base}..${base + next * BLOCK - 1}, ${bad} different, ${failed} other failures; ${( ( Date.now() - t0 ) / 60000 ).toFixed( 1 )} min` );
process.exit( bad + failed > 0 ? 1 : 0 );
