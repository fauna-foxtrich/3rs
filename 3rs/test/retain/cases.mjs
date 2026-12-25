// What keeps a user's object alive? Runs every case on one tree and prints a line of JSON per case: which of the watched
// objects are still there after full collections. run.mjs compares two trees.   node --expose-gc cases.mjs <tree> [part of a name] [JSON list of names to be patient with]
// Each case is measured right after it ran, before anything else could push its objects out of a "last one used" field.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fakeGL } from './gl.mjs';

const tree = path.resolve( process.argv[ 2 ] ), only = process.argv[ 3 ] || '', again = JSON.parse( process.argv[ 4 ] || '[]' ); // again: names looked at with more patience
globalThis.__3RS = process.env.SHIPPED ? { smallScenes: true } : { alwaysWasm: true }; // run.mjs plays both; as shipped all through, stock's own code would do most scenes this small ( TINY in cull.js )
const T = await import( pathToFileURL( path.join( tree, 'src/Three.js' ) ).href );
const N = 2; // of everything: the last one used may be held where the others are not

if ( globalThis.self === undefined ) globalThis.self = globalThis;
globalThis.requestAnimationFrame = globalThis.requestAnimationFrame || ( () => 0 );
globalThis.cancelAnimationFrame = globalThis.cancelAnimationFrame || ( () => 0 );

const renderer = () => { const gl = fakeGL(), r = new T.WebGLRenderer( { canvas: gl.canvas, context: gl } ); r.shadowMap.enabled = true; return r; };

// ---- kinds: each gives { object, geometry, material, ... } (what is watched)
const lit = () => new T.MeshStandardMaterial();
const texture = () => { const t = new T.DataTexture( new Uint8Array( 16 ), 2, 2 ); t.needsUpdate = true; return t; };
const box = () => new T.BoxGeometry();
const KINDS = {
	mesh() { const geometry = box(), material = lit(); return { object: new T.Mesh( geometry, material ), geometry, material }; },
	line() { const geometry = box(), material = new T.LineBasicMaterial(); return { object: new T.Line( geometry, material ), geometry, material }; },
	points() { const geometry = box(), material = new T.PointsMaterial(); return { object: new T.Points( geometry, material ), geometry, material }; },
	sprite() { const material = new T.SpriteMaterial(); return { object: new T.Sprite( material ), material }; },
	textured() { const k = KINDS.mesh(); k.texture = k.material.map = texture(); return k; },
	arrays() { const geometry = box(), material = lit(), other = lit(); return { object: new T.Mesh( geometry, [ material, other, material, other, material, other ] ), geometry, material, other }; },
	instanced() { const geometry = box(), material = lit(); return { object: new T.InstancedMesh( geometry, material, 4 ), geometry, material }; },
	skinned() {

		const geometry = box(), material = lit(), n = geometry.attributes.position.count, bone = new T.Bone(), skeleton = new T.Skeleton( [ bone, new T.Bone() ] );
		geometry.setAttribute( 'skinIndex', new T.Uint16BufferAttribute( new Uint16Array( 4 * n ), 4 ) );
		geometry.setAttribute( 'skinWeight', new T.Float32BufferAttribute( new Float32Array( 4 * n ).fill( 0.25 ), 4 ) );
		bone.add( skeleton.bones[ 1 ] );
		const object = new T.SkinnedMesh( geometry, material );
		object.add( bone ); object.bind( skeleton );
		return { object, geometry, material, skeleton, bone, skinWeight: geometry.attributes.skinWeight.array };

	},
	batched() {

		const geometry = box(), material = lit(), object = new T.BatchedMesh( 4, 64, 128, material );
		const id = object.addGeometry( geometry );
		for ( let i = 0; i < 3; i ++ ) object.setMatrixAt( object.addInstance( id ), new T.Matrix4() );
		return { object, geometry, material, merged: object.geometry, matrices: object._matricesTexture };

	},
	lod() { const k = KINDS.mesh(), object = new T.LOD(); object.addLevel( k.object, 0 ); object.addLevel( new T.Mesh( k.geometry, k.material ), 30 ); return { ...k, level: k.object, object }; },
	userLod() { const k = KINDS.lod(); k.object.update = function ( c ) { T.LOD.prototype.update.call( this, c ); }; return k; }
};

