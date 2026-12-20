// node prof.mjs <stockTree> <trunkTree> <out-prefix> kind:n[:shadow] [frames]
// For each tree, solo page: warm 80 frames, time 120 frames (median render() and shadow-pass ms), then a CPU
// profile over 120 frames; prints self time by function (top 30) and the inclusive time of shadow functions.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { serve } from './server.mjs';
const [ stockTree, trunkTree, out, sc, fr ] = process.argv.slice( 2 );
const [ kind, n, sh ] = sc.split( ':' );
const FR = Number( fr || 120 );
const require = createRequire( path.join( path.resolve( trunkTree ), 'package.json' ) );
const puppeteer = require( 'puppeteer' );
const port = Number( process.env.BENCH_PORT || 8545 );
const here = path.dirname( new URL( import.meta.url ).pathname );
const srv = await serve( { '/@stock/': path.resolve( stockTree ) + '/', '/@trunk/': path.resolve( trunkTree ) + '/', '/@bench/': here + '/' }, port );
const flags = [ '--ignore-gpu-blocklist', '--disable-gpu-watchdog', '--no-sandbox', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-gpu-vsync', '--disable-frame-rate-limit', '--window-size=1300,740' ];
if ( process.env.JSFLAGS ) flags.push( '--js-flags=' + process.env.JSFLAGS );
const trees = ( process.env.TREES || 'stock,trunk' ).split( ',' );
const res = {};
for ( const tree of trees ) {
	const browser = await puppeteer.launch( { headless: 'new', args: flags, defaultViewport: { width: 1300, height: 740 }, protocolTimeout: 600000, dumpio: !! process.env.JSFLAGS } );
	try {
		const page = await browser.newPage();
		page.on( 'pageerror', e => console.log( 'pageerror', String( e.message || e ).slice( 0, 300 ) ) );
		page.on( 'console', m => { if ( m.type() === 'error' ) console.log( 'page error', m.text().slice( 0, 300 ) ); } );
		await page.goto( `http://127.0.0.1:${port}/@bench/prof.html?tree=${tree}&kind=${kind}&n=${n}&shadow=${sh === 'shadow' ? 1 : 0}&pre=${process.env.PRE || ''}` );
		await page.waitForFunction( () => window.ready === true, { timeout: 600000 } );
		await page.evaluate( () => window.prof.frames( 80 ) );
		const timing = [];
		for ( let r = 0; r < 3; r ++ ) timing.push( await page.evaluate( k => window.prof.frames( k ), FR ) );
		const cdp = await page.createCDPSession();
		await cdp.send( 'Profiler.enable' ); await cdp.send( 'Profiler.setSamplingInterval', { interval: 50 } );
		await cdp.send( 'Profiler.start' );
		await page.evaluate( k => window.prof.frames( k ), FR );
		const { profile } = await cdp.send( 'Profiler.stop' );
		const stats = await page.evaluate( () => window.prof.stats() );
		fs.writeFileSync( `${out}-${tree}.cpuprofile`, JSON.stringify( profile ) );
		// self time per function
		const nodes = new Map( profile.nodes.map( x => [ x.id, x ] ) );
		const parent = new Map(); for ( const x of profile.nodes ) for ( const c of x.children || [] ) parent.set( c, x.id );
		const self = new Map(), incl = new Map();
		const key = x => { const c = x.callFrame; return `${c.functionName || '(anon)'} ${c.url.split( '/' ).slice( - 1 )[ 0 ]}:${c.lineNumber + 1}`; };
		const dt = profile.timeDeltas; let total = 0;
		for ( let i = 0; i < profile.samples.length; i ++ ) {
			const d = ( dt[ i + 1 ] || 0 ) / 1000; total += d;
			let x = nodes.get( profile.samples[ i ] );
			self.set( key( x ), ( self.get( key( x ) ) || 0 ) + d );
			const seen = new Set();
			for ( let id = x.id; id !== undefined; id = parent.get( id ) ) { const k = key( nodes.get( id ) ); if ( ! seen.has( k ) ) { seen.add( k ); incl.set( k, ( incl.get( k ) || 0 ) + d ); } }
		}
		const top = [ ...self ].sort( ( a, b ) => b[ 1 ] - a[ 1 ] ).slice( 0, 35 ).map( ( [ k, v ] ) => [ k, +( v / FR ).toFixed( 3 ) ] );
		const inc = [ ...incl ].filter( ( [ k ] ) => /ShadowMap|shadow\.js|renderBufferDirect|setProgram|worldOf|getDepthMaterial|renderObject|renderCasters|shadowWalk|flushCasters/.test( k ) ).sort( ( a, b ) => b[ 1 ] - a[ 1 ] ).slice( 0, 25 ).map( ( [ k, v ] ) => [ k, +( v / FR ).toFixed( 3 ) ] );
		res[ tree ] = { timing, stats, top, inc };
		console.log( `== ${tree} ${sc}: render ${timing.map( t => t.cpu.toFixed( 2 ) ).join( ' ' )} ms, shadow ${timing.map( t => t.shadow.toFixed( 2 ) ).join( ' ' )} ms, calls ${timing[ 0 ].calls}` );
		console.log( JSON.stringify( stats ) );
		console.log( '-- self ms/frame' ); for ( const [ k, v ] of top ) console.log( v.toFixed( 3 ).padStart( 8 ), k );
		console.log( '-- inclusive ms/frame' ); for ( const [ k, v ] of inc ) console.log( v.toFixed( 3 ).padStart( 8 ), k );
	} finally { await browser.close(); }
}
fs.writeFileSync( `${out}.json`, JSON.stringify( res, null, 1 ) );
srv.close();
process.exit( 0 );
