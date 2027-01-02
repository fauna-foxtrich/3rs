// The programs of run.mjs --pool on a real WebGPU adapter: after each frame the canvas texture of stock three and of this tree with the uniform pool
// on must be the same, byte for byte, and WebGPU must refuse nothing here that it accepts there. The stub of run.mjs checks neither what WebGPU
// accepts nor what a shader reads.
//   node 3rs/test/webgpu-reads/pixels.mjs [--only a,b] [--random N --seed S] ( N of each kind ) [--stock DIR] [--real] [--nopool] [--both] [--lists] [--tree DIR] [--log]     Exit 1 on any difference.
//   --lists: the scenes of ../webgpu-lists too, its cases and --random N of its programs
//   --batches: only the scenes of batches.mjs, and --random N of its programs ( 60 )
//   --off a,b: without these paths ( __3RS.off ); --few: each instance a draw of its own ( __3RS.batchFew ): is a difference the order's, the shader's or the instanced draw's?
//   --nobatch: without instanced draws of ordinary meshes ( WebGPUBatcher.js ). With them a picture may differ in FEW pixels by STEP of 255: counted, and printed ( where colours change steeply, a last bit of the depth or of a coordinate is more than one step )
//   --both: a WebGLRenderer in the same page draws the same scene in turn with the other ( both.mjs ); both pictures are compared
// Chrome's software adapter, or with --real the machine's own (Mac). CHROME, PUPPETEER_FROM as in bench-webgpu/run.mjs.
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '../../bench-survey/server.mjs';
import { pristine } from '../../stock.mjs';
import { cases } from './cases.mjs';
import { recordCases } from './record.mjs';
import { valueCases } from './values.mjs';
import { nodeCases } from './nodes.mjs';
import { pipeCases } from './pipestate.mjs';
import { kindCases } from './kinds.mjs';
import { batchCases } from './batches.mjs';
import { wrapCases } from './wraps.mjs';
import { poolCases, disposedWhileDrawn } from './pool.mjs';
import { cases as listCases } from '../webgpu-lists/programs.mjs';
import { bothCases, webglDiffers } from './both.mjs';