// ---- ways a resource leads back to its object
const BACK = {
	none() {},
	onBeforeCompile( k ) { k.material.onBeforeCompile = s => { k.object.userData.shader = s; }; },
	'material.userData'( k ) { k.material.userData.owner = k.object; },
	'geometry.userData'( k ) { if ( k.geometry ) k.geometry.userData.owner = k.object; },
	'dispose listener'( k ) { k.material.addEventListener( 'dispose', () => k.object.removeFromParent() ); },
	'attribute.onUpload'( k ) { if ( k.geometry ) k.geometry.attributes.position.onUpload( () => { k.object.userData.uploaded = true; } ); },
	'texture.userData'( k ) { if ( k.texture ) { k.texture.userData.owner = k.object; k.texture.onUpdate = () => { k.object.userData.uploaded = true; }; } }
};

// a scene large enough for every organ: 8 plain meshes with shadows beside the watched object; two lights, a camera
function world( k ) {

	const scene = new T.Scene(), camera = new T.PerspectiveCamera( 60, 1, 0.1, 500 ), light = new T.DirectionalLight(), point = new T.PointLight();
	camera.position.z = 20;
	const g = box(), m = lit();
	for ( let i = 0; i < 8; i ++ ) { const x = new T.Mesh( g, m ); x.position.x = i - 4; x.castShadow = x.receiveShadow = true; scene.add( x ); }
	light.position.set( 1, 5, 9 ); light.castShadow = point.castShadow = true; point.position.set( 2, 3, 12 );
	scene.add( light, point );
	if ( k !== null ) { k.object.castShadow = k.object.receiveShadow = true; scene.add( k.object ); }
	return { scene, camera, light, point, plain: scene.children[ 0 ], plainMaterial: m };

}

const ray = object => { const r = new T.Raycaster( new T.Vector3( 0.1, 0.1, 50 ), new T.Vector3( 0, 0, - 1 ) ); r.params.Points.threshold = 1; r.camera = new T.PerspectiveCamera(); r.intersectObject( object, false ); };

// ---- cases: a function that does something and returns { watch: { name: object }, keep: anything the user still holds }
const cases = {};

for ( const kind in KINDS ) for ( const back in BACK ) {

	const make = () => { const k = KINDS[ kind ](); BACK[ back ]( k ); return k; };
	if ( back === 'texture.userData' && kind !== 'textured' ) continue;
	cases[ `${kind} | ${back} | made` ] = () => ( { watch: make() } );
	cases[ `${kind} | ${back} | updated` ] = () => { const k = make(), w = world( k ); w.scene.updateMatrixWorld(); return { watch: { ...k, scene: w.scene } }; };
	cases[ `${kind} | ${back} | drawn, renderer kept` ] = () => { const k = make(), w = world( k ), r = renderer(); for ( let i = 0; i < 3; i ++ ) r.render( w.scene, w.camera ); return { watch: { ...k, ...w }, keep: r }; };
	if ( kind !== 'userLod' ) cases[ `${kind} | ${back} | raycast` ] = () => { const k = make(); k.object.updateMatrixWorld(); ray( k.object ); if ( k.object.computeBoundingBox ) k.object.computeBoundingBox(); return { watch: k }; };

}

cases[ 'renderer dropped after its last frame' ] = () => { const k = KINDS.textured(), w = world( k ), r = renderer(); for ( let i = 0; i < 4; i ++ ) r.render( w.scene, w.camera ); return { watch: { ...k, ...w, renderer: r, canvas: r.domElement } }; };
cases[ 'render target, background, environment, override' ] = () => {

	const k = KINDS.mesh(), w = world( k ), r = renderer(), target = new T.WebGLRenderTarget( 8, 8 ), back = texture(), over = lit();
	over.userData.scene = w.scene; back.userData.scene = w.scene; target.texture.userData.scene = w.scene;
	w.scene.background = back;
	r.setRenderTarget( target ); r.render( w.scene, w.camera ); r.setRenderTarget( null ); w.scene.overrideMaterial = over; r.render( w.scene, w.camera );
	target.dispose();
	return { watch: { ...k, ...w, target, back, over }, keep: r };

};
cases[ 'big mesh raycast, position led back to the mesh' ] = () => {

	const geometry = new T.SphereGeometry( 1, 64, 48 ), object = new T.Mesh( geometry, lit() );
	geometry.attributes.position.onUpload( () => { object.userData.x = 1; } ); geometry.index.onUpload( () => { object.userData.x = 1; } );
	object.updateMatrixWorld(); ray( object ); ray( object );
	return { watch: { object, geometry, position: geometry.attributes.position } };

};
cases[ 'big mesh raycast, its attributes replaced, mesh kept' ] = () => {

	const geometry = new T.SphereGeometry( 1, 64, 48 ), object = new T.Mesh( geometry, lit() ), position = geometry.attributes.position, index = geometry.index;
	object.updateMatrixWorld(); ray( object );
	geometry.setAttribute( 'position', new T.Float32BufferAttribute( new Float32Array( 9 ), 3 ) ); geometry.setIndex( null );
	return { watch: { position, index, array: position.array }, keep: object };

};

