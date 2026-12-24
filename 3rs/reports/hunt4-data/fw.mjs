// large arrays through the loops of src/wasm/data.js and geom.js: sizes around the block borders, odd kinds, NaN, -0, infinities
await import( './three.mjs' ); const T = await import( 'three' ), U = await import( process.argv[ 2 ] + '/examples/jsm/utils/BufferGeometryUtils.js' );
console.warn = console.error = () => {};
let s = 1; const R = () => ( s = ( s * 1103515245 + 12345 ) % 2147483648 ) / 2147483648, I = n => Math.floor( R() * n ), pick = a => a[ I( a.length ) ];
const A = + process.env.A || 1, B = + process.env.B || 60, MAXN = + process.env.MAXN || 40000;
const HA = a => { let h = 0; const u = new Uint8Array( a.buffer, a.byteOffset, a.byteLength ); for ( let i = 0; i < u.length; i ++ ) h = h * 31 + u[ i ] | 0; return h; };
const HN = l => HA( Float64Array.from( l, x => x !== x ? NaN : x ) );
function attr( n, size, kinds ) {
	const C = pick( kinds || [ Float32Array, Float32Array, Float64Array, Int8Array, Uint8Array, Int16Array, Uint16Array, Int32Array, Uint8ClampedArray, 'half' ] ), half = C === 'half', K = half ? Uint16Array : C;
	const flt = K === Float32Array || K === Float64Array, inter = ! half && I( 3 ) === 0, stride = inter ? size + I( 4 ) : size, off = inter ? I( stride - size + 1 ) : 0, a = new K( n * stride + I( 3 ) );
	for ( let i = 0; i < a.length; i ++ ) a[ i ] = flt ? R() * 20 - 10 : half ? T.DataUtils.toHalfFloat( R() * 4 - 2 ) : I( 65536 ) - 32768;
	if ( flt && ! I( 3 ) ) for ( let k = 1 + I( 3 ); k --; ) a[ I( a.length ) ] = pick( [ NaN, - 0, Infinity, - Infinity, 1e38, 0 ] );
	const norm = ! flt && ! half && K !== Int32Array && I( 2 ) === 0;
	return inter ? new T.InterleavedBufferAttribute( new T.InterleavedBuffer( a, stride ), size, off, norm ) : half ? new T.Float16BufferAttribute( a, size ) : new T.BufferAttribute( a, size, norm );
}
const raw = a => HA( ( a.data || a ).array ) + ':' + a.count;
for ( let seed = A; seed <= B; seed ++ ) {
	s = seed * 7919 + 1; const out = [], n = 3 * I( I( 3 ) ? MAXN / 3 : 3000 );
	const step = ( name, f ) => { let x; try { x = f(); } catch ( e ) { x = 'E ' + e.message; } out.push( name + ' ' + x ); };
	const g = new T.BufferGeometry().setAttribute( 'position', attr( n, 3 ) ).setAttribute( 'normal', attr( n, 3, [ Float32Array, Int8Array, Int16Array ] ) ); if ( I( 2 ) ) g.setAttribute( 'uv', attr( n, 2 ) );
	const idx = () => { const c = I( 2 ) ? n : 3 * I( n + 1 ) + I( 3 ), a = new ( n > 65535 || I( 2 ) ? Uint32Array : Uint16Array )( c ); for ( let i = 0; i < c; i ++ ) a[ i ] = I( n + ( I( 9 ) ? 0 : 2 ) ); return new T.BufferAttribute( a, 1 ); };
	if ( I( 2 ) ) g.setIndex( idx() );
	const m = new T.Matrix4().compose( new T.Vector3( R(), R(), R() ), new T.Quaternion( R(), R(), R(), R() ).normalize(), new T.Vector3( 1, R(), 2 ) ), m3 = new T.Matrix3().set( R(), R(), R(), 0, 1, R(), 0, 0, 1 );
	for ( let k = 0; k < 6; k ++ ) {
		const p = g.attributes[ pick( Object.keys( g.attributes ) ) ], pos = g.attributes.position;
		switch ( I( 13 ) ) {
			case 0: step( 'm4', () => raw( ( p.applyMatrix4( m ), p ) ) ); break; case 1: step( 'm3', () => raw( ( p.applyMatrix3( m3 ), p ) ) ); break;
			case 2: step( 'nm', () => raw( ( p.applyNormalMatrix( m3 ), p ) ) ); break; case 3: step( 'dir', () => raw( ( p.transformDirection( m ), p ) ) ); break;
			case 4: step( 'norm', () => raw( ( g.normalizeNormals(), g.attributes.normal ) ) ); break;
			case 5: step( 'box', () => { g.computeBoundingBox(); return HN( [ ...g.boundingBox.min, ...g.boundingBox.max ] ); } ); break;
			case 6: step( 'sphere', () => { g.computeBoundingSphere(); return HN( [ ...g.boundingSphere.center, g.boundingSphere.radius ] ); } ); break;
			case 7: step( 'line', () => { const q = new T.BufferGeometry().setAttribute( 'position', pos ); new T[ pick( [ 'Line', 'LineSegments' ] ) ]( q ).computeLineDistances(); return raw( q.attributes.lineDistance ); } ); break;
			case 8: step( 'nonindexed', () => { const q = g.toNonIndexed(); return Object.values( q.attributes ).map( raw ); } ); break;
			case 9: step( 'merge', () => { const q = U.mergeGeometries( [ g, g.clone() ] ); return q === null ? null : Object.values( q.attributes ).map( raw ) + ( q.index ? raw( q.index ) : '' ); } ); break;
			case 10: step( 'deint', () => { const q = g.clone(); U.deinterleaveGeometry( q ); return Object.values( q.attributes ).map( raw ); } ); break;
			case 11: step( 'interleave', () => { const q = U.interleaveAttributes( [ new T.BufferAttribute( new Float32Array( n * 3 ).fill( 1.5 ), 3 ), new T.BufferAttribute( new Float32Array( n * 2 ).fill( 2 ), 2 ) ] ); return HA( q[ 0 ].data.array ); } ); break;
			case 12: step( 'normals', () => { const q = g.clone(); if ( I( 2 ) ) q.deleteAttribute( 'normal' ); q.computeVertexNormals(); if ( q.index && q.attributes.uv ) q.computeTangents(); return Object.values( q.attributes ).map( raw ); } ); break;
		}
	}
	if ( process.env.V ) out.forEach( ( l, i ) => console.log( seed + '.' + i, l ) ); else { let h = 0; for ( const c of out.join() ) h = h * 31 + c.charCodeAt( 0 ) | 0; console.log( seed, h ); }
}
