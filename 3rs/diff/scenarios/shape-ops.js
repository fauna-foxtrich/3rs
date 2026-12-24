// Organ `shape` under the gate: earcut, shape winding and hole classification, bulk curve sampling, Frenet frames
// and the Shape / Extrude / Tube geometry buffers, on seeded input. One side per call: the harness (../lib.js) flips
// the switch and compares the records bit for bit. The organ's own differential (3rs/shape-test/diff.js) runs the
// same families at 50,000 cases, with every font and SVG file, outside the gate.
export const name = 'shape-ops';

import { polygons, flatten } from '../../shape-test/gen.js';
import { Earcut } from '../../../src/extras/Earcut.js';
import { coverage } from '../../../src/wasm/shape.js';

let font = null;

// FontLoader's createPath, on the typeface JSON directly (examples/jsm cannot be imported without an import map)
function glyphPath( THREE, g, scale ) {

	const path = new THREE.ShapePath();
	if ( ! g.o ) return path;
	const o = g.o.split( ' ' );

	for ( let i = 0, l = o.length; i < l; ) {

		const a = o[ i ++ ];
		if ( a === 'm' ) path.moveTo( o[ i ++ ] * scale, o[ i ++ ] * scale );
		else if ( a === 'l' ) path.lineTo( o[ i ++ ] * scale, o[ i ++ ] * scale );
		else if ( a === 'q' ) {

			const x = o[ i ++ ] * scale, y = o[ i ++ ] * scale; path.quadraticCurveTo( o[ i ++ ] * scale, o[ i ++ ] * scale, x, y );

		} else if ( a === 'b' ) {

			const x = o[ i ++ ] * scale, y = o[ i ++ ] * scale; path.bezierCurveTo( o[ i ++ ] * scale, o[ i ++ ] * scale, o[ i ++ ] * scale, o[ i ++ ] * scale, x, y );

		}

	}

	return path;

}

