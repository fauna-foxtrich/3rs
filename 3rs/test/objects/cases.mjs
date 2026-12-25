// The cases of run.mjs. Each writes down what a page would see (every GL call, matrices, thrown errors); run.mjs plays them
// on pristine r187 and on this tree and compares line by line. `U` cases put objects of a second copy of three.js into the
// scene of the first, or the other way round.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { T, U, renderer } from './setup.mjs';

const part = process.argv[ 4 ] || '';
let out = [];
const num = v => typeof v === 'number' ? ( Object.is( v, - 0 ) ? '-0' : String( v ) ) : v;
const say = ( ...a ) => out.push( a.map( x => typeof x === 'object' && x !== null ? JSON.stringify( x, ( k, v ) => num( v ) ) : String( num( x ) ) ).join( ' ' ) );
const mat = m => m.elements.map( v => num( v ) ).join( ',' );
const attempt = f => { try { return f(); } catch ( e ) { say( 'threw', e.name, e.message ); } };
const all = [];
const test = ( name, f ) => all.push( [ name, f ] );
const testU = ( name, f ) => { if ( U !== null ) all.push( [ name, f ] ); };

// a renderer whose calls are written down frame by frame
function stage( opts ) {

	const s = renderer( opts ), from = { n: 0 };
	s.frame = ( scene, camera, label = '' ) => {

		attempt( () => s.r.render( scene, camera ) );
		say( 'frame', label, s.log.length - from.n, 'calls,', s.r.info.render.calls, 'draws', s.r.info.render.triangles );
		for ( ; from.n < s.log.length; from.n ++ ) say( s.log[ from.n ] );

	};
	return s;

}

const cam = ( L = T, z = 20 ) => { const c = new L.PerspectiveCamera( 60, 1.6, 0.1, 100 ); c.position.z = z; return c; };
function crowd( scene, n = 60, L = T, m = new L.MeshBasicMaterial(), g = new L.BoxGeometry() ) { // enough for the kernel paths

	const a = [];
	for ( let i = 0; i < n; i ++ ) { const o = new L.Mesh( g, m ); o.position.set( i % 10 - 5, Math.floor( i / 10 ) - 3, 0 ); scene.add( o ); a.push( o ); }
	return a;

}

const facts = o => [ o.type, mat( o.matrix ), mat( o.matrixWorld ), mat( o.modelViewMatrix ), o.normalMatrix.elements.map( num ).join( ',' ) ];

function rig( L ) { // a skinned box with two bones

	const g = new L.BoxGeometry( 1, 2, 1, 1, 2, 1 ), n = g.attributes.position.count, si = [], sw = [];
	for ( let i = 0; i < n; i ++ ) { si.push( 0, 1, 0, 0 ); sw.push( 0.25, 0.75, 0, 0 ); }
	g.setAttribute( 'skinIndex', new L.Uint16BufferAttribute( si, 4 ) ); g.setAttribute( 'skinWeight', new L.Float32BufferAttribute( sw, 4 ) );
	const a = new L.Bone(), b = new L.Bone(); a.name = 'a'; b.name = 'b'; b.position.y = 1; a.add( b );
	const o = new L.SkinnedMesh( g, new L.MeshBasicMaterial() ); o.add( a ); o.bind( new L.Skeleton( [ a, b ] ) );
	const q = new L.Quaternion().setFromAxisAngle( new L.Vector3( 0, 0, 1 ), 1 );
	const clip = new L.AnimationClip( 'c', 1, [ new L.QuaternionKeyframeTrack( 'b.quaternion', [ 0, 1 ], [ 0, 0, 0, 1, ...q.toArray() ] ), new L.VectorKeyframeTrack( 'a.position', [ 0, 1 ], [ 0, 0, 0, 1, 2, 3 ] ) ] );
	return { o, a, b, clip };

}

// ---- a second copy of three.js -----------------------------------------------------------------

testU( 'copy: mesh, geometry, material, group', () => {

	const { frame } = stage(), s = new T.Scene(), c = cam(); crowd( s );
	const um = new U.Mesh( new U.BoxGeometry(), new U.MeshBasicMaterial( { color: 0xff0000 } ) ); um.position.x = 3; s.add( um );
	const ug = new U.Group(); ug.position.y = 2; s.add( ug );
	const inner = new T.Mesh( new T.SphereGeometry( 1, 8, 6 ), new T.MeshNormalMaterial() ); ug.add( inner );
	const deep = new U.Mesh( new U.SphereGeometry( 1, 5, 4 ), new U.MeshNormalMaterial() ); inner.add( deep );
	const tg = new T.Mesh( new U.TorusGeometry( 1, 0.3, 5, 6 ), new U.MeshNormalMaterial( { side: 2 } ) ); s.add( tg );
	const gt = new U.Mesh( new T.TorusGeometry( 1, 0.3, 5, 6 ), new T.MeshNormalMaterial() ); ug.add( gt );
	const both = [ um, ug, inner, deep, tg, gt ];
	for ( let i = 0; i < 4; i ++ ) {

		both.forEach( ( o, j ) => { o.position.z += 0.1 * j; o.rotation.y += 0.2; } );
		if ( i === 2 ) { um.visible = false; ug.renderOrder = 3; deep.scale.x = - 1; inner.material.visible = false; }
		if ( i === 3 ) { um.visible = true; inner.material.visible = true; um.material.color.set( 0x00ff00 ); um.geometry = new U.PlaneGeometry(); tg.layers.set( 3 ); }
		frame( s, c, i ); both.forEach( o => say( facts( o ) ) );

	}

} );

testU( 'copy: only its objects', () => {

	const { frame } = stage(), s = new T.Scene(), c = cam();
	const a = crowd( s, 40, U, new U.MeshNormalMaterial() );
	for ( let i = 0; i < 3; i ++ ) { a[ i ].position.z = i; a[ 7 ].rotation.x += 0.3; frame( s, c, i ); say( facts( a[ 7 ] ) ); }

} );

testU( 'copy: its scene and camera, our meshes', () => {

	const { frame } = stage(), s = new U.Scene(), c = cam( U ); s.background = new U.Color( 0x112233 ); s.fog = new U.Fog( 0xffffff, 1, 50 );
	const a = crowd( s, 40, T, new T.MeshNormalMaterial() ); crowd( s, 10, U );
	for ( let i = 0; i < 3; i ++ ) { a[ 3 ].position.z = i; c.position.x = i; frame( s, c, i ); say( facts( a[ 3 ] ), mat( c.matrixWorldInverse ) ); }

} );

testU( 'copy: camera inside our tree', () => {

	const { frame } = stage(), s = new T.Scene(), c = cam( U ), o = new T.Group(); crowd( s ); o.add( c ); s.add( o );
	const q = cam( T ), ug = new U.Group(); ug.add( q ); s.add( ug );
	for ( let i = 0; i < 3; i ++ ) { o.position.x = i; ug.position.y = i; c.rotation.z = i / 10; frame( s, c, i ); frame( s, q, i ); say( facts( c ), facts( q ) ); }

} );

for ( const sh of [ false, true ] ) testU( 'copy: lights' + ( sh ? ' with shadows' : '' ), () => {

	const { r, frame } = stage(), s = new T.Scene(), c = cam(); r.shadowMap.enabled = sh;
	const m = crowd( s, 30, T, new T.MeshStandardMaterial() ).concat( crowd( s, 5, U, new U.MeshStandardMaterial() ) ); for ( const o of m ) o.castShadow = o.receiveShadow = sh;
	const lights = [ new U.AmbientLight( 0x222222 ), new U.HemisphereLight( 0xffffff, 0, 0.5 ), new U.DirectionalLight( 0xffffff, 1 ), new U.PointLight( 0xff00ff, 5 ), new U.SpotLight( 0xffff00, 9 ), new T.DirectionalLight( 0xffffff, 0.5 ) ];
	lights.forEach( ( l, i ) => { l.position.set( i, 5, 5 ); if ( l.shadow ) l.castShadow = sh; s.add( l ); } );
	s.add( lights[ 4 ].target );
	for ( let i = 0; i < 3; i ++ ) { lights[ 3 ].position.x = i; lights[ 4 ].target.position.x = i; m[ 33 ].position.z = i; frame( s, c, i ); }

} );

testU( 'copy: skinned mesh, mixers', () => {

	const { frame } = stage(), s = new T.Scene(), c = cam(); crowd( s );
	const x = rig( U ), y = rig( T ), z = rig( U ); s.add( x.o, y.o, z.o );
	const ms = [ [ new U.AnimationMixer( x.o ), x.clip ], [ new U.AnimationMixer( y.o ), y.clip ], [ new T.AnimationMixer( z.o ), z.clip ] ];
	for ( const [ m, k ] of ms ) m.clipAction( k ).play();
	for ( let i = 0; i < 4; i ++ ) {

		for ( const [ m ] of ms ) m.update( 0.15 );
		frame( s, c, i ); for ( const k of [ x, y, z ] ) say( facts( k.a ), facts( k.b ), k.b.rotation.toArray(), [ ...k.o.skeleton.boneMatrices ] );

	}

	for ( const k of [ x, z ] ) { k.o.computeBoundingSphere(); k.o.computeBoundingBox(); say( k.o.boundingSphere, k.o.boundingBox ); }

} );