// functions put in the place of raycast after the tree was read, asked, and taken away again: tree and raycaster kept
for ( const [ name, make ] of [ [ 'does nothing', () => () => null ], [ 'does nothing, a method', () => ( { raycast() {} } ).raycast ], [ 'does something', () => function ( c, l ) { l.length = 0; } ], [ 'throws', () => () => { throw new Error( 'mine' ); } ] ] ) for ( const early of [ true, false ] ) cases[ `raycast that ${name}, ${early ? 'from the start' : 'later'}` ] = () => {

	const s = new T.Scene(), c = new T.Raycaster( new T.Vector3( 0.1, 0.1, 50 ), new T.Vector3( 0, 0, - 1 ) ), watch = {}, m = lit(), first = box(), g = box(), getX = first.attributes.position.getX;
	first.attributes.position.getX = function ( i ) { return getX.call( this, i ); }; // code of the user's in three's own raycast(): what was read ahead is read again
	for ( let i = 0; i < 8; i ++ ) s.add( new T.Mesh( i === 0 ? first : g, m ) );
	s.updateMatrixWorld();
	const rays = () => { for ( let i = 0; i < 9; i ++ ) try { c.intersectObject( s ); } catch ( e ) { if ( e.message !== 'mine' ) throw e; } };
	if ( early === false ) rays();
	for ( let i = 2; i < 5; i ++ ) s.children[ i ].raycast = watch[ 'raycast ' + i ] = make();
	rays();
	for ( let i = 2; i < 5; i ++ ) delete s.children[ i ].raycast;
	return { watch, keep: [ s, c ] };

};

// ---- the scene is kept, its objects are not
const kept = ( f, back = 'material.userData' ) => () => { const k = KINDS.mesh(); BACK[ back ]( k ); const w = world( k ); w.scene.children.length > 0 && ( k.object.position.x = 1000 ); /* not drawn: three's own list does not hold it */ return { watch: k, keep: [ w, f( k, w ) ] }; };
cases[ 'removed after an update' ] = kept( ( k, w ) => { w.scene.updateMatrixWorld(); w.scene.remove( k.object ); } );
cases[ 'removed after a render' ] = kept( ( k, w ) => { const r = renderer(); r.render( w.scene, w.camera ); w.scene.remove( k.object ); return r; } );
cases[ 'removed after a render, then updated' ] = kept( ( k, w ) => { const r = renderer(); r.render( w.scene, w.camera ); w.scene.remove( k.object ); w.scene.updateMatrixWorld(); return r; } );
cases[ 'removed after a render, then rendered' ] = kept( ( k, w ) => { const r = renderer(); r.render( w.scene, w.camera ); w.scene.remove( k.object ); r.render( w.scene, w.camera ); return r; } );
cases[ 'removed from a group below the root' ] = kept( ( k, w ) => { const r = renderer(), g = new T.Group(); w.scene.add( g ); g.add( k.object ); r.render( w.scene, w.camera ); g.clear(); return r; } );
cases[ 'a group in its place, rendered' ] = kept( ( k, w ) => { const r = renderer(), at = w.scene.children.indexOf( k.object ); r.render( w.scene, w.camera ); w.scene.remove( k.object ); w.scene.add( new T.Group() ); w.scene.children.splice( at, 0, w.scene.children.pop() ); r.render( w.scene, w.camera ); return r; } );
for ( const kind of [ 'mesh', 'sprite', 'arrays', 'skinned', 'instanced', 'batched', 'lod', 'userLod' ] ) cases[ `cleared, renderer disposed: ${kind}` ] = () => { const k = KINDS[ kind ](), w = world( k ), r = renderer(); r.render( w.scene, w.camera ); w.scene.clear(); r.dispose(); return { watch: { ...k, plain: w.plain, plainMaterial: w.plainMaterial }, keep: [ w.scene, r ] }; };
cases[ 'material and geometry replaced, rendered' ] = () => {

	const k = KINDS.mesh(), w = world( k ), r = renderer(); r.render( w.scene, w.camera );
	k.object.material = lit(); k.object.geometry = box(); r.render( w.scene, w.camera );
	return { watch: { geometry: k.geometry, material: k.material }, keep: [ w, r, k.object ] };

};

