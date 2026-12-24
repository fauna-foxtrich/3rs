import { A, B, N, rnd, pick, rep, bad } from './lib.mjs';
const geo = g => ( { t: g.type, i: g.index && [ g.index.constructor.name, g.index.array, g.index.itemSize, g.index.count, g.index.normalized, g.index.version ], a: Object.fromEntries( Object.entries( g.attributes ).map( ( [ k, a ] ) => [ k, [ a.constructor.name, Object.keys( a ).join(), a.array, a.count, a.itemSize ] ] ) ), o: Object.keys( g.attributes ).join(), g: g.groups } );
const num = () => pick( [ 0, - 0, 1, 2, 0.5, - 1, 3.7, 1e-8, 1e30, 1e160, rnd() * 5, rnd() * 100, Infinity, NaN, undefined, - 2.3 ] );
const seg = () => pick( [ undefined, 0, 1, 2, 3, 4, 5, 8, 16, 33, 2.5, - 1, 7.9, 260 ] );
const ang = () => pick( [ undefined, 0, Math.PI, Math.PI * 2, 1.1, - 2, 10 ] );
const C = { CircleGeometry: () => [ num(), seg(), ang(), ang() ], RingGeometry: () => [ num(), num(), seg(), seg(), ang(), ang() ], CylinderGeometry: () => [ num(), num(), num(), seg(), seg(), pick( [ undefined, true, false, 0, 1, null ] ), ang(), ang() ], ConeGeometry: () => [ num(), num(), seg(), seg(), pick( [ true, false ] ) ], TorusGeometry: () => [ num(), num(), seg(), seg(), ang(), ang(), ang() ], TorusKnotGeometry: () => [ num(), num(), seg(), seg(), num(), num() ], CapsuleGeometry: () => [ num(), num(), seg(), seg(), seg() ], IcosahedronGeometry: () => [ num(), pick( [ 0, 1, 2, 3, 7, 1.5, undefined ] ) ], TetrahedronGeometry: () => [ num(), pick( [ 0, 1, 2, 5 ] ) ], OctahedronGeometry: () => [ num(), pick( [ 0, 1, 4 ] ) ], DodecahedronGeometry: () => [ num(), pick( [ 0, 1 ] ) ], SphereGeometry: () => [ num(), seg(), seg(), ang(), ang(), ang(), ang() ], BoxGeometry: () => [ num(), num(), num(), seg(), seg(), seg() ], PlaneGeometry: () => [ num(), num(), seg(), seg() ] };
for ( let it = 0; it < N; it ++ ) for ( const c in C ) {
	const a = C[ c ](); if ( a.filter( x => x === 260 ).length > 1 && rnd() < 0.95 ) continue;
	rep( c, a, t => geo( new t[ c ]( ...a ) ) );
}
for ( let it = 0; it < N; it ++ ) {
	const n = pick( [ 0, 1, 2, 3, 5, 12 ] ), pts = Array.from( { length: n }, () => [ pick( [ 0, 1, rnd() * 3, - 0, 1e200, 1e308 ] ), pick( [ rnd(), 0, - 1e308 ] ) ] ), a = [ seg(), ang(), ang() ];
	rep( 'Lathe', [ pts, a ], t => geo( new t.LatheGeometry( pts.map( p => new t.Vector2( ...p ) ), ...a ) ) );
	const nv = pick( [ 4, 6 ] ), v = Array.from( { length: nv * 3 }, () => pick( [ 0, 1, - 1, - 0, rnd(), 5 ] ) ), ix = Array.from( { length: pick( [ 0, 3, 6, 12, 7 ] ) }, () => Math.floor( rnd() * ( nv + 0.02 ) ) ), d = pick( [ 0, 1, 3, undefined ] ), r = num();
	rep( 'Polyhedron', [ v, ix, r, d ], t => geo( new t.PolyhedronGeometry( v, ix, r, d ) ) );
}
for ( let it = 0; it < N * 4; it ++ ) {
	const nv = pick( [ 3, 6, 9, 30, 12 ] ), q = pick( [ 1, 3, 0.00004, 1e6 ] );
	const arr = Array.from( { length: nv * 4 }, () => pick( [ Math.round( rnd() * 3 ) * q, rnd() * q, - 0, 0, rnd() < .05 ? NaN : 1, rnd() < .03 ? Infinity : 2 ] ) ), is = pick( [ 3, 3, 4, 2 ] );
	const ty = pick( [ 'Float32BufferAttribute', 'Float32BufferAttribute', 'Int16BufferAttribute', 'Float16BufferAttribute' ] );
	const ni = pick( [ 0, 3, 6, 24, 7, 30 ] ), idx = Array.from( { length: ni }, () => Math.floor( rnd() * ( nv + ( rnd() < .03 ? 3 : 0 ) ) ) ), useI = rnd() < .7, it2 = pick( [ 'Uint16BufferAttribute', 'Uint32BufferAttribute', 'Uint8BufferAttribute' ] );
	const gr = rnd() < .4 ? [ [ pick( [ 0, 3, 1 ] ), pick( [ 3, 6, 5, 0, 100 ] ) ], [ pick( [ 0, 6 ] ), pick( [ 6, 3 ] ) ] ] : [], th = pick( [ undefined, 0, 30, - 5, 180, NaN ] ), il = rnd() < .2, nor = rnd() < .1;
	const mk = t => { const g = new t.BufferGeometry(); g.setAttribute( 'position', il ? new t.InterleavedBufferAttribute( new t.InterleavedBuffer( new Float32Array( arr ), 4 ), 3, 0 ) : new t[ ty ]( arr, is, nor ) ); if ( useI ) g.setIndex( new t[ it2 ]( idx, 1 ) ); gr.forEach( x => g.addGroup( x[ 0 ], x[ 1 ], 0 ) ); return g; };
	const info = { nv, is, ty, idx: useI && idx, gr, th, il, arr: arr.slice( 0, 30 ) };
	rep( 'edges', info, t => geo( new t.EdgesGeometry( mk( t ), th ) ) ); rep( 'wire', info, t => geo( new t.WireframeGeometry( mk( t ) ) ) );
}
for ( let it = 0; it < N; it ++ ) {
	const nc = pick( [ 1, 2, 4 ] ), dims = rnd() < .3 ? 3 : 2, kinds = Array.from( { length: nc }, () => [ pick( [ 'Line', 'Quad', 'Cubic', 'Spline' ] ), Array.from( { length: 12 }, () => pick( [ 0, 1, rnd() * 5, rnd() * 9 ] ) ) ] ), div = pick( [ undefined, 0, 1, 20, 40, 101 ] ), auto = rnd() < .2, dup = rnd() < .2, stale = rnd() < .2;
	rep( 'path', { kinds, div, auto, dims }, t => {
		const p = new t.CurvePath(), V = ( o, i ) => dims === 2 ? new t.Vector2( o[ i ], o[ i + 1 ] ) : new t.Vector3( o[ i ], o[ i + 1 ], o[ i + 2 ] );
		new t.Path().moveTo( 0, 0 ).lineTo( 1, 1 ).getPoints(); new t.ShapeGeometry( new t.Shape( [ new t.Vector2(), new t.Vector2( 1, 0 ), new t.Vector2( 1, 1 ) ] ) );
		for ( const [ k, o ] of kinds ) { const q = dims === 3 ? '3' : ''; p.add( k === 'Line' || k === 'Spline' && dims === 3 ? new t[ 'LineCurve' + q ]( V( o, 0 ), dup ? V( o, 0 ) : V( o, 3 ) ) : k === 'Quad' ? new t[ 'QuadraticBezierCurve' + q ]( V( o, 0 ), V( o, 3 ), V( o, 6 ) ) : k === 'Cubic' ? new t[ 'CubicBezierCurve' + q ]( V( o, 0 ), V( o, 3 ), V( o, 6 ), V( o, 9 ) ) : new t.SplineCurve( [ V( o, 0 ), V( o, 3 ), V( o, 6 ) ] ) ); }
		p.autoClose = auto; const out = [ p.getSpacedPoints( div ) ];
		if ( stale ) { const c = p.curves[ 0 ]; ( c.v1 || c.points[ 0 ] ).x += 3; out.push( p.getSpacedPoints( div ) ); c.needsUpdate = true; out.push( p.getSpacedPoints( div ) ); p.updateArcLengths(); out.push( p.getSpacedPoints( div ) ); }
		return out;
	} );
}
const { coverage } = await import( '/home/giblfiz/hearth/3rs-wt/rev2/src/wasm/solids.js' );
console.log( 'done', bad, coverage );
