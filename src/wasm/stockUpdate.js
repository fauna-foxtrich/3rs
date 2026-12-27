// 3rs, organ "record": the update functions that three itself gave a shared node. User code can replace them ( Node.onUpdate and the like, on
// modelNormalMatrix or textureMatrix( map ) for all materials ); then src/wasm/record.js does not know the node any more.

export function stockUpdate( node ) { node._stockUpdates = [ node.update, node.updateReference ]; return node; }
