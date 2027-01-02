// What may change between two frames, or within one, while the draws of a list come from bundles ( src/wasm/bundles.js ). Each case is played on stock three and here: what is
// drawn must be the same, draw for draw ( 3rs/test/webgpu-draws ), and what user code sees. A case is ( T, { renderer, say } ) => { scene, camera, frame( f ), after( f ) }; 12 frames.
// Until frame 4 nothing but the case's own `always` happens, so that there are bundles when something else does.

export const FRAMES = 12;

const grid = ( T, n = 20, { mat = null, geo = null, shadow = false } = {} ) => {

	const scene = new T.Scene(), camera = new T.PerspectiveCamera( 50, 16 / 9, 0.1, 100 ); camera.position.set( 0, 0, 16 );
	const light = new T.DirectionalLight( 0xffffff, 2 ), ambient = new T.AmbientLight( 0xffffff, 0.3 ); light.position.set( 3, 4, 10 );
	if ( shadow ) { light.castShadow = true; light.shadow.mapSize.set( 64, 64 ); }
	scene.add( light, ambient );
	const box = new T.BoxGeometry(), one = new T.MeshStandardMaterial( { color: 0x88aacc } ), m = [];
	for ( let i = 0; i < n; i ++ ) { const o = new T.Mesh( geo ? geo( i ) : box, mat ? mat( i ) : one ); o.position.set( i % 5 * 2 - 4, ( i / 5 | 0 ) * 1.6 - 3, ( i * 7 % n ) * - 0.11 ); o.castShadow = o.receiveShadow = shadow; scene.add( o ); m.push( o ); }
	return { scene, camera, light, ambient, m, box, one };

};

const own = T => i => new T.MeshStandardMaterial( { color: new T.Color( i / 30, 0.5, 1 - i / 30 ), roughness: i / 30 } );
const two = T => { const a = new T.MeshStandardMaterial( { color: 0xff8800 } ), b = new T.MeshLambertMaterial( { color: 0x0088ff } ); return i => i % 3 ? a : b; };
const pixels = ( T, v = 1, n = 4 ) => { const t = new T.DataTexture( new Uint8Array( n * n * 4 ).map( ( _, i ) => i * 7 * v ), n, n ); t.needsUpdate = true; return t; };
const at = ( f, k, g ) => { if ( f === k ) g(); };

/** The object's uniform blocks, without standing in the way of its draws. */
export const blocks = renderer => { const made = new Map(), { _objects: o } = renderer, get = o.get; o.get = function ( ...a ) { const r = get.apply( this, a ); if ( r.material.isShadowPassMaterial !== true ) made.set( r.object, r ); return r; };
	return { get: x => { for ( const g of made.get( x ).getBindings() ) for ( const b of g.bindings ) if ( b.isNodeUniformsGroup && ! b.groupNode.shared ) return b; } }; };

