// node 3rs/bench-matrix/run.mjs exact|speed [reps] [variant ...]
// variant = name:rootKey[:cfgJson]   rootKey: "stock" (pristine r187, $STOCK_ROOT) | "seam" (this tree) | key=path
// default variants: stock, off (this tree, kill switch), seam (this tree)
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

const server = http.createServer( ( req, res ) => {

	const u = new URL( req.url, 'http://x' );
	const m = u.pathname.match( /^\/([\w-]+)\/(.*)$/ );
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

async function run( root, task, cfg = {} ) {

	const browser = await puppeteer.launch( { executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || '/usr/bin/google-chrome', headless: true, args: [ '--no-sandbox' ], protocolTimeout: 0 } );
	try {

		const page = await browser.newPage();
		page.on( 'pageerror', e => console.error( 'PAGEERROR', root, e.message ) );
		page.on( 'console', m => { if ( m.type() === 'error' ) console.error( 'CONSOLE', root, m.text() ); } );
		await page.goto( `http://localhost:${PORT}/index.html?root=${root}&task=${task}&cfg=${encodeURIComponent( JSON.stringify( cfg ) )}` );
		await page.waitForFunction( () => window.__result !== undefined, { timeout: 0 } );
		return await page.evaluate( () => window.__result );

	} finally {

		await browser.close();

	}

}

const mode = process.argv[ 2 ];
const reps = Number( process.argv[ 3 ] || 1 );
let variants = process.argv.slice( 4 ).map( s => {

	const [ name, root, ...rest ] = s.split( ':' );
	if ( root.includes( '=' ) ) { const [ k, p ] = root.split( '=' ); roots[ k ] = path.resolve( p ); return [ name, k, JSON.parse( rest.join( ':' ) || '{}' ) ]; }
	return [ name, root, JSON.parse( rest.join( ':' ) || '{}' ) ];

} );
if ( variants.length === 0 ) variants = [ [ 'stock', 'stock', {} ], [ 'off', 'seam', { off: true } ], [ 'seam', 'seam', {} ] ];

if ( mode === 'exact' ) {

	let bad = 0;
	for ( const task of [ 'exactplain', 'exact' ] ) {

		let ref;
		for ( const [ name, root, cfg ] of variants ) {

			for ( const always of [ false, true ] ) {

				if ( ( root === 'stock' || cfg.off === true ) && always ) continue;
				const snaps = await run( root, task, { ...cfg, alwaysWasm: always } );
				if ( snaps.error ) { console.log( name, snaps.error ); bad ++; continue; }
				const arrs = snaps.map( s => new Float64Array( Uint8Array.from( Buffer.from( s, 'base64' ) ).buffer ) );
				if ( ! ref ) { ref = arrs; console.log( task, name, 'is the reference:', arrs.length, 'snapshots x', arrs[ 0 ].length / 32, 'nodes x (matrix+matrixWorld)' ); continue; }
				let diffEl = 0, maxAbs = 0, worldDiff = 0, firstSnap = - 1;
				arrs.forEach( ( a, s ) => { const b = ref[ s ]; for ( let i = 0; i < a.length; i ++ ) if ( ! Object.is( a[ i ], b[ i ] ) ) { diffEl ++; if ( i % 32 >= 16 ) worldDiff ++; if ( firstSnap < 0 ) firstSnap = s; const d = Math.abs( a[ i ] - b[ i ] ); if ( d > maxAbs || Number.isNaN( d ) ) maxAbs = d; } } );
				if ( diffEl ) bad ++;
				console.log( `${task} ${name}${always ? ' (alwaysWasm)' : ''}: ${diffEl === 0 ? 'BIT-EXACT' : 'DIFFERS'} differing elements=${diffEl} (world ${worldDiff}) of ${arrs.length * arrs[ 0 ].length}, max abs diff=${maxAbs}, first differing snapshot=${firstSnap}` );

			}

		}

	}

	server.close();
	process.exit( bad ? 1 : 0 );

} else {

	const out = {};
	for ( let rep = 0; rep < reps; rep ++ ) for ( const [ name, root, cfg ] of variants ) {

		const r = await run( root, 'speed', cfg );
		( out[ name ] ||= [] ).push( r );
		console.error( name, rep, r.error || 'ok' );

	}

	fs.writeFileSync( path.resolve( process.env.OUT || path.join( here, 'results.json' ) ), JSON.stringify( out, null, 1 ) );

}

server.close();