testU( 'copy: instanced, batched, sprite, line, points, LOD', () => {

	const { frame } = stage(), s = new T.Scene(), c = cam(); crowd( s );
	const im = new U.InstancedMesh( new U.BoxGeometry(), new U.MeshBasicMaterial(), 4 ), d = new U.Object3D(), dt = new T.Object3D();
	for ( let i = 0; i < 4; i ++ ) { const k = i % 2 ? d : dt; k.position.set( i, 1, 0 ); k.rotation.z = i; k.updateMatrix(); im.setMatrixAt( i, k.matrix ); }
	const bm = new U.BatchedMesh( 4, 200, 200, new U.MeshBasicMaterial() ), id = bm.addGeometry( new U.BoxGeometry() );
	for ( let i = 0; i < 3; i ++ ) { d.position.set( 0, i, 2 ); d.updateMatrix(); bm.setMatrixAt( bm.addInstance( id ), d.matrix ); }
	const sp = new U.Sprite( new U.SpriteMaterial() ), li = new U.Line( new U.BufferGeometry().setFromPoints( [ new U.Vector3(), new U.Vector3( 1, 2, 3 ) ] ), new U.LineBasicMaterial() );
	const pt = new U.Points( new U.SphereGeometry( 1, 5, 4 ), new U.PointsMaterial() ), lod = new U.LOD();
	lod.addLevel( new U.Mesh( new U.BoxGeometry(), new U.MeshBasicMaterial() ), 0 ); lod.addLevel( new T.Mesh( new T.BoxGeometry(), new T.MeshBasicMaterial() ), 10 );
	const tl = new T.LOD(); tl.addLevel( new U.Mesh( new U.BoxGeometry(), new U.MeshBasicMaterial() ), 0 ); tl.addLevel( new U.Group(), 15 );
	const l = [ im, bm, sp, li, pt, lod, tl ]; s.add( ...l );
	for ( let i = 0; i < 4; i ++ ) { l.forEach( o => { o.position.x += 0.3; } ); c.position.z = 20 - 5 * i; frame( s, c, i ); l.forEach( o => say( facts( o ) ) ); say( lod.getCurrentLevel(), tl.getCurrentLevel() ); }

} );

testU( 'copy: raycasts', () => {

	const s = new T.Scene(), ug = new U.Group(), x = rig( U ).o; s.add( ug );
	const list = [ new U.Mesh( new U.SphereGeometry( 1, 40, 30 ), new U.MeshBasicMaterial() ), new T.Mesh( new T.SphereGeometry( 1, 40, 30 ), new T.MeshBasicMaterial() ), new U.InstancedMesh( new U.BoxGeometry(), new U.MeshBasicMaterial(), 2 ), new U.Points( new U.SphereGeometry( 1, 9, 9 ) ), new U.Line( new U.SphereGeometry( 1, 9, 9 ) ), x ];
	list.forEach( ( o, i ) => { o.position.z = - 3 * i; ( i % 2 ? s : ug ).add( o ); } );
	ug.position.x = 0.1; s.updateMatrixWorld();
	for ( const L of [ T, U ] ) for ( let k = 0; k < 6; k ++ ) {

		const rc = new L.Raycaster( new L.Vector3( k / 9, k / 11, 9 ), new L.Vector3( 0, 0, - 1 ) );
		for ( const h of rc.intersectObject( s, true ) ) say( h.object.type, h.distance, h.point, h.faceIndex, h.uv, h.normal, h.instanceId, h.index );
		const sc = new L.Raycaster(); sc.setFromCamera( new L.Vector2( 0.01 * k, 0 ), cam( L === T ? U : T ) ); say( sc.ray );

	}

} );

testU( 'copy: tree methods across copies', () => {

	const s = new T.Scene(), a = new U.Group(), b = new T.Mesh(), k = new U.Mesh(), e = new T.Group(); s.add( a ); a.add( b ); b.add( k ); k.add( e );
	[ a, b, k, e ].forEach( ( o, i ) => { o.position.set( i + 1, 2, 3 ); o.rotation.set( i, 1, 2 ); o.scale.setScalar( i + 1 ); } );
	const v = new T.Vector3(), w = new U.Vector3();
	const look = () => { for ( const o of [ s, a, b, k, e ] ) say( facts( o ), o.getWorldPosition( v ), o.getWorldPosition( w ), o.getWorldQuaternion( new T.Quaternion() ), o.localToWorld( w.set( 1, 2, 3 ) ) ); };
	look(); a.updateWorldMatrix( true, true ); look();
	b.position.x = 9; e.updateWorldMatrix( true, false ); look();
	s.updateMatrixWorld( true ); look();
	s.attach( e ); a.attach( e ); look(); b.lookAt( 1, 2, 3 ); k.lookAt( v ); look();
	b.copy( k, false ); k.copy( e, false ); look(); s.updateMatrixWorld(); look();
	const n = a.clone(); n.updateMatrixWorld(); n.traverse( o => say( facts( o ) ) );
	b.matrixAutoUpdate = false; b.matrix.makeTranslation( 5, 6, 7 ); k.matrixWorldAutoUpdate = false; s.updateMatrixWorld(); look(); b.matrix.elements[ 12 ] = 8; s.updateMatrixWorld( true ); look();
	b.matrix = k.matrix; k.matrixWorldAutoUpdate = true; s.updateMatrixWorld(); look(); k.position.x = 4; s.updateMatrixWorld(); look();
	a.remove( b ); s.updateMatrixWorld(); look(); say( new T.Box3().setFromObject( k ), new U.Box3().setFromObject( b ) );

} );

testU( 'copy: hooks, override material, helpers, target, textures', () => {

	const { r, frame } = stage(), s = new T.Scene(), c = cam(); const a = crowd( s );
	const um = new U.Mesh( new U.BoxGeometry(), new U.MeshBasicMaterial() ); s.add( um );
	um.onBeforeRender = ( q, w, e ) => say( 'hook', mat( um.modelViewMatrix ), mat( e.matrixWorld ) ); a[ 4 ].onAfterRender = () => { um.position.x += 1; };
	const tex = new U.DataTexture( new Uint8Array( 16 ).fill( 7 ), 2, 2 ); tex.needsUpdate = true; um.material.map = tex; a[ 3 ].material = new T.MeshBasicMaterial( { map: tex } );
	const l = new T.DirectionalLight(), h = new U.DirectionalLightHelper( l ), ax = new U.AxesHelper(), ch = new U.CameraHelper( cam( T, 5 ) ), bh = new U.BoxHelper( a[ 0 ] ); s.add( l, h, ax, ch, bh );
	frame( s, c, 0 ); l.position.x = 4; h.update(); frame( s, c, 1 );
	s.overrideMaterial = new U.MeshNormalMaterial(); frame( s, c, 2 ); s.overrideMaterial = null;
	const rt = new U.WebGLRenderTarget( 8, 8 ); r.setRenderTarget( rt ); frame( s, c, 3 ); r.setRenderTarget( null ); um.material.transparent = true; um.material.side = 2; frame( s, c, 4 );

} );

testU( 'copy: two renderers, one scene', () => {

	const p = stage(), q = renderer( {}, U ), s = new T.Scene(), c = cam(); const a = crowd( s, 20 ), b = crowd( s, 20, U );
	for ( let i = 0; i < 3; i ++ ) { a[ 2 ].position.z = b[ 2 ].position.z = i; const c2 = cam( U, 15 + i ); p.frame( s, c, i ); say( facts( a[ 2 ] ), facts( b[ 2 ] ) ); attempt( () => q.r.render( s, c2 ) ); say( facts( a[ 2 ] ), facts( b[ 2 ] ), q.r.info.render.calls ); }

} );

// ---- class fields ------------------------------------------------------------------------------

