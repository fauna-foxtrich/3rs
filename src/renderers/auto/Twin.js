// The WebGPU side of attach.js. A spike: what it declines is in `vet*`, each with its reason in `report()`.
// three/webgpu and ShaderChunk are handed in by attach.js: imported here they would make Rollup cut the built files differently.
import { ColorManagement, Color, Matrix4, Vector2, Vector4, Material, ShaderMaterial, Mesh, PlaneGeometry, RenderTarget, Texture, PerspectiveCamera, OrthographicCamera, WebGLCoordinateSystem, WebGPUCoordinateSystem, NoToneMapping, NoColorSpace, SRGBColorSpace, SRGBTransfer, NoBlending, NearestFilter, HalfFloatType, UnsignedByteType, RGBAFormat, PCFShadowMap, PCFSoftShadowMap, AlwaysDepth } from '../../Three.Core.js';

const SCREEN = {}, RESCAN = 60;
const _v2 = new Vector2(), _v2b = new Vector2(), _v4 = new Vector4(), _color = new Color(), _toGPU = /*@__PURE__*/ new Matrix4().set( 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0.5, 0.5, 0, 0, 0, 1 );

class Twin {

	constructor( renderer, parameters, gl, gate, GPU ) {

		this.GPU = GPU;
		this.R = renderer; this.gl = gl; this.gate = gate; this.ctx = renderer.getContext();
		const a = this.attributes = this.ctx.getContextAttributes();
		this.canvas = new OffscreenCanvas( renderer.domElement.width || 1, renderer.domElement.height || 1 );
		this.gpu = new GPU.WebGPURenderer( { canvas: this.canvas, antialias: a.antialias, alpha: a.alpha, depth: a.depth, stencil: a.stencil, powerPreference: a.powerPreference === 'default' ? undefined : a.powerPreference, logarithmicDepthBuffer: parameters.logarithmicDepthBuffer === true } );
		this.gpu._getFallback = null; // no WebGPU: no twin
		this.gpu.toneMapping = NoToneMapping; this.gpu.outputColorSpace = ColorManagement.workingColorSpace; // done in the materials, as WebGL does: see outputContext
		this.refused = parameters.outputBufferType !== undefined && parameters.outputBufferType !== UnsignedByteType ? 'outputBufferType' : parameters.reversedDepthBuffer === true ? 'reversedDepthBuffer' : null;
		this.scenes = new WeakMap(); this.names = []; // what is known of each scene
		this.gpuDrew = new WeakMap(); // target -> [ scene, camera ]: its colour came from WebGPU, its depth did not come
		this.clear = new WeakMap(); // target -> cleared since anything was drawn
		this.depth = 0; this.drawing = false; this.bad = null; this.direct = false; this.where = SCREEN;
		this.cameras = new WeakMap(); this.contexts = new Map(); this.mirrors = new WeakMap(); this.maps = new WeakMap(); this.pmrems = new WeakMap(); this.floats = {};
		this.count = { gpu: 0, gl: 0, bridged: 0, compiled: 0 };

	}

