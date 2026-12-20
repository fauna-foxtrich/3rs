// node run-chrome.mjs <serve root> <port> "<query string>"   (headless Chrome via puppeteer; prints the page log)
// e.g. node run-chrome.mjs ~/3rs 8321 "run=speed&tree=/wt-batched&pristine=/three-r187"
import puppeteer from 'puppeteer';
import fs from 'node:fs';

const [ root, port, query, outFile ] = process.argv.slice( 2 );
process.argv[ 2 ] = root; process.argv[ 3 ] = port;
const { server } = await import( './serve.mjs' );
const rel = new URL( '.', import.meta.url ).pathname.slice( fs.realpathSync( root ).length );
const browser = await puppeteer.launch( { headless: true, args: [ '--mute-audio', '--js-flags=--expose-gc' ] } );
let code = 0;

try {

	const page = await browser.newPage();
	page.on( 'console', m => console.log( m.text() ) );
	page.on( 'pageerror', e => console.log( 'PAGEERROR ' + e.message ) );
	await page.goto( `http://127.0.0.1:${port}${rel}page.html?${query}` );
	await page.waitForFunction( 'window.__result !== undefined', { timeout: 0 } );
	const result = await page.evaluate( 'window.__result' );
	console.log( 'UA ' + result.ua );
	if ( outFile ) fs.writeFileSync( outFile, JSON.stringify( result, null, 1 ) );
	if ( result.error || result.fails ) code = 1;

} finally {

	await browser.close();
	server.close();

}

process.exit( code );
