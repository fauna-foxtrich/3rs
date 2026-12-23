// node build-micro.mjs <tree>: ns per object for construction, scene attachment, first and repeated matrix passes
const tree = process.argv[ 2 ];
const T = await import( tree + '/src/Three.js' );
const g = new T.BoxGeometry(), m = new T.MeshBasicMaterial(), N = 10000, R = 40;
const t = { object3D: [], mesh: [], place: [], add: [], firstPass: [], movePass: [] };
const time = ( k, fn ) => { const a = performance.now(); const r = fn(); t[ k ].push( ( performance.now() - a ) / N * 1e6 ); return r; };
for ( let r = 0; r < R; r ++ ) {

	time( 'object3D', () => { const o = []; for ( let i = 0; i < N; i ++ ) o.push( new T.Object3D() ); return o; } );
	const a = time( 'mesh', () => { const o = []; for ( let i = 0; i < N; i ++ ) o.push( new T.Mesh( g, m ) ); return o; } );
	time( 'place', () => { for ( let i = 0; i < N; i ++ ) { a[ i ].position.set( i, 1, 2 ); a[ i ].rotation.set( i, 1, 2 ); } } );
	const s = new T.Scene();
	time( 'add', () => { for ( let i = 0; i < N; i ++ ) s.add( a[ i ] ); } );
	time( 'firstPass', () => s.updateMatrixWorld() );
	time( 'movePass', () => { for ( let i = 0; i < N; i ++ ) { a[ i ].position.x += 1; a[ i ].rotation.x += 0.1; } s.updateMatrixWorld(); } );
	await new Promise( r => setTimeout( r, 5 ) );

}

const med = a => [ ...a.slice( R / 4 ) ].sort( ( x, y ) => x - y )[ Math.floor( R * 3 / 8 ) ];
console.log( tree.split( '/' ).pop(), JSON.stringify( Object.fromEntries( Object.entries( t ).map( ( [ k, v ] ) => [ k, + med( v ).toFixed( 0 ) ] ) ) ), 'ns/object' );
