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

export const SCENES = [ [ 'static', 300 ], [ 'moving', 300 ], [ 'hierarchy', 300 ], [ 'multi', 300 ], [ 'culled', 300 ], [ 'transparent', 300 ], [ 'churn', 300 ],
	[ 'mixed', 300 ], [ 'unique', 300 ], [ 'lensflare', 60 ], [ 'reflector', 60 ], [ 'hooks', 60 ] ];
export const FRAMES = 6;
// small, self-contained WebGL examples covering skinning, morphs, instancing, LOD, sprites, lines, points, shadows
export const EXAMPLES = [ 'webgl_animation_skinning_blending', 'webgl_buffergeometry_lines', 'webgl_camera', 'webgl_clipping', 'webgl_geometry_shapes', 'webgl_instancing_dynamic',
	'webgl_interactive_cubes', 'webgl_lights_hemisphere', 'webgl_lod', 'webgl_morphtargets', 'webgl_multiple_views', 'webgl_shadow_contact', 'webgl_sprites' ];

// Stock JS stands behind every organ, so a kernel that never loads, or an organ switched off by accident, still gives
// identical streams. So the kernel must also have run (pages/kernel-calls.js counts from outside src/). Per scene, the
// export families of the render path and in how many of the frames each must be called: half of what they are; per example,
// the calls of its one frame. The set-up calls of seam, render and mv happen with everything switched off too, so render
// and mv are not in here, and the stock variant may call none of the others. A scene or example with no entry needs `cull`.
const DRAWN = { seam: 3, cull: 3, submit: 3 };
// STILL: scenes where nothing moves after the first frame, the camera included. The seam is called in frames 0 and 1 only
// (seam_update, the scene's pass: its first and the one after; seam_update_one, the camera, in frame 0): from then on the scene's
// pass finds nothing touched, and the camera is a root without children nobody touched, which updateLeaf ( src/wasm/slab.js )
// answers without the kernel since small scenes (a), 2026-12-24. Before, the camera's seam_update_one came every frame.
const STILL = { ...DRAWN, seam: 1 };
const KERNEL_SCENES = { static: STILL, moving: DRAWN, hierarchy: DRAWN, multi: { ...DRAWN, shadow: 3 }, culled: STILL, transparent: DRAWN, churn: DRAWN, mixed: { seam: 3, cull: 3, submit: 1, batched: 1 },
	unique: { seam: 3, cull: 3 }, lensflare: DRAWN, reflector: DRAWN, hooks: STILL };
const KERNEL_EXAMPLES = { webgl_animation_skinning_blending: { cull: 1, shadow: 1 }, webgl_clipping: { cull: 1, shadow: 1 }, webgl_instancing_dynamic: { cull: 1, batched: 1 }, webgl_lights_hemisphere: { cull: 1, shadow: 1, submit: 1 },
	webgl_camera: { cull: 1, submit: 1 }, webgl_interactive_cubes: { cull: 1, submit: 1 }, webgl_lod: { cull: 1, submit: 1 }, webgl_multiple_views: { cull: 1, submit: 1 }, webgl_sprites: { cull: 1, submit: 1 } };
// Examples of 24 nodes or fewer: as shipped cull leaves such scenes (or one of theirs) to three's own code ( TINY, src/wasm/cull.js, 2026-12-24 ), and stock would be
// compared with stock. Their rust side runs without minimum sizes, and submit declines no list.
const TINY_EXAMPLES = [ 'webgl_camera', 'webgl_clipping', 'webgl_lights_hemisphere', 'webgl_multiple_views', 'webgl_sprites' ];
const ORGANS = [ 'cull', 'submit', 'shadow', 'batched', 'geom', 'raycast', 'anim', 'shape' ];

function kernelProblems( e ) {

	const need = ( e.scene ? KERNEL_SCENES[ e.scene ] : KERNEL_EXAMPLES[ e.example ] ) || { cull: 1 }, out = [];
	const ran = ( e.variants.rust || {} ).kernel || {}, stock = ( e.variants.stock || {} ).kernel || {};
	for ( const [ k, n ] of Object.entries( need ) ) if ( ! ( ran[ k ] >= n ) ) out.push( `${k} ran ${ran[ k ] || 0} times, expected at least ${n}` );
	for ( const k of ORGANS ) if ( stock[ k ] > 0 ) out.push( `${k} ran ${stock[ k ]} times with the stock switch on` );
	return out;

}

