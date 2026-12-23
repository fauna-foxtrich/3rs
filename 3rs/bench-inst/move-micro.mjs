// node move-micro.mjs <tree>: 10,000 attached meshes with their own geometry and material, one in seven turned per frame:
// ns per rotation.y += 0.1, per position.x += 1, and per object for reading what a draw reads (matrixWorld hooks aside)
const tree = process.argv[ 2 ];
const T = await import( tree + '/src/Three.js' );
const N = 10000, F = 400, s = new T.Scene(), a = [];
for ( let i = 0; i < N; i ++ ) { const m = new T.Mesh( new T.BoxGeometry( 1 + i / N, 1, 1 ), new T.MeshBasicMaterial() ); m.position.set( i % 100 + 0.5, 0, i / 100 ); m.rotation.set( Math.random(), Math.random(), Math.random() ); s.add( m ); a.push( m ); }
s.updateMatrixWorld();
const t = { turn: [], shift: [], pass: [] };
for ( let f = 0; f < F; f ++ ) {

	let b = performance.now(); for ( let i = f % 7; i < N; i += 7 ) a[ i ].rotation.y += 0.1; t.turn.push( ( performance.now() - b ) * 7e6 / N );
	b = performance.now(); for ( let i = f % 7; i < N; i += 7 ) a[ i ].position.x += 1; t.shift.push( ( performance.now() - b ) * 7e6 / N );
	b = performance.now(); s.updateMatrixWorld(); t.pass.push( ( performance.now() - b ) * 1e6 / N );
	if ( f % 10 === 0 ) await new Promise( r => setTimeout( r, 5 ) );

}

const med = x => x.slice( F / 4 ).sort( ( p, q ) => p - q )[ Math.floor( F * 3 / 8 ) ];
console.log( tree.split( '/' ).pop(), Object.entries( t ).map( ( [ k, v ] ) => k + ' ' + med( v ).toFixed( 1 ) ).join( '  ' ) );
