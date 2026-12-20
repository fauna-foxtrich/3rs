// Component: GL call trace equality. The primary rendering gate, and it needs no GPU.
//
// Every WebGL call three makes (method, arguments, typed-array contents by hash) is recorded for N frames of
// each scene, once on the base commit, once on the tree with the Rust path on, once on the tree with the stock
// switch. If the ordered streams are identical, the GPU was sent the same commands: the pixels are identical by
// construction, on any GPU. An organ that only moves CPU work must pass this exactly.
//
//   base2 vs base   the A/A control. It must be identical or the harness itself is not deterministic (an error).
//   stock vs base   the JS path behind __3RS.off must still be stock (SEAM.md rule 3). Always required.
//   rust  vs base   the gate. Required, unless the change declares that it changes the draw stream (see
//                   lib/declare.mjs); then the difference is shown and the pixel A/B on a real GPU decides.
//
// Scenes: pages/scenes.js. Examples: three's own example pages, one frame each, under three's
// deterministic injection (test/e2e/deterministic-injection.js: frozen clock, seeded Math.random, one rAF).
import fs from 'node:fs';
import path from 'node:path';
import { launch, serve, GATE_DIR, portAt } from './common.mjs';
import { ensureBuild } from './size.mjs';

export const SCENES = [ [ 'static', 300 ], [ 'moving', 300 ], [ 'hierarchy', 300 ], [ 'multi', 300 ], [ 'culled', 300 ], [ 'transparent', 300 ], [ 'churn', 300 ] ];
export const FRAMES = 6;
// small, self-contained WebGL examples covering skinning, morphs, instancing, LOD, sprites, lines, points, shadows
export const EXAMPLES = [ 'webgl_animation_skinning_blending', 'webgl_buffergeometry_lines', 'webgl_camera', 'webgl_clipping', 'webgl_geometry_shapes', 'webgl_instancing_dynamic',
	'webgl_interactive_cubes', 'webgl_lights_hemisphere', 'webgl_lod', 'webgl_morphtargets', 'webgl_multiple_views', 'webgl_shadow_contact', 'webgl_sprites' ];

async function traceScenes( ctx, browser, srv ) {

	const page = await browser.newPage();
	const errors = [];
	page.on( 'pageerror', e => errors.push( String( e.message || e ).slice( 0, 300 ) ) );
	try {

		await page.goto( srv.url + '/@gate/trace.html' );
		await page.waitForFunction( () => window.gate !== undefined, { timeout: 120000 } );
		const scenes = await page.evaluate( o => window.gate.trace( o ), { scenes: SCENES, frames: FRAMES, variants: [ 'base', 'base2', 'stock', 'rust' ] } );
		return { scenes, errors };

	} catch ( e ) {

		return { scenes: [], errors: [ ...errors, String( e.message || e ).slice( 0, 400 ) ] };

	} finally {

		await page.close().catch( () => {} );

	}

}

// one example, one variant: load it the way three's e2e does, render its one frame, leave the page open for questions
async function loadExample( browser, url, inject, cleanPage ) {

	const page = await browser.newPage();
	await page.setViewport( { width: 800, height: 500 } );
	let error = null;
	page.on( 'pageerror', e => { error = error || String( e.message || e ).slice( 0, 200 ); } );
	await page.evaluateOnNewDocument( inject );
	try {

		await page.goto( url, { waitUntil: 'networkidle0', timeout: 120000 } );
		await page.evaluate( cleanPage );
		await page.waitForNetworkIdle( { idleTime: 1000, timeout: 60000 } );
		await page.evaluate( async () => {

			window._renderStarted = true;
			const t0 = performance._now();
			await new Promise( r => { const i = setInterval( () => { if ( window._renderFinished || performance._now() - t0 > 5000 ) { clearInterval( i ); r(); } }, 50 ); } );
			await new Promise( r => setTimeout( r, 200 ) );

		} );
		const contexts = await page.evaluate( () => window.__glTrace.document() );
		return { page, contexts, error };

	} catch ( e ) {

		return { page, contexts: null, error: String( e.message || e ).slice( 0, 200 ) };

	}

}

