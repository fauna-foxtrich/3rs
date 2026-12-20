import puppeteer from 'puppeteer';
import path from 'path';
import { fileURLToPath } from 'url';
import { serve } from './server.mjs';
const here = path.dirname( fileURLToPath( import.meta.url ) );
const tree = path.resolve( here, '../../..' );
const port = Number( process.env.PORT || 8302 );
const server = await serve( { trunk: '/home/giblfiz/hearth/3rs-trunk', cull: tree, bench: here }, port );
const browser = await puppeteer.launch( { headless: true, executablePath: '/usr/bin/google-chrome', args: [ '--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist' ], protocolTimeout: 0 } );
try {
	const page = await browser.newPage();
	page.on( 'console', m => console.log( m.text().slice( 0, 300 ) ) );
	page.on( 'pageerror', e => console.log( 'pageerror', e.message ) );
	let t = Date.now();
	await page.goto( `http://localhost:${port}/bench/page.html?tree=${process.argv[ 2 ] || 'cull'}` );
	await page.waitForFunction( 'globalThis.ready === true', { timeout: 60000 } );
	console.log( 'load', Date.now() - t );
	const out = await page.evaluate( new Function( 'return (' + process.argv[ 3 ] + ')()' ) );
	console.log( JSON.stringify( out ) );
} finally { await browser.close(); server.close(); }
