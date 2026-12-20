// organ/mv bench runner (after 3rs-three-r187/3rs-bench/run-bench.mjs).
//   node 3rs/bench/run-bench.mjs [--only static:1000,multi:10000] [--frames 300] [--block 60] [--reps 3] [--warmup 200] [--chunk 128] [--refs stock,trunk] [--tag x]
// Chrome on the real GPU (RS3_VK=nvidia through chrome-wrap.sh). Per scene, three pages:
//   stock  = stock three r187 build            (reference: render ms)
//   trunk  = 3rs trunk build, before this organ (reference: render ms)
//   mv     = this tree. JIT warmed on both paths, then A B A B ... in the one page, the mode changing every frame
//            (A = __3RS.off ['mv'], B = on), unprofiled: medians per mode and the median of the paired differences.
//            Then each mode in blocks under the CDP sampling profiler (100 us) for the time spent in the phase itself
//            (the matrix math: JS Matrix4/Matrix3 calls made by the draw loops in A; mvRun / mvShadowFlush / the wasm
//            function in B).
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
const FRAMES = + opt( 'frames', 300 ), BLOCK = + opt( 'block', 60 ), REPS = + opt( 'reps', 3 ), WARMUP = + opt( 'warmup', 200 ), TAG = opt( 'tag', '' ), PORT = + ( process.env.PORT || 8305 ), CHUNK = opt( 'chunk', '' ), REFS = opt( 'refs', 'stock,trunk' ).split( ',' ).filter( x => x );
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

try {

	for ( const s of scenes ) {

		const [ kind, n ] = s.split( ':' );
		const r = { ref: {} };

		for ( const lib of REFS ) {

			const page = await open( lib, kind, n );
			await run( page, WARMUP * 2, false, [ false ] );
			const [ a ] = await run( page, FRAMES, true, [ false ] );
			r.ref[ lib ] = { render: median( a.render ), shadow: median( a.shadow ), umw: median( a.umw ) };
			await page.close();

		}

		const page = await open( 'mv', kind, n );
		// 'shadowOnly' is what ships: the main passes are opt-in ( __3RS.mvMain, set by bench.html )
		const names = kind === 'multi' ? [ 'off', 'on', 'mainOnly', 'shadowOnly' ] : [ 'off', 'on' ];
		const modes = kind === 'multi' ? [ [ 'mv' ], false, [ 'mv-shadow' ], [ 'mv-main' ] ] : [ [ 'mv' ], false ];
		await run( page, WARMUP, false, modes ); // JIT warm on every path

		const recs = await run( page, FRAMES, true, modes ); // A B A B ... one frame each
		r.info = await page.evaluate( () => window.bench.info() );
		r.timing = {};
		names.forEach( ( k, i ) => {

			const a = recs[ i ], o = recs[ 0 ];
			r.timing[ k ] = { render: median( a.render ), shadow: median( a.shadow ), umw: median( a.umw ),
				// paired with the 'off' frame rendered just before it: robust against drift and other load on the box
				pairedRenderDelta: median( a.render.map( ( v, j ) => v - o.render[ j ] ) ), pairedRenderDeltaCI: medianCI( a.render.map( ( v, j ) => v - o.render[ j ] ) ),
				pairedShadowDelta: median( a.shadow.map( ( v, j ) => v - o.shadow[ j ] ) ), pairedShadowDeltaCI: medianCI( a.shadow.map( ( v, j ) => v - o.shadow[ j ] ) ),
				renderP25: [ ...a.render ].sort( ( x, y ) => x - y )[ a.render.length >> 2 ] };

		} );

		// crossings per frame with the organ on
		const s0 = ( await page.evaluate( () => window.bench.info() ) ).stats;
		await run( page, 20, false, [ false ] );
		const s1 = ( await page.evaluate( () => window.bench.info() ) ).stats;
		r.perFrame = { crossings: ( s1.crossings - s0.crossings ) / 20, objects: ( s1.batched - s0.batched ) / 20, runs: ( s1.runs - s0.runs ) / 20 };

		// the phase itself, from the sampling profiler: each mode profiled on its own, alternating in blocks
		const cdp = await page.createCDPSession();
		await cdp.send( 'Profiler.enable' );
		await cdp.send( 'Profiler.setSamplingInterval', { interval: 100 } );
		const prof = {};
		for ( const k of names ) prof[ k ] = [];
		for ( let rep = 0; rep < REPS; rep ++ ) for ( let i = 0; i < names.length; i ++ ) {

			await cdp.send( 'Profiler.start' );
			await run( page, BLOCK, false, [ modes[ i ] ] );
			const { profile } = await cdp.send( 'Profiler.stop' );
			prof[ names[ i ] ].push( analyse( profile, BLOCK ) );

		}

		r.profile = {};
		for ( const k of names ) r.profile[ k ] = { render: median( prof[ k ].map( p => p.render ) ), phase: median( prof[ k ].map( p => p.phase ) ), wasm: median( prof[ k ].map( p => p.wasm ) ),
			share: median( prof[ k ].map( p => p.phase / p.render ) ), runs: prof[ k ] };
		await page.close();

		out.scenes[ s ] = r;
		const f = x => x.toFixed( 3 ), t = r.timing;
		console.log( `${ s.padEnd( 16 ) } render ms: ${ REFS.map( l => l + ' ' + f( r.ref[ l ].render ) ).join( ' ' ) } | off ${ f( t.off.render ) } on ${ f( t.on.render ) }, paired on-off ${ f( t.on.pairedRenderDelta ) } [${ t.on.pairedRenderDeltaCI.map( f ) }] (${ ( t.on.pairedRenderDelta / t.off.render * 100 ).toFixed( 1 ) }%)${ t.mainOnly ? ', mainOnly-off ' + f( t.mainOnly.pairedRenderDelta ) + ', shadow on-off ' + f( t.on.pairedShadowDelta ) + ' [' + t.on.pairedShadowDeltaCI.map( f ) + '], shadowOnly(default)-off render ' + f( t.shadowOnly.pairedRenderDelta ) + ' [' + t.shadowOnly.pairedRenderDeltaCI.map( f ) + '] shadow ' + f( t.shadowOnly.pairedShadowDelta ) + ' [' + t.shadowOnly.pairedShadowDeltaCI.map( f ) + '] of ' + f( t.off.shadow ) : '' } | phase ms: off ${ f( r.profile.off.phase ) } (${ ( r.profile.off.share * 100 ).toFixed( 1 ) }% of render) on ${ f( r.profile.on.phase ) } (${ ( r.profile.on.share * 100 ).toFixed( 1 ) }%, wasm ${ f( r.profile.on.wasm ) }) | crossings/frame ${ r.perFrame.crossings } for ${ r.perFrame.objects } objects` );

	}

} finally {

	await browser.close();
	server.close();

}

fs.mkdirSync( path.join( here, 'results' ), { recursive: true } );
fs.writeFileSync( path.join( here, 'results', `mv-bench${ TAG && '-' + TAG }.json` ), JSON.stringify( out, null, 1 ) );
console.log( 'wrote', path.join( here, 'results', `mv-bench${ TAG && '-' + TAG }.json` ) );
