// One more post-pass for the first-touch programs, as own.mjs and ports.mjs:
//   --news   what r188 brought or changed where 3rs has an organ: LODs in transition, getVertexAttribute, what updateWorldMatrix
//            returns, endings and loops of actions, several roots and clips in one mixer, relative morphs, half floats, an index
//            shorter than its groups, bones with class fields put into a skeleton, toJSON, default flags, pixel ratio and viewport
import { rngOf } from './program.mjs';
import { fields } from './own.mjs';

const tools = ( p, salt ) => { const rng = rngOf( p.seed ^ salt ); return { int: n => Math.floor( rng() * n ), coin: ( q = 0.5 ) => rng() < q, pick: a => a[ Math.floor( rng() * a.length ) ], num: s => Math.round( ( rng() - 0.5 ) * 2000 * s ) / 1000 }; };
const PATHS = [ 'position', 'position', 'quaternion', 'scale', 'rotation[x]', 'position[y]', 'visible', 'morphTargetInfluences', 'morphTargetInfluences[1]', 'morphTargetInfluences[7]', 'material.opacity', 'material.color', 'position[w]', 'userData.x', 'constructor', 'position.__proto__', 'quaternion[w]' ];

export function addNews( p ) {

	const { int, coin, pick, num } = tools( p, 0x188188 );
	const first = p.ops.findIndex( o => o.op === 'render' );
	if ( first < 0 ) return p;
	const of = f => p.ops.filter( f ).map( o => o.id ), kind = ( ...k ) => of( o => o.op === 'obj' && k.includes( o.kind ) );
	const v = ( s = 2 ) => [ num( s ), num( s ), num( s ) ], mats = of( o => o.op === 'mat' && ! [ 'line', 'points', 'sprite' ].includes( o.type ) );
	const geos = of( o => o.op === 'geo' ), lods = kind( 'lod' ), skins = kind( 'skinned' ), batches = kind( 'batched' ), insts = kind( 'instanced' ), meshes = kind( 'mesh', 'skinned' ), mixers = of( o => o.op === 'mixer' ), actions = mixers.flatMap( m => [ m + 'a', m + 'b' ] );
	const objs = of( o => o.op === 'obj' && ! /scene|camera|ortho/.test( o.kind ) );
	let next = 0;

	// a mesh given a geometry with morph targets and no influences stops every frame after it
	( function f( ops ) { for ( const o of ops ) { if ( o.op === 'setgeo' && coin( 0.95 ) ) o.um = true; if ( o.body ) f( o.body ); } } )( p.ops );

	// things for the new code to work on, before the first frame
	const made = [], obj = o => { made.push( o ); objs.push( o.id ); return o.id; }, home = () => coin( 0.7 ) ? 's0' : pick( kind( 'object', 'group' ).concat( 's0' ) );
	if ( coin( 0.6 ) ) {

		const lod = obj( { op: 'obj', id: 'nl', kind: 'lod', parent: home(), p: v() } ); lods.push( lod, lod );
		for ( let i = 0; i < 2 + int( 2 ); i ++ ) meshes.push( obj( { op: 'obj', id: 'nl' + i, kind: 'mesh', geo: pick( geos ), mat: [ pick( mats ) ], parent: lod, d: 4 * i, hy: coin( 0.7 ) ? pick( [ 0.2, 0.5, 1, 1.5 ] ) : undefined, cast: coin() } ) );
		if ( coin( 0.7 ) ) made.push( { op: 'lodx', on: lod, how: 'transition', v: true } );

	}

	if ( coin( 0.5 ) ) { made.push( { op: 'geo', id: 'ngm', shape: 'morphall', rel: coin( 0.7 ), v: v( 3 ) } ); geos.push( 'ngm', 'ngm' ); for ( let i = 0; i < 2; i ++ ) meshes.push( obj( { op: 'obj', id: 'nm' + i, kind: 'mesh', geo: 'ngm', mat: [ pick( mats ) ], parent: home(), p: v(), cast: coin() } ) ); if ( coin( 0.4 ) ) insts.push( obj( { op: 'obj', id: 'ni', kind: 'instanced', geo: 'ngm', mat: [ pick( mats ) ], parent: 's0', v: [ ...v(), ...v() ] } ) ), made.push( { op: 'instmorph', on: 'ni', of: 'nm0', k: 0, all: true } ); } // ( an InstancedMesh has no influences of its own )
	if ( coin( 0.4 ) ) { made.push( { op: 'geo', id: 'ngk', shape: 'skin', morph: coin( 0.4 ) } ); const id = obj( { op: 'obj', id: 'nk', kind: 'skinned', geo: 'ngk', mat: [ pick( mats ) ], parent: home(), p: v(), cast: coin() } ); skins.push( id ); meshes.push( id, id ); }
	if ( coin( 0.25 ) ) batches.push( obj( { op: 'obj', id: 'nb', kind: 'batched', mat: [ pick( mats ) ], parent: 's0', v: [ ...v(), ...v() ] } ) );
	if ( objs.length === 0 || meshes.length === 0 ) return p;
	const mixer = () => { const id = 'nx' + next ++, track = () => { const path = pick( PATHS ); return { node: path[ 0 ] === 'm' ? pick( meshes ) : pick( objs ), path, smooth: coin( 0.6 ) }; }; mixers.push( id ); actions.push( id + 'a', id + 'b' ); return { op: 'mixer', on: 's0', id, tracks: Array.from( { length: 1 + int( 3 ) }, track ), second: Array.from( { length: 1 + int( 2 ) }, track ), v: v(), once: false, play: true }; };
	if ( coin( 0.5 ) ) made.push( mixer() );
	p.ops.splice( first, 0, ...made );

	const attr = () => pick( [ 'position', 'position', 'normal', 'uv', 'uv1', 'tangent' ] ), some = ( l, f ) => l.length === 0 ? null : f( pick( l ) );
	const ray = on => ( { op: 'ray', on, v: [ num( 1 ), num( 1 ), 12 ], d: [ num( 0.7 ), num( 0.7 ), - 11.3 ], cam: 'c0', mask: 1, wide: 0.1 + int( 4 ) / 2 } );
	const OPS = [
		[ 8, () => some( lods, on => ( { op: 'lodx', on, ...pick( [ { how: 'transition', v: coin( 0.05 ) ? 1 : coin( 0.7 ) }, { how: 'hyst', h: pick( [ 0, 0.3, 0.6, 1, 1.7 ] ), k: int( 3 ) }, { how: 'near', h: 0.7 + int( 9 ) / 10, k: 1 + int( 2 ), cam: 'c0' }, { how: 'near', h: 1.1 + int( 4 ) / 10, k: 1, cam: 'c0' }, { how: 'see' }, { how: 'zoom', cam: 'c0', h: pick( [ 0.5, 1, 1.5, 2 ] ) }, { how: 'swap', k: int( 3 ), to: pick( meshes ) } ] ) } ) ) ],
		[ 4, () => ( { op: 'vertex', on: pick( meshes ), attr: attr(), k: int( 40 ) } ) ],
		[ 4, () => { const m = pick( [ 'getVertexAttribute', 'getVertexAttribute', 'getVertexPosition', ...( skins.length > 0 ? [ 'applyBoneTransform' ] : [] ) ] ); return { op: 'mine', on: pick( m[ 0 ] === 'a' || coin( 0.2 ) && skins.length > 0 ? skins : meshes ), m, how: pick( [ 'move', 'move', 'other', 'same' ] ), cls: coin( 0.2 ) ? pick( [ true, 'Mesh', 'Mesh' ] ) : false }; } ],
		[ 4, () => ( { op: 'mine', on: pick( objs ), m: 'updateWorldMatrix', how: pick( [ 'true', 'false', 'none', 'old', 'write', 'skip', 'same' ] ), v: v(), cls: coin( 0.08 ) } ) ],
		[ 2, () => ( { op: 'hook', on: pick( meshes ), point: pick( [ 'getVertexAttribute', 'getVertexAttribute', 'getVertexPosition' ] ), nth: 1 + int( 8 ), when: coin() ? 'pre' : 'post', body: [ one() ].filter( o => o && o.op !== 'render' && ! o.body ) } ) ],
		[ 5, () => ( { op: 'uwm', on: pick( objs ), up: coin(), down: coin(), force: pick( [ undefined, undefined, undefined, true, true, false, false, 1 ] ) } ) ],
		[ 8, () => some( actions, on => ( { op: 'loop', on, mode: pick( [ 'LoopOnce', 'LoopRepeat', 'LoopRepeat', 'LoopPingPong' ] ), n: pick( [ 1, 2, 3, 0 ] ), clamp: coin(), zs: coin(), ze: coin(), reset: coin( 0.3 ) } ) ) ],
		[ 8, () => some( actions, on => ( { op: 'actx', on, how: pick( [ 'see', 'see', 'warp', 'fadein', 'cross', 'startat', 'sync', 'halt', 'duration', 'settime', 'settime', 'enabled', 'back', 'one' ] ), to: pick( actions ), v: v(), k: int( 3 ) } ) ) ],
		[ 5, () => some( mixers, on => ( { op: 'clips', on, id: 'na' + next ++, how: pick( [ 'root', 'root', 'again', 'uncacheclip', 'uncacheaction', 'uncacheroot', 'existing', 'stats' ] ), to: pick( objs ), of: pick( actions ) } ) ) ],
		[ 6, () => some( mixers, on => ( { op: 'mix', on, dt: pick( [ 0.1, 0.3, 0.45, 0.7, 1.3, - 0.4 ] ) } ) ) ],
		[ 1, mixer ],
		[ 5, () => ( { op: 'half', on: pick( geos ), attr: pick( [ 'position', 'position', 'normal', 'uv', 'color', 'skinWeight', 'morph' ] ), how: pick( [ 'new', 'raw', 'inter' ] ), norm: coin( 0.2 ) } ) ],
		[ 5, () => ( { op: 'gshort', on: pick( geos ), how: pick( [ 'index', 'index', 'count', 'past', 'range' ] ), k: int( 12 ), m: int( 2 ) } ) ],
		[ 3, () => ( { op: 'gop', on: pick( geos ), attr: attr(), how: pick( [ 'box', 'sphere', 'tangents', 'normals', 'flat', 'matrix4', 'unit' ] ), v: v(), k: 0 } ) ],
		[ 2, () => ( { op: 'solid', id: 'ng' + next ++, kind: pick( [ 'Edges', 'Wireframe', 'Wireframe', 'Capsule', 'Extrude' ] ), k: [ 1 + int( 7 ), 1 + int( 3 ), int( 5 ) ], v: v(), of: pick( geos ) } ) ],
		[ 3, () => ( { op: 'influence', on: pick( meshes ), how: 'set', k: int( 3 ), v: [ num( 1.5 ) ] } ) ],
		[ 1, () => ( { op: 'morphs', on: pick( geos ), how: 'rel', v: v() } ) ],
		[ 5, () => some( skins, on => ( { op: 'bone', on, k: int( 3 ), id: 'nbo' + next ++, how: pick( [ 'take', 'take', 'loose', 'scene', 'again' ] ), v: v(), fields: coin( 0.75 ) ? pick( [ { matrixWorld: v() }, { matrix: v() }, { matrixWorld: v(), matrix: v() }, { matrixAutoUpdate: false }, { matrixWorldAutoUpdate: false, matrixWorld: v() }, { visible: false } ] ) : undefined } ) ) ],
		[ 3, () => some( skins, on => ( { op: 'skel', on, how: pick( [ 'update', 'sphere', 'nosphere', 'inverses', 'pose', 'rebind' ] ), k: 0, v: v() } ) ) ],
		[ 3, () => ( { op: 'clone', on: pick( objs ), id: 'nc' + next ++, deep: coin( 0.7 ), parent: 's0' } ) ],
		[ 2, () => ( { op: 'json', on: coin( 0.3 ) ? 's0' : pick( objs ) } ) ],
		[ 1, () => ( { op: 'defaults', prop: pick( [ 'DEFAULT_MATRIX_AUTO_UPDATE', 'DEFAULT_MATRIX_WORLD_AUTO_UPDATE' ] ), v: coin( 0.4 ) } ) ],
		[ 1, () => ( { op: 'obj', id: 'no' + next ++, kind: 'mesh', geo: pick( geos ), mat: [ pick( mats ) ], parent: pick( objs.concat( 's0' ) ), p: v() } ) ],
		[ 3, () => some( batches, on => ( { op: 'batch', on, how: pick( [ 'del', 'del', 'add', 'add', 'nosphere', 'set', 'visible', 'get' ] ), k: int( 6 ), v: v(), needs: coin() } ) ) ],
		[ 2, () => some( insts, on => ( { op: 'instmorph', on, k: int( 4 ), of: pick( meshes ), v: v() } ) ) ],
		[ 3, () => ( { op: 'view', on: 'renderer', how: pick( [ 'ratio', 'ratio', 'size', 'viewport', 'scissor', 'read' ] ), v: [ int( 5 ) / 4 + 0.75, int( 40 ) + 0.4, int( 40 ) + 0.6 ] } ) ],
		[ 1, () => ( { op: 'blur', on: 's0', how: pick( [ 'cube', 'blur', 'off', 'rough' ] ) } ) ],
		[ 1, () => ( { op: 'sphere', on: pick( geos ), how: 'new', v: v( 1 ), r: pick( [ - 1, 0, 0.2 ] ) } ) ],
		[ 5, () => ray( coin( 0.6 ) ? 's0' : pick( objs ) ) ],
		[ 4, () => ( { op: 'render', on: 's0', cam: 'c0', rt: coin( 0.15 ) ? 1 : undefined } ) ]
	];
	const total = OPS.reduce( ( s, o ) => s + o[ 0 ], 0 );
	const one = () => { let x = int( total ), k = 0; while ( ( x -= OPS[ k ][ 0 ] ) >= 0 ) k ++; return OPS[ k ][ 1 ](); };

	// children made with Object.create( mesh ) are written out and copied, some with a matrix of their own (--copies made them, before)
	for ( let i = p.ops.length - 1; i >= 0; i -- ) { const o = p.ops[ i ]; if ( o.op === 'copyof' && o.how === 'create' && coin() ) { if ( coin() ) o.own = pick( [ { matrix: v() }, { matrixWorld: v() }, { matrixAutoUpdate: false }, { matrixAutoUpdate: false, matrix: v() } ] ); p.ops.splice( i + 1, 0, ...( coin( 0.3 ) ? [ { op: 'newmatrix', on: o.id, prop: 'matrix', v: v() } ] : [] ), pick( [ { op: 'json', on: o.id }, { op: 'json', on: 's0' }, { op: 'clone', on: o.id, id: 'nc' + next ++, deep: false, parent: 's0' } ] ) ); } }

	for ( let i = 8 + int( 16 ), at = first + made.length; i > 0; i -- ) { // in order: later ones use what earlier ones made

		at = Math.min( p.ops.length, at + int( 4 ) );
		const o = one();
		if ( o === null ) continue;
		const host = coin( 0.15 ) && o.id === undefined && ! o.body ? p.ops.slice( at ).find( h => h.op === 'hook' && h.body ) : undefined;
		if ( host !== undefined ) { if ( o.op !== 'render' ) host.body.push( o ); continue; }
		p.ops.splice( at ++, 0, o );
		// what has just changed is used at once, or the organs seldom meet it
		if ( coin( 0.4 ) ) continue;
		const use = [];
		if ( o.op === 'lodx' && o.how !== 'see' ) use.push( pick( [ { op: 'render', on: 's0', cam: 'c0' }, { op: 'render', on: 's0', cam: 'c0' }, { op: 'lod', on: o.on, how: 'update', cam: 'c0', k: 0, v: [ 0, 0, 0 ] }, ray( 's0' ) ] ), { op: 'lodx', on: o.on, how: 'see' } );
		else if ( [ 'loop', 'actx' ].includes( o.op ) || o.op === 'clips' ) { const x = o.op === 'clips' ? o.on : o.on.slice( 0, - 1 ); use.push( { op: 'mix', on: x, dt: pick( [ 0.3, 0.45, 0.8 ] ) } ); if ( o.op !== 'clips' ) use.push( { op: 'actx', on: o.on, how: 'see' } ); }
		else if ( o.op === 'mine' || o.op === 'hook' ) use.push( o.m === 'updateWorldMatrix' ? pick( [ { op: 'uwm', on: pick( objs ), up: true, down: false }, { op: 'uwm', on: o.on, up: false, down: true }, { op: 'attach', on: pick( objs ), child: pick( objs ) }, { op: 'ask', on: pick( objs ), what: 'pos', v: v() } ] ) : ray( o.cls && skins.length > 0 ? pick( skins ) : coin() ? o.on : 's0' ) );
		else if ( [ 'half', 'gshort', 'morphs', 'influence' ].includes( o.op ) ) use.push( pick( [ ray( 's0' ), ray( 's0' ), { op: 'render', on: 's0', cam: 'c0' }, ...( geos.includes( o.on ) ? [ { op: 'gop', on: o.on, attr: 'position', how: pick( [ 'box', 'sphere', 'tangents', 'normals' ] ), v: v(), k: 0 }, { op: 'solid', id: 'ng' + next ++, kind: pick( [ 'Wireframe', 'Edges' ] ), k: [ 1, 1, 1 ], v: v(), of: o.on } ] : [ { op: 'vertex', on: o.on, attr: attr(), k: int( 24 ) } ] ) ] ) );
		else if ( o.op === 'bone' || o.op === 'skel' ) use.push( pick( [ { op: 'render', on: 's0', cam: 'c0' }, { op: 'skel', on: o.on, how: pick( [ 'update', 'sphere', 'pose' ] ), k: 0, v: v() }, ray( o.on ), { op: 'vertex', on: o.on, attr: 'normal', k: int( 24 ) }, { op: 'json', on: coin() || o.id === undefined ? 's0' : o.id }, { op: 'move', on: o.on, v: v() } ] ), { op: 'render', on: 's0', cam: 'c0' } );
		p.ops.splice( at, 0, ...use ); at += use.length;

	}

	return p;

}

