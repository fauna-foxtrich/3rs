// CPU profile of the shadow pass for one variant (default rust), renderBufferDirect stubbed: self time by function.
//   PORT=8455 node 3rs/bench/shadow/profile.mjs [variant] [n] [lights]
import puppeteer from 'puppeteer';
import path from 'path';
import { fileURLToPath } from 'url';
import { serve } from './server.mjs';

const here = path.dirname( fileURLToPath( import.meta.url ) );
const tree = path.resolve( here, '../../..' );
const port = Number( process.env.PORT || 8332 );
const [ v = 'rust', n = '10000', lights = 'dir' ] = process.argv.slice( 2 );
const server = await serve( { stock: tree, cull: tree, rust: tree, seam: tree, bench: here }, port );
const browser = await puppeteer.launch( { headless: true, args: [ '--mute-audio', '--js-flags=--expose-gc' ], protocolTimeout: 0 } );
try {
	const page = await browser.newPage();
	await page.goto( `http://localhost:${port}/bench/page.html` );
	await page.waitForFunction( () => globalThis.ready === true );
	await page.evaluate( ( c, vs ) => globalThis.speedSetup( c, vs ), { n: + n, lights, nodraw: true }, [ v ] );
	await page.evaluate( v => globalThis.speedRound( v, 40 ), v );
	const cdp = await page.createCDPSession();
	await cdp.send( 'Profiler.enable' ); await cdp.send( 'Profiler.setSamplingInterval', { interval: 50 } );
	await cdp.send( 'Profiler.start' );
	const r = await page.evaluate( v => globalThis.speedRound( v, 200 ), v );
	const { profile } = await cdp.send( 'Profiler.stop' );
	const self = new Map(), dt = profile.timeDeltas, byId = new Map( profile.nodes.map( x => [ x.id, x ] ) );
	for ( let i = 0; i < profile.samples.length; i ++ ) { const node = byId.get( profile.samples[ i ] ); const k = node.callFrame.functionName + ' ' + path.basename( node.callFrame.url ) + ':' + node.callFrame.lineNumber; self.set( k, ( self.get( k ) || 0 ) + ( dt[ i ] || 0 ) ); }
	const tot = [ ...self.values() ].reduce( ( a, b ) => a + b, 0 );
	console.log( v, n, lights, JSON.stringify( r ) );
	for ( const [ k, t ] of [ ...self ].sort( ( a, b ) => b[ 1 ] - a[ 1 ] ).slice( 0, 25 ) ) console.log( ( 100 * t / tot ).toFixed( 1 ).padStart( 5 ) + '%  ' + k );
} finally { await browser.close(); server.close(); }
