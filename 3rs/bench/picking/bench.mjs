// node 3rs/bench/picking/bench.mjs [case ...]   microbenchmarks of organ/picking: the same call with the organ off and on.
// ROOT=<tree> times another tree's src/ (e.g. trunk); SIZES=1000,10000 overrides the sizes; RUNS=n.
// BONES=n: bones of the skinned meshes (40).
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const here = path.dirname( fileURLToPath( import.meta.url ) );
const root = process.env.ROOT ? path.resolve( process.env.ROOT ) : path.resolve( here, '../../..' );
globalThis.__3RS = { alwaysWasm: process.env.ALWAYS === '1' }; // ALWAYS=1: no minimum sizes, to find the break-even
const T = await import( pathToFileURL( path.join( root, 'src/Three.Core.js' ) ) );
const only = process.argv.slice( 2 );
const RUNS = Number( process.env.RUNS || 15 );
const OFF = ( process.env.OFF || 'picking' ).split( ',' );
let seed = 1;
const r = () => { seed = ( seed * 48271 ) % 2147483647; return seed / 2147483647; };
const cloud = n => { const a = new Float32Array( n * 3 ); for ( let i = 0; i < a.length; i ++ ) a[ i ] = r() * 20 - 10; return a; };
const pathLine = n => { const a = new Float32Array( n * 3 ); let x = 0, y = 0, z = 0; for ( let i = 0; i < n; i ++ ) { x += r() - 0.5; y += r() - 0.5; z += r() - 0.5; a[ 3 * i ] = x; a[ 3 * i + 1 ] = y; a[ 3 * i + 2 ] = z; } return a; };
const rc = () => { const c = new T.Raycaster( new T.Vector3( 0.3, 0.2, 60 ), new T.Vector3( 0.01, 0.02, - 1 ).normalize() ); c.params.Line.threshold = 0.05; c.params.Points.threshold = 0.05; return c; };
const geo = a => new T.BufferGeometry().setAttribute( 'position', new T.BufferAttribute( a, 3 ) );
function skinned( n, bones = Number( process.env.BONES || 40 ) ) {

	const w = Math.max( 1, Math.round( Math.sqrt( n / 2 ) ) );
	const g = new T.PlaneGeometry( 20, 20, w, Math.max( 1, Math.round( n / 2 / w ) ) ), c = g.attributes.position.count;
	const si = new Uint16Array( c * 4 ), sw = new Float32Array( c * 4 );
	for ( let i = 0; i < c; i ++ ) { let s = 0; for ( let k = 0; k < 4; k ++ ) { si[ 4 * i + k ] = Math.floor( r() * bones ); s += sw[ 4 * i + k ] = r(); } for ( let k = 0; k < 4; k ++ ) sw[ 4 * i + k ] /= s; }
	g.setAttribute( 'skinIndex', new T.BufferAttribute( si, 4 ) ); g.setAttribute( 'skinWeight', new T.BufferAttribute( sw, 4 ) );
	const m = new T.SkinnedMesh( g, new T.MeshBasicMaterial( { side: T.DoubleSide } ) ), bs = [];
	for ( let i = 0; i < bones; i ++ ) { const b = new T.Bone(); b.position.set( r(), r(), r() ); m.add( b ); bs.push( b ); }
	m.updateMatrixWorld( true ); m.bind( new T.Skeleton( bs ) );
	for ( const b of bs ) b.rotation.set( r() * 0.1, r() * 0.1, 0 );
	m.updateMatrixWorld( true ); m.computeBoundingSphere();
	return m;

}
function morphed( n ) {

	const w = Math.max( 1, Math.round( Math.sqrt( n / 2 ) ) );
	const g = new T.PlaneGeometry( 20, 20, w, Math.max( 1, Math.round( n / 2 / w ) ) ), c = g.attributes.position.count;
	g.morphAttributes.position = [ 0, 1 ].map( () => new T.BufferAttribute( cloud( c ), 3 ) ); g.morphTargetsRelative = true;
	const m = new T.Mesh( g, new T.MeshBasicMaterial( { side: T.DoubleSide } ) ); m.morphTargetInfluences[ 0 ] = 0.02; m.morphTargetInfluences[ 1 ] = 0.01; m.updateMatrixWorld( true ); return m;

}
function quantized( n ) {

	const w = Math.max( 1, Math.round( Math.sqrt( n / 2 ) ) );
	const g = new T.PlaneGeometry( 2, 2, w, Math.max( 1, Math.round( n / 2 / w ) ) ), p = g.attributes.position, a = new Int16Array( p.count * 3 );
	for ( let i = 0; i < a.length; i ++ ) a[ i ] = p.array[ i ] * 32767;
	g.setAttribute( 'position', new T.BufferAttribute( a, 3, true ) );
	const m = new T.Mesh( g, new T.MeshBasicMaterial( { side: T.DoubleSide } ) ); m.scale.setScalar( 10 ); m.updateMatrixWorld( true ); return m;

}
function tree( n, spread, move ) {

	const s = new T.Scene(), g = new T.BoxGeometry(), mt = new T.MeshBasicMaterial();
	let grp = null;
	for ( let i = 0; i < n; i ++ ) { if ( i % 100 === 0 ) s.add( grp = new T.Group() ); const m = new T.Mesh( g, mt ); m.position.set( r() * spread - spread / 2, r() * spread - spread / 2, r() * spread - spread / 2 ); grp.add( m ); }
	s.updateMatrixWorld( true ); const c = rc(); return () => { if ( move ) { s.position.x += 1e-3; s.updateMatrixWorld(); } return c.intersectObject( s ).length; };

}
const v3s = n => { const a = cloud( n ), o = []; for ( let i = 0; i < n; i ++ ) o.push( new T.Vector3( a[ 3 * i ], a[ 3 * i + 1 ], a[ 3 * i + 2 ] ) ); return o; };
const cases = {
	line: n => { const o = new T.Line( geo( pathLine( n ) ), new T.LineBasicMaterial() ); o.updateMatrixWorld(); const c = rc(); return () => c.intersectObject( o ).length; },
	lineSegments: n => { const o = new T.LineSegments( geo( cloud( n ) ), new T.LineBasicMaterial() ); o.updateMatrixWorld(); const c = rc(); return () => c.intersectObject( o ).length; },
	points: n => { const o = new T.Points( geo( cloud( n ) ), new T.PointsMaterial() ); o.updateMatrixWorld(); const c = rc(); return () => c.intersectObject( o ).length; },
	skinnedRay: n => { const o = skinned( n ), c = rc(); return () => c.intersectObject( o, false ).length; },
	morphRay: n => { const o = morphed( n ), c = rc(); return () => c.intersectObject( o ).length; },
	quantRay: n => { const o = quantized( n ), c = rc(); return () => c.intersectObject( o ).length; },
	floatRay: n => { const o = new T.Mesh( new T.PlaneGeometry( 20, 20, Math.max( 1, Math.round( n / 4 ) ), 2 ), new T.MeshBasicMaterial( { side: T.DoubleSide } ) ); o.updateMatrixWorld( true ); const c = rc(); return () => c.intersectObject( o ).length; },
	floatRayMoving: n => { const o = new T.Mesh( new T.PlaneGeometry( 20, 20, Math.max( 1, Math.round( n / 4 ) ), 2 ), new T.MeshBasicMaterial( { side: T.DoubleSide } ) ), p = o.geometry.attributes.position; o.updateMatrixWorld( true ); const c = rc(); return () => { p.array[ 2 ] += 1e-3; p.needsUpdate = true; return c.intersectObject( o ).length; }; },
	boxPrecise: n => { const o = new T.Mesh( geo( cloud( n ) ) ), b = new T.Box3(); o.rotation.set( 1, 2, 3 ); o.updateMatrixWorld(); return () => b.setFromObject( o, true ).min.x; },
	boxPreciseSkinned: n => { const o = skinned( n * 2 ), b = new T.Box3(); return () => b.setFromObject( o, true ).min.x; },
	boxObjectTree: n => { const s = new T.Group(), g = new T.BoxGeometry(), b = new T.Box3(); for ( let i = 0; i < n; i ++ ) { const m = new T.Mesh( g ); m.position.set( r(), r(), r() ); s.add( m ); } s.updateMatrixWorld(); return () => b.setFromObject( s ).min.x; },
	boxPoints: n => { const p = v3s( n ), b = new T.Box3(); return () => b.setFromPoints( p ).min.x; },
	boxArrayF32: n => { const p = cloud( n ), b = new T.Box3(); return () => b.setFromArray( p ).min.x; },
	boxArrayPlain: n => { const p = Array.from( cloud( n ) ), b = new T.Box3(); return () => b.setFromArray( p ).min.x; },
	boxAttributeI16: n => { const p = new T.BufferAttribute( new Int16Array( cloud( n ).map( x => x * 1000 ) ), 3, true ), b = new T.Box3(); return () => b.setFromBufferAttribute( p ).min.x; },
	boxInterleaved: n => { const p = new T.InterleavedBufferAttribute( new T.InterleavedBuffer( cloud( n * 2 ), 6 ), 3, 1 ), b = new T.Box3(); return () => b.setFromBufferAttribute( p ).min.x; },
	boxAttributeU8: n => { const p = new T.BufferAttribute( new Uint8Array( cloud( n ).map( x => x * 10 + 100 ) ), 3 ), b = new T.Box3(); return () => b.setFromBufferAttribute( p ).min.x; },
	geoSphereInter: n => { const g = new T.BufferGeometry().setAttribute( 'position', new T.InterleavedBufferAttribute( new T.InterleavedBuffer( cloud( n * 2 ), 6 ), 3, 1 ) ); return () => { g.computeBoundingSphere(); return g.boundingSphere.radius; }; },
	geoSphereI16: n => { const g = quantized( n ).geometry; return () => { g.computeBoundingSphere(); return g.boundingSphere.radius; }; },
	spherePoints: n => { const p = v3s( n ), b = new T.Sphere(); return () => b.setFromPoints( p ).radius; },
	lineDistances: n => { const o = new T.Line( geo( pathLine( n ) ) ); return () => o.computeLineDistances().geometry.attributes.lineDistance.array[ n - 1 ]; },
	segDistances: n => { const o = new T.LineSegments( geo( pathLine( n ) ) ); return () => o.computeLineDistances().geometry.attributes.lineDistance.array[ n - 1 ]; },
	treeStill: n => tree( n, 200, false ),
	treeMoving: n => tree( n, 200, true )
};
if ( only[ 0 ] === '--list' ) {

	console.log( Object.keys( cases ).join( ' ' ) ); process.exit( 0 );

}

