// What attach.js fetches: the twin, and by name all that it uses of three's WebGPU side. Not the namespace: a bundler would have to keep every
// export of three, and where the app and the twin share a module, in the app's own file.
export { Twin } from './Twin.js';
import { countHeld } from './memory.js';
import { kernelHere } from '../../wasm/record.js';
import { WebGPURenderer, PMREMGenerator, MeshBasicNodeMaterial, Line2NodeMaterial, NodeMaterial, Node, UniformNode, ReferenceAttributeNode, TextureNode, CubeTextureNode, Texture3DNode, BufferNode, PMREMNode, NodeUpdateType } from '../../Three.WebGPU.js';
import RectAreaLightNode from '../../nodes/lighting/RectAreaLightNode.js';
import SpotLightNode from '../../nodes/lighting/SpotLightNode.js';
import PointLightNode from '../../nodes/lighting/PointLightNode.js';
import DirectionalLightNode from '../../nodes/lighting/DirectionalLightNode.js';
import HemisphereLightNode from '../../nodes/lighting/HemisphereLightNode.js';
import AmbientLightNode from '../../nodes/lighting/AmbientLightNode.js';
import { setLightNodes } from '../../nodes/lighting/lightNodeOf.js';
import { nodeObject, vec3, vec4, float, referenceAttribute, output, renderOutput, mix, workingToColorSpace } from '../../Three.Nodes.js';

export const GPU = {
	WebGPURenderer, PMREMGenerator, MeshBasicNodeMaterial, Line2NodeMaterial, Node, NodeMaterial, UniformNode, ReferenceAttributeNode, TextureNode, CubeTextureNode, Texture3DNode, BufferNode, PMREMNode, NodeUpdateType,
	TSL: { nodeObject, vec3, vec4, float, referenceAttribute, output, renderOutput, mix, workingToColorSpace }
};

/** The app's lights are of its own classes, and three asks the class for its node. The file as built has none of them in common with the app ( utils/build/auto.js ), and another copy of three/webgpu on the page may have given them its own: so the node goes by the kind of light. */
const nodeOf = light => {

	const node = light._lightNode; if ( node !== undefined && node.prototype instanceof Node ) return node;
	return light.isPointLight === true ? PointLightNode : light.isSpotLight === true ? SpotLightNode : light.isDirectionalLight === true ? DirectionalLightNode : light.isHemisphereLight === true ? HemisphereLightNode : light.isAmbientLight === true ? AmbientLightNode : light.isRectAreaLight === true ? RectAreaLightNode : undefined;

};

GPU.knows = light => nodeOf( light ) !== undefined;
setLightNodes( nodeOf );

let device = null;
export const open = ( renderer, gate ) => device === null ? device = make( renderer, gate ) : device;

/** A twin takes more memory than it may ( Twin.leave ), and is gone: with the last one the device goes, and whatever is still being built on it. */
GPU.leave = d => { if ( d.held.twins === 0 ) { d.held.left = true; device = null; d.destroy(); } };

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
	kernelHere(); // sends for webgpu.wasm: it comes while the device does, not at the first picture
	const { limits } = adapter, requiredLimits = {};
	for ( const k of [ 'maxTextureDimension2D', 'maxBufferSize', 'maxStorageBufferBindingSize', 'maxSampledTexturesPerShaderStage', 'maxSamplersPerShaderStage' ] ) requiredLimits[ k ] = limits[ k ]; // as much as WebGL would take
	const d = await adapter.requestDevice( { requiredFeatures: [ ...adapter.features ], requiredLimits } ); countHeld( d );
	d.lost.then( i => { if ( d.held.left === true ) return; device = null; gate.log.push( `the WebGPU device is gone: ${ i.reason } ${ i.message }` ); } );
	return d;

}
