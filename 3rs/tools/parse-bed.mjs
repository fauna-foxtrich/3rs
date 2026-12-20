// 3rs parse organ: differential and speed bed driver.
//   PORT=8332 node 3rs/tools/parse-bed.mjs diff <format> [count=300] [seed=1]
//   PORT=8332 node 3rs/tools/parse-bed.mjs bench <format> [sizes=100000,1000000,5000000]
//   PORT=8332 node 3rs/tools/parse-bed.mjs mem <format> [sizes]
// Run from the repository root. Chrome comes from PUPPETEER_EXECUTABLE_PATH (headless).
import puppeteer from 'puppeteer';
import { execSync } from 'child_process';
import { createServer } from '../../utils/server.js';

const port = Number( process.env.PORT || 8332 );
const [ mode, format, a3, a4 ] = process.argv.slice( 2 );
const server = createServer();
await new Promise( r => server.listen( port, r ) );

async function open() {

	const browser = await puppeteer.launch( {
		headless: true,
		args: [ '--no-sandbox', '--mute-audio', '--js-flags=--expose-gc --max-old-space-size=12000' ],
		protocolTimeout: 0,
		userDataDir: './.puppeteer_profile_parse'
	} );
	const page = await browser.newPage();
	page.on( 'console', m => console.log( 'page:', m.text() ) );
	page.on( 'pageerror', e => console.log( 'page error:', e.message ) );
	page.on( 'error', e => { console.log( 'PAGE CRASHED:', e.message ); browser.close().finally( () => process.exit( 2 ) ); } );
	await page.goto( `http://localhost:${port}/3rs/tools/parse-bed/index.html` );
	await page.waitForFunction( 'window.bedReady === true', { timeout: 60000 } );
	return { browser, page };

}

// resident memory of this browser's renderer, MB
function rendererRss( browser ) {

	const root = browser.process().pid;
	const rows = execSync( 'ps -axo pid=,ppid=,rss=,command=' ).toString().split( '\n' ).map( l => l.trim().split( /\s+/ ) );
	let best = 0;
	for ( const r of rows ) if ( Number( r[ 1 ] ) === root && /type=renderer/.test( r.slice( 3 ).join( ' ' ) ) ) best = Math.max( best, Number( r[ 2 ] ) / 1024 );
	return best;

}

let failed = false;

try {

	if ( mode === 'diff' ) {

		const count = Number( a3 || 300 ), seed = Number( a4 || 1 );
		const { browser, page } = await open();

		try {

			const out = [ await page.evaluate( f => window.bed.diffFiles( f ), format ) ];
			let sets = await page.evaluate( f => window.bed.sets( f ), format );
			if ( process.env.SETS ) sets = sets.filter( s => process.env.SETS.split( ',' ).includes( s ) );

			for ( const set of sets ) {

				const n = /sizes$/i.test( set ) ? Math.min( count, Number( process.env.SIZES || 9 ) ) : count;
				// in slices, so a huge case does not pin its neighbours in memory
				const step = /sizes$/i.test( set ) ? 1 : 100;
				const parts = [];
				for ( let i = 0; i < n; i += step ) parts.push( await page.evaluate( ( f, s, sd, c, i ) => window.bed.diffSet( f, s, sd + i, c ), format, set, seed + i, Math.min( step, n - i ), i ) );
				out.push( parts.reduce( ( acc, p ) => ( { set: p.set, cases: acc.cases + p.cases, identical: acc.identical + p.identical, fastPath: acc.fastPath + p.fastPath, stockThrew: acc.stockThrew + p.stockThrew, failures: acc.failures.concat( p.failures ).slice( 0, 8 ) } ) ) );

			}

			for ( const o of out ) {

				console.log( `${o.identical === o.cases ? 'PASS' : 'FAIL'}  ${o.set}: ${o.identical}/${o.cases} identical, ${o.fastPath} on the kernel path, stock threw in ${o.stockThrew}` );
				for ( const f of o.failures ) console.log( '      ' + f.slice( 0, 300 ) );
				if ( o.identical !== o.cases ) failed = true;

			}

			console.log( 'stats', JSON.stringify( await page.evaluate( () => window.bed.stats() ) ) );

		} finally {

			await browser.close();

		}

	} else if ( mode === 'bench' || mode === 'mem' ) {

		const sizes = ( a3 || '100000,1000000,5000000' ).split( ',' ).map( Number );
		let variants;
		{

			const { browser, page } = await open();
			variants = await page.evaluate( f => window.bed.benches( f ), format );
			await browser.close();

		}

		for ( const variant of variants ) for ( const n of sizes ) {

			if ( mode === 'bench' ) {

				const { browser, page } = await open(); // fresh process per row

				try {

					// JIT warm-up on a small input of the same kind, both paths
					await page.evaluate( ( f, v ) => { window.bed.makeBench( f, v, 20000 ); window.bed.runBench( 0, 25 ); }, format, variant );
					const info = await page.evaluate( ( f, v, n ) => window.bed.makeBench( f, v, n ), format, variant, n );
					const reps = n >= 5000000 ? 5 : n >= 1000000 ? 9 : 21;
					const r = await page.evaluate( ( reps ) => window.bed.runBench( reps, 1 ), reps );
					console.log( `${format} ${variant} ${n} tris (${( info.bytes / 1048576 ).toFixed( 1 )} MB): stock ${r.stock.toFixed( 1 )} ms, kernel ${r.ours.toFixed( 1 )} ms, x${( r.stock / r.ours ).toFixed( 2 )} | first parse: stock ${r.first.stock.toFixed( 1 )}, kernel ${r.first.ours.toFixed( 1 )}, x${( r.first.stock / r.first.ours ).toFixed( 2 )}  [reps ${reps}; stock ${r.stockAll.map( x => x.toFixed( 0 ) )}; kernel ${r.oursAll.map( x => x.toFixed( 0 ) )}]` );

				} finally {

					await browser.close();

				}

			} else {

				const row = [];

				for ( const on of [ false, true ] ) {

					const { browser, page } = await open(); // fresh process per measurement

					try {

						await page.evaluate( ( f, v, n ) => window.bed.makeBench( f, v, n ), format, variant, n );
						await page.evaluate( () => globalThis.gc && globalThis.gc() );
						const base = rendererRss( browser );
						let peak = base, done = false;
						const p = page.evaluate( on => window.bed.holdOne( on ), on ).then( r => { done = true; return r; } );
						while ( ! done ) { peak = Math.max( peak, rendererRss( browser ) ); await new Promise( r => setTimeout( r, 20 ) ); }
						const status = await p;
						peak = Math.max( peak, rendererRss( browser ) );
						row.push( `${on ? 'kernel' : 'stock'} +${( peak - base ).toFixed( 0 )} MB over ${base.toFixed( 0 )} MB${status === 'ok' ? '' : ' (' + status + ')'}` );

					} finally {

						await browser.close();

					}

				}

				console.log( `${format} ${variant} ${n} tris peak RSS while parsing: ${row.join( '; ' )}` );

			}

		}

	} else {

		console.log( 'usage: parse-bed.mjs diff|bench|mem <format> ...' );

	}

} finally {

	server.close();

}

process.exit( failed ? 1 : 0 );
