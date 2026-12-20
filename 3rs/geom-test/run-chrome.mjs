// PORT=8322 node 3rs/geom-test/run-chrome.mjs "job=speed&mode=copy" [out.json]
// Serves the tree, opens 3rs/geom-test/page.html in headless Chrome (PUPPETEER_EXECUTABLE_PATH),
// prints the page's log and writes its result as JSON. Closes the browser when done.
import fs from 'node:fs';
import puppeteer from 'puppeteer';
import { createServer } from '../../utils/server.js';

const port = Number( process.env.PORT || 8322 );
const query = process.argv[ 2 ] || 'job=diff';
const out = process.argv[ 3 ];

const server = createServer();
await new Promise( r => server.listen( port, r ) );

const browser = await puppeteer.launch( {
	headless: true,
	args: [ '--no-sandbox', '--mute-audio', '--hide-scrollbars', '--js-flags=--max-old-space-size=8192' ],
	protocolTimeout: 0,
	userDataDir: './.puppeteer_profile'
} );

let code = 0;

try {

	const page = await browser.newPage();
	page.on( 'console', m => console.log( m.text() ) );
	page.on( 'pageerror', e => console.log( 'PAGEERROR ' + e.message ) );
	await page.goto( `http://localhost:${port}/3rs/geom-test/page.html?${query}`, { timeout: 0 } );
	await page.waitForFunction( 'window._result !== undefined', { timeout: 0, polling: 500 } );
	const r = JSON.parse( await page.evaluate( () => JSON.stringify( window._result ) ) );
	r.chrome = await browser.version();
	if ( out ) fs.writeFileSync( out, JSON.stringify( r, null, 1 ) );
	if ( r.error || r.failures ) code = 1;
	console.log( `chrome ${await browser.version()}${r.cases !== undefined ? `: ${r.cases} cases, ${r.failures} failed, NaN payload differences ${r.nanPayload}` : ''}` );

} finally {

	await browser.close();
	server.close();

}

process.exit( code );