// The recorder must record what the GL reads. WebGL2's ( data, srcOffset, srcLength ) overloads read a slice: an
// upload straight from a view of the whole wasm memory must record exactly as the same values in their own array.
// Checked on every run, so a recorder that regresses fails the trace instead of passing or failing it wrongly.
async function recorderSelftest( browser, srv, recorder ) {

	const page = await browser.newPage();
	try {

		await page.evaluateOnNewDocument( recorder );
		await page.goto( srv.url + '/@gate/blank.html' );
		return await page.evaluate( () => {

			const gl = document.createElement( 'canvas' ).getContext( 'webgl2' );
			if ( ! gl ) return [ 'no WebGL2 context' ];
			const rec = window.__glTrace.contexts[ window.__glTrace.contexts.length - 1 ];
			const n0 = rec.texts.length;
			const own = Float32Array.from( { length: 16 }, ( _, i ) => i * 0.5 - 3 );
			const big = Float32Array.from( { length: 256 }, ( _, i ) => i * 7 + 0.25 ); big.set( own, 64 );
			const big2 = big.slice(); big2[ 70 ] += 1;
			const buf = gl.createBuffer(); gl.bindBuffer( gl.ARRAY_BUFFER, buf ); gl.bufferData( gl.ARRAY_BUFFER, 1024, gl.STATIC_DRAW );
			const calls = [
				() => gl.uniformMatrix4fv( null, false, own ), () => gl.uniformMatrix4fv( null, false, big, 64, 16 ), () => gl.uniformMatrix4fv( null, false, big2, 64, 16 ),
				() => gl.bufferSubData( gl.ARRAY_BUFFER, 0, own ), () => gl.bufferSubData( gl.ARRAY_BUFFER, 0, big, 64, 16 ),
				() => gl.uniform4fv( null, big.subarray( 192 ) ), () => gl.uniform4fv( null, big, 192 ),
				() => gl.uniform4fv( null, big, 192, 0 ) ];
			for ( const c of calls ) c();
			const t = rec.texts.slice( n0 + 3 ); // after createBuffer, bindBuffer, bufferData
			const bad = [];
			if ( t[ 0 ] !== t[ 1 ] ) bad.push( `uniformMatrix4fv with srcOffset/srcLength records ${t[ 1 ]}, its own array ${t[ 0 ]}` );
			if ( t[ 1 ] === t[ 2 ] ) bad.push( 'uniformMatrix4fv: a change inside the slice is not seen' );
			if ( t[ 3 ] !== t[ 4 ] ) bad.push( `bufferSubData with srcOffset/length records ${t[ 4 ]}, its own array ${t[ 3 ]}` );
			if ( t[ 5 ] !== t[ 6 ] || t[ 6 ] !== t[ 7 ] ) bad.push( `uniform4fv with srcOffset (no length / length 0) records ${t[ 6 ]} / ${t[ 7 ]}, the subarray ${t[ 5 ]}` );
			return bad;

		} );

	} catch ( e ) {

		return [ 'selftest page failed: ' + String( e && e.message || e ).slice( 0, 200 ) ];

	} finally {

		await page.close().catch( () => {} );

	}

}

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
		const [ contexts, kernel ] = await page.evaluate( () => [ window.__glTrace.document(), window.__kernelCalls.take() ] );
		return { page, contexts, kernel, error };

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

	const recorder = [ 'gl-recorder.js', 'kernel-calls.js' ].map( f => fs.readFileSync( path.join( GATE_DIR, 'pages', f ), 'utf8' ) ).join( '\n' );
	const injection = fs.readFileSync( path.join( ctx.tree, 'test/e2e/deterministic-injection.js' ), 'utf8' );
	const cleanPage = fs.readFileSync( path.join( ctx.tree, 'test/e2e/clean-page.js' ), 'utf8' );
	const variants = { base: [ '/@a/', '' ], base2: [ '/@a/', '' ], stock: [ '/@b/', 'window.__3RS = { off: true };' ], rust: [ '/@b/', '' ] };
	const out = [];
	for ( const name of names ) {

		variants.rust[ 1 ] = TINY_EXAMPLES.includes( name ) ? 'window.__3RS = { alwaysWasm: true, submitDecline: false };' : '';
		const entry = { example: name, variants: {}, differences: {}, stable: true };
		if ( ! fs.existsSync( path.join( ctx.tree, 'examples', name + '.html' ) ) ) { entry.missing = true; out.push( entry ); continue; }
		const loaded = Object.fromEntries( await Promise.all( Object.entries( variants ).map( async ( [ v, [ prefix, pre ] ] ) => [ v, await loadExample( browser, `${srv.url}${prefix}examples/${name}.html`, recorder + '\n' + pre + '\n' + injection, cleanPage ) ] ) ) );
		for ( const v of Object.keys( variants ) ) entry.variants[ v ] = { calls: loaded[ v ].contexts ? loaded[ v ].contexts.reduce( ( s, c ) => s + c.calls, 0 ) : 0, kernel: loaded[ v ].kernel || {}, error: loaded[ v ].error };
		for ( const v of [ 'base2', 'stock', 'rust' ] ) entry.differences[ v ] = await firstDifference( loaded.base, loaded[ v ] );
		// an example whose two base runs differ (asset arrival order, usually) cannot judge anything: reported, not gated
		entry.stable = entry.differences.base2 === null && entry.variants.base.calls > 0;
		for ( const v of Object.values( loaded ) ) await v.page.close().catch( () => {} );
		out.push( entry );

	}

	return out;

}

