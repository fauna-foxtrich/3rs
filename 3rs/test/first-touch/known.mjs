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
	{ name: 'intersects-frustum', avoid: op => { if ( op.sub && op.sub.includes( 'intersectsFrustum' ) ) delete op.sub; return hook( op, 'intersectsFrustum' ); } },
	// (a SkinnedMesh and its bones have been updated as a tree by the time bind() returns, and most lights call updateMatrix() when made)
	{ name: 'own-transform-late', avoid: ( op, p, inside ) => op.op === 'own' && ( inside !== null || op.on.includes( 'b' ) || /^l\d/.test( op.on ) || some( p.ops, o => o.id === op.on && o.kind === 'skinned' ) || p.ops.indexOf( op ) > p.ops.findIndex( o => [ 'render', 'compose', 'applym', 'update', 'updatew', 'ask', 'ray' ].includes( o.op ) ) ) },
	{ name: 'lod-update', avoid: op => op.op === 'hook' && op.point === 'update' && /^o\d+$/.test( op.on ) },
	{ name: 'lod-level-elsewhere', avoid: ( op, p ) => ( op.op === 'add' || op.op === 'attach' ) && isLevel( p, op.child ) },
	{ name: 'ancestor-world', avoid: ( op, p, inside ) => inside !== null && hook( inside, 'updateMatrixWorld', 'updateWorldMatrix', 'updateMatrix' ) &&
		( op.op === 'poke' || op.prop === 'matrixWorld' && op.on !== inside.on && hasChildren( p, op.on ) ) },
	{ name: 'nested-throw', avoid: ( op, p, inside ) => inside !== null && hook( inside, 'upload', 'indexupload', 'update' ) && op.op === 'render' },
	{ name: 'sort-mutates', avoid: ( op, p, inside ) => inside !== null && hook( inside, 'sort' ) && op.op !== 'read' && op.op !== 'ask' && op.op !== 'peek' },
	{ name: 'patched-in-hook', avoid: ( op, p, inside ) => inside !== null && op.op === 'hook' && op.point === 'renderBufferDirect' },
	{ name: 'uncache-in-apply', avoid: ( op, p, inside ) => inside !== null && hook( inside, 'mixerApply', 'binding' ) && op.how === 'uncache' },
	{ name: 'stop-in-apply', avoid: ( op, p, inside ) => inside !== null && hook( inside, 'mixerApply', 'binding' ) && op.op === 'act' && ( op.how === 'stop' || op.how === 'stopall' ) },
	// ( made by kids.mjs, after the filter: rare, so it may turn up in a --kids run )
	{ name: 'parent-later-in-walk', avoid: () => false },
	{ name: 'child-keeps-its-matrices', avoid: () => false }, // own.mjs does not make them
	{ name: 'child-shares-modelview', avoid: () => false },
	// (shows only with the shipped thresholds, --default, so it has no file in cases/)
	{ name: 'texture-unit', avoid: ( op, p, inside ) => inside !== null && hook( inside, 'onBeforeCompile', 'customProgramCacheKey', 'texture' ) && op.op === 'render' }
];
