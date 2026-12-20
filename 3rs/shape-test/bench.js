// Speed: stock three (__3RS.off = true) against the shape organ, same page, same inputs, JIT warm,
// medians of interleaved samples. Times include every copy in and out of wasm memory and the JS
// objects each API returns. performance.now() is coarse in Chrome (100 us), so each sample is a
// batch of calls lasting at least ~25 ms.
import * as THREE from 'three';
import { FontLoader } from 'three/addons/loaders/FontLoader.js';
import { TextGeometry } from 'three/addons/geometries/TextGeometry.js';
import { SVGLoader } from 'three/addons/loaders/SVGLoader.js';
import { mulberry32, star, convex } from './gen.js';
import { shapeStats, _areaKernel } from '../../src/wasm/shape.js';
import { Earcut } from '../../src/extras/Earcut.js';

const C = globalThis.__3RS;
let SIDE = 'both'; // arg.side 'stock' | 'organ': time one path only (for a page with one module graph, e.g. ?three=pristine)
const median = a => {

	const s = a.slice().sort( ( x, y ) => x - y ); const m = s.length >> 1; return s.length & 1 ? s[ m ] : ( s[ m - 1 ] + s[ m ] ) / 2;

};

let sink = 0;

function sample( f, k ) {

	const t0 = performance.now();
	for ( let i = 0; i < k; i ++ ) sink += f() | 0;
	return ( performance.now() - t0 ) / k;

}

// f returns a number (kept alive in `sink`). Returns medians in ms per call.
function ab( f, opts = {} ) {

	const run = off => {

		C.off = off ? true : undefined;

	};

	const samples = opts.samples || 15;
	// calibrate batch size on the stock path
	run( SIDE !== 'organ' );
	let k = 1;
	for ( ;; ) {

		const t0 = performance.now(); for ( let i = 0; i < k; i ++ ) sink += f() | 0; const dt = performance.now() - t0; if ( dt >= 25 || k >= 1 << 22 ) break; k = dt < 1 ? k * 16 : Math.ceil( k * 30 / dt );

	}

	// warm both paths
	const warm = opts.warm || Math.max( 3, Math.min( 2000, Math.ceil( 400 / ( 25 / k ) / k ) ) );
	for ( let w = 0; w < warm; w ++ ) {

		if ( SIDE !== 'organ' ) { run( true ); sample( f, k ); }
		if ( SIDE !== 'stock' ) { run( false ); sample( f, k ); }

	}

	const a = [], b = [];
	const c0 = shapeStats.crossings;
	let calls = 0;

	for ( let s = 0; s < samples; s ++ ) {

		if ( SIDE !== 'organ' ) {

			if ( globalThis.gc ) globalThis.gc();
			run( true ); a.push( sample( f, k ) );

		}

		if ( SIDE !== 'stock' ) {

			if ( globalThis.gc ) globalThis.gc();
			run( false ); b.push( sample( f, k ) ); calls += k;

		}

	}

	run( false );
	const stock = a.length ? median( a ) : NaN, mine = b.length ? median( b ) : NaN;
	return { stock, mine, speedup: stock / mine, batch: k, samples, crossingsPerCall: calls ? ( shapeStats.crossings - c0 ) / calls : 0 };

}

