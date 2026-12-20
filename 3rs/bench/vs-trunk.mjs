import puppeteer from 'puppeteer';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const here = fileURLToPath( new URL( '.', import.meta.url ) );
const tree = path.resolve( here, '../..' );
const BENCH = '/home/giblfiz/hearth/3rs-three-r187/3rs-bench';
const roots = { '/stock/': '/home/giblfiz/hearth/3rs-three-r187/build', '/trunk/': path.join( here, '.out/trunk' ), '/mv/': path.join( here, '.out/mv' ), '/b/': here };
const args = process.argv.slice( 2 );
const opt = ( k, d ) => { const i = args.indexOf( '--' + k ); return i < 0 ? d : args[ i + 1 ]; };
const FRAMES = + opt( 'frames', 300 ), BLOCK = + opt( 'block', 60 ), REPS = + opt( 'reps', 3 ), WARMUP = + opt( 'warmup', 200 ), TAG = opt( 'tag', '' ), PORT = + ( process.env.PORT || 8305 ), CHUNK = opt( 'chunk', '' ), REFS = opt( 'refs', 'trunk' ).split( ',' ).filter( x => x );
const ALL = [ 'static:1000', 'static:10000', 'static:50000', 'moving:1000', 'moving:10000', 'moving:50000', 'hierarchy:10000', 'multi:10000', 'culled:10000' ];
const scenes = opt( 'only', ALL.join( ',' ) ).split( ',' );

