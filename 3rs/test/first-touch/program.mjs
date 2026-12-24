// Random programs for world.mjs, and the shrinker. Everything a program does is decided here, from a seed: a
// program is plain JSON, so the two copies of three get exactly the same one, and a failing one can be cut down.

export function rngOf( seed ) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul( seed ^ seed >>> 15, 1 | seed ); t = t + Math.imul( t ^ t >>> 7, 61 | t ) ^ t; return ( ( t ^ t >>> 14 ) >>> 0 ) / 4294967296; }; }

const OBJECT_HOOKS = [ 'updateMatrixWorld', 'updateMatrixWorld', 'updateMatrix', 'updateWorldMatrix' ];
const DRAW_HOOKS = [ 'onBeforeRender', 'onBeforeRender', 'onAfterRender', 'onBeforeShadow', 'onAfterShadow', 'raycast', 'intersectsFrustum' ];

// Differences found by this test and not yet fixed (known.mjs has the minimal cases): programs that contain one of
// these are not generated, so that the rest can be seen. `without( op )` is asked for every op with everything in it.
// `pose`: skinned meshes and their pose() everywhere (src/wasm/clips.js), which the plain mixture reaches about once in 350 programs.
export function generate( seed, avoid = [], pose = false ) {

	const p = generateAny( seed, pose );
	( function clean( ops, inside ) { for ( let i = ops.length - 1; i >= 0; i -- ) { if ( avoid.some( f => f( ops[ i ], p, inside ) ) ) ops.splice( i, 1 ); else if ( ops[ i ].body ) clean( ops[ i ].body, ops[ i ] ); } } )( p.ops, null );
	return p;

}

