// node run.mjs <puppeteer-tree> <out.json> [names,...]  (BENCH_PORT, default 8741). One headless Chrome, page served
// with COOP/COEP so a shared memory can be made. Flags as the whole-frame bench.
import { createRequire } from 'node:module';
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os';
const [ tree, outFile, namesArg ] = process.argv.slice( 2 );
const require = createRequire( path.join( path.resolve( tree ), 'package.json' ) );
const puppeteer = require( 'puppeteer' );
const port = Number( process.env.BENCH_PORT || 8741 ), here = path.dirname( new URL( import.meta.url ).pathname );
const srv = http.createServer( ( q, r ) => { const f = path.join( here, new URL( q.url, 'http://x' ).pathname ); if ( ! fs.existsSync( f ) ) { r.writeHead( 404 ); return r.end(); }
	r.writeHead( 200, { 'content-type': f.endsWith( '.js' ) ? 'text/javascript' : 'text/html', 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp' } ); fs.createReadStream( f ).pipe( r ); } ).listen( port );
const flags = [ ...( process.env.JSFLAGS ? [ '--js-flags=' + process.env.JSFLAGS ] : [] ), '--ignore-gpu-blocklist', '--disable-gpu-driver-bug-workarounds', '--disable-gpu-watchdog', '--no-sandbox', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-gpu-vsync', '--disable-frame-rate-limit', '--mute-audio' ];
// hearth: HEARTH_GPU=1 runs ANGLE on Vulkan on the NVIDIA ICD (the chrome-wrap.sh launcher), as the hearth profiles did
const exe = process.env.HEARTH_GPU ? '/home/giblfiz/hearth/3rs-three-r187/3rs-bench/chrome-wrap.sh' : undefined;
if ( exe ) { process.env.RS3_VK = 'nvidia'; flags.push( '--use-angle=vulkan', '--enable-features=Vulkan' ); }
const browser = await puppeteer.launch( { headless: 'new', executablePath: exe, args: flags, protocolTimeout: 600000 } );
try {
	const page = await browser.newPage();
	page.on( 'console', m => console.log( 'page', m.text() ) ); page.on( 'pageerror', e => console.log( 'pageerror', e.message ) );
	await page.goto( `http://127.0.0.1:${port}/page.html${process.env.PAGES ? '?pages=' + process.env.PAGES : ''}` );
	await page.waitForFunction( () => window.micro !== undefined, { timeout: 60000 } );
	const info = await page.evaluate( () => window.micro.info ), all = await page.evaluate( () => window.micro.names );
	const names = namesArg ? namesArg.split( ',' ) : all;
	const res = await page.evaluate( o => window.micro.run( o ), { names, rounds: Number( process.env.ROUNDS || 3 ) } );
	const out = { host: os.hostname(), chrome: await browser.version(), info, load: os.loadavg()[ 0 ], at: new Date().toISOString(), nsPerDraw: res };
	fs.writeFileSync( outFile, JSON.stringify( out, null, 1 ) );
	for ( const n of names ) console.log( n.padEnd( 22 ), res[ n ].toFixed( 0 ).padStart( 6 ), 'ns/draw' );
	console.log( info.renderer, 'isolated', info.isolated, out.chrome );
} finally { await browser.close(); srv.close(); }
process.exit( 0 );