	async init() {

		const { gpu } = this;
		if ( this.refused !== null ) throw new Error( this.refused );
		await gpu.init();
		if ( gpu.backend.compatibilityMode === true ) throw new Error( 'only a WebGPU compatibility adapter' );
		this.device = gpu.backend.device;
		gpu.onError = e => this.die( 'WebGPU error: ' + String( e.message ).slice( 0, 300 ) );
		gpu.onDeviceLost = () => { gpu._isDeviceLost = true; this.die( 'device lost' ); };
		gpu._animation.start = () => {}; // no loop of its own: a frame is a render to the screen
		gpu.facade = this; // what onBeforeRender and the like are handed ( Renderer.js )

		// an object or material met for the first time
		const create = gpu._objects.createRenderObject;
		gpu._objects.createRenderObject = ( ...a ) => { this.bad = this.bad || ( a[ 3 ].isQuadMesh === true || a[ 4 ].isNodeMaterial === true ? null : this.vetObject( a[ 3 ] ) || this.vetMaterial( a[ 4 ] ) ); return create.apply( gpu._objects, a ); };
		const library = gpu.library, from = library.fromMaterial;
		library.fromMaterial = m => m.isLineMaterial === true ? lineMaterial( this.GPU, m ) : from.call( library, m ) || new this.GPU.MeshBasicNodeMaterial(); // the picture of this one is thrown away

		const nodes = gpu._nodes; // also when compiling, which goes on between frames
		for ( const k of [ 'updateEnvironment', 'updateBackground' ] ) { const f = nodes[ k ]; nodes[ k ] = scene => { const back = this.lend( scene ); try { return f.call( nodes, scene ); } finally { back(); } }; }

		const background = gpu._background, update = background.update;
		background.update = ( scene, list, context ) => { // WebGL clears with a colour that is encoded already, and tone maps no sRGB background

			update.call( background, scene, list, context );
			if ( this.direct === false || gpu._callDepth !== 0 ) return;
			const c = context.clearColorValue, a = c.a || 1;
			_color.setRGB( c.r / a, c.g / a, c.b / a ); _color.getRGB( _color, this.R.outputColorSpace );
			c.r = _color.r * a; c.g = _color.g * a; c.b = _color.b * a;

		};

		const g = this.ctx, shader = ( type, text ) => { const s = g.createShader( type ); g.shaderSource( s, text ); g.compileShader( s ); return s; };
		const p = this.program = g.createProgram();
		g.attachShader( p, shader( g.VERTEX_SHADER, '#version 300 es\nvoid main() { gl_Position = vec4( float( ( gl_VertexID << 1 ) & 2 ) * 2. - 1., float( gl_VertexID & 2 ) * 2. - 1., 0., 1. ); }' ) );
		g.attachShader( p, shader( g.FRAGMENT_SHADER, '#version 300 es\nprecision highp float; uniform sampler2D t; out vec4 o; void main() { o = texelFetch( t, ivec2( gl_FragCoord.xy ), 0 ); }' ) );
		g.linkProgram( p );
		this.texture = g.createTexture(); this.vao = g.createVertexArray();
		this.tryBridge();

	}

	/** Does a colour drawn by WebGPU arrive in WebGL as it was? In Chrome on Linux, by its flags, it is black, and takes a way through the processor. */
	tryBridge() {

		const g = this.ctx, fb = g.createFramebuffer(), R = this.R;
		const send = ( format, internal, type, clearValue, out, outType ) => {

			const canvas = new OffscreenCanvas( 4, 4 ), context = canvas.getContext( 'webgpu' ), e = this.device.createCommandEncoder(), t = g.createTexture();
			context.configure( { device: this.device, format, alphaMode: 'premultiplied', toneMapping: { mode: type === g.HALF_FLOAT ? 'extended' : 'standard' } } );
			e.beginRenderPass( { colorAttachments: [ { view: context.getCurrentTexture().createView(), clearValue, loadOp: 'clear', storeOp: 'store' } ] } ).end();
			this.device.queue.submit( [ e.finish() ] );
			g.activeTexture( g.TEXTURE0 ); g.bindTexture( g.TEXTURE_2D, t ); g.bindFramebuffer( g.FRAMEBUFFER, fb ); g.bindBuffer( g.PIXEL_PACK_BUFFER, null ); g.bindBuffer( g.PIXEL_UNPACK_BUFFER, null );
			g.pixelStorei( g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true ); g.pixelStorei( g.UNPACK_COLORSPACE_CONVERSION_WEBGL, g.NONE );
			if ( type === g.HALF_FLOAT ) { g.texStorage2D( g.TEXTURE_2D, 1, internal, 4, 4 ); g.texSubImage2D( g.TEXTURE_2D, 0, 0, 0, g.RGBA, type, canvas ); } else g.texImage2D( g.TEXTURE_2D, 0, internal, g.RGBA, type, canvas ); // as toTarget and toScreen do
			g.framebufferTexture2D( g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, t, 0 ); g.readPixels( 1, 1, 1, 1, g.RGBA, outType, out );
			g.deleteTexture( t ); return out;

		};
		const px = send( 'rgba8unorm', g.RGBA8, g.UNSIGNED_BYTE, [ 0.2, 0.4, 0.1, 0.6 ], new Uint8Array( 4 ), g.UNSIGNED_BYTE );
		const fl = g.getExtension( 'EXT_color_buffer_float' ) === null ? [] : send( 'rgba16float', g.RGBA16F, g.HALF_FLOAT, [ 3.5, 0.25, 12, 1 ], new Float32Array( 4 ), g.FLOAT );
		g.deleteFramebuffer( fb );
		const at = R.getRenderTarget(), face = R.getActiveCubeFace(), level = R.getActiveMipmapLevel(); R.resetState(); R.setRenderTarget( at, face, level );
		this.floatOk = [ 3.5, 0.25, 12, 1 ].every( ( v, i ) => Math.abs( v - fl[ i ] ) < 0.01 ); // see vetTarget
		if ( [ 51, 102, 26, 153 ].some( ( v, i ) => ! ( Math.abs( v - px[ i ] ) <= 1 ) ) ) throw new Error( 'a WebGPU picture does not reach WebGL in this browser ( ' + px.join() + ' )' );

	}