export const cases = {

	// ---- the matrices
	still: T => grid( T ),
	oneMoves( T ) { const b = grid( T ); return { ...b, frame( f ) { b.m[ f % 20 ].position.y += 0.2; } }; },
	allMove( T ) { const b = grid( T ); return { ...b, frame() { for ( const o of b.m ) { o.rotation.x += 0.1; o.position.x += 0.01; } } }; },
	allMoveOwn( T ) { const b = grid( T, 20, { mat: own( T ) } ); return { ...b, frame() { for ( const o of b.m ) o.rotation.x += 0.1; } }; },
	stillOwn: T => grid( T, 20, { mat: own( T ) } ),
	cameraMoves( T ) { const b = grid( T ); return { ...b, frame( f ) { b.camera.position.x = f; b.camera.lookAt( 0, 0, 0 ); } }; },
	cameraMovesOwn( T ) { const b = grid( T, 20, { mat: own( T ) } ); return { ...b, frame( f ) { b.camera.position.x = f; b.camera.lookAt( 0, 0, 0 ); } }; },
	cameraMovesKinds( T ) { const b = grid( T, 20, { mat: two( T ) } ); return { ...b, frame( f ) { b.camera.position.x = f * 2; b.camera.lookAt( 0, 0, 0 ); } }; },
	culled( T ) { const b = grid( T ); return { ...b, frame( f ) { b.camera.rotation.y = f * 0.07; } }; }, // fewer and fewer
	culledBack( T ) { const b = grid( T, 20, { mat: own( T ) } ); return { ...b, frame( f ) { b.camera.rotation.y = f % 4 * 0.2; for ( const o of b.m ) o.position.y += 0.05; } }; },
	parents( T ) { const b = grid( T ), g = new T.Group(); b.scene.add( g ); for ( const o of b.m.slice( 0, 12 ) ) g.add( o ); return { ...b, frame( f ) { if ( f > 3 ) g.rotation.z += 0.1; } }; },
	flip( T ) { const b = grid( T ); return { ...b, frame( f ) { at( f, 5, () => { b.m[ 7 ].scale.x = - 1; } ); at( f, 8, () => { b.m[ 7 ].scale.x = 1; } ); } }; },
	flipAlone( T ) { const b = grid( T ); b.m[ 3 ].scale.y = - 1; return { ...b, frame( f ) { b.m[ 3 ].position.y += 0.1; at( f, 7, () => { b.m[ 4 ].scale.z = - 2; b.m[ 3 ].scale.y = 2; } ); } }; },
	nan( T ) { const b = grid( T ), o = b.m[ 6 ]; o.frustumCulled = false; return { ...b, frame( f ) { o.position.x = f > 4 && f < 8 ? NaN : f / 9; } }; },
	held( T, { say } ) { const b = grid( T ); let w = null; return { ...b, frame( f ) { b.m[ 2 ].position.y += 0.1; at( f, 5, () => { w = b.m[ 2 ].matrixWorld; } ); }, after() { if ( w ) say( w ); } }; },
	heldWritten( T ) { const b = grid( T ), o = b.m[ 2 ]; o.matrixAutoUpdate = o.matrixWorldAutoUpdate = false; return { ...b, frame( f ) { if ( f > 4 ) o.matrixWorld.elements[ 12 ] = f * 0.3; } }; },
	replacedMatrix( T ) { const b = grid( T ), M = new T.Matrix4().makeTranslation( 1, 1, 0 ), o = b.m[ 2 ]; return { ...b, frame( f ) { at( f, 5, () => { o.matrixAutoUpdate = o.matrixWorldAutoUpdate = false; o.matrixWorld = M; } ); if ( f > 5 ) M.elements[ 13 ] += 0.2; } }; },
	ownAccessor( T ) { const b = grid( T ), M = new T.Matrix4().makeTranslation( 1, 1, 0 ), o = b.m[ 2 ]; o.matrixAutoUpdate = o.matrixWorldAutoUpdate = false; return { ...b, frame( f ) { at( f, 5, () => { Object.defineProperty( o, 'matrixWorld', { configurable: true, get: () => M } ); } ); if ( f > 6 ) M.elements[ 13 ] += 0.2; } }; },
	movedMidList( T ) { const b = grid( T ); b.m[ 9 ].onBeforeRender = () => { b.m[ 3 ].position.y += 0.1; b.m[ 3 ].updateMatrixWorld( true ); b.m[ 15 ].position.x += 0.1; b.m[ 15 ].updateMatrixWorld( true ); }; return b; },

	// ---- the object's fields
	receiveShadow( T ) { const b = grid( T, 20, { shadow: true } ); return { ...b, frame( f ) { at( f, 5, () => { b.m[ 4 ].receiveShadow = false; } ); at( f, 8, () => { b.m[ 4 ].receiveShadow = true; } ); } }; },
	isStatic( T ) { const b = grid( T ); return { ...b, frame( f ) { at( f, 5, () => { b.m[ 4 ].static = true; } ); if ( f > 5 ) { b.m[ 4 ].position.y += 0.1; b.m[ 5 ].position.y += 0.1; } at( f, 9, () => { b.m[ 4 ].static = false; } ); } }; },
	count( T ) { const b = grid( T ); return { ...b, frame( f ) { at( f, 5, () => { b.m[ 4 ].count = 3; } ); at( f, 8, () => { b.m[ 4 ].count = 0; } ); } }; },
	visible( T ) { const b = grid( T ); return { ...b, frame( f ) { if ( f > 3 ) b.m[ f ].visible = false; if ( f > 6 ) b.m[ f - 2 ].visible = true; } }; },
	otherMaterial( T ) { const b = grid( T ), n = new T.MeshStandardMaterial( { color: 0xff0000 } ); return { ...b, frame( f ) { at( f, 5, () => { b.m[ 4 ].material = n; } ); at( f, 8, () => { b.m[ 4 ].material = b.one; } ); } }; },
	otherGeometry( T ) { const b = grid( T ), n = new T.SphereGeometry( 0.5, 6, 4 ); return { ...b, frame( f ) { at( f, 5, () => { b.m[ 4 ].geometry = n; } ); at( f, 8, () => { b.m[ 4 ].geometry = b.box; } ); } }; },
	twinGeometry( T ) { const b = grid( T ), n = b.box.clone(); return { ...b, frame( f ) { at( f, 5, () => { b.m[ 4 ].geometry = n; } ); } }; },
	renderOrder( T ) { const b = grid( T, 20, { mat: two( T ) } ); return { ...b, frame( f ) { at( f, 5, () => { b.m[ 19 ].renderOrder = - 1; } ); } }; },
	comeAndGo( T ) { const b = grid( T ), a = []; return { ...b, frame( f ) { if ( f > 3 ) { const o = new T.Mesh( b.box, b.one ); o.position.set( f - 6, 4, 0 ); b.scene.add( o ); a.push( o ); } if ( f > 5 ) b.scene.remove( b.m[ f ] ); if ( f === 9 ) for ( const o of a.splice( 0 ) ) b.scene.remove( o ); } }; },
	slotReused( T ) { const b = grid( T, 20, { mat: own( T ) } ); return { ...b, frame( f ) { if ( f > 3 ) { const o = b.m.shift(); b.scene.remove( o ); o.material.dispose(); const n = new T.Mesh( b.box, own( T )( f ) ); n.position.copy( o.position ); b.scene.add( n ); b.m.push( n ); } } }; },

	// ---- the lists
	kinds: T => grid( T, 20, { mat: two( T ), geo: ( a => i => a[ i % 2 ] )( [ new T.BoxGeometry(), new T.SphereGeometry( 0.6, 6, 4 ) ] ) } ),
	lines( T ) { const b = grid( T ), g = b.box, l = new T.LineBasicMaterial( { color: 0xff00ff } ), p = new T.PointsMaterial( { color: 0xffff00 } ); for ( let i = 0; i < 12; i ++ ) { const o = new ( [ T.Line, T.LineSegments, T.Points ][ i % 3 ] )( g, i % 3 === 2 ? p : l ); o.position.set( i - 6, 4, 0 ); b.scene.add( o ); b.m.push( o ); } return { ...b, frame() { b.m[ 22 ].position.y += 0.1; b.m[ 23 ].position.y += 0.1; } }; },
	transparent( T ) { const b = grid( T, 20, { mat: i => i % 2 ? new T.MeshStandardMaterial( { color: i * 999, transparent: true, opacity: 0.5 } ) : new T.MeshBasicMaterial( { color: 0xffffff, transparent: true, opacity: 0.3, blending: T.AdditiveBlending } ) } ); return { ...b, frame( f ) { b.camera.position.x = f * 2 - 9; b.camera.lookAt( 0, 0, 0 ); b.m[ 3 ].position.z = Math.sin( f ); } }; },
	doublePass( T ) { const x = new T.MeshStandardMaterial( { transparent: true, opacity: 0.5, side: T.DoubleSide, forceSinglePass: false } ), b = grid( T, 20, { mat: () => x } ); return { ...b, frame( f ) { b.m[ 3 ].rotation.y += 0.1; at( f, 6, () => { x.forceSinglePass = true; } ); } }; },
	becomesTransparent( T ) { const b = grid( T ); return { ...b, frame( f ) { at( f, 5, () => { b.one.transparent = true; b.one.opacity = 0.4; } ); at( f, 8, () => { b.one.transparent = false; } ); } }; },
	manyMaterials( T ) { const a = [ new T.MeshStandardMaterial( { color: 0xff0000 } ), new T.MeshStandardMaterial( { color: 0xff00 } ) ], b = grid( T, 20, { mat: () => [ a[ 0 ], a[ 1 ], a[ 0 ], a[ 0 ], a[ 1 ], a[ 1 ] ] } ); return { ...b, frame( f ) { b.m[ 3 ].rotation.y += 0.1; if ( f > 5 ) a[ 1 ].color.b += 0.1; } }; }, // one render object for three groups
	eachGroupItsOwn( T ) { const a = Array.from( { length: 6 }, ( _, i ) => new T.MeshStandardMaterial( { color: 0x222222 * i } ) ), b = grid( T, 8, { mat: () => a } ); return { ...b, frame( f ) { b.m[ 3 ].rotation.y += 0.1; if ( f > 5 ) b.m[ 2 ].position.x += 0.1; at( f, 8, () => { a[ 2 ].color.r = 1; } ); } }; },
	groupMoved( T ) { const a = Array.from( { length: 6 }, ( _, i ) => new T.MeshStandardMaterial( { color: 0x222222 * i } ) ), b = grid( T, 8, { mat: () => a } ); return { ...b, frame( f ) { at( f, 5, () => { b.box.groups[ 2 ].count = 3; } ); at( f, 7, () => { b.box.groups[ 3 ].start = 0; } ); } }; },
	customSort( T, { renderer } ) { const b = grid( T, 20, { mat: two( T ) } ); let up = 1; renderer.setOpaqueSort( ( x, y ) => up * ( x.id - y.id ) ); return { ...b, frame( f ) { at( f, 6, () => { up = - 1; } ); } }; },
	unsorted( T, { renderer } ) { const b = grid( T, 20, { mat: two( T ) } ); renderer.sortObjects = false; return { ...b, frame( f ) { b.camera.position.x = f; at( f, 7, () => { renderer.sortObjects = true; } ); } }; },
	sprites( T ) { const b = grid( T ), s = new T.SpriteMaterial( { color: 0xff00 } ); for ( let i = 0; i < 12; i ++ ) { const o = new T.Sprite( s ); o.position.set( i - 6, 4, 1 ); b.scene.add( o ); b.m.push( o ); } return { ...b, frame( f ) { b.m[ 25 ].position.y += 0.1; at( f, 6, () => { b.m[ 26 ].center.set( 0, 0 ); } ); } }; },
	instances( T ) { const b = grid( T ), i = new T.InstancedMesh( b.box, b.one, 3 ); i.setMatrixAt( 1, new T.Matrix4().makeTranslation( 0, 2, 0 ) ); b.scene.add( i ); return { ...b, frame( f ) { at( f, 5, () => { i.setMatrixAt( 2, new T.Matrix4().makeTranslation( 0, - 2, 0 ) ); i.instanceMatrix.needsUpdate = true; } ); at( f, 8, () => { i.count = 2; } ); } }; },
	instancesMore( T ) { const b = grid( T ), M = ( x, y ) => new T.Matrix4().makeTranslation( x, y, 0 ), a = Array.from( { length: 6 }, ( _, k ) => { const i = new T.InstancedMesh( b.box, b.one, 3 ); i.setMatrixAt( 1, M( k, 2 ) ); i.setColorAt( 0, new T.Color( 0xffffff ) ); b.scene.add( i ); return i; } ); return { ...b, frame( f ) { at( f, 5, () => { a[ 3 ].setMatrixAt( 2, M( 0, - 2 ) ); a[ 3 ].instanceMatrix.needsUpdate = true; } ); at( f, 7, () => { a[ 4 ].setColorAt( 1, new T.Color( 0xff0000 ) ); a[ 4 ].instanceColor.needsUpdate = true; } ); at( f, 9, () => { a[ 2 ].instanceMatrix = a[ 1 ].instanceMatrix; } ); } }; },
	batched( T ) { const b = grid( T ), x = new T.BatchedMesh( 4, 100, 200, b.one ), g = [ x.addGeometry( b.box ), x.addGeometry( new T.BoxGeometry( 2, 1, 1 ) ) ]; for ( let i = 0; i < 3; i ++ ) { const k = x.addInstance( g[ i % 2 ] ); x.setMatrixAt( k, new T.Matrix4().makeTranslation( i, 5, 0 ) ); } b.scene.add( x ); return { ...b, frame( f ) { at( f, 3, () => { x.onBeforeRender = T.Object3D.prototype.onBeforeRender; } ); at( f, 6, () => { x.setMatrixAt( 1, new T.Matrix4().makeTranslation( 1, 6, 0 ) ); } ); b.m[ 1 ].position.y += 0.1; } }; },
	morphs( T ) { const g = new T.BoxGeometry(); g.morphAttributes.position = [ new T.Float32BufferAttribute( new Float32Array( g.attributes.position.array ).map( x => x * 2 ), 3 ) ]; const b = grid( T, 20, { geo: i => i % 4 ? g : new T.BoxGeometry() } ); return { ...b, frame( f ) { b.m[ 5 ].morphTargetInfluences[ 0 ] = f / 12; } }; },

	// ---- the geometry
	drawRange( T ) { const b = grid( T ); return { ...b, frame( f ) { at( f, 5, () => { b.box.setDrawRange( 0, 12 ); } ); at( f, 8, () => { b.box.drawRange = { start: 6, count: Infinity }; } ); } }; },
	attribute( T ) { const b = grid( T ); return { ...b, frame( f ) { at( f, 5, () => { const { position: p } = b.box.attributes; p.setX( 0, 3 ); p.needsUpdate = true; } ); } }; },
	attributeReplaced( T ) { const b = grid( T ); return { ...b, frame( f ) { at( f, 5, () => { b.box.setAttribute( 'position', new T.Float32BufferAttribute( b.box.attributes.position.array.map( x => x * 1.5 ), 3 ) ); } ); } }; },
	indexReplaced( T ) { const b = grid( T ); return { ...b, frame( f ) { at( f, 5, () => { b.box.setIndex( [ 0, 1, 2, 3, 4, 5 ] ); } ); at( f, 8, () => { b.box.setIndex( null ); } ); } }; },
	indexTurned( T ) { const b = grid( T ); return { ...b, frame( f ) { at( f, 5, () => { b.box.setIndex( Array.from( b.box.index.array ).reverse() ); } ); } }; },
	dynamic( T ) { const g = new T.BoxGeometry(), p = g.attributes.position; p.setUsage( T.DynamicDrawUsage ); const b = grid( T, 20, { geo: () => g } ); return { ...b, frame( f ) { p.setX( f, 2 ); p.needsUpdate = true; } }; },
	becomesDynamic( T ) { const b = grid( T ), p = b.box.attributes.position; return { ...b, frame( f ) { at( f, 5, () => { p.usage = T.DynamicDrawUsage; } ); if ( f > 5 ) { p.setX( f, 2 ); p.needsUpdate = true; } } }; },
	becomesDynamicQuietly( T ) { const g = new T.BoxGeometry(), b = grid( T, 20, { geo: ( x => i => i === 5 ? g : x )( new T.BoxGeometry() ) } ), p = g.attributes.position, i = g.index; return { ...b, frame( f ) { b.m[ 5 ].position.y += 0.05; at( f, 5, () => { p.usage = T.DynamicDrawUsage; } ); if ( f > 5 ) p.setX( f, 2 ); at( f, 8, () => { p.usage = T.StaticDrawUsage; i.usage = T.DynamicDrawUsage; } ); if ( f > 8 ) i.setX( f, 3 ); } }; }, // three uploads such ones whenever it refreshes an object
	geometryDisposed( T ) { const b = grid( T ); return { ...b, frame( f ) { at( f, 5, () => { b.box.dispose(); } ); } }; },
	otherDisposed( T ) { const b = grid( T, 20, { geo: ( a => i => a[ i % 2 ] )( [ new T.BoxGeometry(), new T.BoxGeometry( 2, 1, 1 ) ] ) } ); return { ...b, frame( f ) { at( f, 5, () => { b.m[ 1 ].geometry.dispose(); } ); at( f, 8, () => { b.scene.remove( ...b.m.filter( ( _, i ) => i % 2 ) ); b.m[ 1 ].geometry.dispose(); } ); } }; },
	sharedAttributes( T ) { const a = new T.BoxGeometry(), c = new T.BufferGeometry(); c.setIndex( a.index ); for ( const k in a.attributes ) c.setAttribute( k, a.attributes[ k ] ); const b = grid( T, 20, { geo: i => i % 2 ? a : c } ); return { ...b, frame( f ) { at( f, 5, () => { a.dispose(); b.scene.remove( ...b.m.filter( ( _, i ) => i % 2 ) ); } ); } }; },
	wireframe( T ) { const b = grid( T ); return { ...b, frame( f ) { at( f, 5, () => { b.one.wireframe = true; } ); at( f, 8, () => { b.one.wireframe = false; } ); } }; },

	// ---- the material ( its fields one by one: fields.mjs )
	color( T ) { const b = grid( T ); return { ...b, frame( f ) { if ( f > 4 ) b.one.color.r = f / 12; } }; },
	colorOwn( T ) { const b = grid( T, 20, { mat: own( T ) } ); return { ...b, frame( f ) { if ( f > 4 ) b.m[ f ].material.color.r = f / 12; } }; },
	colorAndBack( T ) { const b = grid( T, 20, { mat: own( T ) } ); return { ...b, frame( f ) { for ( const o of b.m ) o.material.metalness = f % 2; b.m[ 1 ].position.y += 0.1; } }; },
	backWhileHidden( T ) { const b = grid( T, 20, { mat: own( T ) } ), x = b.m[ 5 ]; return { ...b, frame( f ) { at( f, 5, () => { x.visible = false; x.material.roughness = 0.9; } ); at( f, 7, () => { x.visible = true; x.material.roughness = 5 / 30; } ); } }; },
	backWhileOverridden( T ) { const b = grid( T, 20, { mat: own( T ) } ), over = new T.MeshBasicMaterial(); return { ...b, frame( f ) { at( f, 5, () => { b.scene.overrideMaterial = over; b.m[ 5 ].material.roughness = 0.9; } ); at( f, 7, () => { b.scene.overrideMaterial = null; b.m[ 5 ].material.roughness = 5 / 30; } ); } }; },
	backWhileDeclined( T ) { const b = grid( T, 20, { mat: own( T ) } ); return { ...b, frame( f ) { at( f, 5, () => { b.m[ 9 ].occlusionTest = true; b.m[ 5 ].material.roughness = 0.9; } ); at( f, 7, () => { b.m[ 9 ].occlusionTest = false; b.m[ 5 ].material.roughness = 5 / 30; } ); } }; }, // drawn by three in between, with the other value
	texture( T ) { const a = pixels( T ), x = new T.MeshStandardMaterial( { map: a } ), b = grid( T, 20, { mat: () => x } ); return { ...b, frame( f ) { at( f, 5, () => { a.image.data[ 0 ] = 99; a.needsUpdate = true; } ); at( f, 7, () => { a.offset.x = 0.5; } ); at( f, 9, () => { x.map = pixels( T, 3 ); } ); } }; },
	declinedAfterMoves( T ) { const b = grid( T, 20, { mat: own( T ) } ); return { ...b, frame( f ) { if ( f < 6 ) for ( const o of b.m ) o.position.y += 0.1; at( f, 7, () => { b.m[ 9 ].occlusionTest = true; } ); at( f, 9, () => { b.m[ 9 ].occlusionTest = false; } ); } }; }, // three's draws read the blocks, which only bundles have shown
	video( T ) { const a = pixels( T ), x = new T.MeshStandardMaterial( { map: a } ), b = grid( T, 20, { mat: () => x } ); a.isVideoTexture = true; a.update = () => {}; return { ...b, frame( f ) { if ( f > 4 ) { a.image.data[ f ] = 9; a.needsUpdate = true; } } }; },
	textureOwn( T ) { const b = grid( T, 20, { mat: i => new T.MeshStandardMaterial( { map: pixels( T, i + 1 ) } ) } ); return { ...b, frame( f ) { b.camera.position.x = f; at( f, 7, () => { b.m[ 3 ].material.map = b.m[ 4 ].material.map; } ); at( f, 9, () => { b.m[ 5 ].material.map.rotation = 1; } ); } }; },
	texturesEach( T ) { const e = pixels( T, 9, 16 ), b = grid( T, 20, { mat: i => new T.MeshStandardMaterial( { map: pixels( T, i + 1 ), roughness: i / 30 } ) } ); e.mapping = T.EquirectangularReflectionMapping; b.scene.environment = e; b.scene.environmentRotation.y = 0.5; return { ...b, frame( f ) { at( f, 8, () => { b.m[ 7 ].position.y += 0.3; } ); at( f, 10, () => { b.m[ 8 ].material.map.offset.x = 0.5; } ); } }; }, // each object's one refresh has an upload in it: nothing is learned there
	texturesLate( T ) { const b = grid( T, 20, { mat: i => new T.MeshStandardMaterial( { map: new T.Texture(), roughness: i / 30 } ) } ); return { ...b, frame( f ) { at( f, 5, () => { b.m.forEach( ( o, i ) => { o.material.map.dispose(); o.material.map = pixels( T, i + 1 ); } ); } ); at( f, 8, () => { b.m[ 7 ].position.y += 0.3; } ); at( f, 10, () => { b.m[ 8 ].material.map.offset.x = 0.5; } ); } }; },
	texturesLateStale( T ) { const b = grid( T, 20, { mat: i => new T.MeshStandardMaterial( { map: pixels( T, 30 ), roughness: i / 30 } ) } ), { m } = b, map = i => m[ i ].material.map; return { ...b, frame( f ) { at( f, 5, () => { m[ 9 ].occlusionTest = true; m.forEach( ( o, i ) => { const t = o.material.map = pixels( T, i + 1 ); t.matrixAutoUpdate = false; t.matrix.elements[ 6 ] = 0.5; } ); } ); at( f, 6, () => { map( 5 ).matrixAutoUpdate = true; map( 8 ).dispose(); map( 11 ).wrapS = T.RepeatWrapping; } ); at( f, 7, () => { m[ 9 ].occlusionTest = false; } ); at( f, 9, () => { for ( const i of [ 5, 7, 8, 11 ] ) m[ i ].position.y += 0.3; } ); } }; }, // ( the list is three's at 5 and 6 ) three leaves some blocks as they are, until the object moves
	textureTransform: Object.assign( T => { const b = grid( T, 20, { mat: i => new T.MeshStandardMaterial( { map: pixels( T, i + 1 ) } ) } ), a = b.m[ 9 ].material.map, now = [ () => { a.offset.x = 0.1; }, () => { a.offset.y = 0.2; }, () => { a.repeat.x = 2; }, () => { a.repeat.y = 3; }, () => { a.rotation = 0.4; }, () => { a.center.x = 0.5; }, () => { a.center.y = 0.3; }, () => { a.matrixAutoUpdate = false; a.matrix.elements[ 0 ] = 5; } ]; return { ...b, frame( f ) { if ( f % 4 === 0 && f > 3 ) now[ f / 4 - 1 ]?.(); } }; }, { frames: 36 } ),
	staleUntilMoved( T ) { const b = grid( T, 20, { mat: i => new T.MeshStandardMaterial( { map: pixels( T, i + 1 ) } ) } ), a = b.m[ 5 ].material.map; a.matrixAutoUpdate = false; a.matrix.elements[ 6 ] = 0.5; return { ...b, frame( f ) { at( f, 5, () => { a.matrixAutoUpdate = true; } ); at( f, 8, () => { b.m[ 5 ].position.y += 0.2; } ); } }; }, // three sees the other matrix when the object moves, not before
	textureAutoUpdate( T ) { const b = grid( T, 20, { mat: i => new T.MeshStandardMaterial( { map: pixels( T, i + 1 ) } ) } ), a = b.m[ 9 ].material.map; a.matrixAutoUpdate = false; a.matrix.elements[ 6 ] = 0.5; return { ...b, frame( f ) { at( f, 5, () => { a.offset.x = 0.3; } ); at( f, 8, () => { a.matrixAutoUpdate = true; } ); } }; },
	textureMatrix( T ) { const a = pixels( T ), x = new T.MeshStandardMaterial( { map: a } ), b = grid( T, 20, { mat: () => x } ); a.matrixAutoUpdate = false; return { ...b, frame( f ) { at( f, 5, () => { a.matrix.elements[ 6 ] = 0.5; } ); at( f, 8, () => { a.matrixAutoUpdate = true; } ); } }; },
	textureDisposed( T ) { const a = pixels( T ), x = new T.MeshStandardMaterial( { map: a } ), b = grid( T, 20, { mat: () => x } ); return { ...b, frame( f ) { at( f, 5, () => { a.dispose(); } ); } }; },
	textureResized( T ) { const a = pixels( T ), x = new T.MeshStandardMaterial( { map: a } ), b = grid( T, 20, { mat: () => x } ); return { ...b, frame( f ) { at( f, 5, () => { a.dispose(); a.image = pixels( T, 1, 8 ).image; a.needsUpdate = true; } ); } }; },
	needsUpdate( T ) { const b = grid( T ); return { ...b, frame( f ) { at( f, 5, () => { b.one.needsUpdate = true; } ); at( f, 8, () => { b.one.flatShading = true; b.one.needsUpdate = true; } ); } }; },
	materialDisposed( T ) { const b = grid( T ); return { ...b, frame( f ) { at( f, 5, () => { b.one.dispose(); } ); } }; },
	stencil( T ) { const b = grid( T, 20, { mat: two( T ) } ), m = b.m[ 1 ].material; return { ...b, frame( f ) { at( f, 5, () => { m.stencilWrite = true; m.stencilRef = 1; } ); at( f, 7, () => { m.stencilRef = 2; } ); } }; },
	stencilBegins( T, { renderer } ) { const b = grid( T, 20, { mat: i => Object.assign( own( T )( i ), { stencilRef: 1, stencilZPass: T.ReplaceStencilOp } ) } ), m = b.m[ 5 ].material, t = new T.RenderTarget( 64, 64, { stencilBuffer: true } ); renderer.setRenderTarget( t ); return { ...b, frame( f ) { at( f, 5, () => { m.stencilWrite = true; } ); at( f, 9, () => { m.stencilWrite = false; } ); } }; },
	offsetBegins( T ) { const b = grid( T, 20, { mat: i => Object.assign( own( T )( i ), { polygonOffsetFactor: 2, polygonOffsetUnits: 3 } ) } ), m = b.m[ 5 ].material; return { ...b, frame( f ) { at( f, 5, () => { m.polygonOffset = true; } ); at( f, 9, () => { m.polygonOffset = false; } ); } }; },
	stencilTarget( T, { renderer } ) { const b = grid( T, 20, { mat: two( T ) } ), m = b.m[ 1 ].material, t = new T.RenderTarget( 64, 64, { stencilBuffer: true } ); m.stencilRef = 1; m.stencilZPass = T.ReplaceStencilOp; renderer.setRenderTarget( t ); return { ...b, frame( f ) { at( f, 5, () => { m.stencilWrite = true; } ); at( f, 7, () => { m.stencilRef = 2; } ); at( f, 9, () => { m.stencilWrite = false; } ); } }; },
	coverage( T, { renderer } ) { const b = grid( T, 20, { mat: two( T ) } ), m = b.m[ 1 ].material, t = new T.RenderTarget( 64, 64, { samples: 4 } ); renderer.setRenderTarget( t ); return { ...b, frame( f ) { at( f, 5, () => { m.alphaToCoverage = true; } ); at( f, 8, () => { m.alphaToCoverage = false; } ); } }; },
	customBlending( T ) { const m = new T.MeshStandardMaterial( { transparent: true, blending: T.CustomBlending } ), b = grid( T, 20, { mat: i => i % 3 ? m : new T.MeshStandardMaterial( { transparent: true } ) } ); m.blendSrc = T.ConstantColorFactor; m.blendColor.setRGB( 1, 0, 0 ); return { ...b, frame( f ) { at( f, 6, () => { m.blendColor.setRGB( 0, 1, 0 ); } ); } }; },
	nodes( T ) { const { uniform, vec4 } = T.TSL, u = uniform( 1 ), n = new T.MeshStandardNodeMaterial(); n.colorNode = vec4( u ); const b = grid( T, 20, { mat: i => i % 2 ? n : new T.MeshStandardMaterial() } ); return { ...b, frame( f ) { u.value = f / 12; } }; },
	nodeAdded( T ) { const { color } = T.TSL, b = grid( T, 20, { mat: i => new T.MeshStandardNodeMaterial( { roughness: i / 30 } ) } ); return { ...b, frame( f ) { at( f, 6, () => { const { material: x } = b.m[ 5 ]; x.colorNode = color( 0xff0000 ); x.needsUpdate = true; } ); } }; },
	nodesPerObject( T ) { const { uniform } = T.TSL, n = new T.MeshStandardNodeMaterial(), u = uniform( 1 ).onObjectUpdate( ( { object } ) => object.userData.v ), b = grid( T, 20, { mat: () => n } ); n.roughnessNode = u; for ( const o of b.m ) o.userData.v = 0.5; return { ...b, frame( f ) { b.m[ f ].userData.v = 0.9; } }; },
	sharedTexture( T ) { const { texture, renderGroup } = T.TSL, t = [ pixels( T ), pixels( T, 5, 8 ) ], x = texture( t[ 0 ] ).setGroup( renderGroup ), n = new T.MeshBasicNodeMaterial(); n.colorNode = x; const b = grid( T, 20, { mat: () => n } ); return { ...b, frame( f ) { at( f, 5, () => { x.value = t[ 1 ]; } ); at( f, 8, () => { t[ 1 ].dispose(); t[ 1 ].image = { data: new Uint8Array( 64 ).fill( 7 ), width: 4, height: 4 }; t[ 1 ].needsUpdate = true; } ); } }; }, // in a bind group of the render
	getter( T ) { const b = grid( T ); let v = 0.5; Object.defineProperty( b.one, 'roughness', { get: () => v, set() {} } ); return { ...b, frame( f ) { at( f, 6, () => { v = 0.9; } ); } }; },

	// ---- the scene
	light( T ) { const b = grid( T ); return { ...b, frame( f ) { at( f, 5, () => { b.light.intensity = 5; } ); at( f, 6, () => { b.light.position.x = - 9; } ); } }; },
	lightAdded( T ) { const b = grid( T ), p = new T.PointLight( 0xff0000, 50 ); p.position.set( 0, 0, 4 ); return { ...b, frame( f ) { at( f, 5, () => { b.scene.add( p ); } ); at( f, 8, () => { b.scene.remove( p ); } ); } }; },
	castShadow( T ) { const b = grid( T, 20, { shadow: true } ); b.light.castShadow = false; return { ...b, frame( f ) { at( f, 5, () => { b.light.castShadow = true; } ); at( f, 9, () => { b.light.castShadow = false; } ); } }; },
	shadows( T ) { const b = grid( T, 20, { shadow: true } ); return { ...b, frame() { b.m[ 3 ].position.z += 0.2; } }; },
	shadowSize( T ) { const b = grid( T, 20, { shadow: true } ); return { ...b, frame( f ) { at( f, 5, () => { b.light.shadow.mapSize.set( 32, 128 ); b.light.shadow.map?.setSize( 32, 128 ); } ); } }; },
	spotMap( T ) { const b = grid( T ), s = new T.SpotLight( 0xffffff, 100 ), a = pixels( T ); s.position.set( 0, 0, 9 ); s.map = a; s.castShadow = true; s.shadow.mapSize.set( 32, 32 ); b.scene.add( s ); return { ...b, frame( f ) { at( f, 5, () => { a.image.data[ 3 ] = 1; a.needsUpdate = true; } ); at( f, 8, () => { s.map = pixels( T, 5 ); } ); } }; },
	spotMapOwn( T ) { const b = grid( T, 20, { mat: own( T ) } ), s = new T.SpotLight( 0xffffff, 100 ), a = pixels( T ); s.position.set( 0, 0, 9 ); s.map = a; s.castShadow = true; s.shadow.mapSize.set( 32, 32 ); b.scene.add( s ); return { ...b, frame( f ) { at( f, 5, () => { a.image.data[ 3 ] = 1; a.needsUpdate = true; } ); at( f, 7, () => { s.map = pixels( T, 5 ); } ); at( f, 9, () => { s.shadow.mapSize.set( 64, 64 ); } ); } }; },
	fog( T ) { const b = grid( T ); return { ...b, frame( f ) { at( f, 4, () => { b.scene.fog = new T.Fog( 0x8899aa, 1, 40 ); } ); at( f, 7, () => { b.scene.fog.far = 20; } ); at( f, 10, () => { b.scene.fog = null; } ); } }; },
	environment( T ) { const b = grid( T, 6 ), t = pixels( T, 1, 16 ); t.mapping = T.EquirectangularReflectionMapping; return { ...b, frame( f ) { at( f, 3, () => { b.scene.environment = t; } ); at( f, 7, () => { b.scene.environmentIntensity = 0.5; } ); at( f, 8, () => { b.scene.environmentRotation.y = 1; } ); at( f, 10, () => { b.scene.environment = null; } ); } }; },
	environmentOwn( T ) { const b = grid( T, 20, { mat: own( T ) } ), t = pixels( T, 1, 16 ), u = pixels( T, 9, 16 ); t.mapping = u.mapping = T.EquirectangularReflectionMapping; b.scene.environment = t; return { ...b, frame( f ) { at( f, 5, () => { b.scene.environment = u; } ); at( f, 8, () => { u.image.data.fill( 99 ); u.needsUpdate = true; } ); at( f, 10, () => { b.scene.environmentIntensity = 0.5; } ); } }; },
	environmentTurns( T ) { const b = grid( T, 20, { mat: own( T ) } ), t = pixels( T, 1, 16 ); t.mapping = T.EquirectangularReflectionMapping; b.scene.environment = t; return { ...b, frame( f ) { at( f, 5, () => { b.scene.environmentRotation.y = 1; } ); at( f, 7, () => { b.scene.environmentRotation.order = 'ZYX'; } ); at( f, 9, () => { b.m[ 5 ].material.envMapIntensity = 3; } ); } }; },
	envMapBegins( T ) { const b = grid( T, 20, { mat: own( T ) } ), u = pixels( T, 9, 16 ), x = b.m[ 5 ].material; u.mapping = T.EquirectangularReflectionMapping; return { ...b, frame( f ) { at( f, 5, () => { x.envMap = u; } ); at( f, 9, () => { x.envMap = null; } ); } }; },
	envMaps( T ) { const t = [ 1, 9 ].map( v => Object.assign( pixels( T, v, 16 ), { mapping: T.EquirectangularReflectionMapping } ) ), b = grid( T, 20, { mat: i => Object.assign( own( T )( i ), { envMap: t[ 0 ] } ) } ), x = b.m[ 5 ].material; return { ...b, frame( f ) { at( f, 5, () => { x.envMapIntensity = 3; } ); at( f, 7, () => { x.envMap = t[ 1 ]; } ); at( f, 9, () => { x.envMapRotation.y = 1; } ); } }; },
	envMapsPhong( T ) { const c = v => { const x = new T.CubeTexture( Array.from( { length: 6 }, ( _, i ) => ( { width: 4, height: 4, data: new Uint8Array( 64 ).fill( i * v ) } ) ) ); x.needsUpdate = true; x.mapping = T.CubeRefractionMapping; return x; }, t = [ c( 20 ), c( 40 ) ], b = grid( T, 20, { mat: i => new T.MeshPhongMaterial( { color: i * 9999, envMap: t[ 0 ], reflectivity: 0.5 } ) } ), x = b.m[ 5 ].material; return { ...b, frame( f ) { at( f, 4, () => { x.reflectivity = 0.9; } ); at( f, 6, () => { x.envMap = t[ 1 ]; } ); at( f, 9, () => { x.refractionRatio = 0.3; } ); at( f, 11, () => { x.envMapRotation.y = 1; } ); } }; },
	background( T ) { const b = grid( T ); return { ...b, frame( f ) { at( f, 5, () => { b.scene.background = new T.Color( 0xff0000 ); } ); } }; },
	override( T ) { const b = grid( T ); return { ...b, frame( f ) { at( f, 5, () => { b.scene.overrideMaterial = new T.MeshBasicMaterial( { color: 0xff } ); } ); at( f, 8, () => { b.scene.overrideMaterial = null; } ); } }; },
	clipping( T, { renderer } ) { const b = grid( T ), p = new T.Plane( new T.Vector3( 0, 1, 0 ), 0 ); return { ...b, frame( f ) { at( f, 5, () => { renderer.clippingPlanes = [ p ]; } ); at( f, 7, () => { p.constant = 1; } ); at( f, 9, () => { renderer.clippingPlanes = []; } ); } }; },
	clippingGroup( T ) { const b = grid( T ), g = new T.ClippingGroup(); g.clippingPlanes = [ new T.Plane( new T.Vector3( 0, 1, 0 ), 0 ) ]; b.scene.add( g ); g.add( ...b.m.slice( 0, 10 ) ); return { ...b, frame( f ) { at( f, 5, () => { g.clippingPlanes[ 0 ].constant = 2; } ); at( f, 7, () => { g.clippingPlanes.push( new T.Plane( new T.Vector3( 1, 0, 0 ), 0 ) ); } ); at( f, 9, () => { g.enabled = false; } ); } }; },

	// ---- the renderer
	clippingMoved( T ) { const b = grid( T, 20, { mat: own( T ) } ), g = [ 0, 1, 2 ].map( i => { const x = new T.ClippingGroup(); x.clippingPlanes = [ new T.Plane( new T.Vector3( 0, 1, 0 ), i ) ]; b.scene.add( x ); return x; } ); b.m.forEach( ( o, i ) => g[ i % 2 ].add( o ) ); return { ...b, frame( f ) { at( f, 5, () => { g[ 2 ].add( b.m[ 5 ] ); } ); at( f, 8, () => { g[ 0 ].add( b.m[ 5 ] ); } ); } }; },
	clippingGrows( T ) { const b = grid( T, 20, { mat: own( T ) } ), g = new T.ClippingGroup(); g.clippingPlanes = [ new T.Plane( new T.Vector3( 0, 1, 0 ), 0 ) ]; b.scene.add( g ); g.add( b.m[ 5 ], b.m[ 12 ] ); return { ...b, frame( f ) { at( f, 5, () => { g.clippingPlanes.push( new T.Plane( new T.Vector3( 1, 0, 0 ), 0 ) ); } ); at( f, 8, () => { g.clipIntersection = true; } ); } }; },
	toneMapping( T, { renderer } ) { const b = grid( T ); return { ...b, frame( f ) { at( f, 5, () => { renderer.toneMapping = T.ACESFilmicToneMapping; } ); at( f, 8, () => { renderer.toneMappingExposure = 2; } ); } }; },
	resized( T, { renderer } ) { const b = grid( T ); return { ...b, frame( f ) { at( f, 5, () => { renderer.setSize( 200, 100, false ); } ); } }; },
	targets( T, { renderer } ) { const b = grid( T ), t = [ null, new T.RenderTarget( 32, 32 ), new T.RenderTarget( 64, 64, { type: T.HalfFloatType, samples: 4 } ) ]; return { ...b, frame( f ) { renderer.setRenderTarget( f < 6 ? t[ 0 ] : t[ f % 3 ] ); } }; },
	targetResized( T, { renderer } ) { const b = grid( T ), t = new T.RenderTarget( 32, 32 ); renderer.setRenderTarget( t ); return { ...b, frame( f ) { at( f, 5, () => { t.setSize( 64, 32 ); } ); at( f, 8, () => { t.dispose(); } ); } }; },
	viewport( T, { renderer } ) { const b = grid( T ); return { ...b, frame( f ) { renderer.setViewport( f, 0, 100, 100 ); renderer.setScissorTest( f > 6 ); renderer.setScissor( 0, 0, 50 + f, 50 ); } }; },
	twoCameras( T, { renderer } ) { const b = grid( T ), c = b.camera.clone(), t = new T.RenderTarget( 32, 32 ); c.position.x = 5; c.lookAt( 0, 0, 0 ); b.scene.add( c ); return { ...b, frame( f ) { b.m[ 1 ].position.y += 0.1; renderer.setRenderTarget( t ); renderer.render( b.scene, c ); renderer.setRenderTarget( null ); if ( f > 6 ) b.m[ 2 ].position.y += 0.1; } }; },
	sameTargetTwice( T, { renderer } ) { const b = grid( T ), c = b.camera.clone(); c.position.x = 5; c.lookAt( 0, 0, 0 ); return { ...b, frame() { b.m[ 1 ].position.y += 0.1; renderer.autoClear = true; renderer.render( b.scene, c ); b.m[ 2 ].position.y += 0.1; renderer.autoClear = false; } }; },
	twoScenes( T, { renderer } ) { const a = grid( T ), b = grid( T, 20, { mat: own( T ) } ), t = new T.RenderTarget( 32, 32 ); return { ...a, frame() { b.m[ 2 ].position.y += 0.1; renderer.setRenderTarget( t ); renderer.render( b.scene, b.camera ); renderer.setRenderTarget( null ); } }; },
	otherScene( T ) { const a = grid( T ), b = grid( T, 20, { mat: own( T ) } ); let now = a; return { get scene() { return now.scene; }, get camera() { return now.camera; }, frame( f ) { now = f % 5 > 2 ? b : a; now.m[ 1 ].position.y += 0.1; } }; },
	nested( T, { renderer } ) { const a = grid( T ), b = grid( T, 20, { mat: own( T ) } ), t = new T.RenderTarget( 32, 32 ); a.m[ 7 ].onBeforeRender = () => { const was = renderer.getRenderTarget(); renderer.setRenderTarget( t ); renderer.render( b.scene, b.camera ); renderer.setRenderTarget( was ); }; return { ...a, frame() { b.m[ 2 ].position.y += 0.1; a.m[ 9 ].position.y += 0.1; } }; },
	nestedSame( T, { renderer } ) { const a = grid( T ), t = new T.RenderTarget( 32, 32 ), c = a.camera.clone(); c.position.y = 3; let d = 0; a.m[ 7 ].onBeforeRender = () => { if ( d ) return; d = 1; const was = renderer.getRenderTarget(); renderer.setRenderTarget( t ); renderer.render( a.scene, c ); renderer.setRenderTarget( was ); d = 0; }; return { ...a, frame() { a.m[ 9 ].position.y += 0.1; } }; },
	viewportCopy( T ) { const { viewportSharedTexture } = T.TSL, n = new T.MeshBasicNodeMaterial( { transparent: true } ), y = new T.MeshStandardMaterial( { transparent: true, opacity: 0.5 } ); n.colorNode = viewportSharedTexture(); const b = grid( T, 24, { mat: i => i === 11 || i === 12 ? n : y } ); return { ...b, frame( f ) { b.m[ 1 ].position.y += 0.1; } }; }, // the picture so far, in the middle of a list
	transmission( T ) { const x = new T.MeshPhysicalMaterial( { transmission: 1, roughness: 0.2 } ), y = new T.MeshStandardMaterial(), b = grid( T, 24, { mat: i => i % 5 ? y : x } ); return { ...b, frame( f ) { b.m[ 1 ].position.y += 0.1; } }; },
	bundleGroup( T ) { const b = grid( T ), g = new T.BundleGroup(); b.scene.add( g ); g.add( ...b.m.slice( 0, 6 ) ); return { ...b, frame( f ) { b.m[ 9 ].position.y += 0.1; at( f, 6, () => { g.needsUpdate = true; } ); } }; },
	occlusion( T ) { const b = grid( T ); return { ...b, frame( f ) { at( f, 5, () => { b.m[ 3 ].occlusionTest = true; } ); at( f, 8, () => { b.m[ 3 ].occlusionTest = false; } ); } }; },
	info( T, { renderer, say } ) { const b = grid( T, 20, { mat: two( T ) } ), { render: r } = renderer.info; for ( let i = 0; i < 9; i ++ ) { const o = new ( [ T.Line, T.LineSegments, T.Points ][ i % 3 ] )( b.box, i % 3 === 2 ? new T.PointsMaterial() : new T.LineBasicMaterial() ); o.position.x = i - 4; b.scene.add( o ); } b.scene.onAfterRender = () => say( r.drawCalls, r.triangles, r.lines, r.points ); return b; },

	// ---- code of the user's in the list
	callbacks( T, { say } ) { const b = grid( T ); for ( const i of [ 3, 11 ] ) { b.m[ i ].onBeforeRender = () => say( 'before', i ); b.m[ i ].onAfterRender = () => say( 'after', i ); } return { ...b, frame() { b.m[ 12 ].position.y += 0.1; } }; },
	callbackLooks( T, { say } ) { const b = grid( T ); b.m[ 10 ].onBeforeRender = () => say( Array.from( T.TSL.modelNormalMatrix.value.elements, x => +x.toFixed( 3 ) + 0 ) ); return { ...b, frame( f ) { for ( const o of b.m ) o.rotation.x += 0.1 + o.id % 11 / 50; } }; }, // three's node shows the object drawn last
	callbackLater( T, { say } ) { const b = grid( T ); return { ...b, frame( f ) { at( f, 5, () => { b.m[ 4 ].onBeforeRender = () => say( 'before' ); } ); at( f, 7, () => { b.m[ 5 ].onAfterRender = () => say( 'after' ); } ); at( f, 9, () => { delete b.m[ 4 ].onBeforeRender; } ); } }; },
	callbackWrites( T ) { const b = grid( T, 20, { mat: own( T ) } ); let f = 0; b.m[ 10 ].onBeforeRender = () => { for ( const o of b.m ) o.material.roughness = f / 12; if ( f > 6 ) b.box.setDrawRange( 0, 6 + f ); }; b.m[ 15 ].onAfterRender = () => { b.scene.environmentIntensity = f; b.box.setDrawRange( 0, 36 ); }; return { ...b, frame( n ) { f = n; } }; },
	callbackShared( T ) { const b = grid( T, 20, { mat: two( T ) } ); let f = 0; b.scene.fog = new T.Fog( 0xff00ff, 1, 40 ); b.m[ 10 ].onBeforeRender = () => { b.light.intensity = f; b.scene.fog.far = 20 + f; b.camera.far = 90 + f; b.camera.updateProjectionMatrix(); }; return { ...b, frame( n ) { f = n; for ( let i = 0; i < 20; i += n % 3 + 1 ) b.m[ i ].position.y += 0.05; } }; },
	callbackShared2( T ) { const b = grid( T, 20, { shadow: true } ); let f = 0; b.m[ 10 ].onBeforeRender = () => { b.ambient.intensity = f; b.light.position.x = f; b.light.updateMatrixWorld(); }; return { ...b, frame( n ) { f = n; b.m[ n ].position.y += 0.05; b.m[ 19 - n ].position.y += 0.05; } }; },
	callbackSwitches( T ) { const b = grid( T, 20, { mat: two( T ) } ); b.m[ 10 ].onBeforeRender = () => { b.m[ 1 ].material.side = T.DoubleSide; }; b.m[ 10 ].onAfterRender = () => { b.m[ 1 ].material.side = T.FrontSide; }; return b; },
	callbackThrows( T ) { const b = grid( T ); let f = 0; b.m[ 9 ].onBeforeRender = () => { if ( f === 6 ) throw new Error( 'mine' ); }; return { ...b, frame( n ) { f = n; b.m[ 2 ].position.y += 0.1; } }; },
	callbackRemoves( T ) { const b = grid( T ); let f = 0; b.m[ 9 ].onBeforeRender = () => { if ( f === 6 ) b.box.dispose(); }; return { ...b, frame( n ) { f = n; } }; },
	sceneCallback( T ) { const b = grid( T ); b.scene.onBeforeRender = () => { b.m[ 3 ].position.y += 0.1; b.one.color.g *= 0.9; }; return b; },

	// ---- the uniform block in user hands
	blockRead( T, { renderer, say } ) { const b = grid( T, 20, { mat: own( T ) } ), s = blocks( renderer ); return { ...b, frame( f ) { for ( const o of b.m ) o.position.y += 0.1; if ( f > 4 ) b.m[ 3 ].material.color.g = f / 12; }, after( f ) { if ( f > 3 ) for ( const i of [ 3, 6 ] ) say( Array.from( s.get( b.m[ i ] )[ f % 2 ? 'values' : 'buffer' ], x => Math.fround( x ) ) ); } }; },
	blockReadOnce( T, { renderer, say } ) { const b = grid( T ), s = blocks( renderer ); return { ...b, frame() { for ( const o of b.m ) o.position.y += 0.1; }, after( f ) { if ( f === 5 || f === 9 || f === 10 ) say( Array.from( s.get( b.m[ 3 ] ).buffer ) ); } }; },
	blockAsked( T, { renderer, say } ) { const b = grid( T ), s = blocks( renderer ); return { ...b, frame() { b.m[ 3 ].position.y += 0.1; }, after( f ) { if ( f === 5 ) say( renderer.backend.get( s.get( b.m[ 3 ] ) ).buffer.size ); } }; },
	volumeSteps( T ) { const b = grid( T, 24, { mat: i => { const m = new T.VolumeNodeMaterial( { steps: 9 } ); m.scatteringNode = T.TSL.float( 0.5 ); return m; } } ); return { ...b, frame( f ) { if ( f === 7 ) b.m[ 3 ].material.steps = 4; if ( f === 9 ) b.m.forEach( o => { o.material.steps = 6; } ); } }; }, // read by three's own node, at every object
	blockWritten( T, { renderer } ) { const b = grid( T ), s = blocks( renderer ); return { ...b, after( f ) { if ( f > 4 && f < 8 ) renderer.backend.device.queue.writeBuffer( renderer.backend.get( s.get( b.m[ 3 ] ) ).buffer, 0, new Float32Array( [ 9, 9, 9, f ] ) ); } }; },
	blockAskedAfter( T, { renderer } ) { const b = grid( T ), s = blocks( renderer ); let f = 0; b.m[ 17 ].onBeforeRender = () => { if ( f === 7 ) renderer.backend.device.queue.writeBuffer( renderer.backend.get( s.get( b.m[ 3 ] ) ).buffer, 0, new Float32Array( [ 9, 9, 9, f ] ) ); }; return { ...b, frame( n ) { f = n; } }; }, // of an object whose draw is in the pass
	blockAskedInside( T, { renderer } ) { const b = grid( T ), s = blocks( renderer ); let f = 0; b.m[ 9 ].onBeforeRender = () => { if ( f === 7 ) renderer.backend.device.queue.writeBuffer( renderer.backend.get( s.get( b.m[ 19 ] ) ).buffer, 0, new Float32Array( [ 9, 9, 9, f ] ) ); }; return { ...b, frame( n ) { f = n; } }; },

};

