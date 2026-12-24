// WebGPURenderer, CPU time per phase. One browser per (tree, scene, round), trees interleaved, results appended as JSON lines.
//   node run.mjs out.jsonl --trees stock=/path/r187,trunk=../.. --scenes same:10000,same:10000:moved=1,unique:10000 --rounds 5 --device stub
// --device stub      no GPU: JavaScript only (default)
// --device soft      Dawn on SwiftShader (needs no GPU): adds the page's side of the WebGPU API, 320x180
// --device real      the machine's GPU. On the Mac: only muted (the flag is set here) and only inside the lock:
//                    flock /home/giblfiz/hearth/.3rs-mac.lock ssh mac 'cd ... && node run.mjs ... --device real'   (one short batch per lock)
// --pace 0,3,6       frames back to back from rAF with no frame limit: frame time, JavaScript time and the CPU time of the browser's GPU process and
//                    of the page's process, once for each number of ms of busy loop added to the page (see window.pace). Replaces the timings
// --perf             Linux, needs sudo: user-mode instructions and cycles of the page's main thread per frame (perf stat). Instructions hardly move
//                    with the load of the box, so this is what to trust on a shared one. Replaces the timings; for them run without it
// --profile          CPU profile after the timing, shares by phase (deepest phase function on the stack), 100 us sampling
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, execFileSync } from 'node:child_process';
import { serve } from '../bench-survey/server.mjs';

const args = process.argv.slice( 2 ), out = args[ 0 ];
const opt = ( k, d ) => { const i = args.indexOf( '--' + k ); return i < 0 ? d : args[ i + 1 ]; };
const trees = opt( 'trees' ).split( ',' ).map( s => { const i = s.indexOf( '=' ); return { id: s.slice( 0, i ), dir: path.resolve( s.slice( i + 1 ) ) + '/' }; } );
const device = opt( 'device', 'stub' ), rounds = + opt( 'rounds', 3 ), port = + ( process.env.BENCH_PORT || 8861 );
const here = path.dirname( new URL( import.meta.url ).pathname ), prof = args.includes( '--profile' );
const puppeteer = createRequire( path.join( process.env.PUPPETEER_FROM || path.resolve( here, '../..' ), 'package.json' ) )( 'puppeteer' );
const mounts = { '/@bench/': here + '/' }; for ( const t of trees ) mounts[ `/@t/${t.id}/` ] = t.dir;
const srv = await serve( mounts, port );
const flags = [ '--mute-audio', '--no-sandbox', '--hide-scrollbars', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--disable-background-timer-throttling',
	'--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--js-flags=--expose-gc', '--disable-gpu-watchdog' ];
const pace = opt( 'pace' ); if ( pace !== undefined ) flags.push( '--disable-gpu-vsync', '--disable-frame-rate-limit' );
if ( device !== 'real' ) flags.push( ...( process.env.GPUFLAGS ?? '--use-webgpu-adapter=swiftshader' ).split( ' ' ) );

export const parse = s => { const [ kind, n, ...o ] = s.split( ':' ), opts = { moved: 0 }; for ( const p of o ) { const [ k, v ] = p.split( '=' ); opts[ k ] = v === undefined ? true : isNaN( v ) ? v : + v; } return { kind, n: + n, opts }; };

// phase of a stack frame: [ function, file ] -> phase; the deepest one on a sample's stack takes it
const PH = { 'updateMatrixWorld': 'tree', 'updateTree': 'tree', 'project': 'project', 'sort': 'sort', 'get@RenderObjects': 'objects', 'needsRefresh': 'refresh', 'updateBefore': 'nodes', 'updateForRender@NodeManager': 'nodes', 'updateAfter': 'nodes',
	'updateForRender@Geometries': 'geometries', 'updateForRender@Bindings': 'bindings', 'updateSharedForRender': 'bindings', 'updateBinding': 'write', 'updateForRender@Pipelines': 'pipelines', 'isReady': 'pipelines', 'draw@WebGPUBackend': 'draw',
	'_renderObjects': 'loop', 'renderObject': 'loop', '_renderObjectDirect': 'loop', 'finishRender': 'finish', 'beginRender': 'finish', 'appMutate': 'app', '_renderOutput': 'output' };
