// Building and walking trees: ns per object. node --expose-gc tree.mjs TREE [rounds]   ( one JSON line )
const { Object3D, Mesh, Group, BoxGeometry, MeshBasicMaterial, Scene } = await import( process.argv[ 2 ] + '/src/Three.js' );
const N = 10000, R = Number( process.argv[ 3 ] || 40 ), g = new BoxGeometry(), m = new MeshBasicMaterial();
await new Promise( r => setTimeout( r, 50 ) ); // the kernel is in
const out = {}, time = ( k, f, per = N ) => { gc(); const t = performance.now(); f(); ( out[ k ] ??= [] ).push( ( performance.now() - t ) * 1e6 / per ); };
const flat = () => { const s = new Scene(); for ( let i = 0; i < N; i ++ ) s.add( new Mesh( g, m ) ); return s; };
const groups = () => { const s = new Scene(); for ( let i = 0; i < N / 5; i ++ ) { const q = new Group(); for ( let k = 0; k < 4; k ++ ) q.add( new Mesh( g, m ) ); s.add( q ); } return s; };
const F = flat(), G = groups(), pool = Array.from( { length: N }, () => new Object3D() ); F.updateMatrixWorld(); G.updateMatrixWorld();
const own = o => { let n = 1; const c = o.children; for ( let i = 0; i < c.length; i ++ ) n += own( c[ i ] ); return n; }, up = o => { let n = 0; for ( let p = o.parent; p !== null; p = p.parent ) n ++; return n; };
let sink = 0;
for ( let r = 0; r < R; r ++ ) {

	time( 'new Object3D', () => { for ( let i = 0; i < N; i ++ ) sink += new Object3D().id; } );
	time( 'new Mesh', () => { for ( let i = 0; i < N; i ++ ) sink += new Mesh( g, m ).id; } );
	const s = new Group();
	time( 'add', () => { for ( let i = 0; i < N; i ++ ) s.add( pool[ i ] ); } );
	time( 'remove (last first)', () => { for ( let i = N - 1; i >= 0; i -- ) s.remove( pool[ i ] ); } );
	time( 'traverse, flat', () => { for ( let k = 0; k < 10; k ++ ) F.traverse( o => { sink += o.id; } ); }, 10 * N );
	time( 'traverse, groups', () => { for ( let k = 0; k < 10; k ++ ) G.traverse( o => { sink += o.id; } ); }, 10 * N );
	time( 'updateMatrixWorld, flat, still', () => { for ( let k = 0; k < 10; k ++ ) { F.children[ 0 ].position.x = k; F.updateMatrixWorld(); } }, 10 * N );

}
for ( let r = 0; r < R; r ++ ) { // after user code has read every array

	time( 'own loop over children', () => { for ( let k = 0; k < 10; k ++ ) sink += own( G ); }, 10 * N );
	time( 'own loop over parent', () => { for ( let k = 0; k < 10; k ++ ) for ( let i = 0; i < N; i ++ ) sink += up( F.children[ i ] ); }, 10 * N );

}
const keep = []; gc(); gc(); const h0 = process.memoryUsage(); for ( let i = 0; i < 50000; i ++ ) keep.push( new Object3D() ); gc(); gc();
out[ 'heap bytes per Object3D' ] = [ ( process.memoryUsage().heapUsed - h0.heapUsed - 8 * 50000 ) / 50000 ];
const res = {}; for ( const k in out ) { const a = out[ k ].slice( Math.floor( out[ k ].length / 4 ) ).sort( ( x, y ) => x - y ); res[ k ] = Number( a[ a.length >> 1 ].toFixed( 2 ) ); }
console.log( JSON.stringify( res ), sink > 0 && keep.length > 0 ? '' : '!' );