	die( why ) { this.dead = why; this.gate.log.push( 'back to WebGL for good: ' + why ); }

	dispose() { this.dead = 'disposed'; this.ctx.deleteTexture( this.texture ); this.ctx.deleteProgram( this.program ); this.gpu.dispose(); }

	// ---- what WebGPU is not given

	vetMaterial( m ) {

		if ( m.isLineMaterial === true ) return m.worldUnits || m.alphaToCoverage ? 'LineMaterial with worldUnits or alphaToCoverage' : null;
		if ( m.onBeforeCompile !== Material.prototype.onBeforeCompile ) return 'onBeforeCompile';
		if ( this.gpu.library.getMaterialNodeClass( m.type ) === null ) return m.type + ( m.name ? ' ' + m.name : '' );
		if ( m.transmission > 0 ) return 'transmission';
		if ( m.isPointsMaterial === true && ( m.size !== 1 || m.sizeAttenuation === true ) ) return 'size of points';
		if ( this.R.localClippingEnabled === true && m.clippingPlanes !== null && m.clippingPlanes.length > 0 ) return 'clippingPlanes of a material';
		for ( const k in m ) { const t = m[ k ]; if ( t !== null && typeof t === 'object' && t.isTexture === true && t.isRenderTargetTexture === true ) return 'a render target as ' + k; }
		return null;

	}

	vetObject( o ) {

		if ( o.isLineLoop === true ) return 'LineLoop';
		if ( o.customDepthMaterial !== undefined || o.customDistanceMaterial !== undefined ) return 'customDepthMaterial';
		if ( o.isLight === true && ! o._lightNode ) return o.type;
		return null;

	}

	scan( scene, known ) {

		if ( this.gate.chunksEdited() ) return 'ShaderChunk edited';
		if ( scene.overrideMaterial !== null ) { const why = this.vetMaterial( scene.overrideMaterial ); if ( why !== null ) return why; }
		let why = null; known.lights.length = 0; const seen = new Set();
		scene.traverse( o => {

			if ( why !== null ) return;
			why = this.vetObject( o );
			if ( o.isLight === true && o.shadow !== undefined ) known.lights.push( o );
			if ( o.material !== undefined ) for ( const m of Array.isArray( o.material ) ? o.material : [ o.material ] ) if ( m && seen.has( m ) === false ) { seen.add( m ); why = why || this.vetMaterial( m ); }

		} );
		if ( why === null && scene.environment !== null ) for ( const m of seen ) if ( ( m.isMeshLambertMaterial || m.isMeshPhongMaterial ) && ! m.envMap ) return 'scene.environment on MeshLambertMaterial or MeshPhongMaterial';
		return why;

	}

