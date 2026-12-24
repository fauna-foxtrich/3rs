const T = await import( process.argv[ 2 ] + '/src/Three.js' );
for ( const C of [ T.Line, T.LineLoop, T.LineSegments ] ) for ( const n of [ 0, 1, 2, 3, 200, 5000 ] ) for ( const idx of [ 0, 1 ] ) for ( const dr of [ null, [ 0, 0 ], [ 5, 0 ], [ 0, 1 ], [ 1, 2 ], [ 99999, 10 ], [ 1, 100 ], [ - 2, 5 ] ] ) {
	const p = []; for ( let i = 0; i < n; i ++ ) p.push( Math.cos( i ) * 2, Math.sin( i ) * 2, i % 3 * .1 );
	const g = new T.BufferGeometry().setAttribute( 'position', new T.Float32BufferAttribute( p, 3 ) );
	if ( idx ) g.setIndex( Array.from( { length: n }, ( _, i ) => n - 1 - i ) );
	if ( dr ) g.setDrawRange( ...dr );
	const o = new C( g ), r = new T.Raycaster( new T.Vector3( .3, .2, 5 ), new T.Vector3( 0, 0, - 1 ) ); r.params.Line.threshold = .4;
	let s; try { for ( let k = 0; k < 3; k ++ ) s = JSON.stringify( r.intersectObject( o ).map( h => [ h.distance, h.index, h.point ] ) ); } catch ( e ) { s = 'E ' + e.message; }
	let h = 0; for ( const c of s ) h = h * 31 + c.charCodeAt( 0 ) | 0;
	console.log( C.name, n, idx, String( dr ), s.length, h );
}
