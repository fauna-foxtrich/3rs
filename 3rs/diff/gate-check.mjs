// node 3rs/diff/gate-check.mjs [file.scenario.mjs ...]  -- runs gate-convention scenarios the way branch `gate` does
// (3rs/gate/lib/diff.mjs there), without the gate: tree served at / , /@rust/ and /@stock/, blank page, __3RS_GATE.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import puppeteer from 'puppeteer-core';

const here = path.dirname( fileURLToPath( import.meta.url ) ), top = path.resolve( here, '../..' );
const PORT = Number( process.env.PORT || 8301 );
const files = process.argv.length > 2 ? process.argv.slice( 2 ).map( f => path.resolve( f ) ) : fs.readdirSync( here ).filter( f => f.endsWith( '.scenario.mjs' ) ).sort().map( f => path.join( here, f ) );
const server = http.createServer( ( req, res ) => {

	const p = decodeURIComponent( new URL( req.url, 'http://x' ).pathname ).replace( /^\/@(rust|stock|gate)\//, '/' );
	if ( p === '/blank.html' ) { res.setHeader( 'Content-Type', 'text/html' ); res.end( '<!DOCTYPE html>' ); return; }
	fs.readFile( path.join( top, p ), ( err, data ) => {

		if ( err ) { res.statusCode = 404; res.end( 'nope' ); return; }
		res.setHeader( 'Content-Type', p.endsWith( '.wasm' ) ? 'application/wasm' : 'text/javascript' );
		res.end( data );

	} );

} );
await new Promise( r => server.listen( PORT, r ) );
const browser = await puppeteer.launch( { executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || '/usr/bin/google-chrome', headless: true, args: [ '--no-sandbox' ], protocolTimeout: 0 } );
let bad = 0;

try {

	for ( const file of files ) {

		const mod = await import( pathToFileURL( file ).href );
		const page = await browser.newPage();
		await page.evaluateOnNewDocument( () => {

			window.__3RS = window.__3RS || {};
			window.__3RS_GATE = { rust: '/@rust/', stock: '/@stock/', use: v => { window.__3RS.off = ( v === 'stock' ); } };

		} );
		await page.goto( `http://localhost:${PORT}/blank.html` );
		const r = await mod.run( page, { rust: '/@rust/', stock: '/@stock/', origin: `http://localhost:${PORT}`, tree: top } );
		if ( r.mismatches > 0 || ! ( r.cases > 0 ) ) bad ++;
		console.log( `${mod.name}: cases ${r.cases}, mismatches ${r.mismatches}, maxAbsDiff ${r.maxAbsDiff}${r.notes ? ' (' + r.notes + ')' : ''}` );
		await page.close();

	}

} finally {

	await browser.close();
	server.close();

}

process.exit( bad ? 1 : 0 );
