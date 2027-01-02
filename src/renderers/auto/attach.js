// 3rs, a spike, OFF unless globalThis.__3RS.auto === true when the WebGLRenderer is made.
//
// An app's `new WebGLRenderer()` stays a WebGLRenderer: its canvas, its context, its render targets and its state are WebGL's, and WebGL draws
// from the first tick. Beside it a WebGPURenderer is made on a canvas of its own that nobody sees. A scene that it can draw as WebGL would is drawn
// there, and the picture is put into the WebGL framebuffer where WebGL would have drawn it. So nothing has to be decided early, and nothing
// has to be taken back later: whatever WebGPU cannot do is drawn by WebGL, in the same call of render().
//
// This part is in every bundle and does nothing but hand over; the rest ( Twin.js, three/webgpu ) is fetched when the switch is on.

import { ShaderChunk } from '../shaders/ShaderChunk.js';

let device = null, chunks = null; // the chunks as they were when the first renderer was made: too late for an edit before that

export function attachTwin( renderer, parameters ) {

	const gl = { render: renderer.render, clear: renderer.clear, dispose: renderer.dispose }, gate = { twin: null, log: [], start: null };

	// wrapped at once: an app, or a tool, that puts its own function round render() keeps its place outside
	renderer.render = function ( scene, camera ) {

		if ( gate.twin !== null ) return gate.twin.render( scene, camera );
		if ( gate.start !== null && scene.isScene === true && renderer.getRenderTarget()?.isWebGLCubeRenderTarget !== true ) gate.start();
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

	if ( chunks === null ) chunks = Object.entries( ShaderChunk );
	gate.chunksEdited = () => chunks.some( ( [ k, v ] ) => ShaderChunk[ k ] !== v );

	// at the first render(): a renderer that never draws, or only makes an environment, costs nothing
	gate.start = () => {

		gate.start = null; const t = performance.now();
		Promise.all( [ import( './Twin.js' ), import( '../../Three.WebGPU.js' ), device === null ? device = open() : device ] ).then( async ( [ { Twin }, GPU, device ] ) => {

			if ( gate.disposed === true ) return;
			const twin = new Twin( renderer, parameters, gl, gate, GPU, device );
			await twin.init();
			if ( gate.disposed === true ) twin.dispose(); else { gate.twin = twin; gate.log.push( `ready after ${ ( performance.now() - t ).toFixed( 0 ) } ms` ); }

		} ).catch( e => gate.log.push( 'stays on WebGL: ' + e.message ) );

	};

}

/** One device for all renderers of a page. No compatibility adapter: it has less than WebGL here. */
async function open() {

	const adapter = await navigator.gpu.requestAdapter( { powerPreference: 'high-performance' } );
	if ( adapter === null ) throw new Error( 'no WebGPU adapter' );
	const { limits } = adapter, requiredLimits = {};
	for ( const k of [ 'maxTextureDimension2D', 'maxBufferSize', 'maxStorageBufferBindingSize', 'maxSampledTexturesPerShaderStage', 'maxSamplersPerShaderStage' ] ) requiredLimits[ k ] = limits[ k ]; // as much as WebGL would take
	const d = await adapter.requestDevice( { requiredFeatures: [ ...adapter.features ], requiredLimits } );
	d.lost.then( () => { device = null; } );
	return d;

}
