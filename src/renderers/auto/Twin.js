// The WebGPU side of attach.js. A spike: what it declines is in `vet*`, each with its reason in `report()`.
// three/webgpu and ShaderChunk are handed in by attach.js: imported here they would make Rollup cut the built files differently.
import { Clock } from './Clock.js';
import { shareUploads } from './uploads.js';
import { MEMORY, need } from './memory.js';
import { GLSLMaterials, NOT_YET } from './glsl/GLSLMaterials.js';
import { recordShown, userRan } from '../../wasm/record.js';
import { materialWritten } from '../../wasm/pipestate.js';
import { ColorManagement, Scene, CustomBlending, OneFactor, OneMinusSrcAlphaFactor, NormalBlending, Color, Matrix4, Vector2, Vector4, Material, ShaderMaterial, Mesh, PlaneGeometry, RenderTarget, Texture, ExternalTexture, PointLight, FloatType, RedFormat, PerspectiveCamera, OrthographicCamera, WebGLCoordinateSystem, WebGPUCoordinateSystem, NoToneMapping, NoColorSpace, SRGBColorSpace, SRGBTransfer, NoBlending, NearestFilter, HalfFloatType, UnsignedByteType, RGBAFormat, PCFShadowMap, PCFSoftShadowMap, AlwaysDepth } from '../../Three.Core.js';

const SCREEN = {}, RESCAN = 60, SOON = 6, LATER = 300, CLEAN = 200 /* renders */, OWN_SHADOW = 'customDepthMaterial: ', ONLY_SHADOW = 1 << 31; // a layer that only the cameras of shadows see
const _toGL = /*@__PURE__*/ new Matrix4(), _v2 = new Vector2(), _v2b = new Vector2(), _v4 = new Vector4(), _color = new Color(), _toGPU = /*@__PURE__*/ new Matrix4().set( 1, 0, 0, 0, 0, - 1, 0, 0, 0, 0, 0.5, 0.5, 0, 0, 0, 1 ); // depth from 0 to 1, and upside down: the samples of a pixel lie mirrored in y in the two, and so its edges come out as WebGL's

const writesNothing = m => m.colorWrite === false && m.depthWrite === false;

class Twin {

	constructor( renderer, parameters, gl, gate, GPU, device ) {

		this.GPU = GPU;
		this.R = renderer; this.gl = gl; this.gate = gate; this.ctx = renderer.getContext();
		const a = this.attributes = this.ctx.getContextAttributes();
		this.canvas = new OffscreenCanvas( renderer.domElement.width || 1, renderer.domElement.height || 1 );
		this.gpu = new GPU.WebGPURenderer( { canvas: this.canvas, device, antialias: a.antialias, alpha: true, depth: a.depth, stencil: a.stencil, logarithmicDepthBuffer: parameters.logarithmicDepthBuffer === true } );
		this.gpu._getFallback = null; // no WebGPU: no twin
		this.gpu.toneMapping = NoToneMapping; this.gpu.outputColorSpace = ColorManagement.workingColorSpace; // done in the materials, as WebGL does: see outputContext
		this.refused = parameters.outputBufferType !== undefined && parameters.outputBufferType !== UnsignedByteType ? 'outputBufferType' : parameters.reversedDepthBuffer === true ? 'reversedDepthBuffer' : null;
		this.scenes = new WeakMap(); this.all = new WeakMap(); this.names = []; this.offenders = new Set(); this.late = false; // what is known of each scene
		this.loans = new WeakMap(); // see lent
		this.slots = new Map(); this.dark = false; this.turn = 0; // see caster
		this.gpuDrew = new WeakMap(); // target -> [ scene, camera, known, lent, did its depth come too? ]: its colour came from WebGPU
		this.broken = new WeakSet(); // objects whose pipeline failed
		this.deep = new WeakSet(); // targets whose depth a later render has asked for
		this.clear = new WeakMap(); // target -> cleared since anything was drawn
		this.depth = 0; this.drawing = false; this.mixing = false; this.bad = null; this.direct = false; this.where = SCREEN;
		this.cameras = new WeakMap(); this.contexts = new Map(); this.mirrors = new WeakMap(); this.maps = new WeakMap(); this.pmrems = new WeakMap(); this.floats = {};
		this.stumbles = 0; this.pausedUntil = 0;
		this.undo = [];
		this.clock = gate.timed ? new Clock( this ) : null;
		this.count = { built: 0, casters: 0, lent: 0, late: 0, draws: 0, gpu: 0, gl: 0, mixed: 0, bridged: 0, compiled: 0 };

	}

