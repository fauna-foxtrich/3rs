// 3rs: objects given back to three. For an application whose scenes our parts cannot help, an object in the slab costs more than three's own: every
// `matrixWorld`, `children`, `parent` it reads is an accessor, and the order of the tree is made again and again. Where project.js has found for RESTS
// renders on end that neither the projection nor the draw records got anything out of a scene ( restTurn ), all objects of its tree become what
// `new Object3D()` gives with the matrix organ off: plain properties, with the values and the very matrices and arrays they had.
//
//   plainTree( root )     every slab-backed object from `root` down, now. Only between two tasks: a pass may be under way with what it takes away
//   slabTree( root )      the way back: the scene has become another one, and gets a second look
//   joinPlain( object )   added to a parent that is plain: so is all of it from here on. Object3D.js finds it in o[ kPlain ]: an application without
//                         WebGPURenderer has none of this file
//
// The fields of cull.js and shadow.js ( visible, layers, geometry ... ) become plain ones too, where the class has them from three.
//
// What stays as it was: position, quaternion and scale are views of the slot, which the object keeps ( user code and the mixers hold them ). Everything else in 3rs knows objects without a slot
// ( o[ kSlot ] undefined ) from those born with the organ off, and leaves them to three's code.
//
// Switch: __3RS.off 'rest'. Off: no object is ever given back.

import { slab, organOff, kPlain, kBase, kI, kF, kSlot, kOrder, kForeign, kPivot, kMatrix, kMatrixWorld, MEM_U8, MEM_U32, MEM_F64, XF_LOCAL, XF_WORLD, F_AUTO, F_NEEDS, F_WAUTO, D_TRS, D_W, bumpTopology, treeChanged, settleTRS, giveMatrix, shareWorld } from './slab.js';
import { kGeometry, kMaterial, fieldsOfClass } from './cull.js';
import { kChildren, kParent, kidsOf } from './kids.js';
import { kMV, kNM } from './mv.js';
import { touchColumn, touched } from './touch.js';

/** objects: given back; returned: taken into the slab again; trees, looks: how often for a whole tree. */
export const plainStats = { objects: 0, returned: 0, trees: 0, looks: 0 };

const X_L = 1, X_W = 2, X_C = 4; // handed out (slab.js)
const S_HELD = 3; // both modelViewMatrix and normalMatrix (mv.js)
const hasOwn = Object.prototype.hasOwnProperty;

// in three's order. The last two are neither enumerable nor writable
const NAMES = [ 'parent', 'children', 'matrix', 'matrixWorld', 'matrixAutoUpdate', 'matrixWorldAutoUpdate', 'matrixWorldNeedsUpdate', 'pivot' ], HIDDEN = [ 'modelViewMatrix', 'normalMatrix' ];

// Does the class answer one of the names itself, over three's accessor? Its code may ask for what it stands over ( super.matrixWorld ), and so may an
// accessor of the user's on the object: such an object stays in the slab.
const classes = new WeakMap(), fields = new WeakMap();

function fieldsOf( o ) {

	const proto = Object.getPrototypeOf( o );
	let names = fields.get( proto );
	if ( names === undefined ) fields.set( proto, names = fieldsOfClass( proto ) );
	return names;

}

function plainClass( proto ) {

	let ok = classes.get( proto );

	if ( ok === undefined ) {

		ok = true;
		let p = proto;
		for ( ; p !== null && hasOwn.call( p, kBase ) === false; p = Object.getPrototypeOf( p ) ) for ( const names of [ NAMES, HIDDEN ] ) for ( const name of names ) if ( hasOwn.call( p, name ) ) ok = false;
		if ( p === null ) ok = false;
		classes.set( proto, ok );

	}

	return ok;

}

function ownAnswers( o ) {

	for ( const names of [ NAMES, HIDDEN ] ) for ( const name of names ) { const d = Object.getOwnPropertyDescriptor( o, name ); if ( d !== undefined && d.get !== undefined ) return true; }
	return plainClass( Object.getPrototypeOf( o ) ) === false;

}

