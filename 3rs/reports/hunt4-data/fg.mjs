// random geometry operations over all attribute kinds, with ray casts between them and edits with and without needsUpdate
await import( './three.mjs' );
const T = await import( process.argv[ 2 ] + '/src/Three.js' ); const BGU = await import( process.argv[ 2 ] + '/examples/jsm/utils/BufferGeometryUtils.js' );
let s = 1; const R = () => ( s = ( s * 1103515245 + 12345 ) % 2147483648 ) / 2147483648, I = n => Math.floor( R() * n ), pick = a => a[ I( a.length ) ];
const A = + process.env.A || 1, B = + process.env.B || 500, V = process.env.V; console.warn = console.error = () => {};
const HS = x => { let h = 0; for ( let i = 0; i < x.length; i ++ ) h = ( h * 31 + x.charCodeAt( i ) ) | 0; return h; };
const J = v => JSON.stringify( v, ( k, x ) => typeof x === 'number' ? ( Object.is( x, - 0 ) ? '-0' : String( x ) ) : ( ArrayBuffer.isView( x ) ? x.constructor.name + [ ...x ].map( y => Object.is( y, - 0 ) ? '-0' : y ) : x ) );
const at = a => a ? [ a.itemSize, a.normalized, a.count, a.isInterleavedBufferAttribute ? [ a.data.array, a.data.version, a.offset ] : [ a.array, a.version ] ] : a;
const geo = g => g && g.attributes ? [ at( g.index ), Object.entries( g.attributes ).map( ( [ n, a ] ) => [ n, at( a ) ] ), Object.values( g.morphAttributes ).map( m => m.map( at ) ), g.boundingBox, g.boundingSphere, g.groups, g.drawRange ] : g;
const TY = [ Float32Array, Float32Array, Float32Array, Float64Array, Int8Array, Uint8Array, Int16Array, Uint16Array, Uint8ClampedArray, Int32Array, Uint32Array ];
function attr( n, k ) {
	const C = pick( TY ), norm = ! C.name.startsWith( 'Float' ) && I( 2 ) === 0, max = C.name.startsWith( 'Float' ) ? 5 : 100;
	const val = () => I( 30 ) === 0 ? 0 : ( R() * 2 - ( C.name.startsWith( 'U' ) ? 0 : 1 ) ) * max;
	if ( I( 5 ) === 0 ) { const st = k + I( 4 ), b = new T.InterleavedBuffer( new C( n * st ).map( val ), st ); return new T.InterleavedBufferAttribute( b, k, I( st - k + 1 ), norm ); }
	if ( I( 12 ) === 0 ) { const a = new T.Float16BufferAttribute( new Uint16Array( n * k ), k ); for ( let i = 0; i < n; i ++ ) a.setXYZ( i, val() / 20, val() / 20, val() / 20 ); return a; }
	return new T.BufferAttribute( new C( n * k ).map( val ), k, norm );
}
function make() {
	const base = pick( [ () => new T.SphereGeometry( 1 + R() * 3, 3 + I( 30 ), 2 + I( 20 ), R(), 1 + R() * 6, I( 2 ) * R(), 1 + R() * 3 ), () => new T.BoxGeometry( c(), R() * 4, 2, 1 + I( 6 ), 1 + I( 4 ), 1 + I( 3 ) ), () => new T.PlaneGeometry( 4, 5, 1 + I( 40 ), 1 + I( 40 ) ), () => new T.TorusKnotGeometry( 2, 0.5, 5 + I( 60 ), 3 + I( 8 ) ), () => new T.CylinderGeometry( R() * 3, 2, 3, 3 + I( 20 ), 1 + I( 4 ), I( 2 ) === 0 ), () => new T.IcosahedronGeometry( 2, I( 5 ) ), null, null ] );
	if ( base ) return base();
	const n = 3 * ( 1 + I( 300 ) ), g = new T.BufferGeometry(); g.setAttribute( 'position', attr( n, 3 ) );
	if ( I( 2 ) ) g.setAttribute( 'normal', attr( n, 3 ) ); if ( I( 2 ) ) g.setAttribute( 'uv', attr( n, 2 ) ); if ( I( 3 ) === 0 ) g.setAttribute( 'color', attr( n, 4 ) );
	if ( I( 2 ) ) g.setIndex( new T.BufferAttribute( new ( pick( [ Uint16Array, Uint32Array ] ) )( 3 * ( 1 + I( 400 ) ) ).map( () => I( n + ( I( 400 ) === 0 ) ) ), 1 ) );
	if ( I( 6 ) === 0 ) { g.morphAttributes.position = [ attr( n, 3 ) ]; g.morphTargetsRelative = I( 2 ) === 0; }
	return g;
}
const c = () => R() * 8 - 4, m4 = () => new T.Matrix4().compose( new T.Vector3( c(), c(), c() ), new T.Quaternion().setFromEuler( new T.Euler( R() * 6, R() * 6, 0 ) ), new T.Vector3( 1 + R(), I( 4 ) ? 1 : - 1, 0.5 ) );
for ( let seed = A; seed <= B; seed ++ ) {
	s = seed * 7919 + 1; const log = []; let g = make(); const M = new T.MeshBasicMaterial(), mk = () => { const o = pick( [ () => new T.Mesh( g, M ), () => new T.Mesh( g, M ), () => new T.Line( g ), () => new T.LineLoop( g ), () => new T.LineSegments( g ), () => new T.Points( g ), () => { const i = new T.InstancedMesh( g, M, 5 ); for ( let k = 0; k < 5; k ++ ) i.setMatrixAt( k, m4() ); return i; } ] )(); o.applyMatrix4( m4() ); return o; }; let o = mk();
	for ( let k = 0; k < 26; k ++ ) {
		const op = I( 30 ); let r = '';
		try { switch ( op ) {
			case 0: g.computeVertexNormals(); break; case 1: g.computeTangents(); break; case 2: g.applyMatrix4( m4() ); break; case 3: g.computeBoundingBox(); break; case 4: g.computeBoundingSphere(); break;
			case 5: { const p = g; g = g.toNonIndexed(); if ( g !== p ) o = mk(); break; } case 6: g.normalizeNormals(); break; case 7: g = g.clone(); o = mk(); break; case 8: g.center(); break;
			case 9: { const a = pick( Object.values( g.attributes ) ); if ( a.itemSize === 3 ) pick( [ () => a.applyMatrix3( new T.Matrix3().setFromMatrix4( m4() ) ), () => a.applyNormalMatrix( new T.Matrix3().getNormalMatrix( m4() ) ), () => a.transformDirection( m4() ) ] )(); break; }
			case 10: if ( BGU ) { g = BGU.mergeVertices( g, I( 2 ) ? 1e-4 : R() ); o = mk(); } break; case 11: if ( BGU ) { const q = BGU.mergeGeometries( [ g, g.clone() ], I( 2 ) === 0 ); if ( q ) { g = q; o = mk(); } } break;
			case 12: if ( BGU ) r = geo( BGU.toTrianglesDrawMode( g, I( 2 ) ? T.TriangleFanDrawMode : T.TriangleStripDrawMode ) ); break; case 13: if ( BGU ) { g = BGU.deinterleaveGeometry( g ) || g; } break;
			case 14: r = geo( new T.WireframeGeometry( g ) ); break; case 15: r = geo( new T.EdgesGeometry( g, 20 ) ); break; case 16: if ( o.computeLineDistances ) { o.computeLineDistances(); r = at( g.attributes.lineDistance ); } break;
			case 17: { const a = g.attributes.position, i = I( a.count ); a.setXYZ( i, c(), c(), c() ); if ( I( 2 ) ) a.needsUpdate = true; if ( I( 2 ) ) g.computeBoundingSphere(); break; }
			case 18: if ( g.index ) { g.index.array[ I( g.index.count ) ] = I( g.attributes.position.count ); if ( I( 2 ) ) g.index.needsUpdate = true; } break;
			case 19: g.setDrawRange( I( 30 ), I( 2 ) ? Infinity : I( 90 ) ); break; case 20: o = mk(); break; case 21: M.side = I( 3 ); break; case 22: r = new T.Box3().setFromObject( o, I( 2 ) === 0 ); break;
			default: { o.updateMatrixWorld(); const y = new T.Raycaster( new T.Vector3( c() * 3, c() * 3, c() * 3 ) ); y.ray.lookAt( new T.Vector3( c(), c(), c() ).multiplyScalar( 0.4 ) ); y.params.Line.threshold = y.params.Points.threshold = 0.3; if ( I( 4 ) === 0 ) y.far = 9; for ( let q = 0; q < 1 + I( 2 ) * 5; q ++ ) r = y.intersectObject( o ).map( h => [ h.distance, h.point, h.faceIndex, h.index, h.face, h.uv, h.normal, h.instanceId, h.barycoord ] ); }
		} } catch ( e ) { r = 'E ' + e.message; }
		log.push( op + ' ' + J( r ) + J( geo( g ) ) );
	}
	if ( V ) log.forEach( ( l, i ) => console.log( seed + '.' + i, HS( l ), l.slice( 0, + V ) ) ); else console.log( seed, HS( log.join() ) );
}