	vetTarget( t ) { // can the picture of this target come from elsewhere?

		const R = this.R;
		if ( t === null ) {

			R.getCurrentViewport( _v4 ); R.getDrawingBufferSize( _v2 );
			return _v4.x !== 0 || _v4.y !== 0 || _v4.z !== _v2.x || _v4.w !== _v2.y || R.getScissorTest() ? 'part of the canvas' : null;

		}
		const x = t.texture;
		if ( t.isWebGLCubeRenderTarget || t.isWebGL3DRenderTarget || t.isWebGLArrayRenderTarget || t.isXRRenderTarget || t.textures.length !== 1 || t.depthTexture !== null || t.stencilBuffer ) return 'kind of render target';
		if ( x.format !== RGBAFormat || x.type !== HalfFloatType && x.type !== UnsignedByteType || x.internalFormat !== null || ColorManagement.getTransfer( x.colorSpace ) === SRGBTransfer && x.colorSpace !== NoColorSpace ) return 'format of render target';
		if ( x.type === HalfFloatType && this.floatOk === false ) return 'half floats do not reach WebGL in this browser';
		if ( R.getActiveCubeFace() !== 0 || R.getActiveMipmapLevel() !== 0 || t.scissorTest || t.viewport.x !== 0 || t.viewport.y !== 0 || t.viewport.z !== t.width || t.viewport.w !== t.height ) return 'part of a render target';
		return null;

	}

	// ---- render

	render( scene, camera ) {

		const R = this.R, target = R.getRenderTarget(), at = target || SCREEN;
		const wiped = this.clear.get( at ); this.clear.delete( at );
		if ( this.depth > 0 ) { if ( this.drawing === true ) this.bad = this.bad || 'render() inside a render'; return this.glRender( scene, camera, at, true ); }
		if ( this.dead === undefined && scene.isScene === true && camera.isArrayCamera !== true && R.xr.enabled === false ) {

			const known = this.known( scene );
			if ( known.why === null ) {

				// drawn over what is there: WebGPU has not got that
				const clears = ( R.autoClear === true && R.autoClearColor === true || wiped !== undefined && wiped.color ) && ( R.autoClear === true && R.autoClearDepth === true || wiped !== undefined && wiped.depth );
				const kind = target === null ? 'screen' : target.texture.type + ':' + target.samples + ':' + target.depthBuffer;
				const why = clears === false ? 'drawn over another picture' : R.clippingPlanes.length > 0 ? 'clippingPlanes' : this.vetTarget( target );
				if ( why !== null ) known.not.add( why );
				else if ( known.ready.has( kind ) ) { if ( this.gpuRender( scene, camera, target, at, known ) === true ) return; } else if ( known.compiling === false ) this.warm( scene, camera, target, kind, known );

			}

		}
		const over = this.gpuDrew.get( at );
		if ( over !== undefined && R.autoClear !== true && ! ( wiped !== undefined && wiped.depth ) && over[ 0 ] !== scene && usesDepth( scene ) ) { // it may want the depth of what WebGPU drew: that is drawn again, here

			const known = this.scenes.get( over[ 0 ] ); known.why = 'its depth is used by a later render';
			const auto = R.autoClear; R.autoClear = true; this.glRender( over[ 0 ], over[ 1 ], at, false ); R.autoClear = auto;

		}
		this.glRender( scene, camera, at, false );

	}

	cleared( color = true, depth = true ) {

		if ( this.depth > 0 ) return;
		const at = this.R.getRenderTarget() || SCREEN, had = this.clear.get( at ) || { color: false, depth: false };
		this.clear.set( at, { color: had.color || color, depth: had.depth || depth } );

	}

	known( scene ) {

		let k = this.scenes.get( scene );
		if ( k === undefined ) { k = { scene: scene.name || 'scene ' + scene.id, why: null, not: new Set(), ready: new Set(), compiling: false, lights: [], frames: 0, gpu: 0 }; this.scenes.set( scene, k ); this.names.push( k ); }
		return k;

	}

