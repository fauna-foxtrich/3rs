// finding 3: an onBeforeRender hook of a DOUBLE-SIDED glass mesh changes opaque or transparent meshes: three draws the glass's back in the
// transmission pass, outside any list, and the main pass comes after it
const T = await import( process.argv[ 2 ] + '/src/Three.js' ); const { makeGL } = await import( '../../test/first-touch/gl.mjs' );
globalThis.self ??= globalThis;
const edits = {
	none() {}, drawRange( g ) { g.setDrawRange( 0, 6 ); }, wireframe( g, m ) { m.wireframe = true; }, side( g, m ) { m.side = T.BackSide; },
	index( g ) { g.setIndex( [ 0, 1, 2 ] ); }, color( g, m ) { m.color.set( 0xff0000 ); }, held( g, m, o ) { o.matrixWorld.elements[ 12 ] = 3; }, matrix( g, m, o ) { o.matrixWorld.makeTranslation( 3, 0, 0 ); },
	attribute( g ) { g.setAttribute( 'position', new T.BufferAttribute( new Float32Array( 9 ), 3 ) ); }, material( g, m ) { m.map = new T.DataTexture( new Uint8Array( 4 ), 1, 1 ); m.map.needsUpdate = true; m.needsUpdate = true; },
	hook( g, m, o ) { o.onBeforeRender = () => { m.color.set( 0x00ff00 ); }; }, layers( g, m, o ) { o.layers.set( 3 ); }
};
for ( const mode of [ 'opaque', 'transparent' ] ) for ( const name in edits ) {
	const log = [], canvas = { width: 320, height: 200, clientWidth: 320, clientHeight: 200, style: {}, addEventListener() {}, removeEventListener() {} };
	const r = new T.WebGLRenderer( { canvas, context: makeGL( log, canvas ) } ), scene = new T.Scene(); let cam = new T.PerspectiveCamera( 50, 1.6, 0.1, 100 ); cam.position.z = 20;
	if ( mode === 'eyes' ) { cam.updateMatrixWorld(); const a = new T.ArrayCamera( [ cam.clone(), cam.clone() ] ); a.cameras.forEach( ( q, i ) => { q.viewport = new T.Vector4( i * 160, 0, 160, 200 ); q.updateMatrixWorld(); } ); a.position.copy( cam.position ); cam = a; }
	const g = new T.BoxGeometry(), m = new T.MeshBasicMaterial(), os = [];
	const row = ( g, m, y ) => { for ( let i = 0; i < 30; i ++ ) { const o = new T.Mesh( g, m ); o.position.set( i % 10 - 5, ( i / 10 | 0 ) + y, 0 ); scene.add( o ); os.push( o ); } };
	row( g, m, - 3 ); const hooked = new T.Mesh( new T.SphereGeometry(), new T.MeshPhysicalMaterial( { transmission: 1, side: T.DoubleSide } ) ); scene.add( hooked ); row( new T.BoxGeometry(), new T.MeshBasicMaterial(), 0 );
	if ( mode === 'transparent' ) for ( const o of os ) o.material.transparent = true;
	if ( mode === 'glass+target' ) r.setRenderTarget( new T.WebGLRenderTarget( 320, 200 ) ); // as under an EffectComposer
	let f = 0, done = false;
	hooked.onBeforeRender = () => { if ( f === 100 && ! done ) { done = true; edits[ name ]( g, m, os[ 7 ] ); } };
	for ( ; f < 102; f ++ ) {
		log.length = 0; r.render( scene, cam );
		const d = {}; for ( const l of log ) if ( l[ 0 ].startsWith( 'draw' ) ) { const k = l.join( ' ' ); d[ k ] = ( d[ k ] || 0 ) + 1; }
		let h = 0; for ( const c of JSON.stringify( log.map( l => l.map( x => ArrayBuffer.isView( x ) ? [ ...x ] : x ) ) ) ) h = h * 31 + c.charCodeAt( 0 ) | 0;
		if ( f > 98 ) console.log( mode, name, 'frame', f, JSON.stringify( d ), h );
	}
}
