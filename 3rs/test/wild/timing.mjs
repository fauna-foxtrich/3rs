// Several builds of all the apps on the Mac's GPU, in turns, for as long as it takes: stopped at any moment, it goes on where it was.
//   WILD=DIR node 3rs/test/wild/timing.mjs                     what is done, what is to do, how long that takes: touches nothing
//   WILD=DIR node 3rs/test/wild/timing.mjs --go                does it. 
//   WILD=DIR node 3rs/test/wild/timing.mjs --stop              ends the run it is in at once, with its Chrome on the Mac, and then the rest ( by the file DIR/STOP: made alone, it stops after
//                                                              the run it is in, two and a half minutes at most ). To go on: remove DIR/STOP and say --go again
//   WILD=DIR node 3rs/test/wild/timing.mjs --sum               the table of what is done, at any time
//   [--builds stock,r10,r11] [--apps chili3d,fps] [--rounds 5] [--more chili3d:9]
// One run is one session of one build in a new Chrome ( mac.mjs: no window, muted ), and one hold of LOCK, 295 s at most. A round is one run of each build;
// their order changes from round to round. Round 1 of every app comes before round 2 of any, so what is there at any time is even.
// Runs are kept in DIR/timing/COMMIT/, by the commit of the last build named: another build of 3rs starts anew.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { APPS } from './apps.mjs';

const W = path.resolve( process.env.WILD ), LOCK = process.env.LOCK || '/home/giblfiz/hearth/.3rs-mac.lock', LIMIT = Number( process.env.LIMIT || 295 );
const argv = process.argv.slice( 2 ), has = k => argv.includes( '--' + k ), opt = ( k, d ) => has( k ) ? argv[ argv.indexOf( '--' + k ) + 1 ] : d;
const builds = opt( 'builds', 'stock,r10,r11' ).split( ',' ), rounds = Number( opt( 'rounds', 5 ) ), more = Object.fromEntries( opt( 'more', 'chili3d:9' ).split( ',' ).map( s => s.split( ':' ) ) );
const SECONDS = { 'cuberun': 101, 'minecraft': 78, 'server-survival': 145, 'chili3d': 102, 'gltf-viewer': 52, 'fps': 86, 'o3dv': 62, 'o3dv-building': 44 }, OVER = 4; // a run on the M1 Max, as measured for release 10; and what lies between two
const PARTS = { 'chili3d': { 'turning': [ 125, 415 ], 'hovering': [ 425, 520 ] } };
const apps = opt( 'apps', Object.keys( SECONDS ).join() ).split( ',' ), commit = JSON.parse( fs.readFileSync( path.join( W, 'threes', builds.at( - 1 ), 'package.json' ) ) ).gitHead.slice( 0, 8 ), DIR = path.join( W, 'timing', commit );
const file = ( app, round, build ) => path.join( DIR, `${ app }.${ round }.${ build }.json` );

const orders = [ [ 0, 1, 2 ], [ 2, 1, 0 ], [ 1, 2, 0 ], [ 0, 2, 1 ], [ 2, 0, 1 ], [ 1, 0, 2 ] ]; // of three builds each is first, second and last equally often in six rounds
const inRound = round => builds.length === 3 ? orders[ ( round - 1 ) % 6 ].map( i => builds[ i ] ) : round % 2 ? builds : builds.toReversed();
const jobs = [];
for ( let round = 1; round <= Math.max( rounds, ...apps.map( a => Number( more[ a ] || 0 ) ) ); round ++ ) for ( const app of apps ) if ( round <= Number( more[ app ] || rounds ) ) for ( const build of inRound( round ) ) jobs.push( { app, round, build } );

function print( app, build ) { // of what the page is served: a run counts for the files it ran

	const h = createHash( 'sha256' ), at = path.join( W, app, 'out', build );
	for ( const f of fs.readdirSync( at, { recursive: true } ).sort() ) { const p = path.join( at, f ); if ( fs.statSync( p ).isFile() ) h.update( f ).update( fs.readFileSync( p ) ); }
	return h.digest( 'hex' ).slice( 0, 16 );

}

const PID = path.join( W, 'timing.pid' );
if ( has( 'stop' ) ) {

	fs.writeFileSync( path.join( W, 'STOP' ), '' );
	const pid = fs.existsSync( PID ) ? Number( fs.readFileSync( PID ) ) : 0, is = pid > 0 && fs.existsSync( `/proc/${ pid }/cmdline` ) && fs.readFileSync( `/proc/${ pid }/cmdline`, 'utf8' ).includes( 'timing.mjs' ); // not another process that has the number since
	if ( is ) process.kill( pid, 'SIGTERM' );
	console.log( is ? 'the run is told to stop' : 'no run was going on' );
	process.exit();

}

