// Cases and random programs for objects that are drawn together ( 3rs/WEBGPU-SEAM.md, "Batches" ): each thing an application may do to one object, one material or the
// whole scene, done to a scene whose objects are drawn by the kernel's plan since the second frame. `batchFloor`: how many must have been drawn without JavaScript of their own.
const random = seed => () => ( seed = ( Math.imul( seed, 1664525 ) + 1013904223 ) >>> 0 ) / 4294967296;

// `late`: frames in which a callback changes a material while the list is being drawn. What of it shows in that frame already may differ from stock; from the next one on all is the same

// n meshes, side by side in the order of their distance; `geos` geometries in turn, `gap` between them ( under 1 they touch )
function many( T, { n = 24, own = false, geos = 1, gap = 2, maps = false, shadows = false, kind = 'MeshStandardMaterial', depth = 0.05 } = {} ) {

	const scene = new T.Scene(), camera = new T.PerspectiveCamera( 60, 16 / 9, 0.5, 200 ), sun = new T.DirectionalLight( 0xffffff, 2 );
	camera.position.z = 14; sun.position.set( 3, 5, 9 ); scene.add( new T.AmbientLight( 0xffffff, 0.3 ), sun );
	if ( shadows ) { sun.castShadow = true; sun.shadow.mapSize.set( 64, 64 ); }
	const G = [ new T.BoxGeometry(), new T.SphereGeometry( 0.5, 6, 5 ), new T.CylinderGeometry( 0.3, 0.5, 1, 5 ) ].slice( 0, geos );
	let made = 0; const map = () => { const t = new T.DataTexture( new Uint8Array( 16 ).fill( 200 - 20 * made ++ ), 2, 2 ); t.needsUpdate = true; return t; }, tex = maps ? map() : null;
	const mat = i => new T[ kind ]( { color: own ? 0x123456 * ( i + 1 ) & 0xffffff : 0x3080c0, ...( maps ? { map: tex } : {} ) } ), shared = mat( 0 ), m = [];
	for ( let i = 0; i < n; i ++ ) { const o = new T.Mesh( G[ i % geos ], own ? mat( i ) : shared ); o.position.set( ( i % 6 - 2.5 ) * gap, ( Math.floor( i / 6 ) - 1.5 ) * gap, - i * depth ); if ( shadows ) o.castShadow = o.receiveShadow = true; m.push( o ); scene.add( o ); }
	return { scene, camera, sun, G, m, mat, map, tex, shared };

}

const at = ( options, change, more = {} ) => ( T, { renderer, say } ) => { const w = many( T, options ), c = { ...w, T, renderer, say }; more.first?.( c ); return { scene: w.scene, camera: w.camera, late: more.late, frame( f ) { more.each?.( c, f ); if ( f === 3 ) change?.( c ); if ( f === 4 ) more.then?.( c ); if ( f === 5 ) more.last?.( c ); }, after( f ) { more.after?.( c, f ); } }; };
// ( `parent`, `layers`, `geometry` and others are accessors in this tree anyway: 3rs/TEST-DEVIATIONS.md )
const mine = keys => [ ...keys ].filter( k => /^(count|on.*Render|occlusionTest|static)$/.test( k ) ).join();
const move = ( { m }, f ) => { for ( const o of m ) o.position.y += 0.02 * ( f + 1 ), o.rotation.z += 0.1; };
const moving = { each: move };

// the scene is drawn into a target first, with one material for all: depth, normals, an outline's mask. `over( T )` makes it
const first = ( c, over ) => { const { renderer, scene, camera, T } = c; c.rt ??= new T.RenderTarget( 64, 64 ); c.over ??= over( T ); scene.overrideMaterial = c.over; renderer.setRenderTarget( c.rt ); renderer.render( scene, camera ); renderer.setRenderTarget( null ); scene.overrideMaterial = null; };
const pass = ( options, change, more = {}, over = T => new T.MeshBasicMaterial( { color: 0x40ff80 } ) ) => ( T, env ) => {

	return at( options, null, { ...more, each: ( x, f ) => { more.each?.( x, f ); x.over ??= over( T ); if ( f === 3 ) change?.( x ); if ( f === 4 ) more.then?.( x ); first( x, over ); more.between?.( x, f ); }, then: undefined } )( T, env );

};
const depthOnly = T => new T.MeshBasicMaterial( { colorWrite: false } ), normals = T => new T.MeshNormalMaterial();

