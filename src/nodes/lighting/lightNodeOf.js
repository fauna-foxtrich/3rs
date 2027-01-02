// 3rs: which node shades a light. As a rule what Light.registerNode() gave its class. Behind a WebGLRenderer ( src/renderers/auto/gpu.js ) the
// app's lights are of classes that have no node, or that of another copy of three/webgpu on the page, and another table answers.
let own = null;

export const lightNodeOf = light => own === null ? light._lightNode : own( light );

export function setLightNodes( f ) {

	own = f;

}
