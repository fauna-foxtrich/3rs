// node 3rs/bench/raycast/bench-run.mjs [what...]   (what: diff mesh small shapes pick; default all)
// RC_TRUST= (unset: the default, every ray compares live data with the copy) | task | true  -> raycaster.params.Mesh.trustVersion
// Serves the worktree on PORT (default 8303), opens bench.html in headless Chrome, prints JSON lines.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer';

const root = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '../../..' );
const port = Number( process.env.PORT || 8303 );
const what = process.argv.length > 2 ? process.argv.slice( 2 ) : [ 'diff', 'small', 'mesh', 'pick' ];
const trust = process.env.RC_TRUST === 'true' ? true : ( process.env.RC_TRUST || undefined );
const threeTree = process.env.THREE_TREE || ''; // opt-in: URL prefix of another tree (e.g. /3rs/bench/_r187); its page has no organ, so the organ batch uses the stock ray count
const mime = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html' };

const server = http.createServer( ( req, res ) => {

	const p = path.join( root, decodeURIComponent( req.url.split( '?' )[ 0 ] ) );
	if ( ! p.startsWith( root ) || ! fs.existsSync( p ) || fs.statSync( p ).isDirectory() ) { res.writeHead( 404 ); res.end(); return; }
	res.writeHead( 200, { 'Content-Type': mime[ path.extname( p ) ] || 'application/octet-stream' } );
	fs.createReadStream( p ).pipe( res );

} ).listen( port );

const browser = await puppeteer.launch( { headless: true, executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || '/usr/bin/google-chrome', args: [ '--no-sandbox', '--js-flags=--max-old-space-size=8192' ], protocolTimeout: 0 } );

try {

	const fresh = async () => { const page = await browser.newPage(); page.on( 'pageerror', e => console.error( 'PAGEERROR', e.message ) ); await page.goto( `http://localhost:${port}/3rs/bench/raycast/bench.html${ threeTree ? '?three=' + threeTree : '' }` ); await page.waitForFunction( 'window.ready === true', { timeout: 60000 } ); await page.evaluate( t => window.setTrust( t ), trust ); return page; };
	console.log( JSON.stringify( { trust: String( trust ), threeTree: threeTree || 'self' } ) );
	console.log( JSON.stringify( { chrome: await browser.version() } ) );

	if ( what.includes( 'diff' ) ) { const page = await fresh(); console.log( JSON.stringify( { diff: await page.evaluate( s => window.runDiff( s ), Number( process.env.DIFF_SCALE || 1 ) ) } ) ); await page.close(); }
	if ( what.includes( 'small' ) ) { const page = await fresh(); console.log( JSON.stringify( { small: await page.evaluate( () => window.runSmall( [ [ 3, 2 ], [ 4, 2 ], [ 3, 3 ], [ 4, 3 ], [ 5, 3 ], [ 4, 4 ], [ 6, 4 ], [ 8, 4 ], [ 8, 6 ], [ 16, 8 ] ], 9 ) ) } ) ); await page.close(); }

	if ( what.includes( 'shapes' ) ) { const page = await fresh(); console.log( JSON.stringify( { shapes: await page.evaluate( () => window.runShapes( 15 ) ) } ) ); console.log( JSON.stringify( { shapes2000: await page.evaluate( () => window.runShapes( 9, 2000 ) ) } ) ); await page.close(); }
	if ( what.includes( 'mesh' ) ) {

		for ( const [ tris, nStock, nOrgan ] of ( threeTree ? [ [ 1000, 2000, 2000 ], [ 100000, 100, 100 ], [ 1000000, 12, 12 ] ] : trust === undefined ? [ [ 1000, 2000, 20000 ], [ 100000, 100, 2000 ], [ 1000000, 12, 200 ] ] : [ [ 1000, 2000, 20000 ], [ 100000, 100, 20000 ], [ 1000000, 12, 20000 ] ] ) ) {

			const page = await fresh();
			console.log( JSON.stringify( { mesh: await page.evaluate( ( a, b, c ) => window.runMesh( a, b, c, 9 ), tris, nStock, nOrgan ) } ) );
			await page.close();

		}

	}

	if ( what.includes( 'pick' ) ) {

		for ( const unique of [ false, true ] ) {

			const page = await fresh();
			console.log( JSON.stringify( { pick: await page.evaluate( u => window.runPicking( 5000, u, 400, 9 ), unique ) } ) );
			await page.close();

		}

	}

} finally {

	await browser.close();
	server.close();

}