const args = process.argv.slice( 2 ), opt = ( k, d ) => { const i = args.indexOf( '--' + k ); return i < 0 ? d : args[ i + 1 ]; };
const here = path.dirname( fileURLToPath( import.meta.url ) ), root = path.resolve( here, '../../..' ), port = + ( process.env.BENCH_PORT || 8867 );
const stock = opt( 'stock' ) ?? pristine();
const puppeteer = createRequire( path.join( process.env.PUPPETEER_FROM || root, 'package.json' ) )( 'puppeteer' );
const srv = await serve( { '/@here/': here + '/', '/@lists/': path.resolve( here, '../webgpu-lists' ) + '/', '/@stock/': path.resolve( stock ) + '/', '/@new/': path.resolve( opt( 'tree', root ) ) + '/' }, port );
const flags = [ '--mute-audio', '--no-sandbox', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--disable-gpu-watchdog' ]; if ( ! args.includes( '--real' ) ) flags.push( '--use-webgpu-adapter=swiftshader' );
// computeAhead: in which frame its compile is done depends on the clock on a real card, in stock three too
const lists = args.includes( '--lists' ), both = args.includes( '--both' ), names = [ ...Object.keys( cases ), ...Object.keys( recordCases ), ...Object.keys( valueCases ), ...Object.keys( pipeCases ), ...Object.keys( kindCases ), ...Object.keys( nodeCases ), ...Object.keys( wrapCases ), ...Object.keys( poolCases ), ...( both ? Object.keys( bothCases ) : [] ), ...( lists ? Object.keys( listCases ).filter( n => n !== 'compiled' ).map( n => 'lists_' + n ) : [] ) ].concat( Array.from( { length: + opt( 'random', 0 ) }, ( _, i ) => [ 'random', 'randomValues', 'randomRecord', 'randomPipe', 'randomMeet', 'randomKinds', 'randomNodes', 'randomWraps', ...( lists ? [ 'randomLists' ] : [] ) ].map( n => n + ( + opt( 'seed', 1 ) + i ) ) ).flat() ).filter( n => n !== 'computeAhead' || ! args.includes( '--real' ) ).filter( n => ! args.includes( '--only' ) || opt( 'only' ).split( ',' ).includes( n ) || n.startsWith( 'random' ) );
if ( args.includes( '--batches' ) ) names.splice( 0, Infinity, ...Object.keys( batchCases ), ...Array.from( { length: + opt( 'random', 60 ) }, ( _, i ) => 'randomBatch' + ( + opt( 'seed', 1 ) + i ) ) );
const nopool = args.includes( '--nopool' ), kernel = {}, records = {}, pipes = {}; // what the page's kernel took ( project.js, record.js, pipestate.js ), summed over the browsers
const webgl = { drawn: 0, threw: 0, handled: 0, declined: 0 };
// MANY: for the random batched programs. randomBatch60 has 23 such pixels, off by 6 at most, where a free order and instanced draws come together ( either alone stays below
// FEW ): rounding at edges, which nobody would notice
const FEW = 20, MANY = 40, STEP = 8, near = { frames: 0, pixels: 0, most: 0 }, batched = {}; let lastBatches = {}, lates = 0;
let unsteady = 0, bad = 0, frames = 0, blank = 0, moved = 0, lost = 0, browser, page, adapter, last, lastGL, lastRecords, lastPipes, reload = true;

// a page in which nothing is drawn any more finds everything the same: before it is closed it has to draw a scene that is known to show
async function still() { const x = await page.evaluate( () => window.play( 'recOwn', '/@stock/', false, false ) ); if ( x.hashes.some( h => h.blank ) ) { bad ++; console.log( 'the page draws nothing any more' ); } }

for ( let k = 0; k < names.length; k ++ ) {

	if ( k % 40 === 0 || reload ) { // a fresh browser now and then: the programs do not dispose their renderers. And one after a reversed depth buffer: three's
		// renderers share the camera of their quads, which stays reversed, so that whatever is drawn later in the page is empty, in stock too

		if ( ! reload ) await still();
		await browser?.close(); reload = false;
		last = {}; lastBatches = {}; lastGL = {}; lastRecords = {}; lastPipes = {};
		browser = await puppeteer.launch( { headless: 'new', args: flags, executablePath: process.env.CHROME || undefined, protocolTimeout: 300000 } );
		page = await browser.newPage(); await page.goto( `http://127.0.0.1:${port}/@here/pixels.html${args.includes( '--few' ) ? '?few' : ''}${args.includes( '--nobatch' ) ? '#off=batch' : opt( 'off' ) ? '#off=' + opt( 'off' ) : ''}` ); await page.waitForFunction( () => window.ready );

	}

	const name = names[ k ], one = here => page.evaluate( ( n, t, p, w ) => window.play( n, t, p, w ), name, here ? '/@new/' : '/@stock/', here && ! nopool, both ), a = await one( false ), b = await one( true );
	adapter = a.adapter; frames += a.hashes.length; blank += a.hashes.filter( h => h.blank ).length; moved += new Set( a.hashes.map( h => h.hash ) ).size - 1;
	const isNear = h => h.differ !== undefined && h.differ.n <= ( name.startsWith( 'randomBatch' ) ? MANY : FEW ) && h.differ.most <= STEP && b.batches?.batches > 0 && ! args.includes( '--nobatch' );
	for ( const h of b.hashes ) if ( h.differ?.n > 0 && isNear( h ) ) { near.frames ++; near.pixels += h.differ.n; near.most = Math.max( near.most, h.differ.n ); }
	// a frame in the middle of which a callback changed a material ( batches.mjs, late ): what of it shows already may differ, the frames after it not
	const isLate = i => a.late.includes( i ) && b.batches?.batches > 0 && ! both && ! args.includes( '--nobatch' );
	a.hashes.forEach( ( h, i ) => { if ( isLate( i ) && h.hash !== b.hashes[ i ].hash ) lates ++; } );
	const at = a.hashes.findIndex( ( h, i ) => h.hash !== b.hashes[ i ].hash && ! isLate( i ) && ! ( isNear( b.hashes[ i ] ) && ! both ) );
	if ( b.batches ) { for ( const k of [ 'batches', 'objects', 'singles', 'variants' ] ) { batched[ k ] = ( batched[ k ] ?? 0 ) + b.batches[ k ] - ( lastBatches[ k ] ?? 0 ); } lastBatches = b.batches; if ( b.batches.error ) console.log( name, 'a shader for many was refused:', b.batches.error ); }

	if ( b.kernel !== null ) { for ( const i in b.kernel ) kernel[ i ] = ( kernel[ i ] ?? 0 ) + b.kernel[ i ] - ( last[ i ] ?? 0 ); last = b.kernel; }
	if ( b.records !== null ) { for ( const i in b.records ) records[ i ] = ( records[ i ] ?? 0 ) + b.records[ i ] - ( lastRecords[ i ] ?? 0 ); lastRecords = b.records; }
	if ( b.pipes !== null ) { for ( const i in b.pipes ) pipes[ i ] = ( pipes[ i ] ?? 0 ) + b.pipes[ i ] - ( lastPipes[ i ] ?? 0 ); lastPipes = b.pipes; }
	reload = a.reversed;

	if ( both ) {

		webgl.drawn += b.webgl.drawn; webgl.threw += b.webgl.errors.length; webgl.handled += b.webgl.handled - ( lastGL.handled ?? 0 ); webgl.declined += b.webgl.declined - ( lastGL.declined ?? 0 ); lastGL = b.webgl;
		if ( webglDiffers.includes( name ) ) {

			const gpu = x => x.hashes.map( h => h.hash.split( ' ' )[ 0 ] ).join() + JSON.stringify( x.refused ), gl = x => x.hashes.map( h => h.hash.split( ' ' )[ 2 ] ).join() + x.webgl.errors.length, ok = gpu( a ) === gpu( b ) && gl( a ) !== gl( b );
			console.log( name, ok ? 'WebGPU the same, WebGL the known difference' : 'NOT the known difference' ); if ( ! ok ) bad ++;
			continue;

		}

		if ( JSON.stringify( a.webgl.errors ) !== JSON.stringify( b.webgl.errors ) || a.webgl.drawn !== b.webgl.drawn ) { bad ++; console.log( name, 'WebGL: stock', a.webgl, 'here', b.webgl ); continue; }

	}

	if ( ! nopool && disposedWhileDrawn[ name ] !== undefined ) { // 3rs/TEST-DEVIATIONS.md: stock loses the frame, here it is drawn. Both are looked at

		const f = disposedWhileDrawn[ name ], ok = a.refused.some( r => r.frame === f && /destroyed/.test( r.message ) ) && b.refused.length === 0 && ( a.hashes[ f ].hash !== b.hashes[ f ].hash ) === ( name !== 'disposals' ) && b.hashes[ f ].blank === false;
		console.log( name, ok ? `frame ${f}: refused by WebGPU in stock, drawn here` : 'NOT the known difference' ); lost ++;
		if ( ! ok ) { bad ++; console.log( JSON.stringify( { stock: a, here: b } ).slice( 0, 1500 ) ); }
		continue;

	}

	if ( args.includes( '--log' ) ) console.log( name, at < 0 ? 'same' : 'different at frame ' + at, 'refused in stock', JSON.stringify( a.refused ), 'here', JSON.stringify( b.refused ), a.errors.length ? 'errors in stock ' + JSON.stringify( a.errors ) : '', a.hashes.some( h => h.blank ) ? 'empty: ' + a.hashes.map( ( h, i ) => h.blank ? i : '' ).join( ' ' ).trim() : '' );
	const only = b.refused.filter( r => ! a.refused.some( q => q.frame === r.frame ) );
	if ( ! nopool && at >= Math.min( ...a.refused.map( r => r.frame ) ) && a.refused.length > 0 && only.length === 0 && name.startsWith( 'random' ) ) { lost ++; continue; } // the same known difference: a refused frame of stock's, and what builds on it
	if ( at >= 0 && both && only.length === 0 ) { // is stock's own WebGL picture steady? ( lines and points at one depth are not: 3rs/TEST-DEVIATIONS.md )

		const gpu = x => x.hashes.map( h => h.hash.split( ' ' )[ 0 ] ).join(); let steady = true;
		for ( let i = 0; i < 6 && steady; i ++ ) steady = ( await one( false ) ).hashes.every( ( h, j ) => h.hash === a.hashes[ j ].hash );
		if ( steady === false && gpu( a ) === gpu( b ) ) { unsteady ++; continue; }

	}

	if ( at >= 0 || only.length ) { bad ++; console.log( name, at >= 0 ? 'DIFFERENT at frame ' + at + ': ' + a.hashes[ at ].hash + ', here ' + b.hashes[ at ].hash + ' ' + JSON.stringify( b.hashes[ at ].differ ) : 'same', 'refused in stock', a.refused.slice( 0, 2 ), 'here only', only.slice( 0, 2 ) ); }

}

if ( ! reload ) await still();
console.log( `${names.length} programs, ${frames} frames, ${moved} times another picture than the frame before, ${blank} empty; ${lost} with frames that stock loses; ${unsteady ? unsteady + ' whose WebGL picture is not steady in stock; ' : ''}${bad} bad. ${adapter}` );
console.log( 'batches:', JSON.stringify( batched ), 'a few pixels a little off:', JSON.stringify( near ), 'another picture in a frame whose callback changed a material:', lates );
console.log( 'projections:', JSON.stringify( kernel ), 'records:', JSON.stringify( records ), 'pipelines:', JSON.stringify( pipes ), both ? 'WebGL: ' + JSON.stringify( webgl ) : '' );
const idle = ! args.includes( '--only' ) && ( ! ( kernel.handled >= 3 * ( kernel.declined - kernel.small ) ) || ! ( kernel.sorts > 0 ) || ! ( kernel.shadows > 0 ) || ! ( records.moved > 0 ) || ! ( pipes.handled > 0 ) || ! ( records.handled > records.declined ) || ( both && ! ( webgl.handled > webgl.drawn / 2 && webgl.drawn > 0 ) ) ); if ( idle ) console.log( 'THE KERNEL TOOK TOO FEW' );
await browser.close(); srv.close(); process.exit( bad || idle || moved === 0 ? 1 : 0 );
