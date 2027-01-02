// Scenes for run.mjs. Each case: ( T, { renderer, rnd } ) => { scene, camera, frame?( f ), draw?( renderer ) }, drawn for FRAMES frames by stock three and by
// this tree. `want`: what the organ must have done here: 'on' ( in every render of `scene` ), the name of a reason, or a function of its counters.
const wall = ( T, mat, S ) => { const floor = new T.Mesh( new T.PlaneGeometry( 30, 30 ), mat ); floor.rotation.x = - Math.PI / 2; S.add( floor ); const g = new T.BoxGeometry( 1.5, 2, 1.5 ), m = []; for ( let i = 0; i < 9; i ++ ) { const b = new T.Mesh( g, mat ); b.position.set( i % 3 * 6 - 6, 1, Math.floor( i / 3 ) * 6 - 6 ); S.add( b ); m.push( b ); } return m; };
const view = ( T, aspect = 16 / 9 ) => { const c = new T.PerspectiveCamera( 50, aspect, .5, 100 ); c.position.set( 3, 11, 18 ); c.lookAt( 0, 0, 0 ); return c; };
const points = ( T, rnd, n, S, { range = 4, power = 20, y = 1.3, wide = 26 } = {} ) => Array.from( { length: n }, () => { const l = new T.PointLight( new T.Color().setHSL( rnd(), .8, .6 ), power, range, 2 ); l.position.set( ( rnd() - .5 ) * wide, y, ( rnd() - .5 ) * wide ); S.add( l ); return l; } );
const spots = ( T, rnd, n, S, { range = 7, penumbra = () => rnd(), angle = () => .2 + rnd() * 1.2 } = {} ) => Array.from( { length: n }, () => { const l = new T.SpotLight( new T.Color().setHSL( rnd(), .8, .6 ), 60, range, angle(), penumbra(), 1.5 ); l.position.set( ( rnd() - .5 ) * 24, 4, ( rnd() - .5 ) * 24 ); l.target.position.set( l.position.x + rnd() * 4 - 2, 0, l.position.z + rnd() * 4 - 2 ); S.add( l, l.target ); return l; } );
const move = ls => f => { for ( const l of ls ) { l.position.x += Math.sin( f * 2 + l.id ) * .7; l.intensity *= 1 + .1 * Math.sin( f + l.id ); } };
const plain = ( make, n = 24, more = {} ) => ( T, { rnd } ) => { const scene = new T.Scene(), mat = make( T ); wall( T, mat, scene ); const ls = points( T, rnd, n, scene, more ); ls.push( ...spots( T, rnd, 8, scene ) ); return { scene, camera: view( T ), frame: move( ls ), ls, mat }; };
const noise = ( T, k ) => { const n = 256, t = new T.DataTexture( Uint8Array.from( { length: n * n * 4 }, ( _, i ) => i % 4 === 3 ? 255 : ( ( i % 4 + 1 ) * k * 37 + ( ( i >> 2 ) * 2654435761 * k >>> 24 ) ) & 255 ), n, n ); t.wrapS = t.wrapT = T.RepeatWrapping; t.repeat.set( 3, 3 ); t.minFilter = T.LinearMipmapLinearFilter; t.magFilter = T.LinearFilter; t.generateMipmaps = true; t.needsUpdate = true; return t; };
const std = T => new T.MeshStandardMaterial( { color: 0xcccccc, roughness: .5, metalness: .2 } );
// the scene of plain( std ), changed by `f`
const but = ( f, n, more ) => ( T, x ) => { const p = plain( std, n, more )( T, x ); return { ...p, ...f( T, p, x ) }; };
// a material that reads `n` storage buffers of its own
const crowd = ( n, { vertex = false, ahead = false, changes = false } = {} ) => ( T, x ) => {

	const m = new T.MeshStandardNodeMaterial( { roughness: .5 } ), { storage, vec4 } = T.TSL, all = Array.from( { length: n }, ( _, i ) => storage( new T.StorageBufferAttribute( new Float32Array( [ i % 3, i % 2, 1, 0 ] ), 4 ), 'vec4', 1 ).toReadOnly() );
	const sum = k => all.slice( 0, k ).reduce( ( a, b ) => a.add( b.element( 0 ) ), vec4( 0 ) ).div( k );
	if ( vertex ) m.positionNode = T.TSL.positionLocal.add( sum( n ).xyz.mul( .2 ) ); else m.colorNode = sum( n );
	const p = plain( () => m )( T, x );
	return { ...p, before: ahead ? () => x.renderer.compileAsync( p.scene, p.camera ) : undefined, frame( f ) { p.frame( f ); if ( changes && ( f === 2 || f === 4 ) ) { m.colorNode = sum( f === 2 ? 3 : n ); m.needsUpdate = true; } } };

};
const reach = ( near, free, wide ) => ( T, { rnd } ) => { const scene = new T.Scene(); wall( T, std( T ), scene ); const ls = [ ...points( T, rnd, near, scene ), ...points( T, rnd, free, scene, { range: 0, power: 3 } ), ...points( T, rnd, wide, scene, { range: 60, power: 3 } ) ]; return { scene, camera: view( T ), frame: move( ls ), ls }; };
// now few lights, now many
const crossings = ( few, many, same ) => ( T, { rnd, renderer, stock } ) => {

	const scene = new T.Scene(), camera = view( T ), { device } = renderer.backend, made = new Set(); let n = 0; const most = {};
	wall( T, std( T ), scene ); wall( T, new T.MeshPhongMaterial( { color: 0x88aacc } ), scene ); const ls = points( T, rnd, 30, scene );
	for ( const k of [ 'createRenderPipeline', 'createShaderModule', 'createBuffer', 'createBindGroup', 'createTexture' ] ) { const f = device[ k ]; device[ k ] = function ( d ) { made.add( k + ' ' + n ); return f.call( this, d ); }; }
	const kept = () => ( { objects: renderer._objects._renderObjects.size, pipelines: renderer._pipelines.caches.size, ...renderer.info.memory } );
	return { scene, camera, frame( f ) { ls[ 0 ].intensity = 20 + f * 30; }, draw( r ) {

		for ( let i = 0; i < 18; i ++, n ++ ) { const on = ( n % 2 ? many : few )( n ); ls.forEach( ( l, k ) => { l.visible = k < on; } ); if ( i === 17 || ! stock ) r.render( scene, camera ); /* stock: only the picture that is compared */ if ( n === 7 ) made.clear(); if ( n < ( same ? 8 : 18 ) ) { const now = kept(); for ( const k in now ) most[ k ] = Math.max( most[ k ] ?? 0, now[ k ] ); } }
		const now = kept(), more = Object.keys( now ).filter( k => now[ k ] > most[ k ] );
		if ( ! stock && ( more.length || same && made.size ) ) throw new Error( 'PILES UP after ' + n + ' renders: ' + more.map( k => `${k} ${most[ k ]} -> ${now[ k ]}` ) + ' made: ' + [ ...made ].slice( 0, 6 ) );

	} };

};
const cam = f => but( ( T, p ) => ( { camera: f( T, p ) } ) );

