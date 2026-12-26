// Rays that can hit nothing or next to nothing, against the pristine stock release in one Node process: matrices of zeros
// (instances never placed), scales of 0, NaN and Infinity, rays that graze a bounding sphere, geometries that change between
// two rays, and user code that runs on the way: what is hit, what it is called with, how often, and what is thrown.
//   node 3rs/test/picking/zeros.mjs [--seeds 100] [--always] [--tree DIR]
// `--always`: no minimum sizes, the BVH at the first ray.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { pristine } from '../../stock.mjs';

const arg = ( k, d ) => { const i = process.argv.indexOf( '--' + k ); return i < 0 ? d : process.argv[ i + 1 ]; };
const tree = path.resolve( arg( 'tree', path.join( path.dirname( fileURLToPath( import.meta.url ) ), '../../..' ) ) ), seeds = Number( arg( 'seeds', 100 ) );
const at = ( dir, f ) => import( pathToFileURL( path.join( dir, f ) ).href );
if ( process.argv.includes( '--always' ) ) globalThis.__3RS = { alwaysWasm: true, raycastMinTriangles: 0 };
const S = await at( pristine(), 'src/Three.Core.js' ), T = await at( tree, 'src/Three.Core.js' ), { pick } = await at( tree, 'src/wasm/pick.js' );

new T.Raycaster(); new T.Mesh();
const reach = pick.rays.reach, seen = [ 0, 0, 0 ];
let zeros = 0; // meshes without size that were passed over unasked
if ( reach ) pick.rays.reach = ( o, c ) => { const r = reach( o, c ); seen[ r ] ++; if ( r === 1 && o.matrixWorld.elements[ 0 ] === 0 && o.matrixWorld.elements[ 15 ] === 0 ) zeros ++; return r; };

const random = seed => () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul( seed ^ seed >>> 15, 1 | seed ); t = t + Math.imul( t ^ t >>> 7, 61 | t ) ^ t; return ( ( t ^ t >>> 14 ) >>> 0 ) / 4294967296; };
const text = v => typeof v === 'number' ? ( Object.is( v, - 0 ) ? '-0' : String( v ) ) : v && v.toArray ? v.toArray().map( text ).join() : String( v );
const hit = h => [ h.distance, h.point, h.faceIndex, h.instanceId, h.index, h.uv, h.normal, h.face && h.face.materialIndex, h.barycoord, h.object.name ].map( text ).join( ' ' );
let fails = 0;

function compare( name, run, n = seeds ) {

	let differ = 0, records = 0, hits = 0;
	for ( let s = 1; s <= n; s ++ ) {

		const [ a, b ] = [ S, T ].map( X => {

			const out = [], r = random( s * 7919 );
			const cast = ( c, o ) => { const l = []; try { c.intersectObject( o, true, l ); } catch ( e ) { out.push( e.constructor.name ); } if ( X === S ) hits += l.length; out.push( l.map( hit ).join( '\n' ) ); };
			run( { X, r, s, cast, out, rv: k => ( r() * 2 - 1 ) * k, one: l => l[ Math.floor( r() * l.length ) ] } );
			return out;

		} );
		records += a.length;
		for ( let i = 0; i < Math.max( a.length, b.length ); i ++ ) if ( a[ i ] !== b[ i ] && differ ++ < 3 ) console.log( `  ${name} seed ${s} #${i}\n    three ${String( a[ i ] ).slice( 0, 300 )}\n    here  ${String( b[ i ] ).slice( 0, 300 )}` );

	}
	if ( differ || hits === 0 ) fails ++;
	console.log( `${differ || hits === 0 ? 'FAIL' : 'ok  '} ${name}: ${n} seeds, ${records} records, ${hits} hits, ${differ} different` );

}

const geometry = ( { X, one } ) => one( [ () => new X.PlaneGeometry( 1.5, 1.5 ), () => new X.BoxGeometry(), () => new X.BoxGeometry().toNonIndexed(), () => new X.IcosahedronGeometry( 1, 1 ), () => new X.SphereGeometry( 1, 20, 12 ) ] )();

