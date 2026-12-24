// An app open for a few minutes to be played by hand: no fixed clock, nothing recorded or changed in the page, real input events, the Mac's GPU.
//   flock LOCK env WILD=DIR node 3rs/test/wild/hand.mjs APP BUILD OUT [seconds]
// Runs each file OUT/N.js that appears ( N = 1, 2 ... ) as the body of a function of page, sleep and shot( name ), and writes what it returns to OUT/N.txt
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { APPS } from './apps.mjs';
import { serve } from './run.mjs';
import { chrome } from './mac.mjs';

const [ name, build, out, seconds = 280 ] = process.argv.slice( 2 ), app = APPS[ name ], need = createRequire( path.join( import.meta.dirname, '../../../package.json' ) );
const { server, refused } = await serve( app, path.join( process.env.WILD, name ), build ), browser = await chrome( need( 'puppeteer' ) ), page = await browser.newPage(), said = [];
const [ width, height ] = app.size || [ 960, 600 ], end = Date.now() + seconds * 1000, sleep = ms => new Promise( r => setTimeout( r, ms ) );
const shot = async what => { fs.writeFileSync( path.join( out, what + '.png' ), await page.screenshot( { type: 'png' } ) ); };
page.on( 'console', m => said.push( m.type() + ': ' + m.text() ) ); page.on( 'pageerror', e => said.push( 'pageerror: ' + e.message ) );
await page.setViewport( { width, height } );
// counts frames and nothing else
await page.evaluateOnNewDocument( () => { const raf = requestAnimationFrame.bind( globalThis ), n = globalThis.__frames = { n: 0, late: 0, last: 0 }; const f = t => { n.n ++; if ( n.last && t - n.last > 25 ) n.late ++; n.last = t; raf( f ); }; raf( f ); } );
await page.goto( `http://localhost:${ process.env.GATE_PORT || 8770 }${ app.path || '/' }` );
fs.writeFileSync( path.join( out, '0.txt' ), await page.evaluate( () => { const c = document.createElement( 'canvas' ).getContext( 'webgl2' ); return c.getParameter( c.getExtension( 'WEBGL_debug_renderer_info' ).UNMASKED_RENDERER_WEBGL ); } ) );
for ( let i = 1; Date.now() < end; ) {

	const f = path.join( out, i + '.js' );
	if ( ! fs.existsSync( f ) ) { await sleep( 100 ); continue; }
	await sleep( 50 );
	let r; try { r = await new ( async () => {} ).constructor( 'page', 'sleep', 'shot', fs.readFileSync( f, 'utf8' ) )( page, sleep, shot ); } catch ( e ) { r = 'FAILED ' + e.message; }
	const frames = await page.evaluate( () => { const { n, late } = __frames; __frames.n = __frames.late = 0; return `${ n } frames, ${ late } late`; } ).catch( e => e.message );
	fs.writeFileSync( path.join( out, i + '.txt' ), [ JSON.stringify( r ), frames, ...said.splice( 0 ).map( s => s.slice( 0, 200 ) ), ...refused ].join( '\n' ) ); i ++;
	if ( r === 'stop' ) break;

}
await browser.close(); process.exit();
