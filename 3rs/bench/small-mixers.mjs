// mixer.update for small mixers: where the kernel path crosses three's own loop.
//   (MIXERS=n: how many; by default 3000 with one track, so that they do not fit in the caches)
//   node 3rs/bench/small-mixers.mjs <tree>,<tree>,.. [rounds] [cells]    ns per mixer; median of the paired ratios to the first tree
// A process per tree, cell and round, taking turns. Every frame is a job of its own, as in an app (what the engine keeps until the end of
// a job is then paid for on each frame). cells: kind:tracks:values,..  kinds: morph (all influences of a mesh), pos, quat, mix (pos + quat)
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const med = a => a.sort( ( x, y ) => x - y )[ a.length >> 1 ];
const CELLS = [ 'morph:1:1', 'morph:1:4', 'morph:1:15', 'morph:1:50', 'morph:2:15', 'morph:4:15', 'morph:16:15', 'pos:1:3', 'pos:2:3', 'pos:4:3', 'pos:8:3', 'pos:32:3', 'quat:1:4', 'quat:2:4', 'quat:4:4', 'quat:8:4', 'mix:2:0', 'mix:4:0', 'mix:16:0' ];

if ( process.argv[ 2 ] !== '--one' ) {

	const [ list, rounds = '5', cells ] = process.argv.slice( 2 ), trees = list.split( ',' );
	console.log( 'cell'.padEnd( 13 ), trees.map( t => path.basename( path.resolve( t ) ).padStart( 9 ) ).join( ' ' ) );

	for ( const cell of cells ? cells.split( ',' ) : CELLS ) {

		const r = trees.map( () => [] );
		for ( let i = 0; i < Number( rounds ); i ++ ) for ( let k = 0; k < trees.length; k ++ ) {

			const t = i & 1 ? trees.length - 1 - k : k;
			const p = spawnSync( process.execPath, [ fileURLToPath( import.meta.url ), '--one', path.resolve( trees[ t ] ), cell ], { encoding: 'utf8' } );
			if ( p.status !== 0 ) throw new Error( p.stderr );
			r[ t ].push( Number( p.stdout ) );

		}

		console.log( cell.padEnd( 13 ), r.map( a => med( a.slice() ).toFixed( 0 ).padStart( 9 ) ).join( ' ' ), r.slice( 1 ).map( a => { const q = a.map( ( v, i ) => v / r[ 0 ][ i ] ); return '  ' + med( q.slice() ).toFixed( 2 ) + ` [${Math.min( ...q ).toFixed( 2 )}-${Math.max( ...q ).toFixed( 2 )}]`; } ).join( ' ' ) );

	}

} else {

	const [ kind, tracks, values ] = process.argv[ 4 ].split( ':' ), n = Number( tracks ), V = Number( values );
	globalThis.self = globalThis;
	const T = await import( pathToFileURL( path.join( process.argv[ 3 ], 'src/Three.js' ) ).href );
	const K = 16, times = Array.from( { length: K }, ( _, i ) => i / 15 ), list = [];
	const wave = ( len, s ) => Array.from( { length: len }, ( _, i ) => 0.5 + 0.5 * Math.sin( i * 1.7 + s ) );

	for ( let j = 0; j < n; j ++ ) {

		if ( kind === 'morph' ) list.push( new T.NumberKeyframeTrack( `o${j}.morphTargetInfluences`, times, wave( K * V, j ) ) );
		else if ( kind === 'pos' || ( kind === 'mix' && j % 2 === 0 ) ) list.push( new T.VectorKeyframeTrack( `o${j}.position`, times, wave( K * 3, j ) ) );
		else {

			const q = [];
			for ( let i = 0; i < K; i ++ ) q.push( ...new T.Quaternion( Math.sin( i + j ), Math.cos( j ), 0.3, 1 ).normalize().toArray() );
			list.push( new T.QuaternionKeyframeTrack( `o${j}.quaternion`, times, q ) );

		}

	}

	const clip = new T.AnimationClip( 'c', 1, list ), N = Number( process.env.MIXERS || Math.max( 100, Math.round( 3000 / Math.sqrt( n ) ) ) ), mixers = [];

	for ( let c = 0; c < N; c ++ ) {

		const root = new T.Group();
		for ( let j = 0; j < n; j ++ ) { const o = kind === 'morph' ? new T.Mesh() : new T.Object3D(); o.name = 'o' + j; if ( kind === 'morph' ) o.morphTargetInfluences = new Array( V ).fill( 0 ); root.add( o ); }
		const m = new T.AnimationMixer( root );
		m.clipAction( clip ).play();
		m.update( c * 0.013 );
		mixers.push( m );

	}

	const s = [], frames = Math.max( 240, 100 + 200000 / N );
	for ( let i = 0; i < frames; i ++ ) {

		await new Promise( setImmediate );
		const t = performance.now();
		for ( const m of mixers ) m.update( 1 / 60 );
		if ( i >= 100 ) s.push( performance.now() - t );

	}

	console.log( med( s ) * 1e6 / N );

}
