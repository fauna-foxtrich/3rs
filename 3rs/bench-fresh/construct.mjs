// Time to construct N materials, and the heap they take, in Chrome: one page per tree, class and round, each in its own browser process.
//   node construct.mjs out.jsonl --trees stock=DIR,... --pages 12 [--n 100000] [--budget 230]      Exit code 3: pages are still missing.
// first: the first N of the page ( the engine compiles meanwhile ); later: median of five more N, a garbage collection before each.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { serve } from '../bench-survey/server.mjs';
const args = process.argv.slice( 2 ), out = args[ 0 ], opt = ( k, d ) => { const i = args.indexOf( '--' + k ); return i < 0 ? d : args[ i + 1 ]; };
const trees = opt( 'trees' ).split( ',' ).map( s => s.split( '=' ) ), N = Number( opt( 'n', 100000 ) ), started = Date.now();
const puppeteer = createRequire( path.join( process.env.PUPPETEER_FROM, 'package.json' ) )( 'puppeteer' ), here = import.meta.dirname, port = 8794;
const srv = await serve( { '/@bench/': here + '/', ...Object.fromEntries( trees.map( ( [ n, d ] ) => [ '/@t/' + n + '/', path.resolve( d ) + '/' ] ) ) }, port );
const spotlight = () => + execSync( 'ps -Ao %cpu,command | awk \'/mdworker|\\/mds|mds_stores/{m+=$1} END{print m+0}\'' ).toString();
const done = new Set( fs.existsSync( out ) ? fs.readFileSync( out, 'utf8' ).split( '\n' ).filter( l => l ).map( l => { const j = JSON.parse( l ); return `${ j.scene } ${ j.round } ${ j.tree }`; } ) : [] );
let missing = 0;
for ( let r = 0; r < Number( opt( 'pages', 12 ) ); r ++ ) for ( const scene of [ 'MeshStandardMaterial', 'MeshBasicMaterial' ] ) for ( let k = 0; k < trees.length; k ++ ) {

	const tree = trees[ ( k + r ) % trees.length ][ 0 ];
	if ( done.has( `${ scene } ${ r } ${ tree }` ) ) continue;
	if ( Date.now() - started > Number( opt( 'budget', 230 ) ) * 1000 ) { missing ++; continue; }
	const spot = spotlight(), load = os.loadavg()[ 0 ];
	const browser = await puppeteer.launch( { headless: 'new', args: [ '--no-sandbox', '--mute-audio', '--js-flags=--expose-gc' ] } );
	const page = await browser.newPage(), cdp = await page.createCDPSession();
	await page.goto( `http://127.0.0.1:${ port }/@bench/page.html` );
	const heap = async () => { for ( let i = 0; i < 3; i ++ ) await cdp.send( 'HeapProfiler.collectGarbage' ); return ( await cdp.send( 'Runtime.getHeapUsage' ) ).usedSize; };
	await cdp.send( 'HeapProfiler.enable' );
	await page.evaluate( async ( tree, scene, N ) => {

		const C = ( await import( `/@t/${ tree }/src/Three.js` ) )[ scene ];
		window.make = () => { const a = new Array( N ), t = performance.now(); for ( let i = 0; i < N; i ++ ) a[ i ] = new C(); window.held = a; return performance.now() - t; };
		window.held = new Array( N );

	}, tree, scene, N );
	const h0 = await heap(), first = await page.evaluate( () => make() ), bytes = ( await heap() - h0 ) / N;
	const later = await page.evaluate( () => { const t = []; for ( let i = 0; i < 5; i ++ ) { window.held = null; gc(); t.push( make() ); } return t.sort( ( a, b ) => a - b )[ 2 ]; } );
	const row = { at: new Date().toISOString(), scene, tree, round: r, spot, load, first, later, bytes };
	fs.appendFileSync( out, JSON.stringify( row ) + '\n' ); console.log( scene, r, tree, 'first', first.toFixed( 0 ), 'later', later.toFixed( 0 ), 'bytes', bytes.toFixed( 0 ) );
	await browser.close();

}

srv.close(); process.exit( missing > 0 ? 3 : 0 );