async function firstDifference( a, b ) {

	if ( ! a.contexts || ! b.contexts ) return { index: - 1, a: a.error || '', b: b.error || '' };
	const n = Math.max( a.contexts.length, b.contexts.length );
	for ( let c = 0; c < n; c ++ ) {

		const x = a.contexts[ c ], y = b.contexts[ c ];
		if ( x && y && x.calls === y.calls && x.hash === y.hash ) continue;
		if ( ! x || ! y ) return { index: - 1, context: c, a: x ? `${x.calls} calls` : 'no such context', b: y ? `${y.calls} calls` : 'no such context' };
		const [ ha, hb ] = await Promise.all( [ a, b ].map( v => v.page.evaluate( i => window.__glTrace.contexts[ i ].hashes, c ) ) );
		let i = 0;
		while ( i < ha.length && i < hb.length && ha[ i ] === hb[ i ] ) i ++;
		const text = v => v.page.evaluate( ( ci, k ) => { const T = window.__glTrace, r = T.contexts[ ci ]; const t = j => j >= r.hashes.length ? '(no call: stream ended)' : ( r.texts[ j ] !== undefined ? r.texts[ j ] : T.names[ r.ids[ j ] ] + '(…)' ).slice( 0, 300 ); return [ t( k ), [ k - 3, k - 2, k - 1 ].filter( j => j >= 0 ).map( t ) ]; }, c, i );
		const [ ta, tb ] = await Promise.all( [ text( a ), text( b ) ] );
		return { index: i, context: c, a: ta[ 0 ], b: tb[ 0 ], before: ta[ 1 ], callsA: ha.length, callsB: hb.length };

	}

	return null;

}

async function traceExamples( ctx, browser, srv, names ) {

	const recorder = fs.readFileSync( path.join( GATE_DIR, 'pages/gl-recorder.js' ), 'utf8' );
	const injection = fs.readFileSync( path.join( ctx.tree, 'test/e2e/deterministic-injection.js' ), 'utf8' );
	const cleanPage = fs.readFileSync( path.join( ctx.tree, 'test/e2e/clean-page.js' ), 'utf8' );
	const variants = { base: [ '/@a/', '' ], base2: [ '/@a/', '' ], stock: [ '/@b/', 'window.__3RS = { off: true };' ], rust: [ '/@b/', '' ] };
	const out = [];
	for ( const name of names ) {

		const entry = { example: name, variants: {}, differences: {}, stable: true };
		if ( ! fs.existsSync( path.join( ctx.tree, 'examples', name + '.html' ) ) ) { entry.missing = true; out.push( entry ); continue; }
		const loaded = Object.fromEntries( await Promise.all( Object.entries( variants ).map( async ( [ v, [ prefix, pre ] ] ) => [ v, await loadExample( browser, `${srv.url}${prefix}examples/${name}.html`, recorder + '\n' + pre + '\n' + injection, cleanPage ) ] ) ) );
		for ( const v of Object.keys( variants ) ) entry.variants[ v ] = { calls: loaded[ v ].contexts ? loaded[ v ].contexts.reduce( ( s, c ) => s + c.calls, 0 ) : 0, error: loaded[ v ].error };
		for ( const v of [ 'base2', 'stock', 'rust' ] ) entry.differences[ v ] = await firstDifference( loaded.base, loaded[ v ] );
		// an example whose two base runs differ (asset arrival order, usually) cannot judge anything: reported, not gated
		entry.stable = entry.differences.base2 === null && entry.variants.base.calls > 0;
		for ( const v of Object.values( loaded ) ) await v.page.close().catch( () => {} );
		out.push( entry );

	}

	return out;

}

