// What check.mjs says, seen by a real device: batches that the oracle calls equal give stock's picture to the byte, those it calls different give another one; and
// its reading of WGSL ( layouts of structs, index expressions ) is the device's.
//   node 3rs/test/webgpu-draws/gpu.mjs [--real] [--structs 60] [--seed 1]      Chrome's software adapter, or with --real the machine's own. Exit 1 on any difference.
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '../../bench-survey/server.mjs';
import { pristine } from '../../stock.mjs';
import { MINI_BREAKS } from './mini.mjs';
import { BREAKS } from './fastpath.mjs';

const args = process.argv.slice( 2 ), opt = ( k, d ) => { const i = args.indexOf( '--' + k ); return i < 0 ? d : args[ i + 1 ]; };
const here = path.dirname( fileURLToPath( import.meta.url ) ), root = path.resolve( here, '../../..' ), port = + ( process.env.BENCH_PORT || 8893 );
const puppeteer = createRequire( path.join( process.env.PUPPETEER_FROM || root, 'package.json' ) )( 'puppeteer' );
const srv = await serve( { '/@draws/': here + '/', '/webgpu-reads/': path.resolve( here, '../webgpu-reads' ) + '/', '/@stock/': path.resolve( pristine() ) + '/' }, port );
const flags = [ '--mute-audio', '--no-sandbox', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--disable-gpu-watchdog' ]; if ( ! args.includes( '--real' ) ) flags.push( '--use-webgpu-adapter=swiftshader' );
const browser = await puppeteer.launch( { headless: 'new', args: flags, executablePath: process.env.CHROME || undefined } ), page = await browser.newPage(); page.on( 'pageerror', e => console.log( 'page:', e.message ) );
await page.goto( `http://127.0.0.1:${port}/@draws/gpu.html` ); await page.waitForFunction( () => window.ready );

let n = 0, bad = 0;
const expect = ( name, r, same ) => { n ++; const ok = r.same === same && r.refused.length === 0 && r.colours.every( c => c > 3 ); if ( ! ok ) bad ++; console.log( ok ? 'ok  ' : 'BAD ', name, r.same ? 'the same picture' : 'another picture', r.refused.slice( 0, 2 ).join( ' ' ), ok ? '' : JSON.stringify( { ...r, refused: undefined } ) ); };
const byHand = how => page.evaluate( h => window.byHand( h ), how ), scene = ( ...a ) => page.evaluate( ( ...a ) => window.scene( ...a ), ...a );

expect( 'by hand, singly', await byHand( {} ), true ); expect( 'by hand, as a batch', await byHand( { many: true } ), true );
for ( const broken of MINI_BREAKS ) expect( `by hand, ${broken}:`, await byHand( { many: true, broken } ), false );
for ( const k of [ 'solid', 'glass', 'shadows', 'group' ] ) { expect( k + ', stock twice:', ( await scene( k, null ), await scene( k, null ) ), true ); for ( const what of [ [ 'batch' ], [ 'gather', 'bundle' ], [ 'indirect' ] ] ) { const r = await scene( k, { do: what } ); expect( `${k}, ${what}:`, r, true ); if ( ! ( r.did.batches > 0 ) ) { bad ++; console.log( 'no batch', r.did ); } } }
expect( 'group and bundleGroup:', await scene( 'bundleGroup', { do: [ 'batch' ] }, 'group' ), true );
for ( const broken of BREAKS ) { const k = broken === 'swapTransparent' ? 'glass' : 'solid'; expect( `${k}, ${broken}:`, await scene( k, { do: broken === 'staleBundle' ? [ 'bundle' ] : [ 'batch' ], broken } ), broken === 'twice' ? true : false ); } // ( an opaque object drawn twice shows the same: only the oracle sees it )
const structs = + opt( 'structs', 60 ), l = await page.evaluate( ( s, n ) => window.layouts( s, n ), + opt( 'seed', 1 ), structs ); n ++; if ( l.wrong.length || l.refused.length || l.values === 0 ) { bad ++; console.log( 'BAD  layouts', l.wrong.join( '\n' ), l.refused.slice( 0, 2 ) ); } else console.log( `ok   ${structs} random structs, ${l.values} values read as the device does` );
console.log( `${n} checks, ${bad} bad. ${await page.evaluate( () => window.adapter )}` );
await browser.close(); srv.close(); process.exit( bad ? 1 : 0 );
