// differential check of the cull organ against stock three.
//   node 3rs/bench/cull/diff.mjs [quick|odd]      odd: scenes that must fall back to stock, wholly or per object
// Three pages render the same seeded scenes: trunk (stock projectObject + sort), this tree, and
// this tree with __3RS.off = ['cull']. What reaches renderBufferDirect — (object id, geometry id,
// material id, group index), in order — and the order lights are visited must be identical.
import puppeteer from 'puppeteer';
import path from 'path';
import { fileURLToPath } from 'url';
import { serve } from './server.mjs';

const here = path.dirname( fileURLToPath( import.meta.url ) );
const tree = path.resolve( here, '../../..' );
const trunk = process.env.TRUNK || '/home/giblfiz/hearth/3rs-trunk';
const port = Number( process.env.PORT || 8302 );
const quick = process.argv[ 2 ] === 'quick';

const scenarios = [];
const sizes = quick ? [ 1000, 5000 ] : [ 1000, 5000, 20000, 50000 ];
let seed = 100;

for ( const n of sizes ) {

	scenarios.push( { n, seed: seed ++, frames: 6 } );
	scenarios.push( { n, seed: seed ++, frames: 6, transmission: true } );
	scenarios.push( { n, seed: seed ++, frames: 4, sort: false } );
	scenarios.push( { n, seed: seed ++, frames: 4, ortho: true, reversed: true, transmission: true } );
	scenarios.push( { n, seed: seed ++, frames: 4, custom: true, transmission: true } );
	scenarios.push( { n, seed: seed ++, frames: 4, extent: 400 } ); // mostly out of the frustum
	scenarios.push( { n, seed: seed ++, frames: 4, extent: 15 } ); // mostly inside
	scenarios.push( { n, seed: seed ++, frames: 6, pure: true, transmission: true } ); // the kernel's order is final
	scenarios.push( { n, seed: seed ++, frames: 4, pure: true, reversed: true, extent: 20 } );
	scenarios.push( { n, seed: seed ++, frames: 4, pure: true, sort: false } );
	scenarios.push( { n, seed: seed ++, frames: 6, pure: true, calm: true, transmission: true } );
	scenarios.push( { n, seed: seed ++, frames: 6, pure: true, calm: true, reversed: true, ortho: true } );
	scenarios.push( { n, seed: seed ++, frames: 4, flat: true, extent: 25, transmission: true } ); // most of the scene reaches the draw stage
	scenarios.push( { n, seed: seed ++, frames: 4, flat: true, extent: 25, pure: true, calm: true, transmission: true } );
	scenarios.push( { n, seed: seed ++, frames: 4, flat: true, extent: 25, pure: true, calm: true, sort: false } );

}

scenarios.push( { n: 2000, seed: seed ++, frames: 4, edge: true } );
scenarios.push( { n: 2000, seed: seed ++, frames: 4, edge: true, ortho: true } );
scenarios.push( { n: 50, seed: seed ++, frames: 4, edge: true, pure: true } );
scenarios.push( { n: 50, seed: seed ++, frames: 4, edge: true, pure: true, ortho: true } );
scenarios.push( { n: 2000, seed: seed ++, frames: 4, nan: true, transmission: true } );
for ( let i = 0; i < ( quick ? 4 : 40 ); i ++ ) scenarios.push( { n: 300 + i * 37, seed: seed ++, frames: 8, transmission: i % 2 === 0, sort: i % 5 !== 4, custom: i % 7 === 3, reversed: i % 4 === 1, edge: i % 6 === 0, pure: i % 3 === 1 } );

if ( process.argv[ 2 ] === 'odd' ) {

	scenarios.length = 0;
	for ( const odd of [ 'layers', 'field', 'order', 'children', 'getter' ] ) for ( const pure of [ false, true ] ) scenarios.push( { n: 1500, seed: seed ++, frames: 5, odd, pure, transmission: true } );
	for ( const noauto of [ false, true ] ) for ( const pure of [ false, true ] ) scenarios.push( { n: 1500, seed: seed ++, frames: 6, odd: 'hand', noauto, pure, transmission: true } );
	for ( const pure of [ false, true ] ) scenarios.push( { n: 1500, seed: seed ++, frames: 5, odd: 'stockborn', pure, transmission: true } );

}