// ---- any of this, by chance ------------------------------------------------------------------------

export const program = ( seed, loud = false ) => {

	const start = ( seed * 2654435761 + 9 ) >>> 0 || 1; let s = start;
	const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }, int = n => Math.floor( rnd() * n ), one = a => a[ int( a.length ) ], chance = p => rnd() < p;

	return ( T, { renderer, say } ) => {

		s = start;
		const tex = [ pixels( T ), pixels( T, 3 ), pixels( T, 5, 8 ) ], kinds = [ T.MeshStandardMaterial, T.MeshLambertMaterial, T.MeshBasicMaterial, T.MeshPhongMaterial, T.MeshPhysicalMaterial ];
		const make = () => new ( one( kinds ) )( { color: int( 0xffffff ), map: chance( 0.3 ) ? one( tex ) : null, transparent: chance( 0.2 ), side: chance( 0.2 ) ? int( 3 ) : 0 } );
		const geos = [ new T.BoxGeometry(), new T.SphereGeometry( 0.6, 6, 4 ), new T.BoxGeometry( 1, 2, 0.5 ) ], g0 = chance( 0.5 ) ? () => geos[ 0 ] : () => one( geos );
		const mats = Array.from( { length: one( [ 1, 2, 5, 24 ] ) }, make ), b = grid( T, 12 + int( 24 ), { shadow: chance( 0.2 ), geo: g0, mat: () => one( mats ) } ), { m, scene, camera } = b;
		const extra = []; for ( let i = chance( 0.3 ) ? int( 12 ) : 0; i > 0; i -- ) { const o = one( [ () => new T.Line( geos[ 0 ], new T.LineBasicMaterial() ), () => new T.Points( geos[ 1 ], new T.PointsMaterial() ), () => new T.Sprite( new T.SpriteMaterial() ), () => new T.InstancedMesh( geos[ 0 ], mats[ 0 ], 2 ), () => new T.Mesh( geos[ 0 ], Array.from( { length: 6 }, () => one( mats ) ) ) ] )(); o.position.set( rnd() * 8 - 4, rnd() * 6 - 3, rnd() ); scene.add( o ); extra.push( o ); }
		const all = [ ...m, ...extra ], point = new T.PointLight( 0xff8800, 30 ), rts = [ null, new T.RenderTarget( 32, 32 ), new T.RenderTarget( 64, 32, { type: T.HalfFloatType } ) ]; let depth = 0;
		const busy = one( [ 0.05, 0.2, 0.6 ] ), moving = one( [ 0, 0.05, 0.5, 1 ] ), turning = chance( 0.4 );

		const act = () => {

			const o = one( all ), x = one( m ), a = one( mats ), g = one( geos ), t = one( tex ), v = rnd(), k = int( 38 ), rt = one( rts ), i = int( 3 ), other = one( mats );
			return () => {

				if ( k < 3 ) o.position.setComponent( i, v * 6 - 3 );
				else if ( k === 3 ) o.scale.setComponent( i, v < 0.5 ? - 1 : 1 );
				else if ( k === 4 ) o.visible = ! o.visible;
				else if ( k === 5 ) x.material = other;
				else if ( k === 6 ) x.geometry = g;
				else if ( k === 7 ) { if ( a.color ) a.color.r = v; }
				else if ( k === 8 ) a.opacity = v;
				else if ( k === 9 ) { if ( a.roughness !== undefined ) a.roughness = v < 0.5 ? 0 : 1; }
				else if ( k === 10 ) a.side = i;
				else if ( k === 11 ) a.transparent = ! a.transparent;
				else if ( k === 12 ) a.depthWrite = ! a.depthWrite;
				else if ( k === 13 ) a.needsUpdate = true;
				else if ( k === 14 ) a.map = v < 0.3 ? null : t;
				else if ( k === 15 ) { t.offset.x = v; }
				else if ( k === 16 ) { t.image.data[ i ] = v * 255; t.needsUpdate = true; }
				else if ( k === 17 ) t.dispose();
				else if ( k === 18 ) g.setDrawRange( v < 0.5 ? 0 : 6, v < 0.3 ? 12 : Infinity );
				else if ( k === 19 ) { const { position: p } = g.attributes; p.setX( i, v ); p.needsUpdate = true; }
				else if ( k === 20 ) g.dispose();
				else if ( k === 21 ) a.dispose();
				else if ( k === 22 ) x.receiveShadow = ! x.receiveShadow;
				else if ( k === 23 ) b.light.intensity = v * 3;
				else if ( k === 24 ) { if ( point.parent ) scene.remove( point ); else scene.add( point ); }
				else if ( k === 25 ) scene.fog = scene.fog ? null : new T.Fog( 0xff00ff, 1, 30 );
				else if ( k === 26 ) void o.matrixWorld.elements[ 0 ];
				else if ( k === 27 ) { o.updateMatrixWorld( true ); }
				else if ( k === 28 ) { if ( depth === 0 ) renderer.setRenderTarget( rt ); }
				else if ( k === 29 ) o.renderOrder = i;
				else if ( k === 30 ) a.wireframe = ! a.wireframe;
				else if ( k === 31 ) x.count = i;
				else if ( k === 32 ) { if ( o.parent === scene ) scene.remove( o ); else scene.add( o ); }
				else if ( k === 33 ) x.static = ! x.static;
				else if ( k === 34 ) { if ( v < 0.5 ) o.onBeforeRender = () => say( 'b', i ); else delete o.onBeforeRender; }
				else if ( k === 35 ) scene.overrideMaterial = scene.overrideMaterial || v < 0.5 ? null : mats[ 0 ];
				else if ( k === 36 ) { const q = x.geometry.groups[ 0 ]; if ( q ) q.count = 3 * i; }
				else if ( depth < 1 ) { depth ++; const was = renderer.getRenderTarget(); renderer.setRenderTarget( rts[ 1 + i % 2 ] ); try { renderer.render( scene, camera ); } finally { renderer.setRenderTarget( was ); depth --; } }

			};

		};

		for ( let i = loud ? 2 + int( 4 ) : chance( 0.4 ) ? 1 + int( 2 ) : 0; i > 0; i -- ) { const f = act(), when = loud ? 3 + int( FRAMES - 3 ) : chance( 0.3 ) ? - 1 : int( FRAMES * 20 ); let n = 0; one( m )[ chance( 0.7 ) ? 'onBeforeRender' : 'onAfterRender' ] = () => { if ( depth === 0 && ( when < 0 || n ++ === when ) ) f(); }; }

		return { scene, camera, frame( f ) {

			if ( moving > 0 ) for ( const o of all ) if ( rnd() < moving ) { o.position.y += rnd() * 0.2 - 0.1; o.rotation.x += 0.1; }
			if ( turning ) { camera.position.x = f; camera.lookAt( 0, 0, 0 ); }
			if ( f > 2 && rnd() < busy ) for ( let i = 1 + int( 3 ); i > 0; i -- ) act()();

		} };

	};

};