function generateAny( seed, pose ) {

	const rng = rngOf( seed ), int = n => Math.floor( rng() * n ), coin = ( p = 0.5 ) => rng() < p, pick = a => a[ int( a.length ) ];
	const r3 = v => Math.round( v * 1000 ) / 1000, val = s => r3( ( rng() - 0.5 ) * 2 * s );
	const vec = ( s = 4 ) => [ val( s ), val( s ), val( s ) ];
	const size = () => coin( 0.1 ) ? [ - 1, 1, 1 ] : coin( 0.05 ) ? [ 0, 1, 1 ] : [ r3( 0.5 + rng() ), r3( 0.5 + rng() ), r3( 0.5 + rng() ) ];
	const ids = { o: [], mesh: [], geo: [], mat: [], scene: [], cam: [], light: [], shadow: [], inst: [], batch: [], skin: [], skel: [], lod: [], mixer: [], action: [], turned: [], inter: [], sprite: [], leaf: [], tmesh: [] };
	let next = 0;
	// the same few things come up again and again: bugs need two actions to meet on one object
	const one = k => { const a = ids[ k ]; return a.length === 0 ? null : coin( 0.4 ) ? a[ int( Math.min( 3, a.length ) ) ] : pick( a ); };
	const drawn = () => one( coin( 0.7 ) ? 'mesh' : 'leaf' );

	const cfg = { shadows: coin( 0.5 ) ? 1 + int( 3 ) : 0, sort: coin( 0.85 ), clip: coin( 0.15 ), decline: coin( 0.2 ) };
	const ops = [];
	// one program in three is about drawing: many meshes over few geometries and materials, and what is swapped is what a
	// draw is set up from (attributes, index, program, context)
	const draws = coin( 0.35 );
	if ( draws ) { cfg.decline = coin( 0.1 ); if ( coin( 0.4 ) ) cfg.renderers = 2; }
	const by = () => cfg.renderers === 2 && coin() ? 'renderer1' : undefined;

	const newGeo = shape => { const id = 'g' + next ++; ids.geo.push( id ); return { op: 'geo', id, shape }; };
	const newMat = type => { const id = 'm' + next ++; if ( ! [ 'line', 'points', 'sprite' ].includes( type ) ) ids.mat.push( id ); return { op: 'mat', id, type, c: r3( rng() ), transparent: coin( 0.2 ), side: coin( 0.15 ) ? 2 : 0, map: coin( 0.15 ) }; };

	function newObject( into ) { // ops that make one object

		const out = into, id = 'o' + next ++;
		const kind = pose && coin( 0.4 ) ? 'skinned' : pick( [ 'mesh', 'mesh', 'mesh', 'mesh', 'mesh', 'mesh', 'object', 'group', 'group', 'line', 'points', 'sprite', 'lod', 'instanced', 'batched', 'skinned' ] );
		const op = { op: 'obj', id, kind, parent: coin( 0.5 ) ? pick( ids.scene ) : one( 'o' ) || pick( ids.scene ), p: vec( 3 ), r: coin() ? vec( 2 ) : undefined, s: coin( 0.4 ) ? size() : undefined, cast: coin( 0.7 ) };
		const m = type => { const x = newMat( type ); out.push( x ); return [ x.id ]; };
		if ( kind === 'mesh' || kind === 'instanced' ) { op.geo = one( 'geo' ); op.mat = coin( 0.12 ) ? [ one( 'mat' ), one( 'mat' ) ] : [ one( 'mat' ) ]; }
		if ( kind === 'line' ) { op.geo = one( 'geo' ); op.mat = m( 'line' ); }
		if ( kind === 'points' ) { op.geo = one( 'geo' ); op.mat = m( 'points' ); }
		if ( kind === 'sprite' ) op.mat = m( 'sprite' );
		if ( kind === 'batched' ) op.mat = [ one( 'mat' ) ];
		if ( kind === 'skinned' ) { const g = newGeo( 'skin' ); out.push( g ); op.geo = g.id; op.mat = [ one( 'mat' ) ]; }
		if ( kind === 'instanced' || kind === 'batched' ) op.v = [ ...vec( 3 ), ...vec( 3 ) ];
		if ( ids.lod.includes( op.parent ) ) op.d = r3( rng() * 10 );
		if ( coin( 0.15 ) ) op.sub = [ pick( kind === 'object' || kind === 'group' || kind === 'lod' ? OBJECT_HOOKS : [ ...OBJECT_HOOKS, ...DRAW_HOOKS ] ) ];
		ids.o.push( id );
		if ( kind === 'mesh' ) { ids.mesh.push( id ); ids.tmesh.push( id ); }
		if ( [ 'mesh', 'line', 'points', 'instanced', 'skinned' ].includes( kind ) ) ids.tmesh.push( id );
		if ( ! [ 'object', 'group', 'lod' ].includes( kind ) ) ids.leaf.push( id );
		if ( kind === 'instanced' ) ids.inst.push( id );
		if ( kind === 'batched' ) ids.batch.push( id );
		if ( kind === 'lod' ) ids.lod.push( id );
		if ( kind === 'skinned' ) { ids.skin.push( id ); ids.skel.push( id + 'k' ); ids.o.push( id + 'b0', id + 'b1', id + 'b2' ); }
		if ( coin( 0.12 ) ) scratch( out, op );
		out.push( op );

	}

	// An object made and used before it has a parent, or for good without one: 3rs keeps the transform of such an object
	// out of its slab from the first updateMatrix() by hand until something reaches the object. `add` puts some in later.
	let loose = null;
	function scratch( out, op ) { loose = op.id; delete op.parent; queue.push( op.id ); }
	const queue = [];

	// ---- the scene
	let keep = 0;
	for ( let i = 0; i < 2; i ++ ) { const id = 's' + i; ids.scene.push( id ); ops.push( { op: 'obj', id, kind: 'scene' } ); }
	for ( let i = 0; i < 2; i ++ ) { const id = 'c' + i; ids.cam.push( id ); ops.push( { op: 'obj', id, kind: coin( 0.8 ) ? 'camera' : 'ortho', p: [ val( 2 ), val( 2 ), 6 + 4 * i ], parent: coin( 0.4 ) ? 's0' : undefined } ); }
	for ( const s of [ 'box', 'ball', pick( [ 'plane', 'soup', 'morph' ] ) ] ) ops.push( newGeo( s ) );
	for ( let i = 0; i < 2 + int( 2 ); i ++ ) ops.push( newMat( pick( [ 'basic', 'lambert', 'normal', 'standard' ] ) ) );
	const nl = cfg.shadows ? 1 + int( 2 ) : int( 2 );
	for ( let i = 0; i < nl; i ++ ) { const id = 'l' + i, kind = pick( [ 'dir', 'dir', 'spot', 'point' ] ); ids.light.push( id ); ids.shadow.push( id + 's' ); ids.o.push( id ); ops.push( { op: 'obj', id, kind, cast: coin( 0.85 ), p: vec( 6 ), parent: 's0' } ); }
	const n = 4 + int( 9 );
	for ( let i = 0; i < n; i ++ ) { newObject( ops ); if ( loose !== null ) { ops.push( { op: 'compose', on: loose } ); if ( coin( 0.3 ) ) ops.push( { op: 'read', on: loose, what: pick( [ 'position', 'rotation', 'quaternion', 'matrix' ] ), keep: keep ++ } ); loose = null; } }
	if ( coin( 0.2 ) ) for ( let i = 0; i < 2; i ++ ) ops.push( { op: 'own', on: one( 'o' ), prop: pick( [ 'position', 'position', 'quaternion', 'scale' ] ), v: vec( 2 ), to: coin() ? one( 'o' ) : undefined, keep: coin( 0.7 ) ? keep ++ : undefined } );
	// runs of draws that share a material, which is what the submit and shadow replays are for
	if ( coin( 0.6 ) ) { const mat = [ one( 'mat' ) ], k = 4 + int( 9 ); for ( let i = 0; i < k; i ++ ) { const id = 'o' + next ++; ids.o.push( id ); ids.mesh.push( id ); ids.tmesh.push( id ); ids.leaf.push( id ); ops.push( { op: 'obj', id, kind: 'mesh', geo: ids.geo[ int( 2 ) ], mat, parent: coin( 0.8 ) ? 's0' : one( 'o' ), p: vec( 3 ), s: coin( 0.15 ) ? size() : undefined, cast: coin( 0.85 ) } ); } }

	if ( draws ) {

		for ( let i = 0; i < 1 + int( 3 ); i ++ ) ops.push( newMat( pick( [ 'basic', 'lambert', 'phong', 'phong', 'normal', 'standard', 'standard', 'shader', 'raw' ] ) ) );
		for ( let i = 0, k = 8 + int( 16 ); i < k; i ++ ) { const id = 'o' + next ++; ids.o.push( id ); ids.mesh.push( id ); ids.tmesh.push( id ); ids.leaf.push( id ); ops.push( { op: 'obj', id, kind: 'mesh', geo: pick( ids.geo ), mat: [ pick( ids.mat ) ], parent: 's0', p: vec( 3 ), s: coin( 0.1 ) ? size() : undefined, cast: coin( 0.6 ) } ); }

	}

	// ---- one action
	const READS = [ 'matrix', 'matrixWorld', 'matrixWorld', 'position', 'quaternion', 'scale', 'rotation', 'layers', 'modelViewMatrix', 'normalMatrix', 'geometry.boundingSphere', 'boundingSphere', 'visible', 'material.opacity', 'parent.matrixWorld' ];
	const unattached = () => queue.length === 0 ? one( 'o' ) : pick( queue );
	const any = () => one( coin( 0.8 ) ? 'o' : coin() ? 'cam' : 'scene' );

	const A = [ // [ weight, make ]
		[ 10, () => ( { op: 'read', on: any(), what: pick( READS ), keep: coin( 0.6 ) ? keep ++ : undefined } ) ],
		[ 8, () => keep === 0 ? null : { op: 'poke', ref: int( keep ), k: int( 9 ), v: vec( 3 ) } ],
		[ 2, () => keep === 0 ? null : { op: 'peek', ref: int( keep ) } ],
		[ 3, () => ( { op: 'ask', on: any(), what: pick( [ 'pos', 'l2w', 'w2l', 'dir', 'scale' ] ), v: vec() } ) ],
		[ 10, () => ( { op: 'move', on: any(), v: vec( 3 ) } ) ],
		[ 3, () => ( { op: 'turn', on: any(), v: vec( 3 ) } ) ],
		[ 3, () => ( { op: 'size', on: any(), v: size() } ) ],
		[ 6, () => ( { op: 'euler', on: coin( 0.3 ) ? unattached() : coin( 0.3 ) && one( 'turned' ) || any(), how: pick( [ 'axis', 'axis', 'order', 'reorder', 'quat', 'qy', 'mul', 'slerp', 'copy', 'fromq', 'frome', 'rot', 'flat', 'rcb', 'qcb' ] ), k: int( 6 ), v: vec( 1.5 ), see: coin( 0.4 ), ref: keep > 0 && coin( 0.2 ) ? int( keep ) : undefined } ) ],
		[ 1, () => ( { op: 'own', on: any(), prop: pick( [ 'position', 'quaternion', 'scale' ] ), v: vec( 2 ), to: coin() ? one( 'o' ) : undefined, keep: coin() ? keep ++ : undefined } ) ],
		[ 3, () => ( { op: 'compose', on: unattached() } ) ],
		[ 3, () => ( { op: 'move', on: unattached(), v: vec( 3 ) } ) ],
		[ 4, () => { const child = unattached(); return child === null ? null : { op: 'add', on: coin() ? 's0' : one( 'o' ), child }; } ],
		[ 3, () => ( { op: 'flag', on: any(), prop: pick( [ 'matrixAutoUpdate', 'matrixWorldAutoUpdate' ] ), v: coin( 0.35 ) } ) ],
		[ 1, () => ( { op: 'flag', on: any(), prop: 'matrixWorldNeedsUpdate', v: coin( 0.8 ) } ) ],
		[ 8, () => ( { op: 'flag', on: coin( 0.7 ) ? drawn() : one( 'o' ), ...pick( [ { prop: 'visible', v: coin( 0.4 ) }, { prop: 'renderOrder', v: int( 5 ) - 2 }, { prop: 'frustumCulled', v: coin() }, { prop: 'castShadow', v: coin() }, { prop: 'receiveShadow', v: coin() } ] ) } ) ],
		[ 3, () => ( { op: 'flag', on: drawn(), prop: 'renderOrder', v: int( 5 ) - 2 } ) ],
		[ 3, () => ( { op: 'mask', on: any(), v: int( 4 ) } ) ],
		[ 1, () => ( { op: 'layers', on: any(), v: int( 4 ) } ) ],
		[ 2, () => ( { op: 'pivot', on: one( 'o' ), v: coin( 0.3 ) ? null : vec( 1 ) } ) ],
		[ 4, () => ( { op: 'setmatrix', on: any(), prop: pick( [ 'matrix', 'matrixWorld' ] ), v: vec( 3 ), needs: coin( 0.3 ) } ) ],
		[ 3, () => ( { op: 'newmatrix', on: any(), prop: pick( [ 'matrix', 'matrixWorld' ] ), v: vec( 3 ), keep: coin() ? keep ++ : undefined } ) ],
		[ 1, () => ( { op: 'alias', on: one( 'o' ), to: one( 'o' ) } ) ],
		[ 2, () => ( { op: 'compose', on: any() } ) ],
		[ 3, () => ( { op: 'update', on: any(), force: coin( 0.3 ) } ) ],
		[ 3, () => ( { op: 'updatew', on: any(), up: coin(), down: coin() } ) ],
		[ 1, () => ( { op: 'applym', on: one( 'o' ), v: vec( 2 ) } ) ],
		[ 1, () => ( { op: 'look', on: any(), v: vec() } ) ],

		[ 5, () => ( { op: coin( 0.8 ) ? 'add' : 'attach', on: coin( 0.4 ) ? pick( ids.scene ) : one( 'o' ), child: one( 'o' ) } ) ],
		[ 4, () => ( { op: 'remove', on: one( 'o' ) } ) ],
		[ 1, () => ( { op: 'clear', on: one( 'o' ) } ) ],
		[ 1, () => ( { op: 'reorder', on: pick( ids.scene ) } ) ],
		[ 2, () => { const on = drawn() || one( 'o' ), id = 'o' + next ++; ids.o.push( id ); return { op: 'clone', on, id, deep: coin(), parent: coin() ? pick( ids.scene ) : one( 'o' ) }; } ],
		[ 1, () => ( { op: 'copy', on: one( 'mesh' ), from: one( 'mesh' ) } ) ],
		[ 3, null ], // a new object, below

		[ 3, () => ( { op: 'setgeo', on: one( 'tmesh' ), geo: one( 'geo' ) } ) ],
		[ 2, () => ( { op: 'newattr', on: one( 'geo' ), v: [ r3( 0.5 + rng() ) ] } ) ],
		[ 2, () => ( { op: 'pokeattr', on: one( 'geo' ), attr: pick( [ 'position', 'position', 'normal', 'uv' ] ), k: int( 24 ), v: vec( 2 ), range: coin( 0.3 ), quiet: coin( 0.25 ) } ) ],
		[ 1, () => ( { op: 'delattr', on: one( 'geo' ), attr: pick( [ 'normal', 'uv' ] ) } ) ],
		[ 1, () => ( { op: 'color', on: one( 'geo' ) } ) ],
		[ 2, () => ( { op: 'index', on: one( 'geo' ), how: pick( [ 'null', 'new', 'poke' ] ), k: int( 30 ) } ) ],
		[ 3, () => ( { op: 'range', on: one( 'geo' ), a: 3 * int( 5 ), n: 3 * int( 8 ) } ) ],
		[ 2, () => ( { op: 'group', on: one( 'geo' ), a: 3 * int( 4 ), n: 3 * int( 6 ), m: int( 2 ) } ) ],
		[ 4, () => ( { op: 'sphere', on: one( 'geo' ), how: pick( [ 'null', 'new', 'compute', 'radius' ] ), v: vec( 5 ), r: r3( rng() * 3 ) } ) ],
		[ 1, () => ( { op: 'box', on: one( 'geo' ) } ) ],
		[ 1, () => ( { op: 'gmove', on: one( 'geo' ), how: pick( [ 'scale', 'move' ] ), v: vec( 1.5 ) } ) ],
		[ 1, () => ( { op: 'normals', on: one( 'geo' ) } ) ],
		[ 1, () => ( { op: 'morphs', on: one( 'geo' ), how: pick( [ 'del', 'rel', 'poke' ] ), v: vec( 2 ) } ) ],
		[ 1, () => ( { op: 'influence', on: one( 'mesh' ), how: pick( [ 'update', 'set', 'set' ] ), k: int( 2 ), v: [ r3( rng() ) ] } ) ],
		[ 3, () => ( { op: 'dispose', on: one( coin() ? 'geo' : coin( 0.8 ) ? 'mat' : 'leaf' ) } ) ],

		[ 4, () => ( { op: 'setmat', on: one( 'tmesh' ), mat: coin( 0.8 ) ? [ one( 'mat' ) ] : [ one( 'mat' ), one( 'mat' ) ] } ) ],
		[ 1, () => ( { op: 'matslot', on: one( 'mesh' ), mat: [ one( 'mat' ) ], k: int( 2 ) } ) ],
		[ 6, () => ( { op: 'matprop', on: one( 'mat' ), ...pick( [ { prop: 'visible', v: coin() }, { prop: 'transparent', v: coin() }, { prop: 'opacity', v: r3( rng() ) }, { prop: 'side', v: int( 3 ) }, { prop: 'wireframe', v: coin() }, { prop: 'depthWrite', v: coin() }, { prop: 'transmission', v: coin() ? 0.5 : 0 }, { prop: 'vertexColors', v: coin() }, { prop: 'flatShading', v: coin() }, { prop: 'alphaTest', v: coin() ? 0.5 : 0 }, { prop: 'polygonOffset', v: coin() } ] ), needs: coin( 0.4 ) } ) ],
		[ 2, () => ( { op: 'colorset', on: one( 'mat' ), v: [ r3( rng() ), r3( rng() ), 0 ] } ) ],
		[ 2, () => coin( 0.7 ) ? { op: 'clip', on: one( 'mat' ), which: 'clippingPlanes', n: int( 3 ), v: vec( 2 ), sh: coin() } : { op: 'clip', on: 'renderer', which: 'clippingPlanes', n: int( 3 ), v: vec( 2 ) } ],
		[ 1, () => ( { op: 'clipon', on: 'renderer', v: coin( 0.7 ) } ) ],
		[ 2, () => ( { op: 'depthmat', on: drawn(), how: pick( [ 'depth', 'dist', 'null' ] ) } ) ],
		[ 1, () => ( { op: 'override', on: pick( ids.scene ), mat: coin() ? null : one( 'mat' ) } ) ],
		[ 1, () => ( { op: 'background', on: pick( ids.scene ), v: coin() ? null : int( 0xffffff ) } ) ],
		[ 1, () => ( { op: 'fog', on: pick( ids.scene ), v: coin() ? null : 20 } ) ],

		[ 4, () => ( { op: 'inst', on: one( 'inst' ), how: pick( [ 'set', 'set', 'count', 'color', 'sphere', 'nosphere', 'array', 'get' ] ), k: int( 12 ), v: vec( 3 ), needs: coin( 0.7 ) } ) ],
		[ 5, () => ( { op: 'batch', on: one( 'batch' ), how: pick( [ 'set', 'set', 'visible', 'add', 'del', 'geo', 'color', 'sort', 'cull', 'usersort', 'sphere', 'nosphere', 'optimize', 'get', 'newgeo', 'setgeo', 'setgeo', 'delgeo', 'extent' ] ), k: int( 12 ), v: vec( 3 ), needs: coin() } ) ],
		[ pose ? 60 : 4, () => ( { op: 'skel', on: one( 'skin' ), how: pose && coin( 0.7 ) ? 'pose' : pick( [ 'pose', 'inverses', 'update', 'rebind', 'new', 'mode', 'sphere', 'nosphere', 'inverse', 'bone' ] ), k: int( 3 ), v: vec( 2 ), to: one( 'o' ) } ) ],
		[ 3, () => ( { op: 'lod', on: one( 'lod' ), how: pick( [ 'auto', 'update', 'dist', 'level', 'del' ] ), k: int( 3 ), v: vec( 3 ), needs: coin(), cam: pick( ids.cam ), child: one( 'mesh' ) } ) ],
		[ 1, () => ( { op: 'shadow', on: 'renderer', how: pick( [ 'auto', 'needs', 'enabled', 'type' ] ), v: coin( 0.6 ) } ) ],
		[ 1, () => ( { op: 'lightshadow', on: one( 'shadow' ), how: pick( [ 'auto', 'needs', 'bias', 'far' ] ), v: coin() } ) ],

		[ 4, () => {

			const id = 'x' + next ++, on = coin() ? 's0' : one( 'o' ), sets = [ [] ];
			if ( coin( 0.3 ) ) sets.push( [] ); // a second action
			for ( const tracks of sets ) for ( let i = 0; i < 1 + int( 3 ); i ++ ) { const path = pick( [ 'position', 'position', 'quaternion', 'scale', 'visible', 'material.opacity', 'morphTargetInfluences' ] ); tracks.push( { node: ( path[ 0 ] === 'm' ? one( 'mesh' ) : one( 'o' ) ) || 's0', path, smooth: coin( 0.2 ) } ); if ( path === 'quaternion' && tracks[ tracks.length - 1 ].node !== 's0' ) ids.turned.push( tracks[ tracks.length - 1 ].node ); }
			ids.mixer.push( id ); ids.action.push( id + 'a' ); if ( sets.length > 1 ) ids.action.push( id + 'b' );
			return { op: 'mixer', on, id, tracks: sets[ 0 ], second: sets[ 1 ], v: vec( 2 ), once: coin( 0.3 ), play: coin( 0.8 ), halt: coin( 0.15 ) };

		} ],
		[ 6, () => ( { op: 'mix', on: one( 'mixer' ), dt: pick( [ 0, 0.1, 0.3, 0.7 ] ) } ) ],
		[ 3, () => ( { op: 'act', on: one( 'action' ), how: pick( [ 'play', 'play', 'stop', 'pause', 'weight', 'time', 'scale', 'fade', 'reset', 'additive', 'stopall', 'uncache' ] ), v: vec( 2 ) } ) ]
	];
	const D = [
		[ 10, () => ( { op: 'attr', on: one( 'geo' ), from: one( 'geo' ), attr: pick( [ 'position', 'position', 'normal', 'uv', 'color', 'uv1', 'extra' ] ), how: pick( [ 'share', 'share', 'shareindex', 'out', 'out', 'back', 'back', 'iout', 'iout', 'iback', 'iback', 'iarray', 'array', 'dict', 'named', 'grow', 'inter', 'inter', 'data', 'databack', 'poke' ] ), k: int( 40 ), v: coin( 0.7 ) } ) ],
		[ 2, () => { const on = one( 'geo' ), attr = pick( [ 'position', 'normal', 'uv' ] ); ids.inter.push( { on, attr } ); return { op: 'attr', on, attr, how: 'inter' }; } ],
		[ 3, () => ( { op: 'attr', ...( ids.inter.length > 0 ? pick( ids.inter ) : { on: null } ), how: pick( [ 'data', 'data', 'databack', 'poke' ] ), k: int( 40 ), v: coin( 0.7 ) } ) ],
		[ 2, () => ( { op: 'attr', on: one( 'geo' ), attr: pick( [ 'normal', 'extra' ] ), how: 'named', k: 3, v: false } ) ],
		[ 4, () => ( { op: 'prog', on: one( 'mat' ), how: pick( [ 'define', 'undefine', 'compile' ] ), k: int( 6 ) } ) ],
		[ 3, () => ( { op: 'setmat', on: one( 'tmesh' ), mat: [ one( 'mat' ) ] } ) ],
		[ 3, () => ( { op: 'setgeo', on: one( 'tmesh' ), geo: one( 'geo' ) } ) ],
		[ 2, () => ( { op: 'index', on: one( 'geo' ), how: pick( [ 'null', 'new', 'poke' ] ), k: int( 30 ) } ) ],
		[ 3, () => ( { op: 'dispose', on: one( coin( 0.7 ) ? 'geo' : 'mat' ) } ) ],
		[ 1, () => ( { op: 'matprop', on: one( 'mat' ), prop: 'wireframe', v: coin() } ) ],
		[ 3, () => ( { op: 'ctx', on: by() || 'renderer', how: pick( [ 'lose', 'restore', 'restore', 'renew' ] ) } ) ]
	];
	// what a switch of materials has to upload: values written into a material, the light, fog and output it is drawn with
	const V = [
		[ 8, () => ( { op: 'matval', on: one( 'mat' ), key: pick( [ 'color', 'color', 'emissive', 'specular' ] ), how: pick( [ 'r', 'r', 'r', 'new', 'null', 'back', 'getter' ] ), v: r3( rng() ) } ) ],
		[ 8, () => ( { op: 'matprop', on: one( 'mat' ), ...pick( [ { prop: 'opacity', v: r3( rng() ) }, { prop: 'emissiveIntensity', v: r3( rng() * 2 ) }, { prop: 'roughness', v: r3( rng() ) }, { prop: 'metalness', v: r3( rng() ) }, { prop: 'shininess', v: int( 60 ) }, { prop: 'alphaTest', v: coin() ? 0.5 : 0.25 }, { prop: 'alphaTest', v: 0 }, { prop: 'fog', v: coin() }, { prop: 'toneMapped', v: coin() }, { prop: 'depthTest', v: coin() }, { prop: 'depthFunc', v: int( 8 ) }, { prop: 'colorWrite', v: coin() }, { prop: 'premultipliedAlpha', v: coin() }, { prop: 'blending', v: int( 5 ) }, { prop: 'side', v: int( 3 ) }, { prop: 'stencilWrite', v: coin() }, { prop: 'flatShading', v: coin() }, { prop: 'uniformsNeedUpdate', v: true } ] ), needs: coin( 0.2 ) } ) ],
		[ 2, () => ( { op: 'matmap', on: one( 'mat' ), v: coin(), needs: coin( 0.8 ) } ) ],
		[ 4, () => ( { op: 'output', on: by() || 'renderer', ...pick( [ { prop: 'toneMapping', v: int( 5 ) }, { prop: 'toneMappingExposure', v: r3( rng() * 2 ) }, { prop: 'outputColorSpace', v: coin() ? 'srgb' : 'srgb-linear' } ] ) } ) ],
		[ 5, () => ( { op: 'fogset', on: pick( ids.scene ), how: pick( [ 'color', 'near', 'far', 'density', 'exp', 'lin', 'none', 'out', 'back' ] ), v: r3( rng() ) } ) ],
		[ 5, () => ( { op: 'light', on: one( 'light' ), how: pick( [ 'color', 'intensity', 'visible', 'cast', 'out', 'in' ] ), v: r3( rng() ) } ) ],
		[ 1, () => ( { op: 'matcopy', on: one( 'mat' ), from: one( 'mat' ) } ) ],
		[ 2, () => ( { op: 'setmat', on: one( 'tmesh' ), mat: [ one( 'mat' ) ] } ) ]
	];
	const total = A.reduce( ( s, a ) => s + a[ 0 ], 0 );

	function action( into ) {

		if ( draws && coin( 0.6 ) ) {

			const L = coin() ? D : V;
			let x = rng() * L.reduce( ( s, a ) => s + a[ 0 ], 0 ), k = 0;
			while ( ( x -= L[ k ][ 0 ] ) > 0 ) k ++;
			const op = L[ k ][ 1 ]();
			if ( op.on !== null && ! ( op.mat && op.mat.includes( null ) ) ) into.push( op );
			return;

		}

		for ( let tries = 0; tries < 20; tries ++ ) {

			let x = rng() * total, k = 0;
			while ( ( x -= A[ k ][ 0 ] ) > 0 ) k ++;
			if ( A[ k ][ 1 ] === null ) { newObject( into ); return; }
			const op = A[ k ][ 1 ]();
			if ( op === null || op.on === null || ( op.mat && op.mat.includes?.( null ) ) ) continue;
			into.push( op ); return;

		}

	}

	const render = ( rt = coin( 0.1 ) ) => ( { op: 'render', on: coin( 0.8 ) ? 's0' : 's1', cam: coin( 0.75 ) ? 'c0' : 'c1', rt: rt ? 1 : undefined, by: by() } );
	const ray = () => { const v = [ val( 3 ), val( 3 ), 12 ], to = vec( 2 ); return { op: 'ray', on: coin( 0.8 ) ? 's0' : one( 'o' ), v, d: [ r3( to[ 0 ] - v[ 0 ] ), r3( to[ 1 ] - v[ 1 ] + 0.0137 ), r3( to[ 2 ] - v[ 2 ] ) ], cam: 'c0', mask: coin( 0.85 ) ? 1 : 3 }; };

	function body( depth ) {

		const b = [], k = 1 + int( 3 );
		for ( let i = 0; i < k; i ++ ) { if ( depth < 2 && coin( 0.06 ) ) b.push( hookOp( depth + 1 ) ); else if ( coin( 0.05 ) ) b.push( coin() ? render( true ) : ray() ); else action( b ); }
		return b.filter( Boolean );

	}

	function hookOp( depth ) {

		const h = { op: 'hook', nth: coin( 0.6 ) ? 1 : 1 + int( 5 ), when: coin() ? 'pre' : 'post' };
		const where = draws && coin( 0.4 ) ? pick( [ 0.72, 0.74, 0.78, 0.78 ] ) : rng(); // materials and geometries
		if ( where < 0.45 ) { h.on = drawn() || one( 'o' ); h.point = pick( DRAW_HOOKS ); if ( ! ids.leaf.includes( h.on ) ) h.point = pick( OBJECT_HOOKS ); }
		else if ( where < 0.65 ) { h.on = any(); h.point = pick( OBJECT_HOOKS ); }
		else if ( where < 0.7 ) { h.on = pick( ids.scene ); h.point = pick( [ 'onBeforeRender', 'onAfterRender' ] ); }
		else if ( where < 0.75 ) { h.on = one( 'mat' ); h.point = pick( [ 'onBeforeRender', 'onBeforeRender', 'onBeforeCompile', 'customProgramCacheKey', 'texture', 'dispose' ] ); }
		else if ( where < 0.81 ) { h.on = one( 'geo' ); h.point = pick( [ 'upload', 'upload', 'indexupload', 'computeBoundingSphere', 'dispose' ] ); }
		else if ( where < 0.84 ) { h.on = 'renderer'; h.point = pick( [ 'shadowMap', 'shadowMap', 'shadowMap', 'sort', 'renderBufferDirect' ] ); }
		else if ( where < 0.87 ) { h.on = one( 'o' ); h.point = pick( [ 'added', 'removed', 'childadded', 'childremoved' ] ); }
		else if ( where < 0.94 ) { h.on = one( coin() ? 'action' : 'mixer' ); if ( h.on !== null ) h.point = /[ab]$/.test( h.on ) ? pick( [ 'interpolant', 'binding', 'mixerApply', '_update' ] ) : pick( [ 'loop', 'finished', 'update' ] ); h.k = int( 3 ); }
		else if ( where < 0.96 ) { h.on = one( 'skel' ) || one( 'skin' ); h.point = 'update'; if ( h.on !== null && ! h.on.endsWith( 'k' ) ) h.point = 'computeBoundingSphere'; }
		else if ( where < 0.975 ) { h.on = one( 'lod' ); h.point = 'update'; }
		else if ( where < 0.985 ) { h.on = one( 'shadow' ); h.point = pick( [ 'updateMatrices' ] ); }
		else { h.op = 'classhook'; h.cls = pick( [ 'Mesh', 'Object3D', 'Group', 'InstancedMesh' ] ); h.point = pick( h.cls === 'Group' || h.cls === 'Object3D' ? OBJECT_HOOKS : [ ...OBJECT_HOOKS, 'raycast', 'intersectsFrustum', 'onBeforeRender' ] ); }
		if ( h.on === null || h.point === undefined ) return null;
		h.body = coin( 0.15 ) ? [] : body( depth );
		// what overrides of these are for: writing the object's own matrices, or those of something below or beside it
		if ( OBJECT_HOOKS.includes( h.point ) && h.op === 'hook' && coin( 0.4 ) ) h.body.push( { op: 'setmatrix', on: coin( 0.6 ) ? h.on : one( 'o' ), prop: coin( 0.7 ) ? 'matrixWorld' : 'matrix', v: vec( 3 ), needs: coin( 0.3 ) } );
		return h;

	}

	// ---- the frames
	// one program in four: almost nothing happens, and what does happens to one object, a render at a time. A change that
	// goes unnoticed because the frame before it was quiet is only seen where nothing else makes the tree look again.
	const still = coin( 0.25 ), X = still ? one( 'mesh' ) || one( 'o' ) : null;
	if ( still ) for ( let f = 0, held = - 1; f < 9; f ++ ) {

		const w = pick( [ 'matrix', 'matrix', 'matrixWorld' ] );
		const op = coin( 0.25 ) ? null : pick( [
			() => { held = keep ++; return { op: 'read', on: X, what: w, keep: held }; },
			() => held < 0 ? null : { op: 'poke', ref: held, k: int( 9 ), v: vec( 3 ) }, () => held < 0 ? null : { op: 'poke', ref: held, k: int( 9 ), v: vec( 3 ) },
			() => ( { op: 'flag', on: X, prop: 'matrixAutoUpdate', v: coin() } ), () => ( { op: 'flag', on: X, prop: 'matrixAutoUpdate', v: coin() } ), () => ( { op: 'flag', on: X, prop: 'matrixWorldAutoUpdate', v: coin() } ),
			() => ( { op: 'flag', on: X, prop: 'matrixWorldNeedsUpdate', v: true } ),
			() => ( { op: 'move', on: X, v: vec( 3 ) } ), () => ( { op: 'move', on: X, v: vec( 3 ) } ), () => ( { op: 'setmatrix', on: X, prop: w, v: vec( 3 ), needs: coin( 0.3 ) } ),
			() => { const l = []; action( l ); return l[ 0 ]; }
		] )();
		if ( op ) ops.push( op );
		ops.push( render( false ) );

	}

	// and half of those about drawing: the same view again and again, one change before each frame
	const steady = ! still && draws && coin();
	if ( steady ) {

		const view = render( false ), again = () => ops.push( { ...view, on: 's0', cam: 'c0' }, { op: 'rest' } );
		again(); again();
		for ( let f = 0; f < 10; f ++ ) { const l = []; if ( coin( 0.12 ) ) { const h = hookOp( 0 ); if ( h ) l.push( h ); } else action( l ); ops.push( ...l ); again(); if ( coin( 0.3 ) ) again(); }

	}

	const frames = still || steady ? 0 : 3 + int( 4 );
	for ( let f = 0; f < frames; f ++ ) {

		const k = int( 4 );
		for ( let i = 0; i < k; i ++ ) { if ( coin( 0.35 ) ) { const h = hookOp( 0 ); if ( h ) ops.push( h ); } else action( ops ); if ( coin( 0.15 ) ) ops.push( { op: 'rest' } ); }
		if ( ids.mixer.length > 0 && coin( 0.6 ) ) ops.push( { op: 'mix', on: one( 'mixer' ), dt: 0.2 } );
		if ( coin( 0.15 ) ) ops.push( { op: 'update', on: 's0', force: undefined } );
		if ( coin( 0.25 ) ) ops.push( ray() );
		ops.push( render() );
		if ( coin( 0.7 ) ) ops.push( { op: 'rest' } );
		if ( coin( 0.25 ) ) { if ( coin( 0.6 ) ) action( ops ); ops.push( render() ); }
		if ( coin( 0.2 ) ) ops.push( ray() );

	}

	ops.push( { op: 'dump' } );
	if ( coin( 0.5 ) ) { action( ops ); ops.push( render(), { op: 'dump' } ); }
	return { seed, cfg, ops };

}

