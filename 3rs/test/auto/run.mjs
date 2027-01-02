// The twin ( src/renderers/auto ) against plain WebGL: node 3rs/test/auto/run.mjs BUILD [case ...] [--pictures DIR]
//   --page life   what befalls a page ( life.js ) in place of the pictures of cases.js
//   --open CMD    any browser: CMD is run with the address behind it ( 'open -a Firefox' ), or '-': the address is printed. The page asks for one case after the other and sends what came out
//   --shared      also: what is left changed in the app's objects that WebGL would not have changed ( shared.js )
//   BUILD   a folder with a built package: build/three.module.js, three.auto.js, webgpu.wasm ... and examples/jsm
// Needs a GPU with WebGPU. CHROME, PUPPETEER_FROM: a browser, and a package.json puppeteer can be had from. GATE_PORT ( 8961 )
import { createRequire } from 'node:module'; import { spawn } from 'node:child_process'; import path from 'node:path'; import http from 'node:http'; import fs from 'node:fs';
const argv = process.argv.slice( 2 ), q = argv.indexOf( '--shared' ), shared = q >= 0 && argv.splice( q, 1 ).length > 0, o = argv.indexOf( '--open' ), opens = o < 0 ? null : argv.splice( o, 2 )[ 1 ], J = argv.indexOf( '--page' ), page = J < 0 ? 'page' : argv.splice( J, 2 )[ 1 ], i = argv.indexOf( '--pictures' ), shots = i < 0 ? null : argv.splice( i, 2 )[ 1 ], [ build, ...only ] = argv, PORT = Number( process.env.GATE_PORT || 8961 );
const puppeteer = createRequire( path.join( process.env.PUPPETEER_FROM || path.join( import.meta.dirname, '../../..' ), 'package.json' ) )( 'puppeteer' );
const TYPES = { '.js': 'text/javascript', '.html': 'text/html', '.wasm': 'application/wasm' };
const PLAY = `<script type=module>const post = ( k, v ) => fetch( '/post/' + k, { method: 'POST', body: JSON.stringify( v ) } ); addEventListener( 'error', e => post( 'said', e.message ) ); for ( const k of [ 'warn', 'error' ] ) { const f = console[ k ]; console[ k ] = ( ...a ) => { post( 'said', a.join( ' ' ).slice( 0, 300 ) ); f( ...a ); }; }
post( 'said', navigator.userAgent + ', WebGPU ' + ( navigator.gpu !== undefined ) + ', clock steps ' + ( () => { const s = new Set(); while ( s.size < 20 ) s.add( performance.now() ); const a = [ ...s ]; return ( ( a[ 19 ] - a[ 0 ] ) / 19 ).toFixed( 4 ); } )() + ' ms' );
while ( ! window.ready ) await new Promise( r => setTimeout( r, 50 ) ); const only = ONLY; for ( const n of window.names ) if ( ! only.length || only.includes( n ) ) await post( 'case', await window.run( n, SHOTS ).then( r => ( { ...r, name: n } ), e => ( { name: n, error: e.message + ' ' + ( e.stack || '' ).slice( 0, 300 ) } ) ) ); post( 'end', 0 );</script>`;
const server = http.createServer( ( q, r ) => { if ( q.method === 'POST' ) { const c = []; q.on( 'data', d => c.push( d ) ); q.on( 'end', () => { r.end(); const v = JSON.parse( Buffer.concat( c ) ); if ( q.url === '/post/said' ) console.log( '   ' + v ); else if ( q.url === '/post/case' ) judge( v.name, v ); else done(); } ); return; } const u = decodeURIComponent( q.url.split( '?' )[ 0 ] ), f = u.startsWith( '/t/' ) ? path.join( import.meta.dirname, path.normalize( u.slice( 2 ) ) ) : path.join( build, path.normalize( u ) ); fs.readFile( f, ( e, d ) => { r.statusCode = e ? 404 : 200; r.setHeader( 'Content-Type', TYPES[ path.extname( f ) ] || 'application/octet-stream' ); r.end( ! e && /[?&]drive/.test( q.url ) ? d + PLAY.replace( 'ONLY', () => JSON.stringify( only ) ).replace( 'SHOTS', shots !== null ) : d ); } ); } ).listen( PORT, '127.0.0.1' );
let bad = 0, done = null;
function judge( name, r ) {

	if ( r.pictures ) { fs.mkdirSync( shots, { recursive: true } ); r.pictures.forEach( ( d, k ) => fs.writeFileSync( path.join( shots, name.replace( /\W+/g, '-' ) + ( k ? '.twin' : '.webgl' ) + '.png' ), Buffer.from( d, 'base64' ) ) ); }
	const none = r.log && r.log.some( l => /^(no WebGPU|stays on WebGL)/.test( l ) ), ok = none ? r.over16 === 0 : r.error === undefined && r.ok && r.over16 <= r.edges * r.of; if ( ! ok ) bad ++;
	console.log( `${ ok ? 'ok  ' : 'BAD ' } ${ name.padEnd( 38 ) } ${ r.error || `${ r.side.padEnd( 4 ) } pixels ${ r.differ } of ${ r.of } differ, ${ r.over2 } by more than 2, ${ r.over16 } by more than 16, at most ${ r.max }${ r.dark ? '; ' + r.dark : '' }${ r.built ? `; ${ r.built } built anew` : '' }${ r.why.length ? '; WebGL for: ' + r.why.join( ', ' ) : '' }${ r.not.length ? '; not: ' + r.not.join( ', ' ) : '' }${ ok && page === 'page' && ! none ? '' : '; ' + r.log.join( ' | ' ) }` }` );
	if ( r.wrote ) for ( const w of r.wrote ) console.log( '        writes ' + w );

}

