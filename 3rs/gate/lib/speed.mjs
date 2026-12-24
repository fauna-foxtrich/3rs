// Component (--full): speed, on the real GPU. Every build runs in its own browser (its own renderer and GPU
// process), one page each, holding that build's module graph and nothing else.
//
//   stock     pristine stock three (STOCK_REF from 3rs/stock.mjs, or --stock <ref>): the reference every "×stock" number is against
//   control   the same pristine build again, in its own browser: the A/A noise check
//   base      the change's base on trunk (--base, or when that is stock itself the merge-base with trunk): what a
//             pull request is judged against. Left out when it is stock, or the candidate's own clean commit.
//   rust      the tree under test, default path
//
// The stock switch (__3RS.off) is never the speed reference. In one page it shares every function with the Rust
// path, whose slab-backed objects make the inline caches polymorphic: measured 35% slower than pristine r187
// (whole-frame-2026-12-20.md, "Method"), which inflated every "×stock" taken against it.
//
// Per scene every build builds the same scene and warms up. Then each tick runs one frame of every build, one
// browser at a time, in a random order drawn afresh every tick, so whatever else the machine is doing lands on all
// of them alike. After its timed frame each build waits (untimed) for its GPU process to finish the frame. A round is FRAMES ticks and its figure is the median frame; a build's figure is its best of ROUNDS.
//
//   frame = app mutation + renderer.render(), CPU side, in ms. Phases: mutate, updateMatrixWorld, shadow, render.
//   ×stock   = stock / rust      (headline: geometric mean)          ×base = base / rust   (the change itself)
//
// Ratios are medians of per-tick pairs (the two frames ran back to back), so load that comes and goes cancels.
// FAIL: a scene where rust is slower than base (stock, when base is stock) by more than NOISE_MARGIN (and FLOOR_MS).
// Slower than pristine stock while base is too is reported, not judged.
// INCONCLUSIVE (not a pass): the A/A control, stock against stock, is more than NOISE_MARGIN apart on any scene. A
// run that cannot tell stock from stock cannot certify anything: rerun on a quiet machine.
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { launch, serve, geomean, median, git, gitOk, GATE_DIR, portAt } from './common.mjs';

import { STOCK_REF, STOCK_REVISION } from '../../stock.mjs'; // the one place that names the stock release
export { STOCK_REF, STOCK_REVISION };
export const NOISE_MARGIN = 0.05;
export const FLOOR_MS = 0.05;
export const SCENES = [ [ 'static', 1000 ], [ 'static', 10000 ], [ 'static', 50000 ], [ 'moving', 1000 ], [ 'moving', 10000 ], [ 'moving', 50000 ], [ 'hierarchy', 10000 ], [ 'multi', 10000 ], [ 'culled', 10000 ] ];
export const ROUNDS = 6, FRAMES = 40, WARMUP = 60;

// Linux: pin every build's renderer processes to the same logical CPU (GATE_SPEED_CPU, default the last one; -1
// turns it off). The builds run one at a time, so sharing a CPU costs nothing, and it gives them the same core:
// unpinned, the scheduler keeps each build's process on its own core, and on a busy machine those cores differ
// (a loaded hyper-thread sibling, another job), which is a per-build bias that no interleaving or pairing removes.
// Measured on hearth under load: two identical stock builds up to 15% apart unpinned, at most 6% pinned (README.md, "Speed").
function descendants( root ) {

	const kids = new Map();
	for ( const d of fs.readdirSync( '/proc' ) ) {

		if ( ! /^\d+$/.test( d ) ) continue;
		try { const st = fs.readFileSync( `/proc/${d}/stat`, 'utf8' ); const ppid = Number( st.slice( st.lastIndexOf( ')' ) + 2 ).split( ' ' )[ 1 ] ); if ( ! kids.has( ppid ) ) kids.set( ppid, [] ); kids.get( ppid ).push( Number( d ) ); } catch ( e ) { /* gone */ }

	}

	const out = [], todo = [ root ];
	while ( todo.length ) for ( const c of kids.get( todo.pop() ) || [] ) { out.push( c ); todo.push( c ); }
	return out;

}

