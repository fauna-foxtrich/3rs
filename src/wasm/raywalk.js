// 3rs organ "raywalk": a recursive raycast of a tree without walking it. Most objects of a scene are nowhere near the ray, and
// three asks each of them all the same: layers, raycast(), children. Here the tree is read as the flat pre-order that the matrix
// update and the cull organ go by (slab.js orderOf), the bounding spheres are tested straight from the slab's world matrices,
// and raycast() is called for what the ray can reach and for every object that is not plain, in three's order.
// Only Raycaster imports this file.
//
// What is left out is only what cannot be noticed: the empty raycast() of a Group, and the raycast() of a Mesh, Line or Points that
// three's own first lines would return from, with the same arithmetic. Everything a user can put in between is asked for at each
// ray (another raycast on the object or its class, the sphere, the layers, a matrix somebody holds) or gives the tree another
// stamp (children, parent, geometry kinds, matrices replaced). An object that is not plain is called at its turn; what comes after
// it is tested after it has run (spheres are tested CHUNK objects at a time, at most up to one that is not plain), and if it changed
// the tree, three's own loops go on from there with the arrays and lengths they would have had (rest).
//
// Kept per order (digest): where in the slab each position reads from; no object, geometry or material.
//   columns read: xf (world), meta flags (handed out), cull's record (layers mask, geometry slot). None written.
//
// Switch: __3RS.off with 'raywalk'.

import { orderOf, orderHolds, kidsThen, pass, organOff, slab, kI, kC, kSlot, kOrder, kForeign, XF_WORLD, HANDED_WORLD } from './slab.js';
import { kGeometry, kLayers, kStockFrustum as kStock, R_LAY, R_GEOM } from './cull.js';
import { kidsOf, kChildren } from './kids.js';
import { isValue, own, quietGeometry, quietMaterial, quietMesh } from './getters.js';
import { stockRays } from './pick.js';
import { Layers } from '../core/Layers.js';
import { Object3D } from '../core/Object3D.js';
import { Ray } from '../math/Ray.js';
import { Sphere } from '../math/Sphere.js';

const CHUNK = 64;
const CFG = /*@__PURE__*/ ( () => globalThis.__3RS || {} )();
// objects below which three's walk is as quick; how often a tree must have been walked unchanged before it is worth reading
const MIN = /*@__PURE__*/ ( () => CFG.alwaysWasm === true ? { objects: 1, seen: 0 } : { objects: 4, seen: 4 } )();

// kinds. NOTHING: a raycast() that does nothing, three's or the user's
const NOTHING = 0, MESH = 1, LINE = 2, POINTS = 3, OTHER = 4, ASK = 5, ALIEN = 6; // as in pick.js (LINE and POINTS have a threshold); ASK: the user's, or not known; ALIEN: and so are its layers

/** Raycasts of trees answered from the order / left to three's walk; objects passed over, and called. */
export const coverage = { handled: 0, declined: 0 };
export const walkStats = { digests: 0, passed: 0, called: 0, rests: 0 };

const _three = /*@__PURE__*/ ( ( r = Ray.prototype, s = Sphere.prototype ) => ( {
	raycast: Object3D.prototype.raycast, test: Layers.prototype.test, hit: r.intersectSphere, touch: r.intersectsSphere, box: r.intersectsBox, dist: r.distanceSqToPoint, tri: r.intersectTriangle, move: s.applyMatrix4, inside: s.containsPoint
} ) )();

function threes() {

	const r = Ray.prototype, s = Sphere.prototype;
	return Object3D.prototype.raycast === _three.raycast && Layers.prototype.test === _three.test && r.intersectSphere === _three.hit && r.intersectsSphere === _three.touch && r.intersectsBox === _three.box && r.distanceSqToPoint === _three.dist &&
		r.intersectTriangle === _three.tri && s.applyMatrix4 === _three.move && s.containsPoint === _three.inside;

}

// ---- the digest of an order ---------------------------------------------------------------------------------------------

const hasOwn = Object.prototype.hasOwnProperty;

