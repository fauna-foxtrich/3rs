// Table-driven math ops: every entry is one three.js method call.
//   op      = "Class.method"  (or "Class.method@variant" when one method is covered twice)
//   inputs  = { this: <receiver value>, args: [<non-out argument values>] }
//   expected= serialised return value (see `ret` in fixtures/manifest.json)
import * as THREE from 'three';
import { Rng } from '../lib/prng.mjs';
import { wire } from '../lib/codec.mjs';

const { Vector2, Vector3, Vector4, Matrix3, Matrix4, Quaternion, Euler, Color, Box2, Box3, Sphere, Plane, Ray,
	Frustum, Triangle, Spherical, Cylindrical, Line3, PerspectiveCamera, OrthographicCamera } = THREE;
const PI = Math.PI;

// ---------------------------------------------------------------- wire types

const v2 = a => new Vector2( a[ 0 ], a[ 1 ] ), v3 = a => new Vector3( a[ 0 ], a[ 1 ], a[ 2 ] );
const a2 = v => [ v.x, v.y ], a3 = v => [ v.x, v.y, v.z ];
const ident = { from: x => x, to: x => x };

export const TY = {
	num: ident, int: ident, bool: ident, str: ident, order: ident, porder: ident, cs: ident, coord: ident, hex: ident,
	v2: { from: v2, to: a2, make: () => new Vector2() },
	v3: { from: v3, to: a3, make: () => new Vector3() },
	v4: { from: a => new Vector4( a[ 0 ], a[ 1 ], a[ 2 ], a[ 3 ] ), to: v => [ v.x, v.y, v.z, v.w ], make: () => new Vector4() },
	quat: { from: a => new Quaternion( a[ 0 ], a[ 1 ], a[ 2 ], a[ 3 ] ), to: q => [ q.x, q.y, q.z, q.w ], make: () => new Quaternion() },
	euler: { from: a => new Euler( a[ 0 ], a[ 1 ], a[ 2 ], a[ 3 ] ), to: e => [ e.x, e.y, e.z, e.order ], make: () => new Euler() },
	m3: { from: a => new Matrix3().fromArray( a ), to: m => m.elements.slice(), make: () => new Matrix3() },
	m4: { from: a => new Matrix4().fromArray( a ), to: m => m.elements.slice(), make: () => new Matrix4() },
	color: { from: a => { const c = new Color(); c.r = a[ 0 ]; c.g = a[ 1 ]; c.b = a[ 2 ]; return c; }, to: c => [ c.r, c.g, c.b ], make: () => new Color() },
	hsl: { to: o => [ o.h, o.s, o.l ], make: () => ( { h: 0, s: 0, l: 0 } ) },
	box2: { from: o => new Box2( v2( o.min ), v2( o.max ) ), to: b => ( { min: a2( b.min ), max: a2( b.max ) } ), make: () => new Box2() },
	box3: { from: o => new Box3( v3( o.min ), v3( o.max ) ), to: b => ( { min: a3( b.min ), max: a3( b.max ) } ), make: () => new Box3() },
	sphere: { from: o => new Sphere( v3( o.center ), o.radius ), to: s => ( { center: a3( s.center ), radius: s.radius } ), make: () => new Sphere() },
	plane: { from: o => new Plane( v3( o.normal ), o.constant ), to: p => ( { normal: a3( p.normal ), constant: p.constant } ), make: () => new Plane() },
	ray: { from: o => new Ray( v3( o.origin ), v3( o.direction ) ), to: r => ( { origin: a3( r.origin ), direction: a3( r.direction ) } ), make: () => new Ray() },
	tri: { from: o => new Triangle( v3( o.a ), v3( o.b ), v3( o.c ) ), to: t => ( { a: a3( t.a ), b: a3( t.b ), c: a3( t.c ) } ), make: () => new Triangle() },
	line3: { from: o => new Line3( v3( o.start ), v3( o.end ) ), to: l => ( { start: a3( l.start ), end: a3( l.end ) } ), make: () => new Line3() },
	spherical: { from: o => new Spherical( o.radius, o.phi, o.theta ), to: s => ( { radius: s.radius, phi: s.phi, theta: s.theta } ), make: () => new Spherical() },
	cyl: { from: o => new Cylindrical( o.radius, o.theta, o.y ), to: c => ( { radius: c.radius, theta: c.theta, y: c.y } ), make: () => new Cylindrical() },
	frustum: {
		from: a => { const f = new Frustum(); a.forEach( ( p, i ) => f.planes[ i ].set( v3( p.normal ), p.constant ) ); return f; },
		to: f => f.planes.map( p => ( { normal: a3( p.normal ), constant: p.constant } ) ), make: () => new Frustum()
	},
};

export function conv( t ) {

	if ( t.endsWith( '?' ) ) { const c = conv( t.slice( 0, - 1 ) ); return { from: x => x === null ? null : c.from( x ), to: x => ( x === null || x === undefined ) ? null : c.to( x ) }; }
	if ( t.endsWith( '[]' ) ) { const c = conv( t.slice( 0, - 2 ) ); return { from: x => x.map( c.from ), to: x => x.map( c.to ) }; }
	if ( ! TY[ t ] ) throw new Error( 'unknown type ' + t );
	return TY[ t ];

}

const CLASS_TYPE = { Vector2: 'v2', Vector3: 'v3', Vector4: 'v4', Matrix3: 'm3', Matrix4: 'm4', Quaternion: 'quat', Euler: 'euler',
	Color: 'color', Box2: 'box2', Box3: 'box3', Sphere: 'sphere', Plane: 'plane', Ray: 'ray', Frustum: 'frustum', Triangle: 'tri',
	Spherical: 'spherical', Cylindrical: 'cyl', Line3: 'line3', MathUtils: null };

// ---------------------------------------------------------------- generators

const ORDERS = [ 'XYZ', 'YXZ', 'ZXY', 'ZYX', 'YZX', 'XZY' ];
const els = m => m.elements.slice();
const scaleVec = r => { let s = r.bool( 0.25 ) ? Array( 3 ).fill( r.f( 0.3, 3 ) ) : r.vec( 3, 0.3, 3 ); if ( r.bool( 0.15 ) ) s[ r.int( 0, 2 ) ] *= - 1; return s; };
const trs = r => els( new Matrix4().compose( v3( r.vec( 3, - 10, 10 ) ), new Quaternion( ...r.unit( 4 ) ), v3( scaleVec( r ) ) ) );
const rot = r => els( new Matrix4().makeRotationFromQuaternion( new Quaternion( ...r.unit( 4 ) ) ) );
const perspArgs = r => { const n = r.f( 0.01, 1 ); return [ - r.f( 0.1, 2 ), r.f( 0.1, 2 ), r.f( 0.1, 2 ), - r.f( 0.1, 2 ), n, n + r.f( 1, 1000 ) ]; };
const orthoArgs = r => { const n = r.f( 0.01, 1 ); return [ - r.f( 0.5, 20 ), r.f( 0.5, 20 ), r.f( 0.5, 20 ), - r.f( 0.5, 20 ), n, n + r.f( 1, 1000 ) ]; };
const proj = r => els( r.bool( 0.7 ) ? new Matrix4().makePerspective( ...perspArgs( r ) ) : new Matrix4().makeOrthographic( ...orthoArgs( r ) ) );
function viewproj( r ) {

	const cam = r.bool( 0.7 ) ? new PerspectiveCamera( r.f( 30, 90 ), r.f( 0.5, 2 ), r.f( 0.1, 1 ), r.f( 20, 100 ) )
		: new OrthographicCamera( - r.f( 1, 8 ), r.f( 1, 8 ), r.f( 1, 8 ), - r.f( 1, 8 ), r.f( 0.1, 1 ), r.f( 20, 100 ) );
	cam.position.fromArray( r.vec( 3, - 5, 5 ) ); cam.quaternion.fromArray( r.unit( 4 ) );
	cam.updateMatrixWorld(); cam.updateProjectionMatrix();
	return els( new Matrix4().multiplyMatrices( cam.projectionMatrix, cam.matrixWorldInverse ) );

}

