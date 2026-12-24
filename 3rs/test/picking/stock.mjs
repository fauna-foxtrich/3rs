// What a ray hits, on the pristine stock release (3rs/stock.mjs) and on this tree: the same scenarios played on both in one
// Node process, every field of every hit compared bit for bit. The gate's picking scenario compares this tree with itself,
// kernels off and on; this one says that three's own code in it is still the release's.
//   node 3rs/test/picking/stock.mjs [--seeds 20] [--tree DIR]
// Prints how many calls of each kind the kernel answered, and fails when a kind it should take was never taken.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { pristine, STOCK_REVISION } from '../../stock.mjs';

const arg = ( k, d ) => { const i = process.argv.indexOf( '--' + k ); return i < 0 ? d : process.argv[ i + 1 ]; };
const here = path.dirname( fileURLToPath( import.meta.url ) ), tree = path.resolve( arg( 'tree', path.join( here, '../../..' ) ) ), seeds = Number( arg( 'seeds', 20 ) );
const at = ( dir, f ) => import( pathToFileURL( path.join( dir, f ) ).href );
globalThis.__3RS = { alwaysWasm: true }; // no minimum sizes, the BVH at the first ray
const S = await at( pristine(), 'src/Three.Core.js' ), T = await at( tree, 'src/Three.Core.js' );
if ( S.REVISION !== STOCK_REVISION ) throw new Error( 'stock is r' + S.REVISION );
const slab = await at( tree, 'src/wasm/slab.js' ), { pick } = await at( tree, 'src/wasm/pick.js' ), bvh = ( await at( tree, 'src/wasm/raycast.js' ) ).coverage;
await ( await at( tree, '3rs/gate/pages/organs.js' ) ).organsHere( pathToFileURL( tree ).href + '/' );

// every call that reaches the ray kernels, by what was hit
new T.Raycaster();
const calls = {};
for ( const f of [ 'mesh', 'lines', 'points' ] ) {

	const run = pick.rays[ f ];
	pick.rays[ f ] = ( object, ...rest ) => {

		const g = object.geometry, morph = g && g.morphAttributes.position && object.morphTargetInfluences ? 'morphed ' : '';
		const before = bvh.handled, done = run( object, ...rest );
		const kind = morph + ( f === 'mesh' ? object.type : f ) + ( bvh.handled > before ? ', BVH' : '' );
		const c = calls[ kind ] || ( calls[ kind ] = { kernel: 0, three: 0 } );
		c[ done === true ? 'kernel' : 'three' ] ++;
		return done;

	};

}

const random = seed => () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul( seed ^ seed >>> 15, 1 | seed ); t = t + Math.imul( t ^ t >>> 7, 61 | t ) ^ t; return ( ( t ^ t >>> 14 ) >>> 0 ) / 4294967296; };
const text = v => typeof v === 'number' ? ( Object.is( v, - 0 ) ? '-0' : String( v ) ) : v === null || typeof v !== 'object' ? String( v ) :
	ArrayBuffer.isView( v ) || Array.isArray( v ) ? Array.from( v, text ).join() : v.elements !== undefined ? text( v.elements ) : v.toArray ? text( v.toArray() ) : v.constructor.name;
let fails = 0;

function compare( name, run, n ) {

	let records = 0, differ = 0, hits = 0;
	for ( let s = 1; s <= n; s ++ ) {

		const [ a, b ] = [ S, T ].map( THREE => {

			const out = [], rng = random( s * 7919 );
			run( { THREE, rng, seed: s, slab: THREE === T ? slab : {}, side: THREE === T ? 'B' : 'A', record: ( l, v ) => { out.push( l + ' ' + text( v ) ); }, int: k => Math.floor( rng() * k ), pick: x => x[ Math.floor( rng() * x.length ) ] } );
			return out;

		} );
		records += a.length; hits += a.reduce( ( k, x ) => k + ( x.match( /distance=/g ) || [] ).length, 0 );
		if ( a.length !== b.length ) differ ++;
		for ( let i = 0; i < a.length; i ++ ) if ( a[ i ] !== b[ i ] && differ ++ < 3 ) console.log( `  ${name} seed ${s} #${i}\n    r${STOCK_REVISION} ${a[ i ].slice( 0, 400 )}\n    here ${String( b[ i ] ).slice( 0, 400 )}` );

	}
	if ( differ > 0 ) fails ++;
	console.log( `${differ ? 'FAIL' : 'ok  '} ${name}: ${n} seeds, ${records} records${hits ? `, ${hits} hits` : ''}, ${differ} different` );

}

compare( 'picking', ( await import( '../../diff/scenarios/picking.js' ) ).run, seeds );
compare( 'raycast-rays', ( await import( '../../diff/scenarios/raycast-rays.js' ) ).run, Math.ceil( seeds / 2 ) );