// the object that answers for `name`: `o` itself, one of its classes, or null
function holder( o, name ) {

	while ( o !== null && hasOwn.call( o, name ) === false ) o = Object.getPrototypeOf( o );
	return o;

}

// is what the class answers for `geometry` or `material` three's own?
function drawn( proto, name ) {

	const h = holder( proto, name ), d = h === null ? undefined : Object.getOwnPropertyDescriptor( h, name );
	return d !== undefined && d.get !== undefined && d.get[ kStock ] === true;

}

// Can this class be read past its accessors? 0: no, the tree is three's. 1: yes. 2: its geometry too.
function classOf( proto ) {

	const r = holder( proto, 'raycast' ), base = Object3D.prototype;
	if ( r === null || 'value' in Object.getOwnPropertyDescriptor( r, 'raycast' ) === false || holder( proto, 'layers' ) !== base || holder( proto, 'children' ) !== base ) return 0;
	return drawn( proto, 'geometry' ) && drawn( proto, 'material' ) ? 2 : 1;

}

// Does this raycast() do nothing at all, by its own text? `raycast={ () => null }` is how react-three-fiber apps take an object out of the
// picking. It is not called to find out. Only what cannot mean anything else: no parameters ( a default may do work ), and not
// `() => undefined`, which is whatever an `undefined` of the function's surroundings is. A bound function and a Proxy have the text
// of native code. Asked of each function once; the platform's toString as it was when this file loaded, if it was the platform's.
const EMPTY = /^(?:\(\s*\)\s*=>\s*(?:\{\s*\}|null|void\s+0)|(?:function\b)?\s*[\w$]*\s*\(\s*\)\s*\{\s*\})$/;
const _text = /*@__PURE__*/ ( ( f = Function.prototype.toString, call = Reflect.apply ) => f.name === 'toString' && call( f, f, [] ).includes( '[native code]' ) ? g => call( f, g, [] ) : null )();
const silent = /*@__PURE__*/ new WeakMap();

function mute( f ) {

	let is = silent.get( f );
	if ( is !== undefined || typeof f !== 'function' ) return is === true;
	is = false;
	if ( _text !== null ) { const text = _text( f ); is = text.length < 100 && EMPTY.test( text ); }
	silent.set( f, is );
	return is;

}

function digest( c ) {

	const objs = c.objs, n = c.count, classes = new Map(), ids = new Map();
	const d = { n, kind: new Uint8Array( n ), world: new Uint32Array( n ), flags: new Uint32Array( n ), mask: new Uint32Array( n ), gslot: new Uint32Array( n ), gid: new Uint32Array( n ), gno: new Uint32Array( n ), who: [], sphere: null, read: null, odd: true, strays: 0 };
	let asked = 0;
	walkStats.digests ++;

	for ( let k = 0; k < n; k ++ ) {

		const o = objs[ k ], proto = Object.getPrototypeOf( o ), h = o[ kSlot ], p = o[ kC ], l = o[ kLayers ];
		let cl = classes.get( proto );
		if ( cl === undefined ) classes.set( proto, cl = classOf( proto ) );
		const field = Object.getOwnPropertyDescriptor( o, 'raycast' );
		if ( cl === 0 || h === undefined || p === undefined || ! l || o.layers !== l || hasOwn.call( o, 'layers' ) || hasOwn.call( o, 'children' ) || ( field !== undefined && 'value' in field === false ) ) return d;

		d.mask[ k ] = ( p + R_LAY ) >>> 2; d.gslot[ k ] = ( p + R_GEOM ) >>> 2;
		const f = o.raycast, plain = f === _three.raycast || mute( f ) ? NOTHING : stockRays.get( f );
		let kind = ASK;

		if ( hasOwn.call( l, 'mask' ) || l.test !== _three.test ) kind = ALIEN; // a Layers of the user's, not in the column: is asked itself
		else if ( plain === NOTHING ) kind = NOTHING;
		else if ( plain !== undefined && cl === 2 && hasOwn.call( o, 'geometry' ) === false && hasOwn.call( o, 'material' ) === false && o.geometry === o[ kGeometry ] ) {

			kind = plain; // (OTHER: is called, and nothing of the user's runs in it)
			const id = slab.U32[ d.gslot[ k ] ];

			if ( plain !== OTHER ) {

				if ( id === 0 || o[ kForeign ] !== false || hasOwn.call( o, 'matrixWorld' ) || ( plain !== MESH && isValue( o.geometry, 'drawRange' ) === false ) ) kind = ASK; // no geometry, or one that is not three's; a matrix three's code keeps; an accessor that is read before the sphere
				else {

					let j = ids.get( id );
					if ( j === undefined ) { ids.set( id, j = d.who.length ); d.who.push( k ); }
					d.gid[ k ] = id; d.gno[ k ] = j;
					d.world[ k ] = h.x + XF_WORLD; d.flags[ k ] = h.f + 1;

				}

			}

		}

		if ( kind >= OTHER ) asked ++;
		d.kind[ k ] = kind;

	}

	if ( 2 * asked > n ) return d; // not enough to pass over
	d.sphere = new Float64Array( 4 * d.who.length ); d.read = new Float64Array( d.who.length );
	d.odd = false;
	return d;

}

