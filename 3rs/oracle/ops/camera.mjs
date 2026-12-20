// Camera ops. A camera description is { type, ...constructor params, zoom?, filmGauge?, filmOffset?, focalLength?,
// view?: {fullWidth, fullHeight, offsetX, offsetY, width, height}, coordinateSystem?: 2000 (WebGL) | 2001 (WebGPU), transform?: TRS }.
import * as THREE from 'three';
import { Rng } from '../lib/prng.mjs';
import { buildCamera, a3 } from '../lib/build.mjs';

const { Vector2, Vector3, Matrix4, Frustum } = THREE;
const els = m => m.elements.slice(), a2 = v => [ v.x, v.y ];
const C = ( inputs, expected, run, tol = 'ulp' ) => ( { tol, sig: { kind: 'custom', inputs, expected }, run } );

export const ops = {
	'PerspectiveCamera.projection': C( 'camera', '{fov, projectionMatrix, projectionMatrixInverse, effectiveFOV, focalLength, filmWidth, filmHeight, viewBounds: {min: v2, max: v2} at distance 10, viewSize: v2 at distance 10}', inp => {

		const c = buildCamera( { ...inp, type: 'PerspectiveCamera' } );
		const min = new Vector2(), max = new Vector2(); c.getViewBounds( 10, min, max );
		return { fov: c.fov, projectionMatrix: els( c.projectionMatrix ), projectionMatrixInverse: els( c.projectionMatrixInverse ), effectiveFOV: c.getEffectiveFOV(),
			focalLength: c.getFocalLength(), filmWidth: c.getFilmWidth(), filmHeight: c.getFilmHeight(), viewBounds: { min: a2( min ), max: a2( max ) }, viewSize: a2( c.getViewSize( 10, new Vector2() ) ) };

	} ),
	'OrthographicCamera.projection': C( 'camera', '{projectionMatrix, projectionMatrixInverse}', inp => {

		const c = buildCamera( { ...inp, type: 'OrthographicCamera' } );
		return { projectionMatrix: els( c.projectionMatrix ), projectionMatrixInverse: els( c.projectionMatrixInverse ) };

	}, 'exact' ),
	'Camera.project': C( '{camera, point: v3 (world)}', 'v3 (NDC)  = Vector3.project(camera)', inp => a3( new Vector3( ...inp.point ).project( buildCamera( inp.camera ) ) ) ),
	'Camera.unproject': C( '{camera, point: v3 (NDC)}', 'v3 (world)  = Vector3.unproject(camera)', inp => a3( new Vector3( ...inp.point ).unproject( buildCamera( inp.camera ) ) ) ),
	'Camera.frustum': C( '{camera}', '{matrixWorld, matrixWorldInverse, direction: v3 (getWorldDirection), planes: [{normal, constant} x6]}  planes = Frustum.setFromProjectionMatrix(projectionMatrix * matrixWorldInverse, coordinateSystem)', inp => {

		const c = buildCamera( inp.camera );
		const f = new Frustum().setFromProjectionMatrix( new Matrix4().multiplyMatrices( c.projectionMatrix, c.matrixWorldInverse ), c.coordinateSystem, c.reversedDepth );
		return { matrixWorld: els( c.matrixWorld ), matrixWorldInverse: els( c.matrixWorldInverse ), direction: a3( c.getWorldDirection( new Vector3() ) ),
			planes: f.planes.map( p => ( { normal: a3( p.normal ), constant: p.constant } ) ) };

	} ),
};

