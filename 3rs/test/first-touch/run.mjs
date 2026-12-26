// First-touch differential: random programs in which user code first reads, replaces, overrides or changes something
// at a random moment (3rs/reports/first-touch.md), played on pristine three.js r187 and on this tree in one Node
// process, and compared call for call. No browser and no GPU: gl.mjs stands in for WebGL.
//
//   node 3rs/test/first-touch/run.mjs [--cases 1500] [--seed 1] [--random] [--minutes N] [--jobs N] [--default] [--pose]
//        [--one SEED [--shrink] [--log]] [--program file.json] [--keep N]
//
//   --cases N     cases from --seed on (the gate runs a fixed block); --random starts at a seed from the clock
//   --minutes N   go on for that long instead; --jobs N: that many processes, each its own seeds
//   --kids        with direct edits of children arrays and parents (kids.mjs)
//   --copies, --fields, --proxies   with copies made by hand, class fields over three's properties, Vue's reactive() (own.mjs)
//   --depth, --ports     user code between shadow draws; solids, curves, tracks, bounds, attribute types (ports.mjs)
//   --news        what r188 brought: LODs in transition, getVertexAttribute, endings, half floats, ... (news.mjs)
//   --panes       glass (transparent, two-sided) and arrays of materials (panes.mjs)
//   --muted       objects whose raycast() does nothing, or looks so (muted.mjs)
//   --mix         some of all these, by seed
//   (release.mjs plays all of them for a set time)
//   --default     3rs's thresholds as shipped (else __3RS.alwaysWasm: no minimum sizes)
//   --pose        skinned meshes and Skeleton.pose far more often (other programs than the same seeds without it)
//   --one SEED    one case, with the first difference; --shrink cuts it down; --log prints both logs around it
//   --tree DIR    another checkout of 3rs in place of this one
//   --keep N      stop after N different signatures (default 40); every signature is shrunk and printed once
// Pristine stock three (3rs/stock.mjs) is taken from git (STOCK_REF) into the temp directory, or from STOCK_TREE. Exit 1 on any difference.
import { Worker } from 'node:worker_threads';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { generate as generate0, shrink, print } from './program.mjs';
import { play, differ } from './world.mjs';
import { KNOWN } from './known.mjs';
import { addKids } from './kids.mjs';
import { addCopies, addFields, addProxies } from './own.mjs';
import { addDepth, addPorts } from './ports.mjs';
import { addNews } from './news.mjs';
import { addMuted } from './muted.mjs';
import { addPanes } from './panes.mjs';
import { STOCK_REF, STOCK_REVISION } from '../../stock.mjs'; // the stock release compared against (3rs/UPSTREAM.md)

// Browsers have Float16Array, which r188's Float16BufferAttribute holds; Node 22 has it behind a flag: the same command again, with the flag
if ( typeof Float16Array === 'undefined' && /^v2[23]\./.test( process.version ) && ! process.execArgv.includes( '--js-float16array' ) ) {

	const c = spawn( process.execPath, [ '--js-float16array', ...process.execArgv, ...process.argv.slice( 1 ) ], { stdio: 'inherit' } );
	for ( const s of [ 'SIGTERM', 'SIGINT', 'SIGHUP' ] ) process.on( s, () => c.kill( s ) );
	const [ code, signal ] = await new Promise( done => c.on( 'close', ( ...a ) => done( a ) ) );
	if ( signal ) { console.log( 'first-touch: ended by ' + signal ); process.exit( 2 ); }
	process.exit( code );

}

os.setPriority( Math.max( os.getPriority(), 15 ) ); // long and hungry: whatever else the machine does goes first (its child processes inherit it)
const here = path.dirname( fileURLToPath( import.meta.url ) ), tree = path.resolve( here, '../../..' ), subject = path.resolve( opt0( 'tree', tree ) );
function opt0( k, d ) { const i = process.argv.indexOf( '--' + k ); return i < 0 ? d : process.argv[ i + 1 ]; }
const args = process.argv.slice( 2 );
const has = k => args.includes( '--' + k ), opt = ( k, d ) => { const i = args.indexOf( '--' + k ); return i < 0 ? d : args[ i + 1 ]; };

