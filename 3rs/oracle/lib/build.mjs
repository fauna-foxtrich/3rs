// Shared builders: turn wire descriptions into live three.js objects.
import * as THREE from 'three';

const v2 = a => new THREE.Vector2( a[ 0 ], a[ 1 ] ), v3 = a => new THREE.Vector3( a[ 0 ], a[ 1 ], a[ 2 ] );
export const a3 = v => [ v.x, v.y, v.z ];
export const a4 = q => [ q.x, q.y, q.z, q.w ];

// ---- curves and shapes
export function buildCurve( d ) {

	switch ( d.type ) {

		case 'CatmullRomCurve3': return new THREE.CatmullRomCurve3( d.points.map( v3 ), d.closed ?? false, d.curveType ?? 'centripetal', d.tension ?? 0.5 );
		case 'QuadraticBezierCurve3': return new THREE.QuadraticBezierCurve3( v3( d.v0 ), v3( d.v1 ), v3( d.v2 ) );
		case 'CubicBezierCurve3': return new THREE.CubicBezierCurve3( v3( d.v0 ), v3( d.v1 ), v3( d.v2 ), v3( d.v3 ) );
		case 'LineCurve3': return new THREE.LineCurve3( v3( d.v1 ), v3( d.v2 ) );

	}

	throw new Error( 'unknown curve ' + d.type );

}

function applyPathOps( path, ops ) { for ( const [ name, ...args ] of ops ) path[ name ]( ...args ); return path; }

export function buildShape( d ) {

	if ( Array.isArray( d ) ) return d.map( buildShape );
	const shape = d.ops ? applyPathOps( new THREE.Shape(), d.ops ) : new THREE.Shape( d.points.map( v2 ) );
	for ( const h of d.holes || [] ) shape.holes.push( h.ops ? applyPathOps( new THREE.Path(), h.ops ) : new THREE.Path( h.points.map( v2 ) ) );
	return shape;

}

// ---- geometry: { class, args } (constructor arguments, trailing ones omitted => three defaults)
// Structured arguments: LatheGeometry args[0] = [[x,y],...]; TubeGeometry args[0] = curve;
// ShapeGeometry/ExtrudeGeometry args[0] = shape (or array of shapes); Edges/WireframeGeometry args[0] = nested geometry;
// class "BufferGeometry" = raw { position, normal?, uv?, index?, groups?, drawRange? } (attribute values must be float32-representable).
export function buildGeometry( d ) {

	const args = ( d.args || [] ).slice();
	switch ( d.class ) {

		case 'BufferGeometry': {

			const g = new THREE.BufferGeometry();
			g.setAttribute( 'position', new THREE.Float32BufferAttribute( d.position, 3 ) );
			if ( d.normal ) g.setAttribute( 'normal', new THREE.Float32BufferAttribute( d.normal, 3 ) );
			if ( d.uv ) g.setAttribute( 'uv', new THREE.Float32BufferAttribute( d.uv, 2 ) );
			if ( d.index ) g.setIndex( d.index );
			for ( const gr of d.groups || [] ) g.addGroup( gr.start, gr.count, gr.materialIndex );
			if ( d.drawRange ) g.setDrawRange( d.drawRange.start, d.drawRange.count );
			return g;

		}

		case 'LatheGeometry': if ( args.length ) args[ 0 ] = args[ 0 ].map( v2 ); break;
		case 'TubeGeometry': if ( args.length ) args[ 0 ] = buildCurve( args[ 0 ] ); break;
		case 'ShapeGeometry': if ( args.length ) args[ 0 ] = buildShape( args[ 0 ] ); break;
		case 'ExtrudeGeometry':
			if ( args.length ) args[ 0 ] = buildShape( args[ 0 ] );
			if ( args[ 1 ] && args[ 1 ].extrudePath ) args[ 1 ] = { ...args[ 1 ], extrudePath: buildCurve( args[ 1 ].extrudePath ) };
			break;
		case 'EdgesGeometry': case 'WireframeGeometry': args[ 0 ] = buildGeometry( args[ 0 ] ); break;

	}

	if ( ! /Geometry$/.test( d.class ) || typeof THREE[ d.class ] !== 'function' ) throw new Error( 'unknown geometry ' + d.class );
	return new THREE[ d.class ]( ...args );

}

// ---- transforms and scene nodes
export function applyTRS( obj, t ) {

	if ( ! t ) return obj;
	if ( t.position ) obj.position.fromArray( t.position );
	if ( t.euler ) obj.rotation.set( t.euler[ 0 ], t.euler[ 1 ], t.euler[ 2 ], t.euler[ 3 ] );
	else if ( t.quaternion ) obj.quaternion.fromArray( t.quaternion );
	if ( t.scale ) obj.scale.fromArray( t.scale );
	return obj;

}

// nodes: [{ parent: index | -1, type?: 'Object3D' | 'PerspectiveCamera', position, quaternion | euler, scale }]
// A node's parent index is always smaller than its own index; node 0 is the single root.
export function buildNodes( nodes ) {

	const objs = nodes.map( n => applyTRS( n.type === 'PerspectiveCamera' ? new THREE.PerspectiveCamera() : new THREE.Object3D(), n ) );
	nodes.forEach( ( n, i ) => { if ( n.parent >= 0 ) objs[ n.parent ].add( objs[ i ] ); } );
	return objs;

}

// ---- cameras
const SIDE = { front: THREE.FrontSide, back: THREE.BackSide, double: THREE.DoubleSide };
export const material = m => new THREE.MeshBasicMaterial( { side: SIDE[ ( m && m.side ) || 'front' ] } );

export function buildCamera( d ) {

	let cam;
	if ( d.type === 'PerspectiveCamera' ) {

		cam = new THREE.PerspectiveCamera( d.fov, d.aspect, d.near, d.far );
		if ( d.filmGauge !== undefined ) cam.filmGauge = d.filmGauge;
		if ( d.filmOffset !== undefined ) cam.filmOffset = d.filmOffset;
		if ( d.focalLength !== undefined ) cam.setFocalLength( d.focalLength );

	} else if ( d.type === 'OrthographicCamera' ) {

		cam = new THREE.OrthographicCamera( d.left, d.right, d.top, d.bottom, d.near, d.far );

	} else throw new Error( 'unknown camera ' + d.type );
	if ( d.zoom !== undefined ) cam.zoom = d.zoom;
	if ( d.coordinateSystem !== undefined ) cam.coordinateSystem = d.coordinateSystem;
	if ( d.view ) cam.setViewOffset( d.view.fullWidth, d.view.fullHeight, d.view.offsetX, d.view.offsetY, d.view.width, d.view.height );
	applyTRS( cam, d.transform );
	cam.updateProjectionMatrix();
	cam.updateMatrixWorld( true );
	return cam;

}