	glRender( scene, camera, at, nested ) {

		const known = nested ? undefined : this.scenes.get( scene ), lights = known !== undefined ? known.lights : [];
		for ( const { shadow } of lights ) { // both keep their map in shadow.map

			const mine = this.maps.get( shadow ); if ( mine === undefined ) continue;
			mine.gpu = shadow.map; shadow.map = mine.gl;
			if ( shadow.camera.coordinateSystem !== WebGLCoordinateSystem ) { shadow.camera.coordinateSystem = WebGLCoordinateSystem; shadow.camera.updateProjectionMatrix(); }

		}
		this.depth ++; this.count.gl ++; if ( ! nested ) this.gpuDrew.delete( at );
		try { this.gl.render.call( this.R, scene, camera ); } finally { this.depth --; }
		for ( const { shadow } of lights ) { const mine = this.maps.get( shadow ); if ( mine === undefined ) continue; mine.gl = shadow.map; shadow.map = mine.gpu; }

	}

	/** Shaders and pipelines are made while WebGL goes on drawing. */
	warm( scene, camera, target, kind, known ) {

		const why = known.why = this.scan( scene, known );
		if ( why !== null ) return;
		for ( const { shadow } of known.lights ) this.maps.set( shadow, { gl: shadow.map, gpu: null } );
		known.compiling = true; const from = performance.now(), { gpu } = this;
		this.sync( target ); this.bad = null; this.depth ++; this.drawing = true; this.direct = target === null;
		scene.updateMatrixWorld(); if ( camera.parent === null ) camera.updateMatrixWorld();
		let p; try { p = gpu.compileAsync( scene, this.seen( camera ) ); } finally { this.depth --; this.drawing = false; }
		p.then( () => {

			known.compiling = false;
			if ( this.bad !== null ) known.why = this.bad; else { known.ready.add( kind ); this.count.compiled ++; this.gate.log.push( `${ known.scene } compiled for ${ kind } in ${ ( performance.now() - from ).toFixed( 0 ) } ms` ); }
			this.bad = null;

		}, e => { known.compiling = false; known.why = 'compile: ' + e.message; } );

	}

	gpuRender( scene, camera, target, at, known ) {

		const { gpu, R } = this;
		if ( known.frames ++ % RESCAN === 0 ) { known.why = this.scan( scene, known ); for ( const { shadow } of known.lights ) if ( this.maps.has( shadow ) === false ) this.maps.set( shadow, { gl: shadow.map, gpu: null } ); if ( known.why !== null ) return false; }
		if ( scene.matrixWorldAutoUpdate === true ) scene.updateMatrixWorld();
		if ( camera.parent === null && camera.matrixWorldAutoUpdate === true ) camera.updateMatrixWorld();
		for ( const { shadow } of known.lights ) if ( shadow.camera.coordinateSystem !== WebGPUCoordinateSystem ) { shadow.camera.coordinateSystem = WebGPUCoordinateSystem; shadow.camera.updateProjectionMatrix(); }
		this.sync( target );
		gpu._animation.updateFrame(); // WebGL reads lights, fog and the like at each render, not once a frame
		const calls = gpu.info.render.drawCalls, triangles = gpu.info.render.triangles, auto = scene.matrixWorldAutoUpdate;
		scene.matrixWorldAutoUpdate = false; this.bad = null; this.direct = target === null; this.depth ++; this.drawing = true;
		try { gpu.render( scene, this.seen( camera ) ); } finally { this.depth --; this.drawing = false; scene.matrixWorldAutoUpdate = auto; }
		if ( this.bad !== null || this.dead !== undefined ) { if ( this.bad !== null ) known.why = this.bad; this.gate.log.push( `${ known.scene } back to WebGL: ${ this.bad || this.dead }` ); this.bad = null; return false; }
		if ( target === null ) this.toScreen(); else this.toTarget( target );
		const { render } = R.info; if ( R.info.autoReset === true ) R.info.reset();
		render.frame ++; render.calls += gpu.info.render.drawCalls - calls; render.triangles += gpu.info.render.triangles - triangles;
		if ( R.shadowMap.autoUpdate === false ) R.shadowMap.needsUpdate = false;
		this.gpuDrew.set( at, [ scene, camera ] ); this.count.gpu ++; known.gpu ++;
		return true;

	}

