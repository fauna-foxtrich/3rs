// node prof.mjs <puppeteer-tree> <three-tree> <wholeframe-bench-dir> <kind> <n> <out.json> [frames]
// CPU profile (CDP sampler, 100 us) of render() of one whole-frame scene, one page. Env:
//   OFF=submit    __3RS.off = [ 'submit' ] (three's draw loop)      DRAIN=1  readPixels 1x1 after every render (the
//   GPU pipeline is empty when the next render starts: no command-buffer backpressure inside GL calls)
//   RAF=1         one render per rAF (as the whole-frame bench)     UPL=<mode> __3RS.uploads (submit.js)
import { createRequire } from 'node:module';
import fs from 'node:fs'; import path from 'node:path'; import http from 'node:http';
const [ ptree, tree, wf, kind, n, out, framesArg ] = process.argv.slice( 2 );
const require = createRequire( path.join( path.resolve( ptree ), 'package.json' ) );
const puppeteer = require( 'puppeteer' );
const port = Number( process.env.BENCH_PORT || 8742 );
const roots = { '/@t/': path.resolve( tree ) + '/', '/@bench/': path.resolve( wf ) + '/' };
const srv = http.createServer( ( q, r ) => { const u = new URL( q.url, 'http://x' ).pathname; const k = Object.keys( roots ).find( k => u.startsWith( k ) ); const f = k ? roots[ k ] + u.slice( k.length ) : null;
	if ( ! f || ! fs.existsSync( f ) || fs.statSync( f ).isDirectory() ) { r.writeHead( 404 ); return r.end(); } r.writeHead( 200, { 'content-type': f.endsWith( '.js' ) ? 'text/javascript' : 'text/html' } ); fs.createReadStream( f ).pipe( r ); } ).listen( port );
