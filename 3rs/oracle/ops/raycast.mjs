// Raycaster ops. All rays, near/far and thresholds are explicit in inputs (far = "Infinity" when unbounded).
// Intersections are listed in the order Raycaster returns them: ascending distance, ties in traversal order (stable sort).
import * as THREE from 'three';
import { Rng } from '../lib/prng.mjs';
import { buildGeometry, buildCamera, applyTRS, material, a3 } from '../lib/build.mjs';
import { SHAPES, CURVES, PROFILE } from './geometry.mjs';
import { randomTRS } from './scene.mjs';

const { Vector3, Raycaster, Mesh, Line, LineSegments, LineLoop, Points, Object3D, Group, Vector2 } = THREE;
const v3 = a => new Vector3( a[ 0 ], a[ 1 ], a[ 2 ] );
const KIND = { Mesh, Line, LineSegments, LineLoop, Points, Group };

function buildObject( d ) {

	let o;
	if ( d.kind === 'Group' ) o = new Group();
	else if ( d.kind === 'Mesh' ) o = new Mesh( buildGeometry( d.geometry ), d.materials ? d.materials.map( material ) : material( d.material ) );
	else o = new KIND[ d.kind ]( buildGeometry( d.geometry ) );
	return applyTRS( o, d );

}

function raycaster( inp ) {

	const rc = new Raycaster( v3( inp.ray.origin ), v3( inp.ray.direction ), inp.near, inp.far );
	if ( inp.lineThreshold !== undefined ) rc.params.Line.threshold = inp.lineThreshold;
	if ( inp.pointsThreshold !== undefined ) rc.params.Points.threshold = inp.pointsThreshold;
	return rc;

}

// Only the fields three defines for that object kind are emitted.
function hit( h, objs ) {

	const o = {};
	if ( objs ) o.object = objs.indexOf( h.object );
	o.distance = h.distance;
	if ( h.distanceToRay !== undefined ) o.distanceToRay = h.distanceToRay;
	o.point = a3( h.point );
	if ( h.index !== undefined ) o.index = h.index;
	if ( h.face ) {

		o.faceIndex = h.faceIndex;
		o.face = { a: h.face.a, b: h.face.b, c: h.face.c, normal: a3( h.face.normal ), materialIndex: h.face.materialIndex };
		if ( h.uv ) o.uv = [ h.uv.x, h.uv.y ];
		if ( h.normal ) o.normal = a3( h.normal );
		if ( h.barycoord ) o.barycoord = a3( h.barycoord );

	}

	return o;

}

// { object: {kind, geometry, material(s), position, quaternion|euler, scale}, parent?: {position, quaternion, scale}, ray, near, far, ...thresholds }
function single( inp ) {

	const o = buildObject( inp.object );
	const root = inp.parent ? applyTRS( new Object3D(), inp.parent ).add( o ) : o;
	root.updateMatrixWorld( true );
	return raycaster( inp ).intersectObject( o, false ).map( h => hit( h ) );

}