function phases( p, frames ) {

	const by = new Map( p.nodes.map( n => [ n.id, n ] ) ), ph = {}, fn = {}, self = {}; let ours = 0, tot = 0, gpu = 0;
	for ( const n of p.nodes ) for ( const c of n.children || [] ) by.get( c ).up = n;
	const of = n => { const f = n.callFrame, b = path.basename( f.url.split( '?' )[ 0 ], '.js' ); return PH[ f.functionName + '@' + b ] || ( /\/src\//.test( f.url ) || f.functionName === 'appMutate' ? PH[ f.functionName ] : undefined ); };
	const inRender = n => { for ( ; n; n = n.up ) if ( n.callFrame.functionName === 'render' && n.callFrame.url.includes( '/common/Renderer.js' ) ) return true; return false; };
	for ( let i = 0; i < p.samples.length; i ++ ) {

		const n = by.get( p.samples[ i ] ), d = p.timeDeltas[ i ] / 1000; if ( n.callFrame.functionName === '(garbage collector)' ) { ph.gc = ( ph.gc || 0 ) + d; continue; }
		if ( n.in === undefined ) { n.in = inRender( n ); let m = n, k; while ( m && ! ( k = of( m ) ) ) m = m.up; n.ph = k || 'rest'; let depth = 0; for ( m = n; m; m = m.up ) if ( m.callFrame.functionName === '_renderScene' ) depth ++; if ( n.in ) { n.sh = false; for ( m = n; m; m = m.up ) if ( m.callFrame.functionName === 'renderShadow' ) n.sh = true; } }
		if ( ! n.in ) continue;
		tot += d; const k = n.sh ? 'shadow:' + n.ph : n.ph; ph[ k ] = ( ph[ k ] || 0 ) + d;
		const f = n.callFrame, file = path.basename( f.url );
		if ( f.url.includes( '/src/wasm/' ) || f.url.startsWith( 'wasm' ) ) ours += d;
		if ( f.url === '' && ! f.functionName.startsWith( '(' ) || file === 'stub.js' ) gpu += d;
		const key = f.functionName + '@' + ( file || 'native' ); fn[ key ] = ( fn[ key ] || 0 ) + d;

	}

	const per = o => Object.fromEntries( Object.entries( o ).sort( ( a, b ) => b[ 1 ] - a[ 1 ] ).slice( 0, 30 ).map( ( [ k, v ] ) => [ k, + ( v / frames ).toFixed( 3 ) ] ) );
	return { total: tot / frames, ours: ours / frames, native: gpu / frames, phases: per( ph ), top: per( fn ) };

}

// Linux: the page's main thread on the CPU, in ms (schedstat): what is left of a loaded box after preemption is taken out
async function mainThread( browser ) {

	if ( process.platform !== 'linux' ) return () => NaN;
	const s = await browser.target().createCDPSession(), { processInfo } = await s.send( 'SystemInfo.getProcessInfo' );
	const pid = processInfo.filter( p => p.type === 'renderer' ).sort( ( a, b ) => b.cpuTime - a.cpuTime )[ 0 ].id;
	return () => + fs.readFileSync( `/proc/${pid}/task/${pid}/schedstat`, 'utf8' ).split( ' ' )[ 0 ] / 1e6;

}

async function counters( browser, work ) {

	const s = await browser.target().createCDPSession(), { processInfo } = await s.send( 'SystemInfo.getProcessInfo' );
	const pid = processInfo.filter( p => p.type === 'renderer' ).sort( ( a, b ) => b.cpuTime - a.cpuTime )[ 0 ].id, stop = path.join( os.tmpdir(), `perf-stop-${process.pid}` );
	fs.rmSync( stop, { force: true } );
	const p = spawn( 'sudo', [ '-n', 'perf', 'stat', '-x,', '-e', 'instructions:u,cycles:u', '-t', String( pid ), 'sh', '-c', `while [ ! -e ${stop} ]; do sleep 0.05; done` ] );
	let err = ''; p.stderr.on( 'data', d => err += d ); const done = new Promise( r => p.on( 'close', r ) );
	await new Promise( r => setTimeout( r, 500 ) ); await work(); fs.writeFileSync( stop, '' ); await done; fs.rmSync( stop, { force: true } );
	const v = k => { const m = new RegExp( `^(\\d+),,[^\\n]*${k}`, 'm' ).exec( err ); if ( ! m ) throw new Error( 'perf: ' + err ); return + m[ 1 ]; };
	return { insn: v( 'instructions' ), cyc: v( 'cycles' ) };

}

// wait (at most 20 s) until few others want a CPU
async function quiet( max = + opt( 'quiet', 6 ) ) { if ( process.platform === 'linux' ) for ( let i = 0, ok = 0; i < 80 && ok < 3; i ++ ) { ok = + /procs_running (\d+)/.exec( fs.readFileSync( '/proc/stat', 'utf8' ) )[ 1 ] <= max ? ok + 1 : 0; await new Promise( r => setTimeout( r, 250 ) ); } }

for ( let r = 0; r < rounds; r ++ ) for ( const sc of opt( 'scenes' ).split( ',' ) ) for ( let k = 0; k < trees.length; k ++ ) {

	const t = trees[ ( k + r ) % trees.length ], { kind, n, opts } = parse( sc );
	await quiet();
	const browser = await puppeteer.launch( { headless: 'new', args: flags, protocolTimeout: 600000, executablePath: process.env.CHROME || undefined } );
	try {

		const page = await browser.newPage();
		page.on( 'pageerror', e => console.log( 'pageerror', t.id, sc, String( e.stack || e ).slice( 0, 200 ) ) );
		page.on( 'console', m => { if ( m.type() === 'error' && ! m.text().includes( '404' ) ) console.log( 'console', t.id, sc, m.text().slice( 0, 300 ) ); } );
		await page.goto( `http://127.0.0.1:${port}/@bench/page.html` );
		await page.waitForFunction( () => window.ready, { timeout: 60000 } );
		const size = device === 'real' ? {} : { width: 320, height: 180 };
		await page.evaluate( o => window.setup( o ), { prefix: `/@t/${t.id}/`, kind, n, opts: { ...opts, pool: t.id.startsWith( 'pool' ) }, device, ...size } );
		const err = await page.evaluate( k => window.warm( k ), + opt( 'warm', 60 ) );
		if ( err.length ) console.log( 'GPU errors', t.id, sc, err );
		if ( pace !== undefined ) {

			const cdp = await browser.target().createCDPSession(), F = + opt( 'frames', 100 ), used = async () => { const o = {}; for ( const p of ( await cdp.send( 'SystemInfo.getProcessInfo' ) ).processInfo ) o[ p.type ] = Math.max( o[ p.type ] || 0, p.cpuTime ); return o; };
			const gpuPid = ( await cdp.send( 'SystemInfo.getProcessInfo' ) ).processInfo.find( p => p.type === 'GPU' ).id; // macOS: CPU seconds of each of its threads
			const threads = () => process.platform !== 'darwin' ? [] : execFileSync( 'ps', [ '-M', '-p', String( gpuPid ) ] ).toString().split( '\n' ).slice( 1 ).filter( l => l ).map( l => [ ...l.matchAll( /(\d+):(\d+\.\d+)/g ) ].slice( 0, 2 ).reduce( ( a, m ) => a + m[ 1 ] * 60 + + m[ 2 ], 0 ) );
			for ( const spin of pace.split( ',' ).map( Number ) ) {

				const u0 = await used(), h0 = threads(), t0 = performance.now(), res = await page.evaluate( o => window.pace( o ), { frames: F, spin } ), u1 = await used(), h1 = threads(), wall = performance.now() - t0;
				const row = { at: new Date().toISOString(), pace: true, host: os.hostname(), chrome: await browser.version(), device, scene: sc, tree: t.id, round: r, load: os.loadavg()[ 0 ], ...res, gpuThreads: h1.map( ( v, i ) => ( v - ( h0[ i ] || 0 ) ) * 1000 / ( F + 20 ) ).filter( v => v > 0.3 ).sort( ( a, b ) => b - a ), gpuProc: ( u1.GPU - u0.GPU ) * 1000 / ( F + 20 ), pageProc: ( u1.renderer - u0.renderer ) * 1000 / ( F + 20 ), wall: wall / ( F + 20 ) };
				fs.appendFileSync( out, JSON.stringify( row ) + '\n' );
				console.log( sc, r, t.id, 'spin', spin, 'frame', res.frame.toFixed( 2 ), 'raf', res.iv.toFixed( 2 ), 'js', res.js.toFixed( 2 ), 'gpuProc', row.gpuProc.toFixed( 2 ), 'threads', row.gpuThreads.slice( 0, 4 ).map( v => v.toFixed( 1 ) ).join( ' ' ), 'load', row.load.toFixed( 1 ) );

			}

			if ( args.includes( '--replay' ) ) for ( const merge of opts.moved ? [ false, true ] : [ false ] ) { // the floor under this scene: see window.replay

				const m = await page.evaluate( o => window.replay( o ), { frames: F, merge } );
				fs.appendFileSync( out, JSON.stringify( { pace: true, replay: true, merge, host: os.hostname(), device, scene: sc, tree: t.id, round: r, ...m } ) + '\n' );
				console.log( '   replay', merge ? 'one write' : 'as is', 'calls', m.calls, 'writes left out', m.writes, 'frame', m.frame.toFixed( 2 ), 'js', m.js.toFixed( 2 ), 'err', m.errors );

			}

			if ( args.includes( '--split' ) ) for ( const split of [ [ null, 'again', 'own' ], [ 'own', null, 'again' ], [ 'again', 'own', null ] ][ r % 3 ] ) { // is it the draws, or the buffers they read?

				const m = await page.evaluate( o => window.replay( o ), { frames: F, split } );
				fs.appendFileSync( out, JSON.stringify( { pace: true, replay: true, scene: sc, tree: t.id, round: r, ...m } ) + '\n' );
				console.log( '   replay', split === null ? 'as recorded' : split === 'own' ? 'a buffer per block' : 'pages, new groups', 'calls', m.calls, 'groups made', m.swapped, 'frame', m.frame.toFixed( 2 ), 'js', m.js.toFixed( 2 ), 'err', m.errors );

			}

			const sess = await page.createCDPSession(); await sess.send( 'HeapProfiler.collectGarbage' ); const heap = await sess.send( 'Runtime.getHeapUsage' );
			const infos = ( await cdp.send( 'SystemInfo.getProcessInfo' ) ).processInfo, rss = type => Math.max( ...infos.filter( p => p.type === type ).map( p => + execFileSync( 'ps', [ '-o', 'rss=', '-p', String( p.id ) ] ).toString() / 1024 ) );
			const mem = { memory: true, scene: sc, tree: t.id, round: r, buffers: await page.evaluate( () => window.live.size ), bufferMB: await page.evaluate( () => { let s = 0; for ( const b of window.live.values() ) s += b; return s / 1048576; } ), heapMB: heap.usedSize / 1048576, arraysMB: ( heap.backingStorageSize || 0 ) / 1048576, gpuRssMB: rss( 'GPU' ), pageRssMB: rss( 'renderer' ), writes: await page.evaluate( () => W.renderer.backend.uniformPool?.writes ) };
			fs.appendFileSync( out, JSON.stringify( mem ) + '\n' );
			console.log( '   memory', Object.entries( mem ).slice( 4 ).map( ( [ k, v ] ) => k + ' ' + ( typeof v === 'number' ? + v.toFixed( 2 ) : v ) ).join( ' ' ) );

			const m = await page.evaluate( f => window.measure( { frames: f } ), 20 ); if ( opts.ts ) m.gpuTime = await page.evaluate( () => window.gpuTime( 20 ) );
			fs.appendFileSync( out, JSON.stringify( { pace: true, alone: true, host: os.hostname(), device, scene: sc, tree: t.id, round: r, ...m } ) + '\n' );
			if ( ! args.includes( '--replay' ) ) console.log( '   picture', t.id, JSON.stringify( await page.evaluate( () => window.picture() ) ) );
			if ( m.errors ) console.log( '   first error:', await page.evaluate( () => W.errors[ 0 ] ) );
			console.log( '   alone: js', m.cpu.toFixed( 2 ), 'to queue done', m.gpu.toFixed( 2 ), 'draws', m.calls, 'err', m.errors, 'gpu time', m.gpuTime );
			continue;

		}

		if ( args.includes( '--perf' ) ) {

			const F = + opt( 'frames', 100 ), all = await counters( browser, () => page.evaluate( f => window.loop( f, true ), F ) ), app = await counters( browser, () => page.evaluate( f => window.loop( f, false ), F ) );
			const row = { at: new Date().toISOString(), perf: true, device, scene: sc, tree: t.id, round: r, load: os.loadavg()[ 0 ], minsn: ( all.insn - app.insn ) / F / 1e6, mcyc: ( all.cyc - app.cyc ) / F / 1e6, appinsn: app.insn / F / 1e6 };
			fs.appendFileSync( out, JSON.stringify( row ) + '\n' );
			console.log( device, sc, r, t.id, 'Minsn', row.minsn.toFixed( 2 ), 'Mcycles', row.mcyc.toFixed( 2 ), 'app', row.appinsn.toFixed( 2 ), 'load', row.load.toFixed( 1 ) );
			continue;

		}

		const clock = await mainThread( browser ), F0 = + opt( 'frames', 100 ), t0 = clock();
		const cpu = await page.evaluate( f => window.measure( { frames: f } ), F0 );
		cpu.thread = ( clock() - t0 ) / F0;
		let profile;
		if ( prof ) {

			const cdp = await page.createCDPSession(), F = + opt( 'pframes', 100 );
			await cdp.send( 'Profiler.enable' ); await cdp.send( 'Profiler.setSamplingInterval', { interval: 100 } ); await cdp.send( 'Profiler.start' );
			await page.evaluate( f => window.measure( { frames: f } ), F );
			profile = phases( ( await cdp.send( 'Profiler.stop' ) ).profile, F );

		}

		const plain = ! opts.shadow && ! opts.bundle && kind !== 'zoo';
		const loops = plain ? await page.evaluate( f => window.fission( { frames: f } ), F0 ) : undefined;
		const ceiling = plain && opts.moved === 1 ? await page.evaluate( f => window.ceiling( { frames: f } ), F0 ) : undefined; // last but one: it leaves the uniforms' caches behind
		if ( ceiling ) console.log( '   ceiling', ceiling );
		const split = await page.evaluate( f => window.measure( { frames: f, split: true } ), + opt( 'frames', 100 ) );
		const row = { at: new Date().toISOString(), host: os.hostname(), chrome: await browser.version(), device, scene: sc, tree: t.id, round: r, load: os.loadavg()[ 0 ], ...cpu, split, loops, ceiling, profile };
		fs.appendFileSync( out, JSON.stringify( row ) + '\n' );
		console.log( row.at.slice( 11, 19 ), device, sc, r, t.id, 'cpu', cpu.cpu.toFixed( 2 ), 'p20', cpu.cpu20.toFixed( 2 ), 'thread', cpu.thread.toFixed( 2 ), 'tree', split.tree.toFixed( 2 ), 'project', split.project.toFixed( 2 ), 'sort', split.sort.toFixed( 2 ), 'items', split.items.toFixed( 2 ), 'shadow', split.shadow.toFixed( 2 ), 'gpu', cpu.gpu.toFixed( 1 ), 'draws', cpu.calls, 'err', cpu.errors, 'load', row.load.toFixed( 1 ) );

	} catch ( e ) { console.log( 'FAILED', t.id, sc, r, String( e.message || e ).slice( 0, 200 ) ); } finally { await browser.close(); }

}

srv.close();