const V = T.Vector3, L2 = () => { const l = new T.Layers(); l.set( 1 ); return l; };
const RED = new T.MeshBasicMaterial( { color: 0xff0000 } ), BLUE = new T.MeshBasicMaterial( { color: 0x0000ff } ), SMALL = new T.BoxGeometry(), LARGE = new T.SphereGeometry( 2, 5, 4 );
const FIELDS = {
	'matrixAutoUpdate = false': [ B => class extends B { matrixAutoUpdate = false; }, o => { o.matrixAutoUpdate = true; } ],
	'matrixAutoUpdate = true': [ B => class extends B { matrixAutoUpdate = true; }, o => { o.matrixAutoUpdate = false; } ],
	'matrixAutoUpdate (undefined)': [ B => class extends B { matrixAutoUpdate; }, o => { o.matrixAutoUpdate = true; } ],
	'matrixWorldAutoUpdate = false': [ B => class extends B { matrixWorldAutoUpdate = false; }, o => { o.matrixWorldAutoUpdate = true; } ],
	'matrixWorldNeedsUpdate = true': [ B => class extends B { matrixWorldNeedsUpdate = true; matrixAutoUpdate = false; }, o => { o.matrix.elements[ 12 ] = 3; o.matrixWorldNeedsUpdate = true; } ],
	'pivot': [ B => class extends B { pivot = new V( 2, 0, 0 ); }, o => { o.pivot = null; } ],
	'pivot = null': [ B => class extends B { pivot = null; }, o => { o.pivot = new V( 1, 2, 3 ); } ],
	'matrix': [ B => class extends B { matrix = new T.Matrix4().makeTranslation( 1, 2, 3 ); matrixAutoUpdate = false; }, o => { o.matrix = new T.Matrix4().makeTranslation( 3, 2, 1 ); o.matrixWorldNeedsUpdate = true; } ],
	'matrixWorld': [ B => class extends B { matrixWorld = new T.Matrix4().makeTranslation( 1, 2, 3 ); }, o => { o.matrixWorld = new T.Matrix4(); } ],
	'visible = false': [ B => class extends B { visible = false; }, o => { o.visible = true; } ],
	'visible = true': [ B => class extends B { visible = true; }, o => { o.visible = false; } ],
	'frustumCulled = false': [ B => class extends B { frustumCulled = false; }, o => { o.frustumCulled = true; } ],
	'renderOrder = 5': [ B => class extends B { renderOrder = 5; }, o => { o.renderOrder = - 1; } ],
	'renderOrder (undefined)': [ B => class extends B { renderOrder; }, o => { o.renderOrder = - 1; } ],
	'layers': [ B => class extends B { layers = L2(); }, o => { o.layers.enable( 0 ); } ],
	'castShadow = true': [ B => class extends B { castShadow = true; receiveShadow = true; }, o => { o.castShadow = false; } ],
	'castShadow = false': [ B => class extends B { castShadow = false; receiveShadow = false; }, o => { o.castShadow = o.receiveShadow = true; } ],
	'geometry, material': [ B => class extends B { geometry = new T.SphereGeometry( 1, 5, 4 ); material = new T.MeshStandardMaterial( { color: 0xff0000 } ); }, o => { o.geometry = new T.PlaneGeometry(); o.material = new T.MeshNormalMaterial(); } ],
	'position': [ B => class extends B { position = new V( 1, 2, 3 ); }, o => { o.position.x = 4; } ],
	'rotation': [ B => class extends B { rotation = new T.Euler( 1, 2, 3 ); }, o => { o.rotation.x = 4; o.quaternion.set( 0, 1, 0, 0 ); } ],
	'quaternion, scale': [ B => class extends B { quaternion = new T.Quaternion( 0, 1, 0, 0 ); scale = new V( 2, 2, 2 ); }, o => { o.scale.x = - 1; } ],
	'accessors of its own': [ B => class extends B { get visible() { return this.v !== false; } set visible( v ) { this.v = v; } get castShadow() { return this.w; } set castShadow( v ) { this.w = v; } }, o => { o.visible = false; o.castShadow = true; } ],
	'matrix flags answered by the class': [ B => class extends B { get matrixAutoUpdate() { return this.asleep !== true; } set matrixAutoUpdate( v ) {} get pivot() { return this.p || null; } set pivot( v ) { this.p = v; } }, o => { o.asleep = true; o.matrixWorldNeedsUpdate = true; } ],
	'children = []': [ B => class extends B { children = []; }, o => { o.children.push( new T.Mesh( new T.BoxGeometry(), new T.MeshBasicMaterial() ) ); o.children.at( - 1 ).parent = o; o.add( new T.Group() ); } ],
	'children = [ ... ]': [ B => class extends B { kid = new T.Mesh( new T.BoxGeometry(), new T.MeshBasicMaterial() ); children = [ this.kid ]; constructor( ...a ) { super( ...a ); this.kid.parent = this; } }, o => { o.children = []; o.add( o.kid ); o.kid.position.x = 3; } ],
	'parent = null': [ B => class extends B { parent = null; }, o => { const p = o.parent, g = new T.Group(); g.position.x = 2; p.add( g ); g.add( o ); } ],
	'parent, children, matrixAutoUpdate': [ B => class extends B { parent = null; children = []; matrixAutoUpdate = true; }, o => { o.matrixAutoUpdate = false; o.parent.position.y = 1; } ],
	'children answered by the class': [ B => class extends B { get children() { return this.c || ( this.c = [] ); } set children( v ) { this.c = v; } }, o => { o.children.length = 0; o.add( new T.Group() ); } ],
	'a field over an accessor of its own': [ B => class extends class extends B { get visible() { return false; } set visible( v ) {} } { visible = true; }, o => { o.visible = false; } ],
	'defineProperty, read-only': [ B => class extends B { constructor( ...a ) { super( ...a ); Object.defineProperty( this, 'matrixAutoUpdate', { value: false, writable: false, configurable: true } ); Object.defineProperty( this, 'frustumCulled', { value: false, writable: false, configurable: true } ); } }, o => { o.matrixAutoUpdate = true; } ],
	'defineProperty, not enumerable': [ B => class extends B { constructor( ...a ) { super( ...a ); Object.defineProperty( this, 'matrixAutoUpdate', { value: false, writable: true, enumerable: false } ); } }, o => { o.matrixAutoUpdate = true; } ],
	'matrixAutoUpdate over an accessor of its own': [ B => class extends class extends B { get matrixAutoUpdate() { return true; } set matrixAutoUpdate( v ) {} } { matrixAutoUpdate = false; }, o => { o.matrixAutoUpdate = true; } ],
	'material over an accessor of its own': [ B => class extends class extends B { get material() { return RED; } set material( v ) {} } { material = BLUE; }, o => { o.material = RED; } ],
	'geometry over an accessor of its own': [ B => class extends class extends B { get geometry() { return SMALL; } set geometry( v ) {} } { geometry = LARGE; }, o => { o.geometry = SMALL; } ],
	'fields after a constructor that updates': [ B => class extends class extends B { constructor( ...a ) { super( ...a ); this.add( new T.Object3D() ); this.updateMatrixWorld(); this.children.length = 0; } } { matrixAutoUpdate = false; visible = true; }, o => { o.matrixAutoUpdate = true; o.visible = false; } ],
	'defineProperty, a getter': [ B => class extends B { constructor( ...a ) { super( ...a ); this.on = false; Object.defineProperty( this, 'matrixAutoUpdate', { get() { return this.on; } } ); Object.defineProperty( this, 'visible', { get() { return ! this.on; } } ); } }, o => { o.on = true; } ],
	'layers.test': [ B => class extends B { constructor( ...a ) { super( ...a ); this.layers.test = () => false; } }, o => { delete o.layers.test; } ]
};

// ---- one matrixWorld for two objects ---------------------------------------------------------------

for ( const early of [ true, false ] ) for ( const who of [ 'parent', 'parent, by one with a matrix of its own', 'root', 'leaf', 'cousin', 'other tree', 'below', 'below a pivot', 'a leaf below a pivot', 'Object.create' ] ) test( `one matrixWorld, of ${ who }, ${ early ? 'before' : 'after' } the first update`, () => {

	const { frame } = stage(), s = new T.Scene(), c = cam(), m = new T.MeshBasicMaterial(), g = new T.BoxGeometry(), M = x => { const o = new T.Mesh( g, m ); o.position.x = x; o.rotation.z = 0.1 * x; return o; };
	crowd( s, 50, T, m, g );
	const p = M( 1 ), kid = M( 2 ), leaf = M( 0.5 ), a = M( 3 ), b = M( 4 ), aa = M( 5 ), bb = M( 6 ), uncle = M( 7 ), cousin = M( 8 ), away = new T.Scene(), far = M( 9 ), farKid = M( 1.5 );
	s.position.y = 0.5; if ( who.endsWith( 'below a pivot' ) ) p.pivot = new T.Vector3( 1, 0, 0 );
	s.add( p, uncle ); p.add( leaf, kid, a, b ); a.add( aa ); b.add( bb ); uncle.add( cousin ); away.add( far ); far.add( farKid );
	const list = [ s, p, leaf, kid, a, b, aa, bb, uncle, cousin, far, farKid ];
	const owner = { parent: p, 'parent, by one with a matrix of its own': p, root: s, leaf, cousin: uncle, 'other tree': far, below: aa, 'below a pivot': a, 'a leaf below a pivot': leaf, 'Object.create': b }[ who ];
	let user = kid;
	if ( who.endsWith( 'its own' ) ) { kid.matrixWorld = new T.Matrix4(); say( mat( p.matrixWorld ) ); } // (known to the order already)
	const share = () => { if ( who === 'Object.create' ) { user = Object.create( owner ); user.children = []; user.parent = null; b.add( user, aa ); } else user.matrixWorld = owner.matrixWorld; };
	if ( early ) share(); else { frame( s, c, 'before' ); frame( away, c ); share(); }
	const look = () => { frame( s, c ); frame( away, c ); for ( const o of list ) say( who === 'Object.create' ? [ mat( o.matrix ), mat( o.matrixWorld ) ] : facts( o ) ); }; // (it has a modelViewMatrix of its own here: identity)
	for ( let i = 0; i < 3; i ++ ) { list.forEach( ( o, j ) => { if ( ( i + j ) % 3 ) o.position.y += 0.1 * j; } ); look(); }
	say( mat( bb.getWorldPosition( new T.Vector3() ) && bb.matrixWorld ) ); user.updateWorldMatrix( true, true ); look();
	user.matrixWorld = new T.Matrix4(); look(); // undone
	p.position.x += 1; owner.position.z = 1; look();
	user.matrixWorld = owner.matrixWorld; look(); owner.matrixWorld = new T.Matrix4(); p.position.x -= 3; look(); // and again, undone from the other side

} );

for ( const early of [ true, false ] ) for ( const auto of [ 'from the start', 'later', 'never' ] ) for ( const who of [ 'grandparent', 'root', 'brother', 'below a pivot', 'stranger' ] ) test( `a matrix that is the matrixWorld of another (${ who }), matrixAutoUpdate ${ auto }, ${ early ? 'before' : 'after' } the first update`, () => {

	const { frame, r } = stage(), s = new T.Scene(), c = cam(), m = new T.MeshStandardMaterial(), g = new T.BoxGeometry(), M = x => { const o = new T.Mesh( g, m ); o.position.x = x; o.rotation.z = 0.1 * x; o.castShadow = true; return o; };
	r.shadowMap.enabled = true; crowd( s, 50, T, m, g ); s.position.y = 0.5;
	const l = new T.DirectionalLight(), p = M( 1 ), o = M( 2 ), a = M( 3 ), aa = M( 4 ), b = M( 5 ), bb = M( 6 ), far = M( 7 );
	l.castShadow = true; l.position.set( 1, 2, 5 ); s.add( far, l ); l.add( p, b ); p.add( o, a ); a.add( aa ); b.add( bb );
	if ( who === 'below a pivot' ) p.pivot = new T.Vector3( 1, 0, 0 );
	const list = [ s, l, p, o, a, aa, b, bb, far ], owner = { grandparent: l, root: s, brother: a, 'below a pivot': l, stranger: far }[ who ];
	const look = () => { list.forEach( x => { if ( x !== owner ) x.position.y += 0.1; } ); frame( s, c ); for ( const x of list ) say( facts( x ) ); };
	if ( early === false ) { frame( s, c ); look(); }
	o.matrix = owner.matrixWorld; if ( auto !== 'from the start' ) o.matrixAutoUpdate = false;
	look(); look(); if ( auto === 'later' ) o.matrixAutoUpdate = true;
	look(); owner.position.z += 1; look(); look();
	o.matrixAutoUpdate = false; look(); look(); o.matrix = new T.Matrix4(); o.matrixAutoUpdate = true; look(); owner.position.x += 1; look();

} );

