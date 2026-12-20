// 3rs submit-spike runner.
//   node 3rs/bench-submit/run.mjs identity [--scenes a,b] [--frames 8] [--modes mv,cmd,cmdT]
//   node 3rs/bench-submit/run.mjs timing   [--scenes a,b] [--reps 3] [--frames 60] [--tag x]
// Chrome on the real GPU through chrome-wrap.sh (copied from 3rs-three-r187/3rs-bench). Port 8306.
import puppeteer from 'puppeteer';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const here = fileURLToPath( new URL( '.', import.meta.url ) );
const root = path.resolve( here, '../..' );
const args = process.argv.slice( 2 );
const task = args[ 0 ];
const opt = ( k, d ) => { const i = args.indexOf( '--' + k ); return i < 0 ? d : args[ i + 1 ]; };
const ALL = [ 'static:1000', 'static:10000', 'static:50000', 'moving:1000', 'moving:10000', 'moving:50000', 'hierarchy:10000', 'multi:10000', 'culled:10000' ];
const scenes = opt( 'scenes', task === 'identity' ? [ ...ALL, 'unique:10000', 'mixed:3000' ].join( ',' ) : [ ...ALL, 'unique:10000' ].join( ',' ) ).split( ',' );
const PORT = + opt( 'port', 8306 );
const resultsDir = path.join( here, 'results' );
fs.mkdirSync( resultsDir, { recursive: true } );

