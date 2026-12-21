// In-page harness (copied from 3rs/bench/shadow-draws/wf for the submit organ, S5). Variants in one document, each its
// own module graph (no function is shared between them):
//   stock  /@stock/  pristine three r187
//   trunk  /@trunk/  3rs trunk, default path
//   s5     /@s5/     this tree, default path (the submit organ on)
//   s5off  /@s5/     this tree with __3RS.off = [ 'submit' ] (same functions as s5: a control, not a baseline)
//   s5plan /@s5/     this tree, the organ never declining a list (__3RS.submitDecline = false): the threshold bench
// Per scene, two phases:
//   cpu    every rAF runs one frame (mutate + render()) of every variant, order rotated per tick (the gate's method);
//          CPU time of mutate+render() only. ROUNDS rounds of TICKS ticks, figure per round = median.
//   frame  whole-frame: variants take turns in blocks; in a block only that variant's canvas is on top and only it
//          renders, once per rAF; the rAF-to-rAF interval is the whole frame (main thread + GPU process + GPU,
//          pipelined), with the browser's frame-rate limit and vsync disabled by flags. First DISCARD intervals of
//          each block are dropped (pipeline still holds the previous variant's work). Figure per block = median.
import { build } from './scenes.js';

const G = window.__3RS = window.__3RS || {};
const VARIANTS = { stock: [ '/@stock/', false ], trunk: [ '/@trunk/', false ], s5: [ '/@s5/', false ], s5off: [ '/@s5/', [ 'submit' ] ], s5plan: [ '/@s5/', false, false ] };
const graphs = {};
const use = v => { G.off = VARIANTS[ v ][ 1 ]; G.submitDecline = VARIANTS[ v ][ 2 ]; }; // s5plan: never declines
const raf = () => new Promise( r => requestAnimationFrame( r ) );
const median = a => { const s = Float64Array.from( a ).sort(); return s.length ? ( s[ ( s.length - 1 ) >> 1 ] + s[ s.length >> 1 ] ) / 2 : NaN; };

async function load( v ) {

	use( v );
	const p = VARIANTS[ v ][ 0 ];
	if ( ! graphs[ p ] ) graphs[ p ] = { THREE: await import( p + 'src/Three.js' ) };
	return graphs[ p ];

}

async function addons( v ) {

	const p = VARIANTS[ v ][ 0 ];
	const [ a, b, c ] = await Promise.all( [ import( p + 'examples/jsm/loaders/GLTFLoader.js' ), import( p + 'examples/jsm/loaders/DRACOLoader.js' ), import( p + 'examples/jsm/objects/Sky.js' ) ] );
	return { ...a, ...b, ...c };

}

function info() {

	const gl = document.createElement( 'canvas' ).getContext( 'webgl2' );
	const e = gl.getExtension( 'WEBGL_debug_renderer_info' );
	const r = { renderer: gl.getParameter( e.UNMASKED_RENDERER_WEBGL ), timerQuery: !! gl.getExtension( 'EXT_disjoint_timer_query_webgl2' ), isolated: self.crossOriginIsolated, ua: navigator.userAgent };
	gl.getExtension( 'WEBGL_lose_context' ).loseContext();
	return r;

}

async function rafRate( n = 120 ) {

	await raf();
	const t0 = performance.now();
	for ( let i = 0; i < n; i ++ ) await raf();
	return ( performance.now() - t0 ) / n;

}

