// In-page harness for the trace and speed components. One document holds several independent module graphs of
// three, each served under its own URL prefix:
//   base   /@base/   the base commit              base2  /@base2/  the base commit again (the A/A control)
//   stock  /@stock/  the tree under test, __3RS.off = true         rust   /@rust/   the tree under test, default path
// The speed component instead opens one page per build, each in its own browser (see lib/speed.mjs), and loads
// only that page's build:
//   pristine, control   /@pristine/   stock three r187, unmodified (control: the same build again, the A/A check)
//   base                /@base/       the change's base on trunk          rust   /@rust/   the tree under test
import { build } from './scenes.js';

const G = window.__3RS = window.__3RS || {};
const VARIANTS = { base: [ '/@base/', false ], base2: [ '/@base2/', false ], stock: [ '/@stock/', true ], rust: [ '/@rust/', false ],
	pristine: [ '/@pristine/', false ], control: [ '/@pristine/', false ] };
const graphs = {};

// The switch is set before a graph is imported and again before every run on it, which is right whether an
// organ reads it at load or per call.
const use = v => { G.off = VARIANTS[ v ][ 1 ]; if ( window.__kernelCalls ) window.__kernelCalls.tag = v; };

async function load( v ) {

	use( v );
	if ( ! graphs[ v ] ) {

		const THREE = await import( VARIANTS[ v ][ 0 ] + 'src/Three.js' );
		let slab = null;
		try { slab = await import( VARIANTS[ v ][ 0 ] + 'src/wasm/slab.js' ); } catch ( e ) { /* stock three has no slab */ }
		graphs[ v ] = { THREE, slab, addons: {} };

	}

	return graphs[ v ];

}

// An addon of this variant's tree (examples/jsm/...), bound to this variant's three: the addon's bare 'three'
// import is pointed at the graph's own src/Three.js (one document, several graphs, so no import map can do it).
async function addon( v, file ) {

	const g = await load( v );
	if ( ! g.addons[ file ] ) {

		const prefix = new URL( VARIANTS[ v ][ 0 ], location.href ).href;
		const src = await ( await fetch( prefix + file ) ).text();
		const code = src.replace( /from\s*'three'/g, `from '${prefix}src/Three.js'` );
		const url = URL.createObjectURL( new Blob( [ code ], { type: 'text/javascript' } ) );
		try { g.addons[ file ] = await import( url ); } finally { URL.revokeObjectURL( url ); }

	}

	return g.addons[ file ];

}

// scenes that use addons: what to load for them
const ADDONS = { lensflare: [ 'examples/jsm/objects/Lensflare.js' ], reflector: [ 'examples/jsm/objects/Reflector.js' ] };

// wasm boundary crossings so far, if the tree counts them (SEAM.md rule 4), else null
function crossings( g ) {

	const m = g.slab;
	if ( ! m ) return null;
	let c = m.crossings !== undefined ? m.crossings : ( m.slab && m.slab.crossings !== undefined ? m.slab.crossings : ( typeof m.slabStats === 'function' && m.slabStats() ? m.slabStats().crossings : undefined ) );
	if ( typeof c === 'function' ) c = c();
	return typeof c === 'number' ? c : null;

}

const median = a => { const s = Float64Array.from( a ).sort(); return s.length ? ( s[ ( s.length - 1 ) >> 1 ] + s[ s.length >> 1 ] ) / 2 : NaN; };

function renderer() {

	const gl = document.createElement( 'canvas' ).getContext( 'webgl2' );
	if ( ! gl ) return null;
	const e = gl.getExtension( 'WEBGL_debug_renderer_info' );
	const r = e ? gl.getParameter( e.UNMASKED_RENDERER_WEBGL ) : gl.getParameter( gl.RENDERER );
	const lose = gl.getExtension( 'WEBGL_lose_context' ); if ( lose ) lose.loseContext();
	return r;

}

