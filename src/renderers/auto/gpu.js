// What attach.js fetches: the twin, and by name all that it uses of three's WebGPU side. Not the namespace: a bundler would have to keep every
// export of three, and where the app and the twin share a module, in the app's own file.
export { Twin } from './Twin.js';
import { WebGPURenderer, PMREMGenerator, MeshBasicNodeMaterial, Line2NodeMaterial, NodeMaterial, Node, UniformNode, TextureNode, CubeTextureNode, Texture3DNode, BufferNode, PMREMNode, NodeUpdateType } from '../../Three.WebGPU.js';
import { nodeObject, vec3, vec4, float, referenceAttribute, output, renderOutput, mix, workingToColorSpace } from '../../Three.Nodes.js';

export const GPU = {
	WebGPURenderer, PMREMGenerator, MeshBasicNodeMaterial, Line2NodeMaterial, Node, NodeMaterial, UniformNode, TextureNode, CubeTextureNode, Texture3DNode, BufferNode, PMREMNode, NodeUpdateType,
	TSL: { nodeObject, vec3, vec4, float, referenceAttribute, output, renderOutput, mix, workingToColorSpace }
};

let device = null;
export const open = ( renderer, gate ) => device === null ? device = make( renderer, gate ) : device;

/** One device for all renderers of a page. No compatibility adapter: it has less than WebGL here. */
async function make( renderer, gate ) {

	const adapter = await navigator.gpu.requestAdapter( { powerPreference: 'high-performance' } );
	if ( adapter === null ) throw new Error( 'no WebGPU adapter' );
	const { info } = adapter, g = renderer.getContext(), e = g.getExtension( 'WEBGL_debug_renderer_info' ), name = String( g.getParameter( e === null ? g.RENDERER : e.UNMASKED_RENDERER_WEBGL ) );
	const software = /swiftshader|llvmpipe|lavapipe|basic render/i, words = [ info.vendor, info.architecture, info.description ].join( ' ' );
	gate.log.push( `WebGPU on ${ words }; WebGL on ${ name }` );
	if ( gate.any === false ) { // tests draw in software

		if ( ( info.isFallbackAdapter === true || adapter.isFallbackAdapter === true || software.test( words ) ) ) throw new Error( 'WebGPU is a software renderer here' );
		const maker = [ /nvidia/i, /\bamd\b|\bati\b|radeon/i, /intel/i, /apple/i, /qualcomm|adreno/i, /\barm\b|mali/i ], a = maker.findIndex( m => m.test( words ) ), b = maker.findIndex( m => m.test( name ) );
		if ( a !== - 1 && b !== - 1 && a !== b ) throw new Error( 'WebGPU is on another card than WebGL' );

	}
	const { limits } = adapter, requiredLimits = {};
	for ( const k of [ 'maxTextureDimension2D', 'maxBufferSize', 'maxStorageBufferBindingSize', 'maxSampledTexturesPerShaderStage', 'maxSamplersPerShaderStage' ] ) requiredLimits[ k ] = limits[ k ]; // as much as WebGL would take
	const d = await adapter.requestDevice( { requiredFeatures: [ ...adapter.features ], requiredLimits } );
	d.lost.then( () => { device = null; } );
	return d;

}