test( 'class field matrixWorld: a ray before any update; another matrix given before the first render', () => {

	const { frame } = stage(), s = new T.Scene(), c = cam(), g = new T.BoxGeometry(), m = new T.MeshBasicMaterial();
	class F extends T.Mesh { matrixWorld = new T.Matrix4().makeTranslation( 3, 0, 0 ); }
	const p = new T.Group(), a = new F( g, m ), b = new F( g, m ), ray = new T.Raycaster(); p.position.y = 1; s.add( p ); p.add( a, b );
	const hits = () => { for ( const x of [ 0, 3, - 2 ] ) { ray.set( new T.Vector3( x, 0.1, 9 ), new T.Vector3( 0, 0, - 1 ) ); say( ray.intersectObject( s ).map( h => [ [ p, a, b ].indexOf( h.object ), h.distance, h.point.toArray() ] ) ); } };
	b.matrix = new T.Matrix4(); b.position.x = - 2; hits(); frame( s, c ); say( facts( a ) ); say( facts( b ) ); hits(); a.position.x = 1; frame( s, c ); say( facts( a ) ); hits();
	crowd( s, 50 ); b.position.x = 500; frame( s, c, 'b out of sight' ); b.position.x = 0; frame( s, c, 'b in sight' );

} );

test( 'one matrixWorld: shared first, put into the tree later', () => {

	const { frame } = stage(), s = new T.Scene(), c = cam(), a = crowd( s, 50 ), p = new T.Group(), k = new T.Mesh( a[ 0 ].geometry, a[ 0 ].material ), l = k.clone();
	frame( s, c ); p.position.x = 1; k.position.x = 2; l.position.x = 3; s.position.x = 0.25;
	k.matrixWorld = s.matrixWorld; p.add( k, l ); s.add( p ); frame( s, c ); a.push( p, k, l, s ); a.forEach( o => say( facts( o ) ) );
	p.position.x = 5; frame( s, c ); a.forEach( o => say( facts( o ) ) );

} );

// Mesh, Group and a light; small and large scenes; first reached by a render, by updateMatrix(), by a mixer or by hand
for ( const [ name, [ make, change ] ] of Object.entries( FIELDS ) ) for ( const first of [ 'render', 'updateMatrix', 'updateWorldMatrix', 'mixer', 'clone' ] ) if ( first !== 'updateWorldMatrix' || name.startsWith( 'fields after' ) === false ) test( `field: ${name}, first ${first}`, () => { // (that one: TEST-DEVIATIONS.md)

	const { r, frame } = stage(), s = new T.Scene(), c = cam(); r.shadowMap.enabled = true;
	const sun = new T.DirectionalLight(); sun.castShadow = true; sun.position.set( 3, 5, 9 ); s.add( sun );
	const m = new T.MeshStandardMaterial(), g = new T.BoxGeometry(), a = crowd( s, 50, T, m, g ); for ( const o of a ) o.castShadow = o.receiveShadow = true;
	const M = make( T.Mesh ), G = make( T.Group ), P = make( T.PointLight );
	let own = [ new M( g, m ), new M( g, m ), new G(), new P() ];
	own.forEach( ( o, i ) => { o.position.set( i, 7, 0 ); o.rotation.z = 0.3; o.add( new T.Mesh( g, m ) ); } );
	if ( first === 'updateMatrix' ) own.forEach( o => { o.updateMatrix(); say( facts( o ) ); } );
	if ( first === 'updateWorldMatrix' ) own.forEach( o => { o.updateWorldMatrix( true, true ); say( facts( o ) ); } );
	if ( first === 'clone' ) own = own.map( o => attempt( () => o.clone() ) || o );
	if ( first === 'mixer' ) for ( const o of own ) { const x = new T.AnimationMixer( o ); x.clipAction( new T.AnimationClip( 'c', 1, [ new T.VectorKeyframeTrack( '.position', [ 0, 1 ], [ 0, 0, 0, 4, 5, 6 ] ) ] ) ).play(); x.update( 0.5 ); }
	s.add( ...own ); own[ 1 ].add( own[ 2 ] );
	for ( let i = 0; i < 5; i ++ ) {

		if ( i === 2 ) own.forEach( o => attempt( () => change( o ) ) );
		if ( i > 0 ) own.forEach( o => { o.position.x += 0.5; o.rotation.z += 0.1; } );
		frame( s, c, i );
		for ( const o of own ) say( facts( o ), o.matrixAutoUpdate, o.matrixWorldAutoUpdate, o.visible, o.frustumCulled, o.renderOrder, o.layers.mask, o.castShadow, o.receiveShadow, mat( o.children[ 0 ].matrixWorld ) );
		say( new T.Raycaster( new V( 1, 7, 9 ), new V( 0, 0, - 1 ) ).intersectObject( s ).map( h => [ h.distance, h.faceIndex ] ) );

	}

} );

test( 'field: an object on its own, never in a scene', () => {

	for ( const [ name, [ make, change ] ] of Object.entries( FIELDS ) ) {

		if ( name.startsWith( 'geometry' ) || name.startsWith( 'fields after' ) ) continue; // (the second: TEST-DEVIATIONS.md)
		const o = new ( make( T.Object3D ) )(); o.position.x = 7; o.rotation.z = 0.3; say( name );
		for ( const f of [ () => o.updateMatrixWorld(), () => change( o ), () => { o.position.y = 2; o.updateMatrixWorld(); }, () => o.updateMatrix(), () => o.updateWorldMatrix( true, true ) ] ) { attempt( f ); say( facts( o ) ); }

	}

} );

// ---- the user's own arrays, frozen parts, patched methods ---------------------------------------

test( 'JSON of a rotation, a quaternion, layers, an object', () => {

	const o = new T.Mesh(); o.rotation.set( 1, 2, 3, 'YXZ' ); o.rotation.extra = 5; o.layers.set( 3 );
	for ( const p of [ o.rotation, o.quaternion, o.position, o.layers, { a: o.rotation, b: [ o.quaternion ] } ] ) say( JSON.stringify( p ) );
	o.quaternion.set( 0, 1, 0, 0 ); say( JSON.stringify( o.rotation ) );

} );

for ( const kind of [ 'matrixWorld', 'matrix' ] ) for ( const auto of [ true, false ] ) test( `another array in ${kind}.elements, auto ${auto}`, () => {

	const { frame } = stage(), s = new T.Scene(), c = cam(), a = crowd( s ), o = a[ 5 ]; o.add( new T.Mesh( a[ 0 ].geometry, a[ 0 ].material ) );
	void o.matrixWorld; void o.matrix; frame( s, c, 0 ); o.matrixAutoUpdate = auto;
	for ( let i = 1; i < 5; i ++ ) {

		const old = o[ kind ].elements; o[ kind ].elements = old.slice(); if ( ! auto ) o[ kind ].elements[ 12 ] = i;
		o.position.x = i; frame( s, c, i ); say( old, facts( o ), facts( o.children[ 0 ] ) );

	}

	// written between the matrix pass and culling
	const p = a[ 6 ]; void p.matrixWorld; frame( s, c, 5 ); p.matrixWorld.elements = p.matrixWorld.elements.slice();
	s.onBeforeRender = () => { p.matrixWorld.elements[ 12 ] = 1e4; }; frame( s, c, 6 ); frame( s, c, 7 );

} );

test( 'frozen matrices and transforms', () => {

	for ( const f of [
		o => { o.matrixAutoUpdate = false; o.updateMatrix(); Object.freeze( o.matrix.elements ); },
		o => { o.matrixAutoUpdate = false; o.matrixWorldAutoUpdate = false; Object.freeze( o.matrix.elements ); Object.freeze( o.matrixWorld.elements ); },
		o => { o.updateMatrix(); Object.freeze( o.position ); }, o => { o.updateMatrix(); Object.freeze( o.quaternion ); Object.freeze( o.scale ); }, o => { Object.freeze( o.position ); o.updateMatrix(); }
	] ) for ( const leaf of [ false, true ] ) for ( const alone of [ true, false ] ) {

		const s = new T.Scene(), o = new T.Mesh(), k = new T.Mesh(); if ( leaf === false ) o.add( k ); o.position.x = 7; o.rotation.x = 1;
		attempt( () => f( o ) ); if ( ! alone ) { s.add( o ); s.add( new T.Mesh() ); }
		const x = new T.AnimationMixer( o ); x.clipAction( new T.AnimationClip( 'c', 1, [ new T.VectorKeyframeTrack( '.scale', [ 0, 1 ], [ 1, 1, 1, 4, 5, 6 ] ) ] ) ).play();
		for ( let i = 0; i < 3; i ++ ) { attempt( () => ( alone ? o : s ).updateMatrixWorld() ); say( facts( o ), facts( k ), o.position, o.scale ); k.position.x = i; if ( Object.isFrozen( o.quaternion ) === false ) o.rotation.y = i; if ( Object.isFrozen( o.scale ) === false && i === 1 ) x.update( 0.5 ); }

	}

} );

test( 'rotation.setFromQuaternion replaced on one object', () => {

	const s = new T.Scene(), { o, b, clip } = rig( T ); s.add( o );
	let n = 0; const e = b.rotation; b.quaternion.set( 0, 1, 0, 0 );
	e.setFromQuaternion = function ( ...a ) { n ++; return T.Euler.prototype.setFromQuaternion.apply( this, a ); };
	say( n ); b.quaternion.set( 1, 0, 0, 0 ); say( n ); b.quaternion.x = 0.5; say( n, e.toArray() ); e.x = 2; say( n, b.quaternion.toArray() );
	const m = new T.AnimationMixer( o ); m.clipAction( clip ).play(); m.update( 0.3 ); say( n, e.toArray() ); s.updateMatrixWorld(); say( n, facts( b ) );
	b.quaternion._onChange( () => say( 'mine' ) ); b.quaternion.set( 0, 0, 1, 0 ); say( n, e.toArray() );
	const p = new T.Object3D(); p.quaternion._onChange( () => say( 'mine' ) ); p.rotation.setFromQuaternion = e.setFromQuaternion; p.quaternion.set( 0, 1, 0, 0 ); say( n, p.rotation.toArray() );

} );

