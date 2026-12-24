// Differential test of the kinds the cull organ decides from their own records, against stock three.
//   node 3rs/bench/cull/diff-kinds.mjs [rounds=1] [--seed N] [--quiet]
// env: TRUNK (the stock tree, default pristine r187), TREE (the tree under test, default this one), PORT.
// Two pages render the same seeded scenes (scenes-kinds.js); every field that kinds-page.js records must be equal.
import puppeteer from 'puppeteer';
import path from 'path';
import { fileURLToPath } from 'url';
import { serve } from './server.mjs';
import { kindsConfigs } from './scenes-kinds.js';

const here = path.dirname( fileURLToPath( import.meta.url ) );
const tree = process.env.TREE || path.resolve( here, '../../..' );
const trunk = process.env.TRUNK || '/home/giblfiz/hearth/3rs-three-r187';
const args = process.argv.slice( 2 );
const seedAt = args.indexOf( '--seed' );
const configs = kindsConfigs( seedAt >= 0 ? Number( args[ seedAt + 1 ] ) : 9000, Number( args[ 0 ] ) || 1 );
const quiet = args.includes( '--quiet' );

const server = await serve( { trunk, cull: tree, bench: here }, Number( process.env.PORT || 8302 ) );
const browser = await puppeteer.launch( { headless: true, executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || '/usr/bin/google-chrome', args: [ '--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist' ], protocolTimeout: 0 } );
let failed = 0, items = 0, errors = 0;
const totals = {}, seen = new Set();

try {

	const pages = {};

	for ( const name of [ 'trunk', 'cull' ] ) {

		const page = pages[ name ] = await browser.newPage();
		page.on( 'pageerror', e => { console.log( name, 'pageerror', e.message ); failed ++; } );
		await page.goto( `http://localhost:${ process.env.PORT || 8302 }/bench/page.html?tree=${ name }` );
		await page.waitForFunction( 'globalThis.ready === true', { timeout: 60000 } );
		await page.evaluate( async () => { globalThis.K = await import( './kinds-page.js' ); globalThis.renderer = globalThis.S.makeRenderer( globalThis.T, document.getElementById( 'c' ) ); } );

	}

	for ( const cfg of configs ) {

		const run = cfg => { const b = globalThis.cullStats ? { ...globalThis.cullStats } : {}; const frames = globalThis.K.runKinds( globalThis.T, globalThis.renderer, cfg ); const s = {}; for ( const k in b ) s[ k ] = globalThis.cullStats[ k ] - b[ k ]; return { frames, s }; };
		const a = await pages.trunk.evaluate( run, cfg ), b = await pages.cull.evaluate( run, cfg );
		let bad = '';

		for ( let f = 0; f < cfg.frames && bad === ''; f ++ ) {

			items += a.frames[ f ].draws.length / 3; for ( const e of a.frames[ f ].errors ) { errors ++; if ( ! seen.has( e ) ) { seen.add( e ); console.log( 'stock throws:', e, JSON.stringify( cfg ), 'frame', f ); } }

			for ( const k of [ 'errors', 'log', 'lists', 'sorts', 'draws', 'state' ] ) {

				const x = a.frames[ f ][ k ], y = b.frames[ f ][ k ];
				const i = x.findIndex( ( v, i ) => v !== y[ i ] );
				if ( i >= 0 || x.length !== y.length ) { bad = `frame ${ f } ${ k } at ${ i } (lengths ${ x.length } / ${ y.length }): stock ${ JSON.stringify( x.slice( Math.max( i, 0 ), i + 3 ) ) } got ${ JSON.stringify( y.slice( Math.max( i, 0 ), i + 3 ) ) }`; break; }

			}

		}

		for ( const k in b.s ) totals[ k ] = ( totals[ k ] || 0 ) + b.s[ k ];
		if ( bad !== '' ) failed ++;
		if ( bad !== '' || ! quiet ) console.log( ( bad === '' ? 'ok   ' : 'FAIL ' ) + JSON.stringify( cfg ) + ' ' + bad );

	}

} finally { await browser.close(); server.close(); }

console.log( `${ configs.length } scenes, ${ items } draws compared, ${ errors } stock errors, ${ failed } failed; ${ JSON.stringify( totals ) }` );
if ( ! ( totals.crossings > 0 ) ) { failed ++; console.log( 'the kernel did not run: stock was compared with stock' ); }
process.exit( failed ? 1 : 0 );