export async function trace( ctx ) {

	const res = { status: 'pass', declared: ctx.declared.changesDrawStream, scenes: [], examples: [], equal: 0, total: 0, unstable: [], differing: [], stockDiffering: [], idle: [], errors: [] };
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

		const self = await recorderSelftest( browser, srv, fs.readFileSync( path.join( GATE_DIR, 'pages/gl-recorder.js' ), 'utf8' ) );
		for ( const b of self ) res.errors.push( 'recorder selftest: ' + b );
		const s = await traceScenes( ctx, browser, srv );
		res.scenes = s.scenes; res.errors.push( ...s.errors );
		if ( s.scenes.length !== SCENES.length ) res.errors.push( `only ${s.scenes.length} of ${SCENES.length} scenes ran` );
		if ( withExamples && routes.length > 5 ) res.examples = await traceExamples( ctx, browser, srv, names );

	} finally {

		await browser.close();
		srv.close();

	}

	const hasKernel = fs.existsSync( path.join( ctx.tree, 'src/wasm/kernel.wasm.js' ) );
	const judge = ( label, e ) => {

		if ( e.missing ) { res.errors.push( `${label}: no such example in this tree` ); return; }
		if ( e.stable === false ) { res.unstable.push( label ); return; }
		if ( e.differences.base2 !== null ) { res.errors.push( `${label}: base differs from itself at call ${e.differences.base2.index} (${e.differences.base2.a} / ${e.differences.base2.b}): the harness is not deterministic here` ); return; }
		if ( hasKernel ) for ( const p of kernelProblems( e ) ) res.idle.push( { where: label, problem: p } );
		res.total ++;
		if ( e.differences.stock !== null ) res.stockDiffering.push( { where: label, ...e.differences.stock } );
		if ( e.differences.rust !== null ) res.differing.push( { where: label, ...e.differences.rust } ); else res.equal ++;

	};

	for ( const e of res.scenes ) judge( `scene ${e.scene}:${e.n}`, e );
	for ( const e of res.examples ) judge( `example ${e.example}`, e );
	res.calls = res.scenes.reduce( ( s, e ) => s + ( ( e.variants.rust || {} ).calls || 0 ), 0 ) + res.examples.reduce( ( s, e ) => s + ( e.variants.rust ? e.variants.rust.calls : 0 ), 0 );

	if ( res.errors.length || res.stockDiffering.length || res.idle.length || res.total === 0 ) res.status = 'fail';
	else if ( res.differing.length ) res.status = res.declared ? 'declared' : 'fail';
	res.summary = `${res.equal}/${res.total} call streams identical to base (${res.scenes.length} scenes × ${FRAMES} frames, ${res.examples.length} examples, ${res.calls.toLocaleString( 'en-US' )} GL calls)`
		+ ( res.unstable.length ? `; ${res.unstable.length} examples not deterministic on base, not judged` : '' )
		+ ( res.stockDiffering.length ? `; stock switch differs from base in ${res.stockDiffering.length}` : '' )
		+ ( res.idle.length ? `; THE KERNEL DID NOT RUN as expected: ${res.idle.slice( 0, 4 ).map( i => i.where + ': ' + i.problem ).join( '; ' )}${res.idle.length > 4 ? ` and ${res.idle.length - 4} more` : ''}` : hasKernel ? '; kernel calls as expected in each' : '' )
		+ ( res.errors.length ? `; ${res.errors.length} errors` : '' )
		+ ( res.status === 'declared' ? '; change is declared changes-draw-stream, so pixel A/B on a real GPU decides' : '' );
	return res;

}
