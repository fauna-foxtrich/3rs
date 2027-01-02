// Gathering groups across other objects ( 3rs/kernel/src/batch.rs, batch_order ): two objects may only change places if their depths cannot be equal anywhere.
//   node 3rs/test/webgpu-reads/batch-order.mjs [--random 300] [--seed 1] [--tree DIR]     Exit 1 if two that touch have, or if nothing was ever moved.
// The draw oracle ( run.mjs --order free ) sees ties only between the same shape at the same place; this looks at every pair that stands the other way round than without `batch-order`.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { load, play } from './world.mjs';
const args = process.argv.slice( 2 ), opt = ( k, d ) => { const i = args.indexOf( '--' + k ); return i < 0 ? d : args[ i + 1 ]; };
const tree = path.resolve( opt( 'tree', path.join( import.meta.dirname, '../../..' ) ) ), from = + opt( 'seed', 1 ), count = + opt( 'random', 300 );
( globalThis.__3RS ??= {} ).smallScenes = true;
const N = await load( tree ), { planStats } = await import( pathToFileURL( path.join( tree, 'src/wasm/batch.js' ) ).href );
const random = seed => () => ( seed = ( Math.imul( seed, 1664525 ) + 1013904223 ) >>> 0 ) / 4294967296;
let bad = 0, swapped = 0, pairs = 0, inGroups = 0;

const key = m => m.position.toArray().map( Math.fround ).join(); // ( not by m.matrixWorld: a matrix that the application has in its hands is left to three )
const scene = ( seed, out ) => ( T ) => {

	const r = random( seed * 2654435761 >>> 0 ), scene = new T.Scene(), ortho = r() < 0.25, far = r() < 0.3, camera = ortho ? new T.OrthographicCamera( - 9, 9, 6, - 6, 0.5, 500 ) : new T.PerspectiveCamera( 50, 16 / 9, far ? 0.01 : 0.5, far ? 1e5 : 200 );
	const n = 20 + Math.floor( r() * 40 ), gap = 0.5 + r() * 2.2, flat = r() < 0.3, still = r() < 0.3, away = far ? still ? 30 : 300 : 0; // still: only the camera moves, away from where the depth buffer can tell them apart
	camera.position.z = ortho || far ? 30 : 16; scene.add( new T.DirectionalLight() );
	const G = [ new T.BoxGeometry(), new T.SphereGeometry( 0.5, 6, 5 ), new T.TetrahedronGeometry( 0.7 ), new T.PlaneGeometry( 1, 1 ) ], shared = new T.MeshStandardMaterial(), odd = new T.MeshStandardMaterial( [ { polygonOffset: true, polygonOffsetFactor: - 1 }, { colorWrite: false }, { depthFunc: T.GreaterDepth } ][ Math.floor( r() * 3 ) ] ), odds = r() < 0.5 ? 0.03 : 0.3;
	const meshes = []; out.meshes = meshes; out.camera = camera; out.odd = odd; out.eyes = [];
	for ( let i = 0; i < n; i ++ ) { const m = new T.Mesh( G[ Math.floor( r() * 4 ) ], r() < odds ? odd : shared ); m.position.set( ( i % 8 - 3.5 ) * gap + r() * 0.2, ( Math.floor( i / 8 ) - 3 ) * gap, ( flat ? 0 : r() * 3 ) - away ); m.scale.setScalar( 0.4 + r() * 0.8 ); meshes.push( m ); scene.add( m ); }
	if ( r() < 0.3 ) { const g = new T.Mesh( G[ 3 ], shared ); g.scale.setScalar( 50 ); g.position.z = r() * 3 - 0.3 - away; scene.add( g ); meshes.push( g ); }
	return { scene, camera, frame( f ) { if ( f > 2 && still ) camera.position.z += far ? 150 : 1; if ( f > 2 && ! still ) for ( const m of meshes ) if ( r() < 0.3 ) m.position.x += r() * 0.4 - 0.2; }, after( f ) { out.eyes[ f ] = camera.position.clone(); out[ f ] = new Map( meshes.map( m => [ key( m ), { s: m.geometry.boundingSphere.clone().applyMatrix4( new T.Matrix4().compose( m.position, m.quaternion, m.scale ) ), m } ] ) ); } };

};
const F = x => new Float32Array( new Uint32Array( [ x ] ).buffer )[ 0 ];
// the objects in the order in which the scene's pass draws them, frame by frame
const orders = ( log, out ) => { const all = []; let f = - 1; for ( const e of log ) { if ( typeof e === 'string' && e.startsWith( 'frame ' ) ) f ++; if ( e?.kind === 'pass' && e.draws.length > 3 ) all[ f ] = e.draws.map( d => out[ f ].get( Object.values( d.values[ 0 ].words ).slice( - 4, - 1 ).map( F ).join() ) ); } return all; };

for ( let seed = from; seed < from + count; seed ++ ) {

	const a = {}, b = {}, was = planStats.placed;
	globalThis.__3RS.off = [ 'batch-order' ]; const stock = orders( await play( N, scene( seed, a ), { mode: 'draws', pool: true } ), a );
	globalThis.__3RS.off = []; const ours = orders( await play( N, scene( seed, b ), { mode: 'draws', pool: true } ), b );
	inGroups += planStats.placed - was;

	for ( let f = 0; f < stock.length; f ++ ) {

		if ( stock[ f ].length !== ours[ f ].length || ours[ f ].includes( undefined ) || stock[ f ].includes( undefined ) ) { bad ++; console.log( 'program', seed, 'frame', f, 'draws are missing or not recognized' ); break; }
		const id = new Map( b.meshes.map( ( m, i ) => [ m, i ] ) ), idA = new Map( a.meshes.map( ( m, i ) => [ m, i ] ) ), place = new Map( stock[ f ].map( ( x, i ) => [ idA.get( x.m ), i ] ) );
		const list = ours[ f ].map( x => ( { ...x, at: place.get( id.get( x.m ) ) } ) );

		for ( let i = 0; i < list.length; i ++ ) for ( let k = i + 1; k < list.length; k ++ ) {

			pairs ++;
			const x = list[ i ], y = list[ k ];
			if ( x.at < y.at ) continue;
			swapped ++;
			const near = Math.max( x.s.center.distanceTo( b.eyes[ f ] ) + x.s.radius, y.s.center.distanceTo( b.eyes[ f ] ) + y.s.radius ), step = b.camera.isPerspectiveCamera ? near * near / ( b.camera.near * 16777216 ) : 500 / 16777216;
			const space = x.s.center.distanceTo( y.s.center ) - x.s.radius - y.s.radius;
			const why = x.m.material === b.odd || y.m.material === b.odd ? 'one of them has to stay' : space < 4 * step ? `they are ${ space.toPrecision( 3 ) } apart, and the depth buffer has steps of ${ step.toPrecision( 3 ) }` : null;
			if ( why !== null && bad ++ < 9 ) console.log( 'program', seed, 'frame', f, ':', id.get( x.m ), 'before', id.get( y.m ), ',', why );

		}

	}

}
if ( args.includes( '--stats' ) ) console.log( planStats );
console.log( `${count} programs, ${swapped} of ${pairs} pairs the other way round, ${inGroups} rows with their group, ${bad} bad` );
process.exit( bad || swapped === 0 ? 1 : 0 );