// ---- the tree walk and user code -----------------------------------------------------------------

test( 'a getter that updates another tree inside the walk', () => {

	const s = new T.Scene(), other = new T.Scene(); for ( let i = 0; i < 5; i ++ ) { const g = new T.Group(); g.position.x = i; g.add( new T.Mesh() ); other.add( g ); }
	let deep = 0;
	const kids = [ 0, 1, 2 ].map( i => { const o = new T.Mesh(); o.position.x = 7 + i; o.add( new T.Mesh() ); s.add( o ); return o; } );
	Object.defineProperty( kids[ 1 ], 'updateMatrixWorld', { configurable: true, get() { if ( deep === 0 ) { deep ++; other.position.y = s.children.length; other.updateMatrixWorld(); while ( other.children.length < 7 ) other.add( new T.Group() ); const g = other.children[ 6 ]; other.remove( g ); other.add( g ); other.updateMatrixWorld(); s.children[ 0 ].updateMatrixWorld(); deep --; } return T.Object3D.prototype.updateMatrixWorld; } } );
	for ( let i = 0; i < 3; i ++ ) { kids[ 2 ].position.y = i; s.position.z = 3 + i; attempt( () => s.updateMatrixWorld() ); s.traverse( o => say( facts( o ) ) ); other.traverse( o => say( mat( o.matrixWorld ) ) ); if ( i === 1 ) s.add( new T.Mesh() ); }

} );

test( 'a getter that throws in the walk', () => {

	const s = new T.Scene(), o = new T.Mesh(), k = new T.Mesh(); s.add( k, o ); let bad = true;
	Object.defineProperty( o, 'updateMatrixWorld', { get() { if ( bad ) throw new Error( 'no' ); return T.Object3D.prototype.updateMatrixWorld; } } );
	k.updateMatrixWorld = () => {}; o.position.x = 3;
	attempt( () => s.updateMatrixWorld() ); bad = false; s.updateMatrixWorld(); say( facts( o ) );

} );

// ---- exceptions and user code in a draw -----------------------------------------------------------

for ( const [ what, at ] of [ [ 'draw 2', 2 ], [ 'draw 10', 10 ], [ 'draw 45', 45 ], [ 'matrix 2', - 2 ], [ 'matrix 25', - 25 ] ] ) for ( const kinds of [ 1, 4 ] ) for ( const shadow of [ false, true ] ) test( `GL throws at ${what}, ${kinds} materials${shadow ? ', shadows' : ''}`, () => {

	const { r, gl, frame } = stage(), s = new T.Scene(), c = cam(); r.sortObjects = false; r.shadowMap.enabled = shadow;
	const sun = new T.DirectionalLight(); sun.position.z = 9; sun.castShadow = shadow; if ( shadow ) s.add( sun );
	const ms = [ 0, 1, 2, 3 ].map( i => new T.MeshStandardMaterial( { color: i + 1 } ) ), a = crowd( s, 60, T, ms[ 0 ] );
	a.forEach( ( o, i ) => { o.material = ms[ Math.floor( i / 15 ) % kinds ]; o.castShadow = o.receiveShadow = shadow; } );
	// Which matrices are uploaded again after it is not the point (one upload more is right, too): what each draw reads is
	let seen = {}; const by = new Map(), u4 = gl.uniformMatrix4fv, u3 = gl.uniformMatrix3fv, use = gl.useProgram;
	gl.useProgram = p => { if ( by.has( p ) === false ) by.set( p, {} ); seen = by.get( p ); return use( p ); };
	gl.uniformMatrix4fv = ( l, t, d, o = 0, k = d.length ) => { seen[ l.label ] = Array.from( d.slice( o, o + k ) ); return u4( l, t, d, o, k ); };
	gl.uniformMatrix3fv = ( l, t, d, o = 0, k = d.length ) => { seen[ l.label ] = Array.from( d.slice( o, o + k ) ); return u3( l, t, d, o, k ); };
	for ( let i = 0; i < 3; i ++ ) frame( s, c, i );
	const draw = gl.drawElements; let n = 0, drawn = 0; gl.drawElements = ( ...x ) => { if ( at > 0 && ++ n === at ) throw new Error( 'refused' ); drawn ++; return draw( ...x ); };
	const up = gl.uniformMatrix4fv; if ( at < 0 ) gl.uniformMatrix4fv = ( ...x ) => { if ( -- n === at ) throw new Error( 'refused' ); return up( ...x ); };
	attempt( () => r.render( s, c ) ); gl.drawElements = draw; gl.uniformMatrix4fv = up;
	const rows = []; gl.drawElements = ( ...x ) => { rows.push( [ ...x, seen.modelViewMatrix, seen.normalMatrix, seen.modelMatrix ] ); return draw( ...x ); };
	if ( at < 0 ) { a.forEach( ( o, i ) => { o.visible = i === drawn % 60; } ); attempt( () => r.render( s, c ) ); a.forEach( o => { o.visible = true; } ); } // first the one it failed at
	for ( let i = 0; i < 2; i ++ ) { a[ 20 ].position.y = i; attempt( () => r.render( s, c ) ); }
	for ( const w of rows ) say( w );

} );

test( 'an index that cannot be uploaded, then another scene', () => {

	const { r, gl } = stage(), s = new T.Scene(), c = cam(); r.sortObjects = false; const a = crowd( s, 60 ), g2 = new T.BoxGeometry(), good = g2.index; a[ 10 ].geometry = g2;
	r.render( s, c ); r.render( s, c );
	const bad = new T.BufferAttribute( undefined, 1 ); bad.count = 36; g2.setIndex( bad ); attempt( () => r.render( s, c ) ); g2.setIndex( good );
	const s2 = new T.Scene(), o2 = new T.Mesh( a[ 0 ].geometry, a[ 0 ].material ); o2.position.copy( a[ 0 ].position ); s2.add( o2 );
	let mv = null; const u4 = gl.uniformMatrix4fv; gl.uniformMatrix4fv = ( l, t, d, o = 0, k = d.length ) => { if ( l.label === 'modelViewMatrix' ) mv = Array.from( d.slice( o, o + k ) ); return u4( l, t, d, o, k ); };
	r.render( s2, c ); say( mv );

} );

for ( const what of [ 'spheres', 'materials' ] ) for ( const where of [ 'own', 'class', 'instanced' ] ) test( `computeBoundingSphere of the user's changes ${what}, ${where}`, () => {

	const { frame } = stage(), s = new T.Scene(), c = cam(), a = crowd( s, 64 ), g = a[ 0 ].geometry, m = a[ 0 ].material;
	for ( let i = 0; i < 3; i ++ ) frame( s, c, i );
	const f = function () { this.boundingSphere = new T.Sphere( new V(), 1 ); if ( what === 'spheres' ) g.boundingSphere.center.set( 1e4, 0, 0 ); else m.visible = false; };
	if ( where === 'own' ) { const p = new T.BoxGeometry(); p.computeBoundingSphere = f; a[ 5 ].geometry = p; }
	if ( where === 'class' ) { class P extends T.BoxGeometry { computeBoundingSphere() { f.call( this ); } } a[ 5 ].geometry = new P(); }
	if ( where === 'instanced' ) { class I extends T.InstancedMesh { computeBoundingSphere() { f.call( this ); } } const im = new I( new T.BoxGeometry(), new T.MeshBasicMaterial(), 1 ); im.setMatrixAt( 0, new T.Matrix4() ); s.add( im ); a[ 5 ].parent.children.reverse(); s.add( new T.Group() ); }
	frame( s, c, 3 ); frame( s, c, 4 );

} );

test( 'a hidden mesh whose material has a getter that throws', () => {

	const { frame } = stage(), s = new T.Scene(), c = cam(); crowd( s, 64 ); for ( let i = 0; i < 3; i ++ ) frame( s, c, i );
	const m = new T.MeshBasicMaterial(); let state = null; Object.defineProperty( m, 'visible', { get() { return state.visible; } } );
	const o = new T.Mesh( new T.BoxGeometry(), m ); o.visible = false; s.add( o ); frame( s, c, 3 ); o.visible = true; frame( s, c, 4 ); state = { visible: true }; frame( s, c, 5 ); state = null; frame( s, c, 6 );

} );

test( 'an upload callback in the shadow pass that makes the memory grow', () => {

	const { r, frame } = stage(), s = new T.Scene(), c = cam(); r.shadowMap.enabled = true; const l = new T.DirectionalLight(); l.position.set( 5, 10, 5 ); l.castShadow = true; s.add( l );
	const g2 = new T.BoxGeometry(), a = crowd( s, 80, T, new T.MeshStandardMaterial() ); a.forEach( ( o, i ) => { o.castShadow = o.receiveShadow = true; if ( i === 40 ) o.geometry = g2; } );
	frame( s, c, 0 ); frame( s, c, 1 ); const kept = []; g2.index.onUploadCallback = () => { for ( let k = 0; k < 12000; k ++ ) kept.push( new T.Object3D() ); }; g2.index.needsUpdate = true; frame( s, c, 2 );

} );

