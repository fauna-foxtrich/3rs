// What one ray costs here against the pristine stock release (3rs/stock.mjs), for every kind of object a ray can meet, with small and
// large geometries. Both trees in one Node process, their turns alternating; the hits are compared as well.
//   node 3rs/bench/raycast/vs-stock.mjs [case ...] [--runs 15] [--tree DIR] [--ms 6]     (a case: any part of its name)
// Prints microseconds a ray, stock / here, and the ratio of the medians; above 1.05 is marked.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { pristine } from '../../stock.mjs';
const args = process.argv.slice( 2 ), opt = ( k, d ) => { const i = args.indexOf( '--' + k ); return i < 0 ? d : args.splice( i, 2 )[ 1 ]; };
const tree = path.resolve( opt( 'tree', path.join( path.dirname( fileURLToPath( import.meta.url ) ), '../../..' ) ) ), RUNS = Number( opt( 'runs', 15 ) ), MS = Number( opt( 'ms', 6 ) );
const S = await import( pathToFileURL( path.join( pristine(), 'src/Three.Core.js' ) ).href ), O = await import( pathToFileURL( path.join( tree, 'src/Three.Core.js' ) ).href );

let seed = 1;
const r = () => ( seed = seed * 48271 % 2147483647 ) / 2147483647, rv = s => ( r() * 2 - 1 ) * s;
const ray = T => { const c = new T.Raycaster( new T.Vector3( 0.05, 0.07, 5 ), new T.Vector3( 0, 0, - 1 ) ); c.camera = new T.PerspectiveCamera(); c.camera.position.z = 5; c.camera.updateMatrixWorld(); c.params.Line.threshold = c.params.Points.threshold = 0.01; return c; };
const geos = { // triangles
	box12: T => new T.BoxGeometry(), quad2: T => new T.PlaneGeometry(), ico80: T => new T.IcosahedronGeometry( 0.7, 1 ), sphere960: T => new T.SphereGeometry( 0.7, 32, 16 ), sphere16k: T => new T.SphereGeometry( 0.7, 128, 65 )
};
const cast = ( T, o ) => { const c = ray( T ); o.updateMatrixWorld( true ); return () => c.intersectObject( o ); };
const stack = ( o, i ) => { o.position.set( rv( 0.1 ), rv( 0.1 ), - 0.01 * i ); o.rotation.set( rv( 3 ), rv( 3 ), rv( 3 ) ); return o; }; // all of them on the ray
const apart = ( o, i ) => { o.position.set( rv( 40 ), rv( 40 ), - 0.1 * i ); return o; };
const mat = T => new T.MeshBasicMaterial();
const group = ( T, n, make, where ) => { const g = new T.Group(); for ( let i = 0; i < n; i ++ ) g.add( where( make( i ), i ) ); return g; };
function deformed( T, g, how, bones = 20 ) {

	const n = g.attributes.position.count;
	if ( how === 'morphed' ) { g.morphAttributes.position = [ 0, 1 ].map( () => new T.BufferAttribute( Float32Array.from( { length: 3 * n }, () => rv( 0.1 ) ), 3 ) ); g.morphTargetsRelative = true; }
	if ( how === 'morphed' ) { const m = new T.Mesh( g, mat( T ) ); m.morphTargetInfluences[ 0 ] = 0.3; return m; }
	g.setAttribute( 'skinIndex', new T.BufferAttribute( Uint16Array.from( { length: 4 * n }, () => Math.floor( r() * bones ) ), 4 ) );
	g.setAttribute( 'skinWeight', new T.BufferAttribute( new Float32Array( 4 * n ).fill( 0.25 ), 4 ) );
	const m = new T.SkinnedMesh( g, mat( T ) ), b = Array.from( { length: bones }, () => new T.Bone() );
	m.add( ...b ); m.bind( new T.Skeleton( b ) ); b.forEach( x => x.position.set( rv( 0.05 ), rv( 0.05 ), rv( 0.05 ) ) );
	return m;

}
const cases = {};
function add( name, sizes, make ) { for ( const s of sizes ) cases[ name + ', ' + s ] = T => make( T, geos[ s ] ? geos[ s ]( T ) : s, s ); }
const all = [ 'quad2', 'box12', 'ico80', 'sphere960' ], big = [ ...all, 'sphere16k' ];
const instanced = ( T, g, set, where, zero ) => { const m = new T.InstancedMesh( g, mat( T ), 1000 ), o = new T.Object3D(); if ( ! zero ) m.instanceMatrix.array.fill( 0 ); for ( let i = 0; i < set; i ++ ) { where( o, i ); o.updateMatrix(); m.setMatrixAt( i, o.matrix ); } m.boundingSphere = new T.Sphere( new T.Vector3(), 100 ); return m; };
add( 'instanced, 40 of 1,000 set, rest zero', big, ( T, g ) => cast( T, instanced( T, g, 40, stack ) ) );
add( 'instanced, 1,000 on the ray', all, ( T, g ) => cast( T, instanced( T, g, 1000, stack ) ) );
add( 'instanced, 1,000 apart', all, ( T, g ) => cast( T, instanced( T, g, 1000, apart ) ) );
add( 'meshes of scale 0, 300, one geometry', big, ( T, g ) => cast( T, group( T, 300, i => { const m = new T.Mesh( g, m0( T ) ); m.scale.setScalar( 0 ); return m; }, stack ) ) );
const _m = new Map(), m0 = T => _m.get( T ) || ( _m.set( T, mat( T ) ), _m.get( T ) );
add( 'meshes, 300 on the ray, one geometry', all, ( T, g ) => cast( T, group( T, 300, () => new T.Mesh( g, m0( T ) ), stack ) ) );
add( 'meshes, 1,000 apart, one geometry', all, ( T, g ) => cast( T, group( T, 1000, () => new T.Mesh( g, m0( T ) ), apart ) ) );
add( 'meshes, 300 on the ray, own geometries', all, ( T, g, s ) => cast( T, group( T, 300, () => new T.Mesh( geos[ s ]( T ), m0( T ) ), stack ) ) );
add( 'one mesh, still', big, ( T, g ) => cast( T, new T.Mesh( g, mat( T ) ) ) );
add( 'one mesh, missed inside its sphere', big, ( T, g ) => { const m = new T.Mesh( g, mat( T ) ); m.position.x = 0.69; return cast( T, m ); } );
add( 'one mesh, still, no index', big, ( T, g ) => cast( T, new T.Mesh( g.index ? g.toNonIndexed() : g, mat( T ) ) ) );
add( 'one mesh, groups and 2 materials', big, ( T, g ) => { const n = ( g.index || g.attributes.position ).count, h = 3 * Math.floor( n / 6 ); g.clearGroups(); g.addGroup( 0, h, 0 ); g.addGroup( h, n - h, 1 ); return cast( T, new T.Mesh( g, [ mat( T ), mat( T ) ] ) ); } );
add( 'one mesh, changed before every ray', big, ( T, g ) => { const f = cast( T, new T.Mesh( g, mat( T ) ) ), p = g.attributes.position; return () => { p.array[ 0 ] += 1e-6; p.needsUpdate = true; return f(); }; } );
add( 'one mesh, changed before every 10th ray', big, ( T, g ) => { const f = cast( T, new T.Mesh( g, mat( T ) ) ), p = g.attributes.position; let k = 0; return () => { if ( k ++ % 10 === 0 ) { p.array[ 0 ] += 1e-6; p.needsUpdate = true; } return f(); }; } );
add( 'one mesh, Int16 positions', big, ( T, g ) => { g.setAttribute( 'position', new T.BufferAttribute( Int16Array.from( g.attributes.position.array, x => x * 32767 ), 3, true ) ); return cast( T, new T.Mesh( g, mat( T ) ) ); } );
add( 'one mesh, interleaved positions', big, ( T, g ) => { const p = g.attributes.position, a = new Float32Array( p.count * 5 ); for ( let i = 0; i < p.count; i ++ ) a.set( p.array.subarray( 3 * i, 3 * i + 3 ), 5 * i ); g.setAttribute( 'position', new T.InterleavedBufferAttribute( new T.InterleavedBuffer( a, 5 ), 3, 0 ) ); return cast( T, new T.Mesh( g, mat( T ) ) ); } );
add( 'skinned mesh, 20 bones', big, ( T, g ) => cast( T, deformed( T, g, 'skinned' ) ) );
add( 'morphed mesh', big, ( T, g ) => cast( T, deformed( T, g, 'morphed' ) ) );
add( 'skinned meshes of scale 0, 50', all, ( T, g, s ) => cast( T, group( T, 50, () => { const m = deformed( T, geos[ s ]( T ), 'skinned' ); m.scale.setScalar( 0 ); return m; }, stack ) ) );
add( 'LODs, 300 on the ray', all, ( T, g ) => cast( T, group( T, 300, () => { const l = new T.LOD(); l.addLevel( new T.Mesh( g, m0( T ) ), 0 ); l.addLevel( new T.Mesh( g, m0( T ) ), 50 ); return l; }, stack ) ) );
function batched( T, n, g, where, zero ) {

	const kinds = zero === 'one' ? [ g ] : [ g, new T.BoxGeometry( 0.5, 0.5, 0.5 ), new T.IcosahedronGeometry( 0.4, 1 ) ], sum = f => kinds.reduce( ( k, x ) => k + f( x ), 0 );
	const b = new T.BatchedMesh( n, sum( x => x.attributes.position.count ), sum( x => ( x.index ? x.index : x.attributes.position ).count ), mat( T ) ), o = new T.Object3D();
	const flat = kinds.map( x => x.index ? x : ( x.setIndex( Array.from( { length: x.attributes.position.count }, ( _, i ) => i ) ), x ) ).map( x => b.addGeometry( x ) );
	for ( let i = 0; i < n; i ++ ) { const k = b.addInstance( flat[ i % flat.length ] ); where( o, i ); if ( zero === 'zero' && i >= n / 25 ) o.scale.setScalar( 0 ); o.updateMatrix(); b.setMatrixAt( k, o.matrix ); }
	return b;

}
add( 'batched, 300 on the ray', big, ( T, g ) => cast( T, batched( T, 300, g, stack ) ) );
add( 'batched, 300 on the ray, one geometry', all, ( T, g ) => cast( T, batched( T, 300, g, stack, 'one' ) ) );
add( 'batched, 1,000 apart', all, ( T, g ) => cast( T, batched( T, 1000, g, apart ) ) );
add( 'batched, 40 of 1,000 set, rest zero', all, ( T, g ) => cast( T, batched( T, 1000, g, stack, 'zero' ) ) );
add( 'sprites, on the ray', [ 1, 300 ], ( T, n ) => { const m = new T.SpriteMaterial(); return cast( T, group( T, n, () => new T.Sprite( m ), stack ) ); } );
const cloud = ( T, n ) => new T.BufferGeometry().setAttribute( 'position', new T.BufferAttribute( Float32Array.from( { length: 3 * n }, () => rv( 1 ) ), 3 ) );
const counts = [ 2, 24, 60, 1000, 100000 ];
for ( const K of [ 'Points', 'Line', 'LineSegments', 'LineLoop' ] ) {

	add( K, counts, ( T, n ) => cast( T, new T[ K ]( cloud( T, n ) ) ) );
	add( K + ', 300 of scale 0', [ 24, 1000 ], ( T, n ) => { const g = cloud( T, n ), m = new T[ K ]().material; return cast( T, group( T, 300, () => { const o = new T[ K ]( g, m ); o.scale.setScalar( 0 ); return o; }, stack ) ); } );

}
add( 'nothing hit, 1,000 groups', [ 1000 ], ( T, n ) => cast( T, group( T, n, () => new T.Group(), stack ) ) );

