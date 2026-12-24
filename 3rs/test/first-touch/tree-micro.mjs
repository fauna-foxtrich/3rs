// node 3rs/test/first-touch/tree-micro.mjs <tree A> <tree B> [rounds]: ns per object of the matrix pass over 10,000
// objects, two checkouts, a fresh process per sample, interleaved. For the changes in 3rs/reports/first-touch.md that add
// work to building an order (isBarrier) and to a pass with JS-driven children (updateTree).
//   build      the order rebuilt and the pass made (one object was moved to another parent)
//   move       every object moved                       quiet     nothing touched
//   barriers   1,000 of the objects are SkinnedMesh (driven from JS): one bone in ten moved       bquiet  nothing touched
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const [ , , A, B, last ] = process.argv;

if ( A === '--one' ) {

	const T = await import( B + '/src/Three.js' );
	const g = new T.BoxGeometry(), m = new T.MeshBasicMaterial(), out = {};
	const tree = skinned => {

		const s = new T.Scene(), all = [];
		for ( let i = 0; i < 100; i ++ ) {

			const p = new T.Group(); s.add( p );
			for ( let j = 0; j < 99; j ++ ) {

				let o;
				if ( skinned && j < 10 ) { o = new T.SkinnedMesh( g, m ); const b = new T.Bone(); o.add( b ); o.bind( new T.Skeleton( [ b ] ) ); all.push( b ); } else o = new T.Mesh( g, m );
				o.position.set( i, j, 1 ); p.add( o ); if ( ! skinned ) all.push( o );

			}

		}

		return { s, all };

	};
	const time = async ( name, before, run ) => {

		const t = [];
		for ( let k = 0; k < 300; k ++ ) { before( k ); const a = performance.now(); run(); t.push( ( performance.now() - a ) * 100 ); if ( k % 20 === 0 ) await new Promise( r => setTimeout( r, 2 ) ); }
		out[ name ] = t.slice( 100 ).sort( ( x, y ) => x - y )[ 100 ];

	};
	const { s, all } = tree( false ), up = () => s.updateMatrixWorld();
	up();
	await time( 'build', k => s.children[ k % 100 ].add( all[ ( k * 37 ) % all.length ] ), up );
	await time( 'move', () => { for ( const o of all ) o.position.x += 1; }, up );
	await time( 'quiet', () => {}, up );
	const b = tree( true ), bup = () => b.s.updateMatrixWorld();
	bup();
	await time( 'barriers', k => { for ( let i = k % 10; i < b.all.length; i += 10 ) b.all[ i ].position.x += 1; }, bup );
	await time( 'bquiet', () => {}, bup );
	console.log( JSON.stringify( out ) );

} else {

	const R = Number( last || 10 ), r = { A: [], B: [] };
	for ( let i = 0; i < R; i ++ ) for ( const k of i & 1 ? 'BA' : 'AB' ) r[ k ].push( JSON.parse( spawnSync( process.execPath, [ fileURLToPath( import.meta.url ), '--one', k === 'A' ? A : B ], { encoding: 'utf8' } ).stdout ) );
	const med = ( l, n ) => l.map( x => x[ n ] ).sort( ( x, y ) => x - y )[ R >> 1 ];
	for ( const n of Object.keys( r.A[ 0 ] ) ) { const a = med( r.A, n ), b = med( r.B, n ); console.log( `${n.padEnd( 9 )} A ${a.toFixed( 1 )}  B ${b.toFixed( 1 )} ns/object  B/A ${( b / a ).toFixed( 3 )}` ); }

}