export function gen( t, r ) {

	if ( t.endsWith( '[]' ) ) { const n = r.int( 1, 8 ), a = []; for ( let i = 0; i < n; i ++ ) a.push( gen( t.slice( 0, - 2 ), r ) ); return a; }
	switch ( t ) {

		case 'num': return r.f( - 10, 10 );
		case 'num:unit': return r.f( 0, 1 );
		case 'num:angle': return r.f( - PI, PI );
		case 'num:pos': return r.f( 0.1, 10 );
		case 'num:small': return r.f( - 2, 2 );
		case 'int': return r.int( - 100, 100 );
		case 'int:0..1': return r.int( 0, 1 );
		case 'int:0..2': return r.int( 0, 2 );
		case 'int:0..3': return r.int( 0, 3 );
		case 'int:pos': return r.int( 1, 5000 );
		case 'hex': return r.int( 0, 0xffffff );
		case 'bool': return r.bool();
		case 'order': return r.pick( ORDERS );
		case 'porder': return r.pick( [ 'XYX', 'YZY', 'ZXZ', 'XZX', 'YXY', 'ZYZ' ] );
		case 'cs': return r.pick( [ 'srgb', 'srgb-linear' ] );
		case 'coord': return r.pick( [ 2000, 2001 ] );
		case 'v2': return r.vec( 2, - 10, 10 );
		case 'v3': return r.vec( 3, - 10, 10 );
		case 'v4': return r.vec( 4, - 10, 10 );
		case 'v2:near': return r.vec( 2, - 5, 5 );
		case 'v3:near': return r.vec( 3, - 5, 5 );
		case 'v3:pos': return r.vec( 3, 0.1, 5 );
		case 'v2:pos': return r.vec( 2, 0.1, 5 );
		case 'v3:unit': return r.unit( 3 );
		case 'v3:scale': return scaleVec( r );
		case 'quat': return r.bool( 0.7 ) ? r.unit( 4 ) : r.vec( 4, - 3, 3 );
		case 'quat:unit': return r.unit( 4 );
		case 'euler': return [ ...r.vec( 3, - PI, PI ), r.pick( ORDERS ) ];
		case 'm3': return r.bool() ? r.vec( 9, - 5, 5 ) : els( new Matrix3().setFromMatrix4( new Matrix4().fromArray( trs( r ) ) ) );
		case 'm4': return r.bool() ? trs( r ) : r.vec( 16, - 5, 5 );
		case 'm4:trs': return trs( r );
		case 'm4:rot': return rot( r );
		case 'm4:proj': return proj( r );
		case 'm4:viewproj': return viewproj( r );
		case 'color': return r.vec( 3, 0, 1 );
		case 'box2': { const c = r.vec( 2, - 5, 5 ), h = r.vec( 2, 0.1, 4 ); return { min: c.map( ( x, i ) => x - h[ i ] ), max: c.map( ( x, i ) => x + h[ i ] ) }; }
		case 'box3': { const c = r.vec( 3, - 5, 5 ), h = r.vec( 3, 0.1, 4 ); return { min: c.map( ( x, i ) => x - h[ i ] ), max: c.map( ( x, i ) => x + h[ i ] ) }; }
		case 'sphere': return { center: r.vec( 3, - 5, 5 ), radius: r.f( 0.1, 4 ) };
		case 'plane': return { normal: r.unit( 3 ), constant: r.f( - 5, 5 ) };
		case 'ray': { const o = r.vec( 3, - 8, 8 ), tg = r.vec( 3, - 3, 3 ); return { origin: o, direction: a3( v3( tg ).sub( v3( o ) ).normalize() ) }; }
		case 'tri': return { a: r.vec( 3, - 5, 5 ), b: r.vec( 3, - 5, 5 ), c: r.vec( 3, - 5, 5 ) };
		case 'line3': return { start: r.vec( 3, - 6, 6 ), end: r.vec( 3, - 6, 6 ) };
		case 'spherical': return { radius: r.f( 0.1, 10 ), phi: r.f( 0, PI ), theta: r.f( - PI, PI ) };
		case 'cyl': return { radius: r.f( 0.1, 10 ), theta: r.f( - PI, PI ), y: r.f( - 10, 10 ) };
		case 'frustum': return wire( TY.frustum.to( new Frustum().setFromProjectionMatrix( new Matrix4().fromArray( viewproj( r ) ) ) ) );
		case 'num[]:xyz': return r.vec( 3 * r.int( 1, 6 ), - 5, 5 );

	}

	throw new Error( 'no generator for ' + t );

}

