// random keyframe track / clip operations and random solid builders
await import( './three.mjs' ); const T = await import( 'three' );
let s = 1; const R = () => ( s = ( s * 1103515245 + 12345 ) % 2147483648 ) / 2147483648, I = n => Math.floor( R() * n ), pick = a => a[ I( a.length ) ];
const A = + process.env.A || 1, B = + process.env.B || 1500, V = process.env.V; let msg = 0; console.warn = console.error = () => { msg ++; };
const HS = x => { let h = 0; for ( let i = 0; i < x.length; i ++ ) h = ( h * 31 + x.charCodeAt( i ) ) | 0; return h; };
const f = a => a && ( a.constructor.name + [ ...a ].map( x => Object.is( x, - 0 ) ? '-0' : String( x ) ) );
const geo = g => [ g.type, g.index && f( g.index.array ), Object.entries( g.attributes ).map( ( [ n, a ] ) => [ n, a.itemSize, f( a.array ) ] ), g.groups, JSON.stringify( g.parameters, ( k, v ) => k === "uuid" ? 0 : v ) ];
const F = () => pick( [ R() * 5, R() * 5, 0, 1, - R(), undefined, Math.PI * 2, 7 ] ), N = () => pick( [ 1 + I( 30 ), 1 + I( 30 ), 3 + I( 9 ), 0, 2.5, undefined ] );
const tr = c => [ c.name, c.duration, c.tracks.map( t => [ t.name, t.ValueTypeName, f( t.times ), f( t.values ), t.getInterpolation() ] ) ];
for ( let seed = A; seed <= B; seed ++ ) {
	s = seed * 7919 + 1; msg = 0; const log = [];
	const track = () => { const n = 1 + I( I( 4 ) ? 12 : 300 ), k = pick( [ 1, 3, 4 ] ), t = Float32Array.from( { length: n }, ( _, i ) => i * 0.1 + ( I( 40 ) ? 0 : R() ) ); let last = null; const v = new Float32Array( n * k ).map( ( _, i ) => { if ( i % k === 0 ) last = I( 2 ); return last ? R() : 0.5; } ); if ( I( 30 ) === 0 ) v[ I( v.length ) ] = NaN; return new [ 0, T.NumberKeyframeTrack, 0, T.VectorKeyframeTrack, T.QuaternionKeyframeTrack ][ k ]( pick( [ 'a.position', 'b.x', 'c.quaternion' ] ), t, v, k === 4 ? undefined : pick( [ undefined, T.InterpolateLinear, T.InterpolateDiscrete, T.InterpolateSmooth ] ) ); };
	let c = new T.AnimationClip( 'c', - 1, Array.from( { length: 1 + I( 5 ) }, track ) ); const held = c.tracks[ 0 ].values;
	for ( let k = 0; k < 12; k ++ ) { let r = ''; const t = pick( c.tracks ); try { switch ( I( 13 ) ) {
		case 0: c.optimize(); break; case 1: t.shift( R() - 0.5 ); break; case 2: t.scale( R() * 2 ); break; case 3: c.trim(); break; case 4: if ( t ) t.trim( R() * 0.4, R() * 3 ); break; case 5: r = [ c.validate(), t.validate() ]; break; case 6: c = c.clone(); break; case 7: c = T.AnimationUtils.subclip( c, 'q', I( 9 ), 10 + I( 60 ), 30 ); break;
		case 8: r = JSON.stringify( T.AnimationClip.toJSON( c ) ).replace( /"uuid":"[^"]*"/, '' ); break; case 9: c = T.AnimationClip.parse( T.AnimationClip.toJSON( c ) ); break; case 10: c.resetDuration(); break; case 11: T.AnimationUtils.makeClipAdditive( c, I( 3 ), c, 30 ); break; case 12: t.values[ I( t.values.length ) ] = R(); held[ 0 ] = 7; break;
	} } catch ( e ) { r = 'E ' + e.message; } log.push( [ r, tr( c ), msg ] ); if ( c.tracks.length === 0 ) break; }
	for ( let k = 0; k < 6; k ++ ) { let r; try { let g = pick( [ () => new T.CylinderGeometry( F(), F(), F(), N(), N(), I( 2 ) === 0, F(), F() ), () => new T.ConeGeometry( F(), F(), N(), N(), I( 2 ) === 0, F(), F() ), () => new T.TorusGeometry( F(), F(), N(), N(), F() ), () => new T.TorusKnotGeometry( F(), F(), N(), N(), I( 5 ), I( 5 ) ), () => new T.RingGeometry( F(), F(), N(), N(), F(), F() ), () => new T.CircleGeometry( F(), N(), F(), F() ), () => new T.CapsuleGeometry( F(), F(), N(), N(), N() ),
		() => new T.LatheGeometry( Array.from( { length: 2 + I( 9 ) }, () => new T.Vector2( R() * 5, R() * 5 ) ), N(), F(), F() ), () => new T[ pick( [ 'Icosahedron', 'Octahedron', 'Tetrahedron', 'Dodecahedron' ] ) + 'Geometry' ]( F(), I( 6 ) ), () => new T.SphereGeometry( F(), N(), N(), F(), F(), F(), F() ), () => new T.BoxGeometry( F(), F(), F(), N(), N(), N() ), () => new T.PlaneGeometry( F(), F(), N(), N() ) ] )(); if ( I( 3 ) === 0 ) g = I( 2 ) ? new T.EdgesGeometry( g, F() ) : new T.WireframeGeometry( g ); r = geo( g ); } catch ( e ) { r = 'E ' + e.message; } log.push( r ); }
	if ( V ) log.forEach( ( l, i ) => console.log( seed + '.' + i, HS( JSON.stringify( l ) ), JSON.stringify( l ) ) ); else console.log( seed, HS( JSON.stringify( log ) ) );
}
