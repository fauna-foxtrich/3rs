// The scenes in the browser the machine already has open, Safari first of all: one tab a session, in it every tree and scene once, in an iframe
// of its own ( order rotated by session ). Nothing drives the browser: the page fetches its list, posts its rows and closes its tab.
//   node safari.mjs out.jsonl --trees stock=DIR,after=DIR --scenes static:10000,unique:10000 --sessions 16 [--budget 230] [--open "open -a Safari"] [--end]
// --end: the browser is one of ours, started for the session ( --open "exec firefox .." ): its process, and no other, is ended after it.
// A session already in the file is skipped; exit code 3: sessions are still missing. The timing is that of 3rs/test/browsers/speed.html ( 60 frames
// first, then 60 for the main thread and 60 with the picture waited for ), and the same again when the engine has settled.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync, spawn } from 'node:child_process';

const args = process.argv.slice( 2 ), out = args[ 0 ], opt = ( k, d ) => { const i = args.indexOf( '--' + k ); return i < 0 ? d : args[ i + 1 ]; };
const trees = Object.fromEntries( opt( 'trees' ).split( ',' ).map( s => { const i = s.indexOf( '=' ); return [ s.slice( 0, i ), path.resolve( s.slice( i + 1 ) ) ]; } ) ), names = Object.keys( trees );
const scenes = opt( 'scenes' ).split( ',' ), here = import.meta.dirname, port = 8793, started = Date.now();
const mounts = { bench: here, survey: path.resolve( here, '../bench-survey' ), ...Object.fromEntries( names.map( n => [ 't/' + n, trees[ n ] ] ) ) };
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm' };
const spotlight = () => + execSync( 'ps -Ao %cpu,command | awk \'/mdworker|\\/mds|mds_stores/{m+=$1} END{print m+0}\'' ).toString();
const done = new Set( fs.existsSync( out ) ? fs.readFileSync( out, 'utf8' ).split( '\n' ).filter( l => l ).map( l => JSON.parse( l ).round ) : [] );

let cells = [], rows = [], agent = '', finish = null, busy = {};
const server = http.createServer( ( q, s ) => {

	const url = new URL( q.url, 'http://x' );
	const send = ( code, body, type = 'text/plain' ) => { s.writeHead( code, { 'content-type': type, 'cache-control': 'no-store', 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp' } ); s.end( body ); };
	if ( url.pathname === '/cells' ) { agent = q.headers[ 'user-agent' ]; return send( 200, JSON.stringify( cells ), 'application/json' ); }
	if ( url.pathname === '/started' ) { busy = { spot: spotlight(), load: os.loadavg()[ 0 ] }; return send( 200, '' ); }
	if ( url.pathname === '/row' || url.pathname === '/end' ) { let b = ''; q.on( 'data', d => { b += d; } ); q.on( 'end', () => { send( 200, '' ); if ( url.pathname === '/end' ) finish(); else rows.push( { ...JSON.parse( b ), ...busy } ); } ); return; }
	if ( url.pathname === '/open' ) { console.log( 'THE TAB DID NOT CLOSE' ); return send( 200, '' ); }
	const m = url.pathname.match( /^\/@(bench|survey|t\/\w+)\/(.*)$/ );
	const f = m && ! m[ 2 ].includes( '..' ) && path.join( mounts[ m[ 1 ] ] || '/none', m[ 2 ] );
	if ( ! f || ! fs.existsSync( f ) ) return send( 404, '' );
	send( 200, fs.readFileSync( f ), TYPES[ path.extname( f ) ] );

} );
await new Promise( r => server.listen( port, '127.0.0.1', r ) );

let missing = 0;
for ( let r = 0; r < Number( opt( 'sessions', 16 ) ); r ++ ) {

	if ( done.has( r ) ) continue;
	if ( Date.now() - started > Number( opt( 'budget', 230 ) ) * 1000 ) { missing ++; continue; }
	cells = []; rows = [];
	const S = r % 2 ? scenes.toReversed() : scenes;
	for ( const scene of S ) for ( let k = 0; k < names.length; k ++ ) cells.push( { scene, tree: names[ ( k + r ) % names.length ], order: k } );
	const over = new Promise( f => { finish = f; } );
	const child = spawn( 'sh', [ '-c', `${ opt( 'open', 'open -a Safari' ) } 'http://localhost:${ port }/@bench/safari.html'` ], { stdio: 'inherit' } );
	const ok = await Promise.race( [ over.then( () => true ), new Promise( f => setTimeout( () => f( false ), 180000 ) ) ] );
	if ( args.includes( '--end' ) ) { child.kill(); await new Promise( f => child.exitCode !== null || child.signalCode !== null ? f() : child.on( 'exit', f ) ); }
	if ( ! ok || rows.length !== cells.length || rows.some( x => x.error ) ) { missing ++; console.log( 'FAILED session', r, rows.length, rows.find( x => x.error )?.error ); break; }
	for ( const x of rows ) fs.appendFileSync( out, JSON.stringify( { at: new Date().toISOString(), round: r, agent, host: os.hostname(), ...x } ) + '\n' );
	console.log( r, rows.map( x => `${ x.scene } ${ x.tree } ${ x.cpu.toFixed( 2 ) } settled ${ x.cpu2.toFixed( 2 ) }` ).join( ', ' ) );
	await new Promise( f => setTimeout( f, 1500 ) );

}

server.closeAllConnections(); server.close();
process.exit( missing > 0 ? 3 : 0 );