const HIT_MESH = '[{distance, point: v3, faceIndex, face: {a, b, c, normal: v3, materialIndex}, uv?: v2, normal?: v3, barycoord: v3}]';
const C = ( inputs, expected, run ) => ( { tol: 'ray', sig: { kind: 'custom', inputs, expected }, run } );
export const ops = {
	'Raycaster.intersectMesh': C( '{object: {kind: "Mesh", geometry, material: {side} | materials: [{side}], position, quaternion, scale}, parent?: TRS, ray, near, far}', HIT_MESH, single ),
	'Raycaster.intersectLine': C( '{object: {kind: "Line"|"LineSegments"|"LineLoop", geometry, TRS}, parent?, ray, near, far, lineThreshold}', '[{distance, point: v3 (closest point on the segment, world space), index}]', single ),
	'Raycaster.intersectPoints': C( '{object: {kind: "Points", geometry, TRS}, parent?, ray, near, far, pointsThreshold}', '[{distance, distanceToRay, point: v3, index}]', single ),
	'Raycaster.intersectScene': C( '{objects: [{parent: idx|-1, kind, geometry?, material?, TRS}], ray, near, far, lineThreshold, pointsThreshold, recursive}', '[{object: idx, ...per-kind hit fields}]', inp => {

		const objs = inp.objects.map( buildObject );
		inp.objects.forEach( ( d, i ) => { if ( d.parent >= 0 ) objs[ d.parent ].add( objs[ i ] ); } );
		objs[ 0 ].updateMatrixWorld( true );
		return raycaster( inp ).intersectObject( objs[ 0 ], inp.recursive ).map( h => hit( h, objs ) );

	} ),
	'Raycaster.setFromCamera': { tol: 'ulp', sig: { kind: 'custom', inputs: '{camera, coords: v2 (NDC)}', expected: '{origin: v3, direction: v3}' }, run: inp => {

		const rc = new Raycaster(); rc.setFromCamera( new Vector2( inp.coords[ 0 ], inp.coords[ 1 ] ), buildCamera( inp.camera ) );
		return { origin: a3( rc.ray.origin ), direction: a3( rc.ray.direction ) };

	} },
};

// ---------------------------------------------------------------- generation

const G = ( cls, ...args ) => ( { class: cls, args } );
export const RAY_GEOMETRIES = [
	G( 'BoxGeometry', 1, 2, 3 ), G( 'BoxGeometry', 2, 2, 2, 2, 2, 2 ), G( 'SphereGeometry', 1, 8, 6 ), G( 'PlaneGeometry', 3, 2, 2, 2 ), G( 'CircleGeometry', 1.5, 8 ),
	G( 'RingGeometry', 0.5, 1.5, 8, 1 ), G( 'CylinderGeometry', 1, 1, 2, 8, 1 ), G( 'CylinderGeometry', 0.5, 1, 2, 6, 2, true ), G( 'ConeGeometry', 1, 2, 8 ),
	G( 'CapsuleGeometry', 0.5, 1, 2, 6 ), G( 'TorusGeometry', 1, 0.4, 6, 8 ), G( 'TorusKnotGeometry', 1, 0.3, 24, 4 ), G( 'TetrahedronGeometry', 1 ),
	G( 'OctahedronGeometry', 1 ), G( 'IcosahedronGeometry', 1 ), G( 'DodecahedronGeometry', 1 ), G( 'IcosahedronGeometry', 1.5, 1 ),
	G( 'PolyhedronGeometry', [ 1, 1, 1, - 1, - 1, 1, - 1, 1, - 1, 1, - 1, - 1 ], [ 2, 1, 0, 0, 3, 2, 1, 3, 0, 2, 3, 1 ], 1.2, 1 ),
	G( 'LatheGeometry', PROFILE, 6 ), G( 'TubeGeometry', CURVES.catmull, 8, 0.3, 5, false ), G( 'ShapeGeometry', SHAPES.holed ),
	G( 'ExtrudeGeometry', SHAPES.ell, { depth: 1, bevelEnabled: false } ), G( 'ExtrudeGeometry', SHAPES.triangle, { depth: 0.5, bevelEnabled: true, bevelThickness: 0.1, bevelSize: 0.1, bevelSegments: 1 } ),
];

