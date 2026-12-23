// Whole-frame rows for the cull organ (Mac): node drive.mjs <out.json> <rounds> <scene,scene,...> name=tree [name=tree ...]
// One fresh browser per (scene, round, tree); the order of the trees rotates by round. A tree path may end in
// "|off=cull" (globalThis.__3RS.off). Per page: 80 warm frames, then 3 x 80 timed ones; medians of the CPU ms of
// mutate + render ("cpu"), of the visibility + sort span ("vis": scene.onBeforeRender to info.reset, seen from
// outside, so pristine three has it too) and of shadowMap.render ("shadow").
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { serve } from '../../../bench-survey/server.mjs';

const [ out, roundsS, scenesS, ...treesS ] = process.argv.slice( 2 );
const trees = treesS.map( s => { const [ name, rest ] = s.split( '=' ).length > 2 ? [ s.slice( 0, s.indexOf( '=' ) ), s.slice( s.indexOf( '=' ) + 1 ) ] : s.split( '=' ); const [ dir, opt ] = rest.split( '|' ); return { name, dir: path.resolve( dir ), off: opt ? opt.replace( 'off=', '' ) : '' }; } );
const here = path.dirname( new URL( import.meta.url ).pathname );
const require = createRequire( path.join( process.env.PUPP || trees[ 0 ].dir, 'package.json' ) );
const puppeteer = require( 'puppeteer' );
const port = Number( process.env.BENCH_PORT || 8783 );
const mounts = { '/@bench/': path.resolve( here, '../../..' ) + '/' };
for ( const t of trees ) mounts[ `/@${t.name}/` ] = t.dir + '/';
const srv = await serve( mounts, port );
const flags = [ '--hide-scrollbars', '--ignore-gpu-blocklist', '--disable-gpu-driver-bug-workarounds', '--disable-gpu-watchdog', '--no-sandbox',
	'--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--window-size=1300,740',
	'--js-flags=--expose-gc', '--disable-gpu-vsync', '--disable-frame-rate-limit', '--mute-audio' ];
const rows = fs.existsSync( out ) ? JSON.parse( fs.readFileSync( out ) ) : [];
const med = a => { const s = [ ...a ].sort( ( x, y ) => x - y ); return ( s[ ( s.length - 1 ) >> 1 ] + s[ s.length >> 1 ] ) / 2; };
for ( const scene of scenesS.split( ',' ) ) {

	for ( let r = 0; r < Number( roundsS ); r ++ ) for ( let i = 0; i < trees.length; i ++ ) {

		const t = trees[ ( i + r ) % trees.length ];
		const launch = () => puppeteer.launch( { headless: 'new', args: flags, defaultViewport: { width: 1300, height: 740 }, protocolTimeout: 600000 } );
		const browser = await launch().catch( () => new Promise( r => setTimeout( r, 3000 ) ).then( launch ) ); // Chrome updating itself on disk
		try {

			const page = await browser.newPage();
			page.on( 'pageerror', e => console.log( 'pageerror', t.name, String( e.message || e ).slice( 0, 300 ) ) );
			await page.goto( `http://127.0.0.1:${port}/@bench/bench/cull/frames/page.html?b=${t.name}&off=${t.off}` );
			await page.waitForFunction( () => window.bench && window.bench.ready, { timeout: 60000 } );
			const [ kind, n, sh ] = scene.split( ':' );
			await page.evaluate( ( k, nn, s ) => window.bench.setup( k, nn, s ), kind, Number( n ), sh === 'shadow' );
			await page.evaluate( () => window.bench.frames( 80 ) );
			const m = [];
			for ( let k = 0; k < 3; k ++ ) m.push( await page.evaluate( () => window.bench.frames( 80 ) ) );
			const row = { scene, tree: t.name, round: r, cpu: med( m.map( x => x.cpu ) ), vis: med( m.map( x => x.vis ) ), shadow: med( m.map( x => x.shadow ) ), calls: m[ 0 ].calls, load: os.loadavg()[ 0 ], stats: m[ 2 ].stats };
			rows.push( row );

		} catch ( e ) { console.log( 'FAILED', scene, t.name, String( e.message || e ).slice( 0, 300 ) ); } finally { await browser.close(); }

	}

	fs.writeFileSync( out, JSON.stringify( rows ) );
	const base = rows.filter( x => x.scene === scene && x.tree === trees[ 0 ].name ), b0 = med( base.map( x => x.cpu ) );
	for ( const t of trees ) {

		const q = rows.filter( x => x.scene === scene && x.tree === t.name ), c = q.map( x => x.cpu );
		if ( q.length ) console.log( new Date().toISOString().slice( 11, 19 ), scene.padEnd( 26 ), t.name.padEnd( 8 ), `n ${q.length} cpu ${med( c ).toFixed( 3 )} [${Math.min( ...c ).toFixed( 3 )}-${Math.max( ...c ).toFixed( 3 )}] x${( med( c ) / b0 ).toFixed( 3 )}  vis ${med( q.map( x => x.vis ) ).toFixed( 3 )} shadow ${med( q.map( x => x.shadow ) ).toFixed( 3 )} calls ${q[ 0 ].calls}` );

	}

}

srv.close();
process.exit( 0 );
