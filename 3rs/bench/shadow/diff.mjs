// GL call trace equality for the shadow organ: pristine three r187 (base), this tree with __3RS.off = true
// (stock), this tree (rust). Every WebGL call (method, arguments, typed arrays by hash) of several
// frames of seeded shadowed scenes must be identical.
//   BASE=<pristine r187 checkout> PORT=8332 node 3rs/bench/shadow/diff.mjs [quick]
import puppeteer from 'puppeteer';
import path from 'path';
import { writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { serve } from './server.mjs';

const here = path.dirname( fileURLToPath( import.meta.url ) );
const tree = path.resolve( here, '../../..' );
const base = process.env.BASE || path.resolve( tree, '../three-r187' );
const port = Number( process.env.PORT || 8332 );
const quick = process.argv[ 2 ] === 'quick';

const L = { d: [ 'dir' ], s: [ 'spot' ], p: [ 'point' ], ds: [ 'dir', 'spot' ], dsp: [ 'dir', 'spot', 'point' ], dspd: [ 'dir', 'spot', 'point', 'dir' ], ssss: [ 'spot', 'spot', 'spot', 'spot' ], pp: [ 'point', 'point' ], ddd: [ 'dir', 'dir', 'dir' ] };
const cfgs = [];
let seed = 100;
const add = ( n, lights, type, extra, frames ) => cfgs.push( { cfg: { seed: seed ++, n, lights: L[ lights ], type, name: `${lights} ${type}${extra ? ' ' + Object.keys( extra ).join( '+' ) : ''}`, ...extra }, frames: frames || 6 } );

for ( const type of [ 'pcf', 'basic', 'vsm' ] ) for ( const l of [ 'd', 's', 'p', 'ds', 'dsp', 'dspd' ] ) add( 1000, l, type, { lod: true } );
for ( const l of [ 'ssss', 'pp', 'ddd' ] ) add( 1000, l, 'pcf' );
add( 1000, 'dsp', 'pcf', { hooks: 0.01 } );
add( 1000, 'dsp', 'vsm', { hooks: 0.05 } );
add( 1000, 'dp', 'pcf', { hooks: 0.5 } ); cfgs[ cfgs.length - 1 ].cfg.lights = [ 'dir', 'point' ];
add( 1000, 'ddd', 'pcf', { csm: true } );
add( 1000, 'ddd', 'vsm', { csm: true } );
add( 1000, 'dsp', 'pcf', { manual: true }, 8 );
add( 1000, 'dsp', 'pcf', { mapAuto: true }, 8 );
add( 1000, 'ds', 'pcf', { typeFlip: true }, 8 );
add( 1000, 'dsp', 'pcf', { odd: true } );
add( 1000, 'dsp', 'pcf', { clip: true } );
add( 30, 'dsp', 'vsm', { lod: true, hooks: 0.1 } );

// ONLY=<n>: the first n scenarios only (a quick look while debugging)
if ( process.env.ONLY ) cfgs.length = Math.min( cfgs.length, Number( process.env.ONLY ) );

if ( ! quick ) {

	for ( const n of [ 5000, 20000 ] ) {

		add( n, 'd', 'pcf', { lod: true }, 4 );
		add( n, 'dsp', 'pcf', null, 4 );
		add( n, 'dspd', 'vsm', null, 4 );
		add( n, 'ssss', 'basic', null, 4 );
		add( n, 'p', 'pcf', { hooks: 0.001 }, 4 );

	}

	for ( let i = 0; i < 20; i ++ ) add( 300 + i * 90, [ 'd', 's', 'p', 'ds', 'dsp', 'dspd' ][ i % 6 ], [ 'pcf', 'vsm', 'basic' ][ i % 3 ], { lod: true, hooks: i % 4 === 0 ? 0.02 : 0, csm: i % 5 === 0 }, 8 );

}

const server = await serve( { base, stock: tree, rust: tree, bench: here }, port );
const browser = await puppeteer.launch( { headless: true, args: [ '--mute-audio', '--ignore-gpu-blocklist', ...( process.env.SWIFTSHADER ? [ '--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader' ] : [] ) ], protocolTimeout: 0 } );
let failed = 0;
const rows = [];

try {

	const page = await browser.newPage();
	page.on( 'pageerror', e => console.log( 'PAGE ERROR', String( e.message || e ).slice( 0, 400 ) ) );
	page.on( 'console', m => { if ( m.type() === 'error' ) console.log( 'console.error', m.text().slice( 0, 300 ) ); } );
	await page.goto( `http://localhost:${port}/bench/page.html` );
	await page.waitForFunction( () => globalThis.ready === true, { timeout: 120000 } );
	console.log( 'GPU:', await page.evaluate( () => globalThis.glInfo() ) );

	const tot = { calls: 0, draws: 0, walks: 0, crossings: 0, stock: 0, casters: 0, escapes: 0, resumes: 0 };

	for ( const { cfg, frames } of cfgs ) {

		const r = await page.evaluate( ( c, f ) => globalThis.runDiff( c, f, [ 'base', 'stock', 'rust' ] ), cfg, frames );
		const bad = Object.keys( r.differences );
		if ( bad.length ) failed ++;
		const b = r.variants.base;
		tot.calls += b.calls; tot.draws += b.draws;
		for ( const k in r.stats ) tot[ k ] += r.stats[ k ];
		rows.push( { name: cfg.name, n: cfg.n, frames, calls: b.calls, draws: b.draws, hookLog: b.log, stats: r.stats, cullStock: r.cullStock, differences: r.differences } );
		console.log( `${bad.length ? 'DIFF' : 'same'}  n=${cfg.n} ${cfg.name}  frames=${frames} glCalls=${b.calls} draws=${b.draws} hookLog=${b.log} | walks=${r.stats.walks} crossings=${r.stats.crossings} stock=${r.stats.stock} casters=${r.stats.casters} esc=${r.stats.escapes} resumes=${r.stats.resumes} cullStock=${r.cullStock} cullResumes=${r.cullResumes} cullCalls=${r.cullCalls}` );
		for ( const v of bad ) console.log( '   ', v, JSON.stringify( r.differences[ v ] ).slice( 0, 900 ) );

	}

	console.log( `\n${cfgs.length} scenarios, ${failed} with a difference; ${tot.calls} GL calls and ${tot.draws} draws per variant;`, JSON.stringify( tot ) );
	writeFileSync( path.join( here, quick ? 'results-diff-quick.json' : 'results-diff.json' ), JSON.stringify( { scenarios: cfgs.length, failed, tot, rows }, null, 1 ) );

} finally {

	await browser.close();
	server.close();

}

process.exit( failed ? 1 : 0 );