// A ray aimed at (or near) the world-space bounding sphere of obj.
function aim( r, desc, parent, spread = 0.7 ) {

	const o = buildObject( desc ); const root = parent ? applyTRS( new Object3D(), parent ).add( o ) : o; root.updateMatrixWorld( true );
	o.geometry.computeBoundingSphere();
	const s = o.geometry.boundingSphere.clone().applyMatrix4( o.matrixWorld );
	let target = s.center.clone().add( v3( r.unit( 3 ) ).multiplyScalar( s.radius * r.f( 0, spread ) ) );
	if ( o.isMesh && spread < 1 && r.bool( 0.75 ) ) { // aim at the centroid of a random face instead, so thin shapes get hit too

		const g = o.geometry, pos = g.attributes.position, nTri = ( g.index ? g.index.count : pos.count ) / 3, f = r.int( 0, nTri - 1 );
		target = new Vector3();
		for ( let k = 0; k < 3; k ++ ) target.add( new Vector3().fromBufferAttribute( pos, g.index ? g.index.getX( 3 * f + k ) : 3 * f + k ) );
		target.multiplyScalar( 1 / 3 ).applyMatrix4( o.matrixWorld );

	}

	const origin = target.clone().add( v3( r.unit( 3 ) ).multiplyScalar( s.radius * r.f( 2, 5 ) + 0.5 ) );
	return { ray: { origin: a3( origin ), direction: a3( target.clone().sub( origin ).normalize() ) }, dist: origin.distanceTo( target ), radius: s.radius };

}

const TRI = { class: 'BufferGeometry', position: [ - 1, - 1, 0, 1, - 1, 0, 0, 1, 0 ], normal: [ 0, 0, 1, 0, 0, 1, 0, 0, 1 ], uv: [ 0, 0, 1, 0, 0.5, 1 ] };
const QUAD = { class: 'BufferGeometry', position: [ - 1, - 1, 0, 1, - 1, 0, 1, 1, 0, - 1, 1, 0 ], normal: [ 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1 ], uv: [ 0, 0, 1, 0, 1, 1, 0, 1 ], index: [ 0, 1, 2, 0, 2, 3 ],
	groups: [ { start: 0, count: 3, materialIndex: 0 }, { start: 3, count: 3, materialIndex: 1 } ] };
const IDT = { position: [ 0, 0, 0 ], quaternion: [ 0, 0, 0, 1 ], scale: [ 1, 1, 1 ] };
const RAY = ( o, d ) => ( { origin: o, direction: d } );

