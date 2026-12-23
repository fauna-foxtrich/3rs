// 3rs parse organ: differential and speed bed driver.
//   PORT=8332 node 3rs/tools/parse-bed.mjs diff <format> [count=300] [seed=1]
//   PORT=8332 node 3rs/tools/parse-bed.mjs bench <format> [sizes=100000,1000000,5000000]
//   PORT=8332 node 3rs/tools/parse-bed.mjs mem <format> [sizes]
//   PORT=8332 node 3rs/tools/parse-bed.mjs cold <format> [sizes=1000000]
//   PORT=8332 node 3rs/tools/parse-bed.mjs cold-files <format> <path,...>   real files (repository paths); stock / kernel forced / policy, fresh process each
// VARIANTS=a,b limits bench / mem / cold to those variants. cold runs with the glue's first-parse policy in force unless POLICY=0. REPS=n sets the processes per cold sample (default 3). SETS=a,b limits diff to those sets; SIZES=n limits the size ladders to their first n rungs.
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
	await page.goto( `http://localhost:${port}/3rs/tools/parse-bed/index.html${ process.env.PARSE_TREE ? '?three=' + process.env.PARSE_TREE : '' }` ); // PARSE_TREE=<url prefix>: opt-in, another tree (no organ) in the page
	await page.waitForFunction( 'window.bedReady === true', { timeout: 60000 } );
	return { browser, page };

}

// resident memory of this browser's renderer, MB
function rendererRss( browser ) {

	const root = browser.process().pid;
	const rows = execSync( 'ps -axo pid=,ppid=,rss=,command=' ).toString().split( '\n' ).map( l => l.trim().split( /\s+/ ) );
	// renderers are children of the browser on macOS, of its zygote on Linux: take every descendant
	const mine = new Set( [ root ] );
	for ( let grew = true; grew; ) { grew = false; for ( const r of rows ) if ( mine.has( Number( r[ 1 ] ) ) && ! mine.has( Number( r[ 0 ] ) ) ) { mine.add( Number( r[ 0 ] ) ); grew = true; } }
	let best = 0;
	for ( const r of rows ) if ( mine.has( Number( r[ 0 ] ) ) && /type=renderer/.test( r.slice( 3 ).join( ' ' ) ) ) best = Math.max( best, Number( r[ 2 ] ) / 1024 );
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

	} else if ( mode === 'cold-files' ) {

		const med = a => a.slice().sort( ( x, y ) => x - y )[ a.length >> 1 ];
		const reps = Number( process.env.REPS || 7 );

		for ( const file of a3.split( ',' ) ) {

			const t = { stock: [], forced: [], policy: [] };
			let bytes = 0;

			for ( let rep = 0; rep < reps; rep ++ ) for ( const which of [ 'stock', 'forced', 'policy' ] ) {

				const { browser, page } = await open();

				try {

					await page.evaluate( p => window.bed.setPolicy( p ), which === 'policy' );
					bytes = ( await page.evaluate( ( u, f ) => window.bed.loadFile( u, f ), '/' + file, format ) ).bytes;
					const r = await page.evaluate( w => window.bed.runBench( 1, 0, w ), which === 'stock' ? 'stock' : 'ours' );
					t[ which ].push( which === 'stock' ? r.stock : r.ours );

				} finally {

					await browser.close();

				}

			}

			console.log( JSON.stringify( { mode, format, file, bytes, reps, stockMs: med( t.stock ), forcedMs: med( t.forced ), policyMs: med( t.policy ), ratioForced: med( t.stock ) / med( t.forced ), all: t } ) );

		}

	} else if ( mode === 'cold' ) {

		// the very first parse a page ever does: no JIT warm-up on either side (wasm starts in its
		// baseline tier and a single long call never leaves it), fresh memory. Fresh process per sample.
		const sizes = ( a3 || '1000000' ).split( ',' ).map( Number );
		let variants;
		{

			const { browser, page } = await open();
			variants = ( await page.evaluate( f => window.bed.benches( f ), format ) ).filter( v => ! process.env.VARIANTS || process.env.VARIANTS.split( ',' ).includes( v ) );
			await browser.close();

		}

		const med = a => a.sort( ( x, y ) => x - y )[ a.length >> 1 ];
		const coldReps = Number( process.env.REPS || 3 );

		for ( const variant of variants ) for ( const n of sizes ) {

			const t = { stock: [], ours: [] };

			for ( let rep = 0; rep < coldReps; rep ++ ) for ( const which of [ 'stock', 'ours' ] ) {

				const { browser, page } = await open();

				try {

					await page.evaluate( p => window.bed.setPolicy( p ), process.env.POLICY !== '0' );
					t.bytes = ( await page.evaluate( ( f, v, n ) => window.bed.makeBench( f, v, n ), format, variant, n ) ).bytes;
					const r = await page.evaluate( w => window.bed.runBench( 1, 0, w ), which );
					t[ which ].push( r[ which ] );

				} finally {

					await browser.close();

				}

			}

			console.log( `${format} ${variant} ${n} tris (${t.bytes} bytes), cold first parse (median of ${coldReps} fresh processes): stock ${med( t.stock ).toFixed( 1 )} ms, kernel ${med( t.ours ).toFixed( 1 )} ms, x${( med( t.stock ) / med( t.ours ) ).toFixed( 2 )}` );

		}

	} else if ( mode === 'bench' || mode === 'mem' ) {

		const sizes = ( a3 || '100000,1000000,5000000' ).split( ',' ).map( Number );
		let variants;
		{

			const { browser, page } = await open();
			variants = ( await page.evaluate( f => window.bed.benches( f ), format ) ).filter( v => ! process.env.VARIANTS || process.env.VARIANTS.split( ',' ).includes( v ) );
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
					const ms = x => x === null || Number.isNaN( x ) ? 'threw' : x.toFixed( 1 );
					const ratio = ( a, b ) => a === null || b === null || Number.isNaN( a ) || Number.isNaN( b ) ? 'n/a' : ( a / b ).toFixed( 2 );
					console.log( `${format} ${variant} ${n} tris (${( info.bytes / 1048576 ).toFixed( 1 )} MB): stock ${ms( r.stock )} ms, kernel ${ms( r.ours )} ms, x${ratio( r.stock, r.ours )} | first parse: stock ${ms( r.first.stock )}, kernel ${ms( r.first.ours )}, x${ratio( r.first.stock, r.first.ours )}  [reps ${reps}; stock ${r.stockAll.map( x => x.toFixed( 0 ) )}; kernel ${r.oursAll.map( x => x.toFixed( 0 ) )}]` );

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
