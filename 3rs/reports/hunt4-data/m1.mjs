// matrices replaced, frozen, shared or redefined between frames; every draw's GL calls are hashed
const T = await import( process.argv[ 2 ] + '/src/Three.js' ); const { makeGL } = await import( '../../test/first-touch/gl.mjs' ); globalThis.self ??= globalThis;
const HS = x => { let h = 0; for ( let i = 0; i < x.length; i ++ ) h = ( h * 31 + x.charCodeAt( i ) ) | 0; return h; };
const cases = {
	replaceWorld: o => { o.matrixWorld = new T.Matrix4().makeTranslation( 1, 1, 0 ); o.matrixWorldAutoUpdate = false; }, replaceWorldThenWrite: ( o, k ) => { if ( k === 1 ) o.matrixWorld = new T.Matrix4(); else o.matrixWorld.elements[ 12 ] = k; o.matrixWorldAutoUpdate = false; },
	replaceLocal: ( o, k ) => { o.matrixAutoUpdate = false; if ( k === 1 ) o.matrix = new T.Matrix4().makeTranslation( 2, 0, 0 ); else o.matrix.elements[ 13 ] = k; o.matrixWorldNeedsUpdate = true; },
	replaceLocalNoFlag: ( o, k ) => { o.matrixAutoUpdate = false; o.matrix = new T.Matrix4().makeTranslation( k, 0, 0 ); }, shareWorld: ( o, k, a ) => { a.matrixWorldAutoUpdate = false; a.matrixWorld = o.matrixWorld; o.position.x = k; },
	oldHeld: ( o, k ) => { if ( k === 1 ) { o.old = o.matrixWorld; o.matrixWorld = o.matrixWorld.clone(); } o.old.elements[ 12 ] = 9 + k; o.position.x = k; }, own: ( o, k ) => { Object.defineProperty( o, 'matrixWorldNeedsUpdate', { value: true, writable: true, configurable: true } ); o.matrixAutoUpdate = false; o.position.x = k; if ( k > 1 ) o.updateMatrix(); },
	redefine: ( o, k ) => { const m = new T.Matrix4().makeTranslation( k, 2, 0 ); Object.defineProperty( o, 'matrixWorld', { get: () => m, set() {}, configurable: true } ); }, geometrySphere: ( o, k ) => { o.geometry = o.geometry.clone(); o.geometry.boundingSphere = { center: new T.Vector3( k & 1 ? 0 : 99, 0, 0 ), radius: 1, clone() { return this; } }; o.geometry.boundingSphere = new T.Sphere( new T.Vector3( k & 1 ? 0 : 999, 0, 0 ), 1 ); },
	sphereMoved: ( o, k ) => { o.geometry.computeBoundingSphere(); o.geometry.boundingSphere.center.x = k & 1 ? 0 : 999; }, attrSwap: ( o, k ) => { const p = o.geometry.attributes.position; p.array = p.array.slice(); p.array[ 0 ] = k; p.needsUpdate = true; }, colorObj: ( o, k ) => { o.material = o.material.clone(); o.material.color = new T.Color( k / 9, 0, 0 ); },
	uniformsNew: ( o, k ) => { o.onBeforeRender = () => { o.material.color.setRGB( k / 7, 0, 0 ); o.material.needsUpdate = k === 2; }; }, layersNew: ( o, k ) => { const l = new T.Layers(); l.set( k & 1 ); try { o.layers = l; } catch ( e ) {} }, freeze: ( o, k ) => { if ( k === 1 ) Object.freeze( o.position ); o.updateMatrix(); }, proto: ( o, k ) => { Object.setPrototypeOf( o, class extends T.Mesh { updateMatrixWorld( f ) { this.position.y = k; super.updateMatrixWorld( f ); } }.prototype ); },
};
for ( const [ n, f ] of Object.entries( cases ) ) for ( const many of [ 3, 40 ] ) {
	const log = [], canvas = { width: 320, height: 200, style: {}, getContext() { return null; }, addEventListener() {}, removeEventListener() {} }, r = new T.WebGLRenderer( { canvas, context: makeGL( log, canvas ) } );
	const scene = new T.Scene(), cam = new T.PerspectiveCamera( 50, 1.6, 0.1, 100 ), g = new T.BoxGeometry(), m = new T.MeshBasicMaterial(), a = []; cam.position.z = 20;
	for ( let i = 0; i < many; i ++ ) { const o = new T.Mesh( g, m ); o.position.set( i % 7 - 3, i % 5 - 2, 0 ); ( i % 9 === 8 ? a[ i - 1 ] : scene ).add( o ); a.push( o ); }
	const out = []; r.render( scene, cam ); r.render( scene, cam );
	for ( let k = 1; k < 5; k ++ ) { log.length = 0; let e = ''; try { f( a[ 1 ], k, a[ 2 ] ); r.render( scene, cam ); } catch ( x ) { e = x.message; } out.push( e + HS( JSON.stringify( log ) ) ); } console.log( n, many, out.join( ' ' ) );
}