// ---- trace: the ordered GL call stream of each variant, compared against base
async function trace( { scenes, frames, variants } ) {

	const T = window.__glTrace, out = [];
	for ( const [ kind, n ] of scenes ) {

		const recs = {}, entry = { scene: kind, n, frames, variants: {}, differences: {} };
		for ( const v of variants ) {

			try {

				const { THREE } = await load( v );
				const first = T.contexts.length;
				const addons = {};
				for ( const f of ADDONS[ kind ] || [] ) Object.assign( addons, await addon( v, f ) );
				const s = build( THREE, kind, n, { width: 320, height: 180, addons } );
				const rec = T.contexts[ first ];
				const ran = {}; // kernel family -> frames in which it was called (frames, not calls: batching calls better is no fault)
				window.__kernelCalls.take( v );
				for ( let f = 0; f < frames; f ++ ) {

					use( v ); if ( s.mutate ) s.mutate( f ); s.renderer.render( s.scene, s.camera ); T.mark( rec );
					for ( const k of Object.keys( window.__kernelCalls.take( v ) ) ) ran[ k ] = ( ran[ k ] || 0 ) + 1;

				}

				entry.variants[ v ] = { ...T.summary( rec ), kernel: ran, drawCalls: s.renderer.info.render.calls, contexts: T.contexts.length - first };
				recs[ v ] = rec;
				s.dispose();

			} catch ( e ) {

				entry.variants[ v ] = { error: String( e && e.stack || e ).slice( 0, 600 ) };

			}

		}

		for ( const v of variants ) if ( v !== 'base' ) entry.differences[ v ] = recs.base && recs[ v ] ? T.firstDifference( recs.base, recs[ v ] ) : { index: - 1, a: ( entry.variants.base || {} ).error || '', b: ( entry.variants[ v ] || {} ).error || 'did not run' };
		T.contexts.length = 0; // release the records
		out.push( entry );

	}

	return out;

}

// ---- speed: every variant of a scene alive in one page, timed in alternating rounds
const frame = () => new Promise( r => requestAnimationFrame( r ) );

async function speed( { scenes, rounds, frames, warmup, variants } ) {

	const out = [];
	for ( const [ kind, n ] of scenes ) {

		const live = {}, entry = { scene: kind, n, variants: {}, rounds: {} };
		for ( const v of variants ) { const g = await load( v ); live[ v ] = { g, s: build( g.THREE, kind, n ), f: 0 }; entry.rounds[ v ] = []; }

		// one frame of one variant
		const step = ( v, rec ) => {

			const s = live[ v ].s;
			use( v );
			const t0 = performance.now();
			if ( s.mutate ) s.mutate( live[ v ].f );
			const t1 = performance.now();
			s.timers.umw = 0; s.timers.shadow = 0;
			s.renderer.render( s.scene, s.camera );
			const t2 = performance.now();
			live[ v ].f ++;
			if ( rec ) { rec.mutate.push( t1 - t0 ); rec.render.push( t2 - t1 ); rec.umw.push( s.timers.umw ); rec.shadow.push( s.timers.shadow ); }

		};

		// Interleaved at the finest grain there is: every animation frame runs one frame of every variant, A-B-A-B,
		// with a different variant first each tick. Whatever else the machine is doing lands on all of them alike.
		const round = async ( ticks, record ) => {

			const recs = {}, c0 = {};
			for ( const v of variants ) { recs[ v ] = record ? { mutate: [], render: [], umw: [], shadow: [] } : null; c0[ v ] = crossings( live[ v ].g ); }
			for ( let i = 0; i < ticks; i ++ ) {

				await frame();
				for ( let k = 0; k < variants.length; k ++ ) {

					const v = variants[ ( k + i ) % variants.length ];
					// crossings are counted per graph; a graph shared by two variants (stock and rust) is read around each step
					const g = live[ v ].g, before = crossings( g );
					step( v, recs[ v ] );
					if ( before !== null ) live[ v ].crossed = ( live[ v ].crossed || 0 ) + ( crossings( g ) - before );

				}

			}

			if ( ! record ) return;
			for ( const v of variants ) {

				const rec = recs[ v ], frameMs = rec.render.map( ( r, i ) => r + rec.mutate[ i ] );
				entry.rounds[ v ].push( { frame: median( frameMs ), mutate: median( rec.mutate ), updateMatrixWorld: median( rec.umw ), shadow: median( rec.shadow ), render: median( rec.render ),
					crossingsPerFrame: c0[ v ] === null ? null : live[ v ].crossed / live[ v ].f } );

			}

		};

		await round( warmup, false );
		for ( let r = 0; r < rounds; r ++ ) await round( frames, true );

		for ( const v of variants ) {

			const rs = entry.rounds[ v ], best = key => Math.min( ...rs.map( x => x[ key ] ) );
			entry.variants[ v ] = { frame: best( 'frame' ), mutate: best( 'mutate' ), updateMatrixWorld: best( 'updateMatrixWorld' ), shadow: best( 'shadow' ), render: best( 'render' ),
				crossingsPerFrame: rs[ rs.length - 1 ].crossingsPerFrame, objects: live[ v ].s.objects, drawCalls: live[ v ].s.renderer.info.render.calls,
				spread: ( Math.max( ...rs.map( x => x.frame ) ) / best( 'frame' ) ) - 1 };
			live[ v ].s.dispose();

		}

		out.push( entry );

	}

	return out;

}

