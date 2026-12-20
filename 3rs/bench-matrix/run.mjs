// node 3rs/bench-matrix/run.mjs [variant ...]      then: node 3rs/bench-matrix/summarize.mjs [results.json]
// variant = name:rootKey[:cfgJson]   rootKey: "stock" (pristine r187 at $STOCK_ROOT) | "seam" (this tree) | key=path
// default variants: stock, off (this tree with the kill switch), seam (this tree)
// All variants are loaded into one page and interleaved (see page.js). The first variant is the baseline for ratios.
// env: PARTS=tree,user,plain,calls,construct  ROUNDS=5  OUT=results.json  PORT=8301  NO_COI=1 (serve without cross-origin isolation)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const here = path.dirname( fileURLToPath( import.meta.url ) );
const top = path.resolve( here, '../..' );
const roots = { stock: process.env.STOCK_ROOT || '/home/giblfiz/hearth/3rs-three-r187', seam: top };
const mime = { '.js': 'text/javascript', '.html': 'text/html', '.mjs': 'text/javascript' };
const PORT = Number( process.env.PORT || 8301 );

let variants = process.argv.slice( 2 ).map( s => {

	const [ name, root, ...rest ] = s.split( ':' );
	const cfg = JSON.parse( rest.join( ':' ) || '{}' );
	if ( root.includes( '=' ) ) { const [ k, p ] = root.split( '=' ); roots[ k ] = path.resolve( p ); return { name, root: k, cfg }; }
	return { name, root, cfg };

} );
if ( variants.length === 0 ) variants = [ { name: 'stock', root: 'stock', cfg: {} }, { name: 'off', root: 'seam', cfg: { off: true } }, { name: 'seam', root: 'seam', cfg: {} } ];

const server = http.createServer( ( req, res ) => {

	const u = new URL( req.url, 'http://x' );
	const m = decodeURIComponent( u.pathname ).match( /^\/([\w-]+)@[^/]*\/(.*)$/ ); // /<rootKey>@<variant name>/<file>: one module graph per variant
	const file = m && roots[ m[ 1 ] ] ? path.join( roots[ m[ 1 ] ], m[ 2 ] ) : path.join( here, u.pathname === '/' ? 'index.html' : u.pathname );
	fs.readFile( file, ( err, data ) => {

		if ( process.env.NO_COI !== '1' ) {

			res.setHeader( 'Cross-Origin-Opener-Policy', 'same-origin' );
			res.setHeader( 'Cross-Origin-Embedder-Policy', 'require-corp' );

		}

		if ( err ) { res.statusCode = 404; res.end( 'nope' ); return; }
		res.setHeader( 'Content-Type', mime[ path.extname( file ) ] || 'application/octet-stream' );
		res.end( data );

	} );

} );

await new Promise( r => server.listen( PORT, r ) );

const browser = await puppeteer.launch( { executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || '/usr/bin/google-chrome', headless: true, args: [ '--no-sandbox', '--js-flags=--max-old-space-size=8000' ], protocolTimeout: 0 } );
let result;
try {

	const page = await browser.newPage();
	page.on( 'pageerror', e => console.error( 'PAGEERROR', e.message ) );
	page.on( 'console', m => { if ( m.type() === 'error' && ! /favicon|404/.test( m.text() ) ) console.error( 'CONSOLE', m.text() ); } );
	const q = new URLSearchParams( { variants: JSON.stringify( variants ), parts: process.env.PARTS || 'tree,user,plain,calls,construct', rounds: process.env.ROUNDS || '5' } );
	await page.goto( `http://localhost:${PORT}/index.html?${q}` );
	await page.waitForFunction( () => window.__result !== undefined, { timeout: 0 } );
	result = await page.evaluate( () => window.__result );

} finally {

	await browser.close();
	server.close();

}

if ( result.error ) { console.error( result.error ); process.exit( 1 ); }
fs.writeFileSync( path.resolve( process.env.OUT || path.join( here, 'results.json' ) ), JSON.stringify( result, null, 1 ) );
