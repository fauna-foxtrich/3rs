// random shapes, curves, tubes, extrudes, toShapes; caches of arc lengths edited in between
const T = await import( process.argv[ 2 ] + '/src/Three.js' );
let s = 1; const R = () => ( s = ( s * 1103515245 + 12345 ) % 2147483648 ) / 2147483648, I = n => Math.floor( R() * n );
const A = + process.env.A || 1, B = + process.env.B || 600, V = process.env.V;
const c = () => I( 3 ) ? R() * 20 - 10 : I( 9 ) - 4, v2 = () => new T.Vector2( c(), c() ), v3 = () => new T.Vector3( c(), c(), c() );
const geo = g => { const o = [ g.type, g.groups, g.index ? [ ...g.index.array ] : 0 ]; for ( const n in g.attributes ) o.push( n, g.attributes[ n ].array.constructor.name, [ ...g.attributes[ n ].array ].map( x => Object.is( x, - 0 ) ? '-0' : String( x ) ) ); return o; };
function walk( p, n ) {
	let a; p.moveTo( c(), c() );
	for ( let i = 0; i < n; i ++ ) switch ( I( 8 ) ) {
		case 0: p.bezierCurveTo( c(), c(), c(), c(), c(), c() ); break;
		case 1: p.quadraticCurveTo( c(), c(), c(), c() ); break;
		case 2: p.splineThru( [ v2(), v2(), v2() ] ); break;
		case 3: p.absarc( c(), c(), R() * 4, R() * 6, R() * 6, I( 2 ) === 0 ); break;
		case 4: p.ellipse( c(), c(), R() * 4, R() * 3, 0, R() * 7, I( 2 ) === 0, I( 2 ) * R() ); break;
		default: p.lineTo( c(), c() );
	}
	if ( I( 2 ) ) p.closePath(); return p;
}
function star( p, x, y, r, n, cw ) { for ( let i = 0; i < n; i ++ ) { const a = ( cw ? - i : i ) / n * Math.PI * 2, q = r * ( I( 4 ) ? 1 : 0.5 + R() * 0.5 ); p[ i ? 'lineTo' : 'moveTo' ]( x + Math.cos( a ) * q, y + Math.sin( a ) * q ); } return p; }
function shape() {
	if ( I( 4 ) === 0 ) { const h = walk( new T.Shape(), 2 + I( 8 ) ); if ( I( 2 ) ) h.holes.push( walk( new T.Path(), 3 ) ); return h; }
	const h = star( new T.Shape(), 0, 0, 10, 3 + I( 120 ), I( 2 ) ); for ( let k = I( 4 ); k --; ) h.holes.push( star( new T.Path(), k * 5 - 5, I( 3 ) - 1, 2, 3 + I( 20 ), I( 2 ) ) ); return h;
}
const cu3 = () => { switch ( I( 5 ) ) { case 0: return new T.LineCurve3( v3(), v3() ); case 1: return new T.QuadraticBezierCurve3( v3(), v3(), v3() ); case 2: return new T.CubicBezierCurve3( v3(), v3(), v3(), v3() );
	default: return new T.CatmullRomCurve3( Array.from( { length: 2 + I( 7 ) }, v3 ), I( 2 ) === 0, [ 'centripetal', 'chordal', 'catmullrom' ][ I( 3 ) ], R() ); } };
for ( let seed = A; seed <= B; seed ++ ) {
	s = seed * 7919 + 1; const log = [];
	const cs = [ cu3(), cu3() ], sh = [ shape(), shape() ];
	for ( let k = 0; k < 14; k ++ ) {
		const op = I( 14 ); let r, q = cs[ I( cs.length ) ], h = sh[ I( sh.length ) ];
		try {
			switch ( op ) {
				case 0: r = geo( new T.ShapeGeometry( I( 2 ) ? h : sh, 1 + I( 12 ) ) ); break;
				case 1: case 2: r = geo( new T.ExtrudeGeometry( I( 3 ) ? h : sh, { steps: 1 + I( 4 ), depth: c(), bevelEnabled: I( 2 ) === 0, bevelSegments: I( 4 ), bevelSize: R(), bevelOffset: I( 2 ) * R(), bevelThickness: R(), curveSegments: 1 + I( 9 ), extrudePath: I( 4 ) ? undefined : q } ) ); break;
				case 3: r = geo( new T.TubeGeometry( q, 1 + I( 30 ), R(), 2 + I( 8 ), I( 2 ) === 0 ) ); break;
				case 4: { const f = q.computeFrenetFrames( 1 + I( 20 ), I( 2 ) === 0 ); r = [ f.tangents, f.normals, f.binormals ]; break; }
				case 5: r = q.getSpacedPoints( 1 + I( 20 ) ); break;
				case 6: r = [ q.getLength(), q.getLengths( I( 2 ) ? undefined : 1 + I( 30 ) ) ]; break;
				case 7: { const p = q.points ? q.points[ I( q.points.length ) ] : q.v2; p.set( c(), c(), c() ); if ( I( 2 ) ) q.needsUpdate = true; else if ( I( 2 ) ) q.updateArcLengths(); r = 0; break; }
				case 8: q.arcLengthDivisions = 5 + I( 300 ); r = 0; break;
				case 9: { const e = h.curves[ I( h.curves.length ) ]; if ( e && e.v2 ) e.v2.set( c(), c() ); if ( I( 2 ) ) h.needsUpdate = true; r = h.getLength(); break; }
				case 10: r = [ h.getSpacedPoints( 1 + I( 30 ) ), h.getPoints( 1 + I( 9 ) ) ]; break;
				case 11: r = [ q.getPointAt( R() ), q.getTangentAt( R() ), q.getUtoTmapping( R(), I( 2 ) ? undefined : R() * 3 ) ]; break;
				case 12: { const p = new T.ShapePath(); for ( let i = I( 6 ); i --; ) { p.subPaths.push( I( 5 ) ? star( new T.Path(), c() / 3, c() / 3, 1 + R() * 9, 3 + I( 9 ), I( 2 ) ) : walk( new T.Path(), 5 ) ); } if ( I( 2 ) ) p.userData = { style: { fillRule: 'evenodd' } }; r = p.toShapes( I( 2 ) === 0 ).map( x => x.toJSON() ).map( x => JSON.stringify( x, ( k, v ) => k === 'uuid' ? undefined : v ) ); break; }
				case 13: { const p = h.extractPoints( 1 + I( 9 ) ); r = [ T.ShapeUtils.area( p.shape ), T.ShapeUtils.triangulateShape( p.shape, p.holes ) ]; break; }
			}
		} catch ( e ) { r = 'E ' + e.message; }
		log.push( op + ' ' + JSON.stringify( r ) );
	}
	const H = x => { let h = 0; for ( let i = 0; i < x.length; i ++ ) h = ( h * 31 + x.charCodeAt( i ) ) | 0; return h; };
	if ( V ) log.forEach( ( l, i ) => console.log( seed + '.' + i, H( l ), l.slice( 0, + V ) ) ); else console.log( seed, H( log.join() ) );
}
