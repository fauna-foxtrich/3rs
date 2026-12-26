// Differences from r187 that this test found and that are not fixed yet: each names the report's entry (F1, ... in
// 3rs/reports/first-touch.md), says which ops to leave out of generated programs so that the rest can be seen, and has its
// minimal program in cases/ (run.mjs checks that it still differs, and says so when it no longer does: then delete it).
const isHook = op => op.op === 'hook' || op.op === 'classhook';
const hook = ( op, ...points ) => isHook( op ) && points.includes( op.point );
const TREE = [ 'add', 'attach', 'remove', 'clear', 'reorder', 'clone', 'obj', 'lod' ];
const hasChildren = ( p, id ) => id[ 0 ] === 's' || ( function f( ops ) { return ops.some( o => o.parent === id || TREE.includes( o.op ) && o.on === id && o.op !== 'obj' || o.kind === 'skinned' && id.startsWith( o.id ) || o.body && f( o.body ) ); } )( p.ops );
const some = ( ops, f ) => ops.some( o => f( o ) || o.body && some( o.body, f ) );
const isLevel = ( p, id ) => some( p.ops, o => o.op === 'lod' && o.child === id || o.id === id && some( p.ops, q => q.id === o.parent && q.kind === 'lod' ) );
export const KNOWN = [
	// (a SkinnedMesh and its bones have been updated as a tree by the time bind() returns, and most lights call updateMatrix() when made)
	{ name: 'own-transform-late', avoid: ( op, p, inside ) => op.op === 'own' && ( inside !== null || op.on.includes( 'b' ) || /^l\d/.test( op.on ) || some( p.ops, o => o.id === op.on && o.kind === 'skinned' ) || p.ops.indexOf( op ) > p.ops.findIndex( o => [ 'render', 'compose', 'applym', 'update', 'updatew', 'ask', 'ray' ].includes( o.op ) ) ) },
	{ name: 'lod-level-elsewhere', avoid: ( op, p ) => ( op.op === 'add' || op.op === 'attach' ) && isLevel( p, op.child ) },
	// (inside intersectsFrustum such renders stay in: run.mjs compares up to one that throws)
	{ name: 'nested-throw', avoid: ( op, p, inside ) => inside !== null && hook( inside, 'upload', 'indexupload', 'update', 'computeBoundingSphere' ) && op.op === 'render' },
	{ name: 'patched-in-hook', avoid: ( op, p, inside ) => inside !== null && op.op === 'hook' && op.point === 'renderBufferDirect' },
	{ name: 'uncache-in-apply', avoid: ( op, p, inside ) => inside !== null && hook( inside, 'mixerApply', 'binding' ) && op.how === 'uncache' },
	{ name: 'stop-in-apply', avoid: ( op, p, inside ) => inside !== null && hook( inside, 'mixerApply', 'binding' ) && op.op === 'act' && ( op.how === 'stop' || op.how === 'stopall' ) },
	// Before other code of the user's than a getter, LODs three's walk has not reached are put back as they were (cull.js, _lodLog).
	// Nothing says beforehand that a property three reads there (a material's visible, a geometry's index, an object's renderOrder,
	// camera.zoom, a level's visible, lod.autoUpdate) is a getter: to look at each of them would cost every object at every frame, and
	// to treat a class with one (troika's Text) as user code would hand each frame in which some LOD changes its level to three.
	// The same for what such a getter writes: LODs, camera and tree have been read. (program.mjs makes no such getters)
	{ name: 'lod-seen-by-getter', avoid: () => false },
	// ( an Object.create() copy keeps the matrices, pivot and auto-update flags it was made with, three's follows its source: to follow, lent() in slab.js
	// would need accessors to the source for each, and no app is known to make such a copy and then give the source others )
	{ name: 'child-keeps-its-matrices', avoid: () => false }, // own.mjs does not make them
	{ name: 'child-shares-modelview', avoid: () => false },
	// Mesh.raycast keeps its ray in one variable of the module: a raycast from inside getVertexAttribute leaves there, for the triangles the
	// outer one has yet to test, the ray of the last mesh or instance it tested itself. 3rs tests fewer of those, so another ray is left.
	{ name: 'ray-in-vertex', avoid: ( op, p, inside ) => inside !== null && hook( inside, 'getVertexAttribute', 'getVertexPosition', 'applyBoneTransform' ) && op.op === 'ray' },
	// A tree is read for accessors once. One that is put in the place of an object's raycast later is asked once a ray, as in three, but up to 64
	// objects early: before three's own code throws at an object in front of it, or calls a method of the user's there. (raywalk.js, reached)
	{ name: 'raycast-accessor-late', avoid: ( op, p, inside ) => op.op === 'mute' && op.how === 'getter' && ( inside !== null || p.ops.slice( 0, p.ops.indexOf( op ) ).some( o => o.op === 'ray' ) ) },
	// SkinnedMesh.computeBoundingSphere / computeBoundingBox keep the vertex they are at in one variable of the module: the bounds of another
	// skinned mesh computed from inside getVertexAttribute leave their last vertex there, which the outer loop then takes for its own (its bounds,
	// and by them its depth and culling). 3rs has the kernel compute the inner ones: the outer loop keeps its vertex.
	// ( a render or a box computes those that are not there yet )
	{ name: 'skinned-bounds-in-vertex', avoid: ( op, p, inside ) => inside !== null && hook( inside, 'getVertexAttribute', 'getVertexPosition', 'applyBoneTransform' ) && ( op.op === 'skel' && op.how === 'sphere' || op.op === 'precise' || op.op === 'render' ) && some( p.ops, o => o.id === inside.on && o.kind !== undefined && o.kind !== 'skinned' ) === false }
];
