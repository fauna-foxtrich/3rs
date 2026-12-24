// What organ `data`'s questions cost the operations it never takes: small plain Float32 geometry. node small.mjs <tree with src/>
const T = await import( new URL( process.argv[ 2 ] + '/src/Three.js', 'file://' + process.cwd() + '/' ).href );
const m = new T.Matrix4().makeRotationX( 0.01 ), g = new T.BoxGeometry(), p = g.attributes.position, b = new T.Box3(), big = new T.SphereGeometry( 1, 8, 6 );
const ops = { apply: () => p.applyMatrix4( m ), box: () => b.setFromBufferAttribute( p ), sphere: () => g.computeBoundingSphere(), normals: () => g.computeVertexNormals(), normalize: () => g.normalizeNormals(), nonindexed: () => big.toNonIndexed(), 'new box': () => new T.BoxGeometry() };
const out = {};
for ( let round = 0; round < 12; round ++ ) for ( const k in ops ) { const t = performance.now(); for ( let i = 0; i < 20000; i ++ ) ops[ k ](); ( out[ k ] ??= [] ).push( ( performance.now() - t ) / 20 ); }
console.log( JSON.stringify( Object.fromEntries( Object.entries( out ).map( ( [ k, a ] ) => [ k, + a.slice( 4 ).sort( ( x, y ) => x - y )[ 3 ].toFixed( 3 ) ] ) ) ) );