export async function run( { THREE, rng, record, int, seed, side } ) {

	if ( font === null ) font = await ( await fetch( new URL( '../../../examples/fonts/helvetiker_regular.typeface.json', import.meta.url ) ) ).json();

	// records fn's result, or the error it threw: a throw on both sides must be the same throw
	const guard = ( label, fn ) => {

		try {

			fn();

		} catch ( e ) {

			record( label + ' threw', String( e && e.name ) );

		}

	};

	const geo = ( label, g ) => {

		record( label + ' index', g.index === null ? 'null' : g.index.array.constructor.name );
		if ( g.index !== null ) record( label + ' index', g.index.array );
		for ( const k in g.attributes ) record( label + ' ' + k, g.attributes[ k ].array );
		record( label + ' groups', JSON.stringify( g.groups ) );

	};

	const V2 = () => new THREE.Vector2( ( rng() - 0.5 ) * 20, ( rng() - 0.5 ) * 20 );
	const V3 = () => new THREE.Vector3( ( rng() - 0.5 ) * 20, ( rng() - 0.5 ) * 20, ( rng() - 0.5 ) * 20 );
	const pts = a => a.map( p => [ p.x, p.y, p.z === undefined ? 0 : p.z ] );

	// ---- polygons: Earcut, triangulateShape, area, ShapeGeometry, ExtrudeGeometry ----
	for ( const c of polygons( seed >>> 0, { cases: 3, big: [ 20000 ] } ) ) {

		const flat = flatten( c.rings );
		guard( c.name + ' earcut', () => record( c.name + ' earcut', Earcut.triangulate( flat.data, flat.holes, 2 ) ) );
		const rings = c.rings.map( g => g.map( p => new THREE.Vector2( p[ 0 ], p[ 1 ] ) ) );
		guard( c.name + ' triangulateShape', () => record( c.name + ' triangulateShape', THREE.ShapeUtils.triangulateShape( rings[ 0 ], rings.slice( 1 ) ) ) );
		record( c.name + ' area', THREE.ShapeUtils.area( rings[ 0 ] ) );
		if ( flat.data.length > 4000 ) continue;
		const shape = new THREE.Shape( rings[ 0 ] );
		for ( const h of rings.slice( 1 ) ) shape.holes.push( new THREE.Path( h ) );
		guard( c.name + ' ShapeGeometry', () => geo( c.name + ' ShapeGeometry', new THREE.ShapeGeometry( shape ) ) );
		guard( c.name + ' Extrude', () => geo( c.name + ' Extrude', new THREE.ExtrudeGeometry( shape, { depth: 1 + rng() * 5, steps: 1 + int( 3 ), bevelEnabled: rng() < 0.6, bevelSegments: int( 5 ), bevelThickness: rng(), bevelSize: rng() * 0.5, bevelOffset: rng() - 0.5 } ) ) );

	}

	// ---- curves, every kind: getPoints, getSpacedPoints, getLengths, frames, Tube ----
	const cat = type => new THREE.CatmullRomCurve3( Array.from( { length: 3 + int( 8 ) }, V3 ), rng() < 0.4, type, rng() );
	const curves = {
		LineCurve: () => new THREE.LineCurve( V2(), V2() ),
		QuadraticBezierCurve: () => new THREE.QuadraticBezierCurve( V2(), V2(), V2() ),
		CubicBezierCurve: () => new THREE.CubicBezierCurve( V2(), V2(), V2(), V2() ),
		SplineCurve: () => new THREE.SplineCurve( Array.from( { length: 2 + int( 8 ) }, V2 ) ),
		EllipseCurve: () => new THREE.EllipseCurve( rng() * 4, rng() * 4, 1 + rng() * 9, 1 + rng() * 9, ( rng() - 0.5 ) * 14, ( rng() - 0.5 ) * 14, rng() < 0.5, rng() < 0.5 ? 0 : rng() * 6 ),
		ArcCurve: () => new THREE.ArcCurve( rng() * 4, rng() * 4, 1 + rng() * 9, 0, Math.PI * 2, rng() < 0.5 ),
		LineCurve3: () => new THREE.LineCurve3( V3(), V3() ),
		QuadraticBezierCurve3: () => new THREE.QuadraticBezierCurve3( V3(), V3(), V3() ),
		CubicBezierCurve3: () => new THREE.CubicBezierCurve3( V3(), V3(), V3(), V3() ),
		centripetal: () => cat( 'centripetal' ), chordal: () => cat( 'chordal' ), catmullrom: () => cat( 'catmullrom' ),
	};

	for ( const kind in curves ) {

		for ( let k = 0; k < 6; k ++ ) {

			const c = curves[ kind ]();
			const d = [ 1, 5, 12, 50, 200, 733 ][ k ];
			const l = `${kind} ${d}`;
			record( l + ' getPoints', pts( c.getPoints( d ) ) );
			record( l + ' getLengths', c.getLengths( d ) );
			record( l + ' getSpacedPoints', pts( c.getSpacedPoints( d ) ) );
			record( l + ' getSpacedPoints default', pts( c.getSpacedPoints() ) );

			if ( c.getPoint( 0 ).isVector3 ) {

				const closed = rng() < 0.5;
				const f = c.computeFrenetFrames( d, closed );
				record( l + ' frames', [ pts( f.tangents ), pts( f.normals ), pts( f.binormals ) ] );
				guard( l + ' tube', () => geo( l + ' tube', new THREE.TubeGeometry( c, d, 0.1 + rng(), 3 + int( 9 ), closed ) ) );

			}

		}

	}

	// ---- shapes built from mixed curves, with arcs and holes; extrusion along a path ----
	for ( let s = 0; s < 12; s ++ ) {

		const shape = new THREE.Shape();
		shape.moveTo( 0, 0 );
		for ( let k = 0, n = 2 + int( 8 ); k < n; k ++ ) {

			const a = ( k + 1 ) / n * Math.PI * 2, R = 20 + rng() * 10, x = Math.cos( a ) * R, y = Math.sin( a ) * R;
			const w = int( 5 );
			if ( w === 0 ) shape.lineTo( x, y );
			else if ( w === 1 ) shape.quadraticCurveTo( x * 1.2, y * 0.8, x, y );
			else if ( w === 2 ) shape.bezierCurveTo( x * 1.1, y, x, y * 1.1, x, y );
			else if ( w === 3 ) shape.splineThru( [ new THREE.Vector2( x * 0.5, y * 0.6 ), new THREE.Vector2( x, y ) ] );
			else shape.absarc( x * 0.9, y * 0.9, 1 + rng() * 2, rng() * 6, rng() * 6, rng() < 0.5 );

		}

		for ( let h = 0, nh = int( 4 ); h < nh; h ++ ) {

			const hole = new THREE.Path();
			if ( rng() < 0.5 ) hole.absellipse( ( rng() - 0.5 ) * 10, ( rng() - 0.5 ) * 10, 1 + rng(), 1 + rng(), 0, Math.PI * 2, rng() < 0.5, rng() );
			else hole.moveTo( h * 3, 0 ).lineTo( h * 3 + 1, 0 ).lineTo( h * 3 + 1, 1 ).lineTo( h * 3, 1 );
			shape.holes.push( hole );

		}

		const l = `mixed shape ${s}`;
		const cs = [ 12, 4, 1, 30 ][ s % 4 ];
		record( l + ' getPoints', pts( shape.getPoints( cs ) ) );
		guard( l + ' ShapeGeometry', () => geo( l + ' ShapeGeometry', new THREE.ShapeGeometry( shape, cs ) ) );
		guard( l + ' Extrude', () => geo( l + ' Extrude', new THREE.ExtrudeGeometry( shape, { curveSegments: cs, depth: 2, bevelSegments: 2 } ) ) );
		guard( l + ' Extrude along path', () => geo( l + ' Extrude along path', new THREE.ExtrudeGeometry( shape, { curveSegments: cs, steps: 5 + int( 30 ), extrudePath: cat( 'centripetal' ) } ) ) );
		guard( l + ' Extrude array', () => geo( l + ' Extrude array', new THREE.ExtrudeGeometry( [ shape, shape ], { curveSegments: cs, bevelEnabled: false } ) ) );

	}

	// ---- extrusion: both directions of the outline by both of each hole; the kernel must have made it ----
	for ( let s = 0; s < 8; s ++ ) {

		const ring = ( x, y, r, turn ) => { const p = Array.from( { length: 5 + int( 9 ) }, ( _, i ) => i ); const q = p.map( i => new THREE.Vector2( x + Math.cos( i / p.length * 6.28318 ) * r, y + Math.sin( i / p.length * 6.28318 ) * r ) ); return turn ? q.reverse() : q; };
		const shape = new THREE.Shape( ring( 0, 0, 10, s & 1 ) );
		shape.holes.push( new THREE.Path( ring( - 4, 0, 2, s & 2 ) ), new THREE.Path( ring( 4, 0, 2, s & 4 ) ) );
		const handled = coverage.handled;
		geo( `winding ${s}`, new THREE.ExtrudeGeometry( shape, { depth: 2, steps: 1 + int( 3 ), bevelEnabled: rng() < 0.7, bevelSize: 0.3, bevelSegments: 2 } ) );
		if ( side === 'B' && coverage.handled === handled ) throw new Error( 'shape-ops: the kernel did not extrude the shape with holes' );

	}

	// ---- one font: toShapes (hole / solid classification), ShapeGeometry and ExtrudeGeometry of every glyph ----
	const all = [];

	for ( const ch of Object.keys( font.glyphs ).sort() ) {

		const path = glyphPath( THREE, font.glyphs[ ch ], 0.05 + rng() * 0.1 );
		let shapes;
		guard( 'glyph ' + ch, () => {

			shapes = path.toShapes( rng() < 0.5 );
			record( 'glyph ' + ch + ' toShapes', shapes.map( s => [ s.curves.length, s.holes.map( h => h.curves.length ) ] ) );

		} );
		if ( shapes === undefined || shapes.length === 0 ) continue;
		all.push( ...shapes );
		guard( 'glyph ' + ch + ' ShapeGeometry', () => geo( 'glyph ' + ch + ' ShapeGeometry', new THREE.ShapeGeometry( shapes, 1 + int( 12 ) ) ) );
		guard( 'glyph ' + ch + ' Extrude', () => geo( 'glyph ' + ch + ' Extrude', new THREE.ExtrudeGeometry( shapes, { depth: 1, bevelEnabled: rng() < 0.5, bevelSegments: 3, bevelThickness: 0.2, bevelSize: 0.1 } ) ) );

	}

	geo( 'all glyphs ShapeGeometry', new THREE.ShapeGeometry( all ) );
	geo( 'all glyphs Extrude', new THREE.ExtrudeGeometry( all, { depth: 1 } ) );

}
