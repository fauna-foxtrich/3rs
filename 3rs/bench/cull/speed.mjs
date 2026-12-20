// speed of the visibility + sort phase, stock (trunk) against the cull organ.
//   node 3rs/bench/cull/speed.mjs [rounds]
// CPU ms between scene.onBeforeRender and renderer.info.reset() (see scenes.js timePhase), JIT warm,
// median over frames, then the median over rounds; the two trees alternate round by round.
import puppeteer from 'puppeteer';
import path from 'path';
import { writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { serve } from './server.mjs';

const here = path.dirname( fileURLToPath( import.meta.url ) );
const tree = path.resolve( here, '../../..' );
const trunk = process.env.TRUNK || '/home/giblfiz/hearth/3rs-trunk';
const port = Number( process.env.PORT || 8302 );
const rounds = Number( process.argv[ 2 ] || 5 );

const configs = [];
for ( const n of [ 1000, 10000, 50000 ] ) for ( const inside of [ 0.1, 0.5, 1 ] ) configs.push( { n, inside, label: 'shared' } );
for ( const inside of [ 0.1, 0.5, 1 ] ) configs.push( { n: 50000, inside, unique: true, label: 'unique geometry+material' } );
for ( const inside of [ 0.1, 1 ] ) configs.push( { n: 50000, inside, groups: true, label: 'groups of 10' } );
for ( const inside of [ 0.1, 1 ] ) configs.push( { n: 50000, inside, sort: false, label: 'sortObjects=false' } );
for ( const inside of [ 0.1, 1 ] ) configs.push( { n: 50000, inside, exposed: true, label: 'every matrixWorld read by user code' } );
configs.push( { n: 50000, inside: 0.5, churn: true, label: 'one add+remove per frame (order rebuilt)' } );

function run( cfg ) {

	const { T, S } = globalThis;

	if ( ! globalThis.renderer ) {

		globalThis.renderer = S.makeRenderer( T, document.getElementById( 'c' ) );
		globalThis.renderer.renderBufferDirect = () => {}; // nothing is drawn; the timed span ends before the draw stage anyway

	}

	const renderer = globalThis.renderer;
	renderer.sortObjects = cfg.sort !== false;
	const sc = S.speedScene( T, cfg );
	if ( cfg.exposed ) sc.scene.traverse( o => o.matrixWorld ); // handed out: the organ has to compare each with the slab on every render

	if ( cfg.churn ) {

		const spare = new T.Object3D();
		const render = renderer.render;
		// topology changes outside the timed span
		renderer.render = function ( s, c ) { s.add( spare ); s.remove( spare ); render.call( this, s, c ); };
		const r = S.timePhase( renderer, sc.scene, sc.camera, 30, 60 );
		renderer.render = render;
		return r;

	}

	const before = globalThis.cullStats ? { ...globalThis.cullStats } : null;
	const r = S.timePhase( renderer, sc.scene, sc.camera, 40, 80 );
	if ( before ) r.stats = Object.fromEntries( Object.keys( before ).map( k => [ k, globalThis.cullStats[ k ] - before[ k ] ] ) );
	return r;

}

const server = await serve( { trunk, cull: tree, bench: here }, port );
const browser = await puppeteer.launch( { headless: true, executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || '/usr/bin/google-chrome', args: [ '--js-flags=--expose-gc', '--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist' ], protocolTimeout: 0 } );
const med = a => a.slice().sort( ( x, y ) => x - y )[ a.length >> 1 ];
const out = [];

try {

	const pages = {};

	for ( const name of [ 'trunk', 'cull' ] ) {

		const page = pages[ name ] = await browser.newPage();
		page.on( 'pageerror', e => console.log( name, 'pageerror', e.message ) );
		await page.goto( `http://localhost:${port}/bench/page.html?tree=${name}` );
		await page.waitForFunction( 'globalThis.ready === true', { timeout: 60000 } );

	}

	console.log( 'chrome', await browser.version() );

	for ( const cfg of configs ) {

		const t = { trunk: [], cull: [] };
		let stats = null;

		for ( let r = 0; r < rounds; r ++ ) {

			for ( const name of r % 2 ? [ 'cull', 'trunk' ] : [ 'trunk', 'cull' ] ) {

				await pages[ name ].evaluate( () => { globalThis.gc(); } ); // drop the previous scene; finalizers run between the two calls
				await new Promise( r => setTimeout( r, 50 ) );
				const res = await pages[ name ].evaluate( run, cfg );
				t[ name ].push( res.median );
				if ( res.stats ) stats = res.stats;

			}

		}

		const a = med( t.trunk ), b = med( t.cull );
		const row = { ...cfg, stock: a, cull: b, speedup: a / b, stats };
		out.push( row );
		console.log( `${cfg.label.padEnd( 40 )} n=${String( cfg.n ).padStart( 5 )} inside=${String( cfg.inside * 100 ).padStart( 3 )}%  stock ${a.toFixed( 3 )} ms  cull ${b.toFixed( 3 )} ms  x${( a / b ).toFixed( 2 )}` + ( stats ? `  (escapes/frame ${( stats.escapes / stats.calls ).toFixed( 1 )}, kernelSorts ${stats.kernelSorts}/${stats.calls})` : '' ) );

	}

} finally {

	await browser.close();
	server.close();

}

writeFileSync( path.join( here, 'results-speed.json' ), JSON.stringify( out, null, 1 ) );