// one mesh at a time, its matrix and its sphere of every sort
compare( 'spheres', t => {

	const { X, r, rv, one, cast, out } = t, odd = [ 0, - 0, NaN, Infinity, - Infinity, 1e-200, 1e200, 1 ];
	for ( let k = 0; k < 40; k ++ ) {

		const g = geometry( t ), m = new X.MeshBasicMaterial( { side: one( [ X.FrontSide, X.BackSide, X.DoubleSide ] ) } ), parent = new X.Group(), o = new X.Mesh( g, m );
		parent.add( o );
		o.position.set( rv( 1 ), rv( 1 ), rv( 3 ) ); o.rotation.set( rv( 3 ), rv( 3 ), rv( 3 ) ); o.scale.set( rv( 2 ), rv( 2 ), rv( 2 ) );
		if ( k % 4 === 1 ) o.scale[ one( [ 'x', 'y', 'z' ] ) ] = one( odd );
		if ( k % 8 === 1 ) o.scale.setScalar( one( [ 0, 0, 1e-170, 1e160 ] ) );
		if ( k % 8 === 5 ) o.position.set( 0, 0, one( odd ) );
		if ( r() < 0.2 ) parent.scale.setScalar( one( [ 0, 2, - 1 ] ) );
		if ( r() < 0.3 ) out.push( text( o.matrixWorld.elements[ 0 ] ) ); // handed out
		parent.updateMatrixWorld();
		if ( k % 6 === 2 ) { o.matrixWorldAutoUpdate = false; const e = o.matrixWorld.elements; if ( r() < 0.4 ) e.fill( 0 ); else e[ Math.floor( r() * 16 ) ] = one( odd ); }
		if ( k % 6 === 3 ) { o.matrixAutoUpdate = false; o.matrix.elements.fill( 0 ); if ( r() < 0.5 ) o.matrix.elements[ one( [ 3, 7, 11, 12, 15 ] ) ] = one( odd ); parent.updateMatrixWorld( true ); }
		if ( k % 6 === 4 ) { // no size, and something of the user's

			o.matrixAutoUpdate = false; o.matrix.elements.fill( 0 ); parent.updateMatrixWorld( true );
			g.computeBoundingSphere();
			if ( r() < 0.5 ) o.getVertexAttribute = function ( name, i, v ) { out.push( 'vertex ' + i ); return X.Mesh.prototype.getVertexAttribute.call( this, name, i, v ); };
			else if ( r() < 0.5 ) { o.matrix.identity(); parent.updateMatrixWorld( true ); g.boundingSphere.radius = 0; g.boundingSphere.center.x = NaN; }

		}
		if ( k % 5 === 1 && g.boundingSphere === null ) g.computeBoundingSphere();
		if ( k % 10 === 1 ) g.boundingSphere.radius = one( [ - 1, 0, NaN, Infinity, 0.3, 1e200 ] );
		if ( k % 10 === 6 ) g.boundingSphere.center.x = one( odd );
		if ( r() < 0.2 ) g.computeBoundingBox();
		if ( k % 18 === 4 ) { g.morphAttributes.position = [ undefined ]; o.morphTargetInfluences = [ 1 ]; } // three throws
		if ( r() < 0.1 ) o.position.x += 1; // not updated: as in stock, the old place

		for ( let i = 0; i < 6; i ++ ) {

			const c = new X.Raycaster( new X.Vector3( rv( 2 ), rv( 2 ), rv( 6 ) ), new X.Vector3( rv( 0.3 ), rv( 0.3 ), - 1 ).normalize(), one( [ 0, 0, 1, 3, r() * 5 ] ), one( [ Infinity, Infinity, 4, r() * 8, 0 ] ) );
			if ( i === 4 ) c.ray.direction.multiplyScalar( one( [ 0, 1.5, 3, 0.4, 1e-60, 1e60 ] ) );
			if ( i === 5 ) c.ray[ one( [ 'origin', 'direction' ] ) ][ one( [ 'x', 'y', 'z' ] ) ] = one( odd );
			// a ray that touches the sphere, but for the last bits
			if ( i === 3 && g.boundingSphere !== null ) { const s = g.boundingSphere.clone().applyMatrix4( o.matrixWorld ), a = r() * 7; c.set( new X.Vector3( s.center.x + s.radius * Math.cos( a ), s.center.y + s.radius * Math.sin( a ), 9 ), new X.Vector3( 0, 0, - 1 ) ); if ( r() < 0.5 ) { c.near = 9 - s.center.z; c.far = c.near + 1; } }
			cast( c, o );

		}

	}

} );

// a class field over three's accessor, and no update before the first ray
compare( 'class fields', ( { X, r, rv, cast } ) => {

	class Rock extends X.Mesh { matrixWorld = new X.Matrix4().makeTranslation( rv( 2 ), rv( 2 ), 0 ); }
	for ( let k = 0; k < 20; k ++ ) { const g = new X.BoxGeometry(); g.computeBoundingSphere(); cast( new X.Raycaster( new X.Vector3( rv( 2 ), rv( 2 ), 9 ), new X.Vector3( 0, 0, - 1 ) ), new Rock( g, new X.MeshBasicMaterial() ) ); }

} );