const server = http.createServer( ( req, res ) => {

	const url = decodeURIComponent( req.url.split( '?' )[ 0 ] );
	const k = Object.keys( roots ).find( r => url.startsWith( r ) );
	const p = k ? path.join( roots[ k ], url.slice( k.length ) ) : null;
	if ( ! p || ! fs.existsSync( p ) || fs.statSync( p ).isDirectory() ) { res.writeHead( 404 ); return res.end(); }
	res.writeHead( 200, { 'Content-Type': p.endsWith( '.html' ) ? 'text/html' : 'application/javascript', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp', 'Cache-Control': 'no-store' } );
	fs.createReadStream( p ).pipe( res );

} );
await new Promise( r => server.listen( PORT, r ) );

const median = a => { const s = [ ...a ].sort( ( x, y ) => x - y ); return s.length ? ( s[ ( s.length - 1 ) >> 1 ] + s[ s.length >> 1 ] ) / 2 : 0; };
// distribution-free 95% confidence interval of the median (order statistics n/2 -+ 0.98 sqrt n)
const medianCI = a => { const s = [ ...a ].sort( ( x, y ) => x - y ), n = s.length, d = 0.98 * Math.sqrt( n ); return [ s[ Math.max( 0, Math.floor( n / 2 - d ) ) ], s[ Math.min( n - 1, Math.ceil( n / 2 + d ) ) ] ]; };

// ms per frame, from one cpuprofile: [ inside WebGLRenderer.render, the mv phase ]
const MATH = new Set( [ 'worldOf', 'multiplyMatrices', 'getNormalMatrix', 'setFromMatrix4', 'invert', 'transpose', 'set' ] );
const GLUE = new Set( [ 'mvRun', 'mvShadowFlush', 'mvPublish', 'mvPublishShadow', 'mvUserCode' ] );
const LOOPS = new Set( [ 'renderObject', 'renderObjects', 'collectCasters', 'flushCasters' ] );
function analyse( profile, frames ) {

	const nodes = new Map();
	for ( const n of profile.nodes ) nodes.set( n.id, { ...n, self: 0, parent: null } );
	for ( const n of nodes.values() ) for ( const c of n.children || [] ) nodes.get( c ).parent = n;
	profile.samples.forEach( ( id, i ) => { nodes.get( id ).self += profile.timeDeltas[ i ] / 1000; } );
	const name = n => ( n.callFrame.functionName || '' ).split( '.' ).pop();
	const isWasm = n => n.callFrame.url.startsWith( 'wasm://' ) || /^wasm-function|^mv_update|^mv_restore/.test( n.callFrame.functionName );
	let render = 0, phase = 0, wasm = 0;
	for ( const n of nodes.values() ) {

		if ( n.self === 0 ) continue;
		let inFrame = false, inRender = false;
		for ( let p = n; p !== null; p = p.parent ) { const nm = name( p ); if ( nm === 'benchFrame' ) inFrame = true; if ( nm === 'render' && /three\.module\.js/.test( p.callFrame.url ) ) inRender = true; }
		if ( ! inFrame || ! inRender ) continue;
		render += n.self;
		// the phase: a chain of math / glue / wasm frames hanging directly off one of the draw loops
		let p = n, any = false;
		while ( p !== null && ( MATH.has( name( p ) ) || GLUE.has( name( p ) ) || isWasm( p ) ) ) { any = true; p = p.parent; }
		if ( any && p !== null && LOOPS.has( name( p ) ) ) { phase += n.self; if ( isWasm( n ) ) wasm += n.self; }

	}

	return { render: render / frames, phase: phase / frames, wasm: wasm / frames };

}

process.env.RS3_VK = process.env.RS3_VK || 'nvidia';
const browser = await puppeteer.launch( {
	executablePath: path.join( BENCH, 'chrome-wrap.sh' ), headless: 'new',
	args: [ '--no-sandbox', '--hide-scrollbars', '--enable-features=Vulkan', '--use-angle=vulkan', '--ignore-gpu-blocklist', '--disable-gpu-watchdog',
		'--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--window-size=1400,900' ],
	defaultViewport: { width: 1280, height: 720 }, protocolTimeout: 0, userDataDir: path.join( here, '.profile-bench' )
} );

const out = { date: new Date().toISOString(), chrome: await browser.version(), frames: FRAMES, block: BLOCK, reps: REPS, warmup: WARMUP, chunk: CHUNK, scenes: {} };

async function open( lib, kind, n ) {

	const page = await browser.newPage();
	page.on( 'pageerror', e => console.error( 'PAGEERROR', kind, lib, e.message ) );
	page.on( 'console', m => { if ( m.type() === 'error' && ! /404/.test( m.text() ) ) console.error( 'CONSOLE', kind, lib, m.text() ); } );
	await page.goto( `http://localhost:${ PORT }/b/bench.html?lib=/${ lib }/three.module.js&scene=${ kind }&n=${ n }&chunk=${ CHUNK }`, { waitUntil: 'load' } );
	await page.waitForFunction( () => window.bench !== undefined, { timeout: 180000 } );
	return page;

}

const run = ( page, frames, record, modes ) => page.evaluate( ( f, r, m ) => window.bench.run( f, r, m ), frames, record, modes );

// organ/mv against trunk (and stock), frame time of render() (which includes updateMatrixWorld): the pages are open at the
// same time and take turns in blocks of BLOCK frames, so each round compares them under the same machine load.
//   node 3rs/bench/vs-trunk.mjs [--only static:10000,...] [--block 40] [--reps 10] [--refs trunk,stock]
// The mv page runs what ships: shadow pass in the kernel, main passes stock ( off: [ 'mv-main' ] ); `mvAll` adds the main passes.
try {

	for ( const s of scenes ) {

		const [ kind, n ] = s.split( ':' );
		// --ship: every page as shipped (main passes stock, off: [ 'mv-main' ]), refs included; --null adds a second trunk
		// page (trunkB) as a control for page-order bias; --rotate turns the page order by one each round.
		const M = args.includes( '--ship' ) ? [ [ 'mv-main' ] ] : [ false ];
		const libs = [ ...REFS.map( l => [ l, l, M ] ), ...( args.includes( '--null' ) ? [ [ 'trunkB', 'trunk', M ] ] : [] ), [ 'mv', 'mv', [ [ 'mv-main' ] ] ], ...( args.includes( '--ship' ) ? [] : [ [ 'mvAll', 'mv', [ false ] ] ] ) ];
		const pages = [];
		for ( const [ name, lib, modes ] of libs ) { const page = await open( lib, kind, n ); await run( page, WARMUP, false, modes ); pages.push( [ name, page, modes ] ); }
		const med = {}; for ( const [ name ] of libs ) med[ name ] = [];

		for ( let r = 0; r < REPS; r ++ ) for ( let j = 0; j < pages.length; j ++ ) {

			const [ name, page, modes ] = pages[ ( j + ( args.includes( '--rotate' ) ? r : 0 ) ) % pages.length ]; await page.bringToFront(); const [ a ] = await run( page, BLOCK, true, modes ); med[ name ].push( median( a.render ) );

		}

		for ( const [ , page ] of pages ) await page.close();
		const base = med[ REFS[ 0 ] ], f = x => x.toFixed( 3 );
		const row = {};
		for ( const [ name ] of libs ) { const ratios = med[ name ].map( ( v, i ) => v / base[ i ] ); row[ name ] = { render: median( med[ name ] ), ratio: median( ratios ), ratioMin: Math.min( ...ratios ), ratioMax: Math.max( ...ratios ) }; }
		out.scenes[ s ] = row;
		console.log( s.padEnd( 16 ) + libs.map( ( [ name ] ) => `${ name } ${ f( row[ name ].render ) } (x${ f( row[ name ].ratio ) } of ${ REFS[ 0 ] }, rounds ${ f( row[ name ].ratioMin ) }..${ f( row[ name ].ratioMax ) })` ).join( '  ' ) );

	}

} finally {

	await browser.close();
	server.close();

}

fs.writeFileSync( path.join( here, 'results', `mv-vs-trunk${ TAG && '-' + TAG }.json` ), JSON.stringify( out, null, 1 ) );