// Skeleton.pose has a kernel path from 10 bones on (src/wasm/clips.js): it must find what a pass has not looked at yet
for ( const field of [ 'matrixWorld', 'matrix', 'position', 'pivot', 'accessor' ] ) for ( const where of [ 'bone', 'parent' ] ) test( `skeleton.pose before any update, ${field} of ${where === 'bone' ? 'a bone' : 'the bone above the skeleton'} is its class's own`, () => {

	const M = new T.Matrix4().makeTranslation( 1, 2, 3 ), V = new T.Vector3( 4, 5, 6 );
	const K = { matrixWorld: class extends T.Bone { matrixWorld = M; }, matrix: class extends T.Bone { matrix = M; }, pivot: class extends T.Bone { pivot = V; }, position: class extends T.Bone { constructor() { super(); Object.defineProperty( this, 'position', { value: V } ); } },
		accessor: class extends T.Bone { get matrixWorld() { return M; } set matrixWorld( v ) {} } }[ field ];
	const bones = Array.from( { length: 14 }, ( _, i ) => new ( where === 'bone' && i === 5 ? K : T.Bone )() ), top = where === 'parent' ? new K() : new T.Bone();
	bones.forEach( ( b, i ) => ( i > 0 ? bones[ i - 1 ] : top ).add( b ) );
	const inverses = bones.map( ( b, i ) => new T.Matrix4().makeRotationZ( i / 10 ).setPosition( - i, 1, 0 ) );
	const s = new T.Skeleton( bones, inverses ), show = () => { for ( const b of [ top, ...bones ] ) say( mat( b.matrix ), mat( b.matrixWorld ), b.position.toArray(), b.quaternion.toArray() ); say( mat( M ), V.toArray() ); };
	attempt( () => s.pose() ); show();
	top.position.x = 2; attempt( () => top.updateMatrixWorld( true ) ); show();
	bones[ 3 ].rotation.x = 1; attempt( () => s.pose() ); show(); attempt( () => top.updateMatrixWorld() ); s.update(); show();

} );

// Skeleton.update reads its bones' worlds in the kernel (src/wasm/anim.js skeletonState). A bone of a class with its own matrixWorld
// or matrix field, put into a skeleton without the constructor and before anything has updated it (retargeting, a rig driven by
// writing matrixWorld): the kernel read the slab's identity instead of the field (first-touch --fields 798124774, fix/bone-own-world)
for ( const field of [ 'matrixWorld', 'matrix' ] ) for ( const how of [ 'swapped in', 'pushed', 'swapped in, in a scene updated after' ] ) test( `skeleton.update, a bone ${how} whose ${field} is its class's own, never updated`, () => {

	const K = field === 'matrixWorld' ? class extends T.Bone { matrixWorld = new T.Matrix4(); } : class extends T.Bone { matrix = new T.Matrix4(); };
	const s = new T.Skeleton( [ new T.Bone(), new T.Bone() ] ); s.update(); say( Array.from( s.boneMatrices ) );
	const b = new K();
	if ( how === 'pushed' ) { s.bones.push( b ); s.boneInverses.push( new T.Matrix4().makeTranslation( - 1, 0, 0 ) ); s.boneMatrices = new Float32Array( 48 ); } else s.bones[ 1 ] = b;
	attempt( () => b.matrixWorld.makeRotationY( .5 ).setPosition( 1, 2, 3 ) ); attempt( () => s.update() ); say( Array.from( s.boneMatrices ) );
	if ( how.endsWith( 'after' ) ) { const sc = new T.Scene(); sc.add( b ); b.position.set( 4, 5, 6 ); sc.updateMatrixWorld(); }
	attempt( () => b.matrixWorld.elements[ 13 ] = 7 ); attempt( () => s.update() ); say( Array.from( s.boneMatrices ), mat( b.matrixWorld ) );

} );

// ---- the second hunt (3rs/reports/hunt2.md) -------------------------------------------------------

function hall( { n = 40, shadows = false } = {} ) { // a lit crowd, some with a second material of the same kind

	const st = stage(), s = new T.Scene(), c = cam(), sun = new T.DirectionalLight( 0xffffff, 1 ), g = new T.BoxGeometry(), m = new T.MeshLambertMaterial(), m2 = m.clone();
	sun.position.set( 3, 6, 9 ); s.add( sun );
	if ( shadows ) st.r.shadowMap.enabled = sun.castShadow = true;
	const a = []; for ( let i = 0; i < n; i ++ ) { const o = new T.Mesh( g, i % 2 ? m2 : m ); o.position.set( i % 8 - 4, ( i / 8 | 0 ) - 2, - ( i % 3 ) ); o.castShadow = o.receiveShadow = shadows; s.add( o ); a.push( o ); }
	return { st, r: st.r, s, c, sun, g, m, m2, a, frame: ( label = '' ) => st.frame( s, c, label ) };

}

let moves = 0; const memoryGrow = WebAssembly.Memory.prototype.grow;
WebAssembly.Memory.prototype.grow = function ( n ) { moves ++; return memoryGrow.call( this, n ); };
const grow = kept => { const was = moves; for ( let k = 0; k < ( moves === was && Object.hasOwn( T.Object3D.prototype, 'matrix' ) ? 400000 : 1000 ); k ++ ) kept.push( new T.Object3D() ); }; // the memory moves, however large the cases before have made it

for ( const v of [ 1, 2, 'x', 0, '', null, true ] ) test( 'flags: material.visible is ' + JSON.stringify( v ) + ', with shadows', () => { const h = hall( { shadows: true } ); h.frame(); h.m2.visible = v; h.frame( 1 ); h.frame( 2 ); } );
test( 'flags: a number track on material.visible', () => {

	const h = hall( { shadows: true } ), mixer = new T.AnimationMixer( h.a[ 1 ] );
	mixer.clipAction( new T.AnimationClip( 'blink', 2, [ new T.NumberKeyframeTrack( '.material.visible', [ 0, 1, 2 ], [ 1, 0, 1 ], T.InterpolateDiscrete ) ] ) ).play();
	for ( let i = 0; i < 4; i ++ ) { mixer.update( .7 ); say( h.m2.visible ); h.frame( i ); }

} );
for ( const v of [ 1, 'x', 0, true ] ) for ( const who of [ 'scene', 'camera', 'group' ] ) test( `flags: matrixWorldAutoUpdate of the ${who} is ${JSON.stringify( v )}`, () => {

	const h = hall(), top = new T.Group(); h.s.add( top ); top.add( ...h.a.slice( 0, 10 ) );
	const o = { scene: h.s, camera: h.c, group: top }[ who ]; h.frame(); o.matrixWorldAutoUpdate = v; o.position.x += 1; h.a[ 3 ].position.x += 1; h.frame( 1 ); say( mat( h.a[ 3 ].matrixWorld ) ); o.updateWorldMatrix( false, true ); say( mat( h.a[ 3 ].matrixWorld ) );

} );

for ( const name of [ 'updateMatrixWorld', 'updateMatrix', 'updateWorldMatrix' ] ) for ( const target of [ 'mesh', 'group' ] ) for ( const first of [ false, true ] ) test( `late: ${name} of a ${target} patched${first ? ' before the first render' : ''}, put back, patched again`, () => {

	const h = hall( { n: 20 } ), top = new T.Group(); h.s.add( top ); top.add( ...h.a.slice( 0, 10 ) );
	const o = target === 'mesh' ? h.a[ 3 ] : top, was = o[ name ], patch = x => function ( ...q ) { this.position.x = x; was.apply( this, q ); };
	if ( first === false ) h.frame();
	o[ name ] = patch( 1 ); h.frame( 1 ); o[ name ] = was; h.frame( 2 ); h.frame( 3 ); o[ name ] = patch( 7 ); h.frame( 4 );
	say( mat( h.a[ 3 ].matrixWorld ), Object.hasOwn( o, name ), Object.keys( o ).includes( name ) );
	const kid = Object.create( o ); kid[ name ] = patch( 9 ); h.frame( 5 ); say( o[ name ] === kid[ name ], mat( h.a[ 3 ].matrixWorld ) );

} );
const far = () => new T.Sphere( new T.Vector3( 1e4, 0, 0 ), 1 ), LATE = {
	'boundingSphere': [ o => { o.boundingSphere = far(); }, o => { o.boundingSphere = undefined; }, o => { o.boundingSphere = far(); }, o => { delete o.boundingSphere; } ],
	'boundingSphere null': [ o => { o.boundingSphere = null; }, o => { o.boundingSphere = undefined; } ],
	'boundingSphere undefined, then one': [ o => { o.boundingSphere = undefined; }, ( o, was, h ) => { h.g.boundingSphere = null; o.geometry = o.geometry.clone(); }, o => { o.boundingSphere = far(); }, o => { delete o.boundingSphere; } ], // an own property from here on: no setter hears of the sphere
	'intersectsFrustum': [ o => { o.intersectsFrustum = () => { say( 'asked' ); return false; }; }, ( o, was ) => { o.intersectsFrustum = was; }, ( o, was, h ) => { h.s.add( new T.Object3D() ); }, o => { o.intersectsFrustum = () => false; }, o => { delete o.intersectsFrustum; } ],
	'intersectsFrustum of the class': [ ( o, was ) => { Object.getPrototypeOf( o ).intersectsFrustum = function ( f ) { say( 'asked' ); return this === o ? false : was.call( this, f ); }; }, ( o, was ) => { Object.getPrototypeOf( o ).intersectsFrustum = was; } ]
};
for ( const how in LATE ) for ( const kind of [ 'Mesh', 'LineSegments', 'Points', 'Sprite' ] ) for ( const from of [ 'after the first render', 'before it' ] ) if ( kind !== 'Sprite' || how.startsWith( 'inter' ) ) test( `late: ${how} of a ${kind}, ${from}`, () => {

	const h = hall( { shadows: true } ), o = kind === 'Sprite' ? new T.Sprite() : new T[ kind ]( h.g, new T[ { Mesh: 'MeshBasicMaterial', LineSegments: 'LineBasicMaterial', Points: 'PointsMaterial' }[ kind ] ]() ), was = o.intersectsFrustum;
	o.castShadow = true; h.s.add( o ); if ( from !== 'before it' ) { h.frame(); h.frame( 1 ); }
	LATE[ how ].forEach( ( f, i ) => { f( o, was, h ); say( Object.hasOwn( o, 'boundingSphere' ), o.boundingSphere === undefined ); h.frame( 'a' + i ); h.frame( 'b' + i ); } );

} );
test( 'late: a frustum test of the user\'s that changes a material, a draw range and a sphere', () => {

	for ( const what of [ h => { h.m.visible = false; }, h => { h.g.setDrawRange( 0, 6 ); }, h => { h.g.boundingSphere = far(); } ] ) for ( const odd of [ false, true ] ) { // odd: three's own walks

		const h = hall( { shadows: true } ); if ( odd ) { const o = new T.Object3D(); o.renderOrder = 'x'; h.s.add( o ); }
		let on = 0; h.a[ 5 ].intersectsFrustum = () => { say( 'asked', h.st.log.length ); if ( -- on === 0 ) what( h ); return true; };
		h.frame(); on = 1; h.frame( 1 ); h.m.visible = true; h.g.setDrawRange( 0, 36 ); h.g.boundingSphere = null; on = 2; h.frame( 2 );

	}

} );
test( 'late: the user\'s code in the part of the walk that three\'s own code takes over', () => { // a sphere the kernel computes (the BatchedMesh's) ends ours

	for ( const by of [ 'frustum test', 'computeBoundingSphere', 'LOD.update' ] ) {

		const h = hall( { shadows: true } ), g = new T.BoxGeometry(), o = by === 'LOD.update' ? new T.LOD() : new T.Mesh( g, h.m );
		const bm = new T.BatchedMesh( 4, 100, 100, h.m ), id = bm.addGeometry( new T.BoxGeometry() ); bm.castShadow = true; bm.addInstance( id );
		h.s.add( bm, o ); h.s.children.splice( 1, 0, ...h.s.children.splice( - 2 ) ); // before the crowd
		let on = false; const what = () => { say( 'asked', by === 'LOD.update' ? '' : h.st.log.length ); if ( on ) { on = false; h.g.boundingSphere = far(); h.m2.side = T.DoubleSide; h.m2.shadowSide = T.FrontSide; } };
		if ( by === 'frustum test' ) o.intersectsFrustum = () => { what(); return true; };
		else if ( by === 'LOD.update' ) o.update = what;
		else { const was = g.computeBoundingSphere; g.computeBoundingSphere = function () { what(); was.call( this ); }; }
		h.frame(); h.frame( 1 );
		for ( let i = 2; i < 5; i ++ ) { on = i === 3; bm.boundingSphere = null; g.boundingSphere = null; h.frame( i ); }

	}

} );
test( 'late: copy and clone of an object with its matrices as class fields', () => {

	class Rock extends T.Mesh { matrix = new T.Matrix4().setPosition( 1, .5, 0 ); }
	class Moon extends T.Object3D { matrixWorld = new T.Matrix4().setPosition( 2, 0, 1 ); matrixAutoUpdate = false; }
	const both = o => say( mat( o.matrix ), mat( o.matrixWorld ) );
	for ( const F of [ Rock, Moon ] ) for ( const first of [ 'nothing', 'an update', 'a write' ] ) for ( const how of [ 'clone', 'from it', 'to it' ] ) {

		const s = new T.Scene(), o = new F(), plain = new T.Mesh(); s.add( o, new T.Mesh() ); plain.position.x = 7; plain.updateMatrixWorld();
		if ( first === 'an update' ) s.updateMatrixWorld();
		if ( first === 'a write' ) { o.matrix.setPosition( 4, 4, 4 ); o.matrixWorld.setPosition( 5, 5, 5 ); }
		const c = how === 'clone' ? o.clone() : how === 'from it' ? plain.copy( o ) : new F().copy( plain );
		say( c.matrix === o.matrix ); s.add( c ); c.position.y = 3; s.updateMatrixWorld(); say( mat( c.matrixWorld ), mat( o.matrixWorld ) ); both( c );
		const d = how === 'to it' ? new F().copy( plain ) : c.clone(); say( mat( d.matrix ), mat( d.matrixWorld ) );

	}

} );
test( 'late: for-in over a mesh', () => { for ( const o of [ new T.Mesh(), new T.Line(), new T.Points(), new T.Group() ] ) { const a = []; for ( const k in o ) if ( T.EventDispatcher.prototype[ k ] === undefined && typeof o[ k ] !== 'function' ) a.push( k ); say( a.sort().filter( k => k !== 'isQuaternion' ) ); } } );

