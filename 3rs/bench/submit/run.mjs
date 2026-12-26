// Driver: node run.mjs <stockTree> <trunkTree> <s5Tree> <out.json> [--quick] [--only kind:n[:shadow],...] [--vsync]
// Puppeteer comes from the trunk tree's node_modules. One browser, one page, scenes in sequence; results are
// written after every scene so a crash keeps what was measured.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { serve } from './server.mjs';

const [ stockTree, trunkTree, s5Tree, outFile, ...rest ] = process.argv.slice( 2 );
const require = createRequire( path.join( path.resolve( trunkTree ), 'package.json' ) );
const puppeteer = require( 'puppeteer' );
const quick = rest.includes( '--quick' );
const vsync = rest.includes( '--vsync' );
const onlyArg = rest.includes( '--only' ) ? rest[ rest.indexOf( '--only' ) + 1 ] : null;
const variants = rest.includes( '--variants' ) ? rest[ rest.indexOf( '--variants' ) + 1 ].split( ',' ) : [ 'stock', 'trunk', 's5' ];
const port = Number( process.env.BENCH_PORT || 8561 );

const ALL = [
	[ 'static', 10000 ], [ 'static', 50000 ],
	[ 'moving', 10000 ], [ 'moving', 50000 ],
	[ 'unique', 10000 ], [ 'unique-moving', 10000 ], [ 'unique-moving', 50000 ],
	[ 'static', 10000, true ], [ 'moving', 10000, true ], [ 'moving', 50000, true ], [ 'unique-moving', 10000, true ],
	[ 'multi', 10000 ],
	[ 'mixed', 10000 ], [ 'mixed', 50000 ],
	[ 'glass', 1000 ], [ 'glass', 4000 ], [ 'groups', 1000 ], [ 'groups', 4000 ], [ 'groups-shared', 4000 ], [ 'groups-shared', 4000, true ],
];
const scenes = onlyArg ? onlyArg.split( ',' ).map( s => { const [ k, n, sh ] = s.split( ':' ); return [ k, Number( n ), sh === 'shadow' ]; } ) : ALL;
const mid = rest.includes( '--mid' ); // the fresh-page series (pages.sh): fewer samples per page, more pages
const P = mid ? { warmup: 60, rounds: 4, ticks: 30, blocks: 4, blockFrames: 20, discard: 4 } : quick ? { warmup: 30, rounds: 2, ticks: 20, blocks: 2, blockFrames: 16, discard: 4 } : { warmup: 60, rounds: 8, ticks: 40, blocks: 12, blockFrames: 20, discard: 4 };

const here = path.dirname( new URL( import.meta.url ).pathname );
const srv = await serve( { '/@stock/': path.resolve( stockTree ) + '/', '/@trunk/': path.resolve( trunkTree ) + '/', '/@s5/': path.resolve( s5Tree ) + '/', '/@bench/': here + '/' }, port );
process.env.RS3_VK = process.env.RS3_VK || 'nvidia'; // chrome-wrap.sh: hearth's GPU through ANGLE / Vulkan
const flags = process.platform === 'darwin' ? [ '--mute-audio', '--enable-precise-memory-info', '--window-size=1300,740', '--js-flags=--expose-gc' ] : [ '--use-angle=vulkan', '--enable-features=Vulkan', '--hide-scrollbars', '--ignore-gpu-blocklist', '--disable-gpu-driver-bug-workarounds', '--disable-gpu-watchdog', '--no-sandbox', '--enable-precise-memory-info',
	'--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--window-size=1300,740', '--js-flags=--expose-gc' ];
if ( ! vsync ) flags.push( '--disable-gpu-vsync', '--disable-frame-rate-limit' );
const browser = await puppeteer.launch( { headless: 'new', executablePath: process.env.BENCH_CHROME || ( process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/home/giblfiz/hearth/3rs-three-r187/3rs-bench/chrome-wrap.sh' ), args: flags, defaultViewport: { width: 1300, height: 740 }, protocolTimeout: 1800000 } );
const result = { variants, started: new Date().toISOString(), host: os.hostname(), cpu: os.cpus()[ 0 ].model, cores: os.cpus().length, params: P, vsync, chrome: await browser.version(), scenes: [] };
const save = () => fs.writeFileSync( outFile, JSON.stringify( result, null, 1 ) );
try {

	const page = await browser.newPage();
	page.on( 'console', m => { const t = m.text(); if ( t.startsWith( '[bench]' ) ) console.log( new Date().toISOString().slice( 11, 19 ), t ); else if ( m.type() === 'error' || m.type() === 'warn' ) console.log( '  page', m.type(), t.slice( 0, 300 ) ); } );
	page.on( 'pageerror', e => console.log( '  pageerror', String( e.message || e ).slice( 0, 300 ) ) );
	await page.goto( `http://127.0.0.1:${port}/@bench/bench.html` );
	await page.waitForFunction( () => window.bench !== undefined, { timeout: 60000 } );
	result.info = await page.evaluate( () => window.bench.info() );
	result.idleRafMs = await page.evaluate( () => window.bench.rafRate() );
	console.log( JSON.stringify( result.info ), 'idle rAF', result.idleRafMs.toFixed( 3 ), 'ms', 'load', os.loadavg()[ 0 ] );
	save();
	for ( const sc of scenes ) {

		const load0 = os.loadavg()[ 0 ];
		try {

			const r = await page.evaluate( o => window.bench.run( o ), { scene: sc, variants, ...P } );
			r.load = [ load0, os.loadavg()[ 0 ] ];
			result.scenes.push( r );

		} catch ( e ) {

			console.log( 'scene failed', sc, String( e.message || e ).slice( 0, 400 ) );
			result.scenes.push( { scene: sc[ 0 ], n: sc[ 1 ], shadow: !! sc[ 2 ], error: String( e.message || e ).slice( 0, 400 ) } );

		}

		await page.evaluate( () => window.gc && window.gc() );
		save();

	}

} finally {

	result.finished = new Date().toISOString();
	save();
	await browser.close();
	srv.close();

}

process.exit( 0 ); // keep-alive sockets would hold the server open
