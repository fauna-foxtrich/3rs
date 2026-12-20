// Hazard probe: positions edited in place WITHOUT `needsUpdate = true`. Stock reads the live array on every
// ray. By default the organ compares the live data with its copy on every ray; with RC_TRUST=true it only looks at
// version / array / count / drawRange / bounding sphere and 16 sampled vertices; with RC_TRUST=task it compares once
// per task turn (this whole script is one turn). Counts how often a stale copy changes the answer.
//   node --import ./3rs/bench/raycast/node-three.mjs 3rs/bench/raycast/probe-stale.mjs
import * as THREE from 'three';
let a = 99; const R = () => { a = ( a + 0x6D2B79F5 ) | 0; let t = Math.imul( a ^ ( a >>> 15 ), 1 | a ); t = ( t + Math.imul( t ^ ( t >>> 7 ), 61 | t ) ) ^ t; return ( ( t ^ ( t >>> 14 ) ) >>> 0 ) / 4294967296; };
const U = () => new THREE.Vector3( R() - 0.5, R() - 0.5, R() - 0.5 ).normalize();
const rc = new THREE.Raycaster();
if ( process.env.RC_TRUST ) rc.params.Mesh.trustVersion = process.env.RC_TRUST === 'true' ? true : process.env.RC_TRUST; // unset: the default
console.log( 'raycaster.params.Mesh.trustVersion =', rc.params.Mesh.trustVersion );
const key = hs => hs.map( h => h.faceIndex + ':' + h.distance ).join( ',' );
function probe( label, edit ) {
	let bad = 0, n = 0;
	for ( let trial = 0; trial < 200; trial ++ ) {
		const g = new THREE.TorusKnotGeometry( 1, 0.3, 48, 6 ), mesh = new THREE.Mesh( g, new THREE.MeshBasicMaterial( { side: 2 } ) );
		mesh.updateMatrixWorld( true );
		rc.set( new THREE.Vector3( 0, 0, 5 ), new THREE.Vector3( 0, 0, - 1 ) ); rc.intersectObject( mesh ); // builds
		edit( g );
		for ( let k = 0; k < 20; k ++ ) {
			const t = U().multiplyScalar( 1.2 * R() ), o = t.clone().addScaledVector( U(), 4 ); rc.set( o, t.sub( o ).normalize() );
			globalThis.__3RS.off = true; const s = key( rc.intersectObject( mesh ) ); globalThis.__3RS.off = undefined; const m = key( rc.intersectObject( mesh ) );
			n ++; if ( s !== m ) bad ++;
		}
	}
	console.log( label, '| rays', n, '| answers that differ from stock', bad );
}
const P = g => g.attributes.position;
probe( 'whole mesh scaled 1.3x, no needsUpdate, bounds NOT recomputed', g => { for ( let i = 0; i < P( g ).array.length; i ++ ) P( g ).array[ i ] *= 1.3; } );
probe( 'whole mesh scaled 1.3x, no needsUpdate, computeBoundingSphere()', g => { for ( let i = 0; i < P( g ).array.length; i ++ ) P( g ).array[ i ] *= 1.3; g.computeBoundingSphere(); g.computeBoundingBox(); } );
probe( '10% of vertices moved by 0.2, no needsUpdate, bounds NOT recomputed', g => { for ( let v = 0; v < P( g ).count; v ++ ) if ( R() < 0.1 ) P( g ).setY( v, P( g ).getY( v ) + 0.2 ); } );
probe( 'one vertex moved by 0.2, no needsUpdate, bounds NOT recomputed', g => { const v = Math.floor( R() * P( g ).count ); P( g ).setY( v, P( g ).getY( v ) + 0.2 ); } );
probe( 'one vertex moved by 0.2, needsUpdate = true (control)', g => { const v = Math.floor( R() * P( g ).count ); P( g ).setY( v, P( g ).getY( v ) + 0.2 ); P( g ).needsUpdate = true; } );