// Hand-chosen edge values per type. An "edge" case draws every slot that has a pool from its pool.
const S2 = Math.SQRT1_2;
const rotM = ( x, y, z, o = 'XYZ' ) => els( new Matrix4().makeRotationFromEuler( new Euler( x, y, z, o ) ) );
export const POOL = {
	'num': [ 0, - 0, 1, - 1, 0.5, 2, - 3.5, 1e-10, 1e10, - 1e10, PI ],
	'num:unit': [ 0, 1, 0.5 ],
	'num:angle': [ 0, PI, - PI, PI / 2, - PI / 2, 2 * PI, 1e-8 ],
	'num:pos': [ 1, 1e-10, 1e10 ],
	'num:small': [ 0, 1, - 1 ],
	'v2': [ [ 0, 0 ], [ 1, 0 ], [ 0, 1 ], [ - 1, - 2 ], [ 1e10, - 1e10 ], [ 1e-10, 1e-10 ], [ - 0, 0 ], [ 3, 3 ] ],
	'v3': [ [ 0, 0, 0 ], [ 1, 0, 0 ], [ 0, 1, 0 ], [ 0, 0, 1 ], [ - 1, - 2, - 3 ], [ 1e10, - 1e10, 1e-10 ], [ 1e-10, 1e-10, 1e-10 ], [ - 0, 0, - 0 ], [ 2, 2, 2 ] ],
	'v4': [ [ 0, 0, 0, 0 ], [ 0, 0, 0, 1 ], [ 1, 0, 0, 0 ], [ - 1, - 2, - 3, - 4 ], [ 1e10, - 1e10, 1e-10, 1 ], [ 2, 2, 2, 2 ] ],
	'v3:near': [ [ 0, 0, 0 ], [ 1, 1, 1 ], [ 1, 0, 0 ], [ - 1, - 1, - 1 ], [ 0.5, 0.5, 0.5 ], [ 0, 0, 2 ] ],
	'v3:unit': [ [ 1, 0, 0 ], [ 0, 1, 0 ], [ 0, 0, 1 ], [ - 1, 0, 0 ], [ 0, - 1, 0 ], [ 0, 0, - 1 ] ],
	'v3:scale': [ [ 1, 1, 1 ], [ - 1, 1, 1 ], [ 2, 2, 2 ], [ 1e-3, 1, 1e3 ] ],
	'quat': [ [ 0, 0, 0, 1 ], [ 1, 0, 0, 0 ], [ 0, 0, 0, - 1 ], [ 1, 2, 3, 4 ], [ 0, 0, 0, 0 ], [ 0.5, 0.5, 0.5, 0.5 ] ],
	'quat:unit': [ [ 0, 0, 0, 1 ], [ 1, 0, 0, 0 ], [ 0, 1, 0, 0 ], [ 0, 0, 1, 0 ], [ 0, 0, 0, - 1 ], [ 0.5, 0.5, 0.5, 0.5 ], [ S2, 0, 0, S2 ], [ 0, S2, 0, - S2 ] ],
	'euler': [ [ 0, 0, 0, 'XYZ' ], [ 0, PI / 2, 0, 'XYZ' ], [ 0, - PI / 2, 0, 'XYZ' ], [ PI / 2, 0, 0, 'YXZ' ], [ PI, PI, PI, 'ZYX' ], [ 0.1, 0.2, PI / 2, 'YZX' ], [ 1, - PI / 2, 2, 'ZXY' ], [ 0, 0, - PI / 2, 'XZY' ] ],
	'm3': [ [ 1, 0, 0, 0, 1, 0, 0, 0, 1 ], [ 0, 0, 0, 0, 0, 0, 0, 0, 0 ], [ 1, 2, 3, 2, 4, 6, 0, 1, 0 ], [ 2, 0, 0, 0, - 3, 0, 0, 0, 0.5 ] ],
	'm4': [ els( new Matrix4() ), Array( 16 ).fill( 0 ), [ 1, 2, 3, 4, 2, 4, 6, 8, 0, 1, 0, 1, 5, 5, 5, 5 ], els( new Matrix4().makeScale( - 1, 2, 3 ) ), els( new Matrix4().makeTranslation( 1e6, - 1e6, 0.5 ) ), els( new Matrix4().makeScale( 1, 0, 1 ) ) ],
	'm4:trs': [ els( new Matrix4() ), els( new Matrix4().makeScale( - 1, 2, 3 ) ), els( new Matrix4().makeTranslation( 1e6, - 1e6, 0.5 ) ), rotM( 0, PI / 2, 0 ), els( new Matrix4().makeScale( 2, 2, 2 ) ) ],
	'm4:rot': [ els( new Matrix4() ), rotM( PI, 0, 0 ), rotM( 0, PI, 0 ), rotM( 0, 0, PI ), rotM( PI / 2, 0, 0 ), rotM( 0, PI / 2, 0 ), rotM( 0, - PI / 2, 0 ), rotM( 0, 0, PI / 2 ),
		[ 1, 0, 0, 0, 0, - 1, 0, 0, 0, 0, - 1, 0, 0, 0, 0, 1 ], [ - 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, - 1, 0, 0, 0, 0, 1 ], [ - 1, 0, 0, 0, 0, - 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 ], [ 0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 1 ] ],
	'color': [ [ 0, 0, 0 ], [ 1, 1, 1 ], [ 0.5, 0.5, 0.5 ], [ 1, 0, 0 ], [ 0, 1, 0 ], [ 0, 0, 1 ], [ 1.5, - 0.2, 0.3 ], [ 0.0031308, 0.04045, 0.2 ] ],
	'hex': [ 0x000000, 0xffffff, 0xff0000, 0x00ff00, 0x0000ff, 0x808080, 0x000001, 0x123456 ],
	'box2': [ { min: [ Infinity, Infinity ], max: [ - Infinity, - Infinity ] }, { min: [ - 1, - 1 ], max: [ 1, 1 ] }, { min: [ 0, 0 ], max: [ 0, 0 ] } ],
	'box3': [ { min: [ Infinity, Infinity, Infinity ], max: [ - Infinity, - Infinity, - Infinity ] }, { min: [ - 1, - 1, - 1 ], max: [ 1, 1, 1 ] }, { min: [ 0, 0, 0 ], max: [ 0, 0, 0 ] }, { min: [ 0, 0, 0 ], max: [ 1, 1, 1 ] }, { min: [ - 1e10, - 1e10, - 1e10 ], max: [ 1e10, 1e10, 1e10 ] }, { min: [ 1, 1, 1 ], max: [ 2, 2, 2 ] } ],
	'sphere': [ { center: [ 0, 0, 0 ], radius: 1 }, { center: [ 0, 0, 0 ], radius: 0 }, { center: [ 0, 0, 0 ], radius: - 1 }, { center: [ 2, 0, 0 ], radius: 1 }, { center: [ 0, 0, 0 ], radius: 1e10 } ],
	'plane': [ { normal: [ 0, 0, 1 ], constant: 0 }, { normal: [ 0, 1, 0 ], constant: - 1 }, { normal: [ 1, 0, 0 ], constant: 1 }, { normal: [ 0, 0, 2 ], constant: 4 }, { normal: [ 0, 0, 0 ], constant: 0 } ],
	'ray': [ { origin: [ 0, 0, 0 ], direction: [ 0, 0, - 1 ] }, { origin: [ - 5, 0, 0 ], direction: [ 1, 0, 0 ] }, { origin: [ 0, 5, 0 ], direction: [ 0, - 1, 0 ] }, { origin: [ 0, 0, 5 ], direction: [ 0, 0, 1 ] }, { origin: [ 0.5, 0.5, 0.5 ], direction: [ 0, 1, 0 ] }, { origin: [ - 5, 1, 0 ], direction: [ 1, 0, 0 ] }, { origin: [ 0, 0, 0 ], direction: [ 0, 0, 0 ] } ],
	'tri': [ { a: [ 0, 0, 0 ], b: [ 1, 0, 0 ], c: [ 0, 1, 0 ] }, { a: [ 0, 0, 0 ], b: [ 1, 1, 1 ], c: [ 2, 2, 2 ] }, { a: [ 0, 0, 0 ], b: [ 0, 0, 0 ], c: [ 0, 0, 0 ] }, { a: [ - 1, - 1, 0 ], b: [ 1, - 1, 0 ], c: [ 0, 1, 0 ] }, { a: [ 0, 0, 0 ], b: [ 0, 1, 0 ], c: [ 1, 0, 0 ] } ],
	'line3': [ { start: [ 0, 0, 0 ], end: [ 0, 0, 0 ] }, { start: [ 0, 0, - 1 ], end: [ 0, 0, 1 ] }, { start: [ - 1, 0, 0 ], end: [ 1, 0, 0 ] }, { start: [ 0, 0, 1 ], end: [ 0, 0, 2 ] } ],
	'spherical': [ { radius: 1, phi: 0, theta: 0 }, { radius: 0, phi: 1, theta: 1 }, { radius: 1, phi: PI, theta: PI }, { radius: 2, phi: PI / 2, theta: - PI / 2 }, { radius: 1, phi: - 0.5, theta: 7 } ],
	'cyl': [ { radius: 0, theta: 0, y: 0 }, { radius: 1, theta: PI, y: - 1 } ],
	'v3[]': [ [], [ [ 0, 0, 0 ] ], [ [ 1, 1, 1 ], [ 1, 1, 1 ] ], [ [ - 1, 0, 0 ], [ 1, 0, 0 ] ] ],
	'num[]:xyz': [ [], [ 0, 0, 0 ], [ 1, 2, 3, - 1, - 2, - 3 ] ],
};

// ---------------------------------------------------------------- the op table

const X = ( thisVal, ...args ) => ( { this: thisVal, args } );
const I4 = els( new Matrix4() );
const Q = ( x, y, z, o ) => TY.quat.to( new Quaternion().setFromEuler( new Euler( x, y, z, o || 'XYZ' ) ) );
const RAY = ( o, d ) => ( { origin: o, direction: d } );
const UBOX = { min: [ - 1, - 1, - 1 ], max: [ 1, 1, 1 ] }, USPH = { center: [ 0, 0, 0 ], radius: 1 }, XY = { normal: [ 0, 0, 1 ], constant: 0 };
const TRI = { a: [ - 1, - 1, 0 ], b: [ 1, - 1, 0 ], c: [ 0, 1, 0 ] };
const DEGEN = { a: [ 0, 0, 0 ], b: [ 1, 1, 1 ], c: [ 2, 2, 2 ] }, ZTRI = { a: [ 0, 0, 0 ], b: [ 0, 0, 0 ], c: [ 0, 0, 0 ] };

// JS Math.round rounds halves toward +Infinity (-2.5 -> -2, -0.5 -> -0); most other languages round halves away from zero.
const HALVES = [ [ - 2.5, 2.5, - 0.5, 0.5 ], [ 1.5, - 1.5, 0.49999999999999994, - 0.49999999999999994 ], [ - 0.2, 0.7, - 0.7, - 1e-300 ] ];

function vecCommon( T, n ) {

	const nums = Array( n ).fill( 'num' ).join( ',' );
	return [ `set(${nums})->this`, 'setScalar(num)->this', `setComponent(int:0..${n - 1},num)->this`, `getComponent(int:0..${n - 1})->num`,
		`add(${T})->this`, 'addScalar(num)->this', `addVectors(${T},${T})->this`, `addScaledVector(${T},num)->this`,
		`sub(${T})->this`, 'subScalar(num)->this', `subVectors(${T},${T})->this`, `multiply(${T})->this`, 'multiplyScalar(num)->this',
		`divide(${T})->this`, 'divideScalar(num)->this', `min(${T})->this`, `max(${T})->this`, `clamp(${T},${T})->this`,
		'clampScalar(num,num)->this', 'clampLength(num:pos,num:pos)->this', ...[ 'floor', 'ceil', 'round', 'roundToZero' ].map( m => [ `${m}()->this`, { extra: HALVES.map( h => X( h.slice( 0, n ) ) ) } ] ),
		'negate()->this', `dot(${T})->num`, 'lengthSq()->num', 'length()->num', 'manhattanLength()->num',
		'normalize()->this', 'setLength(num)->this', `lerp(${T},num:unit)->this`, `lerpVectors(${T},${T},num:unit)->this`, `equals(${T})->bool` ];

}

