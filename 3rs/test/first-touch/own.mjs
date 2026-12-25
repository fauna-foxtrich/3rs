// Two more kinds of user code for the first-touch programs, each with random numbers of its own, so that seed N without them
// stays what it was:
//   --copies   copies made by hand of a mesh, a geometry or a material in use: Object.create, Object.assign, spread
//   --fields   class fields over three's properties: visible, matrixAutoUpdate, layers, pivot, matrix, ...
import { rngOf } from './program.mjs';

const tools = ( p, salt ) => { const rng = rngOf( p.seed ^ salt ); return { rng, int: n => Math.floor( rng() * n ), coin: q => rng() < q, pick: a => a[ Math.floor( rng() * a.length ) ] }; };

export function addCopies( p ) {

	const { int, coin, pick } = tools( p, 0x2c0b1e5 );
	const made = { mesh: [], geo: [], mat: [] }, first = p.ops.findIndex( o => o.op === 'render' );
	if ( first < 0 ) return p;
	for ( const o of p.ops ) if ( o.op === 'geo' || o.op === 'mat' && ! [ 'line', 'points', 'sprite' ].includes( o.type ) ) made[ o.op ].push( o.id ); else if ( o.op === 'obj' && o.kind === 'mesh' ) made.mesh.push( o.id );
	const meshes = made.mesh.slice();
	if ( meshes.length === 0 ) return p;

	for ( let i = 1 + int( 4 ); i > 0; i -- ) {

		const kind = pick( [ 'mesh', 'geo', 'mat', 'mat' ] ), on = pick( made[ kind ] ), id = 'q' + i + ( kind === 'mesh' ? 'o' : '' );
		const at = Math.max( p.ops.findIndex( o => o.id === on ) + 1, coin( 0.25 ) ? 0 : first + 1 + int( Math.max( 1, p.ops.length - first - 2 ) ) );
		// what is done later to the source is done to the copy, or to both
		const share = pick( [ 0, 0.5, 1 ] );
		for ( const o of p.ops.slice( at ) ) if ( o.on === on && o.op !== 'hook' && o.op !== 'copyof' && coin( share ) ) o.on = id;
		const l = [ { op: 'copyof', on, id, mv: kind === 'mesh' || undefined, how: kind === 'mesh' ? 'create' : pick( [ 'create', 'assign', 'assign', 'spread' ] ), parent: coin( 0.8 ) ? 's0' : 's1' } ];
		if ( kind === 'geo' ) for ( let k = 1 + int( 3 ); k > 0; k -- ) l.push( { op: 'setgeo', on: pick( meshes ), geo: id } );
		if ( kind === 'mat' ) for ( let k = 1 + int( 3 ); k > 0; k -- ) l.push( { op: 'setmat', on: pick( meshes ), mat: [ id ] } );
		if ( kind === 'mesh' && coin( 0.6 ) ) l.push( pick( [ { op: 'move', on: id, v: [ int( 5 ) - 2, 1, 0 ] }, { op: 'flag', on: id, prop: 'visible', v: coin( 0.5 ) }, { op: 'flag', on: id, prop: 'castShadow', v: false }, { op: 'setmat', on: id, mat: [ pick( made.mat ) ] }, { op: 'setgeo', on: id, geo: pick( made.geo ) }, { op: 'newmatrix', on: id, prop: 'matrixWorld', v: [ 1, 0, 0 ] } ] ) );
		if ( coin( 0.3 ) ) l.push( { op: 'dispose', on } );
		if ( coin( 0.5 ) && at > first ) l.push( { op: 'render', on: 's0', cam: 'c0' } );
		p.ops.splice( at, 0, ...l );
		// ( r187's child follows its source's matrixAutoUpdate, pivot, matrix and matrixWorld when they are replaced, until it is given its own; here it keeps those of its making:
		// known, child-keeps-its-matrices. source.copy( another ) replaces the pivot and the flags too: that op, without a pivot, is in cases/copy-onto-create-source )
		if ( kind === 'mesh' ) ( function f( ops ) { for ( let i = ops.length - 1; i >= 0; i -- ) { const o = ops[ i ]; if ( o.on === on && ( [ 'pivot', 'newmatrix', 'alias', 'copy' ].includes( o.op ) || /^matrix/.test( o.prop ) && o.op === 'flag' ) ) ops.splice( i, 1 ); else if ( o.body ) f( o.body ); } } )( p.ops );

	}

	return p;

}

const FIELD = [ [ 'visible', c => c( 0.4 ) ], [ 'frustumCulled', c => c( 0.3 ) ], [ 'castShadow', c => c( 0.5 ) ], [ 'receiveShadow', c => c( 0.5 ) ], [ 'renderOrder', c => c( 0.5 ) ? 3 : - 1 ], [ 'matrixAutoUpdate', c => c( 0.4 ) ],
	[ 'matrixWorldAutoUpdate', c => c( 0.4 ) ], [ 'matrixWorldNeedsUpdate', () => true ], [ 'pivot', c => c( 0.3 ) ? null : [ 1, 0, 0.5 ] ], [ 'layers', c => c( 0.6 ) ? 1 : 2 ], [ 'matrix', () => [ 1, 0.5, 0 ] ], [ 'matrixWorld', () => [ 0, 0.5, 1 ] ] ];

export function addFields( p ) {

	const { coin, pick } = tools( p, 0x5f1e1d5 );
	( function f( ops ) { for ( const o of ops ) {

		if ( o.op === 'obj' && o.kind !== 'scene' && ! /camera|ortho|dir|spot|point$/.test( o.kind ) && coin( 0.3 ) ) { o.fields = {}; for ( let i = 0; i < ( coin( 0.3 ) ? 2 : 1 ); i ++ ) { const [ k, v ] = pick( FIELD ); o.fields[ k ] = v( coin ); } }
		if ( o.body ) f( o.body );

	} } )( p.ops );
	return p;

}