function pinRenderers( browser, cpu ) {

	if ( os.platform() !== 'linux' || ! browser.process() ) return 'not pinned (not Linux)';
	try {

		const pids = descendants( browser.process().pid ).filter( p => { try { return fs.readFileSync( `/proc/${p}/cmdline`, 'utf8' ).includes( '--type=renderer' ); } catch ( e ) { return false; } } );
		for ( const p of pids ) execFileSync( 'taskset', [ '-a', '-p', '-c', String( cpu ), String( p ) ], { stdio: 'ignore' } );
		return pids.length ? `renderers pinned to CPU ${cpu}` : 'not pinned (no renderer process found)';

	} catch ( e ) { return 'not pinned (' + String( e.message || e ).slice( 0, 80 ) + ')'; }

}

export async function speed( ctx ) {

	const gpu = ctx.gpu;
	const res = { status: 'pass', method: 'one browser per build', renderer: gpu.webgl, software: gpu.software, authoritative: ! gpu.software, margin: NOISE_MARGIN, floorMs: FLOOR_MS, rounds: ctx.speedRounds || ROUNDS, frames: FRAMES, warmup: WARMUP, cpu: os.cpus()[ 0 ].model, load: os.loadavg()[ 0 ] };
	if ( gpu.software && ! ctx.allowSoftware ) return { ...res, status: 'fail', summary: `not run: the renderer is "${gpu.webgl}", not a GPU (--allow-software for an advisory run)` };
	const scenes = ctx.speedScenes || SCENES;

	// the references
	const stockRef = ctx.stockRef || STOCK_REF;
	const stockSha = ( gitOk( ctx.tree, 'rev-parse', '--verify', stockRef + '^{commit}' ) || '' ).trim();
	if ( ! stockSha ) return { ...res, status: 'error', summary: `stock reference ${stockRef} is not a commit in ${ctx.tree} (fetch it, or --stock <ref>)` };
	const headSha = git( ctx.tree, 'rev-parse', 'HEAD' ).trim();
	const clean = ! ( gitOk( ctx.tree, 'status', '--porcelain', '--untracked-files=no' ) || '' ).split( '\n' ).some( l => l && ! l.includes( '3rs/gate/out' ) && ! l.includes( '3rs/gate/.cache' ) );
	let baseSha = ctx.base.sha !== stockSha ? ctx.base.sha : ctx.organBase.sha;
	let baseNote = baseSha === ctx.base.sha ? `--base ${ctx.base.ref}` : `merge-base with trunk`;
	if ( baseSha === stockSha ) { baseSha = null; baseNote = 'base is stock itself'; } else if ( baseSha === headSha && clean ) { baseSha = null; baseNote = 'base is the candidate\'s own commit'; }
	res.stock = { ref: stockRef, sha: stockSha };
	res.base = baseSha ? { sha: baseSha, why: baseNote } : { sha: null, why: baseNote };

	const variants = [ 'stock', 'control', ...( baseSha ? [ 'base' ] : [] ), 'rust' ];
	const routes = [ [ '/@gate/', path.join( GATE_DIR, 'pages' ) ], [ '/@pristine/', 'git:' + stockSha ], [ '/@rust/', ctx.tree ] ];
	if ( baseSha ) routes.push( [ '/@base/', 'git:' + baseSha ] );
	const srv = await serve( routes, portAt( ctx, 7 ), { isolate: true, gitDir: ctx.tree } );
	const pageVariant = { stock: 'pristine', control: 'control', base: 'base', rust: 'rust' };
	const browsers = [], pages = {}, errors = [];
	const out = scenes.map( ( [ kind, n ] ) => ( { scene: `${kind}:${n}`, variants: {}, rounds: Object.fromEntries( variants.map( v => [ v, [] ] ) ) } ) );
	try {

		for ( const v of variants ) {

			const browser = await launch( ctx, gpu.software ? 'swiftshader' : 'gpu', { viewport: { width: 1280, height: 720 }, args: [ '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--window-size=1400,900' ] } );
			browsers.push( browser );
			const page = await browser.newPage();
			page.on( 'pageerror', e => errors.push( `${v}: ` + String( e.message || e ).slice( 0, 300 ) ) );
			await page.goto( srv.url + '/@gate/speed.html?' + v );
			await page.waitForFunction( () => window.gate !== undefined, { timeout: 120000 } );
			if ( v === 'rust' ) { res.rendererInPage = await page.evaluate( () => window.gate.renderer() ); res.isolated = await page.evaluate( () => window.gate.isolated() ); }
			pages[ v ] = page;
			const cpu = process.env.GATE_SPEED_CPU !== undefined ? Number( process.env.GATE_SPEED_CPU ) : os.cpus().length - 1;
			res.pinned = cpu >= 0 ? pinRenderers( browser, cpu ) : 'not pinned (GATE_SPEED_CPU=-1)';

		}

		for ( let si = 0; si < scenes.length; si ++ ) {

			const [ kind, n ] = scenes[ si ], entry = out[ si ];
			// A fresh random order every tick (seeded, so a run can be repeated). A rotation keeps the cyclic order, so
			// each build would always follow the same other build; measured on hearth that alone put two identical
			// trees 2 to 6% apart.
			let seed = 0x3e5 + si;
			const rand = () => { seed = ( seed + 0x6d2b79f5 ) | 0; let t = Math.imul( seed ^ ( seed >>> 15 ), 1 | seed ); t = ( t + Math.imul( t ^ ( t >>> 7 ), 61 | t ) ) ^ t; return ( ( t ^ ( t >>> 14 ) ) >>> 0 ) / 4294967296; };
			const order = () => { const a = variants.slice(); for ( let k = a.length - 1; k > 0; k -- ) { const j = Math.floor( rand() * ( k + 1 ) ); [ a[ k ], a[ j ] ] = [ a[ j ], a[ k ] ]; } return a; };
			for ( const v of variants ) entry.variants[ v ] = await pages[ v ].evaluate( o => window.gate.soloSetup( o ), { variant: pageVariant[ v ], kind, n } );
			const round = async ( ticks, record ) => {

				if ( record ) for ( const v of variants ) await pages[ v ].evaluate( () => window.gate.soloRoundStart() );
				for ( let i = 0; i < ticks; i ++ ) for ( const v of order() ) await pages[ v ].evaluate( r => window.gate.soloTick( r ), record );

				if ( record ) for ( const v of variants ) entry.rounds[ v ].push( await pages[ v ].evaluate( () => window.gate.soloRoundEnd() ) );

			};

			await round( WARMUP, false );
			for ( let r = 0; r < res.rounds; r ++ ) await round( FRAMES, true );
			for ( const v of variants ) {

				const rs = entry.rounds[ v ], best = key => Math.min( ...rs.map( x => x[ key ] ) );
				entry.ticks = entry.ticks || {}; entry.ticks[ v ] = rs.flatMap( x => x.frames ); for ( const x of rs ) delete x.frames;
				entry.variants[ v ] = { ...entry.variants[ v ], frame: best( 'frame' ), mutate: best( 'mutate' ), updateMatrixWorld: best( 'updateMatrixWorld' ), shadow: best( 'shadow' ), render: best( 'render' ),
					crossingsPerFrame: rs[ rs.length - 1 ].crossingsPerFrame, drawCalls: rs[ rs.length - 1 ].drawCalls, spread: ( Math.max( ...rs.map( x => x.frame ) ) / best( 'frame' ) ) - 1 };
				await pages[ v ].evaluate( () => window.gate.soloDispose() );

			}

		}

		if ( errors.length ) res.pageErrors = errors.slice( 0, 5 );

	} catch ( e ) {

		return { ...res, status: 'fail', summary: 'benchmark page failed: ' + String( e.message || e ).slice( 0, 300 ) + ( errors.length ? ' / ' + errors[ 0 ] : '' ) };

	} finally {

		for ( const b of browsers ) await b.close();
		srv.close();

	}

	res.scenes = out.map( s => {

		// A ratio is the median over every recorded tick of (that tick's frame of one build) / (the same tick's frame of
		// the other): the two frames ran back to back, so load that comes and goes cancels in each pair.
		const T = s.ticks, paired = ( a, b ) => median( T[ a ].map( ( x, i ) => x / T[ b ][ i ] ) );
		const v = s.variants, r = { scene: s.scene, objects: v.rust.objects, drawCalls: v.rust.drawCalls, stock: v.stock, control: v.control, base: v.base || null, rust: v.rust,
			vsStock: paired( 'stock', 'rust' ), vsBase: v.base ? paired( 'base', 'rust' ) : null, controlRatio: paired( 'stock', 'control' ), crossingsPerFrame: v.rust.crossingsPerFrame };
		// slower: the reference's frame is rust's × ratio, so rust is slower by rust × (1 − ratio) ms
		const slowerThan = ratio => ratio !== null && ratio < 1 / ( 1 + NOISE_MARGIN ) && v.rust.frame * ( 1 - ratio ) > FLOOR_MS;
		r.noisy = Math.abs( Math.log( r.controlRatio ) ) > Math.log( 1 + NOISE_MARGIN );
		r.slowerThanStock = slowerThan( r.vsStock );
		r.slowerThanBase = slowerThan( r.vsBase );
		// judged against base when there is one (what the change did); against stock when base is stock itself
		r.slower = v.base ? r.slowerThanBase : r.slowerThanStock;
		return r;

	} );
	res.geomeanVsStock = geomean( res.scenes.map( s => s.vsStock ) );
	res.geomeanVsBase = baseSha ? geomean( res.scenes.map( s => s.vsBase ) ) : null;
	res.geomean = res.geomeanVsStock; // the headline
	res.controlWorst = Math.max( ...res.scenes.map( s => Math.exp( Math.abs( Math.log( s.controlRatio ) ) ) - 1 ) );
	res.slower = res.scenes.filter( s => s.slower ).map( s => s.scene );
	res.slowerThanStock = res.scenes.filter( s => s.slowerThanStock ).map( s => s.scene ); // reported always; judged only when base is stock
	res.noisy = res.scenes.filter( s => s.noisy ).map( s => s.scene );
	// A noisy control on any scene and the run calls nothing, pass or fail. With every build in its own process the
	// noise is not shared between pairs, so one scene's quiet control does not vouch for another pair: measured on a
	// loaded hearth, base against an identical Rust tree came out 6% "slower" on a scene whose own control was 3.4%.
	if ( res.noisy.length ) res.status = 'inconclusive';
	else if ( res.slower.length ) res.status = 'fail';
	res.summary = `geometric mean ×${res.geomeanVsStock.toFixed( 2 )} over ${res.scenes.length} scenes vs pristine stock r${ STOCK_REVISION } (own browser)`
		+ ( baseSha ? `, ×${res.geomeanVsBase.toFixed( 2 )} vs base ${baseSha.slice( 0, 9 )}` : ` (${baseNote})` )
		+ `; margin ${( NOISE_MARGIN * 100 ).toFixed( 0 )}%, A/A control worst ${( res.controlWorst * 100 ).toFixed( 1 )}%`
		+ ( res.slower.length ? `; slower than ${baseSha ? 'base' : 'stock'}: ${res.slower.join( ', ' )}` : '' )
		+ ( baseSha && res.slowerThanStock.length ? `; slower than pristine stock (not judged: base is too): ${res.slowerThanStock.join( ', ' )}` : '' )
		+ ( res.status === 'inconclusive' ? `; stock differs from itself beyond the margin on ${res.noisy.join( ', ' )}: no verdict, rerun on a quiet machine` : '' )
		+ ( gpu.software ? ' [SOFTWARE RENDERER: advisory only]' : '' );
	return res;

}