const gimbal = ORDERS.flatMap( o => [ 1, - 1 ].map( s => {

	const mid = { XYZ: 1, YXZ: 0, ZXY: 0, ZYX: 1, YZX: 2, XZY: 2 }[ o ]; // axis whose +-90deg locks this order
	const a = [ 0.3, 0.3, 0.3 ]; a[ mid ] = s * PI / 2;
	return X( [ 0, 0, 0, 'XYZ' ], rotM( a[ 0 ], a[ 1 ], a[ 2 ], o ), o );

} ) );

const TABLE = {
	Vector2: [ ...vecCommon( 'v2', 2 ),
		'cross(v2)->num', 'angle()->num ~', 'angleTo(v2)->num ~~', 'distanceTo(v2)->num', 'distanceToSquared(v2)->num', 'manhattanDistanceTo(v2)->num',
		'rotateAround(v2,num:angle)->this ~', 'applyMatrix3(m3)->this' ],
	Vector3: [ ...vecCommon( 'v3', 3 ),
		'multiplyVectors(v3,v3)->this', 'applyEuler(euler)->this ~', 'applyAxisAngle(v3:unit,num:angle)->this ~', 'applyMatrix3(m3)->this',
		'applyNormalMatrix(m3)->this', 'applyMatrix4(m4)->this', 'applyQuaternion(quat)->this', 'transformDirection(m4)->this',
		'cross(v3)->this', 'crossVectors(v3,v3)->this', 'projectOnVector(v3)->this', 'projectOnPlane(v3:unit)->this', 'reflect(v3:unit)->this',
		'angleTo(v3)->num ~~', 'distanceTo(v3)->num', 'distanceToSquared(v3)->num', 'manhattanDistanceTo(v3)->num',
		'setFromSpherical(spherical)->this ~', 'setFromSphericalCoords(num:pos,num:angle,num:angle)->this ~',
		'setFromCylindrical(cyl)->this ~', 'setFromCylindricalCoords(num:pos,num:angle,num)->this ~',
		'setFromMatrixPosition(m4)->this', 'setFromMatrixScale(m4)->this', 'setFromMatrixColumn(m4,int:0..3)->this',
		'setFromMatrix3Column(m3,int:0..2)->this', 'setFromEuler(euler)->this', 'setFromColor(color)->this' ],
	Vector4: [ ...vecCommon( 'v4', 4 ),
		'applyMatrix4(m4)->this', 'setAxisAngleFromQuaternion(quat:unit)->this ~~', 'setAxisAngleFromRotationMatrix(m4:rot)->this ~~', 'setFromMatrixPosition(m4)->this' ],
	Matrix3: [ 'set(num,num,num,num,num,num,num,num,num)->this', 'identity()->this', 'multiply(m3)->this', 'premultiply(m3)->this',
		'multiplyMatrices(m3,m3)->this', 'multiplyScalar(num)->this', 'determinant()->num', 'invert()->this', 'transpose()->this',
		'getNormalMatrix(m4)->this', 'setFromMatrix4(m4)->this', 'extractBasis(out:v3,out:v3,out:v3)->outs',
		'setUvTransform(num,num,num:pos,num:pos,num:angle,num:unit,num:unit)->this ~', 'makeTranslation(num,num)->this', 'makeRotation(num:angle)->this ~', 'makeScale(num,num)->this', 'equals(m3)->bool' ],
	Matrix4: [ 'set(num,num,num,num,num,num,num,num,num,num,num,num,num,num,num,num)->this', 'identity()->this', 'copyPosition(m4)->this',
		'setFromMatrix3(m3)->this', 'extractBasis(out:v3,out:v3,out:v3)->outs', 'makeBasis(v3,v3,v3)->this', 'extractRotation(m4:trs)->this',
		'makeRotationFromEuler(euler)->this ~', 'makeRotationFromQuaternion(quat:unit)->this',
		[ 'lookAt(v3,v3,v3:unit)->this', { extra: [ X( I4, [ 0, 0, 5 ], [ 0, 0, 0 ], [ 0, 1, 0 ] ), X( I4, [ 1, 2, 3 ], [ 1, 2, 3 ], [ 0, 1, 0 ] ), X( I4, [ 0, 5, 0 ], [ 0, 0, 0 ], [ 0, 1, 0 ] ), X( I4, [ 0, - 5, 0 ], [ 0, 0, 0 ], [ 0, 1, 0 ] ), X( I4, [ 0, 0, 0 ], [ 0, 0, 1 ], [ 0, 0, 1 ] ), X( I4, [ 3, 0, 0 ], [ 0, 0, 0 ], [ 0, 0, 0 ] ) ] } ],
		'multiply(m4)->this', 'premultiply(m4)->this', 'multiplyMatrices(m4,m4)->this', 'multiplyScalar(num)->this', 'determinant()->num', 'transpose()->this',
		'setPosition(num,num,num)->this',
		[ 'invert()->this', { extra: [ X( I4 ), X( Array( 16 ).fill( 0 ) ), X( els( new Matrix4().makeScale( 1, 0, 1 ) ) ), X( els( new Matrix4().makeScale( 1e-8, 1e-8, 1e-8 ) ) ), X( els( new Matrix4().makePerspective( - 1, 1, 1, - 1, 0.1, 100 ) ) ) ] } ],
		[ 'invert@trs()->this', { this: 'm4:trs' } ], [ 'invert@projection()->this', { this: 'm4:proj' } ],
		'scale(v3)->this', 'getMaxScaleOnAxis()->num', 'makeTranslation(num,num,num)->this',
		'makeRotationX(num:angle)->this ~', 'makeRotationY(num:angle)->this ~', 'makeRotationZ(num:angle)->this ~', 'makeRotationAxis(v3:unit,num:angle)->this ~',
		'makeScale(num,num,num)->this', 'makeShear(num,num,num,num,num,num)->this',
		[ 'compose(v3,quat:unit,v3:scale)->this', { extra: [ X( I4, [ 0, 0, 0 ], [ 0, 0, 0, 1 ], [ 1, 1, 1 ] ), X( I4, [ 1, 2, 3 ], [ 0, 0, 0, 1 ], [ 0, 0, 0 ] ), X( I4, [ 1, 2, 3 ], [ 1, 2, 3, 4 ], [ 1, 1, 1 ] ) ] } ],
		[ 'decompose(out:v3,out:quat,out:v3)->outs', { this: 'm4:trs', extra: [ X( I4 ), X( els( new Matrix4().makeScale( - 1, - 1, - 1 ) ) ), X( els( new Matrix4().makeScale( 1, 0, 1 ) ) ), X( Array( 16 ).fill( 0 ) ), X( els( new Matrix4().makeShear( 0.5, 0, 0, 0, 0, 0 ) ) ) ] } ],
		[ 'makePerspective(num,num,num,num,num,num,coord,bool)->this', { gen: r => X( I4, ...perspArgs( r ), r.pick( [ 2000, 2001 ] ), r.bool( 0.3 ) ), edge: 0,
			extra: [ X( I4, - 1, 1, 1, - 1, 1, 100, 2000, false ), X( I4, - 1, 1, 1, - 1, 1, 100, 2001, false ), X( I4, - 1, 1, 1, - 1, 1, 100, 2000, true ), X( I4, - 1, 1, 1, - 1, 1, 100, 2001, true ), X( I4, 0, 2, 2, 0, 0.5, 10, 2000, false ), X( I4, - 1, 1, 1, - 1, 0.1, Infinity, 2000, true ) ] } ],
		[ 'makeOrthographic(num,num,num,num,num,num,coord,bool)->this', { gen: r => X( I4, ...orthoArgs( r ), r.pick( [ 2000, 2001 ] ), r.bool( 0.3 ) ), edge: 0,
			extra: [ X( I4, - 1, 1, 1, - 1, 1, 100, 2000, false ), X( I4, - 1, 1, 1, - 1, 1, 100, 2001, false ), X( I4, - 1, 1, 1, - 1, 1, 100, 2000, true ), X( I4, - 1, 1, 1, - 1, 1, 100, 2001, true ), X( I4, 0, 800, 0, 600, - 1, 1, 2000, false ) ] } ],
		'equals(m4)->bool' ],
	Quaternion: [ 'set(num,num,num,num)->this',
		[ 'setFromEuler(euler)->this ~', { n: 12, gen: ( r, i ) => X( [ 0, 0, 0, 1 ], [ ...r.vec( 3, - PI, PI ), ORDERS[ i % 6 ] ] ) } ],
		'setFromAxisAngle(v3:unit,num:angle)->this ~',
		[ 'setFromRotationMatrix(m4:rot)->this', { n: 10, edge: 8 } ],
		[ 'setFromRotationMatrix@scaled(m4:trs)->this', {} ],
		[ 'setFromUnitVectors(v3:unit,v3:unit)->this', { extra: [ X( [ 0, 0, 0, 1 ], [ 1, 0, 0 ], [ 1, 0, 0 ] ), X( [ 0, 0, 0, 1 ], [ 1, 0, 0 ], [ - 1, 0, 0 ] ), X( [ 0, 0, 0, 1 ], [ 0, 0, 1 ], [ 0, 0, - 1 ] ), X( [ 0, 0, 0, 1 ], [ 0, 1, 0 ], [ 0, - 1, 0 ] ), X( [ 0, 0, 0, 1 ], [ 1, 0, 0 ], [ 0, 1, 0 ] ), X( [ 0, 0, 0, 1 ], [ 0.6, 0, 0.8 ], [ - 0.6, 0, - 0.8 ] ) ] } ],
		[ 'angleTo(quat:unit)->num ~~', { this: 'quat:unit' } ], [ 'rotateTowards(quat:unit,num:unit)->this ~~', { this: 'quat:unit' } ],
		'identity()->this', 'invert()->this', 'conjugate()->this', 'dot(quat)->num', 'lengthSq()->num', 'length()->num', 'normalize()->this',
		'multiply(quat)->this', 'premultiply(quat)->this', 'multiplyQuaternions(quat,quat)->this',
		[ 'slerp(quat:unit,num:unit)->this ~~', { this: 'quat:unit', n: 10, extra: [
			X( [ 0, 0, 0, 1 ], Q( 1, 0, 0 ), 0 ), X( [ 0, 0, 0, 1 ], Q( 1, 0, 0 ), 1 ), X( Q( 0.3, 0.2, 0.1 ), Q( 0.3, 0.2, 0.1 ), 0.5 ),
			X( Q( 0.3, 0.2, 0.1 ), Q( 0.3, 0.2, 0.1 ).map( x => - x ), 0.5 ), X( [ 0, 0, 0, 1 ], [ 1, 0, 0, 0 ], 0.5 ), X( [ 0, 0, 0, 1 ], [ 0, 0, 0, - 1 ], 0.25 ),
			X( [ 0, 0, 0, 1 ], Q( 1e-9, 0, 0 ), 0.5 ), X( [ 0, 0, 0, 1 ], Q( 1e-4, 0, 0 ), 0.3 ), X( [ 0, 0, 0, 1 ], Q( 0, 3.1, 0 ), 0.7 ), X( [ 1, 2, 3, 4 ], [ - 2, 1, 0, 3 ], 0.4 ),
			X( [ 0, 0, 0, 1 ], Q( 1, 0, 0 ), - 0.5 ), X( [ 0, 0, 0, 1 ], Q( 1, 0, 0 ), 1.5 ) ] } ],
		'slerpQuaternions(quat:unit,quat:unit,num:unit)->this ~~', 'equals(quat)->bool' ],
	Euler: [ 'set(num:angle,num:angle,num:angle,order)->this',
		[ 'setFromRotationMatrix(m4:rot,order)->this ~~', { n: 12, gen: ( r, i ) => X( [ 0, 0, 0, 'XYZ' ], rot( r ), ORDERS[ i % 6 ] ), extra: gimbal } ],
		[ 'setFromQuaternion(quat:unit,order)->this ~~', { n: 12, gen: ( r, i ) => X( [ 0, 0, 0, 'XYZ' ], r.unit( 4 ), ORDERS[ i % 6 ] ) } ],
		[ 'reorder(order)->this ~~', { n: 12 } ], 'setFromVector3(v3,order)->this', 'equals(euler)->bool' ],
	Color: [ 'setScalar(num:unit)->this',
		[ 'setHex(hex,cs)->this ~', { n: 8, edge: 8 } ],
		[ 'setRGB(num:unit,num:unit,num:unit,cs)->this ~', {} ],
		[ 'setHSL(num:unit,num:unit,num:unit,cs)->this ~', { extra: [ X( [ 0, 0, 0 ], 0, 0, 0, 'srgb-linear' ), X( [ 0, 0, 0 ], 0.5, 0, 0.4, 'srgb-linear' ), X( [ 0, 0, 0 ], 1.25, 1, 0.5, 'srgb-linear' ), X( [ 0, 0, 0 ], - 0.25, 1, 0.5, 'srgb-linear' ), X( [ 0, 0, 0 ], 0.3, 1, 1, 'srgb' ), X( [ 0, 0, 0 ], 0.3, 2, 0.75, 'srgb' ), X( [ 0, 0, 0 ], 1 / 3, 1, 0.5, 'srgb' ) ] } ],
		[ 'setStyle(str,cs)->this ~', { n: 0, edge: 0, extra: [ '#f00', '#ff0000', '#1a2b3c', '#abc', 'rgb(255,0,0)', 'rgb(12, 34, 56)', 'rgb(100%,0%,50%)', 'hsl(120,50%,50%)', 'hsl(0,100%,50%)', 'hsl(200.5,30%,70%)', 'red', 'rebeccapurple', 'aliceblue', 'RED' ].flatMap( s => [ X( [ 0, 0, 0 ], s, 'srgb' ), X( [ 0, 0, 0 ], s, 'srgb-linear' ) ] ) } ],
		[ 'setColorName(str,cs)->this ~', { n: 0, edge: 0, extra: [ 'red', 'rebeccapurple', 'aliceblue', 'black', 'white', 'grey', 'gray', 'lightgoldenrodyellow', 'Orange' ].map( s => X( [ 0, 0, 0 ], s, 'srgb' ) ) } ],
		'copySRGBToLinear(color)->this ~', 'copyLinearToSRGB(color)->this ~', 'convertSRGBToLinear()->this ~', 'convertLinearToSRGB()->this ~',
		[ 'getHex(cs)->int ~', { n: 8 } ], [ 'getHexString(cs)->str ~', {} ], [ 'getHSL(out:hsl,cs)->hsl ~', { n: 8 } ], 'getRGB(out:color,cs)->color ~', 'getStyle(cs)->str ~',
		'offsetHSL(num:unit,num:small,num:small)->this ~', 'add(color)->this', 'addColors(color,color)->this', 'addScalar(num:unit)->this', 'sub(color)->this',
		'multiply(color)->this', 'multiplyScalar(num)->this', 'lerp(color,num:unit)->this', 'lerpColors(color,color,num:unit)->this', 'lerpHSL(color,num:unit)->this ~', 'equals(color)->bool' ],
	Box2: [ 'setFromPoints(v2:near[])->this', 'setFromCenterAndSize(v2:near,v2:pos)->this', 'isEmpty()->bool', 'getCenter(out:v2)->v2', 'getSize(out:v2)->v2',
		'expandByPoint(v2)->this', 'expandByVector(v2:pos)->this', 'expandByScalar(num:small)->this', 'containsPoint(v2:near)->bool', 'containsBox(box2)->bool',
		'getParameter(v2,out:v2)->v2', 'intersectsBox(box2)->bool', 'clampPoint(v2,out:v2)->v2', 'distanceToPoint(v2)->num', 'intersect(box2)->this', 'union(box2)->this', 'translate(v2)->this', 'equals(box2)->bool' ],
	Box3: [ 'setFromArray(num[]:xyz)->this', 'setFromPoints(v3:near[])->this', 'setFromCenterAndSize(v3:near,v3:pos)->this', 'makeEmpty()->this', [ 'isEmpty()->bool', { extra: [ X( { min: [ Infinity, Infinity, Infinity ], max: [ - Infinity, - Infinity, - Infinity ] } ), X( { min: [ 0, 0, 0 ], max: [ 0, 0, 0 ] } ), X( { min: [ 0, 0, 1 ], max: [ 1, 1, 0 ] } ), X( { min: [ 2, 0, 0 ], max: [ 1, 1, 1 ] } ) ] } ],
		'getCenter(out:v3)->v3', 'getSize(out:v3)->v3', 'expandByPoint(v3)->this', 'expandByVector(v3:pos)->this', 'expandByScalar(num:small)->this',
		'containsPoint(v3:near)->bool', 'containsBox(box3)->bool', 'getParameter(v3,out:v3)->v3', 'intersectsBox(box3)->bool', 'intersectsSphere(sphere)->bool',
		'intersectsPlane(plane)->bool', 'intersectsTriangle(tri)->bool', 'clampPoint(v3,out:v3)->v3', 'distanceToPoint(v3)->num', 'getBoundingSphere(out:sphere)->sphere',
		'intersect(box3)->this', 'union(box3)->this', 'applyMatrix4(m4:trs)->this', 'translate(v3)->this', 'equals(box3)->bool' ],
	Sphere: [ 'setFromPoints(v3:near[])->this', 'setFromPoints@center(v3:near[],v3:near)->this', [ 'isEmpty()->bool', { extra: [ X( { center: [ 0, 0, 0 ], radius: - 1 } ), X( { center: [ 0, 0, 0 ], radius: 0 } ), X( { center: [ 1, 2, 3 ], radius: - 1e-10 } ) ] } ], 'makeEmpty()->this', 'containsPoint(v3:near)->bool',
		'distanceToPoint(v3)->num', 'intersectsSphere(sphere)->bool', 'intersectsBox(box3)->bool', 'intersectsPlane(plane)->bool', 'clampPoint(v3,out:v3)->v3',
		'getBoundingBox(out:box3)->box3', 'applyMatrix4(m4:trs)->this', 'translate(v3)->this', 'expandByPoint(v3)->this', 'union(sphere)->this', 'equals(sphere)->bool' ],
	Plane: [ 'setComponents(num,num,num,num)->this', 'setFromNormalAndCoplanarPoint(v3:unit,v3)->this', 'setFromCoplanarPoints(v3,v3,v3)->this', 'normalize()->this', 'negate()->this',
		'distanceToPoint(v3)->num', 'distanceToSphere(sphere)->num', 'projectPoint(v3,out:v3)->v3',
		[ 'intersectLine(line3,out:v3)->v3?', { extra: [ X( XY, { start: [ 0, 0, - 1 ], end: [ 0, 0, 1 ] } ), X( XY, { start: [ 0, 0, 1 ], end: [ 1, 0, 1 ] } ), X( XY, { start: [ 0, 0, 0 ], end: [ 1, 0, 0 ] } ), X( XY, { start: [ 0, 0, 1 ], end: [ 0, 0, 2 ] } ), X( XY, { start: [ 0, 0, 0 ], end: [ 0, 0, 1 ] } ), X( XY, { start: [ 0, 0, - 1 ], end: [ 0, 0, 0 ] } ) ] } ],
		'intersectsLine(line3)->bool', 'intersectsBox(box3)->bool', 'intersectsSphere(sphere)->bool', 'coplanarPoint(out:v3)->v3', 'applyMatrix4(m4:trs)->this', 'translate(v3)->this', 'equals(plane)->bool' ],
	Ray: [ 'at(num,out:v3)->v3', 'lookAt(v3)->this', 'recast(num)->this', 'closestPointToPoint(v3,out:v3)->v3', 'distanceToPoint(v3)->num', 'distanceSqToPoint(v3)->num',
		[ 'distanceSqToSegment(v3:near,v3:near,out:v3,out:v3)->ret+outs', { n: 10, extra: [ X( RAY( [ 0, 0, 0 ], [ 1, 0, 0 ] ), [ 0, 1, 0 ], [ 5, 1, 0 ] ), X( RAY( [ 0, 0, 0 ], [ 1, 0, 0 ] ), [ 2, - 1, 0 ], [ 2, 1, 0 ] ), X( RAY( [ 0, 0, 0 ], [ 1, 0, 0 ] ), [ - 3, - 1, 0 ], [ - 3, 1, 0 ] ), X( RAY( [ 0, 0, 0 ], [ 1, 0, 0 ] ), [ 2, 2, 2 ], [ 2, 2, 2 ] ), X( RAY( [ 0, 0, 0 ], [ 1, 0, 0 ] ), [ - 5, 1, 0 ], [ - 1, 1, 0 ] ), X( RAY( [ 0, 0, 0 ], [ 1, 0, 0 ] ), [ 1, 0, 0 ], [ 3, 0, 0 ] ), X( RAY( [ 0, 0, 0 ], [ 0, 0, 1 ] ), [ 1, 1, 5 ], [ - 1, - 1, 5 ] ) ] } ],
		[ 'intersectSphere(sphere,out:v3)->v3?', { n: 10, extra: [ X( RAY( [ 0, 0, 5 ], [ 0, 0, - 1 ] ), USPH ), X( RAY( [ 0, 0, 0 ], [ 0, 0, - 1 ] ), USPH ), X( RAY( [ 0, 0, - 5 ], [ 0, 0, - 1 ] ), USPH ), X( RAY( [ 1, 0, 5 ], [ 0, 0, - 1 ] ), USPH ), X( RAY( [ 1.0000001, 0, 5 ], [ 0, 0, - 1 ] ), USPH ), X( RAY( [ 0, 0, 5 ], [ 0, 0, - 1 ] ), { center: [ 0, 0, 0 ], radius: 0 } ), X( RAY( [ 0, 0, 1 ], [ 0, 0, - 1 ] ), USPH ), X( RAY( [ 0, 0, 1 ], [ 0, 0, 1 ] ), USPH ) ] } ],
		'intersectsSphere(sphere)->bool',
		[ 'distanceToPlane(plane)->num?', { extra: [ X( RAY( [ 0, 0, 1 ], [ 1, 0, 0 ] ), XY ), X( RAY( [ 0, 0, 0 ], [ 1, 0, 0 ] ), XY ), X( RAY( [ 0, 0, 1 ], [ 0, 0, 1 ] ), XY ), X( RAY( [ 0, 0, 1 ], [ 0, 0, - 1 ] ), XY ), X( RAY( [ 0, 0, 0 ], [ 0, 0, 1 ] ), XY ) ] } ],
		[ 'intersectPlane(plane,out:v3)->v3?', { n: 10, extra: [ X( RAY( [ 0, 0, 1 ], [ 1, 0, 0 ] ), XY ), X( RAY( [ 2, 3, 0 ], [ 1, 0, 0 ] ), XY ), X( RAY( [ 0, 0, 1 ], [ 0, 0, 1 ] ), XY ), X( RAY( [ 1, 2, 3 ], [ 0, 0, - 1 ] ), XY ), X( RAY( [ 0, 0, 0 ], [ 0, 0, 1 ] ), XY ) ] } ],
		'intersectsPlane(plane)->bool',
		[ 'intersectBox(box3,out:v3)->v3?', { n: 12, extra: [ X( RAY( [ - 5, 0, 0 ], [ 1, 0, 0 ] ), UBOX ), X( RAY( [ 0, 0, 0 ], [ 1, 0, 0 ] ), UBOX ), X( RAY( [ 5, 0, 0 ], [ 1, 0, 0 ] ), UBOX ), X( RAY( [ - 5, 2, 0 ], [ 1, 0, 0 ] ), UBOX ), X( RAY( [ - 5, 1, 0 ], [ 1, 0, 0 ] ), UBOX ), X( RAY( [ - 5, 1, 1 ], [ 1, 0, 0 ] ), UBOX ), X( RAY( [ - 2, - 2, - 2 ], [ 0.5773502691896258, 0.5773502691896258, 0.5773502691896258 ] ), UBOX ), X( RAY( [ - 3, - 1, 0 ], [ 0.7071067811865476, 0.7071067811865476, 0 ] ), UBOX ), X( RAY( [ 1, 0, 0 ], [ 1, 0, 0 ] ), UBOX ), X( RAY( [ 1, 0, 0 ], [ - 1, 0, 0 ] ), UBOX ), X( RAY( [ - 5, 0, 0 ], [ - 1, 0, 0 ] ), UBOX ), X( RAY( [ 0, 0, 5 ], [ - 0, - 0, - 1 ] ), UBOX ), X( RAY( [ - 5, 0, 0 ], [ 1, 0, 0 ] ), { min: [ Infinity, Infinity, Infinity ], max: [ - Infinity, - Infinity, - Infinity ] } ), X( RAY( [ - 5, 0, 0 ], [ 1, 0, 0 ] ), { min: [ 0, 0, 0 ], max: [ 0, 0, 0 ] } ) ] } ],
		'intersectsBox(box3)->bool',
		[ 'intersectTriangle(v3,v3,v3,bool,out:v3)->v3?', { n: 14, gen: r => { const t = gen( 'tri', r ); let ray = gen( 'ray', r );
			if ( r.bool( 0.6 ) ) { const w = r.vec( 3, 0.05, 1 ), s = w[ 0 ] + w[ 1 ] + w[ 2 ]; const p = [ 0, 1, 2 ].map( i => ( t.a[ i ] * w[ 0 ] + t.b[ i ] * w[ 1 ] + t.c[ i ] * w[ 2 ] ) / s ); const o = r.vec( 3, - 8, 8 ); ray = RAY( o, a3( v3( p ).sub( v3( o ) ).normalize() ) ); }
			return X( ray, t.a, t.b, t.c, r.bool( 0.4 ) ); },
		extra: [ X( RAY( [ 0, 0, 5 ], [ 0, 0, - 1 ] ), TRI.a, TRI.b, TRI.c, true ), X( RAY( [ 0, 0, - 5 ], [ 0, 0, 1 ] ), TRI.a, TRI.b, TRI.c, true ), X( RAY( [ 0, 0, - 5 ], [ 0, 0, 1 ] ), TRI.a, TRI.b, TRI.c, false ), X( RAY( [ 0, 0, 5 ], [ 1, 0, 0 ] ), TRI.a, TRI.b, TRI.c, false ), X( RAY( [ - 5, 0, 0 ], [ 1, 0, 0 ] ), TRI.a, TRI.b, TRI.c, false ), X( RAY( [ - 1, - 1, 5 ], [ 0, 0, - 1 ] ), TRI.a, TRI.b, TRI.c, false ), X( RAY( [ 0, - 1, 5 ], [ 0, 0, - 1 ] ), TRI.a, TRI.b, TRI.c, false ), X( RAY( [ 0, 1.0000001, 5 ], [ 0, 0, - 1 ] ), TRI.a, TRI.b, TRI.c, false ), X( RAY( [ 0, 0, 5 ], [ 0, 0, 1 ] ), TRI.a, TRI.b, TRI.c, false ), X( RAY( [ 0, 0, 0 ], [ 0, 0, - 1 ] ), TRI.a, TRI.b, TRI.c, false ), X( RAY( [ 0, 0, 5 ], [ 0, 0, - 1 ] ), [ 0, 0, 0 ], [ 1, 1, 0 ], [ 2, 2, 0 ], false ) ] } ],
		'applyMatrix4(m4:trs)->this', 'equals(ray)->bool' ],
	Frustum: [ [ 'setFromProjectionMatrix(m4:viewproj,coord,bool)->this', { n: 10, extra: [ X( gen( 'frustum', new Rng( 1 ) ), els( new Matrix4().makePerspective( - 1, 1, 1, - 1, 1, 100 ) ), 2000, false ), X( gen( 'frustum', new Rng( 1 ) ), els( new Matrix4().makePerspective( - 1, 1, 1, - 1, 1, 100, 2001 ) ), 2001, false ), X( gen( 'frustum', new Rng( 1 ) ), els( new Matrix4().makePerspective( - 1, 1, 1, - 1, 1, 100, 2000, true ) ), 2000, true ), X( gen( 'frustum', new Rng( 1 ) ), els( new Matrix4().makeOrthographic( - 1, 1, 1, - 1, 1, 100 ) ), 2000, false ), X( gen( 'frustum', new Rng( 1 ) ), I4, 2000, false ) ] } ],
		[ 'intersectsSphere(sphere)->bool', { n: 10 } ], [ 'intersectsBox(box3)->bool', { n: 10 } ], [ 'containsPoint(v3)->bool', { n: 10 } ] ],
	Triangle: [ 'getArea()->num', 'getMidpoint(out:v3)->v3', 'getNormal(out:v3)->v3', 'getPlane(out:plane)->plane', [ 'getBarycoord(v3:near,out:v3)->v3?', { extra: [ X( DEGEN, [ 1, 1, 1 ] ), X( ZTRI, [ 0, 0, 0 ] ), X( TRI, [ 0, 0, 0 ] ), X( TRI, [ - 1, - 1, 0 ] ), X( TRI, [ 0, 0, 7 ] ), X( TRI, [ 5, 5, 0 ] ) ] } ],
		[ 'getInterpolation(v3:near,v2,v2,v2,out:v2)->v2?', { extra: [ X( DEGEN, [ 1, 1, 1 ], [ 0, 0 ], [ 1, 0 ], [ 0, 1 ] ), X( TRI, [ 0, 0, 0 ], [ 0, 0 ], [ 1, 0 ], [ 0.5, 1 ] ) ] } ],
		[ 'containsPoint(v3:near)->bool', { n: 10, extra: [ X( DEGEN, [ 1, 1, 1 ] ), X( TRI, [ - 1, - 1, 0 ] ), X( TRI, [ 0, - 1, 0 ] ), X( TRI, [ 0, 0, 7 ] ), X( TRI, [ 0, 1.0000001, 0 ] ) ] } ], 'isFrontFacing(v3:unit)->bool',
		[ 'intersectsBox(box3)->bool', { n: 10 } ], [ 'closestPointToPoint(v3,out:v3)->v3', { n: 14 } ], 'equals(tri)->bool' ],
	Spherical: [ 'set(num:pos,num:angle,num:angle)->this', 'makeSafe()->this', 'setFromVector3(v3)->this ~~', 'setFromCartesianCoords(num,num,num)->this ~~' ],
	Cylindrical: [ 'set(num:pos,num:angle,num)->this', 'setFromVector3(v3)->this ~', 'setFromCartesianCoords(num,num,num)->this ~' ],
	Line3: [ 'getCenter(out:v3)->v3', 'delta(out:v3)->v3', 'distanceSq()->num', 'distance()->num', 'at(num,out:v3)->v3',
		'closestPointToPointParameter(v3,bool)->num', 'closestPointToPoint(v3,bool,out:v3)->v3', 'applyMatrix4(m4:trs)->this', 'equals(line3)->bool' ],
	MathUtils: [ 'clamp(num,num,num)->num', [ 'euclideanModulo(num,num)->num', { extra: [ X( undefined, - 1, 3 ), X( undefined, 7, 3 ), X( undefined, - 7.5, 2 ), X( undefined, 5, - 3 ), X( undefined, 3, 3 ), X( undefined, 1, 0 ) ] } ],
		'mapLinear(num,num,num,num,num)->num', 'inverseLerp(num,num,num)->num', 'lerp(num,num,num:unit)->num', 'damp(num,num,num:pos,num:unit)->num ~',
		[ 'pingpong(num,num:pos)->num', { extra: [ X( undefined, 2.5, 1 ), X( undefined, - 0.5, 1 ), X( undefined, 7, 3 ), X( undefined, 3, 3 ) ] } ],
		[ 'smoothstep(num,num,num)->num', { gen: r => X( undefined, r.f( - 2, 12 ), r.f( 0, 4 ), r.f( 5, 10 ) ) } ],
		[ 'smootherstep(num,num,num)->num', { gen: r => X( undefined, r.f( - 2, 12 ), r.f( 0, 4 ), r.f( 5, 10 ) ) } ],
		'degToRad(num)->num', 'radToDeg(num)->num',
		[ 'isPowerOfTwo(int:pos)->bool', { edge: 0, extra: [ 0, 1, 2, 3, 4, 1024, 1023, 65536 ].map( n => X( undefined, n ) ) } ],
		[ 'ceilPowerOfTwo(int:pos)->num ~', { edge: 0, extra: [ 1, 2, 3, 4, 5, 1023, 1024, 1025 ].map( n => X( undefined, n ) ) } ],
		[ 'floorPowerOfTwo(int:pos)->num ~', { edge: 0, extra: [ 1, 2, 3, 4, 5, 1023, 1024, 1025 ].map( n => X( undefined, n ) ) } ],
		[ 'seededRandom(int:pos)->num', { edge: 0, n: 10, extra: [ X( undefined, 0 ), X( undefined, 1 ), X( undefined, 2147483647 ) ] } ],
		'setQuaternionFromProperEuler(out:quat,num:angle,num:angle,num:angle,porder)->outs ~' ],
};