	// ---- what the two share

	/** The app's camera stays as it is: WebGPU gets one of its own, for a depth from 0 to 1. Whatever matrix the app has set is used. */
	seen( camera ) {

		let c = this.cameras.get( camera );
		if ( c === undefined ) { c = camera.isOrthographicCamera === true ? new OrthographicCamera() : new PerspectiveCamera(); c.matrixAutoUpdate = c.matrixWorldAutoUpdate = false; c.coordinateSystem = WebGPUCoordinateSystem; this.cameras.set( camera, c ); }
		c.near = camera.near; c.far = camera.far; c.zoom = camera.zoom; c.layers.mask = camera.layers.mask; c._app = camera;
		c.matrixWorld.copy( camera.matrixWorld ); c.matrixWorldInverse.copy( camera.matrixWorldInverse );
		c.projectionMatrix.multiplyMatrices( _toGPU, camera.projectionMatrix ); c.projectionMatrixInverse.copy( c.projectionMatrix ).invert();
		return c;

	}

	sync( target ) {

		const { gpu, R } = this;
		if ( target === null ) {

			R.getSize( _v2 ); gpu.getSize( _v2b );
			if ( gpu.getPixelRatio() !== R.getPixelRatio() ) gpu.setPixelRatio( R.getPixelRatio() );
			if ( _v2.equals( _v2b ) === false ) gpu.setSize( _v2.x, _v2.y, false );
			gpu.setRenderTarget( null );

		} else gpu.setRenderTarget( this.mirror( target ) );
		R.getClearColor( _color ); gpu.setClearColor( _color, R.getClearAlpha() );
		gpu.toneMappingExposure = R.toneMappingExposure; gpu.sortObjects = R.sortObjects;
		gpu.shadowMap.enabled = R.shadowMap.enabled; gpu.shadowMap.type = R.shadowMap.type === PCFSoftShadowMap ? PCFShadowMap : R.shadowMap.type;
		gpu.contextNode = this.outputContext( target === null ? R.toneMapping : NoToneMapping, target === null ? R.outputColorSpace : null );

	}

	/** Tone mapping and colour space at the end of each material, before blending and before the samples of a pixel are averaged: as WebGL has it. */
	outputContext( toneMapping, colorSpace ) {

		const key = toneMapping + ':' + colorSpace; let c = this.contexts.get( key );
		if ( c !== undefined ) return c;
		if ( this.plain === undefined ) this.plain = this.gpu.contextNode;
		c = this.plain.context( { twin: key, getOutput: ( node, builder ) => {

			const { material } = builder, { output, renderOutput } = this.GPU.TSL;
			if ( material.isMeshNormalMaterial === true || material.isMeshNormalNodeMaterial === true ) { output.assign( node ); return renderOutput( output, NoToneMapping, SRGBColorSpace, false ); } // WebGL writes normals as they are, into any target
			if ( colorSpace === null || builder.renderer.isOutputTarget === false ) return node; // a shadow map, an environment
 let mapped = material.toneMapped !== false;
			if ( material.name === 'Background.material' ) { const b = builder.scene && builder.scene.background; mapped = ! ( b && b.isTexture === true && ColorManagement.getTransfer( b.colorSpace ) === SRGBTransfer ); }
			output.assign( node );
			const out = renderOutput( output, mapped ? toneMapping : NoToneMapping, colorSpace, false );
			out.premultipliedAlpha = material.premultipliedAlpha;
			return out;

		} } );
		this.contexts.set( key, c );
		return c;

	}