export const batchCases = {

	// ---- values
	batStill: at( {}, null ),
	batMoves: at( {}, null, moving ),
	batSome: at( {}, null, { each: ( { m }, f ) => { m[ f * 3 + 1 ].position.x += 0.2; m[ 7 ].rotation.y += 0.3; } } ),
	batScales: at( {}, ( { m } ) => { m[ 9 ].scale.set( 1, 2, 3 ); m[ 10 ].scale.set( 0.5, 0.5, 0.5 ); } ),
	batColours: at( { own: true }, null, { each: ( { m }, f ) => { for ( const o of m ) o.material.color.r = ( o.id * 7 + f ) % 10 / 10; } } ),
	batNumbers: at( { own: true }, ( { m } ) => { m[ 8 ].material.roughness = 0.1; m[ 12 ].material.metalness = 0.7; m[ 13 ].material.opacity = 0.5; m[ 14 ].material.emissive.set( 0xff0000 ); m[ 15 ].material.emissiveIntensity = 3; }, moving ),
	batShared: at( {}, ( { shared } ) => { shared.color.set( 0xff8800 ); shared.roughness = 0.2; } ),
	batColourObject: at( { own: true }, ( { T, m } ) => { m[ 11 ].material.color = new T.Color( 1, 0, 0.5 ); } ),
	batPhong: at( { own: true, kind: 'MeshPhongMaterial' }, ( { m } ) => { m[ 11 ].material.shininess = 3; m[ 12 ].material.specular.set( 0x00ff00 ); } ),
	batBasic: at( { own: true, kind: 'MeshBasicMaterial', maps: true }, ( { m } ) => { m[ 11 ].material.color.set( 0x00ff00 ); } ),

	// ---- who draws with whom
	batGeometry: at( {}, ( { T, m } ) => { m[ 10 ].geometry = new T.SphereGeometry( 0.6, 5, 4 ); }, { then: ( { m, G } ) => { m[ 10 ].geometry = G[ 0 ]; } } ),
	batGeometryStays: at( {}, ( { T, m } ) => { const g = new T.SphereGeometry( 0.6, 5, 4 ); g.computeBoundingSphere(); m[ 10 ].geometry = g; } ), // ( without a sphere three looks at it, and nothing is planned )
	batSharedIndex: at( {}, null, { first: ( { T, m, G } ) => { const g = G[ 0 ].clone(); g.setIndex( G[ 0 ].index ); g.attributes.position.array[ 3 ] = 2; for ( let i = 8; i < 16; i ++ ) m[ i ].geometry = g; } } ),
	batMaterial: at( {}, ( { m, mat } ) => { m[ 10 ].material = mat( 5 ); m[ 10 ].material.color.set( 0xff0000 ); }, { then: ( { m, shared } ) => { m[ 10 ].material = shared; } } ),
	batMaterialKind: at( {}, ( { T, m } ) => { m[ 10 ].material = new T.MeshBasicMaterial( { color: 0xff0000 } ); } ),
	batHidden: at( {}, ( { m } ) => { m[ 9 ].visible = m[ 10 ].visible = false; }, { then: ( { m } ) => { m[ 10 ].visible = true; } } ),
	batLayers: at( {}, ( { m } ) => { m[ 9 ].layers.set( 3 ); }, { then: ( { m } ) => { m[ 9 ].layers.enable( 0 ); } } ),
	batRenderOrder: at( {}, ( { m } ) => { m[ 9 ].renderOrder = - 1; m[ 3 ].renderOrder = 2; } ),
	batMirror: at( {}, ( { m } ) => { m[ 10 ].scale.x = - 1; }, { then: ( { m } ) => { m[ 11 ].scale.z = - 2; m[ 10 ].scale.x = 1; } } ),
	batMirrorAll: at( {}, ( { m } ) => { for ( const o of m ) o.scale.x = - 1; } ),
	batReceive: at( { shadows: true }, ( { m } ) => { m[ 10 ].receiveShadow = false; }, { then: ( { m } ) => { m[ 11 ].castShadow = false; } } ),
	batSide: at( { own: true }, ( { T, m } ) => { m[ 10 ].material.side = T.DoubleSide; m[ 11 ].material.side = T.BackSide; m[ 11 ].material.needsUpdate = true; } ),
	batDepth: at( { own: true }, ( { T, m } ) => { m[ 10 ].material.depthFunc = T.GreaterDepth; m[ 12 ].material.depthWrite = false; m[ 14 ].material.depthTest = false; } ),
	batDepthShared: at( {}, ( { T, shared } ) => { shared.depthFunc = T.LessDepth; } ),
	batBlend: at( { own: true }, ( { T, m } ) => { m[ 10 ].material.transparent = true; m[ 12 ].material.blending = T.AdditiveBlending; }, { then: ( { m } ) => { m[ 10 ].material.transparent = false; } } ),
	batColorWrite: at( { own: true, geos: 3 }, ( { m } ) => { m[ 10 ].material.colorWrite = false; } ),
	batOffset: at( { own: true }, ( { m } ) => { m[ 10 ].material.polygonOffset = true; m[ 10 ].material.polygonOffsetFactor = 2; } ),
	batMap: at( { own: true, maps: true }, ( { m, map } ) => { m[ 10 ].material.map = map(); } ),
	batMapVersion: at( { own: true, maps: true }, ( { tex } ) => { tex.image.data[ 0 ] = 7; tex.needsUpdate = true; } ),
	batMapMatrix: at( { own: true, maps: true }, ( { tex } ) => { tex.offset.x = 0.25; tex.repeat.set( 2, 3 ); } ),
	batWireframe: at( { own: true }, ( { m } ) => { m[ 10 ].material.wireframe = true; } ),
	batNeedsUpdate: at( { own: true }, ( { m } ) => { m[ 10 ].material.flatShading = true; m[ 10 ].material.needsUpdate = true; } ),

	// ---- geometry
	batVertices: at( {}, ( { G } ) => { const p = G[ 0 ].attributes.position; p.array[ 0 ] += 0.5; p.needsUpdate = true; } ),
	batRange: at( {}, ( { G } ) => { G[ 0 ].setDrawRange( 6, 12 ); }, { then: ( { G } ) => { G[ 0 ].drawRange.count = 24; } } ),
	batIndex: at( {}, ( { G } ) => { G[ 0 ].setIndex( Array.from( G[ 0 ].index.array ).reverse() ); } ),
	batAttribute: at( {}, ( { T, G } ) => { const p = G[ 0 ].attributes.position; G[ 0 ].setAttribute( 'position', new T.BufferAttribute( p.array.map( x => x * 0.7 ), 3 ) ); } ),
	batGeometryGone: at( {}, ( { G } ) => { G[ 0 ].dispose(); } ),
	batMaterialGone: at( { own: true }, ( { m, shared } ) => { m[ 10 ].material.dispose(); } ),

	// ---- what the application may look at, or be called from
	batCallback: at( {}, ( { m, say } ) => { m[ 10 ].onBeforeRender = function () { say( 'before', this === m[ 10 ] ); }; m[ 12 ].onAfterRender = () => say( 'after' ); }, { then: ( { m } ) => { delete m[ 10 ].onBeforeRender; } } ),
	batCallbackForAll: at( {}, ( { T, say } ) => { const p = T.Object3D.prototype, was = p.onBeforeRender; let n = 0; p.onBeforeRender = () => { n ++; }; p._back = () => { p.onBeforeRender = was; delete p._back; say( 'called', n ); }; }, { then: ( { T } ) => T.Object3D.prototype._back() } ),
	batCallbackUnheard: at( {}, ( { T, m, say } ) => { const p = T.Object3D.prototype, was = p.onBeforeRender; p.onBeforeRender = () => {}; m[ 10 ].onBeforeRender = () => say( 'mine' ); p._back = () => { p.onBeforeRender = was; delete p._back; }; }, { then: ( { T } ) => T.Object3D.prototype._back() } ),
	batBack: at( { own: true }, ( { m } ) => { for ( const o of m ) o.material.color.r = 0.9; }, { then: ( { m } ) => { for ( const o of m ) { o.material.color.set( 0x123456 * ( m.indexOf( o ) + 1 ) & 0xffffff ); o.onBeforeRender = () => {}; } } } ), // three has seen the first colours only, which are back: it has to be told that others were shown
	batTransparentOdd: at( { geos: 3 }, ( { m } ) => { for ( const o of m ) o.material.transparent = undefined; }, { late: [ 3 ] } ), // three blends these
	batDepthGroups: at( { geos: 3 }, ( { m } ) => { for ( const o of m ) o.material.depthWrite = false; }, { late: [ 3 ] } ), // ( the order of the first frame is by what the materials were )
	batCallbackPair: at( { own: true }, ( { m } ) => { let n = 0; m[ 12 ].onBeforeRender = () => { if ( n ++ === 0 ) m[ 5 ].material.color.r += 0.2; }; }, { late: [ 3 ], first: ( { m } ) => { for ( const i of [ 18, 19, 20 ] ) m[ i ].material = m[ 5 ].material; } } ), // in frame 3 it may show with the objects behind, or not yet
	batCallbackHeld: at( {}, ( { m } ) => { m[ 4 ].onBeforeRender = () => { m[ 15 ].matrixWorld.elements[ 12 ] += 0.5; }; }, moving ),
	batCallbackShadow: at( { shadows: true, geos: 3 }, ( { m, shared } ) => { let n = 0; m[ 12 ].onBeforeRender = () => { if ( n ++ === 0 ) shared.color.r = 0.9; }; }, { late: [ 3 ] } ),
	batCallbackGeometry: at( {}, ( { T, m } ) => { const g = new T.SphereGeometry( 0.6, 5, 4 ); g.computeBoundingSphere(); m[ 9 ].onBeforeRender = () => { m[ 10 ].geometry = g; }; } ),
	batCallbackMoves: at( { own: true }, ( { m } ) => { m[ 4 ].onBeforeRender = () => { m[ 12 ].material.color.set( 0xffffff ); m[ 13 ].material.roughness = 0.05; }; m[ 5 ].onBeforeRender = () => { m[ 15 ].matrixWorld.elements[ 12 ] += 0.5; }; } ),
	batSceneHook: at( { own: true }, ( { scene, m } ) => { scene.onBeforeRender = () => { m[ 12 ].material.color.set( 0xff00ff ); m[ 9 ].material.depthWrite = false; }; } ),
	batCount: at( {}, ( { m } ) => { m[ 10 ].count = 3; }, { then: ( { m } ) => { m[ 10 ].count = 1; m[ 11 ].count = 0; } } ),
	batCountInside: at( {}, ( { m } ) => { m[ 9 ].onBeforeRender = () => { m[ 15 ].count = 3; }; } ),
	batCountMany: at( { n: 1300, depth: 0.001 }, ( { m } ) => { m[ 1250 ].count = 3; }, { first: ( { m } ) => { for ( const o of m ) o.frustumCulled = false; } } ), // more than are looked at in each list
	batCountPlain: at( {}, ( { m } ) => { m[ 9 ].onBeforeRender = () => { m[ 15 ].count = 3; m[ 17 ].static = true; }; }, { first: ( { m } ) => { for ( const o of m ) { delete o.count; o.count = 1; } } } ), // as meshes are that were made before the renderer
	batKeys: at( { own: true }, null, { after: ( { m, say }, f ) => { const o = m[ 10 ]; say( mine( Object.keys( o ) ), Object.keys( o.material ).join(), o.count, 'onBeforeRender' in o, Object.hasOwn( o, 'onBeforeRender' ), Object.hasOwn( o, 'occlusionTest' ), o.occlusionTest, typeof o.onAfterRender ); const k = []; for ( const i in o ) k.push( i ); say( mine( k ) ); } } ),
	batKeysWritten: at( {}, ( { m } ) => { m[ 10 ].onBeforeRender = () => {}; m[ 11 ].count = 2; m[ 12 ].count = 1; }, { after: ( { m, say } ) => { for ( const i of [ 10, 11, 12 ] ) { const o = m[ i ], d = Object.getOwnPropertyDescriptor( o, 'onBeforeRender' ); say( mine( Object.keys( o ) ), o.count, d && d.writable && d.enumerable && d.configurable && typeof d.value ); } } } ),
	batInfo: at( { geos: 3 }, ( { m } ) => { m[ 4 ].visible = false; }, { after: ( { renderer, say } ) => { const r = renderer.info.render; say( r.drawCalls, r.triangles, r.frameCalls ); } } ),
	batClone: at( {}, ( { scene, m } ) => { const c = m[ 10 ].clone(); c.position.x += 1; scene.add( c ); m[ 11 ].copy( m[ 3 ] ); } ),
	batHeld: at( {}, ( { m } ) => { m._e = m[ 10 ].matrixWorld.elements; m[ 10 ].matrixAutoUpdate = m[ 10 ].matrixWorldAutoUpdate = false; m._e[ 12 ] = 0.3; }, { then: ( { m } ) => { m._e[ 13 ] = - 0.4; } } ),
	batFrozen: at( {}, null, { each( c, f ) { move( c, f ); if ( f === 1 ) { Object.preventExtensions( c.m[ 10 ] ); Object.seal( c.m[ 11 ] ); } } } ),
	batStatic: at( {}, ( { m } ) => { m[ 10 ].static = true; }, { first: ( { m } ) => { m[ 11 ].static = true; }, each: move, last: () => {} } ),
	batDefine: at( {}, ( { m, say } ) => { Object.defineProperty( m[ 10 ], 'onBeforeRender', { value: () => say( 'mine' ), configurable: true, writable: true } ); Object.defineProperty( m[ 11 ], 'layers', { get: () => ( { mask: 0, test: () => false } ) } ); m[ 12 ].add( m[ 13 ] ); } ),

	// ---- the scene
	batLight: at( {}, ( { T, scene } ) => { const l = new T.PointLight( 0xff0000, 9 ); l.position.z = 3; scene.add( l ); }, { then: ( { sun } ) => { sun.intensity = 0.5; } } ),
	batEnvironment: at( { own: true }, ( { scene } ) => { scene.environmentIntensity = 0.5; }, { first: ( { T, scene } ) => { const t = new T.DataTexture( new Uint8Array( 128 * 64 * 4 ).fill( 90 ), 128, 64 ); t.mapping = T.EquirectangularReflectionMapping; t.needsUpdate = true; scene.environment = t; }, then: ( { scene } ) => { scene.environmentRotation.y = 1; }, last: ( { m } ) => { m[ 10 ].material.envMapIntensity = 0.3; } } ),
	batFog: at( {}, ( { T, scene } ) => { scene.fog = new T.Fog( 0x223344, 5, 30 ); }, { then: ( { scene } ) => { scene.fog.near = 9; } } ),
	batOverride: at( {}, ( { T, scene } ) => { scene.overrideMaterial = new T.MeshBasicMaterial(); }, { then: ( { scene } ) => { scene.overrideMaterial = null; } } ),
	batCamera: at( {}, ( { camera } ) => { camera.position.x = 3; camera.lookAt( 0, 0, 0 ); } ),
	batSize: at( {}, ( { renderer } ) => { renderer.setSize( 200, 100, false ); }, { then: ( { renderer } ) => { renderer.setViewport( 10, 10, 90, 80 ); renderer.setScissor( 5, 5, 60, 60 ); renderer.setScissorTest( true ); } } ),
	batGone: at( {}, ( { T, scene, m, shared, G } ) => { scene.remove( m[ 10 ], m[ 11 ] ); for ( let i = 0; i < 4; i ++ ) { const o = new T.Mesh( G[ 0 ], shared ); o.position.set( i - 2, 0, 1 ); scene.add( o ); } }, { then: ( { scene, m } ) => scene.add( m[ 10 ] ) } ),
	batKinds: at( {}, null, { first: ( { T, scene, G, shared, m } ) => { const i = new T.InstancedMesh( G[ 0 ], shared, 3 ); for ( let k = 0; k < 3; k ++ ) i.setMatrixAt( k, new T.Matrix4().makeTranslation( k, 4, 0 ) ); const l = new T.LineSegments( G[ 0 ], new T.LineBasicMaterial() ); l.position.y = - 4; const a = new T.Mesh( G[ 0 ], [ shared, shared, new T.MeshBasicMaterial(), shared, shared, shared ] ); a.position.set( 0.3, 0.2, - 0.5 ); scene.add( i, l, a ); }, each: move } ),

	// ---- several lists, and lists inside of lists
	batTwice: at( { own: true }, null, { each( c, f ) { move( c, f ); c.second ??= c.camera.clone(); c.second.position.x = 2; c.renderer.render( c.scene, c.second ); c.m[ 10 ].material.color.r = f / 9; } } ),
	batTwiceAlike: at( { own: true }, null, { each( c, f ) { c.renderer.render( c.scene, c.camera ); move( c, f ); c.m[ 10 ].material.color.r = f / 9; c.renderer.autoClear = false; } } ),
	batTarget: at( {}, null, { each( c, f ) { c.rt ??= new c.T.RenderTarget( 64, 64 ); c.renderer.setRenderTarget( c.rt ); c.renderer.render( c.scene, c.camera ); c.renderer.setRenderTarget( null ); move( c, f ); } } ),
	batInside: at( { own: true }, c => { const { T, m, renderer, scene, camera } = c, rt = new T.RenderTarget( 64, 64 ); let busy = false; m[ 6 ].onBeforeRender = () => { if ( busy ) return; busy = true; const was = renderer.getRenderTarget(); m[ 14 ].material.color.set( 0x00ffff ); renderer.setRenderTarget( rt ); renderer.render( scene, camera ); renderer.setRenderTarget( was ); m[ 15 ].material.color.set( 0xffff00 ); busy = false; }; } ),
	batInsideOther: at( {}, c => { const { T, m, renderer, scene } = c, rt = new T.RenderTarget( 64, 64 ), other = new T.PerspectiveCamera( 40, 1, 1, 50 ); other.position.z = 20; let busy = false; m[ 20 ].onAfterRender = () => { if ( busy ) return; busy = true; const was = renderer.getRenderTarget(); renderer.setRenderTarget( rt ); renderer.render( scene, other ); renderer.setRenderTarget( was ); busy = false; }; }, moving ),

	// ---- one list into several targets, each with a plan of its own
	// objects below a group, lent to the scene for a picture of their own by a new array each time ( src/wasm/slab.js: borrowed )
	batLent: at( { own: true }, null, { each( c, f ) { const { T, m, scene, renderer } = c; c.rt ??= new T.RenderTarget( 64, 64 ); if ( c.g === undefined ) { c.g = new T.Group(); c.g.add( ...m.slice( 0, 20 ) ); scene.add( c.g ); } const was = scene.children, lights = was.filter( o => o.isLight ); if ( f === 2 ) m[ 3 ].visible = false; if ( f === 3 ) c.g.remove( m[ 4 ] ); if ( f === 4 ) m[ 5 ].position.y += 1; scene.updateMatrixWorld(); scene.matrixWorldAutoUpdate = false; renderer.setRenderTarget( c.rt ); for ( const n of [ 12, 20, 12 ] ) { scene.children = lights.concat( m.slice( 0, n ).filter( o => o.parent === c.g ), n === 20 ? m[ 3 ] : [] ); renderer.render( scene, c.camera ); } renderer.setRenderTarget( null ); scene.children = was; scene.matrixWorldAutoUpdate = true; } } ),
	batTargetBetween: at( { own: true }, null, { each( c, f ) { const { T, m, renderer, mat } = c; c.rt ??= new T.RenderTarget( 64, 64 ); renderer.setRenderTarget( c.rt ); renderer.render( c.scene, c.camera ); renderer.setRenderTarget( null ); m[ 9 ].material.color.r = f / 9; if ( f === 2 ) m[ 10 ].material = mat( 40 ); if ( f === 3 ) { m[ 11 ].geometry = new T.SphereGeometry( 0.6, 5, 4 ); m[ 12 ].visible = false; m[ 13 ].material.side = T.DoubleSide; } if ( f === 4 ) { m[ 12 ].visible = true; m[ 14 ].receiveShadow = true; m[ 14 ].count = 0; } } } ),
	batTargets: at( {}, null, { each( c, f ) { const { T, renderer } = c; move( c, f ); c.rts ??= [ T.UnsignedByteType, T.HalfFloatType, T.FloatType ].flatMap( type => [ T.RGBAFormat, T.RGFormat, T.RedFormat ].map( format => new T.RenderTarget( 32, 32, { type, format } ) ) ); for ( const rt of c.rts ) { renderer.setRenderTarget( rt ); renderer.render( c.scene, c.camera ); } renderer.setRenderTarget( null ); } } ), // more than there are plans
	batTargetFew: at( {}, null, { each( c, f ) { const { T, renderer } = c; move( c, f ); c.rts ??= [ T.UnsignedByteType, T.HalfFloatType, T.FloatType ].map( type => new T.RenderTarget( 32, 32, { type } ) ); for ( const rt of c.rts ) { renderer.setRenderTarget( rt ); renderer.render( c.scene, c.camera ); } renderer.setRenderTarget( null ); } } ),

	// ---- one material for all ( scene.overrideMaterial )
	batPass: pass( { own: true }, null ),
	batPassMoves: pass( { own: true }, null, moving ),
	batPassDepth: pass( { own: true, geos: 3, gap: 0.8 }, null, moving, depthOnly ),
	batPassDepthFunctions: pass( { own: true, geos: 3, gap: 0.8 }, ( { T, over } ) => { over.depthFunc = T.GreaterDepth; }, { then: ( { T, over } ) => { over.depthFunc = T.LessDepth; } }, depthOnly ), // what may change places, and what may not
	batPassDepthStencil: pass( { own: true, geos: 3, gap: 0.8 }, ( { T, over } ) => { over.stencilWrite = true; over.stencilZPass = T.IncrementStencilOp; }, { then: ( { over } ) => { over.stencilWrite = false; } }, depthOnly ),
	batPassDepthHash: pass( { own: true, geos: 3, gap: 0.8 }, ( { over } ) => { over.alphaHash = true; over.opacity = 0.5; over.needsUpdate = true; }, { then: ( { over } ) => { over.alphaHash = false; over.needsUpdate = true; } }, depthOnly ),
	batPassDepthTests: pass( { own: true, geos: 3, gap: 0.8, maps: true }, ( { m } ) => { for ( const o of m ) o.material.alphaTest = 0.5; }, { then: ( { m } ) => { for ( const o of m ) o.material.alphaTest = 0; } }, depthOnly ),
	batPassDepthAlike: pass( { own: true }, null, moving, depthOnly ),
	batPassNormals: pass( {}, null, moving, normals ),
	batPassColour: pass( {}, ( { over } ) => { over.color.set( 0xff0000 ); }, { then: ( { over } ) => { over.opacity = 0.5; } } ),
	batPassState: pass( {}, ( { T, over } ) => { over.side = T.DoubleSide; over.depthFunc = T.LessDepth; }, { then: ( { over } ) => { over.colorWrite = false; over.wireframe = true; } } ),
	batPassBlends: pass( {}, ( { T, over } ) => { over.blending = T.AdditiveBlending; }, { then: ( { T, over } ) => { over.blending = T.NormalBlending; over.depthWrite = false; } } ),
	batPassStencil: pass( {}, ( { over } ) => { over.stencilWrite = true; over.stencilRef = 1; }, { then: ( { over } ) => { over.stencilWrite = false; over.polygonOffset = true; over.polygonOffsetFactor = 2; } } ),
	batPassOther: pass( {}, c => { c.was = c.over; c.over = new c.T.MeshBasicMaterial( { color: 0xff00ff } ); }, { then: c => { c.over = c.was; } } ),
	batPassTests: pass( { own: true, maps: true }, ( { m } ) => { m[ 10 ].material.alphaTest = 0.5; m[ 11 ].material.transparent = true; }, { then: ( { m } ) => { m[ 10 ].material.alphaTest = 0; m[ 11 ].material.transparent = false; } } ), // what the override material borrows of each object's own
	batPassAlphaMap: pass( { own: true }, ( { m, map } ) => { m[ 10 ].material.alphaMap = map(); m[ 10 ].material.alphaTest = 0.5; } ),
	batPassDisplaced: pass( { own: true }, ( { m, map } ) => { m[ 10 ].material.displacementMap = map(); m[ 10 ].material.displacementScale = 2; }, { then: ( { m } ) => { m[ 10 ].material.displacementMap = null; } } ),
	batPassRefused: pass( { own: true }, ( { m } ) => { m[ 10 ].material.allowOverride = false; }, { then: ( { m } ) => { m[ 10 ].material.allowOverride = true; } } ),
	batPassNodes: pass( { own: true }, ( { T, m } ) => { const n = new T.MeshStandardNodeMaterial(); n.positionNode = T.TSL.positionLocal.mul( 2 ); m[ 10 ].material = n; } ),
	batPassSource: pass( { own: true }, ( { T, m, shared } ) => { m[ 10 ].material = shared; m[ 11 ].material.side = T.BackSide; m[ 12 ].material.colorWrite = false; m[ 13 ].material.visible = false; } ),
	batPassObjects: pass( {}, ( { m, G, say } ) => { m[ 9 ].scale.x = - 1; m[ 10 ].onBeforeRender = () => say( 'before' ); m[ 11 ].count = 0; m[ 12 ].visible = false; }, { then: ( { m } ) => { delete m[ 10 ].onBeforeRender; m[ 11 ].count = 1; } } ),
	batPassInside: pass( {}, c => { c.m[ 8 ].onBeforeRender = () => { c.over.color.set( 0x0000ff ); c.m[ 15 ].count = 3; }; }, { late: [ 3 ] } ),

	// ---- shadow maps
	batShadow: at( { shadows: true }, null ),
	batShadowMoves: at( { shadows: true, own: true }, null, { each( c, f ) { move( c, f ); c.sun.position.x += 0.5; } } ),
	batShadowCast: at( { shadows: true }, ( { m } ) => { m[ 10 ].castShadow = m[ 11 ].castShadow = false; }, { then: ( { m } ) => { m[ 10 ].castShadow = true; } } ),
	batShadowNone: at( { shadows: true }, ( { m } ) => { for ( const o of m ) o.castShadow = false; }, { then: ( { m } ) => { for ( const o of m ) o.castShadow = true; } } ),
	batShadowHooks: at( { shadows: true }, ( { m, say } ) => { m[ 10 ].onBeforeShadow = () => say( 'before shadow' ); m[ 12 ].onAfterShadow = () => say( 'after shadow' ); }, { then: ( { m } ) => { delete m[ 10 ].onBeforeShadow; } } ),
	batShadowSide: at( { shadows: true, own: true }, ( { T, m } ) => { for ( const i of [ 4, 7, 9, 16 ] ) m[ i ].material.shadowSide = T.DoubleSide; }, { then: ( { T, m } ) => { m[ 7 ].material.shadowSide = null; m[ 14 ].material.side = T.DoubleSide; } } ),
	batShadowTests: at( { shadows: true, own: true, maps: true }, ( { m } ) => { m[ 10 ].material.alphaTest = 0.5; }, { then: ( { m, map } ) => { m[ 11 ].material.alphaMap = map(); m[ 11 ].material.alphaTest = 0.3; } } ),
	batShadowNodes: at( { shadows: true }, ( { T, m } ) => { const n = new T.MeshStandardNodeMaterial(); n.castShadowPositionNode = T.TSL.positionLocal.mul( 2 ); m[ 10 ].material = n; } ),
	batShadowPoint: at( { shadows: true }, null, { first: ( { T, scene } ) => { const l = new T.PointLight( 0xffffff, 40 ); l.position.set( 0, 0, 4 ); l.castShadow = true; l.shadow.mapSize.set( 32, 32 ); scene.add( l ); }, each: move } ),
	batShadowGeometry: at( { shadows: true }, ( { T, m, G } ) => { m[ 10 ].geometry = new T.SphereGeometry( 0.6, 5, 4 ); G[ 0 ].setDrawRange( 0, 18 ); } ),

	batSameAgain: at( { shadows: true }, null, { each: ( { m }, f ) => { for ( const o of m ) { const { castShadow, receiveShadow, geometry, material, count } = o; o.castShadow = castShadow; o.receiveShadow = receiveShadow; o.geometry = geometry; o.material = material; o.count = count; } if ( f === 3 ) m[ 10 ].receiveShadow = false; } } ), // written, but no change

	// ---- order
	batMixed: at( { geos: 3 }, null, moving ),
	batMixedOwn: at( { geos: 3, own: true }, ( { m } ) => { m[ 8 ].material.transparent = true; } ),
	batTouching: at( { geos: 3, gap: 0.5 }, null ),
	batGround: at( { geos: 3 }, null, { first: ( { T, scene, shared } ) => { const g = new T.Mesh( new T.PlaneGeometry( 90, 90 ), shared ); g.position.z = - 9; scene.add( g ); } } ),
	batColorWriteMixed: at( { geos: 3, own: true, gap: 0.9 }, ( { m } ) => { m[ 7 ].material.colorWrite = false; } ),
	batFunctions: at( { n: 24 }, ( { renderer, say } ) => { renderer.setRenderObjectFunction( ( ...a ) => { say( 'asked' ); renderer.renderObject( ...a ); } ); }, { then: ( { renderer } ) => renderer.setRenderObjectFunction( null ) } ),
	batUnsorted: at( { geos: 3 }, null, { first: ( { renderer } ) => { renderer.sortObjects = false; } } )

};

