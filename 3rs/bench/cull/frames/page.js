// One tree per page, one scene (3rs/bench-survey/scenes.js): see drive.mjs.
import { build } from '/@bench/bench-survey/scenes.js';

const b = new URLSearchParams( location.search ).get( 'b' ), prefix = `/@${b}/`;
const raf = () => new Promise( r => requestAnimationFrame( r ) );
const median = a => { const s = Float64Array.from( a ).sort(); return s.length ? ( s[ ( s.length - 1 ) >> 1 ] + s[ s.length >> 1 ] ) / 2 : NaN; };
let S = null, f = 0, tA = 0, vis = 0, sh = 0;

async function setup( kind, n, shadow ) {

	const THREE = await import( prefix + 'src/Three.js' ), opts = { shadow, prefix };
	if ( kind === 'gltf' ) {

		const l = await Promise.all( [ 'loaders/GLTFLoader.js', 'loaders/DRACOLoader.js', 'objects/Sky.js' ].map( p => import( prefix + 'examples/jsm/' + p ) ) );
		opts.addons = Object.assign( {}, ...l );

	}

	S = await build( THREE, kind, n, opts );
	const info = S.renderer.info, reset = info.reset, sm = S.renderer.shadowMap, render = sm.render;
	S.scene.onBeforeRender = () => { tA = performance.now(); };
	info.reset = function () { vis += performance.now() - tA; return reset.call( info ); };
	sm.render = function ( a, b, c ) { const t = performance.now(); render.call( sm, a, b, c ); sh += performance.now() - t; };
	sm.render.__3rsObserver = true; // it only times (unmarked, WebGLRenderer takes it for user code since 3d55503)

}

async function frames( k ) {

	const c = [], v = [], s = [];
	for ( let i = 0; i < k; i ++ ) {

		await raf();
		vis = 0; sh = 0;
		const t0 = performance.now();
		if ( S.mutate ) S.mutate( f );
		S.render();
		f ++;
		c.push( performance.now() - t0 ); v.push( vis ); s.push( sh );

	}

	let stats = null;
	if ( ! /stock/.test( b ) ) { try { stats = { ...( await import( prefix + 'src/wasm/cull.js' ) ).cullStats }; } catch ( e ) {} }
	return { cpu: median( c ), vis: median( v ), shadow: median( s ), calls: S.renderer.info.render.calls, stats };

}

window.bench = { setup, frames, ready: true };