if ( has( 'one' ) ) { // a run, inside the lock: --one APP ROUND BUILD

	const [ app, round, build ] = argv.slice( argv.indexOf( '--one' ) + 1 );
	if ( fs.existsSync( path.join( W, 'STOP' ) ) ) process.exit( 3 );
	fs.writeFileSync( PID, String( process.pid ) ); process.on( 'exit', () => fs.rmSync( PID, { force: true } ) );
	const { session } = await import( './run.mjs' ), { chrome, on } = await import( './mac.mjs' );
	for ( let i = 0; i < 6 && Number( on( 'ps -Ao %cpu,command | awk \'/mdworker|\\/mds|mds_stores/{m+=$1} END{print int(m)}\'' ) ) > 20; i ++ ) await new Promise( r => setTimeout( r, 5000 ) ); // Spotlight at work
	const load = () => on( 'sysctl -n vm.loadavg' ), before = load(), t = Date.now(), r = await session( app, APPS[ app ], build, null, chrome, true ), seconds = ( Date.now() - t ) / 1000, few = a => a.map( x => + x.toFixed( 3 ) );
	const broke = r.notes.filter( n => /BROKE|pageerror/.test( n ) );
	if ( broke.length || ! r.js?.length ) { console.log( `${ app } ${ build }: ${ broke.join( '; ' ) || 'no frames' }` ); process.exit( 1 ); }
	const f = file( app, round, build ); fs.mkdirSync( DIR, { recursive: true } );
	fs.writeFileSync( f + '.new', JSON.stringify( { app, round: Number( round ), build, print: print( app, build ), when: new Date().toISOString(), seconds, load: [ before, load() ], js: few( r.js ), render: few( r.render ), done: few( r.done ), calls: r.calls, objects: r.objects } ) ); fs.renameSync( f + '.new', f ); // whole or not at all
	console.log( `${ new Date().toTimeString().slice( 0, 8 ) } ${ app } round ${ round } ${ build }: ${ r.js.length } frames, ${ seconds.toFixed( 0 ) } s, page JavaScript ${ ( r.js.reduce( ( a, b ) => a + b, 0 ) / r.js.length ).toFixed( 3 ) } ms, load ${ before }` );
	process.exit();

}

const prints = {}, done = ( { app, round, build } ) => { // the run, if it is there and of the files that are there now

	const f = file( app, round, build ); if ( ! fs.existsSync( f ) ) return null;
	const r = JSON.parse( fs.readFileSync( f ) ); return r.print === ( prints[ app + build ] ??= print( app, build ) ) ? r : null;

};
const hours = s => `${ Math.floor( s / 3600 ) } h ${ String( Math.round( s % 3600 / 60 ) ).padStart( 2, '0' ) } min`, long = l => l.reduce( ( s, j ) => s + SECONDS[ j.app ] + OVER, 0 );