export async function run( arg ) {

	const rows = [];
	SIDE = arg.side || 'both';
	const only = arg.only ? new RegExp( arg.only ) : null;
	const row = ( group, name, f, opts ) => {

		if ( only && ! only.test( group + ' ' + name ) ) return;
		const r = ab( f, opts );
		rows.push( { group, name, ...r } );
		console.log( `${group} | ${name} | stock ${r.stock.toPrecision( 4 )} ms | 3rs ${r.mine.toPrecision( 4 )} ms | x${r.speedup.toFixed( 2 )}` );

	};

	const r = mulberry32( 5 );
	const v2 = ring => ring.map( p => new THREE.Vector2( p[ 0 ], p[ 1 ] ) );
	const flat = rings => {

		const data = [], holes = []; let k = 0; rings.forEach( ( g, i ) => {

			if ( i > 0 ) holes.push( k ); for ( const p of g ) data.push( p[ 0 ], p[ 1 ] ); k += g.length;

		} ); return { data, holes };

	};

	// ---- earcut ------------------------------------------------------------------------------------
	for ( const n of arg.earcut || [ 1000, 10000, 100000 ] ) {

		const ring = star( r, n, 0, 0, 500, 1000 );
		const { data } = flat( [ ring ] );
		const contour = v2( ring );
		row( 'earcut', `concave ${n}: Earcut.triangulate( flat )`, () => Earcut.triangulate( data, [] ).length );
		row( 'earcut', `concave ${n}: ShapeUtils.triangulateShape( Vector2[] )`, () => THREE.ShapeUtils.triangulateShape( contour, [] ).length );
		const cv = flat( [ convex( r, n, 0, 0, 1000, 700 ) ] );
		row( 'earcut', `convex ${n}: Earcut.triangulate( flat )`, () => Earcut.triangulate( cv.data, [] ).length );
		const per = Math.max( 3, Math.floor( n * 0.4 / 50 ) );
		const hs = []; for ( let h = 0; h < 50; h ++ ) hs.push( star( r, per, - 360 + ( ( h % 8 ) + 0.5 ) * 90, - 360 + ( Math.floor( h / 8 ) + 0.5 ) * 90, 9, 38 ) );
		const wh = flat( [ star( r, n - per * 50, 0, 0, 800, 1000 ), ...hs ] );
		row( 'earcut', `concave ${n} with 50 holes: Earcut.triangulate( flat )`, () => Earcut.triangulate( wh.data, wh.holes ).length );

	}

	for ( const n of arg.small || [ 3, 4, 6, 8, 12, 16, 24, 32, 48, 64, 128, 256 ] ) {

		const ring = star( r, n, 0, 0, 5, 10 );
		const { data } = flat( [ ring ] );
		const contour = v2( ring );
		row( 'earcut small', `concave ${n}: Earcut.triangulate( flat )`, () => Earcut.triangulate( data, [] ).length );
		row( 'earcut small', `concave ${n}: ShapeUtils.triangulateShape`, () => THREE.ShapeUtils.triangulateShape( contour, [] ).length );

	}

	// ---- ShapeUtils.area (not routed; kernel = copy in + one call) --------------------------------
	for ( const n of [ 8, 64, 1000, 100000 ] ) {

		const contour = v2( star( r, n, 0, 0, 5, 10 ) );
		if ( only && ! only.test( 'area' ) ) continue;
		const res = ab( () => ( C.off === true ? THREE.ShapeUtils.area( contour ) : _areaKernel( contour ) ) );
		rows.push( { group: 'area (unrouted)', name: `ShapeUtils.area ${n} points, kernel = copy + call`, ...res } );

	}

	// ---- text ----------------------------------------------------------------------------------------
	const font = new FontLoader().parse( await ( await fetch( '../../examples/fonts/helvetiker_regular.typeface.json' ) ).json() );
	const lorem = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat. Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur. Excepteur sint occaecat cupidatat non proident, sunt in culpa qui officia deserunt mollit anim id est laborum. 0123456789 & @ % # ? ! ';
	let text = '';
	let glyphs = 0;
	for ( let i = 0; glyphs < ( arg.glyphs || 2000 ); i ++ ) {

		const ch = lorem[ i % lorem.length ]; text += ch; if ( ch !== ' ' ) glyphs ++;

	}

	const shapes = font.generateShapes( text, 10 );
	const slow = { samples: 7, warm: 2 };
	const info = { glyphs, shapes: shapes.length };

	row( 'text', `${glyphs} glyphs: font.generateShapes (toShapes)`, () => font.generateShapes( text, 10 ).length, { samples: 9, warm: 3 } );
	row( 'text', `${glyphs} glyphs: ShapeGeometry( shapes, 12 )`, () => new THREE.ShapeGeometry( shapes, 12 ).attributes.position.count, { samples: 9, warm: 3 } );
	const bevel = { depth: 2, curveSegments: 12, bevelEnabled: true, bevelThickness: 0.3, bevelSize: 0.2, bevelSegments: 3 };
	const noBevel = { depth: 2, curveSegments: 12, bevelEnabled: false };
	row( 'text', `${glyphs} glyphs: ExtrudeGeometry( shapes ), no bevel`, () => new THREE.ExtrudeGeometry( shapes, noBevel ).attributes.position.count, slow );
	row( 'text', `${glyphs} glyphs: ExtrudeGeometry( shapes ), bevel 3 segments`, () => new THREE.ExtrudeGeometry( shapes, bevel ).attributes.position.count, slow );
	row( 'text', `${glyphs} glyphs: TextGeometry, no bevel (shapes + extrude)`, () => new TextGeometry( text, { font, size: 10, ...noBevel } ).attributes.position.count, slow );
	row( 'text', `${glyphs} glyphs: TextGeometry, bevel 3 segments`, () => new TextGeometry( text, { font, size: 10, ...bevel } ).attributes.position.count, slow );
	row( 'text', `${glyphs} glyphs: TextGeometry, curveSegments 4, no bevel`, () => new TextGeometry( text, { font, size: 10, depth: 2, curveSegments: 4, bevelEnabled: false } ).attributes.position.count, slow );

	{

		// the part both paths share: computeVertexNormals on the finished geometry
		const g = new THREE.ExtrudeGeometry( shapes, bevel ), g2 = new THREE.ExtrudeGeometry( shapes, noBevel );
		info.bevelVertices = g.attributes.position.count; info.noBevelVertices = g2.attributes.position.count;
		const t = [], t2 = [];
		for ( let i = 0; i < 7; i ++ ) {

			let t0 = performance.now(); g.computeVertexNormals(); t.push( performance.now() - t0 ); t0 = performance.now(); g2.computeVertexNormals(); t2.push( performance.now() - t0 );

		}

		info.computeVertexNormalsBevelMs = median( t ); info.computeVertexNormalsNoBevelMs = median( t2 );

	}

	{

		// one geometry per glyph (many small calls)
		const per = [];
		for ( const ch of 'The quick brown fox jumps over the lazy dog 0123456789'.replace( / /g, '' ) ) per.push( font.generateShapes( ch, 10 ) );
		row( 'text', `${per.length} single-glyph ExtrudeGeometry, bevel`, () => {

			let n = 0; for ( const s of per ) n += new THREE.ExtrudeGeometry( s, bevel ).attributes.position.count; return n;

		} );
		row( 'text', `${per.length} single-glyph ShapeGeometry`, () => {

			let n = 0; for ( const s of per ) n += new THREE.ShapeGeometry( s, 12 ).attributes.position.count; return n;

		} );
		const one = font.generateShapes( 'l', 10 ), eight = font.generateShapes( '8', 10 );
		row( 'text', `one glyph 'l' (${new THREE.ShapeGeometry( one ).attributes.position.count} points): ShapeGeometry`, () => new THREE.ShapeGeometry( one, 12 ).attributes.position.count );
		row( 'text', 'one glyph \'l\': ExtrudeGeometry, no bevel', () => new THREE.ExtrudeGeometry( one, noBevel ).attributes.position.count );
		row( 'text', `one glyph '8' (${new THREE.ShapeGeometry( eight ).attributes.position.count} points): ShapeGeometry`, () => new THREE.ShapeGeometry( eight, 12 ).attributes.position.count );
		row( 'text', 'one glyph \'8\': ExtrudeGeometry, bevel', () => new THREE.ExtrudeGeometry( eight, bevel ).attributes.position.count );
		const tri = new THREE.Shape( [ new THREE.Vector2( 0, 0 ), new THREE.Vector2( 1, 0 ), new THREE.Vector2( 0, 1 ) ] );
		row( 'text', 'triangle Shape: ShapeGeometry', () => new THREE.ShapeGeometry( tri ).attributes.position.count );
		row( 'text', 'triangle Shape: ExtrudeGeometry default', () => new THREE.ExtrudeGeometry( tri ).attributes.position.count );

	}

	// ---- SVG -----------------------------------------------------------------------------------------
	{

		const warn = console.warn; console.warn = () => {};

		const data = new SVGLoader().parse( await ( await fetch( '../../examples/models/svg/tiger.svg' ) ).text() );
		console.warn = warn;
		info.tigerPaths = data.paths.length;
		row( 'svg', `tiger.svg: toShapes on ${data.paths.length} paths`, () => {

			let n = 0; for ( const p of data.paths ) n += p.toShapes().length; return n;

		} );
		const all = []; for ( const p of data.paths ) all.push( ...p.toShapes() );
		row( 'svg', `tiger.svg: ShapeGeometry( ${all.length} shapes )`, () => new THREE.ShapeGeometry( all ).attributes.position.count );
		row( 'svg', `tiger.svg: ExtrudeGeometry( ${all.length} shapes ), no bevel`, () => new THREE.ExtrudeGeometry( all, { depth: 4, bevelEnabled: false } ).attributes.position.count, { samples: 9, warm: 3 } );

	}

	// ---- tube ----------------------------------------------------------------------------------------
	const cps = []; for ( let i = 0; i < 12; i ++ ) cps.push( new THREE.Vector3( ( r() - 0.5 ) * 40, ( r() - 0.5 ) * 40, ( r() - 0.5 ) * 40 ) );
	const cat = new THREE.CatmullRomCurve3( cps ), catClosed = new THREE.CatmullRomCurve3( cps, true );
	const quad = new THREE.QuadraticBezierCurve3( cps[ 0 ], cps[ 1 ], cps[ 2 ] );
	const cold = c => {

		c.cacheArcLengths = null; return c;

	};

	for ( const [ ts, rs ] of arg.tube || [[ 64, 8 ], [ 1000, 8 ], [ 10000, 16 ], [ 100000, 16 ]] ) {

		const o = ts >= 10000 ? { samples: 9, warm: 3 } : {};
		row( 'tube', `CatmullRomCurve3, ${ts} x ${rs}`, () => new THREE.TubeGeometry( cold( cat ), ts, 1, rs, false ).attributes.position.count, o );
		row( 'tube', `CatmullRomCurve3 closed, ${ts} x ${rs}`, () => new THREE.TubeGeometry( cold( catClosed ), ts, 1, rs, true ).attributes.position.count, o );
		row( 'tube', `QuadraticBezierCurve3, ${ts} x ${rs}`, () => new THREE.TubeGeometry( cold( quad ), ts, 1, rs, false ).attributes.position.count, o );

	}

	// ---- curves --------------------------------------------------------------------------------------
	const V2 = () => new THREE.Vector2( ( r() - 0.5 ) * 20, ( r() - 0.5 ) * 20 );
	const curves = {
		LineCurve: new THREE.LineCurve( V2(), V2() ),
		QuadraticBezierCurve: new THREE.QuadraticBezierCurve( V2(), V2(), V2() ),
		CubicBezierCurve: new THREE.CubicBezierCurve( V2(), V2(), V2(), V2() ),
		SplineCurve: new THREE.SplineCurve( [ V2(), V2(), V2(), V2(), V2(), V2() ] ),
		EllipseCurve: new THREE.EllipseCurve( 1, 2, 5, 3, 0.3, 4.1, false, 0 ),
		'EllipseCurve rotated': new THREE.EllipseCurve( 1, 2, 5, 3, 0.3, 4.1, true, 0.7 ),
		CubicBezierCurve3: new THREE.CubicBezierCurve3( cps[ 0 ], cps[ 1 ], cps[ 2 ], cps[ 3 ] ),
		CatmullRomCurve3: cat,
	};

	for ( const [ name, c ] of Object.entries( curves ) ) {

		for ( const d of arg.divs || [ 5, 12, 50, 200, 1000 ] ) row( 'curve getPoints', `${name}.getPoints( ${d} )`, () => c.getPoints( d ).length );
		for ( const d of arg.lengthDivs || [ 50, 200, 1000 ] ) row( 'curve getLengths', `${name}.getLengths( ${d} ), cold`, () => {

			c.needsUpdate = true; return c.getLengths( d ).length;

		} );
		for ( const d of arg.spacedDivs || [ 5, 12, 50, 200, 1000 ] ) row( 'curve getSpacedPoints', `${name}.getSpacedPoints( ${d} ), warm table`, () => {

			c.getLengths(); return c.getSpacedPoints( d ).length;

		} );
		row( 'curve getSpacedPoints', `${name}.getSpacedPoints( 50 ), cold table`, () => {

			c.cacheArcLengths = null; return c.getSpacedPoints( 50 ).length;

		} );

	}

	for ( const [ name, c ] of [[ 'CubicBezierCurve3', curves.CubicBezierCurve3 ], [ 'CatmullRomCurve3', cat ], [ 'CatmullRomCurve3 closed', catClosed ]] ) {

		for ( const s of [ 4, 16, 64, 1000 ] ) row( 'frames', `${name}.computeFrenetFrames( ${s} ), warm table`, () => {

			c.getLengths(); return c.computeFrenetFrames( s, name.endsWith( 'closed' ) ).normals.length;

		} );

	}

	{

		// a glyph-like outline: lines and quadratic curves
		const mk = n => {

			const p = new THREE.Path(); p.moveTo( 0, 0 ); for ( let i = 0; i < n; i ++ ) {

				if ( i % 2 ) p.lineTo( r() * 10, r() * 10 ); else p.quadraticCurveTo( r() * 10, r() * 10, r() * 10, r() * 10 );

			}

			return p;

		};

		for ( const n of arg.pathCurves || [ 1, 2, 4, 8, 20, 100 ] ) {

			const p = mk( n ); row( 'path getPoints', `Path of ${n} curves: getPoints( 12 )`, () => p.getPoints( 12 ).length );

		}

		const lines = new THREE.Path( Array.from( { length: 50 }, V2 ) );
		row( 'path getPoints', 'Path of 49 lines: getPoints()', () => lines.getPoints().length );

	}

	C.off = undefined;
	return { rows, info, sink: sink & 1, stats: { ...shapeStats }, summary: { rows: rows.length, info } };

}