export const cases = {
	standard: [ plain( std ), 'on' ],
	physical: [ plain( T => new T.MeshPhysicalMaterial( { color: 0x8899aa, roughness: .4, clearcoat: .8, clearcoatRoughness: .2, sheen: .6, sheenColor: 0xff8844, iridescence: .7, anisotropy: .5 } ) ), 'on' ],
	glass: [ ( T, x ) => { const p = plain( std )( T, x ); const g = new T.Mesh( new T.SphereGeometry( 3, 24, 16 ), new T.MeshPhysicalMaterial( { transmission: 1, thickness: 1, roughness: .1, dispersion: .3 } ) ); g.position.set( 1, 3, 6 ); p.scene.add( g ); return p; }, 'on' ],
	phong: [ plain( T => new T.MeshPhongMaterial( { color: 0xcccccc, shininess: 40 } ) ), 'on' ],
	lambert: [ plain( T => new T.MeshLambertMaterial( { color: 0xcccccc } ) ), 'on' ],
	// its steps are softened by fwidth() of each light's angle, which has no meaning in a loop whose lights differ from pixel to pixel
	toon: [ plain( T => new T.MeshToonMaterial( { color: 0xcccccc } ) ), c => c.handled > 0 && c.materials > 0 && c.updates === 0 ],
	nodeMaterial: [ plain( T => { const m = new T.MeshStandardNodeMaterial( { roughness: .5 } ); m.colorNode = T.TSL.positionWorld.fract(); m.normalNode = T.TSL.normalView.add( T.TSL.sin( T.TSL.positionView ).mul( .1 ) ).normalize(); return m; } ), 'on' ],
	// detail textures with mipmaps and derivatives: they belong before the loop over the lights, not in it
	maps: [ plain( T => new T.MeshStandardMaterial( { map: noise( T, 1 ), normalMap: noise( T, 2 ), roughnessMap: noise( T, 3 ), metalnessMap: noise( T, 4 ), metalness: .6 } ) ), 'on' ],
	bump: [ plain( T => new T.MeshPhongMaterial( { bumpMap: noise( T, 1 ), bumpScale: 4, specularMap: noise( T, 3 ) } ) ), 'on' ],
	specularMap: [ plain( T => new T.MeshPhongMaterial( { specularMap: noise( T, 3 ), normalMap: noise( T, 2 ) } ) ), 'on' ],
	lambertBump: [ plain( T => new T.MeshLambertMaterial( { bumpMap: noise( T, 1 ), bumpScale: 3 } ) ), 'on' ],
	clearcoatBump: [ plain( T => new T.MeshPhysicalMaterial( { bumpMap: noise( T, 1 ), bumpScale: 3, clearcoat: 1 } ) ), 'on' ],
	flatMaps: [ plain( T => new T.MeshStandardMaterial( { flatShading: true, normalMap: noise( T, 2 ), side: T.DoubleSide } ) ), 'on' ],
	allMaps: [ plain( T => new T.MeshPhysicalMaterial( { normalMap: noise( T, 2 ), clearcoat: 1, clearcoatMap: noise( T, 5 ), clearcoatNormalMap: noise( T, 6 ), clearcoatRoughnessMap: noise( T, 7 ), sheen: 1, sheenColor: 0xff8844, sheenColorMap: noise( T, 8 ), sheenRoughnessMap: noise( T, 9 ), iridescence: 1, iridescenceMap: noise( T, 10 ), anisotropy: .8, anisotropyMap: noise( T, 11 ), specularColorMap: noise( T, 12 ) } ) ), 'on' ],
	onlyClearcoatMap: [ plain( T => new T.MeshPhysicalMaterial( { roughness: .6, clearcoat: 1, clearcoatNormalMap: noise( T, 6 ) } ) ), 'on' ],
	nodeDerivatives: [ plain( T => { const m = new T.MeshPhysicalNodeMaterial(), { texture, uv, vec3, fwidth } = T.TSL, t = noise( T, 3 ); m.sheenNode = texture( t, uv().mul( 7 ) ).rgb; m.sheenRoughnessNode = fwidth( uv().x.mul( 90 ) ).clamp( .1, 1 ); m.clearcoatNode = texture( t, uv().mul( 5 ) ).g; m.clearcoatRoughnessNode = texture( t, uv().mul( 3 ) ).r; m.clearcoatNormalNode = texture( t, uv().mul( 9 ) ).xyz.sub( .5 ).normalize(); m.specularColorNode = texture( t, uv().mul( 4 ) ).rgb; m.specularIntensityNode = texture( t, uv().mul( 6 ) ).b; m.iorNode = texture( t, uv() ).r.add( 1.2 ); return m; } ), 'on' ],
	flat: [ plain( T => new T.MeshStandardMaterial( { flatShading: true, side: T.DoubleSide, transparent: true, opacity: .7 } ) ), 'on' ],
	// 150 lights in one place: more than the 64 of three's addon, and each must be there
	crowd: [ plain( std, 150, { wide: 1.5, range: 2.2, power: 1.5 } ), c => c.handled > 0 && c.everywhere <= 2 && c.wide < 20 ], // ( everywhere: the camera stands in its light )
	crowdFar: [ plain( std, 150, { wide: 1.5, range: 9, power: .6 } ), 'on' ],
	wideLights: [ plain( std, 40, { range: 11, power: 6 } ), c => c.handled > 0 && c.wide > 10 ],
	huge: [ plain( std, 24, { range: 1000, power: 3 } ), 'on' ],
	onlySpots: [ ( T, { rnd } ) => { const scene = new T.Scene(); wall( T, std( T ), scene ); const ls = spots( T, rnd, 30, scene, { penumbra: () => rnd() < .4 ? 0 : rnd() } ); return { scene, camera: view( T ), frame: move( ls ) }; }, 'on' ],
	spotEdges: [ ( T, { rnd } ) => { const scene = new T.Scene(); wall( T, std( T ), scene ); const ls = spots( T, rnd, 30, scene, { angle: () => [ 1.5707, 2, 2.9, .01, Math.PI / 4 ][ Math.floor( rnd() * 5 ) ], penumbra: () => [ 0, 1, 1.4, 2.5 ][ Math.floor( rnd() * 4 ) ] } ); return { scene, camera: view( T ), frame: move( ls ) }; }, 'on' ],
	mixedRange: [ but( ( T, { scene }, { rnd } ) => { points( T, rnd, 10, scene, { range: 0, power: 8 } ); return {}; } ), 'on' ],
	others: [ but( ( T, { scene, ls } ) => { scene.add( new T.AmbientLight( 0x404050 ), new T.HemisphereLight( 0x8080ff, 0x202020, .5 ) ); const d = new T.DirectionalLight( 0xffffff, .6 ); d.position.set( 4, 9, 3 ); d.castShadow = true; d.shadow.camera.left = d.shadow.camera.bottom = - 14; d.shadow.camera.right = d.shadow.camera.top = 14; scene.add( d ); scene.traverse( o => { if ( o.isMesh ) o.castShadow = o.receiveShadow = true; } ); return {}; } ), 'on' ],
	shadows: [ but( ( T, { scene, ls } ) => { ls[ 0 ].castShadow = ls[ 29 ].castShadow = true; ls[ 0 ].intensity *= 8; ls[ 0 ].distance = 14; ls[ 29 ].intensity *= 4; scene.traverse( o => { if ( o.isMesh ) o.castShadow = o.receiveShadow = true; } ); return {}; } ), c => c.handled === 6 && c.updates === 6 ],
	lightMap: [ but( ( T, { ls } ) => { const t = new T.DataTexture( new Uint8Array( [ 255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255 ] ), 2, 2 ); t.needsUpdate = true; ls[ 26 ].map = t; ls[ 27 ].intensity = 300; ls[ 27 ].map = t; return {}; } ), 'on' ],
	lightColorNode: [ but( ( T, { ls } ) => { ls[ 3 ].colorNode = T.TSL.vec3( 1, 0, 1 ).mul( 40 ); ls[ 27 ].colorNode = T.TSL.Fn( ( [ c ] ) => c.xyy ); return {}; } ), 'on' ],
	ies: [ but( ( T, { scene, ls } ) => { const l = new T.IESSpotLight( 0xffffff, 80, 9, .8, .3 ); l.position.set( 0, 6, 0 ); const t = new T.DataTexture( new Float32Array( 180 ).map( ( _, i ) => i % 20 / 20 ), 180, 1, T.RedFormat, T.FloatType ); t.needsUpdate = true; l.iesMap = t; scene.add( l ); return {}; } ), 'on' ],
	layers: [ but( ( T, { ls, camera } ) => { ls.forEach( ( l, i ) => { if ( i % 3 === 0 ) l.layers.set( 2 ); } ); return { frame( f ) { f % 2 ? camera.layers.enable( 2 ) : camera.layers.disable( 2 ); } }; } ), 'on' ],
	negative: [ but( ( T, { ls } ) => { ls.forEach( ( l, i ) => { if ( i % 4 === 0 ) l.intensity = - 5; } ); ls[ 1 ].distance = - 3; ls[ 2 ].decay = 0; ls[ 3 ].decay = 1; return {}; } ), 'on' ],

	ortho: [ cam( T => { const c = new T.OrthographicCamera( - 16, 16, 9, - 9, .5, 100 ); c.position.set( 3, 11, 18 ); c.lookAt( 0, 0, 0 ); return c; } ), 'on' ],
	orthoBehind: [ cam( T => { const c = new T.OrthographicCamera( - 16, 12, 9, - 7, - 50, 100 ); c.position.set( 1, 2, 3 ); c.lookAt( 0, 0, 0 ); return c; } ), 'on' ],
	inside: [ cam( T => { const c = new T.PerspectiveCamera( 90, 16 / 9, .001, 1e6 ); c.position.set( .5, .6, 3 ); return c; } ), 'on' ],
	offAxis: [ cam( T => { const c = view( T ); c.setViewOffset( 640, 360, 250, 130, 320, 180 ); return c; } ), 'on' ],
	scaled: [ cam( ( T, { scene } ) => { const c = view( T ), g = new T.Group(); g.scale.set( .7, .5, .8 ); scene.add( g ); g.add( c ); return c; } ), 'on' ],
	arrayCamera: [ cam( T => { const a = view( T ), b = view( T ); a.viewport = new T.Vector4( 0, 0, 160, 180 ); b.viewport = new T.Vector4( 160, 0, 160, 180 ); b.position.x = - 6; for ( const c of [ a, b ] ) c.updateMatrixWorld(); const c = new T.ArrayCamera( [ a, b ] ); c.position.copy( a.position ); c.quaternion.copy( a.quaternion ); return c; } ), 'array camera' ],
	skewed: [ cam( T => { const c = view( T ), f = c.updateProjectionMatrix; c.updateProjectionMatrix = function () { f.call( this ); this.projectionMatrix.elements[ 4 ] = .3; this.projectionMatrixInverse.copy( this.projectionMatrix ).invert(); }; c.updateProjectionMatrix(); return c; } ), 'projection' ],
	twoCameras: [ but( ( T, { scene, camera } ) => { const o = new T.OrthographicCamera( - 12, 12, 12, - 12, 1, 60 ); o.position.set( 0, 30, 0 ); o.lookAt( 0, 0, 0 ); return { draw( r ) { r.autoClear = true; r.setViewport( 0, 0, 200, 180 ); r.render( scene, camera ); r.autoClear = false; r.setViewport( 213, 31, 99, 97 ); r.render( scene, o ); r.autoClear = true; r.setViewport( 0, 0, 320, 180 ); } }; } ), 'on' ],
	twice: [ but( ( T, { scene, camera, ls } ) => ( { draw( r ) { r.setScissorTest( true ); r.setScissor( 0, 0, 160, 180 ); r.render( scene, camera ); for ( const l of ls ) { l.intensity *= 3; l.position.z += .5; } r.setScissor( 160, 0, 160, 180 ); r.render( scene, camera ); for ( const l of ls ) { l.intensity /= 3; l.position.z -= .5; } r.setScissorTest( false ); } } ) ), 'on' ],
	target: [ but( ( T, { scene, camera } ) => { const rt = new T.RenderTarget( 131, 77, { samples: 4, type: T.HalfFloatType } ), s = new T.Scene(), q = new T.Mesh( new T.PlaneGeometry( 2, 2 ), new T.MeshBasicMaterial( { map: rt.texture } ) ), o = new T.OrthographicCamera( - 1, 1, 1, - 1, - 1, 1 ); s.add( q ); return { draw( r ) { r.setRenderTarget( rt ); r.render( scene, camera ); r.setRenderTarget( null ); r.render( s, o ); } }; } ), c => c.handled > 0 ],
	// a mirror, drawn in the middle of the outer render: the scene is drawn inside its own render, from another place, and the outer render goes on after it
	nested: [ but( ( T, { scene } ) => { const rt = new T.RenderTarget( 200, 120 ), c = new T.PerspectiveCamera( 70, 200 / 120, .1, 60 ), m = new T.Mesh( new T.PlaneGeometry( 8, 5 ), new T.MeshBasicMaterial( { map: rt.texture } ) ); c.position.set( - 12, 5, - 4 ); c.lookAt( 2, 0, 2 ); m.position.set( - 2, 3, 2 ); m.renderOrder = 1; scene.children.forEach( ( o, i ) => { if ( o.isMesh ) o.renderOrder = i % 2 * 2; } ); scene.add( m ); let deep = false; m.onBeforeRender = r => { if ( deep ) return; deep = true; m.visible = false; const was = r.getRenderTarget(); r.setRenderTarget( rt ); r.render( scene, c ); r.setRenderTarget( was ); m.visible = true; deep = false; }; return {}; } ), c => c.handled === 12 && c.updates === 12 ],
	cube: [ but( ( T, { scene } ) => { const rt = new T.CubeRenderTarget( 64 ), c = new T.CubeCamera( .1, 50, rt ), b = new T.Mesh( new T.SphereGeometry( 2.5, 24, 16 ), new T.MeshBasicMaterial( { envMap: rt.texture } ) ); b.position.set( 0, 4, 5 ); c.position.copy( b.position ); scene.add( b, c ); return { draw( r ) { b.visible = false; c.update( r, scene ); b.visible = true; r.render( scene, this.camera ); } }; } ), 'on' ],
	logDepth: [ plain( std ), 'on', { logarithmicDepthBuffer: true } ],
	reversed: [ plain( std ), 'on', { reversedDepthBuffer: true } ],
	msaa: [ plain( std ), 'on', { antialias: true } ],
	mrt: [ but( ( T, { scene, camera }, { renderer } ) => { const p = new T.RenderPipeline( renderer ), pass = T.TSL.pass( scene, camera ); pass.setMRT( T.TSL.mrt( { output: T.TSL.output, normal: T.TSL.normalView } ) ); p.outputNode = pass.getTextureNode( 'output' ).add( pass.getTextureNode( 'normal' ).mul( .2 ) ); return { draw( r ) { p.render(); } }; } ), c => c.handled > 0 ],
	// drawn somewhere else than where it is: the pixel says nothing about the place
	vertexNode: [ plain( T => { const m = new T.MeshStandardNodeMaterial( { roughness: .6, side: T.DoubleSide } ), { vec4, positionLocal, modelViewProjection } = T.TSL; m.vertexNode = modelViewProjection.mul( vec4( .7, 1.3, 1, 1 ) ).add( vec4( positionLocal.z, 0, 0, 0 ) ); return m; } ), 'on' ],

	// drawn in the picture, but by its place far beside it: the shader must look at all lights
	vertexNodeAway: [ ( T, x ) => { const p = plain( std )( T, x ), { vec4, positionLocal, cameraProjectionMatrix, positionWorld } = T.TSL, m = new T.MeshStandardNodeMaterial( { roughness: .6, side: T.DoubleSide } ); m.contextNode = T.TSL.context( { positionView: T.TSL.cameraViewMatrix.mul( vec4( positionWorld, 1 ) ).xyz } ); m.vertexNode = vec4( positionLocal.xy.mul( .3 ), .1, 1 ); const q = new T.Mesh( new T.PlaneGeometry( 4, 4 ), m ); q.position.set( 40, 1, 10 ); q.frustumCulled = false; p.scene.add( q ); points( T, x.rnd, 1, p.scene, { range: 9, power: 90, wide: 0 } ).forEach( l => l.position.set( 40, 1.5, 12 ) ); return p; }, 'on' ],

	ownLighting: [ ( T, x ) => { class Mine extends T.Lighting {} x.renderer.lighting = new Mine(); return plain( std )( T, x ); }, 'lighting' ],
	ownCreateNode: [ ( T, x ) => { const l = x.renderer.lighting, f = l.createNode; l.createNode = function ( a ) { return f.call( this, a ); }; return plain( std )( T, x ); }, 'lighting' ],
	disabled: [ ( T, x ) => { x.renderer.lighting.enabled = false; return plain( std )( T, x ); }, c => c.handled === 0 ],
	ownLightsNode: [ ( T, x ) => { const p = plain( std )( T, x ), m = new T.MeshStandardNodeMaterial(); m.lightsNode = T.TSL.lights( p.ls.slice( 0, 3 ) ); p.scene.children[ 2 ].material = p.scene.children[ 5 ].material = m; return p; }, c => c.handled > 0 && c.materials > 0 ],
	ownModel: [ ( T, x ) => { const p = plain( std )( T, x ); class Model extends T.LightingModel { direct( { lightColor, lightNode, reflectedLight } ) { reflectedLight.directDiffuse.addAssign( lightColor.mul( lightNode.light.id % 2 ? .1 : .05 ) ); } } const m = new T.MeshStandardNodeMaterial(); m.setupLightingModel = () => new Model(); p.scene.children[ 2 ].material = p.scene.children[ 5 ].material = m; return p; }, c => c.materials > 0 && c.handled > 0 && c.declined === 0 ],
	shadowMaterial: [ ( T, x ) => { const p = plain( std )( T, x ); p.ls[ 0 ].castShadow = true; p.ls[ 0 ].distance = 20; p.ls[ 0 ].intensity = 200; const m = new T.Mesh( new T.PlaneGeometry( 20, 20 ), new T.ShadowMaterial( { opacity: .6 } ) ); m.rotation.x = - Math.PI / 2; m.position.y = .05; m.receiveShadow = true; p.scene.traverse( o => { if ( o.isMesh ) o.castShadow = true; } ); m.castShadow = false; p.scene.add( m ); return p; }, c => c.materials > 0 && c.handled > 0 ],

	// the lights come and go
	comeAndGo: [ but( ( T, { scene, ls } ) => ( { frame( f ) { if ( f === 1 ) ls[ 4 ].visible = false; if ( f === 2 ) scene.remove( ls[ 5 ], ls[ 25 ] ); if ( f === 3 ) { ls[ 4 ].visible = true; scene.add( ls[ 25 ] ); } if ( f === 4 ) ls[ 6 ].distance = 0; if ( f === 5 ) { ls[ 6 ].distance = 9; ls[ 7 ].castShadow = true; } } } ) ), 'on' ],
	grows: [ ( T, { rnd, renderer, stock } ) => { const scene = new T.Scene(); wall( T, std( T ), scene ); points( T, rnd, 30, scene ); return { scene, camera: view( T ), frame( f ) { if ( f === 2 ) points( T, rnd, 60, scene ); if ( f === 4 ) points( T, rnd, 100, scene, { power: 5 } ); if ( f === 5 && ! stock && renderer.info.memory.storageAttributes !== 1 ) throw new Error( 'the buffers that were too small are kept' ); } }; }, c => c.handled > 0 && c.declined === 0 && c.grown === 2 ],
	// 20, 14 ( stays ), 9 ( ends ), 14 ( stays off ), 20, all without a range
	threshold: [ ( T, { rnd } ) => { const scene = new T.Scene(); wall( T, std( T ), scene ); const ls = points( T, rnd, 20, scene ), n = [ 20, 14, 9, 14, 20, 20 ]; return { scene, camera: view( T ), frame( f ) { ls.forEach( ( l, i ) => { l.visible = i < n[ f ]; if ( f === 5 ) l.distance = 0; } ); } }; }, c => c.handled === 4 && c.reasons.few === 1, {}, { on: 16, off: 10 } ],
	// over the threshold and back 54 times. Nothing may pile up, and with the same lights each time nothing is made any more from the fourth time on ( three makes it all anew )
	crossings: [ crossings( () => 5, () => 20, true ), c => c.handled === 54 && c.declined === 0, {}, { on: 16, off: 10 } ],
	crossingsUneven: [ crossings( n => 2 + n / 2 % 7, n => 17 + n % 11, false ), c => c.handled === 54 && c.declined === 0, {}, { on: 16, off: 10 } ],
	// how far they reach counts: [ near, without a range, with a range as large as the scene ]
	far23: [ reach( 0, 23, 0 ), 'few', {}, { on: 16, off: 10 } ],
	far24: [ reach( 0, 24, 0 ), c => c.handled === 6 && c.everywhere === 24 && c.listed === 0, {}, { on: 16, off: 10 } ],
	farRanged23: [ reach( 0, 0, 23 ), 'few', {}, { on: 16, off: 10 } ],
	farRanged24: [ reach( 0, 0, 24 ), 'on', {}, { on: 16, off: 10 } ],
	farMixed17: [ reach( 11, 6, 0 ), 'few', {}, { on: 16, off: 10 } ],
	farMixed18: [ reach( 12, 3, 3 ), 'on', {}, { on: 16, off: 10 } ],
	near15: [ reach( 15, 0, 0 ), 'few', {}, { on: 16, off: 10 } ],
	near16: [ reach( 16, 0, 0 ), 'on', {}, { on: 16, off: 10 } ],
	// 16 that come together and go apart again: it stays
	together: [ ( T, x ) => { const p = reach( 16, 0, 0 )( T, x ), at = p.ls.map( l => l.position.clone() ); return { ...p, frame( f ) { p.ls.forEach( ( l, i ) => { l.position.copy( at[ i ] ).multiplyScalar( f % 2 ? .1 : 1 ); l.position.y = 1.3; } ); } }; }, 'on', {}, { on: 16, off: 10 } ],
	few: [ plain( std, 3 ), 'few', {}, { on: 16, off: 10 } ],
	stillObjects: [ but( ( T, { ls } ) => ( { frame( f ) { ls[ 0 ].position.set( f * 3 - 8, 1.5, 4 ); ls[ 0 ].intensity = 60; } } ) ), 'on' ],
	movedObjects: [ but( ( T, { scene } ) => ( { frame( f ) { scene.children.forEach( ( o, i ) => { if ( o.isMesh && i > 0 && i % 2 ) { o.position.y += .3; o.rotation.y = f; } } ); } } ) ), 'on' ],
	camera: [ but( ( T, { camera } ) => ( { frame( f ) { camera.position.x = f * 4 - 10; camera.lookAt( 0, 0, 0 ); camera.fov = 40 + f * 8; camera.updateProjectionMatrix(); } } ) ), 'on' ],
	// a static bundle keeps what it was recorded with; the objects beside it go on
	bundle: [ ( T, x ) => { const p = plain( std )( T, x ), g = new T.BundleGroup(); g.add( ...p.scene.children.filter( o => o.isMesh ).slice( 3, 8 ) ); p.scene.add( g ); return p; }, 'on' ],
	bundleLater: [ ( T, x ) => { const p = plain( std )( T, x ), g = new T.BundleGroup(); g.add( ...p.scene.children.filter( o => o.isMesh ).slice( 0, 6 ) ); p.scene.add( g ); return { ...p, frame( f ) { p.frame( f ); if ( f === 3 ) points( T, x.rnd, 12, p.scene ); } }; }, 'on' ],
	// pipelines made ahead are the ones the first frame needs
	compiled: [ but( ( T, { scene, camera }, { renderer } ) => ( { before: () => renderer.compileAsync( scene, camera ) } ) ), c => c.handled > 0 && c.declined === 0 && c.late === 0 ],
	compiledFew: [ ( T, x ) => { const p = plain( std, 2 )( T, x ); p.ls.slice( 3 ).forEach( l => { l.visible = false; } ); return { ...p, before: () => x.renderer.compileAsync( p.scene, p.camera ) }; }, c => c.handled === 0 && c.late === 0, {}, { on: 16, off: 10 } ],
	// storage buffers: the fragment stage of a device has room for 8 unless more is asked for, and ours is one
	storage6: [ crowd( 6 ), c => c.handled > 0 && c.full === 0 && c.materials === 0 ],
	storage7: [ crowd( 7 ), c => c.handled > 0 && c.full === 0 && c.materials === 0 ],
	storage8: [ crowd( 8 ), c => c.handled > 0 && c.full === 1 && c.materials > 0 && c.loops === 0 ],
	storage8compiled: [ crowd( 8, { ahead: true } ), c => c.handled > 0 && c.full === 0 && c.materials > 0 && c.late === 0 ],
	storageVertex: [ crowd( 8, { vertex: true } ), c => c.handled > 0 && c.full === 0 && c.materials === 0 ],
	storageMore: [ crowd( 8 ), c => c.handled > 0 && c.full === 0 && c.materials === 0, { limits: { maxStorageBuffersPerShaderStage: 9 } } ],
	// the material becomes smaller, and larger again
	storageChanges: [ crowd( 8, { changes: true } ), c => c.handled === 6 && c.full === 2 && c.materials > 0 ],
	volume: [ but( ( T, { scene } ) => { const m = new T.VolumeNodeMaterial(); m.steps = 6; m.scatteringNode = () => T.TSL.float( .2 ); const b = new T.Mesh( new T.BoxGeometry( 8, 5, 8 ), m ); b.position.y = 2.5; scene.add( b ); return {}; }, 12 ), c => c.handled > 0 && c.materials > 0 ],
	instanced: [ but( ( T, { scene, mat } ) => { const m = new T.InstancedMesh( new T.SphereGeometry( .6, 12, 8 ), mat, 30 ), a = new T.Matrix4(); for ( let i = 0; i < 30; i ++ ) m.setMatrixAt( i, a.makeTranslation( i % 6 * 4 - 10, 1, Math.floor( i / 6 ) * 4 - 8 ) ); scene.add( m ); return {}; } ), 'on' ],
	group: [ ( T, { rnd } ) => { const scene = new T.Group(); wall( T, std( T ), scene ); points( T, rnd, 30, scene ); return { scene, camera: view( T ) }; }, 'on' ],
	// a light that comes or goes is a row in our buffer: none of the lit objects is made anew for it ( stock makes them all )
	comesAndGoes: [ ( T, { rnd, renderer, stock } ) => {

		const scene = new T.Scene(), mat = std( T ); for ( let i = 0; i < 12; i ++ ) wall( T, mat, scene ); points( T, rnd, 30, scene );
		const extra = new T.PointLight( 0xffffff, 40, 9, 2 ), objects = renderer._objects, { backend } = renderer, create = objects.createRenderObject, build = backend.createNodeBuilder; extra.position.set( 0, 3, 3 ); let made = 0, built = 0;
		objects.createRenderObject = function () { made ++; return create.apply( this, arguments ); }; backend.createNodeBuilder = function () { built ++; return build.apply( this, arguments ); };
		return { scene, camera: view( T ), frame( f ) { if ( f === 2 ) { made = built = 0; scene.add( extra ); } if ( f === 4 ) scene.remove( extra ); if ( f === 5 && ! stock && made + built > 0 ) throw new Error( `BUILT ANEW: ${made} objects, ${built} shaders` ); } };

	}, 'on' ],
	meshRoot: [ ( T, { rnd } ) => { const scene = new T.Mesh( new T.BoxGeometry(), std( T ) ); wall( T, std( T ), scene ); points( T, rnd, 30, scene ); return { scene, camera: view( T ) }; }, 'scene' ],
	environment: [ but( ( T, { scene } ) => { const t = new T.DataTexture( new Uint8Array( 32 * 16 * 4 ).map( ( _, i ) => i % 4 === 3 ? 255 : i / 9 % 255 ), 32, 16 ); t.mapping = T.EquirectangularReflectionMapping; t.needsUpdate = true; scene.environment = t; scene.environmentIntensity = .4; scene.fog = new T.Fog( 0x223344, 10, 40 ); return {}; } ), 'on' ],
	switchedOff: [ plain( std ), c => c.handled === 0 && c.declined === 0, {}, {}, [ 'lights' ] ],

	// a scene by lot: materials, camera, lights that move, change, come and go. --only random --seeds N
	random: [ ( T, { rnd, renderer } ) => {

		const pick = a => a[ Math.floor( rnd() * a.length ) ], scene = new T.Scene(), mats = [ std( T ), new T.MeshPhongMaterial( { bumpMap: noise( T, 1 ), bumpScale: 3 } ), new T.MeshLambertMaterial( { color: 0xaaccee } ), new T.MeshPhysicalMaterial( { clearcoat: .7, sheen: .5, sheenColor: 0xff9966, roughness: .4, normalMap: noise( T, 2 ) } ), new T.MeshToonMaterial(), new T.MeshStandardMaterial( { transparent: true, opacity: .6, side: T.DoubleSide, flatShading: true } ) ];
		const objects = wall( T, pick( mats ), scene ); for ( const o of objects ) { o.material = pick( mats ); o.castShadow = o.receiveShadow = true; }
		const ls = [ ...points( T, rnd, 2 + Math.floor( rnd() * 60 ), scene, { range: pick( [ 1, 4, 12 ] ), power: 8 } ), ...spots( T, rnd, 2 + Math.floor( rnd() * 20 ), scene, { range: pick( [ 5, 20 ] ), penumbra: () => pick( [ 0, 1, rnd() ] ) } ) ];
		const camera = rnd() < .3 ? new T.OrthographicCamera( - 14, 14, 8, - 8, pick( [ - 20, .1 ] ), 80 ) : new T.PerspectiveCamera( pick( [ 30, 60, 110 ] ), 16 / 9, pick( [ .01, .5, 3 ] ), pick( [ 40, 1e4 ] ) );
		const look = () => { camera.position.set( rnd() * 16 - 8, 1 + rnd() * 12, 4 + rnd() * 14 ); camera.lookAt( rnd() * 6 - 3, 0, rnd() * 6 - 3 ); }; look();
		const other = view( T ), twice = rnd() < .3;
		return { scene, camera, frame( f ) {

			if ( f === 0 ) return;
			if ( rnd() < .5 ) look();
			for ( const l of ls ) { const w = rnd(); if ( w < .5 ) l.position.x += rnd() * 2 - 1; else if ( w < .6 ) l.visible = ! l.visible; else if ( w < .65 ) l.distance = pick( [ 0, 2, 9, 60 ] ); else if ( w < .7 ) l.intensity = rnd() * 30; }
			if ( rnd() < .2 ) { const l = pick( ls ); l.castShadow = ! l.castShadow; }
			if ( rnd() < .3 ) { const l = pick( ls ); l.parent ? l.removeFromParent() : scene.add( l ); }
			for ( const o of objects ) if ( rnd() < .3 ) o.position.y = rnd() * 2;
			if ( rnd() < .2 ) pick( objects ).material = pick( mats );

		}, draw( r ) { r.render( scene, camera ); if ( twice ) { r.autoClear = false; r.setViewport( 200, 10, 110, 70 ); r.render( scene, other ); r.setViewport( 0, 0, 320, 180 ); r.autoClear = true; } } };

	}, c => c.handled > 0 || c.reasons.few > 0 || c.declined === 0, {}, { on: 12, off: 8 } ],
};