// Random programs that were once different: a disposed texture that still objects keep, when a chunk is recorded ( the first ) and when a key is made ( the second, with --rests ).
Object.assign( cases, { textureGoneRecord: program( 2001355 ), textureGoneKey: program( 2101184 ) } );

// A callback in the middle of a list changes what later objects have: a map ( three compares a material once in each render ), a geometry ( three draws the object's, not the list's ), the override material.
Object.assign( cases, { callbackMap: program( 3100369 ), callbackGeometry: program( 3102234 ), callbackOverride: program( 3102422 ), callbackMoved: program( 4300014, true ), callbackVersions: program( 4300065, true ), callbackAttribute: program( 5100273, true ), callbackAttributeWire: program( 5000194, true ) } );

// The geometry and the material of an object change in one frame: three refreshes it for the one, and in the next frame for the other. A callback that runs in the shadow map, which is drawn in the middle of the list.
Object.assign( cases, { geometryAfterMaterial: program( 5003379, true ), callbackInShadow: program( 5003709, true ) } );

// A callback changes a material, a geometry or an attribute while the list is being drawn. Whether that shows in this frame already or in the next is not as in stock ( 3rs/TEST-DEVIATIONS.md );
// the passes of these frames are not compared, all after them are
export const late = { callbackMap: [ 10 ], callbackMoved: [ 11 ], callbackAttribute: [ 4 ], callbackAttributeWire: [ 11 ] };
for ( const name in late ) cases[ name ].frames = 18;
