// The programs of run.mjs --pool on a real WebGPU adapter: after each frame the canvas texture of stock three and of this tree with the uniform pool
// on must be the same, byte for byte, and WebGPU must refuse nothing here that it accepts there. The stub of run.mjs checks neither what WebGPU
// accepts nor what a shader reads.
//   node 3rs/test/webgpu-reads/pixels.mjs [--only a,b] [--random N --seed S] ( N of each kind ) [--stock DIR] [--real] [--nopool]     Exit 1 on any difference.
// Chrome's software adapter, or with --real the machine's own (Mac). CHROME, PUPPETEER_FROM as in bench-webgpu/run.mjs.
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '../../bench-survey/server.mjs';
import { pristine } from '../../stock.mjs';
import { cases } from './cases.mjs';
import { recordCases } from './record.mjs';
import { poolCases, disposedWhileDrawn } from './pool.mjs';

const args = process.argv.slice( 2 ), opt = ( k, d ) => { const i = args.indexOf( '--' + k ); return i < 0 ? d : args[ i + 1 ]; };
const here = path.dirname( fileURLToPath( import.meta.url ) ), root = path.resolve( here, '../../..' ), port = + ( process.env.BENCH_PORT || 8867 );
const stock = opt( 'stock' ) ?? pristine();
const puppeteer = createRequire( path.join( process.env.PUPPETEER_FROM || root, 'package.json' ) )( 'puppeteer' );
const srv = await serve( { '/@here/': here + '/', '/@stock/': path.resolve( stock ) + '/', '/@new/': root + '/' }, port );
const flags = [ '--mute-audio', '--no-sandbox', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--disable-gpu-watchdog' ]; if ( ! args.includes( '--real' ) ) flags.push( '--use-webgpu-adapter=swiftshader' );
const names = [ ...Object.keys( cases ), ...Object.keys( recordCases ), ...Object.keys( poolCases ) ].concat( Array.from( { length: + opt( 'random', 0 ) }, ( _, i ) => [ 'random', 'randomRecord', 'randomMeet' ].map( n => n + ( + opt( 'seed', 1 ) + i ) ) ).flat() ).filter( n => ! args.includes( '--only' ) || opt( 'only' ).split( ',' ).includes( n ) || n.startsWith( 'random' ) );
let bad = 0, frames = 0, blank = 0, moved = 0, lost = 0, unsteady = 0, ran = {}, last = null, browser, page, adapter;

const add = () => { for ( const k in last ) ran[ k ] = ( ran[ k ] || 0 ) + last[ k ]; last = null; }; // the counters live as long as a page

for ( let k = 0; k < names.length; k ++ ) {

	if ( k % 40 === 0 ) { // a fresh browser now and then: the programs do not dispose their renderers

		await browser?.close(); add();
		browser = await puppeteer.launch( { headless: 'new', args: flags, executablePath: process.env.CHROME || undefined, protocolTimeout: 300000 } );
		page = await browser.newPage(); await page.goto( `http://127.0.0.1:${port}/@here/pixels.html` ); await page.waitForFunction( () => window.ready );

	}

	const name = names[ k ], one = here => page.evaluate( ( n, t, p ) => window.play( n, t, p ), name, here ? '/@new/' : '/@stock/', here && ! args.includes( '--nopool' ) ), b = await one( true ); let a = await one( false );
	adapter = a.adapter; last = b.ran; frames += a.hashes.length; blank += a.hashes.filter( h => h.blank ).length; moved += new Set( a.hashes.map( h => h.hash ) ).size - 1;
	let at = a.hashes.findIndex( ( h, i ) => h.hash !== b.hashes[ i ].hash );

	// Chrome's software adapter does not always draw stock three's own frame the same way twice (a face of a mesh, up to 74 of 255; r188 against itself).
	// So a difference stands only if six plays of each side have no picture of that frame in common.

	if ( at >= 0 && a.refused.length === 0 ) {

		const seen = [ a, b ].map( x => x.hashes.map( h => new Set( [ h.hash ] ) ) ), apart = () => seen[ 0 ].findIndex( ( s, f ) => ! [ ...s ].some( h => seen[ 1 ][ f ].has( h ) ) );
		for ( let i = 0; i < 5 && apart() >= 0; i ++ ) for ( const x of [ 0, 1 ] ) ( await one( x === 1 ) ).hashes.forEach( ( h, f ) => seen[ x ][ f ].add( h.hash ) );
		at = apart(); if ( at < 0 ) unsteady ++;

	}

	if ( disposedWhileDrawn[ name ] !== undefined && ! args.includes( '--nopool' ) ) { // 3rs/TEST-DEVIATIONS.md: stock loses the frame, the pool draws it. Both are looked at. Without the pool the frame is lost here too

		const f = disposedWhileDrawn[ name ]; for ( let i = 0; i < 8 && ! a.refused.some( r => r.frame === f ); i ++ ) a = await one( false );
		const ok = a.refused.some( r => r.frame === f && /destroyed/.test( r.message ) ) && b.refused.length === 0 && ( a.hashes[ f ].hash !== b.hashes[ f ].hash ) === ( name !== 'disposals' ) && b.hashes[ f ].blank === false;
		console.log( name, ok ? `frame ${f}: refused by WebGPU in stock, drawn here` : 'NOT the known difference' ); lost ++;
		if ( ! ok ) { bad ++; console.log( JSON.stringify( { stock: a, here: b } ).slice( 0, 1500 ) ); }
		continue;

	}

	// A buffer destroyed in the frame that uses it: whether WebGPU refuses the frame is a matter of time in stock too ( disposals: 47 of 60 plays of r188,
	// 51 of 60 here ). So a refusal here stands unless one of eight more plays of stock's is refused in the same frame.

	let only = b.refused; const alone = () => ( only = only.filter( r => ! a.refused.some( q => q.frame === r.frame ) ) ).length > 0;
	for ( let i = 0; alone() && i < 8; i ++ ) a.refused.push( ...( await one( false ) ).refused );
	if ( at >= Math.min( ...a.refused.map( r => r.frame ) ) && only.length === 0 && name.startsWith( 'random' ) ) { lost ++; continue; } // the same known difference: a refused frame of stock's, and what builds on it
	if ( at >= 0 || only.length ) { bad ++; console.log( name, at >= 0 ? 'DIFFERENT at frame ' + at : 'same', 'refused in stock', a.refused.slice( 0, 2 ), 'here only', only.slice( 0, 2 ) ); }

}

console.log( `${names.length} programs, ${frames} frames, ${moved} times another picture than the frame before, ${blank} empty; ${lost} with frames that stock loses; ${unsteady} that the adapter draws now this way, now that; ${bad} bad. ${adapter}` );
add(); console.log( `records: ${ran.handled} turns answered by the kernel ( ${ran.moved} moved ), ${ran.declined} by three; projections: ${ran.projections} by the kernel, ${ran.three} three's ( ${ran.small} of them quads )` );
if ( ! args.includes( '--only' ) && ! ( ran.moved > 0 && ran.projections > 0 ) ) { bad ++; console.log( 'an organ never ran' ); }
await browser.close(); srv.close(); process.exit( bad || moved === 0 ? 1 : 0 );