// ---- the ops

const n = x => x === undefined || x === null ? '-' : typeof x === 'boolean' ? String( x ) : x;
const TARGET = { 2: 'Vector2', 3: 'Vector3', 4: 'Vector4' };
const texture = T => { const t = new T.DataTexture( new Uint8Array( 16 ).fill( 90 ), 2, 2 ); t.needsUpdate = true; return t; };

export const NEWS_OPS = {

	lodx( W, op, t ) {

		if ( ! t.isLOD ) return;
		const l = t.levels, c = op.cam && W.get( op.cam ), at = o => new W.T.Vector3().setFromMatrixPosition( o.matrixWorld );
		if ( op.how === 'transition' ) t.transition = op.v; else if ( op.how === 'hyst' ) { if ( l.length > 0 ) l[ op.k % l.length ].hysteresis = op.h; }
		else if ( op.how === 'near' ) { if ( c && l.length > op.k ) l[ op.k ].distance = at( c ).distanceTo( at( t ) ) / c.zoom * op.h; } // the camera in, before or past its band
		else if ( op.how === 'zoom' ) { if ( c ) { c.zoom = op.h; c.updateProjectionMatrix(); } }
		else if ( op.how === 'swap' ) { const o = W.get( op.to ); if ( o && l.length > 0 && o.parent === t ) l[ op.k % l.length ].object = o; }
		else W.rec( 'lod', op.on, t.getCurrentLevel(), t.getTransitionProgress(), ...l.map( x => n( x.object.visible ) ), W.id( t.getObjectForDistance( 6 ) ) );

	},

	vertex( W, op, t ) {

		const a = t.geometry && t.geometry.attributes[ op.attr ];
		if ( ! t.isMesh || ! a || TARGET[ a.itemSize ] === undefined ) return;
		const r = t.getVertexAttribute( op.attr, op.k, new W.T[ TARGET[ a.itemSize ] ]() );
		W.rec( 'vertex', op.on, op.attr, r.x, r.y, n( r.z ), n( r.w ), ...t.getVertexPosition( op.k, new W.T.Vector3() ).toArray() );

	},

	// a method of the user's that gives another answer than three's
	mine( W, op, t ) {

		const o = op.cls === 'Mesh' && op.m !== 'applyBoneTransform' ? W.T.Mesh.prototype : op.cls ? Object.getPrototypeOf( t ) : t, had = Object.getOwnPropertyDescriptor( o, op.m ), f = o[ op.m ], how = op.how;
		if ( typeof f !== 'function' ) return;
		if ( op.cls ) W.undo.push( () => { if ( had ) Object.defineProperty( o, op.m, had ); else delete o[ op.m ]; } );
		if ( op.m === 'updateWorldMatrix' ) o.updateWorldMatrix = function ( up, down, force ) {

			const r = how === 'skip' ? undefined : how === 'old' ? f.call( this, up, down ) : f.call( this, up, down, force );
			if ( how === 'write' ) this.matrixWorld.elements[ 12 ] = op.v[ 0 ];
			W.rec( 'uwm', W.id( this ), n( up ), n( down ), n( force ), n( r ) );
			return how === 'true' || how === 'write' ? true : how === 'false' ? false : how === 'none' || how === 'old' ? undefined : r;

		};
		else if ( op.m === 'getVertexAttribute' ) o.getVertexAttribute = function ( name, i, target ) { f.call( this, how === 'other' && name === 'uv' ? 'normal' : name, i, target ); if ( how === 'move' ) target.x += 0.25; return target; };
		else o[ op.m ] = function ( i, target ) { const r = f.call( this, i, target ); if ( how === 'move' ) r.x += 0.25; else if ( how === 'other' ) r.y *= 0.5; return r; };

	},

	uwm( W, op, t ) { const r = op.force === undefined ? t.updateWorldMatrix( op.up, op.down ) : t.updateWorldMatrix( op.up, op.down, op.force ); W.rec( 'returned', op.on, n( r ), ...t.matrixWorld.elements ); },

	loop( W, op, t ) {

		t.setLoop( W.T[ op.mode ], op.n === 0 ? Infinity : op.n );
		t.clampWhenFinished = op.clamp; t.zeroSlopeAtStart = op.zs; t.zeroSlopeAtEnd = op.ze;
		if ( op.reset ) t.reset().play();

	},

	actx( W, op, t ) {

		const o = op.to && W.get( op.to ), d = op.v ? Math.abs( op.v[ 0 ] ) + 0.1 : 0;
		switch ( op.how ) {

			case 'warp': t.warp( op.v[ 0 ], op.v[ 1 ], d ); break;
			case 'fadein': t.fadeIn( d ).play(); break;
			case 'cross': if ( o && o !== t ) { o.play(); t.play().crossFadeTo( o, d, op.v[ 1 ] > 0 ); } break;
			case 'startat': t.stop().startAt( t.getMixer().time + d ).play(); break;
			case 'sync': if ( o ) t.syncWith( o ); break;
			case 'halt': t.halt( d ); break;
			case 'duration': t.setDuration( d ); break;
			case 'settime': t.getMixer().setTime( op.v[ 0 ] ); break;
			case 'enabled': t.enabled = ! t.enabled; break;
			case 'back': t.setEffectiveTimeScale( - d ); break;
			case 'one': { const e = t._interpolants[ op.k % t._interpolants.length ]; if ( e ) W.rec( 'sample', ...e.evaluate( d ) ); } break;
			default: W.rec( 'action', op.on, t.time, n( t.isRunning() ), n( t.enabled ), n( t.paused ), t.getEffectiveWeight(), t.getEffectiveTimeScale(), t.getMixer().time );

		}

	},

	clips( W, op, t ) {

		const o = W.get( op.to ), a = W.get( op.of ), c = a && a.getClip(), s = t.stats;
		if ( ! o || ! a ) return;
		if ( op.how === 'root' ) W.name( op.id, t.clipAction( c, o ).play() ); else if ( op.how === 'again' ) W.name( op.id, t.clipAction( c, undefined, W.T.AdditiveAnimationBlendMode ).play() );
		else if ( op.how === 'uncacheclip' ) t.uncacheClip( c ); else if ( op.how === 'uncacheaction' ) { a.stop(); t.uncacheAction( c ); } else if ( op.how === 'uncacheroot' ) t.uncacheRoot( o );
		else if ( op.how === 'existing' ) W.rec( 'existing', W.id( t.existingAction( c ) ), W.id( t.existingAction( c, o ) ) );
		W.rec( 'stats', s.actions.total, s.actions.inUse, s.bindings.total, s.bindings.inUse, s.controlInterpolants.total, s.controlInterpolants.inUse );

	},

	half( W, op, g ) {

		const T = W.T, m = op.attr === 'morph', a = m ? g.morphAttributes.position && g.morphAttributes.position[ 0 ] : g.attributes[ op.attr ];
		if ( ! a || a.isInterleavedBufferAttribute || a.array.BYTES_PER_ELEMENT < 2 ) return;
		const l = Array.from( a.array ), H = globalThis.Float16Array || Float32Array;
		const h = op.how === 'new' ? new T.Float16BufferAttribute( l, a.itemSize, op.norm ) : op.how === 'raw' || m ? new T.BufferAttribute( new H( l ), a.itemSize, op.norm ) : new T.InterleavedBufferAttribute( new T.InterleavedBuffer( new H( l ), a.itemSize ), a.itemSize, 0, op.norm );
		if ( m ) g.morphAttributes.position[ 0 ] = h; else g.setAttribute( op.attr, h );
		W.rec( 'half', h.count, h.getX( 1 ), h.getY( h.count - 1 ) );

	},

	gshort( W, op, g ) { // groups and ranges that go on where the index has ended

		const x = g.index, k = 3 * op.k;
		if ( op.how === 'past' ) g.addGroup( k, 600, op.m ); else if ( op.how === 'range' ) g.setDrawRange( k, 6000 );
		else if ( x !== null && x.count > k + 3 ) { if ( op.how === 'index' ) g.setIndex( Array.from( x.array.slice( 0, x.count - k - op.m ) ) ); else x.count -= k; }

	},

	// a bone of the user's own making in a skeleton
	bone( W, op, t ) {

		if ( ! t.isSkinnedMesh || ! t.skeleton ) return;
		const T = W.T, l = t.skeleton.bones, k = op.k % l.length, old = l[ k ];
		const b = op.how === 'again' && W.stash && W.stash.get( op.on + 'bone' ) || new T.Bone();
		( W.stash = W.stash || new Map() ).set( op.on + 'bone', old );
		if ( ! W.names.has( b ) ) W.name( op.id, b );
		if ( op.fields && op.how !== 'again' ) fields( T, b, op.fields );
		b.position.set( ...op.v );
		if ( op.how === 'take' && old && old.parent ) { const up = old.parent; for ( const c of old.children.slice() ) if ( c !== b ) b.add( c ); up.remove( old ); up.add( b ); } else if ( op.how === 'scene' ) W.get( 's0' ).add( b );
		l[ k ] = b;

	},

	json( W, op, t ) {

		const ids = new Map();
		W.rec( 'json', op.on, JSON.stringify( t.toJSON() ).replace( /[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, x => { if ( ! ids.has( x ) ) ids.set( x, 'u' + ids.size ); return ids.get( x ); } ) );

	},

	defaults( W, op ) { const C = W.T.Object3D, was = C[ op.prop ]; W.undo.push( () => { C[ op.prop ] = was; } ); C[ op.prop ] = op.v; },

	instmorph( W, op, t ) {

		const o = W.get( op.of );
		if ( ! t.isInstancedMesh || ! o || ! o.morphTargetInfluences ) return;
		for ( let i = 0; i < 4; i ++ ) if ( op.all || i === op.k ) t.setMorphAt( i, o ); t.morphTexture.needsUpdate = true;
		t.getMorphAt( op.k, o ); W.rec( 'instmorph', ...o.morphTargetInfluences );

	},

	view( W, op, R ) {

		const [ a, b, c ] = op.v;
		if ( op.how === 'ratio' ) R.setPixelRatio( a ); else if ( op.how === 'size' ) R.setSize( 300 + Math.floor( b ), 200 ); else if ( op.how === 'viewport' ) R.setViewport( b, c, 100 + c, 90 + b );
		else if ( op.how === 'scissor' ) { R.setScissor( b, c, 100, 90 ); R.setScissorTest( a > 1 ); } else if ( W.rt ) R.readRenderTargetPixels( W.rt, 0, 0, 2, 2, new Uint8Array( 16 ) );
		W.rec( 'view', ...R.getViewport( new W.T.Vector4() ).toArray(), R.getPixelRatio() );

	},

	blur( W, op, s ) {

		const T = W.T;
		if ( op.how === 'off' ) s.background = null; else if ( op.how === 'blur' ) s.backgroundBlurriness = 0.4; else {

			const c = new T.CubeTexture( Array.from( { length: 6 }, () => texture( T ) ) ); c.needsUpdate = true;
			if ( op.how === 'cube' ) s.background = c; else s.environment = c;

		}

	}

};
