// What looking again at keyframes user code may hold costs (src/wasm/anim.js, refreshLoose): mixer.update, us per mixer.
//   node 3rs/bench/keyframes.mjs <tree A> <tree B> [rounds]     a process per tree and round, taking turns; median of the paired ratios
//   horse, robot      glTF clips from GLTFLoader, which says that the arrays are its own
//   robot-unmarked    the same from a loader that does not say so (a copy of GLTFLoader from elsewhere)
//   tracks            60 bones x position, quaternion, scale; typed arrays given to the constructors by user code
//   tracks-lists      the same from plain lists
import { spawnSync } from 'node:child_process';
import { register } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';

const SCENES = [ 'horse', 'robot', 'robot-unmarked', 'tracks', 'tracks-lists' ];
const med = a => a.sort( ( x, y ) => x - y )[ a.length >> 1 ];

if ( process.argv[ 2 ] !== '--one' ) {

	const [ a, b, rounds = '7' ] = process.argv.slice( 2 ), r = SCENES.map( () => [ [], [] ] );
	for ( let i = 0; i < Number( rounds ); i ++ ) for ( const t of i & 1 ? [ 1, 0 ] : [ 0, 1 ] ) {

		const p = spawnSync( process.execPath, [ fileURLToPath( import.meta.url ), '--one', path.resolve( [ a, b ][ t ] ) ], { encoding: 'utf8' } );
		if ( p.status !== 0 ) throw new Error( p.stderr );
		JSON.parse( p.stdout ).forEach( ( v, k ) => r[ k ][ t ].push( v ) );

	}

	SCENES.forEach( ( s, k ) => { const q = r[ k ][ 1 ].map( ( v, i ) => v / r[ k ][ 0 ][ i ] ), m = med( q.slice() ); console.log( s.padEnd( 16 ), med( r[ k ][ 0 ].slice() ).toFixed( 3 ).padStart( 9 ), med( r[ k ][ 1 ].slice() ).toFixed( 3 ).padStart( 9 ), m.toFixed( 3 ), `[${Math.min( ...q ).toFixed( 3 )} to ${Math.max( ...q ).toFixed( 3 )}]` ); } );

} else {

	const tree = process.argv[ 3 ], three = pathToFileURL( path.join( tree, 'src/Three.js' ) ).href;
	register( 'data:text/javascript,' + encodeURIComponent( `export async function resolve( s, c, n ) { return s === 'three' ? { url: ${JSON.stringify( three )}, shortCircuit: true } : n( s, c ); }` ) );
	globalThis.self = globalThis;
	const T = await import( three ), { GLTFLoader } = await import( pathToFileURL( path.join( tree, 'examples/jsm/loaders/GLTFLoader.js' ) ).href );
	const { clone } = await import( pathToFileURL( path.join( tree, 'examples/jsm/utils/SkeletonUtils.js' ) ).href );
	const load = f => { const b = fs.readFileSync( path.join( tree, 'examples/models/gltf', f ) ); return new GLTFLoader().parseAsync( b.buffer.slice( b.byteOffset, b.byteOffset + b.length ), '' ); };
	const out = [];

	for ( const scene of SCENES ) {

		const mixers = [], N = scene === 'horse' ? 3000 : 100;

		if ( scene.startsWith( 'tracks' ) ) {

			const own = scene === 'tracks' ? a => a : a => Array.from( a ), K = 31, times = own( Float32Array.from( { length: K }, ( _, i ) => i / 15 ) ), tracks = [];
			for ( let b = 0; b < 60; b ++ ) {

				const v = Float32Array.from( { length: K * 3 }, ( _, i ) => Math.sin( i + b ) ), q = new Float32Array( K * 4 );
				for ( let i = 0; i < K; i ++ ) new T.Quaternion( Math.sin( i + b ), Math.cos( b ), 0.3, 1 ).normalize().toArray( q, i * 4 );
				tracks.push( new T.VectorKeyframeTrack( `b${b}.position`, times, own( v ) ), new T.QuaternionKeyframeTrack( `b${b}.quaternion`, times, own( q ) ), new T.VectorKeyframeTrack( `b${b}.scale`, times, own( v.slice() ) ) );

			}

			const clip = new T.AnimationClip( 'c', 2, tracks );
			for ( let c = 0; c < N; c ++ ) { const root = new T.Group(); for ( let b = 0; b < 60; b ++ ) { const o = new T.Object3D(); o.name = 'b' + b; root.add( o ); } const m = new T.AnimationMixer( root ); m.clipAction( clip ).play(); mixers.push( m ); }

		} else {

			const P = T.KeyframeTrack.prototype, mark = Symbol.for( '3rs.ownKeyframes' ), f = P[ mark ];
			if ( scene === 'robot-unmarked' ) delete P[ mark ];
			const g = await load( scene === 'horse' ? 'Horse.glb' : 'RobotExpressive/RobotExpressive.glb' );
			if ( f !== undefined ) Object.defineProperty( P, mark, { value: f, configurable: true, writable: true } );
			for ( let c = 0; c < N; c ++ ) {

				const m = new T.AnimationMixer( clone( g.scene ) );
				if ( scene === 'horse' ) m.clipAction( g.animations[ 0 ] ).play();
				else { m.clipAction( g.animations.find( a => a.name === 'Walking' ) ).play(); m.clipAction( g.animations.find( a => a.name === 'Yes' ) ).play().setEffectiveWeight( 0.5 ); }
				mixers.push( m );

			}

		}

		mixers.forEach( ( m, c ) => m.update( c * 0.013 ) );
		const s = [];
		for ( let i = 0; i < 500; i ++ ) { const t = performance.now(); for ( const m of mixers ) m.update( 1 / 60 ); if ( i >= 200 ) s.push( performance.now() - t ); }
		out.push( med( s ) * 1000 / N );

	}

	console.log( JSON.stringify( out ) );

}