// of each: at least so many objects without JavaScript of their own, all frames together
export const batchFloor = { batStill: 100, batMoves: 100, batSome: 100, batColours: 100, batNumbers: 60, batPhong: 90, batBasic: 90, batShared: 75, batTwice: 200, batMirrorAll: 60, batGeometry: 70, batCallback: 60, batReceive: 50, batKinds: 60, batFunctions: 50, batTarget: 180, batTargetFew: 180, batTargetBetween: 110, batSameAgain: 130 };
// … and of these, with an override material or into a shadow map
export const lentFloor = { batPass: 80, batPassMoves: 80, batPassDepthAlike: 80, batPassNormals: 80, batPassColour: 60, batPassState: 45, batPassTests: 60, batPassRefused: 60, batPassNodes: 60, batPassObjects: 60, batPassSource: 60, batShadow: 85, batShadowMoves: 85, batShadowCast: 65, batShadowHooks: 65, batShadowSide: 55, batShadowTests: 55, batShadowNodes: 65, batShadowPoint: 150 };

const actions = [ // ( an accessor put over that of a hidden object is not noticed, with batches or without: 3rs/TEST-DEVIATIONS.md, organ cull )
	c => { for ( const o of c.m ) if ( c.r() < 0.5 ) o.position.x += c.r() - 0.5; }, c => { for ( const o of c.m ) o.rotation.x += 0.1; }, c => { c.any().scale.x *= - 1; }, c => { const o = c.any(); o.visible = ! o.visible; },
	c => { const o = c.any(); o.layers.toggle( 2 ); }, c => { c.any().renderOrder = Math.floor( c.r() * 3 ); }, c => { c.any().geometry = c.G[ Math.floor( c.r() * c.G.length ) ]; }, c => { c.any().material = c.any().material; },
	c => { c.any().material = c.mat( Math.floor( c.r() * 99 ) ); }, c => { c.any().material.color.setRGB( c.r(), c.r(), c.r() ); }, c => { for ( const o of c.m ) o.material.color.g = c.r(); }, c => { c.any().material.roughness = c.r(); },
	c => { c.any().material.opacity = c.r(); }, c => { const m = c.any().material; m.transparent = ! m.transparent; }, c => { c.any().material.depthFunc = [ c.T.LessEqualDepth, c.T.LessDepth, c.T.GreaterDepth ][ Math.floor( c.r() * 3 ) ]; }, c => { const m = c.any().material; m.colorWrite = ! m.colorWrite; },
	c => { const m = c.any().material; m.side = Math.floor( c.r() * 3 ); m.needsUpdate = true; }, c => { const m = c.any().material; m.wireframe = ! m.wireframe; }, c => { const o = c.any(); o.receiveShadow = ! o.receiveShadow; }, c => { const o = c.any(), { say } = c; o.onBeforeRender = () => say( 'b' ); },
	c => { delete c.any().onBeforeRender; }, c => { const o = c.any(), { m, r } = c, k = Math.floor( r() * m.length ); let n = 0; o.onBeforeRender = () => { if ( n ++ === 0 ) { m[ k ].material.color.r += 0.1; c.late.push( c.f ); } }; }, c => { const o = c.any(), { m, r } = c, k = Math.floor( r() * m.length ); o.onAfterRender = () => { m[ k ].position.y += 0.1; m[ k ].updateMatrixWorld( true ); }; },
	c => { c.any().count = Math.floor( c.r() * 3 ); }, c => { const o = c.any(); c.scene.remove( o ); c.out.push( o ); }, c => { const o = c.out.pop(); if ( o ) c.scene.add( o ); }, c => { const o = new c.T.Mesh( c.G[ 0 ], c.any().material ); o.position.set( c.r() * 8 - 4, c.r() * 6 - 3, c.r() ); c.m.push( o ); c.scene.add( o ); },
	c => { const g = c.G[ Math.floor( c.r() * c.G.length ) ]; g.setDrawRange( 0, 3 * Math.ceil( c.r() * 10 ) ); }, c => { const p = c.G[ 0 ].attributes.position; p.array[ 4 ] += 0.1; p.needsUpdate = true; }, c => { c.sun.intensity = c.r() * 3; }, c => { c.camera.position.x = c.r() * 4 - 2; },
	c => { const s = c.r() < 0.5 ? 100 : 320; c.renderer.setSize( s, s / 2, false ); }, c => { const o = c.any(); c.held.push( o.matrixWorld ); }, c => { const e = c.held[ 0 ]?.elements; if ( e ) e[ 12 ] += 0.2; }, c => { const o = c.any(); o.matrixAutoUpdate = ! o.matrixAutoUpdate; o.matrix.makeTranslation( c.r() * 4 - 2, 1, 0 ); },
	c => { const o = c.any(), p = c.any(); if ( o !== p && p.parent === c.scene && o.children.length === 0 ) p.add( o ); }, c => { c.any().material.dispose(); }, c => { const o = c.any(), on = c.r() < 0.5; if ( o.visible ) Object.defineProperty( o, 'visible', { value: on, configurable: true, writable: true, enumerable: true } ); },
	c => { c.renderer.setRenderTarget( c.r() < 0.5 ? null : ( c.rt ??= new c.T.RenderTarget( 64, 64 ) ) ); }, c => { c.renderer.render( c.scene, c.camera ); }, c => { c.any().material.color = new c.T.Color( c.r(), 0, 1 ); }, c => { const o = c.any(); o.material.map = c.map(); o.material.needsUpdate = true; }, c => { for ( const o of c.m ) if ( o.material.map ) { o.material.map.offset.x += 0.1; break; } },
	c => { const o = c.any(); o.castShadow = ! o.castShadow; }, c => { const m = c.any().material; m.shadowSide = [ null, c.T.DoubleSide, c.T.BackSide ][ Math.floor( c.r() * 3 ) ]; }, c => { const o = c.any(), { say } = c; o.onBeforeShadow = () => say( 'bs' ); }, c => { const m = c.any().material; m.alphaTest = m.alphaTest > 0 ? 0 : 0.5; },
	c => { const m = c.any().material; m.allowOverride = ! m.allowOverride; }, c => { const m = c.over ?? c.any().material; m.side = Math.floor( c.r() * 3 ); }, c => { c.over?.color?.setRGB( c.r(), c.r(), c.r() ); }, c => { if ( c.over ) c.over.colorWrite = ! c.over.colorWrite; }, c => { if ( c.over ) c.over = null; }
];