// instances never placed, with everything that can go wrong or be watched on the way
compare( 'instances of zeros', t => {

	const { X, r, rv, one, cast, out } = t, g = geometry( t ), log = [];
	const multi = r() < 0.4, side = [ X.FrontSide, X.DoubleSide, X.BackSide ], mats = [ 0, 1, 2, 3, 4, 5 ].map( () => new X.MeshBasicMaterial( { side: one( side ) } ) );
	const o = new X.InstancedMesh( g, multi ? mats : mats[ 0 ], 60 ), m = new X.Matrix4(), e = new X.Euler();
	if ( t.s % 5 ) o.instanceMatrix.array.fill( 0 ); // else: as three makes them, at the origin
	for ( let i = 0; i < 60; i ++ ) if ( r() < 0.1 ) o.setMatrixAt( i, m.makeRotationFromEuler( e.set( rv( 3 ), rv( 3 ), rv( 3 ) ) ).setPosition( rv( 1 ), rv( 1 ), rv( 5 ) ) );
	if ( r() < 0.3 ) for ( let i = 0; i < 9; i ++ ) o.instanceMatrix.array[ Math.floor( r() * 960 ) ] = one( [ 0, NaN, Infinity, 1, 1, 1 ] );
	if ( r() < 0.3 ) g.groups.length = 0; else if ( r() < 0.2 ) g.groups.push( { start: 0, count: 6, materialIndex: 9 } );
	const kind = t.s % 15, a = g.attributes.position, watch = ( q, name ) => { const f = q[ name ]; q[ name ] = function ( ...p ) { log.push( name + p[ 0 ] ); return f.apply( this, p ); }; };
	if ( kind === 7 || kind === 8 ) o.instanceMatrix.array.fill( 0 ); // so that what is missing is found by those alone
	let undo = null;
	if ( kind === 1 && g.index ) watch( g.index, 'getX' );
	if ( kind === 2 ) watch( a, 'getY' );
	if ( kind === 3 ) { let v = X.DoubleSide; Object.defineProperty( mats[ 0 ], 'side', { get() { log.push( 'side' ); return v; }, set( x ) { v = x; } } ); }
	if ( kind === 4 ) Object.defineProperty( mats[ 0 ], 'side', { get() { throw new RangeError(); } } );
	if ( kind === 5 ) o.material = null;
	if ( kind === 6 ) a.array = null;
	if ( kind === 7 && g.index ) g.index.array = null;
	if ( kind === 8 ) g.morphAttributes.position = [ undefined ];
	if ( kind === 9 ) g.morphAttributes.position = [ a.clone(), a ];
	if ( kind === 10 ) { const P = X.Mesh.prototype, f = P.getVertexAttribute; P.getVertexAttribute = function ( name, i, v ) { log.push( i ); return f.call( this, name, i, v ); }; undo = () => { P.getVertexAttribute = f; }; }
	if ( kind === 11 ) { // the geometry, the material or the matrices change between two instances

		const P = X.Mesh.prototype, f = P.raycast, other = geometry( t ), what = one( [ 'geometry', 'array', 'side', 'throw', 'matrix' ] );
		let n = 0;
		P.raycast = function ( c, l ) {

			if ( ++ n % 20 === 10 ) {

				if ( what === 'geometry' ) this.geometry = n % 40 === 10 ? other : g;
				if ( what === 'array' ) a.array[ 2 ] += 0.5;
				if ( what === 'side' ) mats[ 0 ].side = one( side );
				if ( what === 'throw' ) g.setAttribute( 'position', n % 40 === 10 ? new X.BufferAttribute( new Float32Array( 0 ), 3 ) : a );
				if ( what === 'matrix' ) this.matrixWorld.elements[ 0 ] = 1;

			}
			return f.call( this, c, l );

		};
		undo = () => { P.raycast = f; };

	}
	if ( kind === 12 ) { const P = X.Mesh.prototype, f = P._computeIntersections; P._computeIntersections = function ( c, l, q ) { log.push( text( q.direction ) ); return f.call( this, c, l, q ); }; undo = () => { P._computeIntersections = f; }; }
	if ( kind === 13 ) { const P = X.Ray.prototype, f = P.intersectTriangle; P.intersectTriangle = function ( ...p ) { log.push( text( p[ 0 ] ) ); return f.apply( this, p ); }; undo = () => { P.intersectTriangle = f; }; }
	if ( kind === 14 ) { const P = X.Vector3.prototype, f = P.fromBufferAttribute; P.fromBufferAttribute = function ( q, i ) { log.push( i ); return f.call( this, q, i ).multiplyScalar( 1.5 ); }; undo = () => { P.fromBufferAttribute = f; }; }

	try {

		if ( r() < 0.5 ) o.boundingSphere = new X.Sphere( new X.Vector3(), 100 );
		for ( let i = 0; i < 6; i ++ ) cast( new X.Raycaster( new X.Vector3( rv( 1 ), rv( 1 ), 9 ), new X.Vector3( rv( 0.1 ), rv( 0.1 ), - 1 ).normalize(), i % 3, i === 5 ? 9 : Infinity ), o );

	} catch ( x ) { out.push( x.constructor.name ); } finally { if ( undo ) undo(); }

	out.push( kind === 3 ? String( log.length > 0 ) : log.length + ': ' + log.slice( 0, 400 ).join() ); // (the kernel asks for `side` once for all triangles)

}, 6 * seeds );

