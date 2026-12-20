// node 3rs/diff/run.mjs [options] <scenario.js> [<scenario.js> ...]
// Differential test: every scenario runs on stock (side A) and on the Rust path (side B) in one page; exit 1 on any difference.
//   scenario paths: bare names resolve in 3rs/diff/scenarios/, others are relative to the repo root (or absolute URL paths)
//   --off-a=true|a,b    organs off on side A (default true = everything stock)
//   --off-b=a,b         organs off on side B (default none); e.g. --off-b=matrix isolates another organ against stock matrix code
//   --seeds=N           seeds per scenario (default 2)
//   --entry=/src/Three.js   module to import as THREE (default /src/Three.Core.js)
//   --cfg='{"alwaysWasm":true}'   extra static globalThis.__3RS config
//   --selftest          corrupt one bit of side B's record; every scenario must then FAIL (exit 0 if they all do)
// PORT (default 8301), PUPPETEER_EXECUTABLE_PATH (default /usr/bin/google-chrome)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const here = path.dirname( fileURLToPath( import.meta.url ) );
const top = path.resolve( here, '../..' );
const PORT = Number( process.env.PORT || 8301 );
const mime = { '.js': 'text/javascript', '.html': 'text/html', '.mjs': 'text/javascript', '.json': 'application/json' };

const opts = {}, scenarios = [];
for ( const a of process.argv.slice( 2 ) ) {

	const m = a.match( /^--([\w-]+)(?:=(.*))?$/ );
	if ( m ) opts[ m[ 1 ] ] = m[ 2 ] ?? '1';
	else scenarios.push( fs.existsSync( path.join( here, 'scenarios', a ) ) ? a : '/' + path.relative( top, path.resolve( a ) ) );

}

if ( scenarios.length === 0 ) { console.error( 'no scenarios given; available:', fs.readdirSync( path.join( here, 'scenarios' ) ).join( ' ' ) ); process.exit( 2 ); }

const server = http.createServer( ( req, res ) => {

	const u = new URL( req.url, 'http://x' );
	const file = path.join( top, decodeURIComponent( u.pathname ) );
	if ( ! file.startsWith( top ) ) { res.statusCode = 403; res.end(); return; }
	fs.readFile( file, ( err, data ) => {

		if ( err ) { res.statusCode = 404; res.end( 'nope' ); return; }
		res.setHeader( 'Content-Type', mime[ path.extname( file ) ] || 'application/octet-stream' );
		res.end( data );

	} );

} );
await new Promise( r => server.listen( PORT, r ) );

const q = new URLSearchParams( { scenarios: scenarios.join( ',' ) } );
if ( opts[ 'off-a' ] !== undefined ) q.set( 'offA', opts[ 'off-a' ] );
if ( opts[ 'off-b' ] !== undefined ) q.set( 'offB', opts[ 'off-b' ] );
for ( const k of [ 'seeds', 'entry', 'cfg', 'selftest' ] ) if ( opts[ k ] !== undefined ) q.set( k, opts[ k ] );

const browser = await puppeteer.launch( { executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || '/usr/bin/google-chrome', headless: true, args: [ '--no-sandbox' ], protocolTimeout: 0 } );
let out;
try {

	const page = await browser.newPage();
	page.on( 'pageerror', e => console.error( 'PAGEERROR', e.message ) );
	page.on( 'console', m => { if ( m.type() === 'error' || opts.verbose ) console.error( 'CONSOLE', m.text() ); } );
	await page.goto( `http://localhost:${PORT}/3rs/diff/index.html?${q}` );
	await page.waitForFunction( () => window.__result !== undefined, { timeout: 0 } );
	out = await page.evaluate( () => window.__result );

} finally {

	await browser.close();
	server.close();

}

if ( out.error ) { console.error( out.error ); process.exit( 2 ); }

console.log( `side A off=${JSON.stringify( out.offA )}  side B off=${JSON.stringify( out.offB )}${out.selftest ? '  SELFTEST (one bit flipped on side B)' : ''}` );
console.log( 'scenario | seed | records | numbers | differing numbers | differing records | max abs diff | ms A | ms B | crossings B | verdict' );
let failed = 0;
for ( const r of out.results ) {

	const ok = r.mismatchedRecords === 0;
	if ( ! ok ) failed ++;
	console.log( [ r.scenario, r.seed, r.records, r.numbers, r.mismatchedNumbers, r.mismatchedRecords, r.maxAbsDiff, r.msA.toFixed( 1 ), r.msB.toFixed( 1 ), r.crossingsB ?? '-', ok ? 'BIT-EXACT' : 'DIFFERS' ].join( ' | ' ) );
	if ( ! ok ) console.log( '    first: ' + r.first );

}

if ( opts.json ) fs.writeFileSync( opts.json, JSON.stringify( out, null, 1 ) );
if ( out.selftest ) { const good = failed === out.results.length; console.log( good ? 'selftest ok: every corruption was detected' : 'SELFTEST FAILED: a corruption went unnoticed' ); process.exit( good ? 0 : 1 ); }
process.exit( failed ? 1 : 0 );