export function generate() {

	const mesh = [], line = [], points = [], scene = [], cam = [];
	const push = ( list, op, inputs, ...tags ) => list.push( { op, inputs, tags } );
	const r = new Rng( 'Raycaster.intersectMesh' );
	const SIDES = [ 'double', 'front', 'back', 'front' ];
	for ( const geometry of RAY_GEOMETRIES ) for ( let i = 0; i < 4; i ++ ) {

		const object = { kind: 'Mesh', geometry, material: { side: SIDES[ i ] }, ...( i === 0 ? IDT : randomTRS( r, { euler: 0, negative: i === 3 ? 0.5 : 0 } ) ) };
		const parent = i === 2 ? randomTRS( r, { euler: 0 } ) : undefined;
		const a = aim( r, object, parent, i === 3 ? 1.1 : 0.6 );
		let near = 0, far = Infinity;
		if ( i === 1 && r.bool( 0.5 ) ) { near = a.dist * r.f( 0.6, 1 ); far = a.dist * r.f( 1, 1.6 ); } // clip window around the object
		push( mesh, 'Raycaster.intersectMesh', { object, parent, ray: a.ray, near, far }, 'random' );

	}

	const M = ( geometry, side, extra = {} ) => ( { kind: 'Mesh', geometry, material: { side }, ...IDT, ...extra } );
	const down = RAY( [ 0, 0, 5 ], [ 0, 0, - 1 ] ), up = RAY( [ 0, 0, - 5 ], [ 0, 0, 1 ] );
	const H = ( object, ray, near = 0, far = Infinity, rest = {} ) => push( mesh, 'Raycaster.intersectMesh', { object, ray, near, far, ...rest }, 'edge', 'hand' );
	for ( const side of [ 'front', 'back', 'double' ] ) { H( M( TRI, side ), down ); H( M( TRI, side ), up ); }
	H( M( TRI, 'double' ), RAY( [ - 1, - 1, 5 ], [ 0, 0, - 1 ] ) ); // exactly through a vertex
	H( M( TRI, 'double' ), RAY( [ 0, - 1, 5 ], [ 0, 0, - 1 ] ) ); // exactly on an edge
	H( M( TRI, 'double' ), RAY( [ 0, 1.0000001, 5 ], [ 0, 0, - 1 ] ) ); // just outside the apex
	H( M( TRI, 'double' ), RAY( [ - 5, 0, 0 ], [ 1, 0, 0 ] ) ); // in the triangle's plane
	H( M( TRI, 'double' ), RAY( [ 0, 0, 5 ], [ 1, 0, 0 ] ) ); // parallel, off-plane
	H( M( TRI, 'double' ), RAY( [ 0, 0, 0 ], [ 0, 0, - 1 ] ) ); // origin on the surface
	H( M( TRI, 'double' ), down, 5, Infinity ); H( M( TRI, 'double' ), down, 5.0001, Infinity ); H( M( TRI, 'double' ), down, 0, 5 ); H( M( TRI, 'double' ), down, 0, 4.9999 );
	H( M( TRI, 'front', { scale: [ - 1, 1, 1 ] } ), down ); H( M( TRI, 'front', { scale: [ - 1, 1, 1 ] } ), up ); // mirrored: winding flips
	H( M( TRI, 'double', { scale: [ 0, 0, 0 ] } ), down ); // singular matrixWorld
	H( M( TRI, 'double', { scale: [ 1, 1, 0 ] } ), down );
	H( { kind: 'Mesh', geometry: QUAD, materials: [ { side: 'front' }, { side: 'back' } ], ...IDT }, RAY( [ 0.5, - 0.5, 5 ], [ 0, 0, - 1 ] ) );
	H( { kind: 'Mesh', geometry: QUAD, materials: [ { side: 'front' }, { side: 'back' } ], ...IDT }, RAY( [ - 0.5, 0.5, 5 ], [ 0, 0, - 1 ] ) );
	H( { kind: 'Mesh', geometry: QUAD, materials: [ { side: 'front' }, { side: 'back' } ], ...IDT }, RAY( [ - 0.5, 0.5, - 5 ], [ 0, 0, 1 ] ) );
	H( M( { ...QUAD, groups: undefined }, 'double' ), RAY( [ 0, 0, 5 ], [ 0, 0, - 1 ] ) ); // exactly on the shared diagonal: both triangles report
	H( M( { ...QUAD, groups: undefined, drawRange: { start: 3, count: 3 } }, 'double' ), RAY( [ 0.5, - 0.5, 5 ], [ 0, 0, - 1 ] ) );
	H( M( { ...QUAD, groups: undefined, drawRange: { start: 3, count: 3 } }, 'double' ), RAY( [ - 0.5, 0.5, 5 ], [ 0, 0, - 1 ] ) );
	H( M( { class: 'BufferGeometry', position: TRI.position }, 'double' ), down ); // no uv / normal attributes
	H( M( G( 'BoxGeometry', 2, 2, 2 ), 'double' ), RAY( [ - 5, 0, 0 ], [ 1, 0, 0 ] ) );
	H( M( G( 'BoxGeometry', 2, 2, 2 ), 'front' ), RAY( [ 0, 0, 0 ], [ 1, 0, 0 ] ) ); // from inside
	H( M( G( 'BoxGeometry', 2, 2, 2 ), 'back' ), RAY( [ 0, 0, 0 ], [ 1, 0, 0 ] ) );
	H( M( G( 'BoxGeometry', 2, 2, 2 ), 'double' ), RAY( [ - 5, 5, 0 ], [ 1, 0, 0 ] ) ); // clean miss
	H( M( G( 'BoxGeometry', 2, 2, 2 ), 'double' ), RAY( [ 5, 0, 0 ], [ 1, 0, 0 ] ) ); // pointing away
	H( { kind: 'Mesh', geometry: G( 'BoxGeometry', 2, 2, 2 ), materials: [ 'front', 'back', 'double', 'front', 'back', 'double' ].map( side => ( { side } ) ), ...IDT }, RAY( [ - 5, 0.3, 0.2 ], [ 1, 0, 0 ] ) );
	H( M( G( 'SphereGeometry', 1, 8, 6 ), 'double' ), RAY( [ 0, 5, 0 ], [ 0, - 1, 0 ] ) ); // through both poles (degenerate fans)

	// lines
	const rl = new Rng( 'Raycaster.intersectLine' );
	for ( let i = 0; i < 18; i ++ ) {

		const kind = [ 'Line', 'LineSegments', 'LineLoop' ][ i % 3 ];
		const n = kind === 'LineSegments' ? 2 * rl.int( 2, 4 ) : rl.int( 3, 7 );
		const geometry = { class: 'BufferGeometry', position: rl.f32vec( 3 * n, - 2, 2 ) };
		if ( i % 6 >= 3 ) { geometry.index = []; for ( let k = 0, m = kind === 'LineSegments' ? 6 : 5; k < m; k ++ ) geometry.index.push( rl.int( 0, n - 1 ) ); }
		const object = { kind, geometry, ...( i < 3 ? IDT : randomTRS( rl, { euler: 0, uniform: 1, negative: 0 } ) ) };
		const a = aim( rl, object, undefined, 0.5 );
		push( line, 'Raycaster.intersectLine', { object, ray: a.ray, near: 0, far: Infinity, lineThreshold: a.radius * rl.f( 0.1, 0.5 ) }, 'random' );

	}

	const seg = { class: 'BufferGeometry', position: [ - 1, 0, 0, 1, 0, 0, 1, 2, 0 ] };
	const L = ( kind, geometry, ray, lineThreshold, near = 0, far = Infinity, extra = {} ) => push( line, 'Raycaster.intersectLine', { object: { kind, geometry, ...IDT, ...extra }, ray, near, far, lineThreshold }, 'edge', 'hand' );
	L( 'Line', seg, down, 1 ); L( 'Line', seg, down, 0 ); L( 'Line', seg, RAY( [ 0, 0.5, 5 ], [ 0, 0, - 1 ] ), 0.5 ); L( 'Line', seg, RAY( [ 0, 0.5, 5 ], [ 0, 0, - 1 ] ), 0.4999 );
	L( 'Line', seg, RAY( [ - 5, 0, 0 ], [ 1, 0, 0 ] ), 0.1 ); L( 'LineLoop', seg, RAY( [ 0, 1, 5 ], [ 0, 0, - 1 ] ), 0.1 ); L( 'LineSegments', seg, RAY( [ 1, 1, 5 ], [ 0, 0, - 1 ] ), 0.1 );
	L( 'Line', seg, down, 1, 6, Infinity ); L( 'Line', seg, down, 0.5, 0, Infinity, { scale: [ 2, 2, 2 ] } ); L( 'Line', seg, down, 0.5, 0, Infinity, { scale: [ 1, 3, 0.5 ] } );
	L( 'LineSegments', G( 'EdgesGeometry', G( 'BoxGeometry', 2, 2, 2 ) ), RAY( [ 1, 1, 5 ], [ 0, 0, - 1 ] ), 0.05 );
	L( 'LineSegments', G( 'WireframeGeometry', G( 'PlaneGeometry', 2, 2 ) ), RAY( [ 0.1, 0.1, 5 ], [ 0, 0, - 1 ] ), 0.2 );
	L( 'Line', { class: 'BufferGeometry', position: [ 0, 0, 0 ] }, down, 1 );

	// points
	const rp = new Rng( 'Raycaster.intersectPoints' );
	for ( let i = 0; i < 14; i ++ ) {

		const n = rp.int( 4, 14 );
		const geometry = { class: 'BufferGeometry', position: rp.f32vec( 3 * n, - 2, 2 ) };
		if ( i % 4 === 3 ) { geometry.index = []; for ( let k = 0; k < 6; k ++ ) geometry.index.push( rp.int( 0, n - 1 ) ); }
		const object = { kind: 'Points', geometry, ...( i < 2 ? IDT : randomTRS( rp, { euler: 0, uniform: i % 2 ? 1 : 0, negative: 0 } ) ) };
		const a = aim( rp, object, undefined, 0.4 );
		push( points, 'Raycaster.intersectPoints', { object, ray: a.ray, near: 0, far: Infinity, pointsThreshold: a.radius * rp.f( 0.2, 0.6 ) }, 'random' );

	}

	const pts = { class: 'BufferGeometry', position: [ 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, - 2, 0.25, 0.25, 1 ] };
	const P = ( geometry, ray, pointsThreshold, near = 0, far = Infinity, extra = {} ) => push( points, 'Raycaster.intersectPoints', { object: { kind: 'Points', geometry, ...IDT, ...extra }, ray, near, far, pointsThreshold }, 'edge', 'hand' );
	P( pts, down, 0.1 ); P( pts, down, 1 ); P( pts, down, 0 ); P( pts, down, 2 ); P( pts, up, 1 ); P( pts, down, 1, 4.5, 6 ); P( pts, down, 1, 0, Infinity, { scale: [ 2, 2, 2 ] } );
	P( pts, down, 1, 0, Infinity, { scale: [ 3, 1, 0.5 ] } ); P( pts, RAY( [ 0, 0, 0 ], [ 1, 0, 0 ] ), 0.5 ); P( G( 'OctahedronGeometry', 1 ), RAY( [ 0, 5, 0 ], [ 0, - 1, 0 ] ), 0.01 );

	// mixed scenes
	const rs = new Rng( 'Raycaster.intersectScene' );
	for ( let i = 0; i < 16; i ++ ) {

		const objects = [ { parent: - 1, kind: 'Group', ...( i === 0 ? IDT : randomTRS( rs, { euler: 0, uniform: 1, negative: 0 } ) ) } ];
		for ( let k = rs.int( 3, 6 ); k > 0; k -- ) {

			const t = { ...randomTRS( rs, { euler: 0, uniform: 0.7, negative: 0 } ), position: rs.vec( 3, - 2, 2 ) };
			const parents = objects.map( ( o, j ) => j ).filter( j => objects[ j ].kind === 'Group' || rs.bool( 0.3 ) );
			const parent = rs.pick( parents );
			const kind = rs.pick( [ 'Mesh', 'Mesh', 'Mesh', 'Group', 'Line', 'LineSegments', 'Points' ] );
			if ( kind === 'Group' ) objects.push( { parent, kind, ...t } );
			else if ( kind === 'Mesh' ) objects.push( { parent, kind, geometry: rs.pick( RAY_GEOMETRIES.slice( 0, 17 ) ), material: { side: rs.pick( [ 'front', 'back', 'double' ] ) }, ...t } );
			else objects.push( { parent, kind, geometry: { class: 'BufferGeometry', position: rs.f32vec( 3 * ( kind === 'LineSegments' ? 6 : 5 ), - 1.5, 1.5 ) }, ...t } );

		}

		// aim near one of the leaves so most rays hit something
		const live = objects.map( buildObject ); objects.forEach( ( d, j ) => { if ( d.parent >= 0 ) live[ d.parent ].add( live[ j ] ); } ); live[ 0 ].updateMatrixWorld( true );
		const meshes = live.filter( o => o.isMesh ), leaves = meshes.length && rs.bool( 0.8 ) ? meshes : live.filter( o => o.geometry ), leaf = leaves.length ? rs.pick( leaves ) : null;
		let c = v3( objects[ 0 ].position ), rad = 1;
		if ( leaf ) { leaf.geometry.computeBoundingSphere(); const sph = leaf.geometry.boundingSphere.clone().applyMatrix4( leaf.matrixWorld ); c = sph.center; rad = sph.radius; }
		const origin = c.clone().add( v3( rs.unit( 3 ) ).multiplyScalar( rs.f( 8, 14 ) + rad ) );
		const target = c.clone().add( v3( rs.unit( 3 ) ).multiplyScalar( rad * rs.f( 0, 0.5 ) ) );
		push( scene, 'Raycaster.intersectScene', { objects, ray: RAY( a3( origin ), a3( target.sub( origin ).normalize() ) ), near: 0, far: Infinity, lineThreshold: rs.f( 0.1, 0.4 ), pointsThreshold: rs.f( 0.1, 0.4 ), recursive: i !== 5 }, 'random' );

	}

	const box = side => ( { kind: 'Mesh', geometry: G( 'BoxGeometry', 1, 1, 1 ), material: { side } } );
	const row = [ { parent: - 1, kind: 'Group', ...IDT }, { parent: 0, ...box( 'front' ), ...IDT, position: [ 0, 0, 0 ] }, { parent: 0, ...box( 'double' ), ...IDT, position: [ 3, 0, 0 ] },
		{ parent: 2, ...box( 'back' ), ...IDT, position: [ 3, 0, 0 ] }, { parent: 0, kind: 'Points', geometry: { class: 'BufferGeometry', position: [ - 2, 0, 0 ] }, ...IDT }, { parent: 0, ...box( 'front' ), ...IDT } ];
	for ( const recursive of [ true, false ] ) push( scene, 'Raycaster.intersectScene', { objects: row, ray: RAY( [ - 5, 0, 0 ], [ 1, 0, 0 ] ), near: 0, far: Infinity, lineThreshold: 1, pointsThreshold: 0.1, recursive }, 'edge', 'hand' );
	push( scene, 'Raycaster.intersectScene', { objects: row, ray: RAY( [ - 5, 0, 0 ], [ 1, 0, 0 ] ), near: 5, far: 8, lineThreshold: 1, pointsThreshold: 0.1, recursive: true }, 'edge', 'hand' );

	// setFromCamera
	const rc = new Rng( 'Raycaster.setFromCamera' );
	for ( let i = 0; i < 16; i ++ ) {

		const transform = { position: rc.vec( 3, - 10, 10 ), quaternion: rc.unit( 4 ), scale: [ 1, 1, 1 ] };
		const camera = i % 2 ? { type: 'OrthographicCamera', left: - rc.f( 1, 10 ), right: rc.f( 1, 10 ), top: rc.f( 1, 10 ), bottom: - rc.f( 1, 10 ), near: rc.f( 0.1, 2 ), far: rc.f( 50, 500 ), zoom: rc.pick( [ 1, 2, 0.5 ] ), transform }
			: { type: 'PerspectiveCamera', fov: rc.f( 20, 100 ), aspect: rc.f( 0.5, 2.5 ), near: rc.f( 0.05, 2 ), far: rc.f( 50, 2000 ), zoom: rc.pick( [ 1, 1, 2 ] ), transform };
		push( cam, 'Raycaster.setFromCamera', { camera, coords: i < 2 ? [ 0, 0 ] : rc.vec( 2, - 1, 1 ) }, 'random' );

	}

	for ( const coords of [ [ 0, 0 ], [ 1, 1 ], [ - 1, - 1 ], [ 1, - 1 ] ] ) {

		push( cam, 'Raycaster.setFromCamera', { camera: { type: 'PerspectiveCamera', fov: 50, aspect: 1, near: 0.1, far: 2000 }, coords }, 'edge', 'hand' );
		push( cam, 'Raycaster.setFromCamera', { camera: { type: 'OrthographicCamera', left: - 1, right: 1, top: 1, bottom: - 1, near: 0.1, far: 2000 }, coords }, 'edge', 'hand' );

	}

	return [ { area: 'raycasting', file: 'Mesh', cases: mesh }, { area: 'raycasting', file: 'Line', cases: line }, { area: 'raycasting', file: 'Points', cases: points },
		{ area: 'raycasting', file: 'Scene', cases: scene }, { area: 'raycasting', file: 'Raycaster', cases: cam } ];

}