test( 'memory: a sort function that puts more items into the list', () => {

	const h = hall( { n: 60 } ), warm = new T.Scene(); crowd( warm, 10 ); h.st.frame( warm, h.c ); h.st.frame( warm, h.c ); h.frame();
	const bm = new T.BatchedMesh( 200, 1000, 1000, new T.MeshBasicMaterial() ); // its memory follows the list's
	const id = bm.addGeometry( new T.BoxGeometry() ); for ( let i = 0; i < 4; i ++ ) bm.addInstance( id );
	bm.computeBoundingBox(); let more = true;
	h.r.setOpaqueSort( ( a, b ) => { if ( more ) { more = false; const l = h.r.renderLists.get( h.s, 0 ).opaque; for ( let i = 0; i < 1000; i ++ ) l.push( l[ 5 ] ); } return a.id - b.id; } ); // ( past PERM's 256 rows and what lies behind it in the table's block, two columns and bytes: out of the block )
	h.frame( 1 ); bm.computeBoundingBox(); say( bm.boundingBox ); h.frame( 2 );

} );
test( 'memory: an instance info kept while the BatchedMesh gets smaller', () => {

	const bm = new T.BatchedMesh( 100, 1000, 1000, new T.MeshBasicMaterial() ), id = bm.addGeometry( new T.BoxGeometry() ); for ( let i = 0; i < 60; i ++ ) bm.addInstance( id );
	const kept = [ 8, 12, 40 ].map( i => bm._instanceInfo[ i ] ); for ( let i = 4; i < 60; i ++ ) bm.deleteInstance( i );
	bm.setInstanceCount( 4 ); bm.computeBoundingBox();
	for ( const k of kept ) { say( k.visible, k.active, k.geometryIndex ); k.visible = k.active = true; k.geometryIndex = 77; say( k.visible, k.active, k.geometryIndex ); }
	say( bm._instanceInfo.map( i => [ i.visible, i.active, i.geometryIndex ] ) ); bm.setInstanceCount( 50 ); for ( let i = 0; i < 40; i ++ ) bm.addInstance( id );
	kept[ 0 ].visible = false; kept[ 1 ].geometryIndex = 5; say( bm._instanceInfo.map( i => [ i.visible, i.active, i.geometryIndex ] ) );

} );
test( 'memory: a LOD.update that has the tree ordered anew', () => {

	const h = hall( { n: 10 } ), lod = [ new T.LOD(), new T.LOD() ], hidden = new T.Group(); hidden.visible = false;
	for ( const l of lod ) l.addLevel( new T.Mesh( h.g, h.m ), 0 );
	h.s.add( lod[ 0 ] ); hidden.add( lod[ 1 ] ); h.s.add( hidden ); let done = false, n = 0;
	lod[ 0 ].update = () => { if ( done ) return; done = true; for ( let i = 0; i < 40; i ++ ) h.s.add( new T.Object3D() ); h.s.updateMatrixWorld(); const d = new T.Group(); for ( let i = 0; i < 16; i ++ ) d.add( new T.Object3D() ); d.updateMatrixWorld(); };
	lod[ 1 ].update = () => { n ++; }; h.frame(); h.frame( 1 ); say( n );

} );
for ( const which of [ 'autoUpdate', 'object' ] ) test( `memory: a getter of a LOD (${which}) that has the tree ordered anew`, () => { // while the LODs are brought up to date; the hidden one's levels are not asked for theirs

	const h = hall( { n: 10 } ), lod = [ new T.LOD(), new T.LOD() ], hidden = new T.Group(); hidden.visible = false;
	for ( const l of lod ) { l.addLevel( new T.Mesh( h.g, h.m ), 0 ); l.addLevel( new T.Mesh( h.g, h.m2 ), 15 ); }
	h.s.add( lod[ 0 ] ); for ( let i = 0; i < 6; i ++ ) h.s.add( new T.Object3D() ); hidden.add( lod[ 1 ] ); h.s.add( hidden ); h.frame(); let done = false, n = 0;
	const on = which === 'object' ? lod[ 0 ].levels[ 0 ] : lod[ 0 ], was = on[ which ], hid = lod[ 1 ].levels[ 0 ].object;
	Object.defineProperty( on, which, { configurable: true, get() { if ( done === false ) { done = true; for ( let i = 0; i < 40; i ++ ) h.s.add( new T.Object3D() ); h.s.updateMatrixWorld(); for ( let j = 0; j < 4; j ++ ) { const d = new T.Group(); for ( let i = 0; i < 24; i ++ ) d.add( new T.Object3D() ); d.updateMatrixWorld(); } } return was; } } );
	Object.defineProperty( lod[ 1 ].levels[ 0 ], 'object', { configurable: true, get() { n ++; return hid; } } ); h.c.position.z = 10; h.frame( 1 ); say( n ); h.c.position.z = 20; h.frame( 2 ); say( n, hid.visible );

} );
test( 'memory: a material getter that has the tree ordered anew', () => { // (three asks it later, so that one frame may differ: what is drawn has to go together, and the next frame has to be right)

	const h = hall( { n: 10 } ), m = h.m.clone(); h.a[ 2 ].material = m; h.frame(); let done = false;
	Object.defineProperty( m, 'visible', { configurable: true, get() { if ( done === false ) { done = true; const g = new T.Group(); for ( let i = 0; i < 6; i ++ ) g.add( new T.Mesh( new T.SphereGeometry(), new T.MeshBasicMaterial() ) ); h.s.children.unshift( g ); g.parent = h.s; h.s.updateMatrixWorld(); } return true; } } );
	h.r.render( h.s, h.c ); say( h.r.renderLists.get( h.s, 0 ).opaque.filter( i => i.material !== i.object.material || i.geometry !== i.object.geometry ).length ); for ( const k of h.s.children ) mat( k.matrixWorld ); h.r.info.reset(); h.r.render( h.s, h.c ); say( h.r.info.render.calls );

} );
for ( const n of [ 10, 40 ] ) test( `memory: a geometry's getter that adds to the tree and renders the scene, ${n} objects`, () => { // as above: only that object, geometry and material belong together

	const h = hall( { n } ), g = new T.BoxGeometry( 2, 1, 1 ), whole = () => say( h.r.renderLists.get( h.s, 0 ).opaque.filter( i => i.material !== i.object.material || i.geometry !== i.object.geometry ).length ), range = h.g.drawRange; let done = false;
	h.a.forEach( ( o, i ) => { if ( i > 3 ) o.geometry = g; } ); h.frame(); h.frame( 1 );
	Object.defineProperty( h.g, 'drawRange', { configurable: true, get() { if ( done === false ) { done = true; const add = new T.Group(); for ( let i = 0; i < 6; i ++ ) add.add( new T.Mesh( g, h.m ) ); h.s.children.unshift( add ); add.parent = h.s; h.r.render( h.s, h.c ); } return range; } } );
	h.r.render( h.s, h.c ); whole(); h.r.info.reset(); h.r.render( h.s, h.c ); whole(); say( h.r.info.render.calls );

} );
test( 'memory: a second renderer drawing shadows between two casters of the first', () => {

	const h = hall( { n: 10, shadows: true } ), h2 = hall( { n: 6, shadows: true } ), odd = () => { const o = new T.Object3D(); o.renderOrder = 'x'; return o; }; h.frame(); h.frame( 1 ); h.s.add( odd() ); h2.s.add( odd() ); // odd: three's own walk
	h2.a.forEach( ( o, i ) => o.position.set( i * .3, 1, 0 ) ); let done = false;
	Object.defineProperty( h.a[ 1 ], 'customDepthMaterial', { configurable: true, get() { if ( done === false ) { done = true; h2.frame( 'inner' ); } return undefined; } } );
	for ( const o of h.a ) o.position.x += 1; h.frame( 2 );

} );
test( 'memory: a render inside intersectsFrustum', () => {

	const h = hall( { n: 20 } ), h2 = hall( { n: 12 } ), own = f => function ( q ) { f(); return T.Mesh.prototype.intersectsFrustum.call( this, q ); }; let arm = false;
	h2.a.slice( 0, 8 ).forEach( o => { o.intersectsFrustum = own( () => {} ); } ); h.a[ 1 ].intersectsFrustum = own( () => {} ); h.a[ 4 ].intersectsFrustum = own( () => { if ( arm ) { arm = false; h.r.render( h2.s, h.c ); } } );
	h.frame(); h.frame( 1 ); arm = true; h.frame( 2 ); h.frame( 3 );

} );
for ( const sort of [ true, false ] ) test( `memory: a render inside intersectsFrustum after objects three decides${sort ? '' : ', not sorted'}`, () => { // where those stand in the lists is not taken from the inner render

	const h = hall( { n: 40 } ), h2 = hall( { n: 30 } ), far = o => { o.matrixWorld.elements[ 12 ] += .25; }; let arm = false; h.r.sortObjects = sort;
	h.a.forEach( ( o, i ) => { if ( i % 5 === 0 ) o.geometry = new T.BoxGeometry( 1, 1 + i / 40, 1 ); } );
	h.s.onBeforeRender = () => { for ( const i of [ 1, 4, 5, 9, 14 ] ) far( h.a[ i ] ); }; h2.s.onBeforeRender = () => { for ( let i = 3; i < 25; i += 2 ) far( h2.a[ i ] ); }; // written after the update: three has them for this frame
	h.a[ 25 ].intersectsFrustum = function ( q ) { if ( arm ) { arm = false; h.r.render( h2.s, h.c ); } return T.Mesh.prototype.intersectsFrustum.call( this, q ); };
	for ( let i = 0; i < 6; i ++ ) { arm = i > 1 && i !== 4; h.frame( i ); }

} );
test( 'memory: a ray at a geometry with a fractional index.count', () => {

	const u = new Uint16Array( [ 0x4120, 0xc000, 0x41a0, 0xc000, 0x4120, 0x3f80, 0x41a0, 0x4000, 0x4120, 0xc000, 0x4120, 0x3f80, 0x4120, 0x3f80, 0x41a0, 0x4000, 0x4120, 0x3f80 ] ), g = new T.BufferGeometry(), i = new T.BufferAttribute( Uint16Array.from( { length: 64 }, ( _, k ) => k % 3 ), 1 );
	i.count = 60.5; g.setAttribute( 'position', new T.BufferAttribute( new Float32Array( u.buffer ), 3 ) ); g.setIndex( i ); g.setDrawRange( 0, 60 );
	const o = new T.Mesh( g, new T.MeshBasicMaterial( { side: T.DoubleSide } ) ); for ( let k = 0; k < 40; k ++ ) say( new T.Raycaster( new T.Vector3( 0, 0, 5 ), new T.Vector3( 0, 0, - 1 ) ).intersectObject( o ).map( k => [ k.distance, k.faceIndex ] ) ); // (many: the first rays do not build the tree)

} );
test( 'memory: it moves inside a valueOf()', () => {

	const h = hall( { n: 10 } ), kept = [], v = x => ( { valueOf() { grow( kept ); return x; } } ), o = h.a[ 0 ], l = h.a[ 2 ].layers;
	o.position.x = v( 4 ); o.position.y = v( 5 ); o.scale.z = v( 2 ); o.quaternion._z = v( .5 ); o.updateMatrixWorld( true ); say( mat( o.matrixWorld ) ); l.mask = 0; l.mask = v( 1 ); h.frame(); say( Number( l.mask ) );

} );
test( 'memory: it moves inside getters', () => {

	const h = hall( { n: 10 } ), kept = [], once = ( o, name, x, n = 1 ) => { let k = 0; Object.defineProperty( o, name, { configurable: true, get() { if ( ++ k === n ) grow( kept ); return x; }, set() {} } ); };
	const [ p, q ] = h.a, e = p.matrix.elements; p.add( q ); p.matrixAutoUpdate = false; p.updateMatrixWorld( true ); once( e, 0, 7, 2 ); p.updateMatrixWorld( true ); say( mat( q.matrixWorld ) );
	const bm = new T.BatchedMesh( 20, 1000, 1000, new T.MeshBasicMaterial() ), id = bm.addGeometry( new T.BoxGeometry() ); for ( let i = 0; i < 10; i ++ ) bm.addInstance( id );
	h.s.add( bm ); h.frame(); for ( let i = 0; i < 5; i ++ ) bm.addInstance( id ); once( h.c, 'coordinateSystem', h.c.coordinateSystem ); h.frame( 1 ); say( bm._multiDrawCount );

} );
test( 'memory: it moves each time the draw range is read again', () => {

	const h = hall( { n: 10 } ), kept = [], g = new T.BoxGeometry(); h.a[ 0 ].onBeforeRender = () => {}; h.a.forEach( ( o, i ) => { o.material = h.m; if ( i ) o.geometry = g; } ); h.frame(); h.frame( 1 );
	let on = false, n = 0; h.a[ 0 ].onBeforeRender = () => { on = true; }; Object.defineProperty( g.drawRange, 'count', { configurable: true, get() { if ( on && n ++ < 2 ) grow( kept ); return on ? 18 : 36; } } ); h.frame( 2 );

} );
test( 'memory: a sort function that disposes of its BatchedMesh', () => {

	const h = hall( { n: 2 } ), bm = new T.BatchedMesh( 20, 1000, 1000, new T.MeshBasicMaterial() ), id = bm.addGeometry( new T.BoxGeometry() ); for ( let i = 0; i < 5; i ++ ) bm.addInstance( id );
	h.s.add( bm ); let done = false; bm.setCustomSort( () => { if ( done === false ) { done = true; bm.dispose(); } } ); h.frame();

} );
for ( const indexed of [ false, true ] ) test( `memory: computeVertexNormals leaves what follows the normals alone${indexed ? ', with an index' : ''}`, () => {

	new T.BoxGeometry( 2, 3, 4, 20, 20, 20 ).computeVertexNormals(); // something in the scratch memory
	const n = 1200, g = new T.BufferGeometry(), a = Float32Array.from( { length: n * 3 + 30 }, ( _, i ) => 123.5 + i ), normal = new T.BufferAttribute( a, 3 ); normal.count = n;
	g.setAttribute( 'position', new T.BufferAttribute( Float32Array.from( { length: n * 3 }, ( _, i ) => Math.sin( i * i ) ), 3 ) ); g.setAttribute( 'normal', normal ); if ( indexed ) g.setIndex( Array.from( { length: n }, ( _, i ) => n - 1 - i ) );
	g.computeVertexNormals(); say( Array.from( a.subarray( 0, 30 ) ), Array.from( a.subarray( n * 3 - 3 ) ) );

} );

