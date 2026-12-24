// Copies that user code makes by hand: is each its own object?   node --expose-gc cases.mjs <tree>
// Object.assign, spread and Object.create of a material, a geometry, a mesh, a light's shadow, a skeleton, after the source was
// used; then both are changed and drawn, raycast, or outlive the source. One line per case; run.mjs compares two trees.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fakeGL } from '../retain/gl.mjs';

globalThis.self = globalThis; globalThis.requestAnimationFrame = () => 0; globalThis.cancelAnimationFrame = () => 0;
console.warn = () => {};
const T = await import( pathToFileURL( path.resolve( process.argv[ 2 ], 'src/Three.js' ) ).href );
const num = v => + v.toPrecision( 6 );

// a scene of 24 meshes over two shadow maps, drawn twice; then `edit` ( gets everything ); then three frames, every draw recorded
// with its program and matrices
function drawn( edit ) {

	const log = [], gl = fakeGL( ( n, a ) => {

		if ( n.startsWith( 'uniform' ) && a.length > 3 ) a = [ a[ 0 ], a[ 1 ], a[ 2 ].slice( a[ 3 ], a[ 3 ] + a[ 4 ] ) ]; // WebGL2's srcOffset, srcLength
		if ( /^(draw|useProgram|uniformM)/.test( n ) ) log.push( n + ' ' + a.map( x => x && x.name ? x.name : ( ArrayBuffer.isView( x ) ? Array.from( x, num ).join( ' ' ) : String( x ) ) ) );

	} );
	const r = new T.WebGLRenderer( { canvas: gl.canvas, context: gl } ), scene = new T.Scene(), camera = new T.PerspectiveCamera( 60, 1, 0.1, 100 );
	r.shadowMap.enabled = true; camera.position.z = 16;
	const sun = new T.DirectionalLight(), g = new T.BoxGeometry(), m = new T.MeshStandardMaterial(), meshes = [];
	sun.position.set( 2, 5, 9 ); sun.castShadow = true; scene.add( sun );
	for ( let i = 0; i < 24; i ++ ) { const o = new T.Mesh( g, m ); o.position.set( i % 6 - 3, ( i / 6 | 0 ) - 2, 0 ); o.castShadow = true; scene.add( o ); meshes.push( o ); }
	r.render( scene, camera ); r.render( scene, camera );
	edit( { r, scene, camera, sun, g, m, meshes, a: meshes[ 3 ], b: meshes[ 9 ] } );
	const frames = [];
	for ( let f = 0; f < 3; f ++ ) { log.length = 0; r.render( scene, camera ); frames.push( log.filter( l => l.startsWith( 'draw' ) ).length, log.reduce( ( h, l ) => { for ( let i = 0; i < l.length; i ++ ) h = Math.imul( h, 31 ) + l.charCodeAt( i ) | 0; return h; }, 7 ) ); }
	return frames;

}

const copies = { assign: ( o, C ) => Object.assign( new C(), o ), create: o => Object.create( o ), 'spread onto a new one': ( o, C ) => Object.assign( new C(), { ...o } ), clone: o => o.clone(), 'in a Proxy': o => new Proxy( o, {} ) };
const cases = {};

for ( const how in copies ) {

	const material = f => () => drawn( e => { const c = copies[ how ]( e.m, T.MeshStandardMaterial ); for ( let i = 0; i < 12; i ++ ) e.meshes[ i ].material = c; f( c, e ); } );
	cases[ `material ${how}: as it is` ] = material( () => {} );
	cases[ `material ${how}: hidden` ] = material( c => { c.visible = false; } );
	cases[ `material ${how}: transparent` ] = material( c => { c.transparent = true; c.needsUpdate = true; } );
	cases[ `material ${how}: source hidden` ] = material( ( c, e ) => { c.visible = true; e.m.visible = false; } );
	cases[ `material ${how}: source disposed` ] = material( ( c, e ) => { e.m.dispose(); } );
	const geometry = f => () => drawn( e => { const c = copies[ how ]( e.g, T.BufferGeometry ); for ( let i = 0; i < 12; i ++ ) e.meshes[ i ].geometry = c; f( c, e ); } );
	cases[ `geometry ${how}: as it is` ] = geometry( () => {} );
	cases[ `geometry ${how}: draw range` ] = geometry( c => { c.drawRange = { start: 0, count: 6 }; } );
	cases[ `geometry ${how}: own sphere, out of view` ] = geometry( c => { c.boundingSphere = new T.Sphere( new T.Vector3( 1e4, 0, 0 ), 1 ); } );
	cases[ `geometry ${how}: source disposed` ] = geometry( ( c, e ) => { e.g.dispose(); } );

}

