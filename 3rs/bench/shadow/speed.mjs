// speed of the shadow pass and of render(): this tree with __3RS.off = true (stock), with only the shadow
// organ off (cull), and with it on (rust). One page, own module graph and renderer per variant,
// A-B-C-A-B-C rounds, JIT warm, median of frames per round then median of rounds. Real GL draws.
//   PORT=8332 node 3rs/bench/shadow/speed.mjs [rounds]
import puppeteer from 'puppeteer';
import path from 'path';
import { writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { serve } from './server.mjs';

const here = path.dirname( fileURLToPath( import.meta.url ) );
const tree = path.resolve( here, '../../..' );
const port = Number( process.env.PORT || 8332 );
const rounds = Number( process.argv[ 2 ] || 5 );
const nodraw = !! process.env.NODRAW; // renderBufferDirect stubbed: the pass without its draws
const variants = [ 'stock', 'cull', 'rust' ];
const med = a => a.slice().sort( ( x, y ) => x - y )[ a.length >> 1 ];

const server = await serve( { stock: tree, cull: tree, rust: tree, bench: here }, port );
const browser = await puppeteer.launch( { headless: true, args: [ '--mute-audio', '--ignore-gpu-blocklist', '--js-flags=--expose-gc' ], protocolTimeout: 0 } );
const results = [];

try {

	const page = await browser.newPage();
	page.on( 'pageerror', e => console.log( 'PAGE ERROR', String( e.message || e ).slice( 0, 400 ) ) );
	await page.goto( `http://localhost:${port}/bench/page.html` );
	await page.waitForFunction( () => globalThis.ready === true, { timeout: 120000 } );
	const gpu = await page.evaluate( () => globalThis.glInfo() );
	console.log( 'GPU:', gpu );

	for ( const n of ( process.argv[ 3 ] ? process.argv[ 3 ].split( ',' ).map( Number ) : [ 10000, 50000 ] ) ) for ( const lights of [ 'dir', 'spot4', 'point' ] ) {

		const frames = nodraw ? 40 : ( n > 10000 ? 8 : 24 );
		await page.evaluate( ( c, v ) => globalThis.speedSetup( c, v ), { n, lights, nodraw }, variants );
		console.log( 'setup done', n, lights );
		for ( const v of variants ) console.log( 'warm', v, JSON.stringify( await page.evaluate( ( v, f ) => globalThis.speedRound( v, f ), v, frames ) ) ); // warm
		for ( const v of variants ) await page.evaluate( ( v, f ) => globalThis.speedRound( v, f ), v, frames );
		const acc = Object.fromEntries( variants.map( v => [ v, { render: [], shadow: [] } ] ) );
		let info = {};

		for ( let r = 0; r < rounds; r ++ ) for ( const v of variants ) {

			await page.evaluate( () => globalThis.gc && globalThis.gc() );
			const x = await page.evaluate( ( v, f ) => globalThis.speedRound( v, f ), v, frames );
			acc[ v ].render.push( x.render ); acc[ v ].shadow.push( x.shadow );
			info[ v ] = x;

		}

		await page.evaluate( () => globalThis.speedTeardown() );
		const row = { n, lights, draws: info.stock.draws, crossings: info.rust.crossings };
		for ( const v of variants ) { row[ v + 'Shadow' ] = med( acc[ v ].shadow ); row[ v + 'Render' ] = med( acc[ v ].render ); row[ v + 'ShadowAll' ] = acc[ v ].shadow.map( x => + x.toFixed( 2 ) ); }
		results.push( row );
		const f = x => x.toFixed( 2 );
		console.log( `n=${n} ${lights} draws/frame=${row.draws} crossings/frame=${row.crossings} | shadow pass ms stock ${f( row.stockShadow )} cull ${f( row.cullShadow )} rust ${f( row.rustShadow )} (${f( row.stockShadow / row.rustShadow )}x) | render ms stock ${f( row.stockRender )} cull ${f( row.cullRender )} rust ${f( row.rustRender )} (${f( row.stockRender / row.rustRender )}x)` );

	}

	writeFileSync( path.join( here, nodraw ? 'results-speed-nodraw.json' : 'results-speed.json' ), JSON.stringify( { gpu, rounds, nodraw, results }, null, 1 ) );

} finally {

	await browser.close();
	server.close();

}