if ( opens !== null ) { // no hand on the browser: the page plays by itself

	const t = setTimeout( () => { console.log( 'over the time' ); done(); bad ++; }, Number( process.env.SECONDS || 600 ) * 1000 ), end = new Promise( r => { done = r; } ), at = `http://127.0.0.1:${ PORT }/t/${ page }.html?${ process.env.ANY ? 'any&' : '' }${ shared ? 'shared&' : '' }drive`;
	const child = opens === '-' ? null : spawn( `${ opens } '${ at }'`, { shell: true, stdio: 'inherit', detached: true } ); if ( child === null ) console.log( at );
	await end; clearTimeout( t ); if ( child !== null && ! process.env.STAY ) try { process.kill( - child.pid ); } catch { /* gone */ } server.close(); process.exit( bad ? 1 : 0 );

}

const b = await puppeteer.launch( { headless: 'new', executablePath: process.env.CHROME || '/opt/google/chrome/chrome', args: [ '--mute-audio', '--ignore-gpu-blocklist', ...( process.env.ARGS || '' ).split( ' ' ).filter( Boolean ) ] } );
try {

	const p = await b.newPage(); p.on( 'pageerror', e => console.log( 'pageerror ' + e.message ) ); p.on( 'console', m => { if ( /error|warn/.test( m.type() ) && ! /404/.test( m.text() ) ) console.log( '   ' + m.text().slice( 0, 400 ) ); } );
	await p.goto( `http://127.0.0.1:${ PORT }/t/${ page }.html?${ process.env.ANY ? 'any&' : '' }${ shared ? 'shared' : '' }` ); await p.waitForFunction( () => window.ready, { timeout: 30000 } );
	for ( const name of await p.evaluate( () => window.names ) ) {

		if ( only.length && ! only.includes( name ) ) continue;
		const r = await p.evaluate( ( n, s ) => window.run( n, s ), name, shots !== null ).catch( e => ( { name, error: e.message } ) );
		judge( name, r );
	}

} finally { await b.close(); server.close(); }
process.exit( bad ? 1 : 0 );