export function generate() {

	const persp = [], ortho = [], camera = [], push = ( list, op, inputs, ...tags ) => list.push( { op, inputs, tags } );
	const view = ( r ) => { const fullWidth = r.int( 800, 4000 ), fullHeight = r.int( 600, 2200 ), nx = r.int( 1, 3 ), ny = r.int( 1, 3 );
		const width = fullWidth / nx, height = fullHeight / ny; return { fullWidth, fullHeight, offsetX: width * r.int( 0, nx - 1 ), offsetY: height * r.int( 0, ny - 1 ), width, height }; };

	const r = new Rng( 'PerspectiveCamera.projection' );
	const rp = () => { const near = r.f( 0.01, 2 ); return { fov: r.f( 10, 120 ), aspect: r.f( 0.3, 3 ), near, far: near + r.f( 5, 2000 ) }; };
	for ( let i = 0; i < 24; i ++ ) {

		const c = rp();
		if ( i % 2 ) c.zoom = r.f( 0.25, 4 );
		if ( i % 3 === 1 ) c.filmGauge = r.f( 16, 70 );
		if ( i % 3 === 2 ) c.filmOffset = r.f( - 10, 10 );
		if ( i % 4 === 3 ) c.view = view( r );
		if ( i % 5 === 4 ) c.focalLength = r.f( 12, 200 );
		if ( i % 6 >= 4 ) c.coordinateSystem = 2001;
		push( persp, 'PerspectiveCamera.projection', c, 'random' );

	}

	const D = { fov: 50, aspect: 1, near: 0.1, far: 2000 };
	const HP = [ D, { ...D, zoom: 2 }, { ...D, zoom: 0.5 }, { ...D, filmOffset: 5 }, { ...D, filmOffset: - 5, filmGauge: 70 }, { ...D, aspect: 16 / 9 }, { ...D, aspect: 0.5, filmOffset: 3 }, { ...D, focalLength: 35 }, { ...D, focalLength: 50, filmGauge: 70 },
		{ ...D, coordinateSystem: 2001 }, { fov: 90, aspect: 1, near: 1, far: 2 }, { fov: 1, aspect: 1, near: 0.1, far: 1e6 }, { fov: 179, aspect: 1, near: 0.1, far: 10 },
		...[ [ 0, 0 ], [ 1, 0 ], [ 2, 0 ], [ 0, 1 ], [ 1, 1 ], [ 2, 1 ] ].map( ( [ i, j ] ) => ( { ...D, aspect: 3840 / 2160, view: { fullWidth: 5760, fullHeight: 2160, offsetX: 1920 * i, offsetY: 1080 * j, width: 1920, height: 1080 } } ) ),
		{ ...D, zoom: 2, filmOffset: 4, view: { fullWidth: 1000, fullHeight: 500, offsetX: 100, offsetY: 50, width: 300, height: 200 } },
		{ ...D, view: { fullWidth: 1000, fullHeight: 500, offsetX: - 100, offsetY: 450, width: 300, height: 200 }, coordinateSystem: 2001 } ];
	for ( const c of HP ) push( persp, 'PerspectiveCamera.projection', c, 'edge', 'hand' );

	const ro = new Rng( 'OrthographicCamera.projection' );
	const rand = () => { const near = ro.f( 0.01, 2 ); return { left: - ro.f( 0.5, 20 ), right: ro.f( 0.5, 20 ), top: ro.f( 0.5, 20 ), bottom: - ro.f( 0.5, 20 ), near, far: near + ro.f( 5, 2000 ) }; };
	for ( let i = 0; i < 18; i ++ ) {

		const c = rand();
		if ( i % 2 ) c.zoom = ro.f( 0.25, 4 );
		if ( i % 3 === 2 ) c.view = view( ro );
		if ( i % 6 >= 4 ) c.coordinateSystem = 2001;
		push( ortho, 'OrthographicCamera.projection', c, 'random' );

	}

	const O = { left: - 1, right: 1, top: 1, bottom: - 1, near: 0.1, far: 2000 };
	for ( const c of [ O, { ...O, zoom: 2 }, { ...O, zoom: 0.5 }, { ...O, coordinateSystem: 2001 }, { left: 0, right: 800, top: 0, bottom: 600, near: - 1, far: 1 }, { left: 2, right: 5, top: 7, bottom: 3, near: 1, far: 10, zoom: 3 },
		{ ...O, view: { fullWidth: 800, fullHeight: 600, offsetX: 0, offsetY: 0, width: 400, height: 300 } }, { ...O, zoom: 2, view: { fullWidth: 800, fullHeight: 600, offsetX: 400, offsetY: 300, width: 400, height: 300 } },
		{ left: - 4, right: 4, top: 3, bottom: - 3, near: 0, far: 100, view: { fullWidth: 800, fullHeight: 600, offsetX: 200, offsetY: 150, width: 100, height: 100 }, coordinateSystem: 2001 } ] ) push( ortho, 'OrthographicCamera.projection', c, 'edge', 'hand' );

	const rc = new Rng( 'Camera' );
	const cam = i => {

		const transform = { position: rc.vec( 3, - 10, 10 ), quaternion: rc.unit( 4 ), scale: i % 5 === 4 ? rc.vec( 3, 0.5, 2 ) : [ 1, 1, 1 ] };
		const c = i % 3 === 2 ? { type: 'OrthographicCamera', left: - rc.f( 1, 10 ), right: rc.f( 1, 10 ), top: rc.f( 1, 10 ), bottom: - rc.f( 1, 10 ), near: rc.f( 0.1, 2 ), far: rc.f( 50, 500 ) }
			: { type: 'PerspectiveCamera', fov: rc.f( 20, 100 ), aspect: rc.f( 0.5, 2.5 ), near: rc.f( 0.05, 2 ), far: rc.f( 50, 2000 ) };
		if ( i % 4 === 1 ) c.zoom = rc.f( 0.5, 3 );
		if ( i % 4 === 3 ) c.coordinateSystem = 2001;
		return { ...c, transform };

	};
	for ( let i = 0; i < 20; i ++ ) push( camera, 'Camera.project', { camera: cam( i ), point: rc.vec( 3, - 20, 20 ) }, 'random' );
	for ( let i = 0; i < 20; i ++ ) push( camera, 'Camera.unproject', { camera: cam( i ), point: rc.vec( 3, - 1, 1 ) }, 'random' );
	for ( let i = 0; i < 16; i ++ ) push( camera, 'Camera.frustum', { camera: cam( i ) }, 'random' );
	const DC = { type: 'PerspectiveCamera', ...D }, OC = { type: 'OrthographicCamera', ...O };
	for ( const c of [ DC, OC ] ) {

		push( camera, 'Camera.frustum', { camera: c }, 'edge', 'hand' );
		for ( const p of [ [ 0, 0, - 1 ], [ 0, 0, - 0.1 ], [ 0, 0, - 2000 ], [ 0, 0, 0 ], [ 0, 0, 1 ], [ 1, 1, - 5 ] ] ) push( camera, 'Camera.project', { camera: c, point: p }, 'edge', 'hand' );
		for ( const p of [ [ 0, 0, - 1 ], [ 0, 0, 1 ], [ 0, 0, 0 ], [ 1, 1, 1 ], [ - 1, - 1, - 1 ], [ 0.5, - 0.5, 0.5 ] ] ) push( camera, 'Camera.unproject', { camera: c, point: p }, 'edge', 'hand' );

	}

	return [ { area: 'cameras', file: 'PerspectiveCamera', cases: persp }, { area: 'cameras', file: 'OrthographicCamera', cases: ortho }, { area: 'cameras', file: 'Camera', cases: camera } ];

}