async function run( { scene: [ kind, n, shadow ], variants, warmup, rounds, ticks, blocks, blockFrames, discard } ) {

	const log = m => console.log( `[bench] ${kind}:${n}${shadow ? '+shadow' : ''} ${m}` );
	const live = {}, out = { scene: kind, n, shadowed: !! shadow, variants: {}, cpu: {}, frame: {}, cpuInFrame: {}, sync: {}, cpuInSync: {}, umw: {}, shadow: {} };
	for ( const v of variants ) {

		const g = await load( v );
		const t = performance.now();
		const opts = { shadow: !! shadow, prefix: VARIANTS[ v ][ 0 ] };
		if ( kind === 'gltf' ) opts.addons = await addons( v );
		live[ v ] = { s: await build( g.THREE, kind, n, opts ), f: 0 };
		out.variants[ v ] = { buildMs: performance.now() - t, objects: live[ v ].s.objects };
		out.cpu[ v ] = []; out.frame[ v ] = []; out.cpuInFrame[ v ] = []; out.sync[ v ] = []; out.cpuInSync[ v ] = []; out.umw[ v ] = []; out.shadow[ v ] = [];

	}

	log( 'built' );

	const px = new Uint8Array( 4 );
	const step = ( v, sync ) => {

		const L = live[ v ], s = L.s;
		use( v );
		const t0 = performance.now();
		if ( s.mutate ) s.mutate( L.f );
		s.renderer.render( s.scene, s.camera );
		L.f ++;
		const t1 = performance.now();
		if ( ! sync ) return t1 - t0;
		// wait for the GPU: a 1x1 readback of the frame just drawn cannot return before every command before it ran
		const gl = s.renderer.getContext();
		gl.readPixels( 0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px );
		return [ t1 - t0, performance.now() - t0 ];

	};

	// warm up (shader compile, uploads, JIT)
	for ( let i = 0; i < warmup; i ++ ) { await raf(); for ( const v of variants ) step( v ); }
	for ( const v of variants ) out.variants[ v ].drawCalls = live[ v ].s.renderer.info.render.calls;
	// the organ's own counters over a few frames of s5 alone
	if ( live.s5 && G.submitStats ) {

		const st = G.submitStats; for ( const k in st ) st[ k ] = 0;
		for ( let i = 0; i < 5; i ++ ) step( 's5' );
		out.submit = Object.assign( { frames: 5 }, st );

	}

	log( 'warm' + ( out.submit ? ' ' + JSON.stringify( out.submit ) : '' ) );

	// phase 1: CPU time, interleaved per tick
	for ( let r = 0; r < rounds; r ++ ) {

		const rec = {}, ph = {}; for ( const v of variants ) { rec[ v ] = []; ph[ v ] = { umw: [], shadow: [] }; }
		for ( let i = 0; i < ticks; i ++ ) {

			await raf();
			for ( let k = 0; k < variants.length; k ++ ) {

				const v = variants[ ( k + i + r ) % variants.length ], tm = live[ v ].s.timers;
				tm.umw = 0; tm.shadow = 0;
				rec[ v ].push( step( v ) );
				ph[ v ].umw.push( tm.umw ); ph[ v ].shadow.push( tm.shadow );

			}

		}

		for ( const v of variants ) { out.cpu[ v ].push( median( rec[ v ] ) ); out.umw[ v ].push( median( ph[ v ].umw ) ); out.shadow[ v ].push( median( ph[ v ].shadow ) ); }

	}

	log( 'cpu done' );

	// phase 2: whole frame, blocks
	for ( let b = 0; b < blocks; b ++ ) {

		for ( let k = 0; k < variants.length; k ++ ) {

			const v = variants[ ( k + b ) % variants.length ];
			for ( const w of variants ) live[ w ].s.canvas.style.zIndex = w === v ? '10' : '0';
			const iv = [], cpu = [];
			let prev = null;
			for ( let i = 0; i < discard + blockFrames + 1; i ++ ) {

				await raf();
				const now = performance.now();
				if ( prev !== null && i > discard ) iv.push( now - prev );
				prev = now;
				const c = step( v );
				if ( i >= discard ) cpu.push( c );

			}

			out.frame[ v ].push( median( iv ) );
			out.cpuInFrame[ v ].push( median( cpu ) );

			// the same variant again, now waiting for the GPU after every frame: CPU + GPU, serialised
			const sy = [], cs = [];
			for ( let i = 0; i < discard + blockFrames; i ++ ) {

				await raf();
				const [ c, t ] = step( v, true );
				if ( i >= discard ) { cs.push( c ); sy.push( t ); }

			}

			out.sync[ v ].push( median( sy ) );
			out.cpuInSync[ v ].push( median( cs ) );

		}

		if ( b % 4 === 3 ) log( `block ${b + 1}/${blocks}` );

	}

	for ( const v of variants ) { out.variants[ v ].frames = live[ v ].f; live[ v ].s.dispose(); }
	await raf(); await raf();
	return out;

}

window.bench = { run, info, rafRate };