function pristine() {

	if ( process.env.STOCK_TREE ) return process.env.STOCK_TREE;
	const dir = path.join( os.tmpdir(), '3rs-pristine-' + STOCK_REF + '-' + os.userInfo().uid );
	if ( fs.existsSync( path.join( dir, 'src/Three.js' ) ) ) return dir;
	const tmp = fs.mkdtempSync( dir + '-' );
	fs.writeFileSync( path.join( tmp, 'a.tar' ), execFileSync( 'git', [ '-C', tree, 'archive', STOCK_REF, 'src', 'package.json' ], { maxBuffer: 1 << 30 } ) );
	execFileSync( 'tar', [ 'xf', 'a.tar' ], { cwd: tmp } );
	try { fs.renameSync( tmp, dir ); } catch ( e ) { fs.rmSync( tmp, { recursive: true } ); if ( ! fs.existsSync( path.join( dir, 'src/Three.js' ) ) ) throw e; } // another run was first
	return dir;

}

// --all: nothing left out; --behind NAME: everything known left out but NAME, to see that nothing else hides behind it
const avoid = has( 'all' ) ? [] : KNOWN.filter( k => k.name !== opt( 'behind', '' ) ).map( k => k.avoid );
const jobs = Number( opt( 'jobs', 1 ) );
const PASSES = { kids: addKids, copies: addCopies, fields: addFields, proxies: addProxies, depth: addDepth, ports: addPorts, news: addNews, panes: addPanes, muted: addMuted };
// --mix: each program gets some of them, by its seed
const passes = seed => has( 'mix' ) ? Object.keys( PASSES ).filter( ( k, i ) => ( Math.imul( seed ^ 0x35ca1e, 0x9e3779b1 ) >>> 8 + 2 * i & 3 ) === 0 ) : Object.keys( PASSES ).filter( has );
const generate = ( seed, avoid, pose ) => {

	const l = passes( seed ), p = l.reduce( ( p, k ) => PASSES[ k ]( p ), generate0( seed, avoid, pose ) );
	// a pass may have put a first use of the object in front of what the filter had let through, or moved a level of a LOD
	const again = KNOWN.filter( k => [ 'own-transform-late', 'lod-level-elsewhere', 'ray-in-vertex', 'raycast-accessor-late', 'skinned-bounds-in-vertex' ].includes( k.name ) ).map( k => k.avoid ).filter( f => avoid.includes( f ) );
	if ( l.length > 0 ) ( function clean( ops, inside ) {

		for ( let i = ops.length - 1; i >= 0; i -- ) if ( again.some( f => f( ops[ i ], p, inside ) ) ) ops.splice( i, 1 ); else if ( ops[ i ].body ) clean( ops[ i ].body, ops[ i ] );

	} )( p.ops, null );
	return p;

};
let first = has( 'random' ) ? Date.now() % 0x3fffffff : Number( opt( 'seed', 1 ) );

// a long run goes in blocks, each in a process of its own (3rs keeps some of the scenes made here alive: L1 in the report)
const BLOCK = 4000, end = has( 'minutes' ) ? Date.now() + 60000 * Number( opt( 'minutes' ) ) : 0;
if ( jobs === 1 && ! has( 'block' ) && ! has( 'one' ) && ! has( 'program' ) && ( end > 0 || Number( opt( 'cases', 1500 ) ) > BLOCK ) ) {

	const rest = args.filter( ( a, i ) => ! [ '--cases', '--minutes', '--seed', '--random' ].includes( a ) && ! [ '--cases', '--minutes', '--seed' ].includes( args[ i - 1 ] ) );
	let worst = 0;
	for ( let left = end > 0 ? Infinity : Number( opt( 'cases' ) ), at = first; left > 0 && ( end === 0 || Date.now() < end ); left -= BLOCK, at += BLOCK ) {

		const c = await new Promise( done => spawn( process.execPath, [ ...process.execArgv, fileURLToPath( import.meta.url ), ...rest, '--block', '--cases', String( Math.min( left, BLOCK ) ), '--seed', String( at ), ...( at > first ? [ '--nocases' ] : [] ) ], { stdio: 'inherit' } ).on( 'close', ( code, signal ) => {

			if ( code === null || code > 1 ) console.log( `first-touch: seeds ${at}..${at + Math.min( left, BLOCK ) - 1}: NO RESULT, the process ended with ${signal || code}` );
			done( code );

		} ) );
		if ( c !== 0 ) worst = 1;

	}

	process.exit( worst );

}

