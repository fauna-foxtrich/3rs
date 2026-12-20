// organ/anim test driver: serves the repo, opens page.html?m=<module>&<query> in headless Chrome,
// prints what the module returns. Usage: PORT=8304 node 3rs/test/anim/run.mjs <module> [key=value ...]
import puppeteer from 'puppeteer';
import { createServer } from '../../../utils/server.js';

const port = Number( process.env.PORT || 8304 );
const [ mod, ...rest ] = process.argv.slice( 2 );
const server = createServer();

server.listen( port, async () => {

	let browser, code = 0;

	try {

		browser = await puppeteer.launch( {
			headless: true,
			executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || '/usr/bin/google-chrome',
			args: [ '--no-sandbox', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--js-flags=--expose-gc' ],
			protocolTimeout: 0
		} );
		const page = await browser.newPage();
		page.on( 'console', m => console.log( m.text() ) );
		page.on( 'pageerror', e => { console.log( 'PAGEERROR ' + e.message ); code = 1; } );
		await page.goto( `http://localhost:${port}/3rs/test/anim/page.html?m=${mod}&${rest.join( '&' )}` );
		await page.waitForFunction( 'window.__done !== undefined', { timeout: 0 } );
		const result = await page.evaluate( 'window.__done' );
		if ( process.env.OUT ) ( await import( 'fs' ) ).writeFileSync( process.env.OUT, JSON.stringify( result, null, 1 ) );
		if ( result && result.fail ) code = 1;
		console.log( 'chrome ' + await browser.version() );

	} catch ( e ) {

		console.log( 'ERROR ' + e.message );
		code = 1;

	} finally {

		if ( browser ) await browser.close();
		server.close();
		process.exit( code );

	}

} );
