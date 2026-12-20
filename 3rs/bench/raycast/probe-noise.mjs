// Probe of STOCK Ray.intersectTriangle (r187, watertight): how often does it report a hit on a triangle the ray
// does not come near? Run with the organ off: RC_OFF=1 node --import ./3rs/bench/raycast/node-three.mjs 3rs/bench/raycast/probe-noise.mjs
import * as THREE from 'three';
let a = 12345; const R = () => { a = ( a + 0x6D2B79F5 ) | 0; let t = Math.imul( a ^ ( a >>> 15 ), 1 | a ); t = ( t + Math.imul( t ^ ( t >>> 7 ), 61 | t ) ) ^ t; return ( ( t ^ ( t >>> 14 ) ) >>> 0 ) / 4294967296; };
const f = Math.fround, rr = ( lo, hi ) => lo + ( hi - lo ) * R();
const V = () => new THREE.Vector3( f( rr( - 2, 2 ) ), f( rr( - 2, 2 ) ), f( rr( - 2, 2 ) ) );
const U = () => new THREE.Vector3( rr( - 1, 1 ), rr( - 1, 1 ), rr( - 1, 1 ) ).normalize();
const ray = new THREE.Ray(), out = new THREE.Vector3();
function trial( name, make, n = 400000 ) {
	let hits = 0, far = 0, maxMiss = 0;
	for ( let i = 0; i < n; i ++ ) {
		const { A, B, C, o, d, miss } = make();
		ray.origin.copy( o ); ray.direction.copy( d );
		for ( const cull of [ false, true ] ) if ( ray.intersectTriangle( A, B, C, cull, out ) !== null ) { hits ++; if ( miss > 0.01 ) { far ++; maxMiss = Math.max( maxMiss, miss ); } }
	}
	console.log( name, 'trials', 2 * n, 'stock hits', hits, 'of which the ray stays > 0.01 away from the triangle', far, 'max miss distance', maxMiss );
}
// 1. collinear f32 triangle, ray through its supporting line at parameter s (outside [0,1])
trial( 'collinear, ray through line beyond extent', () => {
	const A = V(), e = V();
	const B = new THREE.Vector3( f( A.x + e.x ), f( A.y + e.y ), f( A.z + e.z ) ), C = new THREE.Vector3( f( A.x + 2 * e.x ), f( A.y + 2 * e.y ), f( A.z + 2 * e.z ) );
	const s = rr( 3, 500 ) * ( R() < 0.5 ? - 1 : 1 );
	const target = A.clone().addScaledVector( B.clone().sub( A ), s );
	const o = target.clone().addScaledVector( U(), rr( 1, 20 ) );
	return { A, B, C, o, d: target.clone().sub( o ).normalize(), miss: Math.abs( s ) * e.length() * 0.5 };
} );
// 1b. exactly collinear in f32 (small-integer lattice), same rays
trial( 'exactly collinear (lattice), ray through line beyond extent', () => {
	const A = new THREE.Vector3( Math.round( rr( - 4, 4 ) ), Math.round( rr( - 4, 4 ) ), Math.round( rr( - 4, 4 ) ) ), e = new THREE.Vector3( Math.round( rr( 1, 3 ) ), Math.round( rr( - 3, 3 ) ), Math.round( rr( - 3, 3 ) ) );
	const B = A.clone().add( e ), C = B.clone().add( e );
	const s = Math.round( rr( 3, 500 ) ) * ( R() < 0.5 ? - 1 : 1 );
	const target = A.clone().addScaledVector( e, s );
	const o = target.clone().addScaledVector( U(), rr( 1, 20 ) );
	return { A, B, C, o, d: target.clone().sub( o ).normalize(), miss: Math.abs( s ) * 0.5 };
} );
// 2. fat triangle, ray lying in its (skew) plane; "miss" is the true distance from the ray to the triangle
trial( 'coplanar ray in the plane of a fat skew triangle', () => {
	const A = V(), B = V(), C = V();
	const e1 = B.clone().sub( A ), e2 = C.clone().sub( A );
	const o = A.clone().addScaledVector( e1, rr( - 30, 30 ) ).addScaledVector( e2, rr( - 30, 30 ) );
	const d = e1.clone().multiplyScalar( rr( - 1, 1 ) ).addScaledVector( e2, rr( - 1, 1 ) ).normalize();
	ray.origin.copy( o ); ray.direction.copy( d );
	const miss = Math.sqrt( Math.min( ray.distanceSqToSegment( A, B ), ray.distanceSqToSegment( B, C ), ray.distanceSqToSegment( C, A ) ) );
	return { A, B, C, o, d, miss };
}, 200000 );
// 3. sliver of width w, ray through the long axis beyond the apex
for ( const w of [ 1e-3, 1e-6, 1e-9, 1e-12 ] ) trial( 'sliver width ' + w + ', ray through long axis beyond apex', () => {
	const A = V(), e = V(), g = U();
	const B = new THREE.Vector3( f( A.x + e.x ), f( A.y + e.y ), f( A.z + e.z ) );
	const C = new THREE.Vector3( f( A.x + 0.5 * e.x + w * g.x ), f( A.y + 0.5 * e.y + w * g.y ), f( A.z + 0.5 * e.z + w * g.z ) );
	const s = rr( 3, 500 );
	const target = A.clone().addScaledVector( B.clone().sub( A ), s );
	const o = target.clone().addScaledVector( U(), rr( 1, 20 ) );
	return { A, B, C, o, d: target.clone().sub( o ).normalize(), miss: s * e.length() * 0.5 };
}, 100000 );