// ---- user code throws half way
const quiet = f => { try { f(); } catch ( e ) { if ( e.message !== 'mine' ) throw e; } };
const fail = () => { throw new Error( 'mine' ); };
cases[ 'a sort function throws' ] = () => { const k = KINDS.mesh(), w = world( k ), r = renderer(); r.setOpaqueSort( fail ); quiet( () => r.render( w.scene, w.camera ) ); return { watch: { ...k, ...w, renderer: r } }; };
cases[ 'a getter throws while the tree is listed' ] = () => { const k = KINDS.mesh(), w = world( k ), driven = new T.Mesh(); driven.updateMatrixWorld = () => {}; w.scene.children.unshift( driven ); driven.parent = w.scene; Object.defineProperty( k.object, 'updateMatrixWorld', { get: fail } ); quiet( () => w.scene.updateMatrixWorld() ); return { watch: { ...k, ...w, driven } }; };
cases[ 'a children getter throws in a pass' ] = () => { const k = KINDS.mesh(), w = world( k ); Object.defineProperty( k.object, 'children', { get: fail } ); quiet( () => w.scene.updateMatrixWorld() ); return { watch: { ...k, ...w } }; };
cases[ 'LOD.update throws' ] = () => { const k = KINDS.lod(), l = KINDS.userLod(), w = world( l ), r = renderer(); w.scene.add( k.object ); k.object.update = fail; quiet( () => r.render( w.scene, w.camera ) ); return { watch: { ...k, first: l.object, ...w } }; };
cases[ 'a shadow hook throws' ] = () => { const k = KINDS.mesh(), w = world( k ), r = renderer(); k.object.onBeforeShadow = fail; quiet( () => r.render( w.scene, w.camera ) ); return { watch: { ...k, ...w, renderer: r } }; };
cases[ 'a draw hook throws' ] = () => { const k = KINDS.mesh(), w = world( k ), r = renderer(); k.object.onAfterRender = fail; quiet( () => r.render( w.scene, w.camera ) ); return { watch: { ...k, ...w, renderer: r } }; };

// ---- animation
function animated() {

	const root = new T.Group(), mixer = new T.AnimationMixer( root );
	for ( let i = 0; i < 6; i ++ ) { const c = new T.Mesh( box(), lit() ); c.name = 'n' + i; root.add( c ); }
	const t = [ 0, 1 ];
	const clip = new T.AnimationClip( 'a', 1, [ ...[ 0, 1, 2, 3, 4, 5 ].map( i => new T.VectorKeyframeTrack( `n${i}.position`, t, [ 0, 0, 0, 1, 1, 1 ] ) ), new T.NumberKeyframeTrack( 'n1.material.opacity', t, [ 0, 1 ] ), new T.BooleanKeyframeTrack( 'n2.visible', t, [ true, false ] ) ] );
	const action = mixer.clipAction( clip ); action.play();
	mixer.update( 0.1 ); mixer.update( 0.1 );
	return { root, mixer, clip, action, node: root.children[ 1 ], times: clip.tracks[ 0 ].times };

}

cases[ 'mixer dropped' ] = () => ( { watch: animated() } );
cases[ 'mixer kept, root uncached' ] = () => { const a = animated(); const mixer = a.mixer; mixer.stopAllAction(); mixer.uncacheRoot( a.root ); mixer._root = null; return { watch: { node: a.node, action: a.action }, keep: mixer }; };
cases[ 'mixer listener throws' ] = () => { const a = animated(); a.mixer.addEventListener( 'loop', fail ); quiet( () => a.mixer.update( 1 ) ); return { watch: a }; };
cases[ 'mixer listener throws, another mixer goes on' ] = () => { const a = animated(), b = animated(); a.mixer.addEventListener( 'loop', fail ); quiet( () => a.mixer.update( 1 ) ); b.mixer.update( 0.1 ); return { watch: a, keep: b }; };

// ---- shape builders (organ solids): what they read, and what a getter or a subclass that throws leaves behind
cases[ 'shape builders: points, curves, source geometry' ] = () => {

	const points = Array.from( { length: 12 }, ( _, i ) => new T.Vector2( 1 + i % 3, i ) ), path = new T.Path( points ), source = new T.CylinderGeometry( 1, 1, 1, 32 );
	const lathe = new T.LatheGeometry( points, 16 ), edges = new T.EdgesGeometry( source ), wire = new T.WireframeGeometry( source ), spaced = path.getSpacedPoints( 200 );
	return { watch: { points, point: points[ 3 ], path, source, lathe, edges, wire, spaced } };

};
cases[ 'shape builders: a point throws' ] = () => { const points = Array.from( { length: 12 }, ( _, i ) => new T.Vector2( 1, i ) ); Object.defineProperty( points[ 7 ], 'x', { get: fail } ); quiet( () => new T.LatheGeometry( points, 16 ) ); quiet( () => new T.Path( points ).getSpacedPoints( 200 ) ); return { watch: { points, point: points[ 7 ] } }; };
cases[ 'shape builders: a subclass throws' ] = () => { let made; class C extends T.CylinderGeometry { addGroup() { made = this; fail(); } } quiet( () => new C( 1, 1, 1, 32 ) ); return { watch: { made } }; };

