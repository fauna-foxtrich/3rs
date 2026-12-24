// user code that three reaches during a render, one door at a time: at frame 100 it changes what other meshes draw.
// Each door is tried with every edit; printed per door and edit: a hash of the frame's GL calls, and of the next frame's.
const T = await import( process.argv[ 2 ] + '/src/Three.js' ); const { makeGL } = await import( '../first-touch/gl.mjs' );
globalThis.self ??= globalThis; console.warn = () => {};
const edits = {
	none() {}, drawRange( g ) { g.setDrawRange( 0, 6 ); }, wireframe( g, m ) { m.wireframe = true; }, side( g, m ) { m.side = T.BackSide; }, index( g ) { g.setIndex( [ 0, 1, 2 ] ); },
	attribute( g ) { const a = g.attributes.position.clone(); a.array[ 0 ] = 9; g.setAttribute( 'position', a ); }, color( g, m ) { m.color.set( 0xff0000 ); },
	held( g, m, o ) { o.matrixWorld.elements[ 12 ] = 3; }, matrix( g, m, o ) { o.matrixWorld.makeTranslation( 3, 0, 0 ); }, replaced( g, m, o ) { o.matrixWorld = new T.Matrix4().makeTranslation( 3, 1, 0 ); },
	receive( g, m, o ) { o.receiveShadow = ! o.receiveShadow; }, cast( g, m, o ) { o.castShadow = ! o.castShadow; }, hook( g, m, o ) { o.onBeforeRender = () => m.color.set( 0x00ff00 ); }, mhook( g, m ) { m.onBeforeRender = () => m.color.set( 0x0000ff ); }, layers( g, m, o ) { o.layers.set( 3 ); },
	sphere( g ) { g.boundingSphere.center.x = 1000; }, geometry( g, m, o ) { o.geometry = new T.PlaneGeometry(); }, material( g, m, o ) { o.material = new T.MeshLambertMaterial(); }, camera( g, m, o, c ) { c.position.x = 2; c.updateMatrixWorld(); }
};
const tex = () => { const t = new T.DataTexture( new Uint8Array( 4 ), 1, 1 ); t.needsUpdate = true; return t; };
const at = ( o, name, fire ) => { const f = o[ name ]; o[ name ] = function ( ...a ) { const r = f.apply( this, a ); fire(); return r; }; }; // a method of the user's that does three's work first
const doors = { // ( world, fire )
	'scene.onBeforeRender': ( w, f ) => { w.scene.onBeforeRender = f; }, 'scene.onAfterRender': ( w, f ) => { w.scene.onAfterRender = f; },
	'onBeforeRender': ( w, f ) => { w.mid.onBeforeRender = f; }, 'onAfterRender of the last': ( w, f ) => { w.last.onAfterRender = f; }, 'material.onBeforeRender': ( w, f ) => { w.mid.material.onBeforeRender = f; },
	'onBeforeShadow': ( w, f ) => { w.mid.castShadow = true; w.mid.onBeforeShadow = f; }, 'onAfterShadow': ( w, f ) => { w.mid.castShadow = true; w.mid.onAfterShadow = f; },
	'glass front': ( w, f ) => { w.glass( T.FrontSide ).onBeforeRender = f; }, 'glass double, onBeforeRender': ( w, f ) => { w.glass( T.DoubleSide ).onBeforeRender = f; }, 'glass double, onAfterRender': ( w, f ) => { w.glass( T.DoubleSide ).onAfterRender = f; }, 'glass double, material': ( w, f ) => { w.glass( T.DoubleSide ).material.onBeforeRender = f; },
	'glass, opaque hook': ( w, f ) => { w.glass( T.FrontSide ); w.mid.onBeforeRender = f; }, 'glass, transparent hook': ( w, f ) => { w.glass( T.DoubleSide ); w.last.onBeforeRender = f; },
	'sort': ( w, f ) => { const c = ( a, b ) => { f(); return a.id - b.id; }; w.r.setOpaqueSort( c ); w.r.setTransparentSort( c ); }, 'sort, matrix read before': ( w, f ) => { w.scene.children.forEach( o => o.matrixWorld ); const c = ( a, b ) => { f(); return a.id - b.id; }; w.r.setOpaqueSort( c ); w.r.setTransparentSort( c ); }, 'onBeforeShadow, 2 lights': ( w, f ) => { const l = new T.DirectionalLight(); l.castShadow = true; w.scene.add( l ); w.mid.castShadow = true; w.mid.onBeforeShadow = f; },
	'texture.onUpdate': ( w, f ) => { const t = w.mid.material.map = tex(); t.onUpdate = f; w.each = () => { t.needsUpdate = true; }; }, 'onUploadCallback': ( w, f ) => { const a = w.mid.geometry.attributes.uv; a.onUploadCallback = f; w.each = () => { a.needsUpdate = true; }; },
	'background.onUpdate': ( w, f ) => { const t = w.scene.background = tex(); t.onUpdate = f; w.each = () => { t.needsUpdate = true; }; }, 'background.updateMatrix': ( w, f ) => { at( w.scene.background = tex(), 'updateMatrix', f ); }, 'map.updateMatrix': ( w, f ) => { at( w.mid.material.map = tex(), 'updateMatrix', f ); },
	'environment.onUpdate': ( w, f ) => { const t = tex(); t.mapping = T.EquirectangularReflectionMapping; w.scene.environment = t; w.mid.material = new T.MeshStandardMaterial(); t.onUpdate = f; w.each = k => { if ( k === 100 ) { t.needsUpdate = true; t.needsPMREMUpdate = true; } }; },
	'onBeforeCompile': ( w, f ) => { w.mid.material.onBeforeCompile = f; let n = 0; w.mid.material.customProgramCacheKey = () => 'k' + n; w.each = k => { n = k; w.mid.material.needsUpdate = true; }; }, 'customProgramCacheKey': ( w, f ) => { w.mid.material.customProgramCacheKey = () => { f(); return 'x'; }; w.each = () => { w.mid.material.needsUpdate = true; }; },
	'video texture update': ( w, f ) => { const t = w.mid.material.map = new T.VideoTexture( { readyState: 4, videoWidth: 1, videoHeight: 1, requestVideoFrameCallback() {}, cancelVideoFrameCallback() {} } ); t.generateMipmaps = false; at( t, 'update', f ); },
	'intersectsFrustum': ( w, f ) => { at( w.mid, 'intersectsFrustum', f ); }, 'LOD.update': ( w, f ) => { const l = new T.LOD(); l.addLevel( new T.Mesh( w.mid.geometry, w.mid.material ) ); at( l, 'update', f ); w.scene.add( l ); }, 'skeleton.update': ( w, f ) => { at( w.skinned().skeleton, 'update', f ); },
	'shadow.updateMatrices': ( w, f ) => { at( w.light.shadow, 'updateMatrices', f ); }, 'shadow.getFrustum': ( w, f ) => { at( w.light.shadow, 'getFrustum', f ); }, 'shadow.getViewport': ( w, f ) => { at( w.light.shadow, 'getViewport', f ); }, 'shadow camera updateProjectionMatrix': ( w, f ) => { at( w.light.shadow.camera, 'updateMatrixWorld', f ); },
	'spot map, updateMatrices': ( w, f ) => { const l = new T.SpotLight(); l.map = tex(); l.position.z = 9; at( l.shadow, 'updateMatrices', f ); w.scene.add( l, l.target ); },
	'BatchedMesh sort': ( w, f ) => { w.batched( f ).castShadow = false; }, 'BatchedMesh sort, casting': ( w, f ) => { w.batched( f ).castShadow = true; }, 'BatchedMesh getMatrixAt, casting': ( w, f ) => { const b = w.batched( null ); b.castShadow = true; at( b, 'getMatrixAt', f ); },
	'info.reset': ( w, f ) => { at( w.r.info, 'reset', f ); }, 'info.update': ( w, f ) => { at( w.r.info, 'update', f ); }, 'renderer.clear': ( w, f ) => { at( w.r, 'clear', f ); }, 'renderer.setRenderTarget': ( w, f ) => { w.glass( T.FrontSide ); at( w.r, 'setRenderTarget', f ); }, 'renderBufferDirect': ( w, f ) => { at( w.r, 'renderBufferDirect', f ); }, 'shadowMap.render': ( w, f ) => { at( w.r.shadowMap, 'render', f ); },
	'nested render': ( w, f ) => { const s2 = new T.Scene(); s2.add( new T.Mesh( new T.BoxGeometry(), new T.MeshBasicMaterial() ) ); s2.onBeforeRender = f; const rt = new T.WebGLRenderTarget( 8, 8 ); w.mid.onBeforeRender = ( r, s, c ) => { const t = r.getRenderTarget(); r.setRenderTarget( rt ); r.render( s2, c ); r.setRenderTarget( t ); }; },
	'bone texture': ( w, f ) => { const k = w.skinned().skeleton; at( k, 'computeBoneTexture', f ); w.each = n => { if ( n === 100 ) k.boneTexture = null; }; },
	'uniform getter': ( w, f ) => { const v = { get value() { f(); return 1; } }; w.mid.material = new T.ShaderMaterial( { vertexShader: 'void main(){gl_Position=vec4(position,1.);}', fragmentShader: 'uniform float k;void main(){gl_FragColor=vec4(k);}' } ); w.mid.material.uniforms.k = v; w.each = () => { w.mid.material.uniformsNeedUpdate = true; }; }
};
const only = process.env.DOOR;
for ( const trans of [ false, true ] ) for ( const door in doors ) if ( ! only || only === door ) for ( const name in edits ) {
	const log = [], canvas = { width: 320, height: 200, clientWidth: 320, clientHeight: 200, style: {}, addEventListener() {}, removeEventListener() {} };
	const r = new T.WebGLRenderer( { canvas, context: makeGL( log, canvas ) } ), scene = new T.Scene(), cam = new T.PerspectiveCamera( 50, 1.6, 0.1, 100 ); cam.position.z = 20; r.shadowMap.enabled = true;
	const light = new T.DirectionalLight(); light.position.set( 1, 2, 9 ); light.castShadow = true; light.shadow.mapSize.set( 16, 16 ); scene.add( light, light.target );
	const g = new T.BoxGeometry(), m = new T.MeshBasicMaterial( { transparent: trans } ), os = []; g.computeBoundingSphere();
	const row = ( g, m, y ) => { for ( let i = 0; i < 20; i ++ ) { const o = new T.Mesh( g, m ); o.castShadow = i % 3 > 0; o.position.set( i % 10 - 5, ( i / 10 | 0 ) + y, 0 ); scene.add( o ); os.push( o ); } };
	const lone = t => { const o = new T.Mesh( new T.SphereGeometry( 1, 6, 4 ), new T.MeshBasicMaterial( { transparent: t } ) ); scene.add( o ); return o; };
	row( g, m, - 3 ); const w = { r, scene, light, mid: lone( false ), each() {} }; row( g, new T.MeshLambertMaterial( { transparent: trans } ), 0 ); w.last = lone( true ); w.last.position.z = 3;
	w.glass = side => { const o = new T.Mesh( new T.SphereGeometry( 1, 6, 4 ), new T.MeshPhysicalMaterial( { transmission: 1, side } ) ); scene.add( o ); return o; };
	w.skinned = () => { const sg = new T.BoxGeometry(), n = 24; sg.setAttribute( 'skinIndex', new T.Uint16BufferAttribute( new Uint16Array( n * 4 ), 4 ) ); sg.setAttribute( 'skinWeight', new T.Float32BufferAttribute( new Float32Array( n * 4 ).fill( 0.25 ), 4 ) ); const b = new T.Bone(), o = new T.SkinnedMesh( sg, new T.MeshBasicMaterial() ); o.add( b ); o.bind( new T.Skeleton( [ b ] ) ); scene.add( o ); return o; };
	w.batched = f => { const o = new T.BatchedMesh( 6, 200, 300, new T.MeshBasicMaterial() ), id = o.addGeometry( new T.BoxGeometry() ); for ( let i = 0; i < 4; i ++ ) o.setMatrixAt( o.addInstance( id ), new T.Matrix4().makeTranslation( i, 0, 0 ) ); if ( f ) o.setCustomSort( l => { l.sort( ( a, b ) => a.z - b.z ); f(); } ); scene.add( o ); return o; };
	let k = 0, fired = 0; const target = os[ 7 ];
	doors[ door ]( w, () => { if ( k === 100 && fired ++ === 0 ) edits[ name ]( g, m, target, cam ); } );
	const res = [];
	for ( ; k < 102; k ++ ) {
		w.each( k ); log.length = 0; let e = ''; try { r.render( scene, cam ); } catch ( x ) { e = x.message; }
		if ( k > 99 ) { let h = 0; for ( const c of JSON.stringify( log.map( l => l.map( x => ArrayBuffer.isView( x ) ? [ ...x ] : x ) ) ) ) h = h * 31 + c.charCodeAt( 0 ) | 0; res.push( h + e ); }
	}
	console.log( trans ? 'transparent' : 'opaque', '|', door, '|', name, '|', fired > 0 ? 'fired' : 'NOT', res.join( ' ' ) );
}