compare( 'batches of zeros', t => {

	const { X, r, rv, one, cast, out } = t, b = new X.BatchedMesh( 50, 2000, 9000, new X.MeshBasicMaterial( { side: one( [ X.FrontSide, X.DoubleSide ] ) } ) ), m = new X.Matrix4();
	const ids = [ new X.PlaneGeometry( 1.5, 1.5 ), new X.BoxGeometry(), new X.SphereGeometry( 1, 20, 12 ) ].map( g => b.addGeometry( g ) );
	for ( let i = 0; i < 50; i ++ ) { b.addInstance( one( ids ) ); b.setMatrixAt( i, r() < 0.8 ? new X.Matrix4().set( ...new Array( 16 ).fill( 0 ) ) : m.makeTranslation( rv( 1 ), rv( 1 ), rv( 5 ) ) ); }
	if ( r() < 0.3 ) b.setMatrixAt( 7, new X.Matrix4().set( NaN, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, one( [ 0, 1 ] ) ) );
	b.boundingSphere = new X.Sphere( new X.Vector3(), 100 );
	if ( t.s % 5 === 0 ) b.material = null;
	try { for ( let i = 0; i < 6; i ++ ) cast( new X.Raycaster( new X.Vector3( rv( 1 ), rv( 1 ), 9 ), new X.Vector3( rv( 0.1 ), rv( 0.1 ), - 1 ).normalize() ), b ); } catch ( x ) { out.push( x.constructor.name ); }

} );

// few triangles, changed now and then: the kernel is not asked for a while, and has to be right when it is again
compare( 'changing geometries', t => {

	const { X, r, rv, one, cast } = t, g = geometry( t ), every = one( [ 1, 2, 5, 10, 17, 40 ] );
	if ( r() < 0.3 ) { const p = g.attributes.position; g.setAttribute( 'position', new X.BufferAttribute( Int16Array.from( p.array, v => v * 100 ), 3 ) ); g.scale = null; }
	const o = new X.Mesh( g, new X.MeshBasicMaterial( { side: X.DoubleSide } ) ), a = g.attributes.position, big = a.array instanceof Int16Array ? 100 : 1;
	o.scale.setScalar( 1 / big ); o.updateMatrixWorld();
	for ( let k = 0; k < 90; k ++ ) {

		if ( k % every === every - 1 ) { a.array[ Math.floor( r() * a.array.length ) ] += rv( 0.4 ) * big; if ( r() < 0.5 ) a.needsUpdate = true; }
		if ( k === 50 ) g.setDrawRange( 3 * Math.floor( r() * 3 ), one( [ 3, 30, Infinity ] ) );
		if ( k === 70 ) { if ( g.index ) g.setIndex( Array.from( g.index.array ).reverse() ); }
		cast( new X.Raycaster( new X.Vector3( rv( 1 ), rv( 1 ), 9 ), new X.Vector3( 0, 0, - 1 ) ), o );

	}

} );

console.log( `     spheres: ${seen[ 1 ]} missed, ${seen[ 2 ]} reached, ${seen[ 0 ]} left to three's code; ${zeros} instances of zeros passed over` );
if ( seen[ 1 ] < 1000 || seen[ 2 ] < 1000 || zeros < 1000 ) { fails ++; console.log( 'FAIL the short cuts were hardly ever taken' ); }
console.log( fails ? 'FAIL' : 'PASS' );
process.exit( fails ? 1 : 0 );