/** Mostly still or moving scenes, with one to four of the above between two frames. */
export const batchProgram = seed => ( T, { renderer, say } ) => {

	const r = random( seed * 2654435761 >>> 0 ), w = many( T, { n: 16 + Math.floor( r() * 24 ), own: r() < 0.6, geos: 1 + Math.floor( r() * 3 ), gap: [ 2, 2, 1.2, 0.6 ][ Math.floor( r() * 4 ) ], maps: r() < 0.3, shadows: r() < 0.3, kind: [ 'MeshStandardMaterial', 'MeshLambertMaterial', 'MeshBasicMaterial', 'MeshPhongMaterial' ][ Math.floor( r() * 4 ) ], depth: [ 0.05, 0, 0.4 ][ Math.floor( r() * 3 ) ] } );
	const c = { ...w, T, renderer, say, r, f: 0, late: [], out: [], held: [], any: () => c.m[ Math.floor( r() * c.m.length ) ] }, moves = r() < 0.5, passes = seed % 3 === 0 ? [ depthOnly, normals, T => new T.MeshBasicMaterial( { color: 0x40ff80 } ) ][ seed / 3 % 3 ] : null; // ( a third of them draw the scene with one material first )
	return { scene: w.scene, camera: w.camera, late: c.late, frame( f ) { c.f = f; if ( moves ) move( c, f ); if ( f > 1 ) for ( let k = Math.floor( r() * 4 ); k >= 0; k -- ) { const a = actions[ Math.floor( r() * actions.length ) ]; if ( globalThis.TRACE ) console.log( 'DO', f, String( a ) ); a( c ); } if ( passes ) { const was = renderer.getRenderTarget(); first( c, passes ); renderer.setRenderTarget( was ); } } };

};