if ( has( 'sum' ) ) {

	const mean = x => x.reduce( ( s, y ) => s + y, 0 ) / x.length, median = x => { const s = x.toSorted( ( a, b ) => a - b ), m = s.length >> 1; return s.length % 2 ? s[ m ] : ( s[ m - 1 ] + s[ m ] ) / 2; };
	console.log( `3rs ${ commit }. ms a frame that draws, over the frames that draw the same in every run ( median of the runs' means ); ratios: median of the rounds, [least - most]\n` );
	for ( const app of apps ) {

		const all = jobs.filter( j => j.app === app ).map( done ).filter( r => r !== null ), usual = {};
		for ( const b of builds ) usual[ b ] = median( all.filter( r => r.build === b ).map( r => r.seconds ) );
		const byRound = Map.groupBy( all, r => r.round ), whole = [ ...byRound.values() ].filter( l => l.length === builds.length );
		if ( whole.length === 0 ) { console.log( `${ app }: no whole round yet\n` ); continue; }
		const first = whole[ 0 ][ 0 ], drawn = first.calls.map( ( c, i ) => c > 0 ? i : - 1 ).filter( i => i >= 0 ), same = drawn.filter( i => all.every( r => r.calls[ i ] === first.calls[ i ] ) ); // while something loads, a frame may find more or less of it there
		console.log( `${ app }: ${ whole.length } rounds${ same.length < drawn.length ? `; ${ drawn.length - same.length } of ${ drawn.length } frames left out, whose draws are not the same in every run${ same.length < 0.98 * drawn.length ? ': THAT IS MANY' : '' }` : '' }` );
		const late = all.filter( r => r.seconds > 1.2 * usual[ r.build ] ); if ( late.length ) console.log( `   took over 1.2 times as long as usual, so probably disturbed: ${ late.map( r => `round ${ r.round } ${ r.build } ( ${ r.seconds.toFixed( 0 ) } s )` ).join( ', ' ) }` );
		for ( const [ part, [ from, to ] ] of Object.entries( { 'whole session': [ 0, Infinity ], ...PARTS[ app ] } ) ) {

			const frames = same.filter( i => i >= from && i < to );
			console.log( `   ${ part }: ${ frames.length } frames, ${ mean( frames.map( i => first.calls[ i ] ) ).toFixed( 0 ) } draws each` );
			for ( const [ k, what ] of [ [ 'js', 'page JavaScript' ], [ 'render', 'in render()' ], [ 'done', 'until the GPU is done' ] ] ) {

				const of = whole.map( l => Object.fromEntries( l.map( r => [ r.build, mean( frames.map( i => r[ k ][ i ] ) ) ] ) ) );
				const pairs = builds.flatMap( ( a, i ) => builds.slice( i + 1 ).map( b => [ b, a ] ) );
				console.log( `      ${ what.padEnd( 22 ) } ${ builds.map( b => `${ b } ${ median( of.map( o => o[ b ] ) ).toFixed( 3 ) }` ).join( '  ' ) }   ${ pairs.map( ( [ b, a ] ) => { const q = of.map( o => o[ b ] / o[ a ] ); return `${ b }/${ a } ${ median( q ).toFixed( 3 ) } [${ Math.min( ...q ).toFixed( 2 ) } - ${ Math.max( ...q ).toFixed( 2 ) }]`; } ).join( '  ' ) }` );

			}

		}
		console.log();

	}
	process.exit();

}

const rest = jobs.filter( j => done( j ) === null );
for ( const app of apps ) for ( const b of builds ) prints[ app + b ] ??= print( app, b ); // every build is there
console.log( `${ builds.join( ' / ' ) }, 3rs ${ commit }: ${ jobs.length } runs, ${ hours( long( jobs ) ) } of the Mac in all; to do: ${ rest.length }, ${ hours( long( rest ) ) }; the longest hold about ${ Math.max( ...apps.map( a => SECONDS[ a ] ) ) + OVER } s, ${ LIMIT } s at most` );
if ( ! has( 'go' ) ) process.exit();
if ( fs.existsSync( path.join( W, 'STOP' ) ) ) { console.log( 'DIR/STOP is there: remove it first' ); process.exit( 1 ); }

let failed = 0, broken = [];
for ( const list of [ rest, broken ] ) for ( const j of list ) { // what failed once is tried again at the end

	if ( fs.existsSync( path.join( W, 'STOP' ) ) ) { console.log( 'stopped: DIR/STOP' ); process.exit( 1 ); } // without a wait for the lock
	const r = spawnSync( 'flock', [ LOCK, 'timeout', '-k', '20', String( LIMIT ), process.execPath, import.meta.filename, ...argv.filter( a => a !== '--go' ), '--one', j.app, String( j.round ), j.build ], { stdio: 'inherit' } );
	if ( r.status === 3 ) { console.log( 'stopped: DIR/STOP' ); process.exit( 1 ); }
	if ( r.status === 0 ) { failed = 0; continue; }
	console.log( `FAILED ( ${ r.status === 124 || r.status === 137 ? 'over the time' : r.status ?? r.signal } ): ${ j.app } round ${ j.round } ${ j.build }` );
	if ( list === rest ) broken.push( j );
	if ( r.status === null || ++ failed === 4 ) { console.log( 'four in a row, or told to stop: something is wrong there. The same command goes on from here' ); process.exit( 1 ); }

}
const left = jobs.filter( j => done( j ) === null ); console.log( left.length ? `ALL TRIED, ${ left.length } missing: ${ left.map( j => `${ j.app } ${ j.round } ${ j.build }` ).join( ', ' ) }` : 'ALL DONE. --sum for the table' );
process.exit( left.length ? 1 : 0 );