// ---------------------------------------------------------------- compile

const TOL = { '': 'exact', '~': 'ulp', '~~': 'cond' };

function parseSpec( cls, entry ) {

	const [ str, opts ] = Array.isArray( entry ) ? entry : [ entry, {} ];
	const m = /^(\w+)(@\w+)?\((.*)\)->(\S+)\s*(~~|~)?$/.exec( str );
	if ( ! m ) throw new Error( 'bad spec ' + str );
	const args = m[ 3 ] === '' ? [] : m[ 3 ].split( ',' ).map( a => {

		if ( a.startsWith( 'out:' ) ) return { out: true, base: a.slice( 4 ), full: a.slice( 4 ) };
		const arr = a.endsWith( '[]' ); const core = arr ? a.slice( 0, - 2 ) : a;
		const base = core.split( ':' )[ 0 ] + ( arr ? '[]' : '' );
		return { out: false, base: a.startsWith( 'num[]' ) ? 'num[]' : base, full: a }; // full = generator key

	} );
	const thisType = CLASS_TYPE[ cls ];
	const spec = { op: `${cls}.${m[ 1 ]}${m[ 2 ] || ''}`, cls, method: m[ 1 ], args, ret: m[ 4 ], tol: TOL[ m[ 5 ] || '' ], thisType, thisDom: opts.this || thisType, opts };
	const target = thisType ? THREE[ cls ].prototype : THREE.MathUtils;
	if ( typeof target[ spec.method ] !== 'function' ) throw new Error( 'three has no ' + spec.op );
	return spec;

}

