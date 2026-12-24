// CurvePath / Path / Shape.getSpacedPoints (3rs/kernel/src/shape.rs shape_path_spaced): seeded paths of every curve kind,
// compared bit for bit with stock, with the caches both sides leave behind; and the paths that must stay on stock.
export const name = 'solids-paths';

import { coverage } from '../../../src/wasm/shape.js';

export function run( { THREE, rng, record, int, pick, side } ) {

	const T = THREE;
	new T.ShapeGeometry( new T.Shape( [ new T.Vector2( 0, 0 ), new T.Vector2( 1, 0 ), new T.Vector2( 0, 1 ) ] ) ); // hands the curve hooks over

	const list = ( label, fn, sure = false ) => {

		const c = coverage.handled;
		let p;

		try {

			p = fn();

		} catch ( e ) {

			record( label + ' threw', String( e && e.name ) );
			return null;

		}

		if ( sure && side === 'B' && coverage.handled === c ) throw new Error( label + ': the kernel did not answer' );
		record( label + ' kinds', p.map( q => q === null || q === undefined ? '-' : q.constructor.name[ 6 ] ).join( '' ) + ' ' + p.lastIndexOf( p[ 0 ] ) );
		record( label, p.map( q => q === null || q === undefined ? null : [ q.x, q.y, q.z ] ) );
		return p;

	};

	const caches = ( label, path ) => record( label + ' caches', [ path.cacheLengths, path.curves.map( c => c.cacheArcLengths ) ] );
	const V2 = () => new T.Vector2( ( rng() - 0.5 ) * 20, ( rng() - 0.5 ) * 20 ), V3 = () => new T.Vector3( ( rng() - 0.5 ) * 20, ( rng() - 0.5 ) * 20, ( rng() - 0.5 ) * 20 );
	const flat = [ () => new T.LineCurve( V2(), V2() ), () => new T.QuadraticBezierCurve( V2(), V2(), V2() ), () => new T.CubicBezierCurve( V2(), V2(), V2(), V2() ), () => new T.SplineCurve( [ V2(), V2(), V2(), V2() ] ),
		() => new T.EllipseCurve( rng(), rng(), rng() * 5, rng() * 5, rng() * 7, rng() * 7, rng() < 0.5, rng() ), () => new T.ArcCurve( 0, 0, rng() * 5, 0, rng() * 9, rng() < 0.5 ), () => { const p = V2(); return new T.LineCurve( p, p.clone() ); } ];
	const solid = [ () => new T.LineCurve3( V3(), V3() ), () => new T.QuadraticBezierCurve3( V3(), V3(), V3() ), () => new T.CubicBezierCurve3( V3(), V3(), V3(), V3() ), () => new T.CatmullRomCurve3( [ V3(), V3(), V3() ], rng() < 0.5, pick( [ 'centripetal', 'chordal', 'catmullrom' ] ) ) ];
	const make = ( Class, kinds, n ) => { const p = new Class(); for ( let i = 0; i < n; i ++ ) p.add( pick( kinds )() ); p.autoClose = rng() < 0.4; return p; };

	for ( let i = 0; i < 60; i ++ ) {

		const p = make( pick( [ T.CurvePath, T.Path, T.Shape ] ), i % 3 === 2 ? solid : flat, 1 + int( 9 ) );
		if ( rng() < 0.3 ) for ( const c of p.curves ) c.arcLengthDivisions = 1 + int( 60 );
		const d = pick( [ 1, 2, 7, 40, 333 ] );
		list( `path ${i} ${d}`, () => p.getSpacedPoints( d ), true );
		list( `path ${i} default`, () => p.getSpacedPoints(), true );
		caches( `path ${i}`, p );

	}

	const one = () => make( T.Path, flat, 4 );
	for ( const d of [ 0, 2.5, - 1, '7', NaN, null ] ) list( `divisions ${typeof d} ${String( d )}`, () => one().getSpacedPoints( d ) );
	list( 'no curves', () => new T.Path().getSpacedPoints( 4 ) );
	{ const p = new T.CurvePath(); p.add( flat[ 1 ]() ); p.add( solid[ 1 ]() ); list( '2D and 3D', () => p.getSpacedPoints( 20 ) ); }
	{ const p = one(); p.curves[ 1 ].v0 = p.curves[ 1 ].v1 = p.curves[ 1 ].v2 = { x: NaN, y: 0 }; list( 'NaN point', () => p.getSpacedPoints( 9 ) ); }
	{ const p = new T.Path().moveTo( 1, 1 ).lineTo( 1, 1 ); list( 'no length', () => p.getSpacedPoints( 5 ), true ); }
	{ const p = one(); p.getSpacedPoints( 3 ); p.curves.push( flat[ 2 ]() ); list( 'curve added after measuring', () => p.getSpacedPoints( 30 ), true ); }

	// stale and tampered caches: stock measures again only the curves points fall on
	{ const p = one(); p.getSpacedPoints( 3 ); p.curves[ 2 ].cacheArcLengths = null; p.curves[ 3 ].needsUpdate = true; list( 'stale curves', () => p.getSpacedPoints( 1 ) ); caches( 'stale curves', p ); record( 'needsUpdate', p.curves.map( c => c.needsUpdate ) ); }
	for ( const bad of [ [ 1, 2, 3, NaN ], [ 4, 3, 2, 1 ], [ 0, 0, 0, 0 ], [ 1, 1, 1, - 1 ], [ 5, 2, 9, 7 ], [ 1, 2, 3, Infinity ] ] ) { const p = one(); p.getSpacedPoints( 3 ); p.cacheLengths = bad; list( `lengths ${bad}`, () => p.getSpacedPoints( 12 ) ); }

	// overridden parts
	const over = ( label, f ) => { const p = one(); f( p ); list( label, () => p.getSpacedPoints( 11 ) ); };
	over( 'own getPoint', p => { p.getPoint = t => new T.Vector2( t, 1 ); } );
	over( 'own getLength', p => { const l = p.getLength; p.getLength = function () { return l.call( this ) / 2; }; } );
	over( 'own getCurveLengths', p => { const l = p.getCurveLengths; p.getCurveLengths = function () { return l.call( this ).map( v => v * 2 ); }; } );
	over( 'own curve getPoint', p => { p.curves[ 1 ].getPoint = t => new T.Vector2( t, 2 ); } );
	over( 'own curve getPointAt', p => { p.curves[ 1 ].getPointAt = t => new T.Vector2( t, 3 ); } );
	over( 'own curve getLength', p => { p.curves[ 1 ].getLength = () => 5; } );
	over( 'own curve getUtoTmapping', p => { p.curves[ 1 ] = new T.QuadraticBezierCurve( V2(), V2(), V2() ); p.curves[ 1 ].getUtoTmapping = u => u * u; } );
	over( 'user curve', p => { p.add( new ( class Wave extends T.Curve { getPoint( t, out = new T.Vector2() ) { return out.set( t, Math.sin( t * 9 ) ); } } )() ); } );
	{ const own = T.CurvePath.prototype.getPoint; T.CurvePath.prototype.getPoint = function ( t ) { return own.call( this, t * 0.5 ); }; try { over( 'patched getPoint', () => {} ); } finally { T.CurvePath.prototype.getPoint = own; } }
	over( 'getter that samples', p => { const q = one(), v = V2(); p.curves[ 0 ] = new T.LineCurve( { get x() { q.getSpacedPoints( 50 ); return 1; }, y: 2, z: 0 }, v ); } );

	// ---- user getters that sample or triangulate something else while the organ reads its input ----
	const busy = ( x, y, z = 0 ) => ( { get x() { nested(); return x; }, y, z } );
	const other = new T.CubicBezierCurve3( V3(), V3(), V3(), V3() ), ring = Array.from( { length: 40 }, ( _, i ) => new T.Vector2( Math.cos( i / 40 * 6.28 ), Math.sin( i / 40 * 6.28 ) ) ), otherShape = new T.Shape( ring );
	let depth = 0;
	const nested = () => { if ( depth > 0 ) return; depth ++; other.getPoints( 60 ); new T.ShapeGeometry( otherShape ); T.ShapeUtils.triangulateShape( ring.slice(), [] ); depth --; };
	const a = V3(), b = V3(), c = V3();
	list( 'busy quadratic getPoints', () => new T.QuadraticBezierCurve3( busy( 1, 2, 3 ), a, busy( 4, 5, 6 ) ).getPoints( 60 ), true );
	list( 'busy quadratic getSpacedPoints', () => new T.QuadraticBezierCurve3( a, busy( 1, 2, 3 ), c ).getSpacedPoints( 60 ), true );
	record( 'busy cubic getLengths', new T.CubicBezierCurve3( a, busy( 1, 2, 3 ), b, c ).getLengths( 80 ) );
	{ const f = new T.CubicBezierCurve3( a, busy( 1, 2, 3 ), b, c ).computeFrenetFrames( 30 ); for ( const k in f ) list( 'busy frames ' + k, () => f[ k ] ); }
	{ const tris = T.ShapeUtils.triangulateShape( ring.map( ( p, i ) => i === 9 ? { get x() { nested(); return p.x; }, y: p.y, equals: () => false } : p ), [] ); record( 'busy triangulateShape', tris ); }
	{ const s = new T.Shape( ring ); s.curves[ 7 ] = new T.LineCurve( busy( 2, 2 ), s.curves[ 7 ].v2 ); const g = new T.ShapeGeometry( [ otherShape, s, otherShape ] ); record( 'busy ShapeGeometry', [ g.index.array, g.attributes.position.array ] ); const e = new T.ExtrudeGeometry( [ s, otherShape ], { depth: 1 } ); record( 'busy ExtrudeGeometry', e.attributes.position.array ); }

	// ... and one that throws half-way: the next call is unharmed
	list( 'throwing point', () => new T.QuadraticBezierCurve3( a, b, { get x() { throw new RangeError( 'no' ); }, y: 0, z: 0 } ).getPoints( 60 ) );
	list( 'after a throwing point', () => new T.QuadraticBezierCurve3( a, b, c ).getPoints( 60 ), true );

	// path lengths from before the last curve shrank: some points fall before its start
	for ( const kind of [ 'spline', 'cubic', 'line' ] ) {

		const v = ( x, y = 0 ) => new T.Vector2( x, y ), p = new T.CurvePath();
		const last = kind === 'spline' ? new T.SplineCurve( [ v( 0 ), v( 5 ), v( 10 ) ] ) : kind === 'cubic' ? new T.CubicBezierCurve( v( 0 ), v( 3 ), v( 6 ), v( 10 ) ) : new T.LineCurve( v( 0 ), v( 10 ) );
		p.add( new T.LineCurve( v( 0 ), v( 10 ) ) ); p.add( last );
		p.getCurveLengths();
		( kind === 'spline' ? last.points[ 2 ] : kind === 'cubic' ? last.v3 : last.v2 ).x = 1;
		last.updateArcLengths();
		list( 'out of date lengths, ' + kind, () => p.getSpacedPoints( 40 ) );

	}

	// a curve through plain { x, y, z }, which have no distanceToSquared, and through points with one of their own
	for ( const type of [ 'centripetal', 'chordal', 'catmullrom' ] ) for ( const own of [ false, true ] ) {

		const points = [ [ 0, 0, 0 ], [ 1, 1, 0 ], [ 2, 0, 1 ], [ 3, 1, 0 ] ].map( ( [ x, y, z ] ) => own ? Object.assign( new T.Vector3( x, y, z ), { distanceToSquared: () => 4 } ) : { x, y, z } );
		list( `${type} ${own ? 'own distance' : 'plain points'}`, () => new T.CatmullRomCurve3( points, false, type ).getPoints( 40 ) );

	}

	// a subclass sees setIndex as stock calls it
	for ( const Class of [ T.TubeGeometry, T.ShapeGeometry ] ) {

		let calls = 0;
		const g = new ( class extends Class { setIndex( i ) { calls ++; return super.setIndex( i ); } } )();
		record( Class.name + ' setIndex', [ calls, g.index.array, g.attributes.position.array ] );

	}

}