	mirror( t ) {

		let m = this.mirrors.get( t );
		if ( m === undefined ) { m = new RenderTarget( t.width, t.height, { type: t.texture.type, format: RGBAFormat, depthBuffer: t.depthBuffer, samples: t.samples > 0 ? 4 : 0, minFilter: NearestFilter, magFilter: NearestFilter, generateMipmaps: false } ); this.mirrors.set( t, m ); t.addEventListener( 'dispose', () => m.dispose() ); }
		if ( m.width !== t.width || m.height !== t.height ) m.setSize( t.width, t.height );
		return m;

	}

	/** An environment that WebGL filtered is copied over; others WebGPU filters itself. Put into the scene for the time of the render. */
	lend( scene ) {

		const { environment, background } = scene;
		if ( environment !== null && environment.isPMREMTexture === true ) scene.environment = this.pmrem( environment );
		if ( background !== null && background.isPMREMTexture === true ) scene.background = this.pmrem( background );
		return () => { scene.environment = environment; scene.background = background; };

	}

	pmrem( texture ) {

		let t = this.pmrems.get( texture ); if ( t !== undefined ) return t.texture;
		const g = this.ctx, props = this.R.properties.get( texture ), levels = texture.mipmaps.length, size = texture.mipmaps[ 0 ].width;
		const maker = new this.GPU.PMREMGenerator( this.gpu ); maker._setSize( size ); t = maker._allocateTarget();
		this.gpu.initRenderTarget( t );
		const to = this.gpu.backend.get( t.texture ).texture, fb = g.createFramebuffer(), bound = g.getParameter( g.READ_FRAMEBUFFER_BINDING ), pack = g.getParameter( g.PIXEL_PACK_BUFFER_BINDING );
		g.bindFramebuffer( g.READ_FRAMEBUFFER, fb ); g.bindBuffer( g.PIXEL_PACK_BUFFER, null );
		for ( let level = 0; level < levels; level ++ ) for ( let face = 0; face < 6; face ++ ) {

			const n = size >> level, half = new Uint16Array( n * n * 4 );
			g.framebufferTexture2D( g.READ_FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_CUBE_MAP_POSITIVE_X + face, props.__webglTexture, level );
			g.readPixels( 0, 0, n, n, g.RGBA, g.HALF_FLOAT, half );
			const px = new BigUint64Array( half.buffer ); for ( let y = 0; y < n; y ++ ) px.subarray( y * n, ( y + 1 ) * n ).reverse(); // WebGPU samples cubes with - x: mirrored, and the faces of x swapped
			this.device.queue.writeTexture( { texture: to, mipLevel: level, origin: [ 0, 0, face < 2 ? 1 - face : face ] }, half, { bytesPerRow: n * 8 }, [ n, n ] );

		}
		g.bindFramebuffer( g.READ_FRAMEBUFFER, bound ); g.bindBuffer( g.PIXEL_PACK_BUFFER, pack ); g.deleteFramebuffer( fb );
		this.pmrems.set( texture, t ); texture.addEventListener( 'dispose', () => t.dispose() );
		return t.texture;

	}

	// ---- the picture, into WebGL

	toScreen() {

		const g = this.ctx, R = this.R;
		g.bindFramebuffer( g.FRAMEBUFFER, null ); g.useProgram( this.program ); g.bindVertexArray( this.vao );
		g.activeTexture( g.TEXTURE0 ); g.bindTexture( g.TEXTURE_2D, this.texture );
		g.pixelStorei( g.UNPACK_FLIP_Y_WEBGL, true ); g.pixelStorei( g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true ); g.pixelStorei( g.UNPACK_ALIGNMENT, 4 ); g.pixelStorei( g.UNPACK_COLORSPACE_CONVERSION_WEBGL, g.NONE );
		g.texParameteri( g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.NEAREST ); g.texParameteri( g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.NEAREST );
		g.texImage2D( g.TEXTURE_2D, 0, g.RGBA8, g.RGBA, g.UNSIGNED_BYTE, this.canvas );
		for ( const k of [ g.BLEND, g.DEPTH_TEST, g.CULL_FACE, g.SCISSOR_TEST, g.STENCIL_TEST, g.POLYGON_OFFSET_FILL, g.SAMPLE_ALPHA_TO_COVERAGE ] ) g.disable( k );
		g.colorMask( true, true, true, true ); g.depthMask( false ); g.viewport( 0, 0, g.drawingBufferWidth, g.drawingBufferHeight );
		g.drawArrays( g.TRIANGLES, 0, 3 );
		R.resetState(); this.count.bridged ++;

	}