const child = f => () => drawn( e => { const c = Object.create( e.a ); f( c, e ); } );
cases[ 'mesh create: added' ] = child( ( c, e ) => { e.scene.add( c ); } );
cases[ 'mesh create: changed, never added' ] = child( c => { c.visible = false; c.castShadow = false; c.frustumCulled = false; c.renderOrder = 3; c.matrixAutoUpdate = false; c.geometry = new T.SphereGeometry(); c.material = new T.MeshBasicMaterial(); c.matrixWorld = new T.Matrix4(); c.layers = new T.Layers(); } );
cases[ 'mesh create: hidden' ] = child( ( c, e ) => { c.visible = false; e.scene.add( c ); } );
cases[ 'mesh create: hidden after it was added' ] = child( ( c, e ) => { e.scene.add( c ); e.r.render( e.scene, e.camera ); c.visible = false; } );
cases[ 'mesh create: visible, source hidden' ] = child( ( c, e ) => { c.visible = true; e.scene.add( c ); e.a.visible = false; } );
cases[ 'mesh create: no shadow, first' ] = child( ( c, e ) => { c.castShadow = false; c.renderOrder = - 1; e.scene.add( c ); } );
cases[ 'mesh create: own geometry and material' ] = child( ( c, e ) => { c.geometry = new T.SphereGeometry(); c.material = new T.MeshBasicMaterial( { transparent: true } ); e.scene.add( c ); } );
cases[ 'mesh create: own matrices' ] = child( ( c, e ) => { c.matrixAutoUpdate = false; c.matrixWorldAutoUpdate = false; c.matrix = new T.Matrix4(); c.matrixWorld = new T.Matrix4().makeTranslation( 0, 3, 0 ); e.scene.add( c ); } );
cases[ 'mesh create: only the child stays' ] = child( ( c, e ) => { e.scene.add( c ); e.scene.remove( e.a ); } );
cases[ 'mesh create: source moves' ] = child( ( c, e ) => { e.scene.add( c ); e.a.position.x += 2; } );
cases[ 'mesh create: under a group' ] = child( ( c, e ) => { const g = new T.Group(); g.position.y = 2; e.scene.add( g ); g.add( c ); } );
cases[ 'mesh create: of a child of a child' ] = child( ( c, e ) => { const d = Object.create( c ); d.visible = false; e.scene.add( c, d ); } );
cases[ 'mesh create: the source is unchanged' ] = () => {

	const o = new T.Mesh( new T.BoxGeometry(), new T.MeshBasicMaterial() ), c = Object.create( o ), g = o.geometry;
	c.visible = c.frustumCulled = c.matrixAutoUpdate = c.matrixWorldAutoUpdate = false; c.matrixWorldNeedsUpdate = c.castShadow = c.receiveShadow = true; c.renderOrder = 4; c.pivot = new T.Vector3( 1, 1, 1 );
	c.geometry = new T.SphereGeometry(); c.matrix = new T.Matrix4();
	return [ o, c ].map( x => [ x.visible, x.frustumCulled, x.matrixAutoUpdate, x.matrixWorldAutoUpdate, x.matrixWorldNeedsUpdate, x.castShadow, x.receiveShadow, x.renderOrder, x.pivot === null, x.geometry === g, x.matrix === c.matrix ] );

};
cases[ 'mesh in a Proxy' ] = () => drawn( e => { const c = new Proxy( e.a, {} ); c.visible = false; e.b.visible = false; new Proxy( e.b, {} ).visible = true; c.material = new Proxy( new T.MeshBasicMaterial(), {} ); e.scene.add( new Proxy( new T.Mesh( e.g, e.m ), {} ) ); } );
cases[ 'scene create: own children' ] = () => drawn( e => { const s = Object.create( e.scene ); s.children = e.scene.children.slice( 0, 9 ); e.r.render( s, e.camera ); } );
for ( const n of [ 'Mesh', 'InstancedMesh', 'SkinnedMesh', 'Sprite', 'LOD', 'Bone', 'DirectionalLight', 'PerspectiveCamera', 'Scene' ] ) cases[ `${n} assign` ] = () => { try { Object.assign( new T[ n ](), new T[ n ]() ); return 'done'; } catch ( e ) { return e.message; } };