function runSpec( spec, inputs ) {

	const outs = []; let k = 0;
	const args = spec.args.map( a => { if ( a.out ) { const o = TY[ a.base ].make(); outs.push( [ a, o ] ); return o; } return conv( a.base ).from( inputs.args[ k ++ ] ); } );
	let self = null, ret;
	if ( spec.thisType ) { self = TY[ spec.thisType ].from( inputs.this ); ret = self[ spec.method ]( ...args ); } else ret = THREE.MathUtils[ spec.method ]( ...args );
	const serOuts = () => outs.map( ( [ a, o ] ) => TY[ a.base ].to( o ) );
	if ( spec.ret === 'this' ) { if ( ret !== self ) throw new Error( spec.op + ' does not return this' ); return TY[ spec.thisType ].to( self ); }
	if ( spec.ret === 'outs' ) return serOuts();
	if ( spec.ret === 'ret+outs' ) return { ret, outs: serOuts() };
	if ( ret === self && self !== null ) throw new Error( spec.op + ' returns this but spec says ' + spec.ret );
	return conv( spec.ret ).to( ret );

}

export const specs = Object.entries( TABLE ).flatMap( ( [ cls, list ] ) => list.map( e => parseSpec( cls, e ) ) );

export const ops = {};
for ( const s of specs ) {

	if ( ops[ s.op ] ) throw new Error( 'duplicate op ' + s.op );
	ops[ s.op ] = {
		run: inputs => runSpec( s, inputs ), tol: s.tol,
		sig: { kind: 'method', class: s.cls, method: s.method, this: s.thisType, args: s.args.map( a => ( a.out ? 'out:' : '' ) + a.base ), ret: s.ret },
	};

}