// The bounding sphere the geometry of position `who[ j ]` has now, once in a ray and again behind user code. NaN ( there is none yet:
// raycast() makes it ): every mesh that has it is called.
function readSphere( d, objs, j ) {

	const { who, sphere, gslot, gid } = d, k = who[ j ], i = 4 * j;
	d.read[ j ] = _epoch;
	const s = slab.U32[ gslot[ k ] ] === gid[ k ] ? objs[ k ][ kGeometry ].boundingSphere : null, m = s ? s.center : null; // (else: this one has another geometry now)
	if ( ! m ) { sphere[ i + 3 ] = NaN; return; }
	sphere[ i ] = m.x; sphere[ i + 1 ] = m.y; sphere[ i + 2 ] = m.z; sphere[ i + 3 ] = s.radius;

}

let _epoch = 0;

// ---- the test -------------------------------------------------------------------------------------------------------------

const _found = /*@__PURE__*/ new Uint32Array( CHUNK );
const _reads = []; // and what raycast is there ( ASK: not read yet ); nothing of the user's stays in it
let _upTo = 0, _user = - 1; // _user: which of _reads is the user's

// Positions from `from` on whose raycast() has to be called, into _found; how many. Looks as far as _upTo: `to`, or behind the first one
// that is the user's, whose code may change what comes after it. The arithmetic is that of Mesh.raycast ( Line, Points ) up
// to where it returns for want of a hit: Sphere.applyMatrix4, Ray.recast, containsPoint, intersectSphere ( intersectsSphere ).
function reached( d, objs, from, to, raycaster ) {

	const { kind, world, flags, mask, gslot, gid, gno, sphere, read } = d, epoch = _epoch, F64 = slab.F64, U32 = slab.U32, U8 = slab.U8;
	const { near, far, ray, params } = raycaster, o = ray.origin, v = ray.direction, layers = raycaster.layers.mask | 0;
	const dx = v.x, dy = v.y, dz = v.z, ux = o.x, uy = o.y, uz = o.z, nx = ux + dx * near, ny = uy + dy * near, nz = uz + dz * near;
	const mesh = own.mesh !== null ? own.mesh.raycast : null, nothing = _three.raycast;
	let m = 0, empty = nothing; // the last muted one: many objects share one

	for ( let k = from; k < to; k ++ ) {

		const q = kind[ k ];
		if ( q >= ASK ) { _found[ m ] = k; _reads[ m ++ ] = null; _upTo = k + 1; return m; }
		if ( ( U32[ mask[ k ] ] & layers ) === 0 ) continue;

		const object = objs[ k ], f = object.raycast; // read here as in three: once, and after the layers
		if ( q === NOTHING ) {

			if ( f === nothing || f === empty ) continue;
			if ( mute( f ) ) { empty = f; continue; }

		}

		if ( q === OTHER || q === NOTHING || U32[ gslot[ k ] ] !== gid[ k ] || ( q === MESH ? f !== mesh : stockRays.get( f ) !== q ) ) {

			const three = stockRays.has( f );
			if ( q !== OTHER ) d.strays ++; // another geometry or raycast than when the tree was read
			if ( three === false && q !== NOTHING && mute( f ) ) continue; // muted since the tree was read
			_found[ m ] = k; _reads[ m ++ ] = f;
			if ( three ) continue;
			_upTo = k + 1; _user = m - 1; // the user's, since the tree was read
			return m;

		}

		const held = ( U8[ flags[ k ] ] & HANDED_WORLD ) !== 0, e = held ? object[ kSlot ].mw.elements : F64, b = held ? 0 : world[ k ];
		const j = gno[ k ], i = 4 * j;
		if ( read[ j ] !== epoch ) readSphere( d, objs, j );
		const x = sphere[ i ], y = sphere[ i + 1 ], z = sphere[ i + 2 ];
		const e0 = e[ b ], e1 = e[ b + 1 ], e2 = e[ b + 2 ], e4 = e[ b + 4 ], e5 = e[ b + 5 ], e6 = e[ b + 6 ], e8 = e[ b + 8 ], e9 = e[ b + 9 ], e10 = e[ b + 10 ];
		const w = 1 / ( e[ b + 3 ] * x + e[ b + 7 ] * y + e[ b + 11 ] * z + e[ b + 15 ] );
		const cx = ( e0 * x + e4 * y + e8 * z + e[ b + 12 ] ) * w, cy = ( e1 * x + e5 * y + e9 * z + e[ b + 13 ] ) * w, cz = ( e2 * x + e6 * y + e10 * z + e[ b + 14 ] ) * w;

		if ( q === MESH ) { // nearly all: the line passes it by, with enough to spare for the roots and roundings of what follows

			const R = sphere[ i + 3 ], vx = cx - nx, vy = cy - ny, vz = cz - nz, t = vx * dx + vy * dy + vz * dz, vv = vx * vx + vy * vy + vz * vz;
			if ( vv - t * t > 1.000001 * R * R * ( e0 * e0 + e1 * e1 + e2 * e2 + e4 * e4 + e5 * e5 + e6 * e6 + e8 * e8 + e9 * e9 + e10 * e10 ) ) continue;

		}

		let r = sphere[ i + 3 ] * Math.sqrt( Math.max( e0 * e0 + e1 * e1 + e2 * e2, e4 * e4 + e5 * e5 + e6 * e6, e8 * e8 + e9 * e9 + e10 * e10 ) );

		if ( q === MESH ) {

			if ( r < 0 ) continue;
			const vx = cx - nx, vy = cy - ny, vz = cz - nz, vv = vx * vx + vy * vy + vz * vz, rr = r * r;

			if ( ! ( vv <= rr ) ) {

				const t = vx * dx + vy * dy + vz * dz, d2 = vv - t * t;
				if ( d2 > rr ) continue;
				const half = Math.sqrt( rr - d2 ), t0 = t - half, t1 = t + half;
				if ( t1 < 0 ) continue;
				const s = t0 < 0 ? t1 : t0, px = nx - ( nx + dx * s ), py = ny - ( ny + dy * s ), pz = nz - ( nz + dz * s );
				if ( px * px + py * py + pz * pz > ( far - near ) ** 2 ) continue;

			}

		} else {

			const own = q === LINE ? params.Line : params.Points;
			r += own ? own.threshold : NaN; // (NaN: raycast() is called, and throws)
			if ( r < 0 ) continue;
			const vx = cx - ux, vy = cy - uy, vz = cz - uz, t = vx * dx + vy * dy + vz * dz;
			let px = ux - cx, py = uy - cy, pz = uz - cz;
			if ( ! ( t < 0 ) ) { px = ux + dx * t - cx; py = uy + dy * t - cy; pz = uz + dz * t - cz; }
			if ( px * px + py * py + pz * pz > r * r ) continue;

		}

		_found[ m ] = k; _reads[ m ++ ] = f;

	}

	_upTo = to;
	return m;

}