// ---- speed, one build per page. The page holds a single module graph, so no other build's objects ever reach its
// functions (two builds in one page share nothing, but a build's stock switch and its Rust path share every
// function, and that alone made the switched-off path ~35% slower than pristine three: whole-frame-2026-12-20.md).
// Node drives the ticks across the pages, one frame of one build at a time; see lib/speed.mjs.
let solo = null;

async function soloSetup( { variant, kind, n } ) {

	if ( solo ) solo.s.dispose();
	const g = await load( variant );
	solo = { v: variant, g, s: build( g.THREE, kind, n ), f: 0, rec: null, c0: null };
	return { objects: solo.s.objects };

}

// one tick: wait for this page's animation frame, then run one frame of its build
async function soloTick( record ) {

	await frame();
	const s = solo.s, rec = record ? solo.rec : null;
	use( solo.v );
	const t0 = performance.now();
	if ( s.mutate ) s.mutate( solo.f );
	const t1 = performance.now();
	s.timers.umw = 0; s.timers.shadow = 0;
	s.renderer.render( s.scene, s.camera );
	const t2 = performance.now();
	solo.f ++;
	if ( rec ) { rec.mutate.push( t1 - t0 ); rec.render.push( t2 - t1 ); rec.umw.push( s.timers.umw ); rec.shadow.push( s.timers.shadow ); }
	// Outside the timed part: wait until this build's GPU process has run the frame, so that its work does not
	// overlap the next build's timed frame (the builds are separate processes and would otherwise run concurrently).
	const gl = s.renderer.getContext();
	gl.readPixels( 0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, solo.px || ( solo.px = new Uint8Array( 4 ) ) );

}

function soloRoundStart() { solo.rec = { mutate: [], render: [], umw: [], shadow: [] }; solo.c0 = crossings( solo.g ); solo.f0 = solo.f; }

function soloRoundEnd() {

	const rec = solo.rec, frameMs = rec.render.map( ( r, i ) => r + rec.mutate[ i ] ), c1 = crossings( solo.g );
	solo.rec = null;
	return { frame: median( frameMs ), mutate: median( rec.mutate ), updateMatrixWorld: median( rec.umw ), shadow: median( rec.shadow ), render: median( rec.render ),
		crossingsPerFrame: solo.c0 === null || c1 === null ? null : ( c1 - solo.c0 ) / Math.max( 1, solo.f - solo.f0 ), drawCalls: solo.s.renderer.info.render.calls, frames: frameMs };

}

function soloDispose() { if ( solo ) solo.s.dispose(); solo = null; }

window.gate = { trace, speed, renderer, isolated: () => self.crossOriginIsolated, soloSetup, soloTick, soloRoundStart, soloRoundEnd, soloDispose };