const exe = process.env.HEARTH_GPU ? '/home/giblfiz/hearth/3rs-three-r187/3rs-bench/chrome-wrap.sh' : undefined;
const flags = [ ...( process.env.JSFLAGS ? [ '--js-flags=' + process.env.JSFLAGS ] : [] ), '--ignore-gpu-blocklist', '--disable-gpu-driver-bug-workarounds', '--disable-gpu-watchdog', '--no-sandbox', '--disable-gpu-vsync', '--disable-frame-rate-limit', '--mute-audio', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--window-size=1300,740', '--hide-scrollbars' ];
if ( exe ) { process.env.RS3_VK = 'nvidia'; flags.push( '--use-angle=vulkan', '--enable-features=Vulkan' ); }
const browser = await puppeteer.launch( { headless: 'new', executablePath: exe, args: flags, defaultViewport: { width: 1300, height: 740 }, protocolTimeout: 900000, dumpio: !! process.env.DUMPIO } );
try {
	const page = await browser.newPage();
	page.on( 'console', m => console.log( 'page:', m.text().slice( 0, 200 ) ) ); page.on( 'pageerror', e => console.log( 'pageerror', e.message ) );
	await page.goto( `http://127.0.0.1:${port}/@bench/bench.html` );
	await page.waitForFunction( () => window.bench !== undefined );
	const opt = { off: process.env.OFF ? process.env.OFF.split( ',' ) : [], drain: !! process.env.DRAIN, raf: !! process.env.RAF, upl: process.env.UPL || null, shadow: !! process.env.SHADOW };
	await page.evaluate( async ( kind, n, opt ) => {
		window.__3RS.off = opt.off; if ( opt.upl ) window.__3RS.uploads = opt.upl;
		const THREE = await import( '/@t/src/Three.js' );
		const { build } = await import( '/@bench/scenes.js' );
		const s = window.__s = await build( THREE, kind, n, { shadow: opt.shadow, prefix: '/@t/' } );
		s.canvas.style.zIndex = '10';
		window.__f = 0; const px = new Uint8Array( 4 ), gl = s.renderer.getContext();
		const one = () => { const t0 = performance.now(); if ( s.mutate ) s.mutate( window.__f ); s.renderer.render( s.scene, s.camera ); window.__f ++; const t = performance.now() - t0; if ( opt.drain ) gl.readPixels( 0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px ); return t; };
		window.__step = async k => { const ts = [], iv = []; let prev = null; for ( let i = 0; i < k; i ++ ) { if ( opt.raf ) { await new Promise( r => requestAnimationFrame( r ) ); const now = performance.now(); if ( prev !== null ) iv.push( now - prev ); prev = now; } ts.push( one() ); } return { ts, iv }; };
		await window.__step( 150 );
	}, kind, +n, opt );
	// CPU time of Chrome's GPU process and of this page's renderer over the measured frames (ps, cumulative)
	const { execSync } = await import( 'node:child_process' );
	const root = browser.process().pid;
	const cpuOf = () => process.platform === 'linux' ? cpuLinux() : cpuPs();
	const cpuLinux = () => { for ( const d of fs.readdirSync( '/proc' ) ) { if ( ! /^\d+$/.test( d ) ) continue; let st, cmd; try { st = fs.readFileSync( `/proc/${d}/stat`, 'utf8' ); cmd = fs.readFileSync( `/proc/${d}/cmdline`, 'utf8' ); } catch ( e ) { continue; }
		const f = st.slice( st.lastIndexOf( ')' ) + 2 ).split( ' ' );
		all.push( { pid: +d, ppid: +f[ 1 ], cmd, sec: ( +f[ 11 ] + +f[ 12 ] ) / 100 } ); } return tally(); };
	let all = []; const lastPids = {};
	const tally = () => { const desc = new Set( [ root ] ); let grew = true; while ( grew ) { grew = false; for ( const p of all ) if ( ! desc.has( p.pid ) && desc.has( p.ppid ) ) { desc.add( p.pid ); grew = true; } }
		const o = {}; for ( const p of all ) { if ( ! desc.has( p.pid ) ) continue; const ty = /--type=gpu-process/.test( p.cmd ) ? 'gpu' : /--type=renderer/.test( p.cmd ) ? 'renderer' : null; if ( ty ) { o[ ty ] = ( o[ ty ] || 0 ) + p.sec; ( lastPids[ ty ] = lastPids[ ty ] || new Set() ).add( p.pid ); } } all = []; return o; };
	const cpuPs = () => { for ( const line of execSync( 'ps -A -o pid=,ppid=,time=,command=' ).toString().split( '\n' ) ) { const m = line.trim().match( /^(\d+)\s+(\d+)\s+([\d:.]+)\s+(.*)$/ ); if ( ! m ) continue;
		all.push( { pid: +m[ 1 ], ppid: +m[ 2 ], cmd: m[ 4 ], sec: m[ 3 ].split( ':' ).map( Number ).reduce( ( a, x ) => a * 60 + x, 0 ) } ); } return tally(); };
	const cdp = await page.createCDPSession();
	await cdp.send( 'Profiler.enable' ); await cdp.send( 'Profiler.setSamplingInterval', { interval: 100 } );
	if ( ! process.env.NOPROF ) await cdp.send( 'Profiler.start' );
	const frames = +( framesArg || 300 );
	// per-thread CPU (macOS ps -M; rows in thread order) of the renderer and GPU processes, THREADS=1
	const thr = () => { if ( ! process.env.THREADS ) return null; cpuOf(); const o = {}; for ( const ty of [ 'renderer', 'gpu' ] ) for ( const p of lastPids[ ty ] || [] ) {
		o[ ty + p ] = execSync( 'ps -M -p ' + p ).toString().split( '\n' ).slice( 1 ).filter( l => l.trim() ).map( l => { const t = l.trim().split( /\s+/ ).filter( x => /^\d+:\d+\.\d+$/.test( x ) ); const cv = x => x.split( ':' ).map( Number ).reduce( ( a, y ) => a * 60 + y, 0 ); return cv( t[ 0 ] ) + cv( t[ 1 ] ); } ); } return o; };
	if ( process.env.SAMPLE && process.platform === 'darwin' ) { // macOS `sample` of this browser's busiest renderer, during the measured frames
		cpuOf(); const c = {}; for ( const p of lastPids.renderer || [] ) c[ p ] = +execSync( 'ps -o time= -p ' + p ).toString().trim().split( ':' ).reduce( ( a, x ) => a * 60 + +x, 0 );
		const pid = Object.keys( c ).sort( ( a, b ) => c[ b ] - c[ a ] )[ 0 ]; const { spawn } = await import( 'node:child_process' );
		spawn( 'sample', [ pid, '4', '-file', process.env.SAMPLE ], { stdio: 'ignore' } ); console.log( 'sampling renderer', pid ); }
	const t0thr = thr();
	const c0 = cpuOf(), w0 = performance.now();
	const { ts, iv } = await page.evaluate( k => window.__step( k ), frames );
	const t1thr = thr();
	const c1 = cpuOf(), wall = ( performance.now() - w0 ) / frames;
	const proc = { wallPerFrame: wall }; for ( const k in c1 ) proc[ k + 'MsPerFrame' ] = ( c1[ k ] - ( c0[ k ] || 0 ) ) * 1000 / frames;
	if ( t0thr ) { proc.threads = {}; for ( const ty in t1thr ) proc.threads[ ty ] = t1thr[ ty ].map( ( v, i ) => ( v - ( t0thr[ ty ][ i ] || 0 ) ) * 1000 / frames ).map( v => +v.toFixed( 2 ) ).filter( v => v > 0.2 ); }
	const { profile } = process.env.NOPROF ? { profile: { nodes: [], samples: [], timeDeltas: [] } } : await cdp.send( 'Profiler.stop' );
	const self = {}, byId = {}; for ( const nd of profile.nodes ) byId[ nd.id ] = nd;
	const dt = profile.timeDeltas; // exact per-sample time (ms) instead of a fixed interval
	for ( let i = 0; i < profile.samples.length; i ++ ) { const cf = byId[ profile.samples[ i ] ].callFrame; const k = cf.functionName + ' ' + cf.url.replace( /.*\/(src|@bench)\//, '' ) + ':' + cf.lineNumber; self[ k ] = ( self[ k ] || 0 ) + ( i + 1 < dt.length ? dt[ i + 1 ] : 100 ) / 1000; }
	const med = a => { const s = a.slice().sort( ( x, y ) => x - y ); return s.length ? s[ s.length >> 1 ] : null; };
	const stats = await page.evaluate( () => window.__3RS.submitStats || null );
	const res = { proc, opt, kind, n: +n, frames, renderMs: med( ts ), frameMs: med( iv ), self, submitStats: stats };
	fs.writeFileSync( out, JSON.stringify( res, null, 1 ) );
	const top = Object.entries( self ).sort( ( a, b ) => b[ 1 ] - a[ 1 ] ).slice( 0, 8 ).map( ( [ k, v ] ) => `${( v / frames ).toFixed( 3 )} ${k.slice( 0, 60 )}` );
	console.log( '    proc', JSON.stringify( proc, ( k, v ) => typeof v === 'number' ? +v.toFixed( 2 ) : v ) );
	console.log( JSON.stringify( opt ), 'render', res.renderMs.toFixed( 2 ), 'frame', res.frameMs === null ? '-' : res.frameMs.toFixed( 2 ) ); for ( const t of top ) console.log( '   ', t );
	const g = k => Object.entries( self ).filter( ( [ x ] ) => x.startsWith( k + ' ' ) ).reduce( ( a, [ , v ] ) => a + v, 0 ) / frames;
	console.log( '    GL ms/frame: uniformMatrix4fv', g( 'uniformMatrix4fv' ).toFixed( 3 ), 'uniformMatrix3fv', g( 'uniformMatrix3fv' ).toFixed( 3 ), 'drawElements', g( 'drawElements' ).toFixed( 3 ), 'bindVertexArray', g( 'bindVertexArray' ).toFixed( 3 ) );
} finally { await browser.close(); srv.close(); }
process.exit( 0 );