// ---- user code on the way -----------------------------------------------------------------------------------------------

let _material = null, _geometry = null; // the last ones found to hold nothing of the user's, during one raycast

function forget() {

	_material = _geometry = null;
	if ( _user >= 0 ) { _reads[ _user ] = null; _user = - 1; }

}

// Can raycast() of this object have run code of the user's? ( asked after the call: only of those that the ray reached )
function tame( object, f, kind ) {

	if ( kind >= ASK || stockRays.has( f ) === false ) return false;
	const g = object.geometry, m = object.material;
	if ( stockRays.get( f ) === MESH && quietMesh( object ) === false ) return false;

	if ( m !== _material ) {

		if ( quietMaterial( m ) === false ) return false;
		_material = m;

	}

	if ( g !== _geometry ) {

		if ( ! g || g.computeBoundingSphere !== own.geometry.computeBoundingSphere || quietGeometry( g ) === false ) return false;
		_geometry = g;

	}

	return true;

}

// Three's loops, from the object at `k` on, whose raycast() has just returned: what is left of the tree, by the arrays and the lengths the
// loops around it began with. `walk`: Raycaster.js's intersect.
function rest( c, k, below, raycaster, intersects, walk ) {

	const objs = c.objs, at = c.ptr >>> 2, end = p => slab.U32[ at + 3 * p + 1 ];
	walkStats.rests ++;

	if ( below ) {

		const children = kidsOf( objs[ k ] );
		for ( let i = 0, l = children.length; i < l; i ++ ) walk( children[ i ], raycaster, intersects, true );

	}

	while ( k !== 0 ) {

		const parent = slab.U32[ at + 3 * k + 2 ], children = kidsThen( c, objs[ parent ] ), last = end( parent );
		let i = 0, p = parent + 1;
		while ( p !== k ) { p = end( p ); i ++; }
		let l = i;
		while ( p < last ) { p = end( p ); l ++; }
		for ( i ++; i < l; i ++ ) walk( children[ i ], raycaster, intersects, true );
		k = parent;

	}

}

