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
// STOCK=<tree>: serve the `stock` variant from that checkout (pristine r187) instead of this tree with __3RS.off; `off` = this tree, __3RS.off, own graph; `nomv` = this tree with only organ mv off
// TRUNK=<tree>: a fourth variant, another checkout (trunk) with every organ on
const variants = process.env.VARIANTS ? process.env.VARIANTS.split( ',' ) : process.env.TRUNK ? [ 'stock', 'cull', 'rust', 'trunk' ] : [ 'stock', 'cull', 'rust' ];
const med = a => a.slice().sort( ( x, y ) => x - y )[ a.length >> 1 ];

const server = await serve( { stock: process.env.STOCK ? path.resolve( process.env.STOCK ) : tree, off: tree, nomv: tree, cull: tree, rust: tree, seam: tree, ...( process.env.TRUNK ? { trunk: path.resolve( process.env.TRUNK ) } : {} ), bench: here }, port );
// GPU_ICD=/usr/share/vulkan/icd.d/nvidia_icd.json: Linux (hearth) on the real GPU through ANGLE/Vulkan, as the gate does
const icd = process.env.GPU_ICD;
const browser = await puppeteer.launch( { headless: true, protocolTimeout: 0,
	args: [ '--mute-audio', '--ignore-gpu-blocklist', '--js-flags=--expose-gc', ...( icd ? [ '--enable-features=Vulkan', '--use-angle=vulkan', '--disable-vulkan-surface', '--disable-gpu-driver-bug-workarounds', '--disable-gpu-watchdog', '--no-sandbox' ] : [] ) ],
	env: icd ? { ...process.env, VK_DRIVER_FILES: icd } : process.env } );
const first = !! process.env.FIRST; // frame 0 of a new scene, one per round
const results = [];

try {

	const page = await browser.newPage();
	page.on( 'pageerror', e => console.log( 'PAGE ERROR', String( e.message || e ).slice( 0, 400 ) ) );
	await page.goto( `http://localhost:${port}/bench/page.html` );
	await page.waitForFunction( () => globalThis.ready === true, { timeout: 120000 } );
	const gpu = await page.evaluate( () => globalThis.glInfo() );
	console.log( 'GPU:', gpu );

	const sizes = process.argv[ 3 ] ? process.argv[ 3 ].split( ',' ).map( Number ) : [ 10000, 50000 ];
	const lightSets = process.argv[ 4 ] ? process.argv[ 4 ].split( ',' ) : [ 'dir', 'spot4', 'point' ];

	if ( first ) for ( const n of sizes ) for ( const lights of lightSets ) {

		const acc = Object.fromEntries( variants.map( v => [ v, { render: [], shadow: [] } ] ) );
		for ( const v of variants ) await page.evaluate( ( v, c ) => globalThis.speedFirst( v, c ), v, { n, lights, nodraw } ); // warm
		for ( let r = 0; r < rounds; r ++ ) for ( const v of variants ) {

			await page.evaluate( () => globalThis.gc && globalThis.gc() );
			const x = await page.evaluate( ( v, c ) => globalThis.speedFirst( v, c ), v, { n, lights, nodraw } );
			acc[ v ].render.push( x.render ); acc[ v ].shadow.push( x.shadow );

		}

		const row = { n, lights, first: true };
		for ( const v of variants ) { row[ v + 'Shadow' ] = med( acc[ v ].shadow ); row[ v + 'Render' ] = med( acc[ v ].render ); row[ v + 'ShadowAll' ] = acc[ v ].shadow.map( x => + x.toFixed( 2 ) ); }
		results.push( row );
		const f = x => x === undefined ? '-' : x.toFixed( 2 );
		console.log( `FIRST n=${n} ${lights} | shadow pass ms stock ${f( row.stockShadow )} cull ${f( row.cullShadow )} rust ${f( row.rustShadow )} (${f( row.stockShadow / row.rustShadow )}x) | render ms stock ${f( row.stockRender )} cull ${f( row.cullRender )} rust ${f( row.rustRender )} (${f( row.stockRender / row.rustRender )}x)` );

	}

	if ( ! first ) for ( const n of sizes ) for ( const lights of lightSets ) {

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
		const row = { n, lights, draws: info[ variants[ 0 ] ].draws, crossings: info.rust ? info.rust.crossings : 0 };
		for ( const v of variants ) { row[ v + 'Shadow' ] = med( acc[ v ].shadow ); row[ v + 'Render' ] = med( acc[ v ].render ); row[ v + 'ShadowAll' ] = acc[ v ].shadow.map( x => + x.toFixed( 2 ) ); }
		results.push( row );
		const f = x => x === undefined ? '-' : x.toFixed( 2 );
		console.log( `n=${n} ${lights} draws/frame=${row.draws} crossings/frame=${row.crossings} | shadow pass ms stock ${f( row.stockShadow )} cull ${f( row.cullShadow )} rust ${f( row.rustShadow )} (${f( row.stockShadow / row.rustShadow )}x)${row.seamShadow ? ' seam ' + f( row.seamShadow ) : ''}${row.trunkShadow ? ' trunk ' + f( row.trunkShadow ) + ' (' + f( row.stockShadow / row.trunkShadow ) + 'x)' : ''} | render ms stock ${f( row.stockRender )} cull ${f( row.cullRender )} rust ${f( row.rustRender )} (${f( row.stockRender / row.rustRender )}x)${row.seamRender ? ' seam ' + f( row.seamRender ) : ''}${row.trunkRender ? ' trunk ' + f( row.trunkRender ) + ' (' + f( row.stockRender / row.trunkRender ) + 'x)' : ''}` );

	}

	writeFileSync( process.env.OUT ? path.resolve( process.env.OUT ) : path.resolve( here, ( ( first ? 'results-first' : 'results-speed' ) + ( nodraw ? '-nodraw' : '' ) + '.json' ) ), JSON.stringify( { gpu, rounds, nodraw, results }, null, 1 ) );

} finally {

	await browser.close();
	server.close();

}
