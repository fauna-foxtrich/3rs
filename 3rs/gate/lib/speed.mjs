// Component (--full): speed, A/B in one page on the real GPU.
//
// One document holds four module graphs of three: base, base again (the A/A noise control), the tree with
// __3RS.off (stock path) and the tree's default path (Rust). Per scene every variant builds the same scene and all
// are warmed. Then every animation frame runs one frame of each variant, A-B-A-B, a different one first each
// tick, so machine noise lands on all of them alike. A round is FRAMES ticks and its figure is the median frame;
// a variant's figure is its best round of ROUNDS.
//
//   frame = app mutation + renderer.render(), CPU side, in ms. Phases: mutate, updateMatrixWorld, shadow, render.
//   speed-up        = base / rust        (what this change did)        the headline is its geometric mean
//   vs stock path   = stock / rust       (what the Rust path is worth in this build)
//
// FAIL: a tracked scene where rust is slower than base by more than NOISE_MARGIN (and by more than FLOOR_MS).
// INCONCLUSIVE (also not a pass): the A/A control, base against itself, is outside the margin on any scene. A run
// that cannot tell base from base cannot certify anything; rerun on a quiet machine.
import path from 'node:path';
import os from 'node:os';
import { launch, serve, geomean, GATE_DIR, portAt } from './common.mjs';

export const NOISE_MARGIN = 0.05;
export const FLOOR_MS = 0.05;
export const SCENES = [ [ 'static', 1000 ], [ 'static', 10000 ], [ 'static', 50000 ], [ 'moving', 1000 ], [ 'moving', 10000 ], [ 'moving', 50000 ], [ 'hierarchy', 10000 ], [ 'multi', 10000 ], [ 'culled', 10000 ] ];
export const ROUNDS = 6, FRAMES = 40, WARMUP = 60;

export async function speed( ctx ) {

	const gpu = ctx.gpu;
	const res = { status: 'pass', renderer: gpu.webgl, software: gpu.software, authoritative: ! gpu.software, margin: NOISE_MARGIN, floorMs: FLOOR_MS, rounds: ctx.speedRounds || ROUNDS, frames: FRAMES, warmup: WARMUP, cpu: os.cpus()[ 0 ].model, load: os.loadavg()[ 0 ] };
	if ( gpu.software && ! ctx.allowSoftware ) return { ...res, status: 'fail', summary: `not run: the renderer is "${gpu.webgl}", not a GPU (--allow-software for an advisory run)` };
	const scenes = ctx.speedScenes || SCENES;
	const srv = await serve( [ [ '/@gate/', path.join( GATE_DIR, 'pages' ) ], [ '/@base/', 'git:' + ctx.base.sha ], [ '/@base2/', 'git:' + ctx.base.sha ], [ '/@stock/', ctx.tree ], [ '/@rust/', ctx.tree ] ], portAt( ctx, 7 ), { isolate: true, gitDir: ctx.tree } );
	const browser = await launch( ctx, gpu.software ? 'swiftshader' : 'gpu', { viewport: { width: 1280, height: 720 }, args: [ '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--window-size=1400,900' ] } );
	let raw;
	try {

		const page = await browser.newPage();
		const errors = [];
		page.on( 'pageerror', e => errors.push( String( e.message || e ).slice( 0, 300 ) ) );
		await page.goto( srv.url + '/@gate/speed.html' );
		await page.waitForFunction( () => window.gate !== undefined, { timeout: 120000 } );
		res.rendererInPage = await page.evaluate( () => window.gate.renderer() );
		res.isolated = await page.evaluate( () => window.gate.isolated() );
		raw = await page.evaluate( o => window.gate.speed( o ), { scenes, rounds: res.rounds, frames: FRAMES, warmup: WARMUP, variants: [ 'base', 'stock', 'rust', 'base2' ] } );
		if ( errors.length ) res.pageErrors = errors.slice( 0, 5 );

	} catch ( e ) {

		return { ...res, status: 'fail', summary: 'benchmark page failed: ' + String( e.message || e ).slice( 0, 300 ) };

	} finally {

		await browser.close();
		srv.close();

	}

	res.scenes = raw.map( s => {

		const v = s.variants, r = { scene: `${s.scene}:${s.n}`, objects: v.rust.objects, drawCalls: v.rust.drawCalls, base: v.base, stock: v.stock, rust: v.rust, control: v.base2,
			speedup: v.base.frame / v.rust.frame, vsStock: v.stock.frame / v.rust.frame, controlRatio: v.base.frame / v.base2.frame, crossingsPerFrame: v.rust.crossingsPerFrame };
		r.noisy = Math.abs( r.controlRatio - 1 ) > NOISE_MARGIN;
		r.slower = v.rust.frame > v.base.frame * ( 1 + NOISE_MARGIN ) && v.rust.frame - v.base.frame > FLOOR_MS;
		return r;

	} );
	res.geomean = geomean( res.scenes.map( s => s.speedup ) );
	res.geomeanVsStock = geomean( res.scenes.map( s => s.vsStock ) );
	res.controlWorst = Math.max( ...res.scenes.map( s => Math.abs( s.controlRatio - 1 ) ) );
	// is the stock switch real in this tree? It is if the Rust path crosses into wasm and the stock path does not.
	const cr = res.scenes.map( s => [ s.rust.crossingsPerFrame, s.stock.crossingsPerFrame ] );
	res.switchHonoured = cr.every( ( [ a ] ) => a === null ) ? 'unknown (tree does not count crossings)' : cr.every( ( [ , b ] ) => b === 0 ) && cr.some( ( [ a ] ) => a > 0 ) ? 'yes' : 'no (the stock variant still crosses into wasm)';
	res.slower = res.scenes.filter( s => s.slower ).map( s => s.scene );
	res.noisy = res.scenes.filter( s => s.noisy ).map( s => s.scene );
	if ( res.slower.length && res.scenes.some( s => s.slower && ! s.noisy ) ) res.status = 'fail';
	else if ( res.noisy.length ) res.status = 'inconclusive';
	res.summary = `geometric mean ×${res.geomean.toFixed( 2 )} over ${res.scenes.length} scenes vs base (×${res.geomeanVsStock.toFixed( 2 )} vs the stock switch); margin ${( NOISE_MARGIN * 100 ).toFixed( 0 )}%, A/A control worst ${( res.controlWorst * 100 ).toFixed( 1 )}%`
		+ ( res.slower.length ? `; slower than base: ${res.slower.join( ', ' )}` : '' )
		+ ( res.status === 'inconclusive' ? `; base differs from itself beyond the margin on ${res.noisy.join( ', ' )}: rerun on a quiet machine` : '' )
		+ ( gpu.software ? ' [SOFTWARE RENDERER: advisory only]' : '' );
	return res;

}
