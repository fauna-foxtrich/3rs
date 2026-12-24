// Node (V8) timing of the shape builders (src/wasm/solids.js) and of the curve calls trunk already covers, stock JS against
// this tree, interleaved in one process through __3RS.off. Median of N batches of ~8 ms. Prints one line per row.
// usage: node 3rs/shape-test/bench-solids.mjs [samples] [name filter] [--always]   (--always: no minimum sizes, to place them)
// "stock" is off: true, "ours" off: [] ; "trunk" (what the caller had before) is off: [ 'solids' ].
const args = process.argv.slice( 2 ).filter( a => a !== '--always' );
globalThis.__3RS = { alwaysWasm: process.argv.includes( '--always' ) };
const THREE = await import( '../../src/Three.Core.js' );
const SAMPLES = + ( args[ 0 ] || 9 ), FILTER = args[ 1 ] || '';
const now = () => performance.now();
const med = a => a.slice().sort( ( x, y ) => x - y )[ a.length >> 1 ];
let sink = 0;

function time( fn ) { // ms per call

	let n = 1, t0 = now(); sink += fn() ? 1 : 0; let dt = now() - t0;
	n = Math.max( 1, Math.ceil( 8 / Math.max( dt, 0.0005 ) ) );
	t0 = now(); for ( let i = 0; i < n; i ++ ) sink += fn() ? 1 : 0; return ( now() - t0 ) / n;

}

const OFF = [ true, [ 'solids' ], [] ];

function row( name, fn ) {

	if ( FILTER !== '' && ! new RegExp( FILTER ).test( name ) ) return;
	for ( let w = 0; w < 5; w ++ ) for ( const o of OFF ) { __3RS.off = o; time( fn ); }
	const t = [ [], [], [] ];
	for ( let s = 0; s < SAMPLES; s ++ ) for ( let k = 0; k < 3; k ++ ) { const j = ( k + s ) % 3; __3RS.off = OFF[ j ]; t[ j ].push( time( fn ) ); }
	const [ a, b, c ] = t.map( med ), us = x => ( x * 1000 ).toPrecision( 3 ).padStart( 9 );
	console.log( `${name.padEnd( 40 )} stock ${us( a )} us  trunk ${us( b )}  ours ${us( c )}  trunk/ours x${( b / c ).toFixed( 2 )}` );

}

const T = THREE;
for ( const n of [ 3, 5, 8, 12, 16, 32, 256, 4096 ] ) row( `Circle ${n}`, () => new T.CircleGeometry( 1, n ) );
for ( const [ a, b ] of [ [ 3, 1 ], [ 5, 1 ], [ 8, 1 ], [ 32, 1 ], [ 64, 16 ], [ 256, 256 ] ] ) row( `Ring ${a}x${b}`, () => new T.RingGeometry( 0.5, 1, a, b ) );
for ( const [ a, b ] of [ [ 3, 1 ], [ 5, 1 ], [ 8, 1 ], [ 32, 1 ], [ 64, 16 ], [ 256, 256 ] ] ) row( `Cylinder ${a}x${b}`, () => new T.CylinderGeometry( 1, 1, 1, a, b ) );
for ( const [ a, b ] of [ [ 3, 1 ], [ 8, 1 ], [ 32, 1 ] ] ) row( `Cone ${a}x${b}`, () => new T.ConeGeometry( 1, 1, a, b ) );
for ( const [ np, s ] of [ [ 2, 3 ], [ 3, 12 ], [ 10, 32 ], [ 256, 256 ] ] ) {

	const p = Array.from( { length: np }, ( _, i ) => new T.Vector2( Math.sin( i * 0.2 ) + 2, i ) );
	row( `Lathe ${np} pts x ${s}`, () => new T.LatheGeometry( p, s ) );

}

for ( const [ a, b ] of [ [ 1, 3 ], [ 2, 3 ], [ 3, 4 ], [ 3, 6 ], [ 12, 48 ], [ 256, 256 ] ] ) row( `Torus ${a}x${b}`, () => new T.TorusGeometry( 1, 0.4, a, b ) );
for ( const [ a, b ] of [ [ 3, 3 ], [ 8, 4 ], [ 64, 8 ], [ 512, 128 ] ] ) row( `TorusKnot ${a}x${b}`, () => new T.TorusKnotGeometry( 1, 0.4, a, b ) );
for ( const [ a, b ] of [ [ 1, 3 ], [ 4, 8 ], [ 16, 32 ], [ 128, 256 ] ] ) row( `Capsule ${a}x${b}`, () => new T.CapsuleGeometry( 1, 1, a, b ) );
row( 'Tetrahedron 0', () => new T.TetrahedronGeometry( 1, 0 ) );
row( 'Dodecahedron 0', () => new T.DodecahedronGeometry( 1, 0 ) );
for ( const d of [ 0, 1, 4, 16, 64 ] ) row( `Icosahedron ${d}`, () => new T.IcosahedronGeometry( 1, d ) );

const tri = new T.BufferGeometry().setAttribute( 'position', new T.Float32BufferAttribute( [ 0, 0, 0, 1, 0, 0, 0, 1, 0 ], 3 ) );
const sources = { tri, box: new T.BoxGeometry(), 'sphere 8x4': new T.SphereGeometry( 1, 8, 4 ), 'sphere 32x16': new T.SphereGeometry(), 'icosahedron 8 (no index)': new T.IcosahedronGeometry( 1, 8 ), 'sphere 256x128': new T.SphereGeometry( 1, 256, 128 ) };
for ( const k in sources ) row( `Edges ${k}`, () => new T.EdgesGeometry( sources[ k ] ) );
for ( const k in sources ) row( `Wireframe ${k}`, () => new T.WireframeGeometry( sources[ k ] ) );

// curves: what trunk's shape organ covers, and Path.getSpacedPoints, which it does not
const v3 = i => new T.Vector3( Math.sin( i ) * 9, Math.cos( i * 2 ) * 9, i );
const cat = new T.CatmullRomCurve3( Array.from( { length: 8 }, ( _, i ) => v3( i ) ) ), arc = new T.EllipseCurve( 0, 0, 2, 3 );
const cold = c => { c.cacheArcLengths = null; c.cacheLengths = null; return c; };
new T.ShapeGeometry( new T.Shape( [ new T.Vector2( 0, 0 ), new T.Vector2( 1, 0 ), new T.Vector2( 0, 1 ) ] ) ); // hands the curve hooks over
for ( const n of [ 5, 50, 1000 ] ) {

	row( `curve Catmull getPoints ${n}`, () => cat.getPoints( n ) );
	row( `curve Catmull getSpacedPoints ${n}`, () => cold( cat ).getSpacedPoints( n ) );
	row( `curve Catmull frames ${n}`, () => cat.computeFrenetFrames( n ) );
	row( `curve Ellipse getPoints ${n}`, () => arc.getPoints( n ) );

}

const path = new T.Path(); path.moveTo( 0, 0 ).lineTo( 9, 0 ).quadraticCurveTo( 12, 3, 9, 6 ).bezierCurveTo( 6, 9, 3, 3, 0, 6 ).absarc( 0, 3, 3, 1, 4 );
for ( const n of [ 2, 5, 10, 16, 24, 50, 1000 ] ) { row( `path getSpacedPoints ${n}`, () => path.getSpacedPoints( n ) ); row( `path getSpacedPoints ${n} cold`, () => { path.curves.forEach( cold ); return cold( path ).getSpacedPoints( n ); } ); }
if ( sink < 0 ) console.log( sink );