	toTarget( t ) { // through a canvas of its format: no other way leads from a WebGPU texture to a WebGL one

		const half = t.texture.type === HalfFloatType, key = half ? 'half' : 'byte', format = half ? 'rgba16float' : 'rgba8unorm';
		let f = this.floats[ key ];
		if ( f === undefined ) {

			const canvas = new OffscreenCanvas( t.width, t.height ), context = canvas.getContext( 'webgpu' );
			context.configure( { device: this.device, format, alphaMode: 'premultiplied', usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC | GPUTextureUsage.RENDER_ATTACHMENT, toneMapping: { mode: half ? 'extended' : 'standard' } } );
			const map = new Texture( canvas ); map.type = t.texture.type; map.premultiplyAlpha = true; map.generateMipmaps = false; map.minFilter = map.magFilter = NearestFilter; map.internalFormat = half ? 'RGBA16F' : 'RGBA8';
			const material = new ShaderMaterial( { uniforms: { map: { value: map } }, vertexShader: 'void main() { gl_Position = vec4( position.xy, 0., 1. ); }', fragmentShader: 'uniform sampler2D map; void main() { gl_FragColor = texelFetch( map, ivec2( gl_FragCoord.xy ), 0 ); }', depthTest: false, depthWrite: false, blending: NoBlending } );
			const quad = new Mesh( new PlaneGeometry( 2, 2 ), material ); quad.frustumCulled = false;
			f = this.floats[ key ] = { canvas, context, map, quad, camera: new OrthographicCamera() };

		}
		if ( f.canvas.width !== t.width || f.canvas.height !== t.height ) { f.canvas.width = t.width; f.canvas.height = t.height; f.map.dispose(); }
		const from = this.gpu.backend.get( this.mirror( t ).texture ).texture, e = this.device.createCommandEncoder();
		e.copyTextureToTexture( { texture: from }, { texture: f.context.getCurrentTexture() }, [ t.width, t.height ] );
		this.device.queue.submit( [ e.finish() ] );
		f.map.needsUpdate = true;
		const R = this.R, { enabled } = R.xr, auto = R.autoClear, frame = R.info.render.frame;
		R.autoClear = true; this.depth ++;
		try { this.gl.render.call( R, f.quad, f.camera ); } finally { this.depth --; R.autoClear = auto; R.xr.enabled = enabled; R.info.render.frame = frame; }
		this.count.bridged ++;

	}

	report() { return { ...this.count, dead: this.dead, log: this.gate.log, scenes: this.names.map( k => ( { scene: k.scene, why: k.why, not: [ ...k.not ], gpu: k.gpu, ready: [ ...k.ready ] } ) ) }; }

}

function usesDepth( scene ) { // a full-screen pass does not

	let uses = false; scene.traverse( o => { if ( o.material !== undefined ) for ( const m of [ o.material ].flat() ) uses = uses || m.depthTest === true && m.depthFunc !== AlwaysDepth; } );
	return uses;

}

function lineMaterial( { Line2NodeMaterial }, m ) { // LineMaterial of the addons is a ShaderMaterial: three's twin for it, reading the same properties

	const n = new Line2NodeMaterial( { dashed: m.dashed === true } );
	for ( const k of [ 'color', 'linewidth', 'opacity', 'transparent', 'side', 'depthTest', 'depthWrite', 'depthFunc', 'polygonOffset', 'polygonOffsetFactor', 'polygonOffsetUnits', 'vertexColors', 'toneMapped', 'dashScale', 'dashSize', 'dashOffset', 'gapSize', 'fog', 'blending', 'stencilWrite', 'visible' ] ) if ( m[ k ] !== undefined ) n[ k ] = m[ k ];
	return n;

}

export { Twin };