// r188: the threshold of lines and points under a scaled matrix, and BatchedMesh's test of its bounding sphere first
compare( 'thresholds, batches', ( { THREE: X, rng: r, record, int } ) => {

	const rv = s => ( r() * 2 - 1 ) * s, list = l => l.map( h => [ h.distance, h.point, h.index, h.faceIndex, h.batchId, h.instanceId, h.distanceToRay ].map( text ).join( ' ' ) ).join( '\n' );
	for ( let k = 0; k < 40; k ++ ) {

		const g = new X.BufferGeometry().setAttribute( 'position', new X.BufferAttribute( Float32Array.from( { length: 300 }, () => rv( 1 ) ), 3 ) );
		const o = new [ X.Line, X.LineSegments, X.LineLoop, X.Points ][ k % 4 ]( g ), c = new X.Raycaster( new X.Vector3( rv( 2 ), rv( 2 ), 9 ), new X.Vector3( rv( 0.1 ), rv( 0.1 ), - 1 ).normalize() );
		o.scale.set( 0.1 + 3 * r(), 0.1 + 3 * r(), k % 5 === 0 ? - 1 : 0.1 + 3 * r() ); o.rotation.set( rv( 3 ), rv( 3 ), rv( 3 ) ); o.updateMatrixWorld();
		c.params.Line.threshold = c.params.Points.threshold = r() * 0.5;
		record( o.type, list( c.intersectObject( o ) ) );

	}

	const b = new X.BatchedMesh( 60, 2000, 4000, new X.MeshBasicMaterial() ), ids = [ new X.BoxGeometry(), new X.SphereGeometry( 0.6, 12, 8 ) ].map( g => b.addGeometry( g ) ), m = new X.Matrix4(), all = [];
	for ( let k = 0; k < 40; k ++ ) { const i = b.addInstance( ids[ int( 2 ) ] ); all.push( i ); b.setMatrixAt( i, m.makeTranslation( rv( 4 ), rv( 4 ), rv( 4 ) ) ); }
	for ( let k = 0; k < 30; k ++ ) {

		if ( k % 5 === 1 ) b.setMatrixAt( all[ int( 40 ) ], m.makeTranslation( rv( 9 ), rv( 4 ), rv( 4 ) ) ); // the sphere is now too small: three goes by it
		if ( k % 5 === 2 ) b.setVisibleAt( all[ int( 40 ) ], r() < 0.5 );
		if ( k % 5 === 3 ) b.computeBoundingSphere();
		if ( k === 20 ) b.boundingSphere = new X.Sphere( new X.Vector3( 50, 0, 0 ), 1 );
		if ( k === 25 ) b.boundingSphere = null;
		const from = new X.Vector3( rv( 9 ), rv( 9 ), 12 ), c = new X.Raycaster( from, new X.Vector3( rv( 4 ), rv( 4 ), rv( 4 ) ).sub( from ).normalize() );
		record( 'batched', list( c.intersectObject( b ) ) + text( b.boundingSphere === null ? null : [ b.boundingSphere.center, b.boundingSphere.radius ] ) );

	}

}, seeds );

// Rays straight down through a deformed vertex, taken from three's own getVertexPosition: the triangles around it are hit or
// missed by the last bit of where the kernel puts it. (The scenarios would not notice: three's code builds each hit again.)
compare( 'through vertices', ( { THREE: X, rng: r, record, int } ) => {

	const rv = s => ( r() * 2 - 1 ) * s;
	for ( let k = 0; k < 12; k ++ ) {

		const g = new X.PlaneGeometry( 4, 4, 7, 7 ), n = g.attributes.position.count, side = [ X.DoubleSide, X.FrontSide, X.BackSide ][ k % 3 ];
		if ( k % 2 ) { g.morphAttributes.position = [ 0, 1, 2 ].map( () => new X.BufferAttribute( Float32Array.from( { length: 3 * n }, () => rv( 0.3 ) ), 3 ) ); g.morphTargetsRelative = k % 4 === 1; }
		const skin = k % 6 !== 1 && k % 6 !== 3, o = new ( skin ? X.SkinnedMesh : X.Mesh )( g, new X.MeshBasicMaterial( { side } ) );
		if ( k % 2 ) for ( let i = 0; i < 3; i ++ ) o.morphTargetInfluences[ i ] = r() * 0.5;
		if ( skin ) {

			g.setAttribute( 'skinIndex', new X.BufferAttribute( Uint16Array.from( { length: 4 * n }, () => int( 5 ) ), 4 ) );
			g.setAttribute( 'skinWeight', new X.BufferAttribute( Float32Array.from( { length: 4 * n }, () => r() * 0.5 ), 4 ) );
			const bones = Array.from( { length: 5 }, () => new X.Bone() );
			for ( const b of bones ) { o.add( b ); b.position.set( rv( 0.3 ), rv( 0.3 ), rv( 0.3 ) ); b.rotation.z = rv( 1 ); b.scale.setScalar( 0.8 + 0.4 * r() ); }
			o.updateMatrixWorld(); // so that the bones' inverses are not the identity
			o.bind( new X.Skeleton( bones ), new X.Matrix4().makeRotationZ( rv( 0.1 ) ) );
			for ( const b of bones ) b.rotation.set( rv( 0.2 ), rv( 0.2 ), rv( 0.2 ) );
			o.bindMode = X.DetachedBindMode;

		}

		o.updateMatrixWorld();
		const v = new X.Vector3(), c = new X.Raycaster();
		for ( let i = 0; i < n; i ++ ) {

			o.getVertexPosition( i, v );
			c.set( new X.Vector3( v.x, v.y, 20 ), new X.Vector3( 0, 0, - 1 ) );
			record( o.type + ' ' + i, [ v, ...c.intersectObject( o, false ).flatMap( h => [ h.faceIndex, h.distance, h.normal, h.uv ] ) ] );

		}

	}

}, seeds );

for ( const k of Object.keys( calls ).sort() ) console.log( `     ${k}: ${calls[ k ].kernel} by the kernel, ${calls[ k ].three} by three's loop` );
for ( const k of [ 'Mesh, BVH', 'Mesh', 'morphed Mesh', 'SkinnedMesh', 'morphed SkinnedMesh', 'lines', 'points' ] ) if ( ! calls[ k ] || calls[ k ].kernel < 5 * seeds ) { fails ++; console.log( `FAIL ${k}: the kernel hardly ever answered` ); }
console.log( fails ? 'FAIL' : 'PASS' );
process.exit( fails ? 1 : 0 );