const med = a => a.sort( ( x, y ) => x - y )[ a.length >> 1 ], J = l => JSON.stringify( l.map( h => [ h.distance, h.point, h.faceIndex, h.face, h.uv, h.normal, h.barycoord, h.index, h.instanceId, h.batchId ] ), ( k, x ) => typeof x === 'number' && ! Number.isFinite( x ) ? String( x ) : x );
console.log( `# ${tree} against stock, node ${process.version}; microseconds a ray` );
let over = 0, wrong = 0;
for ( const [ name, make ] of Object.entries( cases ) ) {

	if ( args.length && ! args.some( a => name.includes( a ) ) ) continue;
	const [ a, b ] = [ S, O ].map( T => { seed = 7; return { f: make( T ), t: [] }; } );
	const p = a.f(), q = b.f();
	if ( J( p ) !== J( q ) ) { wrong ++; console.log( `HITS DIFFER ${name}: ${p.length} ${q.length}` ); }
	for ( const x of [ a, b ] ) { const end = performance.now() + 60; do x.f(); while ( performance.now() < end ); } // compiled
	for ( const x of [ a, b ] ) { let n = 1; for ( ;; ) { const t = performance.now(); for ( let i = 0; i < n; i ++ ) x.f(); x.one = performance.now() - t; if ( x.one > MS || n > 1e6 ) break; n *= 2; } x.n = n; }
	const slowest = Math.min( RUNS, Math.max( 3, Math.ceil( 1500 / ( a.one + b.one ) ) ) ); // a second or so for the slow ones
	for ( let k = 0; k < slowest; k ++ ) for ( const x of k % 2 ? [ a, b ] : [ b, a ] ) { const t = performance.now(); for ( let i = 0; i < x.n; i ++ ) x.f(); x.t.push( ( performance.now() - t ) / x.n * 1000 ); }
	const u = med( a.t ), v = med( b.t ), slow = v > 1.05 * u;
	if ( slow ) over ++;
	console.log( `${slow ? '>' : ' '} ${name.padEnd( 58 )} ${u.toPrecision( 4 ).padStart( 9 )} / ${v.toPrecision( 4 ).padStart( 9 )} = ${( v / u ).toFixed( 2 )}   ${p.length} hits` );

}
console.log( `${over} above 1.05, ${wrong} with other hits` );