if ( jobs > 1 ) {

	pristine();
	const rest = args.filter( ( a, i ) => ! [ '--jobs', '--seed', '--random' ].includes( a ) && ! [ '--jobs', '--seed' ].includes( args[ i - 1 ] ) );
	const codes = await Promise.all( Array.from( { length: jobs }, ( _, j ) => new Promise( done => spawn( process.execPath, [ ...process.execArgv, fileURLToPath( import.meta.url ), ...rest, '--seed', String( first + j * 10000000 ) ], { stdio: 'inherit' } ).on( 'close', done ) ) ) );
	process.exit( codes.some( c => c !== 0 ) ? 1 : 0 );

}

globalThis.__3RS = { alwaysWasm: ! has( 'default' ) };
await import( '../../gate/pages/kernel-calls.js' ); // before three: counts the calls into wasm
const A = await import( pathToFileURL( path.join( pristine(), 'src/Three.js' ) ).href );
const B = await import( pathToFileURL( path.join( subject, 'src/Three.js' ) ).href );
await ( await import( '../../gate/pages/organs.js' ) ).organsHere( pathToFileURL( path.resolve( subject ) ).href + '/' ); // fetched organs: bulk geometry goes to the kernel from the first case on
if ( A === B || A.REVISION !== STOCK_REVISION ) throw new Error( 'pristine stock three did not load' );

// a case that never ends (an endless loop in one of the copies) is a finding too: a second thread names it and stops the run
const beat = new Int32Array( new SharedArrayBuffer( 8 ) );
new Worker( `const { workerData: b } = require( 'worker_threads' ); let last = - 1, same = 0; setInterval( () => { const now = Atomics.load( b, 0 ); same = now === last ? same + 1 : 0; last = now; if ( same >= 30 ) { require( 'fs' ).writeSync( 1, ( Atomics.load( b, 1 ) < 0 ? 'first-touch: cases/ file ' + - Atomics.load( b, 1 ) : 'first-touch: seed ' + Atomics.load( b, 1 ) ) + ' does not end\\n' ); process.kill( process.pid, 'SIGKILL' ); } }, 1000 );`, { eval: true, workerData: beat } ).unref();
const tick = seed => { if ( seed !== undefined ) beat[ 1 ] = seed; Atomics.add( beat, 0, 1 ); };

// known, nested-throw: a render that throws inside intersectsFrustum leaves r187 filling its list. Up to that throw all is compared.
const cutBroken = ! has( 'all' ) && ! has( 'program' ) && opt( 'behind', '' ) !== 'nested-throw';
let short = 0, broken = 0;
function compare( p, trace, whole = ! cutBroken ) {

	globalThis.__3RS.submitDecline = p.cfg.decline ? undefined : false;
	tick();
	const a = play( A, p, trace && trace( 'stock' ) ), b = play( B, p, trace && trace( '3rs' ) );
	// r187 cannot draw an object held in Vue's reactive(): its modelViewMatrix is read-only, which no such proxy may answer for. 3rs can.
	// What comes after the first such frame is not compared.
	const no = a.findIndex( e => e[ 0 ] === 'threw' && String( e[ 3 ] ).startsWith( "'get' on proxy" ) );
	if ( no >= 0 ) { let k = no; while ( k > 0 && a[ k ][ 0 ] !== 'render' ) k --; a.length = k; b.length = Math.min( b.length, k ); short ++; }
	// Nor can it update a LOD held so (its levels are read-only too), and nor can 3rs, which updates LODs before it looks at the first mesh. If
	// r187 fails in that very render over something it meets earlier, neither has a picture: that render, and what follows, is not compared.
	const our = b.findIndex( e => e[ 0 ] === 'threw' && e[ 1 ] === 'render' && String( e[ 3 ] ).startsWith( "'get' on proxy: property 'levels'" ) );

	if ( our >= 0 ) {

		let k = our; while ( k > 0 && b[ k ][ 0 ] !== 'render' ) k --;
		const end = a.findIndex( ( e, i ) => i > k && ( e[ 0 ] === 'render' || e[ 0 ] === 'threw' ) );
		if ( a[ k ] !== undefined && a[ k ][ 0 ] === 'render' && end > 0 && a[ end ][ 0 ] === 'threw' && a[ end ][ 1 ] === 'render' ) { a.length = b.length = k; short ++; }

	}

	if ( whole === false && a.broken < a.length ) { a.length = a.broken; b.length = Math.min( b.length, a.broken ); broken ++; }
	const i = differ( a, b );
	return { a, b, i };

}

