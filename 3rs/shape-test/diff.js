// Differential: stock three (__3RS.off = true) against the shape organ on the same inputs, in one
// page. Every number is compared with Object.is (bit-exact; -0 != 0; NaN == NaN).
import * as THREE from 'three';
import { FontLoader } from 'three/addons/loaders/FontLoader.js';
import { SVGLoader } from 'three/addons/loaders/SVGLoader.js';
import { polygons, mulberry32, countVerts } from './gen.js';
import { shapeStats } from '../../src/wasm/shape.js';
import { Earcut } from '../../src/extras/Earcut.js';

const C = globalThis.__3RS;
const stock = f => {

	C.off = true; try {

		return f();

	} finally {

		C.off = undefined;

	}

};

// run f under both paths; exceptions are results too
function both( f ) {

	let a, b;
	try {

		a = stock( f );

	} catch ( e ) {

		a = { threw: String( e && e.constructor && e.constructor.name ) };

	}

	try {

		b = f();

	} catch ( e ) {

		b = { threw: String( e && e.constructor && e.constructor.name ) };

	}

	return [ a, b ];

}

function same( a, b, path = '' ) {

	if ( typeof a === 'number' || typeof b === 'number' ) return Object.is( a, b ) ? null : `${path}: ${a} vs ${b}`;
	if ( a === null || b === null || a === undefined || b === undefined || typeof a !== 'object' ) return a === b ? null : `${path}: ${a} vs ${b}`;
	if ( ArrayBuffer.isView( a ) || Array.isArray( a ) ) {

		if ( a.constructor !== b.constructor ) return `${path}: ${a.constructor.name} vs ${b.constructor && b.constructor.name}`;
		if ( a.length !== b.length ) return `${path}: length ${a.length} vs ${b.length}`;
		for ( let i = 0; i < a.length; i ++ ) {

			const x = a[ i ], y = b[ i ];
			if ( typeof x === 'number' ) {

				if ( ! Object.is( x, y ) ) return `${path}[${i}]: ${x} vs ${y}`;

			} else {

				const d = same( x, y, `${path}[${i}]` ); if ( d ) return d;

			}

		}

		return null;

	}

	if ( a.constructor !== b.constructor ) return `${path}: class ${a.constructor.name} vs ${b.constructor.name}`;
	const ka = Object.keys( a ), kb = Object.keys( b );
	if ( ka.length !== kb.length ) return `${path}: keys ${ka} vs ${kb}`;
	for ( const k of ka ) {

		const d = same( a[ k ], b[ k ], path + '.' + k ); if ( d ) return d;

	}

	return null;

}

// geometry -> comparable
function geo( g ) {

	const o = { type: g.type, groups: g.groups.map( x => [ x.start, x.count, x.materialIndex ] ), index: g.index ? g.index.array : null, indexClass: g.index ? g.index.constructor.name : null, attrs: {} };
	for ( const k of Object.keys( g.attributes ) ) o.attrs[ k ] = { cls: g.attributes[ k ].constructor.name, itemSize: g.attributes[ k ].itemSize, count: g.attributes[ k ].count, array: g.attributes[ k ].array };
	if ( g.tangents ) o.frames = [ g.tangents, g.normals, g.binormals ];
	return o;

}

const v2 = ring => ring.map( p => new THREE.Vector2( p[ 0 ], p[ 1 ] ) );

function shapeOf( rings ) {

	const s = new THREE.Shape( v2( rings[ 0 ] ) );
	for ( let i = 1; i < rings.length; i ++ ) s.holes.push( new THREE.Path( v2( rings[ i ] ) ) );
	return s;

}

