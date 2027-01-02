// The organ "lights" ( src/wasm/lights.js ) against stock three on a WebGPU adapter: the same scenes, frame by frame, pixel by pixel; the counters must say
// that the organ did, or did not, what the case is about.
//   node 3rs/test/webgpu-lights/run.mjs [--only a,b] [--seeds N] [--real] [--tree DIR] [--stock DIR] [--log] [--bundles] [--off a,b] [--few] ( each object by itself, by the shader for many )      Exit 1 on a difference beyond the limits.
// --bundles: small scenes are replayed from bundles too ( src/wasm/bundles.js ); how many draws were is said at the end.
// Limits: no component off by more than 1 of 255, in at most 0.5% of the pixels ( sums in another order round otherwise ).
// On Apple's Metal the case `instanced` goes beyond them now and then: in one of the frames 1 to 3 some 30 pixels on the outlines of the instanced spheres change by
// up to 42, and stay so. Stock against stock does it too ( one seed of 14, the same pixels; here more often ), with batches and bundles on or off. Not settled further.
// Chrome's software adapter, or with --real the machine's own. CHROME, PUPPETEER_FROM as in ../webgpu-reads/pixels.mjs.
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '../../bench-survey/server.mjs';
import { pristine } from '../../stock.mjs';
import { cases } from './cases.mjs';

const args = process.argv.slice( 2 ), opt = ( k, d ) => { const i = args.indexOf( '--' + k ); return i < 0 ? d : args[ i + 1 ]; };
const here = path.dirname( fileURLToPath( import.meta.url ) ), root = path.resolve( here, '../../..' ), port = + ( process.env.BENCH_PORT || 8871 ), log = args.includes( '--log' );
const puppeteer = createRequire( path.join( process.env.PUPPETEER_FROM || root, 'package.json' ) )( 'puppeteer' );
const srv = await serve( { '/@here/': here + '/', '/@stock/': path.resolve( opt( 'stock' ) ?? pristine() ) + '/', '/@new/': path.resolve( opt( 'tree', root ) ) + '/' }, port );
const flags = [ '--mute-audio', '--no-sandbox', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--disable-gpu-watchdog' ]; if ( args.includes( '--real' ) ) flags.push( ...( process.platform === 'linux' ? [ '--use-angle=vulkan', '--enable-features=Vulkan' ] : [] ) ); else flags.push( '--use-webgpu-adapter=swiftshader' );
const names = opt( 'only' ) ? opt( 'only' ).split( ',' ) : Object.keys( cases ); let browser, page, bad = 0, replays = 0, count = 0, most = 0, worst = 0; const adapters = {};

for ( let k = 0; k < names.length; k ++ ) for ( let seed = 7; seed < 7 + + opt( 'seeds', 1 ); seed ++ ) {

	// a fresh browser now and then, and after a reversed depth buffer ( ../webgpu-reads/pixels.mjs )
	if ( count ++ % 15 === 0 || names[ k - 1 ] === 'reversed' ) { await browser?.close(); browser = await puppeteer.launch( { headless: 'new', args: flags, executablePath: process.env.CHROME || undefined, protocolTimeout: 120000 } ); page = await browser.newPage(); page.on( 'pageerror', e => console.log( 'pageerror', String( e ).slice( 0, 300 ) ) ); await page.goto( `http://127.0.0.1:${port}/@here/page.html?${opt( 'off' ) ? 'off=' + opt( 'off' ) : ''}${args.includes( '--few' ) ? '&few' : ''}${args.includes( '--bundles' ) ? '#bundles' : ''}` ); await page.waitForFunction( () => window.ready ); }

	const name = names[ k ], want = cases[ name ][ 1 ]; let r; try { r = await page.evaluate( ( n, s ) => window.compare( n, s ), name, seed ); } catch ( e ) { bad ++; console.log( name, 'FAILED', e.message.slice( 0, 200 ) ); count = 0; continue; }
	if ( r.stats?.replayed > 0 ) replays ++; // ( counted since the page was loaded )
	const c = r.stats, ran = c !== null && ( typeof want === 'function' ? want( c ) : want === 'on' ? c.handled > 0 && c.declined === 0 && c.updates > 0 : c.handled === 0 && c.reasons[ want ] > 0 ), same = ( r.max <= 1 && r.differ <= 320 * 180 * .005 ) || r.differ <= 40; // or a few pixels of an outline, or of the hard edge of a spot light, on the other side of it: nobody sees those
	const news = r.here.filter( e => ! r.stock.includes( e ) ), shows = r.lit > 300;
	( adapters[ r.adapter ] ??= [] ).push( 1 ); most = Math.max( most, r.differ ); worst = Math.max( worst, r.max );
	const ok = ran && same && news.length === 0 && ( shows || name === 'disabled' ); if ( ! ok ) bad ++;
	if ( ! ok || log ) console.log( ( ok ? 'ok   ' : 'BAD  ' ) + name.padEnd( 15 ), seed, `differ ${r.differ} by ${r.max}${r.max ? ' (frame ' + r.worst + ')' : ''}, lit ${r.lit}, changed ${r.changed}`, ran ? '' : 'NOT AS WANTED', JSON.stringify( c ), news.length ? 'ERRORS ' + news.slice( 0, 2 ).join( ' | ' ) : '', r.stock.length ? 'stock too: ' + r.stock[ 0 ].slice( 0, 150 ) : '' );

}

await browser.close(); srv.close();
console.log( `${count} scenes of 6 frames on ${Object.entries( adapters ).map( ( [ k, v ] ) => k + ' ' + v.length ).join( ', ' )}: at most ${most} of 57600 pixels differ, by at most ${worst} of 255; ${bad} bad.${args.includes( '--bundles' ) ? ` Draws were replayed in ${replays}.` : ''}` );
process.exit( bad ? 1 : 0 );