/** What a class field does: an own, writable property, made when the constructors above it are done. */
export function fields( T, o, f ) {

	for ( const k in f ) {

		let v = f[ k ];
		if ( k === 'layers' ) { v = new T.Layers(); v.mask = f[ k ]; } else if ( k === 'matrix' || k === 'matrixWorld' ) v = new T.Matrix4().makeTranslation( ...v ); else if ( Array.isArray( v ) ) v = new T.Vector3( ...v );
		Object.defineProperty( o, k, { value: v, writable: true, enumerable: true, configurable: true } );

	}

}

export function copyof( W, op, t ) {

	let c;
	if ( op.how === 'create' ) { c = Object.create( t ); if ( op.own ) fields( W.T, c, op.own ); } else c = Object.assign( new t.constructor(), op.how === 'spread' ? { ...t } : t );
	// r187's child writes and uploads its source's modelViewMatrix ( case child-shares-modelview ); given its own, everything else can be compared
	if ( op.mv ) for ( const k of [ 'modelViewMatrix', 'normalMatrix' ] ) Object.defineProperty( c, k, { value: new t[ k ].constructor(), configurable: true } );
	W.name( op.id, c );
	if ( t.isObject3D ) { c.children = []; const p = W.get( op.parent ); if ( p ) p.add( c ); } // ( children: not the source's, or one could become the other's child )

}

// ---- Vue's reactive(), as far as three.js can tell: deep, made at the first read, unwrapped at a write, one proxy per object.
// ( FT_VUE=<path of @vue/reactivity's esm file> takes the real one )
const proxies = new WeakMap(), raws = new WeakMap();
const vue = globalThis.process && process.env.FT_VUE ? await import( process.env.FT_VUE ) : null;
export const toRaw = vue ? vue.toRaw : o => raws.get( o ) || o;
const SEARCH = { indexOf: 1, lastIndexOf: 1, includes: 1 };
const handler = {
	get( t, k, r ) {

		if ( Array.isArray( t ) && Object.hasOwn( SEARCH, k ) ) return ( ...a ) => { const x = t[ k ]( ...a ); return x === - 1 || x === false ? t[ k ]( ...a.map( toRaw ) ) : x; };
		const v = Reflect.get( t, k, r );
		return typeof k === 'symbol' && Symbol[ k.description?.slice( 7 ) ] === k ? v : reactive0( v );

	},
	set( t, k, v, r ) { return Reflect.set( t, k, toRaw( v ), r ); }
};
function reactive0( o ) {

	if ( o === null || typeof o !== 'object' || raws.has( o ) ) return o;
	let p = proxies.get( o );
	if ( p !== undefined ) return p;
	const type = Object.prototype.toString.call( o );
	if ( type !== '[object Object]' && type !== '[object Array]' || Object.isExtensible( o ) === false ) return o;
	p = new Proxy( o, handler ); proxies.set( o, p ); raws.set( p, o );
	return p;

}
const reactive = vue ? vue.reactive : reactive0;

/** --proxies: objects, geometries and materials held in such a proxy: from the start or later, by the user, by the tree, or by both */
export function addProxies( p ) {

	const { int, coin, pick } = tools( p, 0x9e0c1e5 );
	const ids = { obj: [], geo: [], mat: [], top: [] }, first = p.ops.findIndex( o => o.op === 'render' );
	if ( first < 0 ) return p;
	for ( const o of p.ops ) if ( o.op === 'geo' || o.op === 'mat' ) ids[ o.op ].push( o.id ); else if ( o.op === 'obj' && ( o.kind !== 'scene' || coin( 0.05 ) ) ) ( /scene|camera|ortho/.test( o.kind ) ? ids.top : ids.obj ).push( o.id );

	for ( let i = 1 + int( 5 ); i > 0; i -- ) {

		const on = pick( ids[ pick( [ 'obj', 'obj', 'geo', 'mat', 'mat', 'top' ] ) ].concat( ids.mat[ 0 ] ) ), object = ids.obj.includes( on );
		const at = Math.max( p.ops.findIndex( o => o.id === on ) + 1, coin( 0.4 ) ? 0 : first + 1 + int( Math.max( 1, p.ops.length - first - 2 ) ) );
		const l = [ { op: 'proxy', on, how: object ? coin( 0.1 ) ? pick( [ 'tree', 'both' ] ) : pick( [ 'hold', 'hold', 'raw' ] ) : pick( [ 'hold', 'hold', 'hold', 'raw' ] ) } ];
		const users = p.ops.slice( 0, at ).filter( o => o.op === 'obj' && ( o.geo === on || o.mat && o.mat[ 0 ] === on ) );
		// put to use at once where the raw one was: one renderer record becomes two
		if ( users.length > 0 && coin( 0.7 ) ) for ( let k = 1 + int( 3 ); k > 0; k -- ) { const u = pick( users ); l.push( u.geo === on ? { op: 'setgeo', on: u.id, geo: on } : { op: 'setmat', on: u.id, mat: [ on ] } ); }
		if ( coin( 0.5 ) && at > first ) l.push( { op: 'render', on: 's0', cam: 'c0' } );
		p.ops.splice( at, 0, ...l );

	}

	return p;

}

export function proxy( W, op, t ) {

	const o = toRaw( t ), p = reactive( o );
	if ( op.how === 'hold' || op.how === 'both' ) W.things.set( op.on, p );
	if ( op.how === 'raw' ) W.things.set( op.on, o );
	if ( ( op.how === 'tree' || op.how === 'both' ) && o.parent && ! o.parent.isLOD ) { const q = o.parent; q.remove( o ); q.add( p ); }

}