function give( o ) {

	// pending ( kForeign null ), fixed, or the slot is another's ( Object.create( mesh ) )
	if ( hasOwn.call( o, kI ) === false || o[ kI ] === undefined || o[ kForeign ] === null || Object.isExtensible( o ) === false || ownAnswers( o ) ) return;

	const h = o[ kSlot ], f = h.f, foreign = o[ kForeign ], held = MEM_U8[ f + 1 ], F64 = MEM_F64;

	if ( foreign === false ) { // the matrices as three would have them now; those user code holds are

		if ( ( held & X_L ) === 0 ) { const e = o[ kMatrix ].elements, x = h.x + XF_LOCAL; for ( let i = 0; i < 16; i ++ ) e[ i ] = F64[ x + i ]; }
		if ( ( held & X_W ) === 0 ) { const e = o[ kMatrixWorld ].elements, x = h.x + XF_WORLD; for ( let i = 0; i < 16; i ++ ) e[ i ] = F64[ x + i ]; }

	}

	const mv = o.modelViewMatrix, nm = o.normalMatrix, flags = MEM_U8[ f ];
	const values = [ o[ kParent ], o[ kChildren ], o[ kMatrix ], o[ kMatrixWorld ], ( flags & F_AUTO ) !== 0, ( flags & F_WAUTO ) !== 0, ( flags & F_NEEDS ) !== 0, o[ kPivot ] ];

	// one that is there already is a class field or the user's own: it stays
	for ( let i = 0; i < NAMES.length; i ++ ) if ( hasOwn.call( o, NAMES[ i ] ) === false ) Object.defineProperty( o, NAMES[ i ], { value: values[ i ], writable: true, enumerable: true, configurable: true } );
	if ( hasOwn.call( o, HIDDEN[ 0 ] ) === false ) Object.defineProperty( o, HIDDEN[ 0 ], { value: mv, configurable: true } );
	if ( hasOwn.call( o, HIDDEN[ 1 ] ) === false ) Object.defineProperty( o, HIDDEN[ 1 ], { value: nm, configurable: true } );

	const given = [];
	for ( const name of fieldsOf( o ) ) if ( hasOwn.call( o, name ) === false ) { Object.defineProperty( o, name, { value: o[ name ], writable: true, enumerable: true, configurable: true } ); given.push( name ); }
	o[ kGeometry ] = o[ kMaterial ] = undefined; // not kept alive by us when it gets another

	o[ kPlain ] = { join: joinPlain, given, slot: h, matrix: o[ kMatrix ], matrixWorld: o[ kMatrixWorld ], foreign };
	h.mw = null; // for whoever has the handle alone ( liveWorld )
	o[ kI ] = o[ kF ] = o[ kSlot ] = o[ kOrder ] = o[ kForeign ] = o[ kPivot ] = o[ kMatrix ] = o[ kChildren ] = o[ kParent ] = undefined; // ( kMatrixWorld stays: what the accessor gives once `delete o.matrixWorld` has taken the plain one away )
	plainStats.objects ++;

}

function take( o ) {

	const was = o[ kPlain ];
	if ( was === undefined || hasOwn.call( o, kPlain ) === false ) return;

	// somebody has made an accessor or something fixed of one, or wrote what the flags cannot say: it stays plain
	for ( const name of NAMES ) { const d = Object.getOwnPropertyDescriptor( o, name ); if ( d === undefined || d.writable !== true || d.configurable !== true ) return; }
	for ( const name of HIDDEN ) { const d = Object.getOwnPropertyDescriptor( o, name ); if ( d === undefined || d.get !== undefined || d.configurable !== true ) return; }
	const { parent, children, matrix, matrixWorld, matrixAutoUpdate: auto, matrixWorldAutoUpdate: world, matrixWorldNeedsUpdate: needs, pivot } = o;
	if ( typeof auto !== 'boolean' || typeof world !== 'boolean' || typeof needs !== 'boolean' ) return;

	const h = was.slot, f = h.f;
	if ( h.t !== null ) settleTRS( h );
	o[ kMV ] = h.mv = o.modelViewMatrix; o[ kNM ] = h.nm = o.normalMatrix;
	for ( let i = HIDDEN.length - 1; i >= 0; i -- ) delete o[ HIDDEN[ i ] ];
	for ( let i = NAMES.length - 1; i >= 0; i -- ) delete o[ NAMES[ i ] ];

	const foreign = was.foreign || matrix !== was.matrix || matrixWorld !== was.matrixWorld;
	o[ kI ] = h.i; o[ kF ] = f; o[ kSlot ] = h; o[ kOrder ] = undefined; o[ kForeign ] = foreign;
	o[ kPivot ] = pivot; o[ kMatrix ] = matrix; o[ kMatrixWorld ] = matrixWorld; o[ kChildren ] = children; o[ kParent ] = parent;
	o[ kPlain ] = undefined;

	for ( const name of was.given ) { // through the accessor again; what is no longer a plain field stays the user's, as with any object in the slab

		const d = Object.getOwnPropertyDescriptor( o, name );
		if ( d !== undefined && d.get === undefined && d.writable === true && d.configurable === true ) { delete o[ name ]; o[ name ] = d.value; }

	}

	// as slab.js takeOver: everything is looked at again, and user code may hold any of it
	MEM_U8[ f ] = ( auto ? F_AUTO : 0 ) | ( world ? F_WAUTO : 0 ) | ( needs ? F_NEEDS : 0 ) | D_TRS | D_W;
	MEM_U8[ f + 1 ] |= X_L | X_W | X_C;
	MEM_U8[ f + 3 ] = S_HELD;
	if ( foreign === false ) { MEM_F64.set( matrix.elements, h.x + XF_LOCAL ); MEM_F64.set( matrixWorld.elements, h.x + XF_WORLD ); h.mw = matrixWorld; }
	h.wv = ++ MEM_U32[ ( f - 8 ) >>> 2 ];
	if ( matrix !== was.matrix ) giveMatrix( matrix );
	if ( matrixWorld !== was.matrixWorld ) shareWorld( o, matrixWorld );
	if ( touchColumn !== null ) touched( o ); // ( its `count` and callbacks were not heard meanwhile: batch.js )
	plainStats.returned ++;

}

