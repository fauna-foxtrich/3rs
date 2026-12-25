// Footprint: how many functions one renderer.render() runs, this tree against pristine three (3rs/stock.mjs), counted exactly by V8
// (Profiler precise coverage with call counts). At a page's pace (one frame per display frame) each function a render enters is
// cold, and the cost of a small scene follows the number of them more than the work. No quiet machine
// is needed: the counts are the same on any machine. Both libraries load from src/ into one page (page.html), each renders the
// same scenes; a function counts if it ran at least once a render.
//   node 3rs/test/footprint/run.mjs   env: TREE (the checkout to count, default this one), STOCK_TREE (as the other tests), PORT (8597), N (renders counted, 20), LIST (a scene: also name
//   the functions of ours whose name and file stock has no function a render for)
// Exit 1 if a row's count for this tree is over its limit in LIMITS: each limit is the count when it was set, so the
// number can only go down. Lower a limit when a change brings a row below it.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer';
import { pristine } from '../../stock.mjs';

const here = path.dirname( fileURLToPath( import.meta.url ) ), tree = path.resolve( process.env.TREE || path.join( here, '../../..' ) );
// [ scene, full-screen quads drawn after it ]: functions a render of this tree, at most (set 2026-12-24, fix/small-scenes)
const LIMITS = [
	[ 'empty', 0, 87 ],
	[ 'quad', 0, 157 ],
	[ '5 meshes', 0, 197 ], // 207 until cull's TINY went from 4 to 24
	[ 'mixed', 0, 275 ],
	[ '50 meshes', 4, 230 ]
];
const STOCK = pristine( { full: true } ), PORT = + ( process.env.PORT || 8597 ), N = + ( process.env.N || 20 );
const roots = { '/stock/': STOCK, '/ours/': tree, '/t/': here };
const server = http.createServer( ( req, res ) => {

	const url = decodeURIComponent( req.url.split( '?' )[ 0 ] );
	const k = Object.keys( roots ).find( r => url.startsWith( r ) );
	const p = k ? path.join( roots[ k ], url.slice( k.length ) ) : null;
	if ( ! p || ! fs.existsSync( p ) || fs.statSync( p ).isDirectory() ) { res.writeHead( 404 ); return res.end(); }
	res.writeHead( 200, { 'Content-Type': p.endsWith( '.html' ) ? 'text/html' : p.endsWith( '.wasm' ) ? 'application/wasm' : 'application/javascript', 'Cache-Control': 'no-store' } );
	fs.createReadStream( p ).pipe( res );

} );
await new Promise( r => server.listen( PORT, '127.0.0.1', r ) );
const browser = await puppeteer.launch( { executablePath: process.env.SUBMIT_CHROME || '/opt/google/chrome/chrome', headless: 'new', args: [ '--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader' ], protocolTimeout: 0 } );
let over = 0;

try {

	const page = await browser.newPage();
	page.on( 'pageerror', e => { console.error( 'PAGEERROR', e.message ); over ++; } );
	await page.goto( `http://127.0.0.1:${ PORT }/t/page.html?a=/stock/src/Three.js&b=/ours/src/Three.js`, { waitUntil: 'load' } );
	await page.waitForFunction( () => window.ready === true, { timeout: 120000 } );
	const c = await page.createCDPSession();
	await c.send( 'Profiler.enable' );
	await c.send( 'Profiler.startPreciseCoverage', { callCount: true, detailed: false } );
	console.log( 'scene'.padEnd( 20 ) + 'functions a render: stock / ours (limit)   calls a render: stock / ours' );

	for ( const [ scene, quads, limit ] of LIMITS ) {

		const out = [];
		for ( const w of [ 0, 1 ] ) {

			await page.evaluate( ( w, k, q ) => { for ( let i = 0; i < 30; i ++ ) runs[ w ]( k, q ); }, w, scene, quads ); // warm (lazy setup, programs)
			await c.send( 'Profiler.takePreciseCoverage' ); // counts from here
			await page.evaluate( ( w, k, q, n ) => { for ( let i = 0; i < n; i ++ ) runs[ w ]( k, q ); }, w, scene, quads, N );
			const { result } = await c.send( 'Profiler.takePreciseCoverage' ), root = w === 0 ? '/stock/' : '/ours/';
			let fns = 0, calls = 0; const names = [];
			for ( const s of result ) {

				if ( ! s.url.includes( root ) || s.url.includes( '/t/' ) ) continue;
				for ( const f of s.functions ) { const n = f.ranges[ 0 ].count / N; if ( n >= 0.99 ) { fns ++; calls += n; names.push( ( f.functionName || '(anonymous)' ) + ' ' + s.url.split( '/' ).pop() + ( n > 1.01 ? ' x' + n.toFixed( 1 ) : '' ) ); } }

			}
			out.push( [ fns, calls, names ] );

		}

		if ( process.env.LIST === scene ) { const key = x => x.replace( / x[\d.]+$/, '' ), theirs = new Set( out[ 0 ][ 2 ].map( key ) ); console.log( '  ours only: ' + out[ 1 ][ 2 ].filter( x => ! theirs.has( key( x ) ) ).join( ', ' ) ); }
		const bad = out[ 1 ][ 0 ] > limit;
		if ( bad ) over ++;
		console.log( `${ scene }${ quads ? ' + ' + quads + ' quads' : '' }`.padEnd( 20 ) + `${ out[ 0 ][ 0 ] } / ${ out[ 1 ][ 0 ] } (${ limit })`.padEnd( 39 ) + `${ out[ 0 ][ 1 ].toFixed( 0 ) } / ${ out[ 1 ][ 1 ].toFixed( 0 ) }${ bad ? '   OVER the limit' : '' }` );

	}

} finally { await browser.close(); server.closeAllConnections(); server.close(); }

console.log( over ? `FAIL: ${ over } row(s) over the limit` : 'PASS' );
process.exit( over ? 1 : 0 );