	async init() {

		const { gpu } = this;
		if ( this.refused !== null ) throw new Error( this.refused );
		await gpu.init(); gpu.maxCompilingPipelines = 4; // sixteen at once freeze the page for seconds
		if ( gpu.backend.compatibilityMode === true ) throw new Error( 'only a WebGPU compatibility adapter' );
		this.device = gpu.backend.device;
		this.held = this.device.held; this.held.twins ++; this.most = this.gate.memory || MEMORY;
		this.device.onuncapturederror = null; this.failed = e => this.stumble( String( e.error.message ).slice( 0, 300 ) ); this.device.addEventListener( 'uncapturederror', this.failed ); // the device is shared, so all go back
		gpu.onDeviceLost = () => {}; this.device.lost.then( () => { gpu._isDeviceLost = true; if ( this.dead === undefined ) this.die( 'device lost' ); } ); // also one that somebody has destroyed, of which three says nothing
		gpu._animation.start = () => {}; // no loop of its own: a frame is a render to the screen
		gpu.lendEnvironment = t => t.isPMREMTexture === true ? this.pmrem( t ) : t;
		gpu.facade = this; // what onBeforeRender and the like are handed ( Renderer.js )

		// an object or material met for the first time
		const create = gpu._objects.createRenderObject;
		gpu._objects.createRenderObject = ( ...a ) => {

			const [ , , , o, m ] = a, why = o.isQuadMesh === true || m.isNodeMaterial === true ? null : this.vetObject( o ) || this.vetMaterial( m, o );
			if ( why !== null ) { this.bad = this.bad || why; this.offenders.add( o ); }
			if ( m.isShadowPassMaterial !== true ) this.count.built ++; return create.apply( gpu._objects, a );

		};
		const pipelines = gpu._pipelines, { isReady } = pipelines; // three leaves out what is still being compiled for another render: no picture to show
		pipelines.isReady = o => {

			const is = isReady.call( pipelines, o );
			if ( gpu.backend.pipelineFailed !== true || ! o.pipeline || gpu.backend.get( o.pipeline ).error !== true ) { if ( is === false ) this.late = true; return is; }
			this.broken.add( o.object ); this.offenders.add( o.object ); // three would leave it out from now on
			this.bad = this.bad || `WebGPU built no pipeline for ${ o.material.name || o.material.type } of ${ o.object.name || o.object.type + ' ' + o.object.id } ( ${ o.context.textures === null ? 'screen' : o.context.width + 'x' + o.context.height }, the console has the error )`; return false;

		};
		const library = gpu.library, from = library.fromMaterial;
		library.fromMaterial = m => m.isLineMaterial === true && lineMaterial( this.GPU, m ) || from.call( library, m ) || new this.GPU.MeshBasicNodeMaterial(); // the picture of this one is thrown away

		const glsl = this.glsl = new GLSLMaterials( this.GPU, this.R ); const { wants } = glsl; glsl.wants = m => m.isLineMaterial !== true && wants.call( glsl, m ); glsl.lend = v => this.lent( v ); glsl.always = 4 << 20; glsl.install( gpu ); this.uploads = shareUploads( gpu, this.R ); gpu.backend.keepsArrays = true; gpu.sortsAsWebGL = true;
		for ( const [ k, n ] of [ [ 'copyTextureToTexture', 1 ], [ 'copyFramebufferToTexture', 0 ] ] ) { const R = this.R, f = R[ k ]; const own = R[ k ] = ( ...a ) => { const t = a[ n ] && a[ n ].renderTarget; if ( t ) this.touched( t ); return f.apply( R, a ); }; this.undo.push( () => { if ( R[ k ] === own ) R[ k ] = f; } ); }
	 this.gate.translate = this.gate.translate || ( ( m, o, scene ) => glsl.translate( m, o, scene ) );

		const lists = gpu._renderLists, { get } = lists, none = gpu.lighting.createNode();
		lists.get = ( ...a ) => { const l = get.apply( lists, a ); if ( l.twin !== true ) { l.twin = true; const push = l.pushLight; l.pushLight = light => { if ( this.dark === false && this.GPU.knows( light ) === true ) push.call( l, this.slots.get( light ) || light ); }; } return l; };
		this.unlit = m => isUnlit( m ) ? none : null; // for lights.js: what no light falls on is not built anew when a light comes or goes

		const nodes = gpu._nodes; // also when compiling, which goes on between frames
		for ( const k of [ 'updateEnvironment', 'updateBackground' ] ) { const f = nodes[ k ]; nodes[ k ] = scene => { const back = this.lend( scene ); try { return f.call( nodes, scene ); } finally { back(); } }; }

		const background = gpu._background, update = background.update;
		background.update = ( scene, list, context ) => { // WebGL clears with a colour that is encoded already, and tone maps no sRGB background

			update.call( background, scene, list, context );
			if ( gpu._callDepth !== 0 || this.direct === false && this.mixing !== true ) return;
			const c = context.clearColorValue, a = c.a || 1;
			if ( this.mixing === true ) { c.r = c.g = c.b = c.a = 0; return; } // WebGL draws the background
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

	/** An error of WebGPU: the picture may be wrong, so WebGL draws from here on, and after a while WebGPU is tried again. Four times, each pause longer. One that follows within the same second is of the same kind. */
	stumble( why ) {

		const now = performance.now(); if ( now < this.pausedUntil ) return;
		if ( ++ this.stumbles > 4 ) return this.die( 'WebGPU error: ' + why );
		this.pausedUntil = now + 1000 * 3 ** ( this.stumbles - 1 ); this.gate.log.push( `back to WebGL for a while: ${ why }` );

	}

	die( why ) { this.dead = why; this.gate.log.push( 'back to WebGL for good: ' + why ); }

	dispose() { this.dead = 'disposed'; this.held.twins --; for ( const undo of this.undo ) undo(); if ( this.clock !== null ) this.clock.dispose(); this.device.removeEventListener( 'uncapturederror', this.failed ); this.ctx.deleteTexture( this.texture ); this.ctx.deleteProgram( this.program ); this.gpu.dispose(); }

	/** The scenes seen so far that are still there. */
	met() { const all = []; for ( const r of this.names ) { const a = r.deref(); if ( a !== undefined ) all.push( a ); } return all; }

	/** More memory than it may have: all of it goes, and WebGL draws alone. What is asked for after that comes from a new twin, if one of the scenes fits again. */
	leave() {

		const { gate, device, held } = this, mb = held.bytes / 2 ** 20;
		for ( const all of this.met() ) if ( all.ready.size > 0 || all.compiling ) gate.big.set( all.of, this.needs( all.of ) );
		gate.log.push( `${ mb.toFixed( 0 ) } MB for WebGPU, and ${ ( this.most / 2 ** 20 ).toFixed( 0 ) } are allowed: back to WebGL` );
		gate.twin = null; this.dispose(); this.GPU.leave( device );
		let n = 0; gate.start = scene => { const was = gate.big.get( scene ); if ( was === undefined || ++ n % LATER === 0 && this.needs( scene ) < was / 2 ) gate.begin(); };

	}

	needs( scene, gpu = null ) { this.R.getDrawingBufferSize( _v2 ); return need( scene, gpu !== null && this.count.gpu > 0 ? 0 : _v2.x * _v2.y, gpu ); } // ( its canvas is made with the first picture )

	/** Is there room for what this scene needs and WebGPU has not got? One that had none has to become much smaller. */
	fits( scene, all ) {

		const { big, log } = this.gate, was = big.get( scene );
		if ( was !== undefined && ++ all.out % LATER !== 0 ) return false;
		const full = this.needs( scene ); if ( was !== undefined && full >= was / 2 ) return false;
		const more = this.needs( scene, this.gpu );
		if ( this.held.bytes + more <= this.most ) { big.delete( scene ); return true; }
		big.set( scene, full ); log.push( `${ all.scene } needs ${ ( more / 2 ** 20 ).toFixed( 0 ) } MB more for WebGPU, and ${ ( this.most / 2 ** 20 ).toFixed( 0 ) } are allowed: it stays on WebGL` );
		return false;

	}

	/** A light's map. An app may have a function of its own in place of WebGL's shadowMap.render(), which shows and hides objects for the shadow of each light: it is called here too, light by light. */
	castShadow( node, frame ) {

		const map = this.R.shadowMap, { light } = node; if ( map.render === map._render || map.render.__3rsObserver === true ) { node.renderShadow( frame ); return; }
		let done = false; map._instead = lights => { if ( lights.includes( light ) ) { done = true; recordShown(); userRan(); node.renderShadow( frame ); } };
		recordShown(); try { map.render( [ light ], frame.scene, frame.camera._app || frame.camera ); } finally { map._instead = null; userRan(); }
		if ( done === false ) node.renderShadow( frame );

	}

	// ---- what WebGPU is not given

	// what one object can be taken out for, and drawn by WebGL into the same picture ( see mix )
	vetMaterial( m, o ) {

		if ( m.transmission > 0 ) return 'transmission';
		if ( this.glsl.all === true && m.isNodeMaterial !== true && m.isLineMaterial !== true || m.isShaderMaterial === true && m.isLineMaterial !== true || m.onBeforeCompile !== Material.prototype.onBeforeCompile ) return this.translate( m, o );
		if ( m.isLineMaterial === true ) return m.worldUnits || m.alphaToCoverage ? 'LineMaterial with worldUnits or alphaToCoverage' : null;
		if ( m.onBeforeCompile !== Material.prototype.onBeforeCompile ) return 'onBeforeCompile';
		if ( this.gpu.library.getMaterialNodeClass( m.type ) === null ) return m.type + ( m.name ? ' ' + m.name : '' );
		if ( m.isPointsMaterial === true && ( m.size !== 1 || m.sizeAttenuation === true ) ) return 'size of points';
		if ( this.R.localClippingEnabled === true && m.clippingPlanes !== null && m.clippingPlanes.length > 0 ) return 'clippingPlanes of a material';
		for ( const k in m ) { const t = m[ k ]; if ( t !== null && typeof t === 'object' && t.isTexture === true && t.isRenderTargetTexture === true && ! ( k === 'envMap' && t.isPMREMTexture === true && m.isMeshStandardMaterial === true ) ) return 'a render target as ' + k; else if ( t !== null && typeof t === 'object' && t.isTexture === true && this.onlyThere( t ) ) return 'a picture that is let go after the upload'; }
		return null;

	}

	/** Has WebGL got this texture, and nobody else any more? */
	onlyThere( t ) {

		if ( t.isRenderTargetTexture === true || t.version === 0 || t.mipmaps && t.mipmaps.length > 0 ) return false;
		const i = Array.isArray( t.image ) ? t.image[ 0 ] : t.image, { backend } = this.gpu;
		return ( i === null || i === undefined || i.data === null || i.width === 0 ) && this.R.properties.get( t ).__webglTexture !== undefined && ( backend.has( t ) === false || backend.get( t ).texture === undefined || this.gpu._textures.get( t ).version !== t.version );

	}

	/** The app's own GLSL: a node material, or a string that says why not. NOT_YET is no verdict: WebGL has to draw it once. */
	translate( m, o ) {

		const made = this.gate.translate( m, o, this.scanned ); return typeof made === 'string' ? made : null;

	}

	vetObject( o ) {

		if ( this.broken.has( o ) ) return 'its pipeline failed';
		if ( o.isLineLoop === true ) return 'LineLoop';
		if ( o.geometry !== undefined && letGo( o.geometry ) ) return 'arrays that are let go after the upload';
		if ( o.customDepthMaterial !== undefined || o.customDistanceMaterial !== undefined ) { const why = this.glsl.caster( o, this.points ); if ( why !== null ) return OWN_SHADOW + why; }
		if ( o.isLight === true && this.glsl.all !== true && this.GPU.knows( o ) === false ) return o.type;
		return null;

	}

	/** Sorts the objects. What was found while some only wait for WebGL to compile them is no verdict: WebGL draws this frame, and they are looked at again. False: not by WebGPU now. */
	judge( scene, known ) {

		const why = this.scan( scene, known, known.frames > 1 ), waits = why !== null && known.waiting.size > 0;
		this.leaves( known, waits ? null : why ); known.next = waits ? 0 : known.frames + ( known.waiting.size > 0 ? SOON : RESCAN );
		if ( waits ) known.waiting.clear();
		return why === null;

	}

	/** The reason why WebGL draws a scene, or null. Each is in the log once. */
	leaves( known, why ) {

		const { all } = known, { log } = this.gate; known.why = why;
		if ( why !== null && all.said.has( why ) === false && log.length < 200 ) { all.said.add( why ); log.push( `${ all.scene }: WebGL draws it: ${ why }` ); }

	}

	scan( scene, known, whole = false ) {

		// a list that an app puts together anew for each render holds the same things as the one before: what has just been found good is not walked again
		const { all: { clean } } = known, kind = ( scene.fog !== null ? 1 : 0 ) + ( scene.environment !== null ? 2 : 0 ) + ( scene.overrideMaterial !== null ? 4 : 0 ), good = []; let skipped = 0;
		this.scanned = scene; known.lights.length = 0; known.lit = []; known.rest.clear(); known.inside.clear(); known.mixed.clear(); known.hidden.clear();
		if ( this.glsl.all !== true && this.gate.chunksEdited() ) this.glsl.all = true; // then what counts is the text WebGL has made of each material, three's own too
		if ( scene.overrideMaterial !== null ) { const why = this.vetMaterial( scene.overrideMaterial ); if ( why !== null ) return why; }
		this.points = false; for ( const c of scene.children ) if ( c.isLight === true || clean.has( c ) === false ) c.traverseVisible( l => { if ( l.isPointLight === true && l.castShadow === true ) this.points = true; } );
		let why = null; const seen = new Set(), all = [];
		const look = o => {

			if ( why !== null ) return;
			if ( o.isLight === true ) { plain = false; known.lit.push( o ); if ( o.shadow !== undefined ) known.lights.push( o ); }
			let own = this.vetObject( o );
			if ( o.material !== undefined ) { all.push( o ); for ( const m of [ o.material ].flat() ) if ( m ) { seen.add( m ); own = own || this.vetMaterial( m, o ); } }
			if ( own === null ) { known.waiting.delete( o ); return; }
			plain = false;
			if ( own === NOT_YET && known.waiting.has( o ) === false ) return; // hidden, or out of view: WebGPU stumbles over it when it comes into view, and then WebGL draws it once ( again )
			if ( o.material !== undefined && shown( o ) === false ) { known.hidden.add( o ); return; } // it does not hold the others back before it is seen
			if ( o.material === undefined || own === 'transmission' ) why = own; else { known.rest.add( o ); known.mixed.add( own ); if ( own.startsWith( OWN_SHADOW ) ) why = 'a shadow by a material of its own: ' + own.slice( OWN_SHADOW.length ); }

		};
		let plain = true;
		for ( const c of scene.children ) { // the scene itself has nothing to look at

			const at = clean.get( c ); if ( whole === false && at !== undefined && at.kind === kind && this.turn - at.turn < CLEAN ) { skipped ++; continue; }
			plain = true; c.traverse( look ); if ( plain ) good.push( c ); else clean.delete( c );

		}
		if ( skipped > 0 && ( why !== null || known.rest.size > 0 ) ) return this.scan( scene, known, true ); // then all count
		if ( why === null && known.rest.size > 0 ) { why = this.mixable( scene, known, all ); if ( why !== null ) why = [ ...known.mixed ].join( ', ' ) + ' ( ' + why + ' )'; }
		if ( why !== null ) return why;
		if ( scene.fog !== null ) for ( const o of all ) if ( known.rest.has( o ) === false ) for ( const m of [ o.material ].flat() ) if ( m.premultipliedAlpha === true && m.fog === true && this.glsl.wants( m ) === false ) return 'premultipliedAlpha in fog';
		if ( scene.environment !== null ) for ( const o of all ) if ( known.rest.has( o ) === false ) for ( const m of [ o.material ].flat() ) if ( ( m.isMeshLambertMaterial || m.isMeshPhongMaterial ) && ! m.envMap && this.glsl.wants( m ) === false ) return 'scene.environment on MeshLambertMaterial or MeshPhongMaterial';
		for ( const c of good ) clean.set( c, { kind, turn: this.turn } );
		return null;

	}

	/** Can some of the objects be drawn by WebGL, over and under the picture of the others? By the depth, if all that blend are on WebGL's side. Each side makes its own shadow maps, of all that cast. */
	mixable( scene, known, all ) {

		const { rest, inside } = known;
		if ( scene.overrideMaterial !== null ) return 'with an overrideMaterial';
		for ( const o of all ) for ( const m of [ o.material ].flat() ) if ( m && writesNothing( m ) === false && ( m.transparent === true || m.depthWrite === false || m.depthTest === false || m.blending !== NormalBlending && m.blending !== NoBlending ) ) rest.add( o );
		if ( rest.size === all.length ) return 'nothing is left for WebGPU';
		for ( const o of rest ) {

			const ms = [ o.material ].flat();
			if ( ms.some( m => m.transparent === false && m.depthTest === false && writesNothing( m ) === false ) ) return 'without a depth test';
			for ( const c of o.children ) c.traverse( d => { if ( d.isLight === true || d.material !== undefined && rest.has( d ) === false ) inside.add( d ); } );
			for ( let p = o.parent; p !== null; p = p.parent ) if ( p.isGroup === true && p.renderOrder !== 0 ) return 'renderOrder of a group';

		}
		return null;

	}

	vetTarget( t ) { // can the picture of this target come from elsewhere?

		const R = this.R;
		if ( t === null ) {

			R.getCurrentViewport( _v4 ); R.getDrawingBufferSize( _v2 );
			return _v4.x !== 0 || _v4.y !== 0 || _v4.z !== _v2.x || _v4.w !== _v2.y || R.getScissorTest() ? 'part of the canvas' : null;

		}
		const x = t.texture;
		if ( t.width * t.height < 4096 ) return 'a tiny render target'; // made for the shadow maps, or to read one pixel
		if ( t.isWebGLCubeRenderTarget || t.isWebGL3DRenderTarget || t.isWebGLArrayRenderTarget || t.isXRRenderTarget || t.textures.length !== 1 || t.depthTexture !== null && t.depthTexture.isArrayTexture === true || t.stencilBuffer ) return 'kind of render target';
		if ( x.format !== RGBAFormat || x.type !== HalfFloatType && x.type !== UnsignedByteType || x.internalFormat !== null || ColorManagement.getTransfer( x.colorSpace ) === SRGBTransfer && x.colorSpace !== NoColorSpace ) return 'format of render target';
		if ( x.type === HalfFloatType && this.floatOk === false ) return 'half floats do not reach WebGL in this browser';
		if ( R.getActiveCubeFace() !== 0 || R.getActiveMipmapLevel() !== 0 || t.scissorTest || t.viewport.x !== 0 || t.viewport.y !== 0 || t.viewport.z !== t.width || t.viewport.w !== t.height ) return 'part of a render target';
		return null;

	}

	// ---- render

	render( scene, camera ) {

		const R = this.R, target = R.getRenderTarget(), at = target || SCREEN; this.glsl.drawn( target );
		if ( this.clock !== null && this.depth === 0 ) this.clock.begin();
		const wiped = this.clear.get( at ); this.clear.delete( at );
		if ( this.depth === 0 && this.held.bytes > this.most && this.dead === undefined ) { this.leave(); this.gl.render.call( this.R, scene, camera ); return; }
		if ( this.depth > 0 ) { if ( this.drawing === true ) this.bad = this.bad || 'render() inside a render'; return this.glRender( scene, camera, at, true ); }
		if ( this.dead === undefined && ( this.pausedUntil === 0 || performance.now() >= this.pausedUntil ) && scene.isScene === true && camera.isArrayCamera !== true && R.xr.enabled === false && this.gate.worth( scene ) === true ) {

			const known = this.known( scene );
			if ( known.why !== null && ++ known.out % LATER === 0 ) known.why = null; // what the app has changed may have cured it
			if ( known.why === null && ( this.clock === null || this.clock.allows( known.all, scene ) === true ) ) {

				// drawn over what is there: WebGPU has not got that
				const clears = ( R.autoClear === true && R.autoClearColor === true || wiped !== undefined && wiped.color ) && ( R.autoClear === true && R.autoClearDepth === true || wiped !== undefined && wiped.depth );
				const kind = target === null ? 'screen' : target.texture.type + ':' + target.samples + ':' + target.depthBuffer;
				const why = clears === false ? 'drawn over another picture' : R.clippingPlanes.length > 0 ? 'clippingPlanes' : this.vetTarget( target );
				if ( why !== null ) { if ( known.all.not.has( why ) === false ) { known.all.not.add( why ); if ( this.gate.log.length < 200 ) this.gate.log.push( `${ known.all.scene }: WebGL draws those renders: ${ why }` ); } }
				else if ( known.all.ready.has( kind ) ) { if ( this.gpuRender( scene, camera, target, at, known ) === true ) return; } else if ( known.all.compiling === false && this.fits( scene, known.all ) ) this.warm( scene, camera, target, kind, known );

			}

		}
		const over = this.gpuDrew.get( at );
		if ( over !== undefined && R.autoClear !== true && ! ( wiped !== undefined && wiped.depth ) && over[ 4 ] === false && over[ 0 ] !== scene && usesDepth( scene ) ) { // it may want the depth of what WebGPU drew: that is drawn again, here, and from now on the depth comes too

			this.deep.add( at ); if ( this.gate.log.length < 200 ) this.gate.log.push( `${ over[ 2 ].all.scene }: its depth is used by a later render, and comes along from now on` );
			const auto = R.autoClear; R.autoClear = true; this.glRender( over[ 0 ], over[ 1 ], at, false ); R.autoClear = auto;

		}
		this.glRender( scene, camera, at, false );

	}

	cleared( color = true, depth = true ) {

		if ( this.depth > 0 ) return;
		const at = this.R.getRenderTarget() || SCREEN, had = this.clear.get( at ) || { color: false, depth: false };
		this.clear.set( at, { color: had.color || color, depth: had.depth || depth } ); this.touched( at );

	}

	/** WebGL has changed what is in this target: WebGPU's picture of it is not the same any more. */
	touched( at ) { if ( at !== SCREEN ) this.glsl.changed( at ); const drew = this.gpuDrew.get( at ); if ( drew !== undefined ) drew[ 3 ] = false; }

	/** A picture that WebGPU alone has drawn is there on its side too: what reads it needs no copy. Null: it is WebGL's. For a depth, a float texture: WebGPU would compare it, or give one number. */
	lent( v ) {

		const t = v.renderTarget, drew = t ? this.gpuDrew.get( t ) : undefined;
		if ( drew === undefined || drew[ 3 ] !== true || t === this.R.getRenderTarget() || v.generateMipmaps === true || ( v.isDepthTexture === true ? t.samples > 0 : t.depthTexture !== null ) ) return null; // with a depth texture the background is WebGL's
		const m = this.mirror( t ), { backend } = this.gpu, from = backend.get( v.isDepthTexture === true ? this.gpu._textures.get( m ).depthTexture : m.texture ).texture; if ( from === undefined ) return null;
		let l = this.loans.get( v );
		if ( l === undefined || l.from !== from ) {

			if ( l !== undefined ) l.end();
			const own = v.isDepthTexture === true ? this.device.createTexture( { size: [ t.width, t.height ], format: 'r32float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING } ) : null, texture = new ExternalTexture( own || from );
			for ( const k of [ 'wrapS', 'wrapT', 'magFilter', 'minFilter', 'anisotropy' ] ) texture[ k ] = v[ k ];
			texture.type = own ? FloatType : v.type; texture.format = own ? RedFormat : RGBAFormat; if ( own ) texture.magFilter = texture.minFilter = NearestFilter;
			l = { from, own, texture, drew: null, end: () => { texture.dispose(); if ( own ) own.destroy(); } }; if ( this.loans.has( v ) === false ) v.addEventListener( 'dispose', () => { this.loans.get( v )?.end(); this.loans.delete( v ); } ); this.loans.set( v, l );

		}
		if ( l.own !== null && l.drew !== drew ) {

			const e = this.device.createCommandEncoder(), pipeline = this.packing( 0 ), pass = e.beginRenderPass( { colorAttachments: [ { view: l.own.createView(), loadOp: 'clear', storeOp: 'store' } ] } );
			pass.setPipeline( pipeline ); pass.setBindGroup( 0, this.device.createBindGroup( { layout: pipeline.getBindGroupLayout( 0 ), entries: [ { binding: 0, resource: from.createView( { aspect: 'depth-only' } ) } ] } ) ); pass.draw( 3 ); pass.end();
			this.device.queue.submit( [ e.finish() ] ); l.drew = drew;

		}
		this.count.lent ++;
		return l.texture;

	}

	known( scene ) {

		// some apps put another list of children in for a render, a new one each time: what is known of objects belongs to the list, the rest to the scene
		const { children } = scene; let k = this.scenes.get( children );
		if ( k === undefined || k.all.of !== scene ) {

			let all = this.all.get( scene );
			if ( all === undefined ) { all = { of: scene, scene: scene.name || 'scene ' + scene.id, lights: [], ready: new Set(), compiling: false, tries: 0, falls: 0, gpu: 0, lists: 0, main: null, slots: [], clean: new WeakMap(), not: new Set(), said: new Set(), out: 0 }; this.all.set( scene, all ); this.names.push( new WeakRef( all ) ); }
			k = { all, why: null, rest: new Set(), inside: new Set(), mixed: new Set(), waiting: new Set(), hidden: new Set(), lights: all.lights, frames: 0, next: 0, out: 0 }; all.lists ++; all.main = k;
			this.scenes.set( children, k );

		}
		return k;

	}

	glRender( scene, camera, at, nested ) {

		const all = nested ? undefined : this.all.get( scene );
		this.count.gl ++; if ( ! nested ) this.gpuDrew.delete( at );
		const draw = () => this.gl.render.call( this.R, scene, camera );
		if ( all === undefined ) { this.depth ++; try { draw(); } finally { this.depth --; } } else this.glScene( scene, all, true, draw );

	}

	/** A render by WebGL, with its own shadow maps: of all that cast in the scene, also if it draws but a part. */
	glScene( scene, known, shadows, draw, half = false ) {

		const { shadowMap } = this.R, { autoUpdate, needsUpdate, render } = shadowMap, { lights } = known, asked = this.shadowsFor( known, false, shadows, half );
		if ( lights.some( l => l.castShadow === true && l.shadow.needsUpdate === true ) ) shadowMap.needsUpdate = true;
		if ( half === true ) { shadowMap.render = function ( list, side, camera ) { render.call( this, list, scene, camera ); }; shadowMap.render.__3rsObserver = true; }
		this.depth ++;
		try { draw(); } finally {

			this.depth --; shadowMap.render = render; asked();
			shadowMap.autoUpdate = autoUpdate; if ( shadows === false || half === true ) shadowMap.needsUpdate = needsUpdate;

		}

	}

	/** Shaders and pipelines are made while WebGL goes on drawing. */
	warm( scene, camera, target, kind, known ) {

		if ( this.judge( scene, known ) === false ) return;
		known.all.compiling = true; const from = performance.now(), { gpu } = this;
		this.sync( target ); this.bad = null; this.offenders.clear(); this.depth ++; this.drawing = true; this.direct = target === null;
		scene.updateMatrixWorld(); if ( camera.parent === null ) camera.updateMatrixWorld();
		for ( const l of known.lights ) this.caster( l, known.all ); this.dark = isUnlit( scene.overrideMaterial );
		let p; const back = this.hide( scene, camera, target, known ); const whole = asItWas( scene, known.lights ); try { p = gpu.compileAsync( scene, this.seen( camera ) ); } catch ( e ) { whole(); p = Promise.reject( e ); } finally { back(); this.dark = false; this.depth --; this.drawing = false; }
		p.then( () => {

			known.all.compiling = false;
			if ( this.stopped( scene, known ) ) { if ( ++ known.all.tries > 8 ) this.leaves( known, known.why || 'compiled 8 times' ); } else { known.all.ready.add( kind ); this.count.compiled ++; this.gate.log.push( `${ known.all.scene } compiled for ${ kind } in ${ ( performance.now() - from ).toFixed( 0 ) } ms` ); }
			this.bad = null;

		}, e => { known.all.compiling = false; this.leaves( known, 'compile: ' + e.message ); } );

	}

	gpuRender( scene, camera, target, at, known, again = 0 ) {

		const { gpu, R } = this;
		if ( known.hidden.size > 0 ) for ( const o of known.hidden ) if ( shown( o ) ) { known.next = 0; break; }
		if ( known.frames ++ >= known.next ) { if ( this.judge( scene, known ) === false ) return false; }
		if ( scene.matrixWorldAutoUpdate === true ) scene.updateMatrixWorld();
		if ( camera.parent === null && camera.matrixWorldAutoUpdate === true ) camera.updateMatrixWorld();
		this.sync( target ); this.turn ++;
		gpu._animation.updateFrame(); // WebGL reads lights, fog and the like at each render, not once a frame
		const calls = gpu.info.render.drawCalls, triangles = gpu.info.render.triangles, auto = scene.matrixWorldAutoUpdate;
		const asked = this.shadowsFor( known, true ), back = this.hide( scene, camera, target, known ), seen = this.seen( camera ); scene.matrixWorldAutoUpdate = false; this.bad = null; this.offenders.clear(); this.late = false; this.direct = target === null; this.depth ++; this.drawing = true;
		this.dark = isUnlit( scene.overrideMaterial );
		const whole = asItWas( scene, known.lights );
		try { gpu.render( scene, seen ); } catch ( e ) { whole(); this.die( 'it threw: ' + ( e && e.stack || e ) ); } finally { this.dark = false; back(); asked(); this.depth --; this.drawing = false; scene.matrixWorldAutoUpdate = auto; } // what the app's own callbacks throw, they throw again for WebGL
		if ( known.rest.size > 0 && gpu._renderLists.get( scene, seen, gpu.lighting ).transparent.length > 0 ) this.bad = this.bad || 'became transparent';
		if ( this.dead !== undefined ) return false;
		if ( this.stopped( scene, known ) ) { // what it stumbled over is WebGL's now: the same frame once more

			if ( known.why === null && known.next > known.frames && again < 2 ) return this.gpuRender( scene, camera, target, at, known, again + 1 );
			if ( known.why === null && known.next > known.frames && ++ known.all.falls > 20 ) this.leaves( known, 'falls back again and again' );
			return false;

		}
		if ( this.late === true ) { this.count.late ++; return false; } // this frame by WebGL

		if ( this.layered( target, known ) ) this.mix( scene, camera, target, known ); else if ( target === null ) this.toScreen(); else this.toTarget( target );
		const { render } = R.info; if ( this.layered( target, known ) === false ) { if ( R.info.autoReset === true ) R.info.reset(); render.frame ++; } // else the WebGL half has done that
		this.count.draws += gpu.info.render.drawCalls - calls;
		render.calls += gpu.info.render.drawCalls - calls; render.triangles += gpu.info.render.triangles - triangles;
		R.shadowMap.needsUpdate = false;
		this.gpuDrew.set( at, [ scene, camera, known, known.rest.size === 0 && at !== SCREEN, this.layered( target, known ) ] ); this.count.gpu ++; known.all.gpu ++;
		return true;

	}

	/** Does WebGPU's picture come as an object in a render of WebGL's? If WebGL draws a part, or if the app wants the depth too. */
	layered( target, { rest } ) { return rest.size > 0 || target !== null && target.depthTexture !== null || this.deep.has( target || SCREEN ); }

	/** Was there something that WebGPU cannot draw? Then the objects are sorted anew, with those on WebGL's side. */
	stopped( scene, known ) {

		const { glsl } = this, why = this.bad || glsl.failed; this.bad = glsl.failed = null;
		if ( why === null ) return false;
		for ( const o of this.offenders ) known.waiting.add( o );
		known.all.clean = new WeakMap();
		if ( this.judge( scene, known ) === true ) known.next = known.frames + SOON;
		const { log } = this.gate, line = `${ known.all.scene }: ${ why }`; if ( log.length < 200 ) log.push( line );
		return true;

	}

	/** What WebGL will draw is not in WebGPU's picture, but its shadow is. */
	hide( scene, camera, target, known ) {

		const own = this.keep( scene.overrideMaterial ); if ( this.layered( target, known ) === false ) return own;
		const { rest, lights } = known, masks = [], cameras = [], { background } = scene, { mask } = camera.layers, shadows = this.R.shadowMap.enabled;
		for ( const o of rest ) { masks.push( o.layers.mask ); o.layers.mask = shadows && o.castShadow === true && ( o.layers.mask & mask ) !== 0 ? ONLY_SHADOW : 0; }
		if ( shadows && rest.size > 0 ) for ( const light of lights ) { const l = ( this.slots.get( light ) || light ).shadow.camera.layers; cameras.push( l.mask ); l.mask = ( ( l.mask & 0xFFFFFFFE ) === 0 ? mask : l.mask ) | ONLY_SHADOW; }
		scene.background = null; this.mixing = true;
		return () => { let i = 0; for ( const o of rest ) o.layers.mask = masks[ i ++ ]; i = 0; if ( cameras.length > 0 ) for ( const light of lights ) ( this.slots.get( light ) || light ).shadow.camera.layers.mask = cameras[ i ++ ]; scene.background = background; this.mixing = false; own(); };

	}

	/** three writes into `scene.overrideMaterial` what each object's own material has of a few things, and WebGPURenderer leaves the last there. */
	keep( m ) {

		if ( m === null || m.isNodeMaterial === true ) return none;
		const was = LENT.map( k => Object.hasOwn( m, k ) ? m[ k ] : none );
		return () => { LENT.forEach( ( k, i ) => { if ( was[ i ] !== none ) m[ k ] = was[ i ]; else delete m[ k ]; } ); materialWritten( m ); };

	}

	mine( shadow ) {

		let mine = this.maps.get( shadow );
		if ( mine === undefined ) { mine = { map: null, matrix: new Matrix4(), gpuOwes: true, glOwes: false, inside: false }; this.maps.set( shadow, mine ); }
		return mine;

	}

	/** ShadowNode.js has made a map of WebGPU's. */
	shadowMade( shadow, map ) { const mine = this.mine( shadow ); mine.gpuOwes = true; if ( mine.inside ) { shadow.map = map; shadow.needsUpdate = true; } else mine.map = map; }

	/** A point light with a shadow goes to WebGPU as a stand-in that stays when the app gives the shadow to another light: WebGPURenderer has the light in the key of every object, and would build them all anew. ( WebGL's programs only know how many there are. ) Null: not such a light. */
	caster( light, all ) {

		if ( light.isPointLight !== true || light.castShadow !== true ) return null;
		const { shadow } = light, { slots } = all; let to = this.slots.get( light );
		if ( to !== undefined && to.of.size !== shadow.mapSize.x ) { this.slots.delete( light ); to.of.light = null; to = undefined; }
		if ( to === undefined ) {

			to = slots.find( ( { of } ) => of.size === shadow.mapSize.x && ( of.light === null || of.light.castShadow !== true || all.lights.includes( of.light ) === false ) );
			if ( to === undefined ) {

				to = new PointLight(); to.castShadow = true; to.matrixAutoUpdate = to.matrixWorldAutoUpdate = false; to.of = { light: null, size: shadow.mapSize.x };
				to.shadow.camera.coordinateSystem = WebGPUCoordinateSystem; this.mine( to.shadow ).inside = true; this.glsl.lightOfCamera.set( to.shadow.camera, to ); slots.push( to );

			} else this.slots.delete( to.of.light );
			to.of.light = light; this.slots.set( light, to ); this.mine( shadow ).gpuOwes = true; this.count.casters ++;

		}
		to.color.copy( light.color ); to.intensity = light.intensity; to.distance = light.distance; to.decay = light.decay; to.layers.mask = light.layers.mask; to.matrixWorld.copy( light.matrixWorld );
		const s = to.shadow, c = s.camera, { near, far } = shadow.camera; for ( const k of [ 'intensity', 'bias', 'normalBias', 'radius', 'blurSamples', 'filterNode' ] ) s[ k ] = shadow[ k ];
		s.mapSize.copy( shadow.mapSize ); c.layers.mask = shadow.camera.layers.mask; if ( c.near !== near || c.far !== ( light.distance || far ) ) { c.near = near; c.far = light.distance || far; c.updateProjectionMatrix(); }
		return to;

	}

	/** Each side has its own shadow maps, and the app asks once: what one side has redrawn, the other owes ( gpuOwes, glOwes ). Sets the lights' requests for a render by one side; the function it returns puts them back. */
	shadowsFor( { lights, all }, gpu, draws = true, again = false ) {

		const { shadowMap } = this.R, global = shadowMap.enabled && ( shadowMap.autoUpdate === true || shadowMap.needsUpdate === true ), was = [];
		if ( shadowMap.enabled === true ) for ( const light of lights ) {

			if ( light.castShadow === false ) continue;
			const { shadow } = light, slot = gpu ? this.caster( light, all ) : null, s = slot === null ? shadow : slot.shadow, mine = this.mine( shadow );
			if ( gpu ) { mine.glOwes = mine.glOwes || shadow.map === null; if ( slot === null ) side( shadow, mine, WebGPUCoordinateSystem ); }
			const { autoUpdate, needsUpdate } = shadow, asks = again === false && global && ( autoUpdate || needsUpdate ), mineOwes = gpu ? 'gpuOwes' : 'glOwes';
			if ( asks ) mine.gpuOwes = mine.glOwes = true;
			was.push( { shadow, s, mine, mineOwes, autoUpdate, needsUpdate, asks } );
			s.autoUpdate = false; s.needsUpdate = draws && ( mine[ mineOwes ] || slot !== null && s.needsUpdate );

		}
		return () => { for ( const w of was ) { if ( gpu && w.s === w.shadow ) side( w.shadow, w.mine, WebGLCoordinateSystem ); if ( draws ) w.mine[ w.mineOwes ] = w.s.needsUpdate; w.shadow.autoUpdate = w.autoUpdate; w.shadow.needsUpdate = w.asks ? false : w.needsUpdate; } };

	}

	/** One picture of two halves, in one render() of WebGL: background, WebGL's opaque objects, WebGPU's picture with its depth, what is transparent. */
	mix( scene, camera, target, known ) {

		const { R } = this, { rest, inside } = known; let side = this.side;
		if ( side === undefined ) { side = this.side = new Scene(); side.matrixAutoUpdate = side.matrixWorldAutoUpdate = false; }
		side.name = scene.name; side.background = scene.background; side.backgroundBlurriness = scene.backgroundBlurriness; side.backgroundIntensity = scene.backgroundIntensity; side.backgroundRotation = scene.backgroundRotation;
		side.environment = scene.environment; side.environmentIntensity = scene.environmentIntensity; side.environmentRotation = scene.environmentRotation; side.fog = scene.fog;
		side.children.length = 0; let light = false;
		for ( const o of rest ) if ( rest.has( o.parent ) === false && shown( o ) ) { side.children.push( o ); light = light || [ o.material ].flat().some( lit ); }
		if ( light ) for ( const o of known.lit ) if ( inside.has( o ) === false && shown( o ) ) side.children.push( o );
		side.children.push( this.layer( target ) );
		const masks = []; for ( const o of inside ) if ( o.isLight !== true ) { masks.push( o.layers.mask ); o.layers.mask = 0; } // children of an object on this side that are on the other
		this.glScene( scene, known, light && R.shadowMap.enabled, () => this.gl.render.call( R, side, camera ), true );
		let i = 0; for ( const o of inside ) if ( o.isLight !== true ) o.layers.mask = masks[ i ++ ];
		side.children.length = 0;
		this.count.mixed ++; this.count.bridged ++;

	}

	/** WebGPU's picture and its depth as an object that fills the view. */
	layer( target ) {

		const half = target !== null && target.texture.type === HalfFloatType, key = 'layer' + ( target === null ? '' : half ? 'half' : 'byte' );
		const width = target === null ? this.canvas.width : target.width, height = target === null ? this.canvas.height : target.height, { backend } = this.gpu;
		let l = this.floats[ key ];
		if ( l === undefined ) {

			const color = target === null ? { canvas: this.canvas, map: canvasTexture( this.canvas, false ) } : this.passage( half ), depth = this.passage( false );
			const material = new ShaderMaterial( { uniforms: { map: { value: color.map }, depth: { value: depth.map } }, vertexShader: 'void main() { gl_Position = vec4( position.xy, 0., 1. ); }',
				fragmentShader: 'uniform sampler2D map; uniform highp sampler2D depth; void main() { ivec2 p = ivec2( gl_FragCoord.xy ); gl_FragColor = texelFetch( map, p, 0 ); gl_FragDepth = dot( floor( texelFetch( depth, p, 0 ).rgb * 255. + 0.5 ), vec3( 65536., 256., 1. ) ) / 16777215.; if ( gl_FragColor.a == 0. && gl_FragDepth == 1. ) discard; }',
				blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor, toneMapped: false } );
			const quad = new Mesh( new PlaneGeometry( 2, 2 ), material ); quad.frustumCulled = false; quad.renderOrder = Infinity; quad.layers.mask = - 1;
			l = this.floats[ key ] = { color, depth, quad };

		}
		const e = this.device.createCommandEncoder(); this.fit( l.depth, width, height );
		if ( target !== null ) { this.fit( l.color, width, height ); e.copyTextureToTexture( { texture: backend.get( this.mirror( target ).texture ).texture }, { texture: l.color.context.getCurrentTexture() }, [ width, height ] ); } else if ( l.width !== width || l.height !== height ) { l.color.map.dispose(); l.width = width; l.height = height; }
		const from = backend.get( target === null ? this.gpu.getCanvasTarget().depthTexture : this.gpu._textures.get( this.mirror( target ) ).depthTexture ).texture;
		const pipeline = this.packing( from.sampleCount ), pass = e.beginRenderPass( { colorAttachments: [ { view: l.depth.context.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store' } ] } );
		pass.setPipeline( pipeline ); pass.setBindGroup( 0, this.device.createBindGroup( { layout: pipeline.getBindGroupLayout( 0 ), entries: [ { binding: 0, resource: from.createView( { aspect: 'depth-only' } ) } ] } ) ); pass.draw( 3 ); pass.end();
		this.device.queue.submit( [ e.finish() ] );
		l.color.map.needsUpdate = l.depth.map.needsUpdate = true;
		return l.quad;

	}

	packing( samples ) { // samples 0: as it is, for lent(). Else one depth for a pixel, in three bytes: the mean of the samples on its nearest surface ( within a twentieth of the distance ). So at the rim of an object, WebGL's are in front of all of the pixel or of none of it

		const key = 'pack' + samples; if ( this.floats[ key ] !== undefined ) return this.floats[ key ];
		if ( samples === 0 ) { const module = this.device.createShaderModule( { code: '@group(0) @binding(0) var d : texture_depth_2d; @vertex fn v( @builtin(vertex_index) i : u32 ) -> @builtin(position) vec4f { return vec4f( f32( ( i << 1 ) & 2 ) * 2. - 1., f32( i & 2 ) * 2. - 1., 0., 1. ); } @fragment fn f( @builtin(position) p : vec4f ) -> @location(0) vec4f { return vec4f( textureLoad( d, vec2i( p.xy ), 0 ), 0., 0., 1. ); }' } ); return this.floats[ key ] = this.device.createRenderPipeline( { layout: 'auto', vertex: { module }, fragment: { module, targets: [ { format: 'r32float' } ] } } ); }
		const many = samples > 1, module = this.device.createShaderModule( { code: `@group(0) @binding(0) var d : texture_depth_${ many ? 'multisampled_' : '' }2d;
			@vertex fn v( @builtin(vertex_index) i : u32 ) -> @builtin(position) vec4f { return vec4f( f32( ( i << 1 ) & 2 ) * 2. - 1., f32( i & 2 ) * 2. - 1., 0., 1. ); }
			@fragment fn f( @builtin(position) p : vec4f ) -> @location(0) vec4f { let s = ${ many ? samples : 1 }; var near = 1.; for ( var i = 0; i < s; i ++ ) { near = min( near, textureLoad( d, vec2i( p.xy ), i ) ); }
				var z = 0.; var c = 0.; for ( var i = 0; i < s; i ++ ) { let x = textureLoad( d, vec2i( p.xy ), i ); if ( ( 1. - near ) <= ( 1. - x ) * 1.05 ) { z += x; c += 1.; } } z = select( 1., z / c, c > 0. ); let n = u32( round( z * 16777215. ) ); return vec4f( f32( n >> 16 ), f32( ( n >> 8 ) & 255 ), f32( n & 255 ), 255. ) / 255.; }` } );
		return this.floats[ key ] = this.device.createRenderPipeline( { layout: 'auto', vertex: { module }, fragment: { module, targets: [ { format: 'rgba8unorm' } ] } } );

	}

	/** A canvas of WebGPU whose picture WebGL can take as a texture: no other way leads from one to the other. */
	passage( half ) {

		const canvas = new OffscreenCanvas( 1, 1 ), context = canvas.getContext( 'webgpu' );
		context.configure( { device: this.device, format: half ? 'rgba16float' : 'rgba8unorm', alphaMode: 'premultiplied', usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC | GPUTextureUsage.RENDER_ATTACHMENT, toneMapping: { mode: half ? 'extended' : 'standard' } } );
		return { canvas, context, map: canvasTexture( canvas, half ) };

	}

	fit( { canvas, map }, width, height ) { if ( canvas.width !== width || canvas.height !== height ) { canvas.width = width; canvas.height = height; map.dispose(); } }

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
		gpu.setOpaqueSort( this.gate.setOpaqueSort || asWebGL ); gpu.setTransparentSort( this.gate.setTransparentSort || null );
		gpu.shadowMap.enabled = R.shadowMap.enabled; gpu.shadowMap.type = R.shadowMap.type === PCFSoftShadowMap ? PCFShadowMap : R.shadowMap.type;
		gpu.contextNode = this.outputContext( target === null ? R.toneMapping : NoToneMapping, target === null ? R.outputColorSpace : null );

	}

	/** Tone mapping and colour space at the end of each material, before blending and before the samples of a pixel are averaged: as WebGL has it. */
	outputContext( toneMapping, colorSpace ) {

		const key = toneMapping + ':' + colorSpace; let c = this.contexts.get( key );
		if ( c !== undefined ) return c;
		if ( this.plain === undefined ) this.plain = this.gpu.contextNode;
		const late = builder => isNormal( builder.material ) || colorSpace !== null && builder.renderer.isOutputTarget !== false;
		c = this.plain.context( { twin: key, lateFog: late, getOutput: ( node, builder ) => {

			const { material } = builder, { output, renderOutput } = this.GPU.TSL, encode = ( tone, space ) => { output.assign( node ); const out = renderOutput( output, tone, space, false ); out.premultipliedAlpha = material.premultipliedAlpha; return out; };
			if ( isNormal( material ) ) return encode( NoToneMapping, SRGBColorSpace ); // WebGL writes normals as they are, into any target, and without fog
			if ( colorSpace === null || builder.renderer.isOutputTarget === false ) return node; // a shadow map, an environment
			let mapped = material.toneMapped !== false;
			if ( material.name === 'Background.material' ) { const b = builder.scene && builder.scene.background; mapped = ! ( b && b.isTexture === true && ColorManagement.getTransfer( b.colorSpace ) === SRGBTransfer ); }
			const out = encode( mapped ? toneMapping : NoToneMapping, colorSpace );
			if ( material.fog !== true || ! builder.fogNode ) return out;
			const [ color, factor ] = builder.fogNode._parts, { vec4, mix, workingToColorSpace } = this.GPU.TSL; // WebGL's fog comes last, in the colours of the screen
			output.assign( out ); return vec4( mix( output.rgb, workingToColorSpace( color, colorSpace ).rgb, factor ), output.a );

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
		g.pixelStorei( g.UNPACK_FLIP_Y_WEBGL, false ); g.pixelStorei( g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true ); g.pixelStorei( g.UNPACK_ALIGNMENT, 4 ); g.pixelStorei( g.UNPACK_COLORSPACE_CONVERSION_WEBGL, g.NONE );
		g.texParameteri( g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.NEAREST ); g.texParameteri( g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.NEAREST );
		g.texImage2D( g.TEXTURE_2D, 0, g.RGBA8, g.RGBA, g.UNSIGNED_BYTE, this.canvas );
		for ( const k of [ g.BLEND, g.DEPTH_TEST, g.CULL_FACE, g.SCISSOR_TEST, g.STENCIL_TEST, g.POLYGON_OFFSET_FILL, g.SAMPLE_ALPHA_TO_COVERAGE ] ) g.disable( k );
		g.colorMask( true, true, true, true ); g.depthMask( false ); g.viewport( 0, 0, g.drawingBufferWidth, g.drawingBufferHeight );
		g.drawArrays( g.TRIANGLES, 0, 3 );
		R.resetState(); this.count.bridged ++;

	}

	toTarget( t ) {

		const half = t.texture.type === HalfFloatType, key = half ? 'half' : 'byte';
		let f = this.floats[ key ];
		if ( f === undefined ) {

			f = this.floats[ key ] = this.passage( half );
			f.quad = new Mesh( new PlaneGeometry( 2, 2 ), new ShaderMaterial( { uniforms: { map: { value: f.map } }, vertexShader: 'void main() { gl_Position = vec4( position.xy, 0., 1. ); }', fragmentShader: 'uniform sampler2D map; void main() { gl_FragColor = texelFetch( map, ivec2( gl_FragCoord.xy ), 0 ); }', depthTest: false, depthWrite: false, blending: NoBlending } ) );
			f.quad.frustumCulled = false; f.camera = new OrthographicCamera();

		}
		this.fit( f, t.width, t.height );
		const from = this.gpu.backend.get( this.mirror( t ).texture ).texture, e = this.device.createCommandEncoder();
		e.copyTextureToTexture( { texture: from }, { texture: f.context.getCurrentTexture() }, [ t.width, t.height ] );
		this.device.queue.submit( [ e.finish() ] );
		f.map.needsUpdate = true;
		const R = this.R, { enabled } = R.xr, auto = R.autoClear, frame = R.info.render.frame;
		R.autoClear = true; this.depth ++;
		try { this.gl.render.call( R, f.quad, f.camera ); } finally { this.depth --; R.autoClear = auto; R.xr.enabled = enabled; R.info.render.frame = frame; }
		this.count.bridged ++;

	}

report() { return { ...this.count, bytes: this.held.bytes, dead: this.dead, log: this.gate.log, scenes: this.met().map( a => { const k = a.main; return { scene: a.scene, why: k.why, mixed: [ ...k.mixed ], rest: k.rest.size, waiting: k.waiting.size, lists: a.lists, not: [ ...a.not ], gpu: a.gpu, ready: [ ...a.ready ] }; } ) }; }

}

// WebGL's order of opaque objects goes by material before distance. It shows where one leaves its depth but no colour, or two lie in one plane
const variant = o => ( o.isInstancedMesh ? 2 : 0 ) + ( o.isSkinnedMesh ? 1 : 0 );
const asWebGL = ( a, b ) => a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder || a.material.id - b.material.id || variant( a.object ) - variant( b.object ) || a.z - b.z || a.id - b.id;
asWebGL.byMaterial = true; // the kernel sorts so itself ( src/wasm/project.js )

const none = () => {}, LENT = [ '_alphaTest', 'transparent', 'alphaMap', 'displacementMap', 'displacementScale', 'displacementBias', 'colorNode', 'depthNode', 'positionNode' ];

const letGo = ( { index, attributes } ) => { if ( index && index.array === null ) return true; for ( const k in attributes ) { const a = attributes[ k ]; if ( ( a.isInterleavedBufferAttribute === true ? a.data : a ).array === null ) return true; } return false; };

/** three takes these out of a scene while it draws a shadow map or a target of its own, and puts them back at the end: if something throws on the way, we do. */
const asItWas = ( scene, lights ) => { const { background, environment, overrideMaterial, name } = scene, masks = lights.map( l => l.shadow.camera.layers.mask ); return () => { Object.assign( scene, { background, environment, overrideMaterial, name } ); if ( scene.backgroundNode === null ) scene.backgroundNode = undefined; lights.forEach( ( l, i ) => { l.shadow.camera.layers.mask = masks[ i ]; } ); }; };

const shown = o => { for ( let p = o; p !== null; p = p.parent ) if ( p.visible === false ) return false; return true; };

const isNormal = m => m.isMeshNormalMaterial === true || m.isMeshNormalNodeMaterial === true;

// what an app sees of a shadow is WebGL's: its map, its matrix, its camera. WebGPU's are put in for its render
function side( shadow, mine, system ) {

	_toGL.copy( shadow.matrix ); shadow.matrix.copy( mine.matrix ); mine.matrix.copy( _toGL );
	const { map } = shadow; shadow.map = mine.map; mine.map = map; mine.inside = system === WebGPUCoordinateSystem;
	shadow.camera.coordinateSystem = system; shadow.camera.updateProjectionMatrix();

}

const isUnlit = m => m !== null && m.isNodeMaterial !== true && ( m.isMeshBasicMaterial || m.isLineBasicMaterial || m.isPointsMaterial || m.isSpriteMaterial || m.isMeshDepthMaterial || m.isMeshDistanceMaterial || m.isMeshNormalMaterial || m.isMeshMatcapMaterial || m.isShaderMaterial && m.lights !== true ) === true;
const lit = m => m.isMeshLambertMaterial || m.isMeshToonMaterial || m.isMeshPhongMaterial || m.isMeshStandardMaterial || m.isShadowMaterial || m.isShaderMaterial === true && m.lights === true;

function canvasTexture( canvas, half ) {

	const map = new Texture( canvas ); map.type = half ? HalfFloatType : UnsignedByteType; map.premultiplyAlpha = true; map.flipY = false; // drawn upside down
	 map.generateMipmaps = false; map.minFilter = map.magFilter = NearestFilter; map.internalFormat = half ? 'RGBA16F' : 'RGBA8';
	return map;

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
