// The first shape of a fresh page, in Chrome: ms of the first and second CylinderGeometry, and of the module's load by parts.
// usage: node 3rs/shape-test/first-call-chrome.mjs [pages per variant]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
const top = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '../..' ), N = + ( process.argv[ 2 ] || 9 );
const head = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp', 'Cache-Control': 'no-store' }; // the 5 us clock
const server = http.createServer( ( q, r ) => {

	const p = new URL( q.url, 'http://x' ).pathname;
	if ( p === '/' ) { r.writeHead( 200, { ...head, 'Content-Type': 'text/html' } ); r.end( '<!DOCTYPE html>' ); return; }
	fs.readFile( path.join( top, p ), ( e, d ) => { r.writeHead( e ? 404 : 200, { ...head, 'Content-Type': 'text/javascript' } ); r.end( e ? '' : d ); } );

} );
await new Promise( r => server.listen( 0, r ) );
const url = `http://localhost:${server.address().port}/`, med = a => a.slice().sort( ( x, y ) => x - y )[ a.length >> 1 ], all = {};

for ( let i = 0; i < N; i ++ ) for ( const v of [ 'off', 'on', 'parts' ] ) {

	const browser = await puppeteer.launch( { executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || '/usr/bin/google-chrome', headless: true, args: [ '--no-sandbox' ] } );
	const page = await browser.newPage();
	await page.goto( url );
	const r = await page.evaluate( async v => {

		globalThis.__3RS = { off: v === 'off' ? [ 'solids' ] : [] };
		const T = await import( '/src/Three.Core.js' ), now = () => performance.now();
		new T.BoxGeometry(); new T.SphereGeometry(); // warm on any page
		await new Promise( r => setTimeout( r, 200 ) );
		if ( v === 'parts' ) {

			const { SOLIDS_WASM: w } = await import( '/src/wasm/solids.wasm.js' );
			const a = now(), b = Uint8Array.fromHex ? Uint8Array.fromHex( w ) : Uint8Array.from( w.match( /../g ), c => parseInt( c, 16 ) ), c = now(), m = new WebAssembly.Module( b ), d = now();
			new WebAssembly.Instance( m, { env: { memory: new WebAssembly.Memory( { initial: 48, maximum: 65536 } ), js_sin: Math.sin, js_cos: Math.cos, js_atan2: Math.atan2 } } );
			return { decode: c - a, compile: d - c, instantiate: now() - d };

		}

		const a = now(); new T.CylinderGeometry(); const b = now(); new T.CylinderGeometry( 1, 2 ); const c = now();
		return { first: b - a, second: c - b };

	}, v );
	for ( const k in r ) ( all[ v + ' ' + k ] ??= [] ).push( r[ k ] );
	await browser.close();

}

for ( const k in all ) console.log( k.padEnd( 18 ), 'median', med( all[ k ] ).toFixed( 3 ), 'min', Math.min( ...all[ k ] ).toFixed( 3 ), 'max', Math.max( ...all[ k ] ).toFixed( 3 ), 'ms' );
server.close();
