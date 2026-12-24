// smaller claims of the second reader, one block each
const T = await import( process.argv[ 2 ] + '/src/Three.js' ); const { makeGL } = await import( '../../test/first-touch/gl.mjs' );
globalThis.self ??= globalThis;
const tryIt = ( name, f ) => { let x; try { x = f(); } catch ( e ) { x = 'THROWS ' + e.message; } console.log( name, JSON.stringify( x ) ); };
function setup() {
	const log = [], canvas = { width: 320, height: 200, clientWidth: 320, clientHeight: 200, style: {}, addEventListener() {}, removeEventListener() {} };
	const r = new T.WebGLRenderer( { canvas, context: makeGL( log, canvas ) } ), scene = new T.Scene(), cam = new T.PerspectiveCamera( 50, 1.6, 0.1, 100 ); cam.position.z = 20;
	for ( let i = 0; i < 8; i ++ ) { const o = new T.Mesh( new T.BoxGeometry(), new T.MeshBasicMaterial() ); o.position.x = i - 4; scene.add( o ); }
	const draw = () => { log.length = 0; r.render( scene, cam ); return log.filter( l => l[ 0 ].startsWith( 'draw' ) ).map( l => l.join( ' ' ) ).join() ; };
	return { scene, cam, draw, r };
}
for ( const C of [ 'Mesh', 'Line', 'Points', 'Sprite', 'Object3D', 'InstancedMesh', 'SkinnedMesh' ] ) tryIt( 'boundingSphere in ' + C, () => { const o = new T[ C ](); return [ 'boundingSphere' in o, o.boundingSphere, Object.keys( o ).includes( 'boundingSphere' ) ]; } );
tryIt( 'layers null, then again', () => { const o = new T.Mesh(); o.layers = null; o.layers = new T.Layers(); return o.layers.mask; } );
tryIt( 'layers undefined, then again', () => { const o = new T.Mesh(); o.layers = undefined; o.layers = new T.Layers(); return o.layers.mask; } );
for ( const kind of [ 'groups', 'instanced', 'instanced invisible' ] ) tryIt( 'LOD.update changes ' + kind, () => {
	const { scene, draw } = setup(); const g2 = new T.BoxGeometry(); g2.clearGroups(); g2.addGroup( 0, 12, 0 ); g2.addGroup( 12, 24, 1 ); const g1 = new T.PlaneGeometry(); g1.clearGroups(); g1.addGroup( 0, 6, 0 );
	const o = kind === 'groups' ? new T.Mesh( g2, [ new T.MeshBasicMaterial(), new T.MeshBasicMaterial() ] ) : new T.InstancedMesh( new T.PlaneGeometry(), new T.MeshBasicMaterial( { visible: kind !== 'instanced invisible' } ), 3 );
	const lod = new T.LOD(); let f = 0; lod.update = () => { if ( f === 3 ) { if ( kind === 'groups' ) o.geometry = g1; else o.material = new T.MeshBasicMaterial( { transparent: true } ); } };
	scene.add( lod, o ); const out = []; for ( ; f < 5; f ++ ) out.push( draw() ); return out;
} );
for ( const how of [ 'own test', 'written matrixWorld' ] ) tryIt( 'SkinnedMesh not bound, out of view, ' + how, () => {
	const { scene, draw } = setup(); const g = new T.BoxGeometry(), n = g.attributes.position.count; g.setAttribute( 'skinIndex', new T.Uint16BufferAttribute( new Uint16Array( n * 4 ), 4 ) ); g.setAttribute( 'skinWeight', new T.Float32BufferAttribute( new Float32Array( n * 4 ), 4 ) );
	const o = new T.SkinnedMesh( g, new T.MeshBasicMaterial() ); o.boundingSphere = new T.Sphere( new T.Vector3( 1000, 0, 0 ), 1 ); if ( how === 'own test' ) o.intersectsFrustum = () => false; scene.add( o );
	const out = []; for ( let f = 0; f < 4; f ++ ) { if ( how !== 'own test' ) scene.onBeforeRender = () => { o.matrixWorld.elements[ 13 ] = f; }; out.push( draw() ); } return out;
} );
for ( const how of [ 'own', 'prototype' ] ) tryIt( 'layers.test patched late, ' + how, () => {
	const { scene, draw } = setup(); const out = [ draw().length, draw().length ], P = T.Layers.prototype, t = P.test;
	if ( how === 'own' ) scene.children[ 3 ].layers.test = () => false; else P.test = () => false; out.push( draw().length ); P.test = t; return out;
} );
tryIt( 'LOD.update removes a later LOD', () => {
	const { scene, draw } = setup(); const a = new T.Group(), b = new T.Group(), l1 = new T.LOD(), l2 = new T.LOD(), calls = []; let f = 0;
	l1.update = () => { calls.push( f + ' first' ); if ( f === 3 ) b.remove( l2 ); }; l2.update = () => calls.push( f + ' second' ); a.add( l1 ); b.add( l2 ); scene.add( a, b ); for ( ; f < 5; f ++ ) draw(); return calls;
} );
tryIt( 'LOD.update hides an object before it', () => {
	const { scene, draw } = setup(); const l = new T.LOD(); let f = 0; l.update = () => { scene.children[ 0 ].visible = f !== 3; }; scene.add( l ); const out = []; for ( ; f < 6; f ++ ) out.push( draw().split( ',' ).length ); return out;
} );
