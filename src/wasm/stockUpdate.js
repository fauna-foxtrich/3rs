// 3rs, organ "record": the update functions that three itself gave a shared node. User code can replace them ( Node.onUpdate and the like, on
// modelNormalMatrix or textureMatrix( map ) for all materials ); then src/wasm/record.js does not know the node any more.

export function stockUpdate( node ) { node._stockUpdates = [ node.update, node.updateReference ]; return node; }

/**
 * What record.js puts here when it first runs: the kernel may have computed an object's normal matrix. ( ModelNode.js cannot import record.js, which imports the node
 * classes: `three/tsl`, loaded first, would meet Normal.js before Position.js. )
 */
export const answers = { normal: null };
