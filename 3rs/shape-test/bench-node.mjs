// Node (V8) timing of the cases 3rs/reports/shape.md section 9 left unmeasured: TubeGeometry below 64
// segments, ExtrudeGeometry along a path, and the effect of the geom organ on ExtrudeGeometry's
// computeVertexNormals. Interleaved A/B in one process via __3RS.off, median of N batches of ~20 ms.
// usage: node 3rs/shape-test/bench-node.mjs [samples]   (prints one JSON line per row, then a table)
globalThis.__3RS = {};
const THREE = await import( '../../src/Three.js' );
const { shapeStats } = await import( '../../src/wasm/shape.js' );
const SAMPLES = + ( process.argv[ 2 ] || 11 );
const now = () => performance.now();

function time( fn ) { // ms per call
	let n = 1, t0 = now(); fn(); let dt = now() - t0;
	n = Math.max( 1, Math.ceil( 20 / Math.max( dt, 0.0005 ) ) );
	t0 = now(); for ( let i = 0; i < n; i ++ ) fn(); return ( now() - t0 ) / n;
}
const med = a => a.slice().sort( ( x, y ) => x - y )[ a.length >> 1 ];

const rows = [];
function row( group, name, fn, offA = true, offB = undefined ) {
	for ( let w = 0; w < 3; w ++ ) { __3RS.off = offA; fn(); __3RS.off = offB; fn(); }
	const a = [], b = [];
	const c0 = shapeStats.crossings;
	__3RS.off = offB; fn(); const crossings = shapeStats.crossings - c0;
	for ( let s = 0; s < SAMPLES; s ++ ) { __3RS.off = offA; a.push( time( fn ) ); __3RS.off = offB; b.push( time( fn ) ); }
	__3RS.off = undefined;
	const r = { group, name, stock: med( a ), organ: med( b ), speedup: med( a ) / med( b ), crossings };
	rows.push( r ); console.log( JSON.stringify( r ) );
}

let seed = 7; const rnd = () => ( seed = ( seed * 16807 ) % 2147483647 ) / 2147483647;
const cps = []; for ( let i = 0; i < 12; i ++ ) cps.push( new THREE.Vector3( ( rnd() - 0.5 ) * 40, ( rnd() - 0.5 ) * 40, ( rnd() - 0.5 ) * 40 ) );
const cat = new THREE.CatmullRomCurve3( cps ), catClosed = new THREE.CatmullRomCurve3( cps, true );
const quad = new THREE.QuadraticBezierCurve3( cps[ 0 ], cps[ 1 ], cps[ 2 ] );
const line3 = new THREE.LineCurve3( cps[ 0 ], cps[ 1 ] );
const cold = c => { c.cacheArcLengths = null; return c; };

// first touch of the organ (the curve hooks are handed over on the first door call)
new THREE.ShapeGeometry( new THREE.Shape( [ new THREE.Vector2( 0, 0 ), new THREE.Vector2( 1, 0 ), new THREE.Vector2( 0, 1 ) ] ) );

for ( const [ ts, rs ] of [ [ 2, 3 ], [ 4, 4 ], [ 8, 8 ], [ 16, 8 ], [ 32, 8 ], [ 64, 8 ] ] ) {
	row( 'tube', `CatmullRomCurve3, ${ts} x ${rs}`, () => new THREE.TubeGeometry( cold( cat ), ts, 1, rs, false ) );
	row( 'tube', `CatmullRomCurve3 closed, ${ts} x ${rs}`, () => new THREE.TubeGeometry( cold( catClosed ), ts, 1, rs, true ) );
	row( 'tube', `QuadraticBezierCurve3, ${ts} x ${rs}`, () => new THREE.TubeGeometry( cold( quad ), ts, 1, rs, false ) );
	row( 'tube', `LineCurve3, ${ts} x ${rs}`, () => new THREE.TubeGeometry( cold( line3 ), ts, 1, rs, false ) );
}

const star = new THREE.Shape(); for ( let i = 0; i < 10; i ++ ) { const r = i % 2 ? 1 : 2.5, a = i / 10 * Math.PI * 2; i ? star.lineTo( Math.cos( a ) * r, Math.sin( a ) * r ) : star.moveTo( Math.cos( a ) * r, Math.sin( a ) * r ); }
const tri = new THREE.Shape( [ new THREE.Vector2( 0, 0 ), new THREE.Vector2( 1, 0 ), new THREE.Vector2( 0, 1 ) ] );
const round = new THREE.Shape(); round.absarc( 0, 0, 2, 0, Math.PI * 2, false ); const hole = new THREE.Path(); hole.absarc( 0, 0, 1, 0, Math.PI * 2, true ); round.holes.push( hole );
for ( const [ sname, sh ] of [ [ 'triangle', tri ], [ 'star 10', star ], [ 'ring (arc + hole)', round ] ] )
	for ( const steps of [ 1, 8, 64, 400 ] ) {
		row( 'extrudePath', `${sname}, Catmull path, steps ${steps}`, () => new THREE.ExtrudeGeometry( sh, { steps, extrudePath: cold( cat ) } ) );
		row( 'extrudePath', `${sname}, line path, steps ${steps}`, () => new THREE.ExtrudeGeometry( sh, { steps, extrudePath: cold( line3 ) } ) );
	}

// computeVertexNormals: ExtrudeGeometry with every organ off, with only shape on, with shape and geom on
for ( const [ sname, sh, o ] of [ [ 'star 10, bevel', star, { depth: 1, bevelEnabled: true } ], [ 'ring, bevel, 12 segs', round, { depth: 1, bevelEnabled: true, curveSegments: 12 } ], [ 'ring, path 200', round, { steps: 200, extrudePath: cat } ] ] ) {
	row( 'normals', `${sname}: all off vs shape only`, () => new THREE.ExtrudeGeometry( sh, o ), true, [ 'geom' ] );
	row( 'normals', `${sname}: all off vs shape + geom`, () => new THREE.ExtrudeGeometry( sh, o ), true, undefined );
	row( 'normals', `${sname}: shape only vs shape + geom`, () => new THREE.ExtrudeGeometry( sh, o ), [ 'geom' ], undefined );
}
console.log( '\n| group | case | stock ms | 3rs ms | speedup | crossings |\n|---|---|---:|---:|---:|---:|' );
for ( const r of rows ) console.log( `| ${r.group} | ${r.name} | ${r.stock.toFixed( 4 )} | ${r.organ.toFixed( 4 )} | x${r.speedup.toFixed( 2 )} | ${r.crossings} |` );