function runScenario( cfg ) {

	const { T, S } = globalThis;

	if ( ! globalThis.renderer ) {

		globalThis.renderer = S.makeRenderer( T, document.getElementById( 'c' ) );
		globalThis.rec = S.capture( globalThis.renderer );

	}

	const renderer = globalThis.renderer, rec = globalThis.rec;
	renderer.sortObjects = cfg.sort !== false;
	renderer.setOpaqueSort( cfg.custom ? ( a, b ) => ( b.id % 7 ) - ( a.id % 7 ) || a.z - b.z : null );
	renderer.setTransparentSort( cfg.custom ? ( a, b ) => a.renderOrder - b.renderOrder || b.id - a.id : null );

	const before = globalThis.cullStats ? { ...globalThis.cullStats } : null;
	const sc = S.diffScene( T, cfg );
	const frames = [];
	let lodState = 0;

	for ( let f = 0; f < cfg.frames; f ++ ) {

		rec.list = []; sc.log.length = 0;
		renderer.render( sc.scene, sc.camera );
		// LOD.update writes visible on the levels: part of the observable result
		for ( const lod of sc.lods ) for ( const c of lod.children ) lodState = ( lodState * 31 + ( c.visible ? 1 : 2 ) ) | 0;
		frames.push( { list: rec.list, log: sc.log.slice(), lodState } );
		sc.mutate( f );

	}

	const stats = before ? Object.fromEntries( Object.keys( before ).map( k => [ k, globalThis.cullStats[ k ] - before[ k ] ] ) ) : null;
	return { frames, stats };

}

const server = await serve( { trunk, cull: tree, bench: here }, port );
const browser = await puppeteer.launch( { headless: true, executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || '/usr/bin/google-chrome', args: [ '--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist' ], protocolTimeout: 0 } );

let failed = 0, items = 0, cases = 0;
const totals = { calls: 0, crossings: 0, builds: 0, collects: 0, stock: 0, escapes: 0, stale: 0, jsSorts: 0, kernelSorts: 0 };

try {

	const pages = {};

	for ( const [ name, q ] of [ [ 'trunk', 'tree=trunk' ], [ 'cull', 'tree=cull' ], [ 'off', 'tree=cull&cfg=' + encodeURIComponent( JSON.stringify( { off: [ 'cull' ] } ) ) ] ] ) {

		const page = pages[ name ] = await browser.newPage();
		page.on( 'pageerror', e => { console.log( name, 'pageerror', e.message ); failed ++; } );
		page.on( 'console', m => { if ( m.type() === 'error' ) console.log( name, 'console.error', m.text().slice( 0, 300 ) ); } );
		await page.goto( `http://localhost:${port}/bench/page.html?${q}` );
		await page.waitForFunction( 'globalThis.ready === true', { timeout: 60000 } );

	}

	for ( const cfg of scenarios ) {

		const res = {};
		for ( const name of [ 'trunk', 'cull', 'off' ] ) res[ name ] = await pages[ name ].evaluate( runScenario, cfg );

		let ok = true, count = 0;

		for ( const name of [ 'cull', 'off' ] ) {

			for ( let f = 0; f < cfg.frames && ok; f ++ ) {

				const a = res.trunk.frames[ f ], b = res[ name ].frames[ f ];
				if ( name === 'cull' ) count += a.list.length / 4;
				let bad = a.list.length !== b.list.length ? Math.min( a.list.length, b.list.length ) : a.list.findIndex( ( v, i ) => v !== b.list[ i ] );
				if ( bad === - 1 && ( a.log.length !== b.log.length || a.log.some( ( v, i ) => v !== b.log[ i ] ) ) ) bad = - 2;
				if ( bad === - 1 && a.lodState !== b.lodState ) bad = - 3;

				if ( bad !== - 1 ) {

					ok = false;
					const i = bad < 0 ? 0 : bad - bad % 4;
					console.log( `MISMATCH ${name} frame ${f} at item ${bad < 0 ? ( bad === - 2 ? 'lights' : 'lod' ) : i / 4} (lengths ${a.list.length / 4} / ${b.list.length / 4}) stock ${a.list.slice( i, i + 8 )} got ${b.list.slice( i, i + 8 )}` );

				}

			}

		}

		cases ++; items += count;
		if ( ! ok ) failed ++;
		const s = res.cull.stats;
		for ( const k in totals ) totals[ k ] += s[ k ];
		console.log( `${ok ? 'ok  ' : 'FAIL'} ${JSON.stringify( cfg )} items ${count} | renders ${s.calls} crossings ${s.crossings} stockScene ${s.stock} escapes ${s.escapes} jsSorts ${s.jsSorts} kernelSorts ${s.kernelSorts} builds ${s.builds}` );

	}

} finally {

	await browser.close();
	server.close();

}

console.log( `\n${cases} scenarios, ${items} draw items compared, ${failed} failed` );
console.log( 'cull totals', JSON.stringify( totals ) );
if ( totals.crossings === 0 ) { failed ++; console.log( 'the kernel did not run: stock was compared with stock' ); }
process.exit( failed ? 1 : 0 );