export async function run( arg ) {

	const sections = {};
	const fails = [], threw = [];
	let cur;
	const section = name => {

		cur = sections[ name ] = { cases: 0, failed: 0, kernel: 0, stock: 0, numbers: 0, threw: 0 };

	};

	function check( name, f, count ) {

		const s0 = shapeStats.stock, c0 = shapeStats.crossings;
		const [ a, b ] = both( f );
		const d = same( a, b );
		cur.cases ++;
		if ( shapeStats.crossings > c0 && shapeStats.stock === s0 ) cur.kernel ++; else cur.stock ++;
		if ( count ) cur.numbers += count( a );
		if ( d ) {

			cur.failed ++; if ( fails.length < 40 ) fails.push( name + ' ' + d );

		}

		if ( a && a.threw ) {

			cur.threw ++; if ( threw.length < 40 ) threw.push( name + ' ' + a.threw );

		}

	}

	const flatLen = a => Array.isArray( a ) ? a.length : 0;

	// ---- 1. seeded polygons: earcut index lists ------------------------------------------------
	section( 'earcut polygons' );
	let maxVerts = 0;
	const seeds = arg.seeds || [ 1, 2, 3 ];
	const big = arg.big || [ 10000, 50000, 100000, 200000 ];

	for ( const seed of seeds ) {

		for ( const c of polygons( seed, { cases: arg.cases || 40, big: seed === seeds[ 0 ] ? big : [] } ) ) {

			const n = countVerts( c.rings );
			maxVerts = Math.max( maxVerts, n );
			const data = [], holes = [];
			let k = 0;
			c.rings.forEach( ( g, i ) => {

				if ( i > 0 ) holes.push( k ); for ( const p of g ) data.push( p[ 0 ], p[ 1 ] ); k += g.length;

			} );
			check( `s${seed} ${c.name} Earcut.triangulate`, () => Earcut.triangulate( data, holes ), flatLen );
			check( `s${seed} ${c.name} triangulateShape`, () => THREE.ShapeUtils.triangulateShape( v2( c.rings[ 0 ] ), c.rings.slice( 1 ).map( v2 ) ).flat(), flatLen );
			if ( n <= 600 ) check( `s${seed} ${c.name} Float64Array`, () => Earcut.triangulate( new Float64Array( data ), holes ), flatLen );

		}

	}

	cur.maxVerts = maxVerts;

	// ---- 2. seeded polygons through ShapeGeometry / ExtrudeGeometry ------------------------------
	section( 'polygon geometries' );
	const posLen = g => g.attrs ? g.attrs.position.array.length : 0;

	for ( const c of polygons( 11, { cases: arg.cases || 40, big: [ 10000, 50000 ] } ) ) {

		const n = countVerts( c.rings );
		check( `${c.name} ShapeGeometry`, () => geo( new THREE.ShapeGeometry( shapeOf( c.rings ) ) ), posLen );
		if ( n > 20000 ) continue;
		check( `${c.name} ExtrudeGeometry default`, () => geo( new THREE.ExtrudeGeometry( shapeOf( c.rings ) ) ), posLen );
		check( `${c.name} ExtrudeGeometry flat`, () => geo( new THREE.ExtrudeGeometry( [ shapeOf( c.rings ), shapeOf( c.rings.slice( 0, 1 ) ) ], { bevelEnabled: false, steps: 2, depth: 3.3 } ) ), posLen );
		if ( n <= 2000 ) check( `${c.name} ExtrudeGeometry bevel`, () => geo( new THREE.ExtrudeGeometry( shapeOf( c.rings ), { bevelSegments: 5, bevelSize: 0.37, bevelThickness: 0.9, bevelOffset: - 0.21, steps: 3, depth: 11 } ) ), posLen );

	}

	// ---- 3. fonts: every glyph ---------------------------------------------------------------------
	const captured = [];
	const origToShapes = THREE.ShapePath.prototype.toShapes;
	let capture = false;
	THREE.ShapePath.prototype.toShapes = function () {

		if ( capture ) captured.push( this ); return origToShapes.call( this );

	};

	// toShapes on the same ShapePath under both paths: same shapes, same curve arrays, same holes
	const structure = sp => origToShapes.call( sp ).map( s => [ sp.subPaths.findIndex( p => p.curves === s.curves ), s.holes.map( h => sp.subPaths.findIndex( p => p.curves === h.curves ) ), s.constructor.name, s.holes.map( h => h.constructor.name ) ] );

	const loader = new FontLoader();
	const fontInfo = {};

	for ( const url of arg.fonts ) {

		const font = loader.parse( await ( await fetch( '../../' + url ) ).json() );
		const name = url.split( '/' ).pop().replace( '.typeface.json', '' );
		const glyphs = Object.keys( font.data.glyphs );
		fontInfo[ name ] = glyphs.length;

		section( `font ${name}: toShapes` );
		const perGlyph = [];

		for ( const ch of glyphs ) {

			captured.length = 0;
			capture = true;
			stock( () => font.generateShapes( ch, 100 ) );
			capture = false;
			for ( const sp of captured ) check( `${name} '${ch}' toShapes`, () => structure( sp ), a => Array.isArray( a ) ? a.length : 0 );
			perGlyph.push( ch );

		}

		section( `font ${name}: ShapeGeometry` );
		for ( const ch of perGlyph ) check( `${name} '${ch}' ShapeGeometry`, () => geo( new THREE.ShapeGeometry( font.generateShapes( ch, 100 ), 12 ) ), posLen );

		section( `font ${name}: ExtrudeGeometry` );

		for ( const ch of perGlyph ) {

			check( `${name} '${ch}' Extrude bevel`, () => geo( new THREE.ExtrudeGeometry( font.generateShapes( ch, 100 ), { depth: 20, curveSegments: 4, bevelEnabled: true, bevelThickness: 2, bevelSize: 1.5, bevelSegments: 3 } ) ), posLen );
			check( `${name} '${ch}' Extrude flat`, () => geo( new THREE.ExtrudeGeometry( font.generateShapes( ch, 7.5 ), { depth: 5, bevelEnabled: false } ) ), posLen );

		}

		// a whole string as one geometry (many shapes per call)
		const text = glyphs.join( '' );
		check( `${name} all glyphs, one ShapeGeometry`, () => geo( new THREE.ShapeGeometry( font.generateShapes( text, 10 ), 6 ) ), posLen );
		check( `${name} all glyphs, one ExtrudeGeometry`, () => geo( new THREE.ExtrudeGeometry( font.generateShapes( text, 10 ), { depth: 2, bevelThickness: 0.3, bevelSize: 0.2 } ) ), posLen );

	}

	// ---- 4. SVG files ------------------------------------------------------------------------------
	const svgLoader = new SVGLoader();
	const svgInfo = {};
	const warn = console.warn;
	console.warn = () => {};

	for ( const url of arg.svgs ) {

		const name = url.replace( 'examples/models/svg/', '' );
		let data;
		try {

			data = svgLoader.parse( await ( await fetch( '../../' + url ) ).text() );

		} catch ( e ) {

			svgInfo[ name ] = 'parse threw ' + e.message; continue;

		}

		svgInfo[ name ] = data.paths.length;
		section( `svg ${name}` );

		data.paths.forEach( ( sp, i ) => {

			check( `${name} path ${i} toShapes`, () => structure( sp ), a => Array.isArray( a ) ? a.length : 0 );
			check( `${name} path ${i} createShapes -> ShapeGeometry`, () => geo( new THREE.ShapeGeometry( SVGLoader.createShapes( sp ) ) ), posLen );
			check( `${name} path ${i} createShapes -> ExtrudeGeometry`, () => geo( new THREE.ExtrudeGeometry( SVGLoader.createShapes( sp ), { depth: 4, bevelThickness: 0.5, bevelSize: 0.25, bevelSegments: 2 } ) ), posLen );
			for ( const sub of sp.subPaths ) check( `${name} path ${i} subPath.getPoints`, () => sub.getPoints().map( p => [ p.x, p.y ] ).flat(), flatLen );

		} );

	}

	console.warn = warn;
	THREE.ShapePath.prototype.toShapes = origToShapes;

	// ---- 5. curves -----------------------------------------------------------------------------------
	const r = mulberry32( 99 );
	const R = ( s = 10 ) => ( r() - 0.5 ) * 2 * s;
	const V2 = () => new THREE.Vector2( R(), R() ), V3 = () => new THREE.Vector3( R(), R(), R() );
	const pts = a => a.map( p => p.isVector3 ? [ p.x, p.y, p.z, 3 ] : [ p.x, p.y, 2 ] ).flat();
	const cls = a => a.map( p => p.constructor.name ).join();
	const divs = [ 1, 2, 5, 12, 37, 200, 1000 ];

	const makers = {
		LineCurve: () => new THREE.LineCurve( V2(), V2() ),
		LineCurve3: () => new THREE.LineCurve3( V3(), V3() ),
		QuadraticBezierCurve: () => new THREE.QuadraticBezierCurve( V2(), V2(), V2() ),
		QuadraticBezierCurve3: () => new THREE.QuadraticBezierCurve3( V3(), V3(), V3() ),
		CubicBezierCurve: () => new THREE.CubicBezierCurve( V2(), V2(), V2(), V2() ),
		CubicBezierCurve3: () => new THREE.CubicBezierCurve3( V3(), V3(), V3(), V3() ),
		SplineCurve: () => new THREE.SplineCurve( Array.from( { length: 1 + Math.floor( r() * 9 ) }, V2 ) ),
		'CatmullRomCurve3 centripetal': () => new THREE.CatmullRomCurve3( Array.from( { length: 2 + Math.floor( r() * 9 ) }, V3 ), false, 'centripetal' ),
		'CatmullRomCurve3 centripetal closed': () => new THREE.CatmullRomCurve3( Array.from( { length: 2 + Math.floor( r() * 9 ) }, V3 ), true, 'centripetal' ),
		'CatmullRomCurve3 chordal': () => new THREE.CatmullRomCurve3( Array.from( { length: 2 + Math.floor( r() * 9 ) }, V3 ), r() < 0.5, 'chordal' ),
		'CatmullRomCurve3 catmullrom': () => new THREE.CatmullRomCurve3( Array.from( { length: 2 + Math.floor( r() * 9 ) }, V3 ), r() < 0.5, 'catmullrom', r() ),
		'CatmullRomCurve3 repeated points': () => {

			const a = V3(), b = V3(); return new THREE.CatmullRomCurve3( [ a, a.clone(), b, b.clone(), b.clone(), V3(), a.clone() ], r() < 0.5, r() < 0.5 ? 'centripetal' : 'chordal' );

		},
		EllipseCurve: () => new THREE.EllipseCurve( R(), R(), 1 + r() * 5, 1 + r() * 5, R( 4 ), R( 4 ), r() < 0.5, r() < 0.5 ? 0 : R( 3 ) ),
		ArcCurve: () => new THREE.ArcCurve( R(), R(), 1 + r() * 5, R( 4 ), R( 4 ), r() < 0.5 ),
	};

	for ( const [ name, make ] of Object.entries( makers ) ) {

		section( `curve ${name}` );

		for ( let k = 0; k < ( arg.curves || 25 ); k ++ ) {

			const curve = make();
			const fresh = () => {

				curve.cacheArcLengths = null; curve.needsUpdate = false; return curve;

			};

			for ( const d of divs ) {

				check( `${name}#${k} getPoints(${d})`, () => {

					const a = fresh().getPoints( d ); return [ cls( a ), pts( a ) ];

				}, a => a[ 1 ].length );
				check( `${name}#${k} getLengths(${d})`, () => {

					const c = fresh(); const a = c.getLengths( d ); return [ a, a === c.cacheArcLengths, c.getLengths( d ) === a, c.getLength() ];

				}, a => a[ 0 ].length );
				check( `${name}#${k} getSpacedPoints(${d})`, () => {

					const c = fresh(); const a = c.getSpacedPoints( d ); return [ cls( a ), pts( a ), c.cacheArcLengths ];

				}, a => a[ 1 ].length );

				if ( curve.getPoint( 0 ).isVector3 ) {

					for ( const closed of [ false, true ] ) check( `${name}#${k} computeFrenetFrames(${d},${closed})`, () => {

						const f = fresh().computeFrenetFrames( d, closed ); return [ Object.keys( f ), pts( f.tangents ), pts( f.normals ), pts( f.binormals ) ];

					}, a => a[ 1 ].length * 3 );

				}

			}

			// odd arc-length tables
			check( `${name}#${k} arcLengthDivisions 7`, () => {

				const c = fresh(); c.arcLengthDivisions = 7; const a = pts( c.getSpacedPoints( 9 ) ); c.arcLengthDivisions = 200; return a;

			}, flatLen );
			check( `${name}#${k} updateArcLengths`, () => {

				const c = fresh(); c.getLengths(); c.updateArcLengths(); return [ c.cacheArcLengths, c.needsUpdate ];

			}, a => a[ 0 ].length );

			if ( curve.getPoint( 0 ).isVector3 ) {

				for ( const [ ts, rs, closed ] of [[ 1, 1, false ], [ 3, 2, true ], [ 64, 8, false ], [ 257, 5, true ], [ 5000, 16, false ], [ 9000, 8, true ]] ) {

					const radius = 0.1 + r();
					check( `${name}#${k} TubeGeometry(${ts},${rs},${closed})`, () => geo( new THREE.TubeGeometry( fresh(), ts, radius, rs, closed ) ), posLen );

				}

				const rings = [[[ - 1, - 1 ], [ 1, - 1 ], [ 1.5, 0.5 ], [ 0, 1.2 ], [ - 1, 1 ]], [[ - 0.3, - 0.3 ], [ 0.3, - 0.3 ], [ 0, 0.4 ]]];
				for ( const steps of [ 1, 7, 100 ] ) check( `${name}#${k} Extrude along path, ${steps} steps`, () => geo( new THREE.ExtrudeGeometry( shapeOf( rings ), { extrudePath: fresh(), steps } ) ), posLen );

			}

		}

	}

	// ---- 6. curve paths ------------------------------------------------------------------------------
	section( 'CurvePath / Shape getPoints' );

	function randomPath( P, ellipses ) {

		const p = new P();
		p.moveTo( R(), R() );
		const n = 1 + Math.floor( r() * 12 );

		for ( let i = 0; i < n; i ++ ) {

			const k = r();
			if ( k < 0.3 ) p.lineTo( R(), R() );
			else if ( k < 0.5 ) p.quadraticCurveTo( R(), R(), R(), R() );
			else if ( k < 0.7 ) p.bezierCurveTo( R(), R(), R(), R(), R(), R() );
			else if ( k < 0.8 ) p.splineThru( Array.from( { length: 1 + Math.floor( r() * 5 ) }, V2 ) );
			else if ( k < 0.9 && ellipses ) p.absellipse( R(), R(), 1 + r() * 3, 1 + r() * 3, R( 4 ), R( 4 ), r() < 0.5, r() < 0.5 ? 0 : R( 3 ) );
			else if ( k < 0.95 ) p.lineTo( p.currentPoint.x, p.currentPoint.y ); // zero-length segment
			else if ( p.curves.length > 0 ) p.lineTo( p.curves[ 0 ].getPoint( 0 ).x, p.curves[ 0 ].getPoint( 0 ).y ); // back to the start
			else p.lineTo( R(), R() );

		}

		p.autoClose = r() < 0.5;
		return p;

	}

	for ( let k = 0; k < ( arg.paths || 300 ); k ++ ) {

		const p = randomPath( THREE.Path, k % 3 === 0 );
		for ( const d of [ undefined, 1, 3, 12, 40 ] ) check( `path#${k} getPoints(${d})`, () => {

			const a = p.getPoints( d ); return [ cls( a ), pts( a ), a.length > 1 && a[ a.length - 1 ] === a[ 0 ] ];

		}, a => a[ 1 ].length );
		const s = randomPath( THREE.Shape, true );
		for ( let h = Math.floor( r() * 4 ); h > 0; h -- ) s.holes.push( randomPath( THREE.Path, true ) );
		check( `shape#${k} extractPoints`, () => {

			const e = s.extractPoints( 8 ); return [ pts( e.shape ), e.holes.map( pts ) ];

		}, a => a[ 0 ].length );
		check( `shape#${k} ShapeGeometry`, () => geo( new THREE.ShapeGeometry( s, 1 + ( k % 9 ) ) ), posLen );
		check( `shape#${k} ExtrudeGeometry`, () => geo( new THREE.ExtrudeGeometry( [ s, s ], { curveSegments: 1 + ( k % 9 ), steps: 1 + ( k % 3 ), bevelSegments: k % 4, bevelEnabled: k % 5 !== 0 } ) ), posLen );
		const sp = new THREE.ShapePath();
		for ( let i = 0; i < 1 + k % 7; i ++ ) sp.subPaths.push( randomPath( THREE.Path, k % 2 === 0 ) );
		if ( k % 2 ) sp.userData.style = { fillRule: 'evenodd' };
		check( `shapePath#${k} toShapes`, () => structure( sp ), a => Array.isArray( a ) ? a.length : 0 );

	}

	// ---- 7. inputs the kernel must hand back ---------------------------------------------------------
	section( 'escape hatch' );
	{

		class Wavy extends THREE.Curve {

			getPoint( t, target = new THREE.Vector3() ) {

				return target.set( Math.cos( t * 7 ), Math.sin( t * 5 ), t * 3 );

			}

		}
		class Biased extends THREE.QuadraticBezierCurve3 {

			getPoint( t, target ) {

				return super.getPoint( t * t, target );

			}

		}
		class Slow extends THREE.CubicBezierCurve3 {

			getUtoTmapping( u ) {

				return u;

			}

		}
		const quad = () => new THREE.QuadraticBezierCurve3( new THREE.Vector3( 0, 0, 0 ), new THREE.Vector3( 1, 3, 0 ), new THREE.Vector3( 4, 1, 2 ) );
		const sq = () => shapeOf( [[[ 0, 0 ], [ 4, 0 ], [ 4, 4 ], [ 0, 4 ]], [[ 1, 1 ], [ 2, 1 ], [ 2, 2 ]]] );
		const list = {
			'custom curve tube': () => geo( new THREE.TubeGeometry( new Wavy(), 50, 0.3, 6, false ) ),
			'subclass getPoint tube': () => geo( new THREE.TubeGeometry( new Biased( new THREE.Vector3(), new THREE.Vector3( 1, 2, 3 ), new THREE.Vector3( 3, 0, 1 ) ), 50, 0.3, 6, true ) ),
			'subclass getUtoTmapping': () => {

				const c = new Slow( new THREE.Vector3(), new THREE.Vector3( 1, 2, 3 ), new THREE.Vector3( 3, 0, 1 ), new THREE.Vector3( 5, 5, 5 ) ); return [ pts( c.getSpacedPoints( 9 ) ), geo( new THREE.TubeGeometry( c, 20, 1, 4 ) ) ];

			},
			'own-property getPoint': () => {

				const c = quad(); c.getPoint = function ( t, target = new THREE.Vector3() ) {

					return target.set( t, t * t, 0 );

				};

				return [ pts( c.getPoints( 6 ) ), c.getLengths( 10 ), pts( c.getSpacedPoints( 4 ) ) ];

			},
			'string coordinates': () => {

				const c = quad(); c.v1.x = '2'; return pts( c.getPoints( 4 ) ).map( String );

			},
			'NaN coordinates earcut': () => Earcut.triangulate( [ 0, 0, 1, NaN, 1, 1, 0, 1 ] ),
			'Infinity shape': () => geo( new THREE.ShapeGeometry( shapeOf( [[[ 0, 0 ], [ Infinity, 0 ], [ 1, 1 ]]] ) ) ),
			'dim 3 earcut': () => Earcut.triangulate( [ 0, 0, 9, 4, 0, 9, 4, 4, 9, 0, 4, 9 ], null, 3 ),
			'bad hole indices': () => Earcut.triangulate( [ 0, 0, 4, 0, 4, 4, 0, 4, 1, 1, 2, 1, 2, 2 ], [ 4, 4 ] ),
			'custom UVGenerator': () => geo( new THREE.ExtrudeGeometry( sq(), { UVGenerator: { generateTopUV: () => [ new THREE.Vector2( 1, 2 ), new THREE.Vector2( 3, 4 ), new THREE.Vector2( 5, 6 ) ], generateSideWallUV: () => [ new THREE.Vector2(), new THREE.Vector2(), new THREE.Vector2(), new THREE.Vector2() ] } } ) ),
			'fractional steps': () => geo( new THREE.ExtrudeGeometry( sq(), { steps: 2.5 } ) ),
			'fractional bevelSegments': () => geo( new THREE.ExtrudeGeometry( sq(), { bevelSegments: 2.5 } ) ),
			'fractional curveSegments': () => geo( new THREE.ShapeGeometry( ( () => {

				const s = sq(); s.quadraticCurveTo( 9, 9, 0, 0 ); return s;

			} )(), 3.5 ) ),
			'extrude along custom curve': () => geo( new THREE.ExtrudeGeometry( sq(), { extrudePath: new Wavy(), steps: 12 } ) ),
			'two-point shape': () => geo( new THREE.ShapeGeometry( shapeOf( [[[ 0, 0 ], [ 1, 1 ]]] ) ) ),
			'empty shape': () => geo( new THREE.ShapeGeometry( new THREE.Shape() ) ),
			'empty extrude': () => geo( new THREE.ExtrudeGeometry( new THREE.Shape() ) ),
			'degenerate extrude': () => geo( new THREE.ExtrudeGeometry( shapeOf( [[[ 0, 0 ], [ 0, 0 ], [ 0, 0 ], [ 1e-30, 0 ]]] ) ) ),
			'no shapes': () => [ geo( new THREE.ShapeGeometry( [] ) ), geo( new THREE.ExtrudeGeometry( [] ) ) ],
			'defaults': () => [ geo( new THREE.ShapeGeometry() ), geo( new THREE.ExtrudeGeometry() ), geo( new THREE.TubeGeometry() ) ],
			'swapped triangulator': () => {

				const o = Earcut.triangulate; Earcut.triangulate = () => [ 0, 1, 2 ]; try {

					return THREE.ShapeUtils.triangulateShape( v2( [[ 0, 0 ], [ 4, 0 ], [ 4, 4 ], [ 0, 4 ]] ), [] );

				} finally {

					Earcut.triangulate = o;

				}

			},
			'patched prototype': () => {

				const o = THREE.LineCurve.prototype.getPoint; THREE.LineCurve.prototype.getPoint = function ( t, target = new THREE.Vector2() ) {

					return target.set( t, 1 );

				};

				try {

					return geo( new THREE.ShapeGeometry( sq() ) );

				} finally {

					THREE.LineCurve.prototype.getPoint = o;

				}

			},
			'closed = 1 tube': () => geo( new THREE.TubeGeometry( quad(), 10, 1, 4, 1 ) ),
			'unknown curveType': () => {

				const c = new THREE.CatmullRomCurve3( [ new THREE.Vector3(), new THREE.Vector3( 1, 1, 1 ), new THREE.Vector3( 2, 0, 1 ) ], false, 'centripetal' ); c.getPoint( 0.3 ); c.curveType = 'nope'; return pts( c.getPoints( 5 ) );

			},
			'ShapeUtils.area / isClockWise': () => [ THREE.ShapeUtils.area( v2( [[ 0, 0 ], [ 4, 0 ], [ 4, 4 ], [ 0, 4 ]] ) ), THREE.ShapeUtils.isClockWise( v2( [[ 0, 0 ], [ 0, 4 ], [ 4, 4 ]] ) ) ],
		};
		for ( const [ name, f ] of Object.entries( list ) ) check( name, f );

	}

	let cases = 0, failed = 0, kernel = 0, numbers = 0, threwN = 0;
	for ( const s of Object.values( sections ) ) {

		cases += s.cases; failed += s.failed; kernel += s.kernel; numbers += s.numbers; threwN += s.threw;

	}

	// roll the per-font / per-svg sections up for the summary
	const groups = {};
	for ( const [ name, s ] of Object.entries( sections ) ) {

		const g = name.startsWith( 'font ' ) ? 'fonts: ' + name.split( ': ' )[ 1 ] : name.startsWith( 'svg ' ) ? 'svg files' : name.startsWith( 'curve ' ) ? 'curves' : name;
		const t = groups[ g ] || ( groups[ g ] = { cases: 0, failed: 0, kernel: 0, numbers: 0, threw: 0 } );
		t.cases += s.cases; t.failed += s.failed; t.kernel += s.kernel; t.numbers += s.numbers; t.threw += s.threw;
		if ( s.maxVerts ) t.maxVerts = s.maxVerts;

	}

	return { summary: { cases, failed, kernel, numbers, threw: threwN, threwNames: threw, groups, fails, stats: { ...shapeStats } }, failed, sections, fontInfo, svgInfo };

}