/** Cuts a failing program down: fails( program ) -> truthy while it still shows the same kind of difference. */
export function shrink( program, fails, budget = 4000 ) {

	let best = program;
	const lists = p => { const out = [], walk = ( ops, path ) => { out.push( path ); ops.forEach( ( o, i ) => { if ( o.body ) walk( o.body, [ ...path, i ] ); } ); }; walk( p.ops, [] ); return out; };
	const at = ( p, path ) => path.reduce( ( ops, i ) => ops[ i ]?.body || [], p.ops ); // [] : an earlier cut took it
	const attempt = edit => { if ( budget -- <= 0 ) return false; const p = JSON.parse( JSON.stringify( best ) ); edit( p ); if ( ! fails( p ) ) return false; best = p; return true; };

	for ( let round = 0; round < 6; round ++ ) {

		const before = JSON.stringify( best ).length;
		for ( const path of lists( best ).sort( ( a, b ) => a.length - b.length ) ) {

			let ops = at( best, path );
			for ( let len = Math.max( 1, ops.length >> 1 ); len >= 1; len >>= 1 ) for ( let i = ops.length - len; i >= 0; i -= len ) { if ( attempt( p => { at( p, path ).splice( i, len ); } ) ) { ops = at( best, path ); i = Math.min( i, ops.length ); } }

		}

		// simpler ops: no transforms, no flags, plain kinds, a hook that fires at once
		for ( const path of lists( best ) ) {

			let ops = at( best, path );
			for ( let i = 0; i < ops.length; i ++ ) for ( const [ k, v ] of [ [ 'p' ], [ 'r' ], [ 's' ], [ 'sub' ], [ 'cast' ], [ 'side', 0 ], [ 'transparent', false ], [ 'map', false ], [ 'keep' ], [ 'rt' ], [ 'nth', 1 ], [ 'parent', 's0' ], [ 'type', 'basic' ], [ 'shape', 'box' ], [ 'kind', 'object' ], [ 'kind', 'mesh' ], [ 'force', false ], [ 'needs', false ] ] ) if ( ops[ i ][ k ] !== undefined && ops[ i ][ k ] !== v && ! ( k === 'type' && [ 'line', 'points', 'sprite' ].includes( ops[ i ][ k ] ) ) && ! ( k === 'kind' && [ 'scene', 'camera' ].includes( ops[ i ][ k ] ) ) ) { attempt( p => { const o = at( p, path )[ i ]; if ( v === undefined ) delete o[ k ]; else o[ k ] = v; } ); ops = at( best, path ); }

		}

		for ( const [ k, v ] of [ [ 'shadows', 0 ], [ 'sort', true ], [ 'clip', false ], [ 'decline', true ] ] ) if ( best.cfg[ k ] !== v ) attempt( p => { p.cfg[ k ] = v; } );
		if ( JSON.stringify( best ).length === before ) break;

	}

	return best;

}

export const print = p => 'cfg ' + JSON.stringify( p.cfg ) + '\n' + ( function f( ops, ind ) { return ops.map( o => { const { body, ...r } = o; return ind + JSON.stringify( r ).replace( /"(\w+)":/g, '$1: ' ).replace( /,(?=\w+: )/g, ', ' ) + ( body ? '\n' + f( body, ind + '    ' ) : '' ); } ).join( '\n' ); } )( p.ops, '  ' );