for ( const [ name, f ] of all ) {

	if ( name.includes( part ) === false ) continue;
	out = [];
	try { await f(); } catch ( e ) { say( 'CASE THREW', e.stack.split( '\n' ).slice( 0, 2 ).join( ' ' ).replace( /\(.*?\)|file:\S+/g, '' ) ); if ( process.env.STACK ) console.error( name, e.stack ); }
	process.stdout.write( JSON.stringify( [ name, out ] ) + '\n' );

}
const kernel = globalThis.__kernelCalls.take();
if ( part === '' && Object.hasOwn( T.Object3D.prototype, 'matrix' ) ) { // the comparison cannot see it if an ordinary scene is left to three's own code: [ handled, declined ] of four frames after two

	const mods = [ 'cull', 'shadow', 'submit' ], cov = await Promise.all( mods.map( m => import( pathToFileURL( path.join( process.argv[ 2 ], 'src/wasm', m + '.js' ) ).href ) ) ), h = hall( { n: 80, shadows: true } );
	h.r.render( h.s, h.c ); h.r.render( h.s, h.c ); const was = cov.map( c => ( { ...c.coverage } ) ); for ( let i = 0; i < 4; i ++ ) h.r.render( h.s, h.c );
	kernel.plain = cov.map( ( c, i ) => [ mods[ i ], c.coverage.handled - was[ i ].handled, c.coverage.declined - was[ i ].declined ] );

}
process.stdout.write( 'kernel ' + JSON.stringify( kernel ) + '\n' );
