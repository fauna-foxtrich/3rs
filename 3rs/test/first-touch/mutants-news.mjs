// Mutants of what 3rs does about r188's changes, for mutants.mjs: the programs of --news (news.mjs) have to catch them.
const W = 'src/wasm/', S = W + 'slab.js', C = W + 'cull.js', A = W + 'anim.js', P = W + 'pickrays.js', O = 'src/core/Object3D.js', K = 'src/objects/SkinnedMesh.js';
export const NEWS_MUTANTS = [
	[ 'cull', 'a LOD in transition taken as one that is not', C, '=== 0 && lod.transition === false;', '=== 0;' ],
	[ 'cull', 'the progress of a transition that has been switched off', C, 'lod._transitionProgress = 0; }', '}' ],
	[ 'matrix', 'updateWorldMatrix does not say that it computed', O, '\t\t\treturn computed;', '\t\t\treturn force;' ],
	[ 'matrix', 'a parent that computed does not force the child', O, 'if ( parent.updateWorldMatrix( true, false ) === true ) force = true;', 'parent.updateWorldMatrix( true, false );' ],
	[ 'matrix', 'toJSON of an object whose matrix is a class field', O, 'matrixFields( this ); // 3rs: a class field nothing has looked at yet', '' ],
	[ 'animation', 'other endings, the interval that was cached', 'src/animation/AnimationAction.js', 'interpolantsResetCache( this );', '' ],
	[ 'animation', 'a bone whose matrices are class fields put into a skeleton', A, 'matrixFields( b );', '' ],
	[ 'picking', 'getVertexAttribute overridden on a mesh', P, 'const done = tally( ( f === three || skin ) &&', 'const done = tally(' ],
	[ 'picking', 'getVertexAttribute overridden on Mesh', P, 'if ( own.mesh.proto.getVertexAttribute !== three ) return tally( false );', '' ],
	[ 'picking', 'applyBoneTransform overridden', P, ' && object.applyBoneTransform === own.skin.applyBoneTransform;', ';' ],
	[ 'animation', 'getVertexAttribute overridden, bounds of a skinned mesh', K, ' && mesh.getVertexAttribute === _stock.getVertexAttribute &&', ' &&' ],
	[ 'submit', 'the texture unit counter after draws without setProgram', W + 'submit.js', 'R.textures.setTextureUnits( ctx.units );', '' ],
	[ 'submit', 'the texture units of the shadow maps, taken at every draw', W + 'submit.js', 'units += x.size !== undefined ? x.size : 1;', 'units += 0;' ],
	[ 'shadow', 'the texture unit counter after shadow draws without setProgram', W + 'shadow.js', 'if ( pend === false ) I.textures.resetTextureUnits();', '', 'to be seen the frame before must have drawn shadows and nothing else, with a texture in them' ],
	[ 'matrix', 'Object.create( mesh ): the matrix kept for the mesh answers for the child', S, '[ kMatrix ]: hidden( undefined ), [ kMatrixWorld ]: hidden( undefined )', '' ],
	[ 'matrix', 'Object.create( mesh ): a class field of the mesh nothing has looked at yet', S, 'o = Object.getPrototypeOf( o );\n\n\t}', 'return;\n\n\t}' ],
	[ 'matrix', 'Object.create( mesh, { matrix } ): taken for the mesh\'s', S, 'if ( hasOwn.call( o, kI ) === false && lent( o ) ) return false;', '' ],
	[ 'matrix', 'Object.create( mesh, { matrixAutoUpdate } ): overwritten when it is added', S, 'Object.getOwnPropertyDescriptor( o, name ) || {', 'null || {' ],
	[ 'matrix', 'Object.create( mesh ) in a scene held in a proxy: what it hides cannot be read through one', S, 'hidden = value => ( { value, configurable: true } )', 'hidden = value => ( { value } )' ],
	[ 'matrix', 'children replaced below a link that was cut, inside an update', O, 'if ( pass.depth > 0 && this[ kChildren ] ) swapKids( this );', '' ]
];
