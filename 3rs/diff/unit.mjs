// node 3rs/diff/unit.mjs [--cfg='{"off":true}'] [--page=UnitTests.html] [--label=name]
// Runs three's own unit suite (test/unit/<page>) with globalThis.__3RS pinned to the given config, without
// touching the test files: the config is installed before any page script and cannot be overwritten.
// Useful configs: {} (what users get), {"alwaysWasm":true} (childless nodes also go through wasm), {"off":true} (stock path).
// Prints TAP-ish counts and each failing test; exit 1 if anything failed. PORT default 8301.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const top = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '../..' );
const PORT = Number( process.env.PORT || 8301 );
const opts = { cfg: '{}', page: 'UnitTests.html' };
for ( const a of process.argv.slice( 2 ) ) { const m = a.match( /^--([\w-]+)(?:=(.*))?$/ ); if ( m ) opts[ m[ 1 ] ] = m[ 2 ] ?? '1'; }
const mime = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html', '.json': 'application/json', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json' };

const server = http.createServer( ( req, res ) => {

	const file = path.join( top, decodeURIComponent( new URL( req.url, 'http://x' ).pathname ) );
	if ( ! file.startsWith( top ) ) { res.statusCode = 403; res.end(); return; }
	fs.readFile( file, ( err, data ) => {

		if ( err ) { res.statusCode = 404; res.end( 'nope' ); return; }
		res.setHeader( 'Content-Type', mime[ path.extname( file ) ] || 'application/octet-stream' );
		res.end( data );

	} );

} );
await new Promise( r => server.listen( PORT, r ) );

const browser = await puppeteer.launch( {
	executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || '/usr/bin/google-chrome', headless: true, protocolTimeout: 0, defaultViewport: null,
	env: { ...process.env, VK_DRIVER_FILES: '/usr/share/vulkan/icd.d/lvp_icd.x86_64.json' }, // as test/unit/puppeteer.unit.js
	args: [ '--hide-scrollbars', '--enable-unsafe-webgpu', '--enable-features=Vulkan', '--disable-vulkan-surface', '--ignore-gpu-blocklist', '--disable-gpu-driver-bug-workarounds', '--no-sandbox' ]
} );

let stats, failures;

try {

	const page = await browser.newPage();
	page.on( 'pageerror', e => console.error( 'PAGEERROR', e.message ) );
	await page.evaluateOnNewDocument( cfg => {

		Object.defineProperty( window, '__3RS', { value: JSON.parse( cfg ), writable: false, configurable: false } );
		window._QUnitFailures = [];
		const iv = setInterval( () => {

			if ( ! window.QUnit ) return;
			clearInterval( iv );
			window.QUnit.on( 'testEnd', t => { if ( t.status === 'failed' ) window._QUnitFailures.push( { name: t.fullName.join( ' > ' ), messages: t.errors.map( e => String( e.message ) ) } ); } );

		}, 1 );

	}, opts.cfg );
	await page.goto( `http://localhost:${PORT}/test/unit/${opts.page}`, { waitUntil: 'networkidle0', timeout: 300000 } );
	await page.waitForFunction( () => window._QUnitStats !== undefined, { timeout: 600000 } );
	stats = await page.evaluate( () => window._QUnitStats );
	failures = await page.evaluate( () => window._QUnitFailures );

} finally {

	await browser.close();
	server.close();

}

console.log( `[${opts.label || opts.cfg}] total ${stats.total}  pass ${stats.passed}  skip ${stats.skipped}  todo ${stats.todo}  fail ${stats.failed}` );
for ( const f of failures ) console.log( `  not ok - ${f.name}${opts.verbose ? '\n      ' + f.messages.join( '\n      ' ) : ` (${f.messages.length} assertions)`}` );
process.exit( stats.failed > 0 ? 1 : 0 );
