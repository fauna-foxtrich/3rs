// survey2 driver (Mac): node drive.mjs <stockTree> <trunkTree> <outDir> kind:n[:shadow] [builds=stock,trunk]
// One fresh headless browser per build. Per build: load profile (build + first frame), 60 warm frames,
// unprofiled timing (CPU, CPU+GPU wait, rAF-to-rAF), then a sampled CPU profile over K frames.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { serve } from './server.mjs';

const [ stockTree, trunkTree, outDir, sceneArg, buildsArg ] = process.argv.slice( 2 );
const require = createRequire( path.join( path.resolve( trunkTree ), 'package.json' ) );
const puppeteer = require( 'puppeteer' );
const [ kind, nS, sh ] = sceneArg.split( ':' );
const n = Number( nS ), shadow = sh === 'shadow';
const builds = ( buildsArg || 'stock,trunk' ).split( ',' );
const port = Number( process.env.BENCH_PORT || 8712 );
const INTERVAL = 100; // us
fs.mkdirSync( outDir, { recursive: true } );
const here = path.dirname( new URL( import.meta.url ).pathname );
const srv = await serve( { '/@stock/': path.resolve( stockTree ) + '/', '/@trunk/': path.resolve( trunkTree ) + '/', '/@bench/': here + '/' }, port );
const flags = [ '--hide-scrollbars', '--ignore-gpu-blocklist', '--disable-gpu-driver-bug-workarounds', '--disable-gpu-watchdog', '--no-sandbox',
	'--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--window-size=1300,740',
	'--js-flags=--expose-gc', '--disable-gpu-vsync', '--disable-frame-rate-limit', '--mute-audio' ];
const tag = sceneArg.replace( /:/g, '_' );
const log = m => console.log( new Date().toISOString().slice( 11, 19 ), tag, m );
for ( const b of builds ) {

	const browser = await puppeteer.launch( { headless: 'new', args: flags, defaultViewport: { width: 1300, height: 740 }, protocolTimeout: 1800000 } );
	try {

		const page = await browser.newPage();
		page.on( 'pageerror', e => log( 'pageerror ' + String( e.message || e ).slice( 0, 300 ) ) );
		page.on( 'console', m => { if ( m.type() === 'error' ) log( 'console ' + m.text().slice( 0, 300 ) ); } );
		await page.goto( `http://127.0.0.1:${port}/@bench/page.html?b=${b}` );
		await page.waitForFunction( () => window.bench && window.bench.ready, { timeout: 60000 } );
		const cdp = await page.createCDPSession();
		await cdp.send( 'Profiler.enable' );
		await cdp.send( 'Profiler.setSamplingInterval', { interval: INTERVAL } );
		await cdp.send( 'Profiler.start' );
		const setup = await page.evaluate( ( k, nn, s ) => window.bench.setup( k, nn, s ), kind, n, shadow );
		const lp = ( await cdp.send( 'Profiler.stop' ) ).profile;
		fs.writeFileSync( path.join( outDir, `${tag}_${b}_load.cpuprofile` ), JSON.stringify( lp ) );
		log( `${b} built ${setup.buildMs.toFixed( 0 )} ms, first frame ${setup.firstFrameMs.toFixed( 0 )} ms` );
		await page.evaluate( () => window.bench.frames( 60 ) );
		const meas = await page.evaluate( () => window.bench.measure( 60, 30 ) );
		const K = Math.max( 40, Math.min( 300, Math.round( 3000 / Math.max( meas.cpu, 0.5 ) ) ) );
		await page.evaluate( () => window.gc && window.gc() );
		await cdp.send( 'Profiler.start' );
		const fr = await page.evaluate( k => window.bench.frames( k ), K );
		const fp = ( await cdp.send( 'Profiler.stop' ) ).profile;
		fs.writeFileSync( path.join( outDir, `${tag}_${b}_frame.cpuprofile` ), JSON.stringify( fp ) );
		const glNames = await page.evaluate( () => window.bench.glNames() );
		fs.writeFileSync( path.join( outDir, `${tag}_${b}.json` ), JSON.stringify( { scene: sceneArg, build: b, setup, measure: meas, profiled: fr, interval: INTERVAL, load: os.loadavg(), chrome: await browser.version(), glNames }, null, 1 ) );
		log( `${b} cpu ${meas.cpu.toFixed( 2 )} gpuSide ${meas.gpuSide.toFixed( 2 )} frame ${meas.frame.toFixed( 2 )}; profiled ${K} frames, ${fr.sum.toFixed( 0 )} ms, calls ${fr.calls}` );

	} catch ( e ) { log( `${b} FAILED ${String( e.message || e ).slice( 0, 400 )}` ); } finally { await browser.close(); }

}

srv.close();
process.exit( 0 );
