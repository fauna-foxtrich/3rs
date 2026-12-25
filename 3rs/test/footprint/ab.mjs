// The timer: two builds in one page on a Mac, paced (one render each per display frame, in turn), so both see the same clock, the same
// machine and the same coldness. The time of a small scene at a page's pace is mostly first touches, which no loop in node shows.
//   flock LOCK env BUILDS=DIR [GATE_PORT=8770] [ROWS='[["empty",0],["quad",0],...]'] node 3rs/test/footprint/ab.mjs A B [rounds 6] [frames 60] [skip 2]
// DIR/NAME/build/three.module.js is a build ( stock or 3rs ); each row is [ scene of ab.html, quad passes after it ]. Prints p10 and median
// of render() in us and the mean of a quad pass, and the ratios B / A; appends the numbers to DIR/ab.jsonl.
// How to read it: run both orders ( A B, then B A ) and an A/A control ( a second name for the same build, a symlink: the same name twice is
// one module ), and claim nothing smaller than the control. Timer ticks are 5 us, so p10 of the empty scene is noise.
// OFF=name,..|all: organs off in B ( when A is stock ). Chrome runs on the Mac through ../wild/mac.mjs: muted, without a window, a profile of its own.
import fs from 'node:fs'; import path from 'node:path'; import http from 'node:http'; import puppeteer from 'puppeteer';
const [ A, B, rounds = 6, frames = 60, skip = 2 ] = process.argv.slice( 2 ), builds = process.env.BUILDS, PORT = Number( process.env.GATE_PORT || 8770 );
if ( ! A || ! B || ! builds ) { console.log( 'usage: env BUILDS=DIR node ab.mjs A B [rounds] [frames] [skip]' ); process.exit( 1 ); }
const server = http.createServer( ( req, res ) => { const p = new URL( req.url, 'http://x' ).pathname, file = p === '/' ? path.join( import.meta.dirname, 'ab.html' ) : path.join( builds, path.normalize( p ) );
	if ( ! fs.existsSync( file ) ) { res.writeHead( 404 ); return res.end(); }
	res.writeHead( 200, { 'Content-Type': { '.js': 'text/javascript', '.html': 'text/html', '.wasm': 'application/wasm' }[ path.extname( file ) ] || 'text/plain', 'Cache-Control': 'no-store', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' } ); res.end( fs.readFileSync( file ) ); } ).listen( PORT, '127.0.0.1' );
process.env.WILD ??= builds; // ../wild/run.mjs, under mac.mjs, wants one
const { chrome } = await import( '../wild/mac.mjs' ), browser = await chrome( puppeteer );
const rows = JSON.parse( process.env.ROWS || '[["empty",0],["quad",0],["5 meshes",0],["mixed",0],["50 meshes",4],["empty",8],["large",0],["groups",0]]' );
try { const page = await browser.newPage(); page.on( 'pageerror', e => console.log( e.message ) ); page.on( 'console', m => { if ( m.type() === 'error' ) console.log( 'console:', m.text() ); } );
	await page.goto( `http://localhost:${ PORT }/?a=${ A }&b=${ B }${ process.env.OFF ? '&off=' + process.env.OFF : '' }${ process.env.FLOOR ? '&floor=' + process.env.FLOOR : '' }` ); await page.waitForFunction( 'window.ready', { timeout: 30000 } );
	const r = await page.evaluate( ( rows, n, f, s ) => ab( rows, n, f, s ), rows, Number( rounds ), Number( frames ), Number( skip ) ); await page.close();
	const x = v => v.toFixed( 1 ).padStart( 7 );
	console.log( `${ ''.padEnd( 16 ) }   ${ A } p10 median quad | ${ B } p10 median quad | ratio p10, median, quad` );
	for ( const [ k, a, b ] of r ) console.log( k.padEnd( 16 ), a.map( x ).join( '' ), ' |', b.map( x ).join( '' ), ' |', ( b[ 0 ] / a[ 0 ] ).toFixed( 2 ), ( b[ 1 ] / a[ 1 ] ).toFixed( 2 ), a[ 2 ] ? ( b[ 2 ] / a[ 2 ] ).toFixed( 2 ) : '' );
	fs.appendFileSync( path.join( builds, 'ab.jsonl' ), JSON.stringify( { at: new Date().toISOString(), A, B, rounds, frames, skip, r } ) + '\n' );
} finally { await browser.close(); server.closeAllConnections(); server.close(); }