// ---- animation work outside the mixer (src/wasm/clips.js), large enough for the kernel; user code reaches its object from the arrays
const big = () => {

	const n = 3000, t = Float32Array.from( { length: n }, ( _, i ) => i / 30 );
	return new T.AnimationClip( 'big', - 1, [ new T.VectorKeyframeTrack( 'a.position', t, new Float32Array( 3 * n ).fill( 1 ) ), new T.QuaternionKeyframeTrack( 'a.quaternion', t, new Float32Array( 4 * n ).fill( 0.5 ) ) ] );

};
cases[ 'clip retimed, checked, cut, made additive, optimized' ] = () => {

	const clip = big(), part = T.AnimationUtils.subclip( clip, 'part', 10, 2000 ), track = clip.tracks[ 0 ], times = track.times, values = track.values;
	for ( const q of clip.tracks ) q.shift( 1 ).scale( 2 );
	clip.validate(); T.AnimationUtils.makeClipAdditive( part, 3 );
	const order = T.AnimationUtils.getKeyframeOrder( Array.from( times ).reverse() );
	clip.optimize();
	return { watch: { clip, part, track, times, values, after: track.values, cut: part.tracks[ 1 ].values, order } };

};
cases[ 'skeleton posed, weights normalized' ] = () => {

	const bones = Array.from( { length: 40 }, () => new T.Bone() ), root = new T.Group(), skeleton = new T.Skeleton( bones ), n = 3000;
	bones.forEach( ( b, i ) => ( i > 0 ? bones[ i - 1 ] : root ).add( b ) );
	const geometry = new T.BufferGeometry(), weights = new T.BufferAttribute( new Float32Array( 4 * n ).fill( 0.3 ), 4 ), world = bones[ 7 ].matrixWorld;
	geometry.setAttribute( 'skinWeight', weights ); weights.onUpload( () => { mesh.userData.x = 1; } );
	const mesh = new T.SkinnedMesh( geometry, lit() );
	skeleton.pose(); skeleton.update(); mesh.normalizeSkinWeights();
	return { watch: { root, skeleton, bone: bones[ 7 ], last: bones[ 39 ], world, mesh, geometry, weights, array: weights.array } };

};

// ---- shared by a clone
cases[ 'BatchedMesh dropped, its clone kept' ] = () => { const k = KINDS.batched(); const clone = k.object.clone(); return { watch: { object: k.object }, keep: clone }; };
cases[ 'InstancedMesh dropped, its clone kept' ] = () => { const k = KINDS.instanced(); const clone = k.object.clone(); return { watch: { object: k.object }, keep: clone }; };
cases[ 'views kept, object dropped' ] = () => { const k = KINDS.mesh(), w = world( k ), r = renderer(); r.render( w.scene, w.camera ); return { watch: { ...k, scene: w.scene }, keep: [ r, k.object.position, k.object.scale, k.object.layers, k.object.matrixWorld ] }; };

// ---- run
const turn = ms => new Promise( r => setTimeout( r, ms ) );
let known = true;

for ( const [ name, f ] of Object.entries( cases ) ) {

	if ( only !== '' && ! name.includes( only ) ) continue;
	const refs = [], keep = [], patient = again.includes( name );
	( () => { for ( let i = 0; i < N; i ++ ) { const c = f(); keep.push( c.keep ); for ( const w in c.watch ) if ( c.watch[ w ] ) refs.push( [ w, new WeakRef( c.watch[ w ] ) ] ); } } )();
	let alive = [];

	for ( let j = 0; j < ( patient ? 40 : 6 ); j ++ ) {

		await turn( patient ? 3 : 0 ); globalThis.gc();
		alive = refs.filter( r => r[ 1 ].deref() !== undefined ).map( r => r[ 0 ] );
		if ( alive.length === 0 ) break;

	}

	known = known && keep.length === N; // keeps `keep` alive to here
	console.log( JSON.stringify( [ name, refs.length, alive ] ) );

}

process.exit( known ? 0 : 1 );