// Static helpers that do not fit the receiver/args table.
ops[ 'Quaternion.slerpFlat' ] = { tol: 'cond', sig: { kind: 'custom', inputs: '{src0: quat, src1: quat, t: num}', expected: 'quat' },
	run: ( { src0, src1, t } ) => { const dst = [ 0, 0, 0, 0 ]; Quaternion.slerpFlat( dst, 0, src0, 0, src1, 0, t ); return dst; } };
ops[ 'Quaternion.multiplyQuaternionsFlat' ] = { tol: 'exact', sig: { kind: 'custom', inputs: '{src0: quat, src1: quat}', expected: 'quat' },
	run: ( { src0, src1 } ) => { const dst = [ 0, 0, 0, 0 ]; Quaternion.multiplyQuaternionsFlat( dst, 0, src0, 0, src1, 0 ); return dst; } };

// ---------------------------------------------------------------- case generation

function casesFor( spec ) {

	const r = new Rng( spec.op ), o = spec.opts, out = [];
	const inArgs = spec.args.filter( a => ! a.out );
	const mk = pick => ( { this: spec.thisType ? pick( spec.thisDom ) : undefined, args: inArgs.map( a => pick( a.full ) ) } );
	const n = o.n ?? 6;
	const balanced = spec.ret === 'bool' || spec.ret.endsWith( '?' );
	const cls = inp => { const v = ops[ spec.op ].run( wire( inp ) ); return v === null || v === false ? 0 : 1; };
	const want = [ Math.floor( n / 2 ), Math.ceil( n / 2 ) ];
	for ( let i = 0, tries = 0; i < n; tries ++ ) {

		const inp = o.gen ? o.gen( r, i ) : mk( t => gen( t, r ) );
		if ( balanced && tries < 600 ) { const c = cls( inp ); if ( want[ c ] === 0 ) continue; want[ c ] --; }
		out.push( { inputs: inp, tags: [ 'random' ] } ); i ++;

	}

	const hasPool = [ spec.thisDom, ...inArgs.map( a => a.full ) ].some( t => t && POOL[ t ] );
	const e = o.edge ?? ( hasPool ? 4 : 0 );
	for ( let i = 0; i < e; i ++ ) out.push( { inputs: mk( t => POOL[ t ] ? r.pick( POOL[ t ] ) : gen( t, r ) ), tags: [ 'edge' ] } );
	if ( spec.method === 'equals' ) { const a = gen( spec.thisDom, r ); out.push( { inputs: { this: a, args: [ a ] }, tags: [ 'edge' ] } ); }
	for ( const x of o.extra || [] ) out.push( { inputs: x, tags: [ 'edge', 'hand' ] } );
	return out.map( c => ( { op: spec.op, ...c } ) );

}

export function generate() {

	const files = {};
	for ( const s of specs ) ( files[ s.cls ] ||= [] ).push( ...casesFor( s ) );
	const r = new Rng( 'Quaternion.flat' );
	for ( let i = 0; i < 6; i ++ ) files.Quaternion.push( { op: 'Quaternion.slerpFlat', inputs: { src0: r.unit( 4 ), src1: r.unit( 4 ), t: r.f( 0, 1 ) }, tags: [ 'random' ] } );
	for ( let i = 0; i < 6; i ++ ) files.Quaternion.push( { op: 'Quaternion.multiplyQuaternionsFlat', inputs: { src0: r.unit( 4 ), src1: r.unit( 4 ) }, tags: [ 'random' ] } );
	return Object.entries( files ).map( ( [ file, cases ] ) => ( { area: 'math', file, cases } ) );

}