export async function trace( ctx ) {

	const res = { status: 'pass', declared: ctx.declared.changesDrawStream, scenes: [], examples: [], equal: 0, total: 0, unstable: [], differing: [], stockDiffering: [], errors: [] };
	const names = ctx.traceExamples === null ? EXAMPLES : ctx.traceExamples;
	const withExamples = names.length > 0 && fs.existsSync( path.join( ctx.tree, 'test/e2e/deterministic-injection.js' ) );
	const routes = [ [ '/@gate/', path.join( GATE_DIR, 'pages' ) ], [ '/@base/', 'git:' + ctx.base.sha ], [ '/@base2/', 'git:' + ctx.base.sha ], [ '/@stock/', ctx.tree ], [ '/@rust/', ctx.tree ] ];
	if ( withExamples ) {

		const [ headBuild, baseBuild ] = await Promise.all( [ ensureBuild( ctx, 'head' ), ensureBuild( ctx, 'base' ) ] );
		if ( headBuild.error || baseBuild.error ) res.errors.push( 'build for example traces failed: ' + ( headBuild.error || baseBuild.error ) );
		else routes.push( [ '/@a/', ctx.tree ], [ '/@a/build/', baseBuild.dir ], [ '/@b/', ctx.tree ], [ '/@b/build/', headBuild.dir ] );

	}

	const srv = await serve( routes, portAt( ctx, 5 ), { gitDir: ctx.tree } );
	const browser = await launch( ctx, 'swiftshader' );
	try {

		const s = await traceScenes( ctx, browser, srv );
		res.scenes = s.scenes; res.errors.push( ...s.errors );
		if ( s.scenes.length !== SCENES.length ) res.errors.push( `only ${s.scenes.length} of ${SCENES.length} scenes ran` );
		if ( withExamples && routes.length > 5 ) res.examples = await traceExamples( ctx, browser, srv, names );

	} finally {

		await browser.close();
		srv.close();

	}

	const judge = ( label, e ) => {

		if ( e.missing ) { res.errors.push( `${label}: no such example in this tree` ); return; }
		if ( e.stable === false ) { res.unstable.push( label ); return; }
		if ( e.differences.base2 !== null ) { res.errors.push( `${label}: base differs from itself at call ${e.differences.base2.index} (${e.differences.base2.a} / ${e.differences.base2.b}): the harness is not deterministic here` ); return; }
		res.total ++;
		if ( e.differences.stock !== null ) res.stockDiffering.push( { where: label, ...e.differences.stock } );
		if ( e.differences.rust !== null ) res.differing.push( { where: label, ...e.differences.rust } ); else res.equal ++;

	};

	for ( const e of res.scenes ) judge( `scene ${e.scene}:${e.n}`, e );
	for ( const e of res.examples ) judge( `example ${e.example}`, e );
	res.calls = res.scenes.reduce( ( s, e ) => s + ( ( e.variants.rust || {} ).calls || 0 ), 0 ) + res.examples.reduce( ( s, e ) => s + ( e.variants.rust ? e.variants.rust.calls : 0 ), 0 );

	if ( res.errors.length || res.stockDiffering.length || res.total === 0 ) res.status = 'fail';
	else if ( res.differing.length ) res.status = res.declared ? 'declared' : 'fail';
	res.summary = `${res.equal}/${res.total} call streams identical to base (${res.scenes.length} scenes × ${FRAMES} frames, ${res.examples.length} examples, ${res.calls.toLocaleString( 'en-US' )} GL calls)`
		+ ( res.unstable.length ? `; ${res.unstable.length} examples not deterministic on base, not judged` : '' )
		+ ( res.stockDiffering.length ? `; stock switch differs from base in ${res.stockDiffering.length}` : '' )
		+ ( res.errors.length ? `; ${res.errors.length} errors` : '' )
		+ ( res.status === 'declared' ? '; change is declared changes-draw-stream, so pixel A/B on a real GPU decides' : '' );
	return res;

}