// every object below, once; what is not an Object3D has nothing to give
function each( root, f ) {

	const all = [ root ], seen = new Set( all );

	for ( let i = 0; i < all.length; i ++ ) {

		const children = kidsOf( all[ i ] );
		if ( Array.isArray( children ) ) for ( const c of children ) if ( c !== null && c !== undefined && c.isObject3D === true && seen.has( c ) === false ) { seen.add( c ); all.push( c ); }

	}

	for ( const o of all ) f( o );
	return all.length;

}

export function plainTree( root ) { treeChanged( root ); bumpTopology(); each( root, give ); plainStats.trees ++; }

/** `object` is now a child of a plain one. */
function joinPlain( object ) { each( object, give ); }

export function slabTree( root ) { each( root, take ); bumpTopology(); }

// ---- when -------------------------------------------------------------------------------------------------

const RESTS = 240; // renders on end without a use
const SHARE = 16; // draws answered for, by objects: fewer than one in so many is no use ( the quad that brings the picture to the screen is always one )
const LOOK = 512; // renders of a plain scene between two counts of its objects
const AGAIN = 16; // looks: after so many it is taken back in any case, and tried once more
const kRest = Symbol( '3rs_rest' );

/** After the projection of `scene`. `used`: something here was of use to it. `handled`: how many objects the draw records have answered for so far. */
export function restTurn( scene, used, handled ) {

	let r = scene[ kRest ];
	if ( r === undefined ) r = scene[ kRest ] = { turns: 0, stamp: - 1, handled, nodes: 0, asked: false, looks: 0 };

	if ( scene[ kPlain ] !== undefined ) { // plain: has it become another scene?

		if ( ++ r.turns < LOOK || r.asked ) return;
		r.turns = 0; plainStats.looks ++;
		const n = each( scene, () => {} );
		if ( organOff( 'rest' ) === false && ++ r.looks < AGAIN && n < r.nodes * 2 && n * 2 > r.nodes ) return;
		later( r, () => { slabTree( scene ); r.handled = - 1; } );
		return;

	}

	const order = scene[ kOrder ], stamp = order === undefined ? 0 : order.stamp;
	const rebuilt = stamp !== r.stamp, drawn = order !== undefined && ( handled - r.handled ) * SHARE > order.count;
	r.stamp = stamp; r.handled = handled;
	if ( drawn || ( used && rebuilt === false ) || order === undefined || r.asked || organOff( 'rest' ) ) { r.turns = 0; return; }
	if ( ++ r.turns < RESTS ) return;
	r.turns = 0;
	later( r, () => { if ( organOff( 'rest' ) || slab.kernel === null ) return; plainTree( scene ); r.nodes = order.count; r.looks = 0; } );

}

// not in here: a pass or a walk may be under way around this render
function later( r, f ) { r.asked = true; queueMicrotask( () => { r.asked = false; f(); } ); }
