// survey2 page: ONE build per page (?b=stock|trunk), one scene. The driver profiles around these calls.
import { build } from './scenes.js';

const B = new URLSearchParams( location.search ).get( 'b' );
const prefix = B === 'stock' ? '/@stock/' : '/@trunk/';
const raf = () => new Promise( r => requestAnimationFrame( r ) );
const median = a => { const s = Float64Array.from( a ).sort(); return s.length ? ( s[ ( s.length - 1 ) >> 1 ] + s[ s.length >> 1 ] ) / 2 : NaN; };
let S = null, f = 0;
const px = new Uint8Array( 4 );

function step( sync ) {

	const t0 = performance.now();
	if ( S.mutate ) S.mutate( f );
	S.render();
	f ++;
	const t1 = performance.now();
	if ( ! sync ) return t1 - t0;
	const gl = S.renderer.getContext();
	gl.readPixels( 0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px );
	return [ t1 - t0, performance.now() - t0 ];

}

async function setup( kind, n, shadow ) {

	const THREE = await import( prefix + 'src/Three.js' );
	const opts = { shadow, prefix };
	if ( kind === 'gltf' ) {

		const [ a, b, c ] = await Promise.all( [ import( prefix + 'examples/jsm/loaders/GLTFLoader.js' ), import( prefix + 'examples/jsm/loaders/DRACOLoader.js' ), import( prefix + 'examples/jsm/objects/Sky.js' ) ] );
		opts.addons = { ...a, ...b, ...c };

	}

	await raf();
	const t0 = performance.now();
	S = await build( THREE, kind, n, opts );
	const t1 = performance.now();
	step();
	const t2 = performance.now();
	return { buildMs: t1 - t0, firstFrameMs: t2 - t1, objects: S.objects };

}

async function frames( k ) {

	const c = [];
	for ( let i = 0; i < k; i ++ ) { await raf(); c.push( step() ); }
	return { n: k, sum: c.reduce( ( a, b ) => a + b, 0 ), median: median( c ), calls: S.renderer.info.render.calls };

}

async function measure( cpuN, syncN ) {

	const cpu = ( await frames( cpuN ) ).median;
	const cs = [], sy = [];
	for ( let i = 0; i < 4 + syncN; i ++ ) { await raf(); const [ c, t ] = step( true ); if ( i >= 4 ) { cs.push( c ); sy.push( t ); } }
	// rAF-to-rAF whole frame
	const iv = []; let prev = null;
	for ( let i = 0; i < 4 + cpuN; i ++ ) { await raf(); const now = performance.now(); if ( prev !== null && i > 4 ) iv.push( now - prev ); prev = now; step(); }
	return { cpu, cpuInSync: median( cs ), sync: median( sy ), gpuSide: median( sy.map( ( t, i ) => t - cs[ i ] ) ), frame: median( iv ) };

}

const glNames = () => Object.getOwnPropertyNames( WebGL2RenderingContext.prototype ).concat( Object.getOwnPropertyNames( WebGLRenderingContext.prototype ) );
window.bench = { setup, frames, measure, glNames, ready: true };