const mime = { '.html': 'text/html', '.js': 'application/javascript', '.mjs': 'application/javascript', '.json': 'application/json' };
const server = http.createServer( ( req, res ) => {

	const p = path.join( root, decodeURIComponent( req.url.split( '?' )[ 0 ] ) );
	if ( ! p.startsWith( root ) || ! fs.existsSync( p ) || fs.statSync( p ).isDirectory() ) { res.writeHead( 404 ); return res.end(); }
	res.writeHead( 200, { 'Content-Type': mime[ path.extname( p ) ] || 'application/octet-stream', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp', 'Cache-Control': 'no-store' } );
	fs.createReadStream( p ).pipe( res );

} );
await new Promise( r => server.listen( PORT, r ) );

const median = a => { const s = [ ...a ].sort( ( x, y ) => x - y ); return s.length ? ( s[ ( s.length - 1 ) >> 1 ] + s[ s.length >> 1 ] ) / 2 : 0; };

process.env.RS3_VK = process.env.RS3_VK || 'nvidia';
const browser = await puppeteer.launch( {
	executablePath: path.join( here, 'chrome-wrap.sh' ),
	headless: 'new',
	args: [ '--no-sandbox', '--hide-scrollbars', '--enable-features=Vulkan', '--use-angle=vulkan', '--ignore-gpu-blocklist', '--disable-gpu-watchdog',
		'--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--window-size=1400,900' ],
	defaultViewport: { width: 1280, height: 720 },
	protocolTimeout: 0,
	userDataDir: path.join( here, '.profile-bench' )
} );

async function open( s, extra = '' ) {

	const [ kind, n ] = s.split( ':' );
	const page = await browser.newPage();
	page.on( 'pageerror', e => console.error( 'PAGEERROR', s, e.message ) );
	page.on( 'console', m => { if ( ( m.type() === 'error' || m.type() === 'warning' ) && ! /404/.test( m.text() ) ) console.error( 'CONSOLE', s, m.text() ); } );
	await page.goto( `http://localhost:${ PORT }/3rs/bench-submit/bench.html?scene=${ kind }&n=${ n }${ extra }`, { waitUntil: 'load' } );
	await page.waitForFunction( () => window.bench !== undefined, { timeout: 180000 } );
	return page;

}

const out = { date: new Date().toISOString(), chrome: await browser.version(), task, scenes: {} };

try {

	if ( task === 'identity' ) {

		const FRAMES = + opt( 'frames', 8 );
		const modes = opt( 'modes', 'mv,jsc,cmd,cmdT' ).split( ',' );

		for ( const s of scenes ) {

			const run = async ( mode, extra = '' ) => { const page = await open( s, '&record=1' + extra ); const r = await page.evaluate( ( m, f ) => window.bench.identity( m, f ), mode, FRAMES ); return { page, r }; };
			const ref = await run( 'stock' );
			const ref2 = await run( 'stock' ); // determinism control: stock against itself
			const selfOk = ref.r.every( ( f, i ) => f.digest === ref2.r[ i ].digest && f.n === ref2.r[ i ].n && f.pixels === ref2.r[ i ].pixels );
			await ref2.page.close();
			const row = { glCallsPerFrame: ref.r.map( f => f.n ), stockDeterministic: selfOk, modes: {} };

			for ( const mode of modes ) {

				const t = await run( mode );
				let firstDiff = null;

				for ( let f = 0; f < FRAMES && firstDiff === null; f ++ ) {

					if ( ref.r[ f ].digest === t.r[ f ].digest && ref.r[ f ].n === t.r[ f ].n ) continue;
					const n = Math.max( ref.r[ f ].n, t.r[ f ].n );
					const a = await ref.page.evaluate( ( f, n ) => window.bench.hashes( f, 0, n ), f, n ), b = await t.page.evaluate( ( f, n ) => window.bench.hashes( f, 0, n ), f, n );
					let i = 0; while ( i < n && a[ i ] === b[ i ] ) i ++;
					firstDiff = { frame: f, index: i, stockCalls: ref.r[ f ].n, modeCalls: t.r[ f ].n };
					// re-run both with a dump window around the divergence
					const d1 = await run( 'stock', `&dump=${ f },${ i }` ), d2 = await run( mode, `&dump=${ f },${ i }` );
					firstDiff.stock = await d1.page.evaluate( () => window.bench.dump() ); firstDiff.mode = await d2.page.evaluate( () => window.bench.dump() );
					await d1.page.close(); await d2.page.close();

				}

				const pixelsEqual = t.r.every( ( f, i ) => f.pixels === ref.r[ i ].pixels );
				const infoEqual = t.r.every( ( f, i ) => f.calls === ref.r[ i ].calls && f.tris === ref.r[ i ].tris );
				const last = t.r[ FRAMES - 1 ];
				row.modes[ mode ] = { identical: firstDiff === null, pixelsEqual, infoEqual, firstDiff, lastFrame: { fast: last.fast, stock: last.stock, sync: last.sync, setup: last.setup, bindFast: last.bindFast, crossings: last.crossings } };
				console.log( `${ s.padEnd( 16 ) } ${ mode.padEnd( 5 ) } stream ${ firstDiff === null ? 'IDENTICAL' : 'DIFFERS' } (${ FRAMES } frames, ${ ref.r[ FRAMES - 1 ].n } GL calls/frame)  pixels ${ pixelsEqual ? 'equal' : 'DIFFER' }  info ${ infoEqual ? 'equal' : 'DIFFER' }  fast ${ last.fast } stock ${ last.stock } setup ${ last.setup } crossings ${ last.crossings }${ selfOk ? '' : '  [stock not deterministic!]' }` );
				if ( firstDiff ) console.log( JSON.stringify( firstDiff, null, 1 ) );
				await t.page.close();

			}

			await ref.page.close();
			out.scenes[ s ] = row;

		}

	} else if ( task === 'timing' ) {

		const plan = { warm: + opt( 'warm', 100 ), pre: + opt( 'pre', 60 ), frames: + opt( 'frames', 150 ), modes: opt( 'modes', 'stock,mv,jsc,cmd,cmdT' ).split( ',' ) };
		out.plan = plan;
		const q = ( a, p ) => { const s = [ ...a ].sort( ( x, y ) => x - y ); return s[ Math.min( s.length - 1, Math.floor( s.length * p ) ) ]; };
		const stats = o => Object.fromEntries( Object.entries( o ).map( ( [ k, v ] ) => [ k, { med: median( v ), p10: q( v, 0.1 ), min: Math.min( ...v ) } ] ) );

		for ( const s of scenes ) {

			const page = await open( s );
			const t = await page.evaluate( p => window.bench.timing( p ), plan );
			const info = await page.evaluate( () => window.bench.info() );
			const row = { info, counters: t.counters, recInfo: t.recInfo, modes: {}, pre: {}, paired: {} };
			for ( const [ m, o ] of Object.entries( t.out ) ) { row.modes[ m ] = stats( o ); row.paired[ m ] = { render: median( o.render.map( ( v, i ) => v / t.out.stock.render[ i ] ) ), submit: median( o.submit.map( ( v, i ) => v / t.out.stock.submit[ i ] ) ) }; }
			for ( const [ m, o ] of Object.entries( t.pre ) ) row.pre[ m ] = stats( o );
			out.scenes[ s ] = row;
			const f = x => x.toFixed( 2 ).padStart( 6 );
			console.log( s.padEnd( 16 ) + Object.entries( row.modes ).map( ( [ m, v ] ) => ` ${ m } ${ f( v.render.med ) }/${ f( v.render.p10 ) } (sub ${ f( v.submit.med ) }/${ f( v.submit.p10 ) } x${ row.paired[ m ].submit.toFixed( 2 ) })` ).join( ' |' ) );
			const cm = row.modes.cmd; console.log( '   cmd: pack ' + f( cm.pack.med ) + ' build ' + f( cm.build.med ) + ' replay ' + f( cm.replay.med ) + ' | pre-patch stock ' + f( row.pre.stock.render.med ) + ' cmd ' + f( row.pre.cmd.render.med ) + ' | ' + JSON.stringify( t.counters.cmd ) + ' rec ' + JSON.stringify( t.recInfo ) );
			await page.close();

		}

	} else if ( task === 'profile' ) {

		// CDP sampling profiler (100us) per scene per mode; self time by function, % of samples under benchFrame
		const modes = opt( 'modes', 'stock,cmd' ).split( ',' ), FR = + opt( 'frames', 200 );

		for ( const s of scenes ) {

			out.scenes[ s ] = {};

			for ( const mode of modes ) {

				const page = await open( s );
				await page.evaluate( ( m, f ) => window.bench.plain( m, f ), mode, 150 );
				const cdp = await page.createCDPSession();
				await cdp.send( 'Profiler.enable' ); await cdp.send( 'Profiler.setSamplingInterval', { interval: 100 } ); await cdp.send( 'Profiler.start' );
				await page.evaluate( ( m, f ) => window.bench.plain( m, f ), mode, FR );
				const { profile } = await cdp.send( 'Profiler.stop' );
				const nodes = new Map(); for ( const n of profile.nodes ) nodes.set( n.id, { ...n, self: 0 } );
				profile.samples.forEach( ( id, i ) => { nodes.get( id ).self += profile.timeDeltas[ i ] / 1000; } );
				const self = {}; let total = 0;
				const walk = ( n, inFrame ) => {

					const cf = n.callFrame; if ( cf.functionName === 'benchFrame' ) inFrame = true;
					if ( inFrame ) { const k = ( cf.functionName || '(anon)' ) + ( cf.url ? '' : ' [native]' ); self[ k ] = ( self[ k ] || 0 ) + n.self; total += n.self; }
					for ( const c of n.children || [] ) walk( nodes.get( c ), inFrame );

				};
				walk( nodes.get( profile.nodes[ 0 ].id ), false );
				const top = Object.entries( self ).sort( ( a, b ) => b[ 1 ] - a[ 1 ] ).slice( 0, 28 ).map( ( [ k, v ] ) => [ k, + ( 100 * v / total ).toFixed( 1 ), + ( v / FR ).toFixed( 3 ) ] );
				out.scenes[ s ][ mode ] = { msPerFrame: total / FR, top };
				console.log( `${ s } ${ mode }: ${ ( total / FR ).toFixed( 2 ) } ms/frame sampled\n` + top.map( t => `   ${ String( t[ 1 ] ).padStart( 5 ) }%  ${ String( t[ 2 ] ).padStart( 7 ) } ms  ${ t[ 0 ] }` ).join( '\n' ) );
				await page.close();

			}

		}

	}

} finally {

	await browser.close();
	server.close();

}

const TAG = opt( 'tag', '' );
fs.writeFileSync( path.join( resultsDir, `${ task }${ TAG && '-' + TAG }.json` ), JSON.stringify( out, null, 1 ) );
console.log( 'wrote', path.join( resultsDir, `${ task }${ TAG && '-' + TAG }.json` ) );
