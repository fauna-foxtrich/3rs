// 3rs, a spike, OFF unless globalThis.__3RS.auto is true when the WebGLRenderer is made ( for tests: { always: true }, whatever the load; { any: true }, also with WebGPU in software; { always: true, clock: true }, but by the clock ).
//
// An app's `new WebGLRenderer()` stays a WebGLRenderer: its canvas, its context, its render targets and its state are WebGL's, and WebGL draws
// from the first tick. Beside it a WebGPURenderer is made on a canvas of its own that nobody sees. A scene that it can draw as WebGL would is drawn
// there, and the picture is put into the WebGL framebuffer where WebGL would have drawn it. So nothing has to be decided early, and nothing
// has to be taken back later: whatever WebGPU cannot do is drawn by WebGL, in the same call of render().
//
// This part is in every bundle and does nothing but hand over; the rest ( gpu.js: Twin.js, and of three/webgpu what it uses ) is fetched when the switch is on.

import { Vector2 } from '../../math/Vector2.js';
import { ShaderChunk } from '../shaders/ShaderChunk.js';
import { fetchGPU } from './lazy.js';

const chunks = /*@__PURE__*/ Object.entries( ShaderChunk ); // as they are before any app can edit them

export function attachTwin( renderer, parameters ) {

	const gl = { render: renderer.render, clear: renderer.clear, dispose: renderer.dispose }, { auto } = globalThis.__3RS, gate = { twin: null, log: [], start: null, any: auto.any === true, timed: auto.always !== true || auto.clock === true, memory: auto.memory, big: new WeakMap() }; // big: scenes that have no room
	gate.worth = auto.always === true ? () => true : load( renderer, gate );

	// wrapped at once: an app, or a tool, that puts its own function round render() keeps its place outside
	renderer.render = function ( scene, camera ) {

		if ( gate.twin !== null ) return gate.twin.render( scene, camera );
		if ( gate.start !== null && scene.isScene === true && renderer.getRenderTarget()?.isWebGLCubeRenderTarget !== true && gate.worth( scene ) ) gate.start( scene );
		gl.render.call( renderer, scene, camera );

	};

	renderer.clear = function ( color, depth, stencil ) {

		if ( gate.twin !== null ) gate.twin.cleared( color, depth );
		gl.clear.call( renderer, color, depth, stencil );

	};

	renderer.dispose = function () {

		if ( gate.twin !== null ) gate.twin.dispose();
		gate.twin = null; gate.disposed = true;
		gl.dispose.call( renderer );

	};

	for ( const k of [ 'setOpaqueSort', 'setTransparentSort' ] ) { const f = renderer[ k ]; renderer[ k ] = method => { gate[ k ] = method; f.call( renderer, method ); }; }

	renderer._auto = gate; // tests and benches look here
	if ( typeof navigator === 'undefined' || navigator.gpu === undefined ) { gate.log.push( 'no WebGPU in this browser' ); return; }

	gate.chunksEdited = () => chunks.some( ( [ k, v ] ) => ShaderChunk[ k ] !== v );

	// at the first render(): a renderer that never draws, or only makes an environment, costs nothing
	gate.start = gate.begin = () => {

		gate.start = null; const t = performance.now();
		fetchGPU().catch( e => { console.warn( '3rs: three.auto.js did not load, WebGL draws everything. ' + e ); throw e; } ).then( async ( { Twin, GPU, open } ) => {

			const device = await open( renderer, gate );
			if ( gate.disposed === true ) return;
			const twin = new Twin( renderer, parameters, gl, gate, GPU, device );
			await twin.init();
			if ( gate.disposed === true ) twin.dispose(); else { gate.twin = twin; gate.log.push( `ready after ${ ( performance.now() - t ).toFixed( 0 ) } ms` ); }

		} ).catch( e => gate.log.push( 'stays on WebGL: ' + e.message ) );

	};

}

// A light scene is drawn sooner by WebGL alone: the way from one API to the other costs 1.5 to 4 ms. What pays is light: each pixel computes them
// all in WebGL, and the few near it in WebGPU. On an M1 Max at 1920x1080: 8 lights lose 0.6 ms, 16 win 0.8 ms, 32 win 10.
const LIGHTS = 16, FEW = 10, LOAD = 16e6, LITTLE = 8e6, EVERY = 30, _size = /*@__PURE__*/ new Vector2();

/** Is this scene worth WebGPU? Looked at every 30th render. To WebGPU at once; back after four looks that say so, and each later change takes twice as many. */
function load( renderer, gate ) {

	const scenes = new WeakMap();
	return scene => {

		const t = renderer.getRenderTarget(), pixels = t !== null ? t.width * t.height : renderer.getDrawingBufferSize( _size ).x * _size.y;
		let s = scenes.get( scene ); if ( s === undefined ) { s = { n: 0, on: false, looks: 0, changes: 0 }; scenes.set( scene, s ); }
		if ( pixels < 4096 || s.n ++ % EVERY !== 0 ) return s.on; // a tiny target is no picture

		let lights = 0; scene.traverseVisible( o => { if ( o.isPointLight === true || o.isSpotLight === true ) lights ++; } );
		const on = s.on ? lights >= FEW && lights * pixels >= LITTLE : lights >= LIGHTS && lights * pixels >= LOAD;
		if ( on === s.on ) s.looks = 0; else if ( ++ s.looks >= ( s.on ? 4 : 1 ) * 2 ** s.changes ) {

			s.on = on; s.looks = 0; s.changes ++; gate.log.push( `${ scene.name || 'scene ' + scene.id } ${ on ? 'is worth WebGPU' : 'is left to WebGL' }: ${ lights } lights on ${ pixels } pixels` );

		}
		return s.on;

	};

}