const line = e => e === undefined ? '(end)' : e.map( x => typeof x === 'number' ? Number( x.toPrecision( 7 ) ) : x ).join( ' ' ).slice( 0, 220 );

// what the difference looks like, coarsely: shrinking keeps it, and cases that share it are counted together
function signature( r ) {

	const x = r.a[ r.i ], y = r.b[ r.i ];
	const k = e => e === undefined ? 'end' : e[ 0 ] === 'threw' ? 'threw ' + e[ 3 ] : e[ 0 ] === 'read' || e[ 0 ] === 'dump' ? e[ 0 ] + ' ' + e[ 2 ] : e[ 0 ] === 'call' ? 'call ' + e[ 2 ] : /^uniform/.test( e[ 0 ] ) ? String( e[ 1 ] ).replace( /#\d+/, '' ) : e[ 0 ];
	return k( x ) + ' | ' + k( y );

}

const usesHook = p => { const s = new Set(); ( function w( ops ) { for ( const o of ops ) { if ( o.op === 'hook' || o.op === 'classhook' ) s.add( ( o.op === 'classhook' ? 'class ' : '' ) + o.point ); if ( o.sub ) s.add( 'sub ' + o.sub.join() ); if ( ! [ 'geo', 'mat', 'obj', 'render', 'dump' ].includes( o.op ) && o.op !== 'hook' && o.op !== 'classhook' ) s.add( o.op + ( o.how ? ':' + o.how : '' ) + ( o.prop ? ':' + o.prop : '' ) + ( o.what ? ':' + o.what : '' ) ); if ( o.body ) w( o.body ); } } )( p.ops ); return [ ...s ].sort().join( ' + ' ); };

function cut( p, budget ) { const sig = signature( compare( p ) ); return shrink( p, q => { const r = compare( q ); return r.i >= 0 && signature( r ) === sig; }, budget ); }

if ( has( 'one' ) || has( 'program' ) ) {

	let p = has( 'one' ) ? generate( Number( opt( 'one' ) ), avoid, has( 'pose' ) ) : JSON.parse( fs.readFileSync( opt( 'program' ), 'utf8' ) );
	let r = compare( p );
	if ( r.i >= 0 && has( 'shrink' ) ) { p = cut( p, 6000 ); r = compare( p ); }
	console.log( print( p ) );
	if ( has( 'json' ) ) console.log( JSON.stringify( p ) );
	if ( has( 'stack' ) ) compare( p, side => ( op, e ) => process.stdout.write( `${side}: ${op.op} threw ${e.stack}\n` ) );
	if ( r.i < 0 ) { console.log( `SAME (${r.a.length} records)` ); process.exit( 0 ); }
	const n = has( 'log' ) ? 12 : 3;
	for ( let k = Math.max( 0, r.i - n ); k < r.i; k ++ ) console.log( '      ' + line( r.a[ k ] ) );
	console.log( `DIFFERENT at record ${r.i} of ${r.a.length} / ${r.b.length}\n  r187 ${line( r.a[ r.i ] )}\n  3rs  ${line( r.b[ r.i ] )}` );
	process.exit( 1 );

}

// Stock's own code stands behind every organ: a threshold raised over the size of these programs ( TINY in cull.js, 2026-12-24 ) hands nearly
// all of them to it, and everything passes. So with alwaysWasm cull, submit and shadow must do at least FLOOR of their usual share: the
// percentage of renders, draw items and shadow walks they did themselves at 758f674a, 3 x 300 programs a kind. Passes together multiply.
const FLOOR = 0.6, USUAL = { cases: [ 60, 51, 64 ], plain: [ 85, 46, 77 ], mix: [ 57, 24, 54 ], pose: [ 91, 45, 81 ], kids: [ 52, 28, 52 ], copies: [ 60, 29, 57 ], fields: [ 53, 21, 47 ],
	proxies: [ 80, 43, 74 ], depth: [ 55, 27, 40 ], news: [ 76, 41, 77 ], panes: [ 88, 29, 77 ] }; // ( ports, muted: as plain )
const WATCHED = []; for ( const o of [ 'cull', 'submit', 'shadow' ] ) WATCHED.push( [ o, ( await import( pathToFileURL( path.join( subject, 'src/wasm/' + o + '.js' ) ).href ) ).coverage ] );
let before = WATCHED.map( () => ( { handled: 0, declined: 0 } ) );
function shares( what, usual ) { // since the last call; true if one is under its floor

	const l = WATCHED.map( ( [ o, c ], i ) => { const y = c.handled - before[ i ].handled, n = y + c.declined - before[ i ].declined, p = 100 * y / Math.max( n, 1 ), min = Math.round( FLOOR * usual[ i ] ); return { low: p < min, text: `${o} ${p.toFixed( 0 )}% of ${n} ( at least ${min}% )` }; } );
	before = WATCHED.map( ( [ , c ] ) => ( { ...c } ) );
	if ( has( 'default' ) ) return false;
	const low = l.some( x => x.low );
	console.log( `first-touch: ${low ? 'TOO LITTLE of 3rs took part, stock was compared with stock' : 'share done by 3rs'}, ${what}: ${l.map( x => ( x.low ? 'LOW ' : '' ) + x.text ).join( ', ' )}` );
	return low;

}

// the fixed programs, every time: one per bug found so far. Those named in known.mjs must still differ, unless ( --default ) three's own walk did
// all of the program's renders: too small for ours as shipped.
let asleep = 0;
let failed = 0;
const files = has( 'nocases' ) ? [] : fs.readdirSync( path.join( here, 'cases' ) ).sort();
files.forEach( ( file, i ) => {

	tick( - i - 1 );
	const name = file.replace( '.json', '' ), known = KNOWN.some( k => k.name === name );
	const culled = WATCHED[ 0 ][ 1 ].handled, r = compare( JSON.parse( fs.readFileSync( path.join( here, 'cases', file ), 'utf8' ) ), undefined, true );
	if ( known && r.i < 0 && has( 'default' ) && WATCHED[ 0 ][ 1 ].handled === culled ) { asleep ++; return; }
	if ( r.i < 0 === known ) { failed ++; console.log( known ? `case ${name}: the same as r187 now: take it out of known.mjs` : `case ${name}: DIFFERENT at record ${r.i}\n  r187 ${line( r.a[ r.i ] )}\n  3rs  ${line( r.b[ r.i ] )}` ); }

} );
if ( files.length > 0 ) console.log( `first-touch: ${files.length} fixed cases, ${files.filter( f => KNOWN.some( k => k.name + '.json' === f ) ).length} of them known differences${asleep > 0 ? ` ( ${asleep} too small to show as shipped )` : ''}, ${failed} not as expected` );
let low = files.length > 0 && shares( 'fixed cases', USUAL.cases );

const cases = Number( opt( 'cases', 1500 ) ), keep = Number( opt( 'keep', 40 ) );
const kinds = new Map();
let n = 0, records = 0, bad = 0, threw = 0;
const t0 = Date.now();

for ( ; n < cases; n ++ ) {

	const seed = first + n; tick( seed );
	const p = generate( seed, avoid, has( 'pose' ) ), r = compare( p );
	records += r.a.length;
	if ( r.a.some( e => e[ 0 ] === 'threw' ) ) threw ++;
	if ( ( n & 15 ) === 0 ) await new Promise( f => setImmediate( f ) ); // collections' callbacks run here: slots are reused
	if ( r.i < 0 ) continue;
	bad ++;
	const small = has( 'noshrink' ) ? p : cut( p, 1200 ), what = has( 'noshrink' ) ? signature( r ) : usesHook( small ) + ' => ' + signature( compare( small ) );
	const k = kinds.get( what );
	if ( k !== undefined ) { k.n ++; if ( small.ops.length < k.p.ops.length ) k.p = small; continue; }
	kinds.set( what, { n: 1, seed, p: small } );
	const q = compare( small );
	console.log( `\nseed ${seed}: ${what}\n${print( small )}\n  r187 ${line( q.a[ q.i ] )}\n  3rs  ${line( q.b[ q.i ] )}` );
	if ( kinds.size >= keep ) { n ++; break; }

}

const cov = {};
for ( const o of [ 'slab', 'cull', 'submit', 'shadow', 'anim', 'raycast', 'batched', 'clips', 'pickrays' ] ) { const m = await import( pathToFileURL( path.join( subject, 'src/wasm/' + o + '.js' ) ).href ); if ( m.coverage ) cov[ o === 'slab' ? 'matrix' : o ] = `${m.coverage.handled}/${m.coverage.handled + m.coverage.declined}`; }
{ const { bindStats: b } = await import( pathToFileURL( path.join( subject, 'src/wasm/bind.js' ) ).href ).catch( () => ( {} ) ), { submitStats: h } = await import( pathToFileURL( path.join( subject, 'src/wasm/submit.js' ) ).href ); if ( b ) cov.bindings = b.found + '/' + ( b.found + b.kept ); if ( h.heads !== undefined ) cov.heads = h.heads; if ( h.mats !== undefined ) cov.switches = h.mats; }
{ const { programStats: s } = await import( pathToFileURL( path.join( subject, 'src/wasm/programs.js' ) ).href ).catch( () => ( {} ) ), { shadowStats: g } = await import( pathToFileURL( path.join( subject, 'src/wasm/shadow.js' ) ).href ); if ( s ) cov.programs = `${s.hits}/${s.hits + s.misses + s.declined}`; cov[ 'shadow groups' ] = g.groups; }
if ( kinds.size > 0 ) console.log( '\n' + [ ...kinds ].sort( ( a, b ) => b[ 1 ].n - a[ 1 ].n ).map( ( [ k, v ] ) => `${String( v.n ).padStart( 5 )}  seed ${v.seed}  ${k}` ).join( '\n' ) );
console.log( `first-touch: seeds ${first}..${first + n - 1}, ${n} cases, ${records} records compared, ${threw} with a thrown error, ${bad} different${short > 0 ? `, ${short} compared up to a frame r187 cannot draw ( an object in a Proxy )` : ''}${broken > 0 ? `, ${broken} up to a render that threw while culling ( nested-throw )` : ''}; ${( ( Date.now() - t0 ) / 1000 ).toFixed( 1 )} s; done by the organs: ${Object.entries( cov ).map( e => e.join( ' ' ) ).join( ', ' )}` );
if ( n >= 100 ) {

	const kinds = has( 'mix' ) ? [ 'mix' ] : Object.keys( USUAL ).filter( k => k !== 'cases' && k !== 'plain' && has( k ) );
	low = shares( `programs${kinds.map( k => ' --' + k ).join( '' )}`, USUAL.plain.map( ( p, i ) => kinds.reduce( ( x, k ) => x * USUAL[ k ][ i ] / p, p ) ) ) || low;

}

const idle = n < 100 ? '' : globalThis.__kernelCalls.idle( globalThis.__kernelCalls.take(), [ 'seam', 'cull', 'submit', 'shadow' ] );
if ( idle !== '' ) console.log( 'first-touch: ' + idle );
process.exit( bad + failed > 0 || low || idle !== '' ? 1 : 0 );