// ---- the copy outlives the source, whose memory goes to others
const ray = o => { const l = []; o.raycast( new T.Raycaster( new T.Vector3( 0.1, 0.2, 9 ), new T.Vector3( 0, 0, - 1 ) ), l ); return l.map( h => [ num( h.distance ), h.faceIndex ] ); };
const gone = async ref => { for ( let i = 0; i < 60 && ref.deref() !== undefined; i ++ ) { await new Promise( r => setTimeout( r, 2 ) ); globalThis.gc(); } await new Promise( r => setTimeout( r, 5 ) ); return ref.deref() === undefined; };
cases[ 'geometry assign: raycast after the source died' ] = async () => {

	const material = new T.MeshBasicMaterial();
	const [ copy, ref ] = ( () => { const g = new T.SphereGeometry( 1, 24, 16 ); ray( new T.Mesh( g, material ) ); ray( new T.Mesh( g, material ) ); return [ Object.assign( new T.BufferGeometry(), g ), new WeakRef( g ) ]; } )();
	const died = await gone( ref ), out = [];
	for ( let i = 0; i < 4; i ++ ) { new T.SphereGeometry( 1 + i, 24, 16 ); out.push( ray( new T.Mesh( new T.SphereGeometry( 2 + i, 24, 16 ), material ) ), ray( new T.Mesh( copy, material ) ) ); }
	return [ died, out ];

};
cases[ 'frozen geometry: raycast' ] = () => { const g = new T.SphereGeometry( 1, 24, 16 ); g.computeBoundingSphere(); return ray( new T.Mesh( Object.freeze( g ), new T.MeshBasicMaterial() ) ); };
cases[ 'shadow assign' ] = () => drawn( e => { const l = new T.DirectionalLight(); l.position.set( - 3, 4, 8 ); l.castShadow = true; const s = Object.assign( new e.sun.shadow.constructor(), e.sun.shadow ); s.map = null; s.camera = e.sun.shadow.camera.clone(); s.matrix = new T.Matrix4(); l.shadow = s; e.scene.add( l ); } );
cases[ 'skeleton assign' ] = () => { const b = [ new T.Bone(), new T.Bone() ]; b[ 0 ].add( b[ 1 ] ); b[ 1 ].position.x = 1; b[ 0 ].updateMatrixWorld(); const s = new T.Skeleton( b ); s.update(); const c = Object.assign( new T.Skeleton( [] ), s ); c.boneMatrices = new Float32Array( 32 ); c.bones = [ b[ 1 ], b[ 0 ] ]; b[ 0 ].position.y = 2; b[ 0 ].updateMatrixWorld(); c.update(); s.update(); return [ [ ...s.boneMatrices ], [ ...c.boneMatrices ] ]; };

for ( const name in cases ) {

	let out;
	try { out = await cases[ name ](); } catch ( e ) { out = 'threw ' + e.message; }
	console.log( JSON.stringify( [ name, out ] ) );

}

process.exit( 0 );