const sizes = ( process.env.SIZES || '100,3000,100000' ).split( ',' ).map( Number );
let sink = 0;
const med = a => a.sort( ( x, y ) => x - y )[ a.length >> 1 ];
console.log( `# ${ root } node ${ process.version }; microseconds per call, off / on` );
for ( const [ name, make ] of Object.entries( cases ) ) {

	if ( only.length && ! only.includes( name ) ) continue;
	const row = [], warm = make( 200 );
	if ( ! process.env.ONE ) for ( let k = 0; k < 600; k ++ ) { globalThis.__3RS.off = k & 1 ? OFF : []; sink += warm(); }
	for ( const n of sizes ) {

		const f = make( n );
		let reps = 1;
		for ( ;; ) { const t = performance.now(); for ( let i = 0; i < reps; i ++ ) sink += f(); if ( performance.now() - t > 4 || reps > 1e6 ) break; reps *= 2; }
		if ( process.env.ONE ) { // just this tree as it is: for trees.mjs

			for ( const t = performance.now(); performance.now() - t < 80; ) sink += f(); // compiled at this size: below a minimum size it is stock's loop that has to be warm
			const l = [];
			for ( let k = 0; k < RUNS; k ++ ) { const t = performance.now(); for ( let i = 0; i < reps; i ++ ) sink += f(); l.push( ( performance.now() - t ) / reps * 1000 ); }
			row.push( `${ n }: ${ med( l ).toPrecision( 5 ) } µs` ); continue;

		}

		const a = [], b = [];
		for ( let k = 0; k < RUNS + 3; k ++ ) for ( const [ off, list ] of k % 2 ? [ [ OFF, a ], [ [], b ] ] : [ [ [], b ], [ OFF, a ] ] ) { globalThis.__3RS.off = off; const t = performance.now(); for ( let i = 0; i < reps; i ++ ) sink += f(); if ( k > 2 ) list.push( ( performance.now() - t ) / reps * 1000 ); }
		const x = med( a ), y = med( b );
		row.push( `${ n }: ${ x.toPrecision( 3 ) } / ${ y.toPrecision( 3 ) } = ${ ( y / x ).toFixed( 2 ) }` );

	}
	console.log( name.padEnd( 18 ), row.join( '   ' ) );

}
if ( sink === 0.12345 ) console.log( sink );