// ---- the raycast ----------------------------------------------------------------------------------------------------------

// Per root: the stamp of its tree when last seen, for how many rays it has been that, how many it must be before it is read, and
// the digest. Only for trees in which three's walk found MIN.objects ( Raycaster.js counts them ), so that no small one is ordered to be known as such.
const notes = /*@__PURE__*/ new WeakMap();

/** How many objects three's walk has just visited below and at `root`. */
export function walked( root, count ) {

	if ( count < MIN.objects ) return;
	if ( root[ kI ] !== undefined && notes.has( root ) === false ) notes.set( root, { stamp: 0, seen: 0, need: MIN.seen, digest: null } );

}

/**
 * raycaster.intersectObject( root, true ), without the sorting. `kids`: only what is below root ( intersectObjects( root.children ) ).
 * False, with nothing done: three's walk.
 */
export function cast( root, kids, raycaster, intersects, walk ) {

	if ( root === null || root === undefined || root[ kI ] === undefined ) return false;
	let note = notes.get( root );

	if ( note === undefined ) {

		if ( MIN.seen > 0 ) return false; // walked() begins one
		notes.set( root, note = { stamp: 0, seen: 0, need: 0, digest: null } );

	}

	// a tree that is changed before every ray or two is walked: reading it costs more than that
	let c = root[ kOrder ];
	if ( note.stamp !== 0 && ( c === undefined || c.version === 0 || c.stamp !== note.stamp ) ) lapsed( note );
	if ( note.seen < note.need ) { note.seen ++; if ( c !== undefined && c.version !== 0 ) note.stamp = c.stamp; return decline(); }

	if ( organOff( 'raywalk' ) || organOff( 'raycast' ) || threes() === false ) return decline();
	c = orderOf( root );
	if ( c === null || c.partial === true || c.odd === true || c.count < MIN.objects || c.objs[ 0 ] !== root ) { note.stamp = 0; lapsed( note ); return decline(); }

	if ( note.stamp !== c.stamp ) {

		const known = note.stamp !== 0;
		if ( known ) lapsed( note );
		note.stamp = c.stamp;
		if ( known && note.need > 0 ) return decline();

	}

	note.seen ++;
	const d = note.digest !== null ? note.digest : ( note.digest = digest( c ) );
	if ( d.odd === true || plainCaster( raycaster ) === false || Array.isArray( intersects ) === false || intersects.push !== Array.prototype.push ) return decline();

	c.busy ++; // (an order made by user code on the way is then another record: slab.js)
	pass.depth ++;

	try {

		run( root, c, d, kids, raycaster, intersects, walk );

	} finally {

		c.busy --; if ( -- pass.depth === 0 ) pass.swapped = null;
		forget();

	}

	if ( d.strays > d.n ) note.digest = null; // much was exchanged: read it again
	coverage.handled ++;
	return true;

}

