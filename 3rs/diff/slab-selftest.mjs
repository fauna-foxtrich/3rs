// node [--expose-gc] 3rs/diff/slab-selftest.mjs [--chrome] [--cfg='{"growth":"fixed","maxNodes":100000,"organHeapMB":900}']
// Growth, columns and the shared arena (slab-selftest.js), in Node or, with --chrome, in Chrome (PORT default 8301).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname( fileURLToPath( import.meta.url ) ), top = path.resolve( here, '../..' );
const opts = { cfg: '{}' };
for ( const a of process.argv.slice( 2 ) ) { const m = a.match( /^--([\w-]+)(?:=(.*))?$/ ); if ( m ) opts[ m[ 1 ] ] = m[ 2 ] ?? '1'; }
let out;

if ( opts.chrome ) {

	const puppeteer = ( await import( 'puppeteer-core' ) ).default;
	const PORT = Number( process.env.PORT || 8301 );
	const server = http.createServer( ( req, res ) => {

		const file = path.join( top, decodeURIComponent( new URL( req.url, 'http://x' ).pathname ) );
		fs.readFile( file, ( err, data ) => {

			if ( req.url === '/blank' ) { res.setHeader( 'Content-Type', 'text/html' ); res.end( '<!DOCTYPE html>' ); return; }
			if ( err ) { res.statusCode = 404; res.end( 'nope' ); return; }
			res.setHeader( 'Content-Type', 'text/javascript' );
			res.end( data );

		} );

	} );
	await new Promise( r => server.listen( PORT, r ) );
	const browser = await puppeteer.launch( { executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || '/usr/bin/google-chrome', headless: true, args: [ '--no-sandbox', '--js-flags=--expose-gc' ], protocolTimeout: 0 } );

	try {

		const page = await browser.newPage();
		await page.evaluateOnNewDocument( cfg => { globalThis.__3RS = JSON.parse( cfg ); }, opts.cfg );
		await page.goto( `http://localhost:${PORT}/blank` );
		out = await page.evaluate( async () => {

			const THREE = await import( '/src/Three.Core.js' ), S = await import( '/src/wasm/slab.js' );
			const r = await ( await import( '/3rs/diff/slab-selftest.js' ) ).run( THREE, S );
			r.where = navigator.userAgent.match( /Chrome\/[\d.]+/ )[ 0 ];
			return r;

		} );

	} finally {

		await browser.close();
		server.close();

	}

} else {

	globalThis.__3RS = JSON.parse( opts.cfg );
	const THREE = await import( '../../src/Three.Core.js' ), S = await import( '../../src/wasm/slab.js' );
	out = await ( await import( './slab-selftest.js' ) ).run( THREE, S );
	out.where = 'node ' + process.version;

}

const i = out.info;
console.log( `${out.where} growth=${i.growth}: ${out.checks} checks, ${out.failures.length} failed; memory ${i.before.memoryBytes >> 20} -> ${i.after.memoryBytes >> 20} MB in ${i.generations} view replacements, ${i.after.capacity} slots, columns ${i.after.columns.join( ',' )}${i.gcChecked ? ', gc checked' : ''}` );
for ( const f of out.failures ) console.log( '  FAILED: ' + f );
process.exit( out.failures.length ? 1 : 0 );