// Is all that a raycast reads of its raycaster values, not accessors of the user's ( near and far are read for every object )? Looked at once.
const casters = /*@__PURE__*/ new WeakSet();

function plainCaster( c ) {

	if ( casters.has( c ) ) return typeof c.layers.mask === 'number';
	for ( const name of [ 'near', 'far', 'ray', 'layers', 'params' ] ) if ( isValue( c, name ) === false || c[ name ] === null || c[ name ] === undefined ) return false;
	if ( isValue( c.ray, 'origin' ) === false || isValue( c.ray, 'direction' ) === false ) return false;
	casters.add( c );
	return typeof c.layers.mask === 'number';

}

function decline() { coverage.declined ++; return false; }

function lapsed( note ) {

	note.need = note.seen > 4 * note.need ? MIN.seen : Math.min( 64, 2 * note.need );
	note.stamp = note.seen = 0; note.digest = null;

}

function run( root, c, d, kids, raycaster, intersects, walk ) {

	const { objs, count: n, stamp } = c, kinds = d.kind, mask = d.mask;
	let k = kids ? 1 : 0, budget = 4 * n + 1024;
	_epoch ++;

	while ( k < n ) {

		let m = 1;
		if ( kinds[ k ] >= ASK ) { _found[ 0 ] = k; _reads[ 0 ] = null; _upTo = k + 1; } else m = reached( d, objs, k, Math.min( n, k + CHUNK ), raycaster );
		let next = _upTo;

		for ( let j = 0; j < m; j ++ ) {

			const p = _found[ j ];
			const object = objs[ p ], kind = kinds[ p ];
			let below = true, f = _reads[ j ];
			_reads[ j ] = null;
			if ( kind === ALIEN ? object.layers.test( raycaster.layers ) : ( slab.U32[ mask[ p ] ] & raycaster.layers.mask ) !== 0 ) {

				walkStats.called ++;
				if ( kind >= ASK ) f = object.raycast;
				if ( typeof f !== 'function' ) object.raycast( raycaster, intersects ); // throws
				below = f.call( object, raycaster, intersects ) !== false;

			} else if ( kind !== ALIEN ) continue;

			if ( tame( object, f, kind ) ) continue; // (three's own never say no)
			forget();

			// Something of the user's may have run. Is the tree still the one that was read?
			const snap = c.kids.snap;
			for ( let i = 0; i < snap.length; i ++ ) budget -= snap[ i ].length + 1;

			if ( budget < 0 || orderHolds( c ) === false || root[ kOrder ] !== c || c.stamp !== stamp || threes() === false ) {

				rest( c, p, below, raycaster, intersects, walk );
				return;

			}

			_epoch ++;
			next = below ? p + 1 : slab.U32[ ( c.ptr >>> 2 ) + 3 * p + 1 ];
			break; // and test the others again

		}

		k = next;

	}

}
