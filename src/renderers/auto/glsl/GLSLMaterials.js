// Materials whose GLSL is the app's ( ShaderMaterial, RawShaderMaterial, anything with onBeforeCompile or with edited ShaderChunks ), drawn by a WebGPURenderer.
//
// The WebGLRenderer beside it has compiled them already: its program holds the whole text, callback, includes and defines done ( WebGLProgram.glsl ), and its properties the live uniforms,
// the very objects the app kept. GLSLToWGSL.js translates that text; here the result gets what belongs to WebGPU: bindings, attributes, varyings, texture accesses, and the values, prepared by the same
// functions as for WebGL ( WebGLMaterials, WebGLLights ).
//
//   const glsl = new GLSLMaterials( GPU, webglRenderer ); glsl.install( webgpuRenderer );   GPU: the namespace three/webgpu
//   glsl.look( material, object ) -> null if it can be drawn, else the reason in words. To be asked before it is given to the WebGPURenderer, and again when WebGL has made another program for it
//   glsl.failed: after each render of WebGPU: null, or why its picture must not be shown ( a texture that now comes from WebGL, another number of lights, a program WebGL has not made yet ). The caller
//   lets WebGL draw that frame, sets it to null and asks look() again: what is wrong for as long as WebGL has that same program is refused there

import { translate } from './GLSLToWGSL.js';
import { expandLoops } from './lightLoops.js';
import { WebGLMaterials } from '../../webgl/WebGLMaterials.js';
import { WebGLLights } from '../../webgl/WebGLLights.js';
import { getDFGLUT } from '../../shaders/DFGLUTData.js';
import { Material, Matrix3, Matrix4, Vector2, Vector3, Vector4, DataTexture, Data3DTexture, DataArrayTexture, CubeTexture, InterleavedBuffer, InstancedInterleavedBuffer, InterleavedBufferAttribute, RepeatWrapping, MirroredRepeatWrapping, WebGPUCoordinateSystem, VSMShadowMap, BackSide, DoubleSide, RGBAFormat, RGFormat, RedFormat, UnsignedByteType, HalfFloatType, FloatType, NoToneMapping, ColorManagement, DepthTexture, LessEqualCompare } from '../../../Three.Core.js';

const W = { float: 'f32', int: 'i32', uint: 'u32', bool: 'bool', vec2: 'vec2<f32>', vec3: 'vec3<f32>', vec4: 'vec4<f32>', ivec2: 'vec2<i32>', ivec3: 'vec3<i32>', ivec4: 'vec4<i32>', uvec2: 'vec2<u32>', uvec3: 'vec3<u32>', uvec4: 'vec4<u32>' };
const COUNT = { float: 1, int: 1, uint: 1, bool: 1, vec2: 2, ivec2: 2, uvec2: 2, vec3: 3, ivec3: 3, uvec3: 3, vec4: 4, ivec4: 4, uvec4: 4, mat2: 4, mat3: 9, mat4: 16 };
const LIGHTS = { ambientLightColor: 'ambient', sunLights: 'sun', sunLightShadows: 'sunShadow', sunShadowMap: 'sunShadowMap', sunShadowMatrix: 'sunShadowMatrix', sunShadowCascade: 'sunShadowCascade', directionalLights: 'directional', directionalLightShadows: 'directionalShadow', directionalShadowMap: 'directionalShadowMap', directionalShadowMatrix: 'directionalShadowMatrix',
	spotLights: 'spot', spotLightShadows: 'spotShadow', spotShadowMap: 'spotShadowMap', spotLightMatrix: 'spotLightMatrix', spotLightMap: 'spotLightMap', rectAreaLights: 'rectArea', ltc_1: 'rectAreaLTC1', ltc_2: 'rectAreaLTC2', pointLights: 'point', pointLightShadows: 'pointShadow', pointShadowMap: 'pointShadowMap', pointShadowMatrix: 'pointShadowMatrix', hemisphereLights: 'hemi' };
const COPIES = 3, OFTEN = 120, /* a picture drawn more than 3 times in 120 renders is not read back */ _m4 = new Matrix4();

const array = t => { const m = /^(.*)\[(\d+)\]$/.exec( t ); return m && { of: m[ 1 ], n: Number( m[ 2 ] ) }; };

/** A varying of GLSL as the parts that go from stage to stage: arrays and matrices by their elements. */
function parts( g ) { const a = array( g.type ), m = /^mat(\d)(?:x(\d))?$/.exec( g.type ); if ( a ) return Array.from( { length: a.n }, ( _, i ) => parts( { ...g, type: a.of, code: `${ g.code }[ ${ i } ]` } ) ).flat(); if ( m ) return Array.from( { length: Number( m[ 1 ] ) }, ( _, i ) => ( { ...g, type: 'vec' + ( m[ 2 ] || m[ 1 ] ), code: `${ g.code }[ ${ i } ]` } ) ); return COUNT[ g.type ] ? [ g ] : null; }

/** Both stages of one program, and how its varyings are laid into locations. Plain data. */
export function translateProgram( [ vertex, fragment ] ) {

	const stage = ( text, s ) => { try { return translate( expandLoops( text ), s ); } catch ( e ) { if ( /chosen at run time/.test( e.message ) ) return translate( expandLoops( text, true ), s ); throw e; } };
	const v = stage( vertex, 'vertex' ), f = stage( fragment, 'fragment' ), links = [], given = new Map( v.outputs.map( g => [ g.name, g ] ) );

	for ( const g of f.inputs ) {

		const o = given.get( g.name ), to = parts( g ), from = o === undefined ? null : parts( o ); if ( to === null ) throw new Error( `varying ${ g.name } of type ${ g.type }` );
		if ( o !== undefined && o.type !== g.type ) throw new Error( `varying ${ g.name }: ${ o.type } to ${ g.type }` );
		if ( from !== null ) to.forEach( ( p, i ) => links.push( { type: p.type, n: COUNT[ p.type ], flat: g.flat || /^[iu]/.test( p.type ), centroid: g.centroid, from: from[ i ].code, to: p.code } ) ); // never written: stays zero

	}

	const slots = []; // vec4 each, filled up: WebGPU counts locations, WebGL counts numbers
	for ( const l of links.filter( l => ! l.flat ).sort( ( a, b ) => b.n - a.n ) ) { let s = slots.find( s => ! s.flat && s.centroid === l.centroid && s.n + l.n <= 4 ); if ( s === undefined ) slots.push( s = { type: 'vec4', n: 0, centroid: l.centroid, flat: false, links: [] } ); s.links.push( { ...l, at: s.n } ); s.n += l.n; }
	for ( const l of links.filter( l => l.flat ) ) slots.push( { type: l.type, n: l.n, flat: true, centroid: false, links: [ { ...l, at: 0 } ] } );
	for ( const s of slots ) if ( ! s.flat ) s.type = [ 'float', 'vec2', 'vec3', 'vec4' ][ s.n - 1 ];
	return { vertex: v, fragment: f, slots, pmrem: /#define ENVMAP_TYPE_PMREM/.test( fragment ) };

}

export const NOT_YET = 'WebGL has not compiled it yet';

export class GLSLMaterials {

	constructor( GPU, renderer ) {

		this.GPU = GPU; this.R = renderer; this.programs = new WeakMap(); this.nodes = new WeakMap(); this.ids = 0; this.broken = new Map(); this.failed = null; this.early = new Map(); this.counts = { built: 0, translated: 0, refused: 0, shadows: 0, copies: 0, copyMs: 0, packs: 0, ms: 0 };
		this.materials = new WebGLMaterials( renderer, renderer.properties ); this.lights = new WebGLLights( renderer.extensions ); this.lightsOf = { renderId: - 1 };
		this.empty = { '2D': blank( new DataTexture( new Uint8Array( [ 0, 0, 0, 255 ] ), 1, 1 ) ), '3D': blank( new Data3DTexture( new Uint8Array( [ 0, 0, 0, 255 ] ), 1, 1, 1 ) ), '2DArray': blank( new DataArrayTexture( new Uint8Array( [ 0, 0, 0, 255 ] ), 1, 1, 1 ) ) };
		const face = () => blank( new DataTexture( new Uint8Array( [ 0, 0, 0, 255 ] ), 1, 1 ) ); this.empty.Cube = blank( new CubeTexture( [ face(), face(), face(), face(), face(), face() ] ) );
		this.noShadow = blank( new DepthTexture( 1, 1 ) ); this.noShadow.compareFunction = LessEqualCompare; // for a shadow map that is not there yet: as WebGLUniforms has it
		this.classes = nodeClasses( GPU, this ); this.casters = new WeakSet(); this.packs = new WeakMap(); this.maxBuffers = 8; this.lightOfCamera = new WeakMap(); this.draws = new WeakMap(); this.always = 0; /* a picture of at most so many bytes is read back however often it is drawn: WebGL waits for the GPU then */ this.own = () => false; /* caller: is this texture drawn by WebGPU itself */ this.lend = () => null; /* caller: what WebGPU can read in place of this picture of a target, now, its rows as in WebGL; or null */ this.stand = new WeakMap(); // texture of WebGL -> { texture: one that WebGPU can read, n: after how many draws into it }

	}

	// -- which text, and can it be drawn

	wants( m ) { return m.isNodeMaterial !== true && m.isShadowPassMaterial !== true && m.isMaterial === true && ( this.all === true || this.casters.has( m ) || m.isShaderMaterial === true || m.onBeforeCompile !== Material.prototype.onBeforeCompile ); } // all: for tests

	writes( m ) { // colour space and tone mapping of what WebGL draws to now, as WebGLPrograms has them

		const { R } = this, later = this.gpu && this.gpu._precompilationState, t = later ? later.glTarget : R.getRenderTarget(), screen = t === null || t.isXRRenderTarget === true;
		return ( t === null ? R.outputColorSpace : t.isXRRenderTarget === true ? t.texture.colorSpace : ColorManagement.workingColorSpace ) + ':' + ( screen && m.toneMapped ? R.toneMapping : NoToneMapping );

	}

	programOf( m, o ) { // of the programs WebGL has made for a material, the one for such an object

		const mp = this.R.properties.get( m ), colours = o.isInstancedMesh === true && o.instanceColor !== null;
		const fits = p => { const t = traits( p ); return t !== null && ( m.isRawShaderMaterial === true || t.instancing === ( o.isInstancedMesh === true ) && t.colours === colours && t.skinning === ( o.isSkinnedMesh === true ) && t.batching === ( o.isBatchedMesh === true ) ); };
		const side = p => { const t = traits( p ); return t.double === ( m.side === DoubleSide ) && t.back === ( m.side === BackSide ); }; // what is seen through from both sides, WebGL draws twice, with a program for the back and one for the front
		const writes = m.isRawShaderMaterial === true || this.casters.has( m ) ? null : this.writes( m ); // one program for the screen ( sRGB, tone mapped ), another for a target
		const all = [ mp.currentProgram, ...( mp.programs !== undefined ? [ ...mp.programs.values() ].reverse() : [] ) ].filter( p => p !== undefined && fits( p ) && ( writes === null || p.writes === writes ) ); return all.find( side ) || all[ 0 ] || null;

	}

	get( program ) { // translated, once for each program of WebGL

		let e = this.programs.get( program ); if ( e !== undefined ) return e;
		const t = performance.now(); e = { id: ++ this.ids, why: null, data: null };
		try { e.data = translateProgram( program.glsl ); e.why = vet( e.data ); } catch ( x ) { e.why = 'GLSL: ' + x.message; }
		this.counts.ms += performance.now() - t; this.counts[ e.why === null ? 'translated' : 'refused' ] ++; this.programs.set( program, e ); return e;

	}

	look( m, o, scene ) {

		const p = this.programOf( m, o ); if ( p === null ) return NOT_YET;
		const e = this.get( p ); if ( e.why !== null ) return e.why;
		const b = this.broken.get( m ); if ( b !== undefined ) { if ( b.program === p ) return b.why; this.broken.delete( m ); }
		if ( o.isPoints === true && e.data.vertex.builtins.includes( 'gl_PointSize' ) ) return 'points with a size';
		if ( o.isBatchedMesh === true ) return 'BatchedMesh'; if ( o.morphTargetInfluences !== undefined && e.data.vertex.textures.some( t => t.name === 'morphTargetsTexture' ) ) return 'morph targets';
		if ( this.R.localClippingEnabled === true && m.clippingPlanes && m.clippingPlanes.length > 0 || this.R.clippingPlanes.length > 0 ) return 'clippingPlanes';
		if ( m.wireframe === true ) return 'wireframe';
		const { position } = o.geometry.attributes; if ( position ) for ( const g of e.data.vertex.inputs ) { const a = o.geometry.getAttribute( g.name ); if ( a && a.count < position.count && ( a.isInterleavedBufferAttribute ? a.data : a ).meshPerAttribute === undefined ) return `attribute ${ g.name } ends before the vertices do`; } // WebGL reads zeros there, WebGPU draws nothing at all
		const plan = this.plan( e.data, o.geometry, o ); if ( typeof plan === 'string' ) return plan;
		const { uniforms, __version } = this.R.properties.get( m ); if ( __version !== m.version ) return NOT_YET;
		for ( const s of [ e.data.vertex, e.data.fragment ] ) {

			for ( const t of s.textures ) { const why = this.textureWhy( t, valueOf( uniforms, t.name ), m, scene ); if ( why !== null ) return why; }
			for ( const g of s.uniforms ) if ( PER_DRAW[ g.name ] === undefined && ! LIGHTS[ g.name ] && uniforms[ g.name ] === undefined ) return `no value for ${ g.name }`;
			for ( const g of s.packed ) if ( ! LIGHTS[ g.name ] && uniforms[ g.name ] === undefined ) return `no value for ${ g.name }`;

		}

		const early = this.early.get( m ); if ( early !== undefined ) { this.early.delete( m ); for ( const r of early ) r.dispose(); } // three would not ask for their key again
		return null;

	}

	/** Can the object's own material for shadows ( customDepthMaterial ) be drawn: null, or why not. `point`: a point light casts shadows in the scene. WebGL has its program once it has drawn such a shadow; until then `failed` says so at the draw. */
	caster( o, point = false ) {

		if ( o.castShadow !== true || this.R.shadowMap.enabled === false ) return null;
		if ( point && o.customDistanceMaterial !== undefined ) return 'customDistanceMaterial';
		const m = o.customDepthMaterial; if ( m === undefined ) return null; if ( m.isNodeMaterial === true ) return 'a node material for shadows'; if ( this.R.shadowMap.type === VSMShadowMap ) return 'VSM shadows';
		this.casters.add( m ); const why = this.look( m, o, null ); return why === NOT_YET ? null : why;

	}

	lightOf( camera, scene ) { // whose shadow it is

		let light = this.lightOfCamera.get( camera ); if ( light === undefined ) { light = null; scene.traverse( l => { if ( l.isLight === true && l.shadow && l.shadow.camera === camera ) light = l; } ); this.lightOfCamera.set( camera, light ); } return light;

	}

	/** The material for an object's shadow: its own, or WebGL's where three's nodes have other rules than WebGL ( what is seen through, coverage, displacement ). null: three's nodes do it. */
	shadowMaterial( object, material, camera, scene ) {

		const own = object.customDepthMaterial, light = this.lightOf( camera, scene ), { shadowMap } = this.R; if ( light === null || light.isPointLight === true || shadowMap.type === VSMShadowMap || material.isNodeMaterial === true ) return null;
		if ( own === undefined && material.transparent !== true && material.alphaToCoverage !== true && ! material.alphaMap && ! material.displacementMap ) return null;
		return shadowMap._getDepthMaterial( object, material, light, shadowMap.type );

	}

	fail( m, why, program = this.R.properties.get( m ).currentProgram ) { this.failed = why; if ( program ) this.broken.set( m, { why, program } ); }

	textureWhy( t, v, m, scene ) {

		const root = t.name.replace( /\[.*/, '' ); if ( /^(boneTexture|dfgLUT|ltc_[12])$/.test( t.name ) ) return null;
		if ( LIGHTS[ root ] ) return this.R.shadowMap.type === VSMShadowMap && /Shadow/.test( root ) ? 'VSM shadows' : null;
		if ( root === 'envMap' && ( m.envMap || scene && scene.environment ) ) { v = m.envMap || scene.environment; if ( v.isPMREMTexture === true && this.gpu && this.gpu.lendEnvironment ) return null; }
		if ( v && ( v.isRenderTargetTexture === true || v.isDepthTexture === true ) && this.own( v ) === false ) { const why = this.copy( v ); if ( why !== null ) return `${ t.name } ${ why }`; }
		if ( v && v.isVideoTexture === true ) return `${ t.name } is a video`; return null;

	}

	// More attributes than WebGPU has vertex buffers ( 8 ): some of them together in one buffer, which only WebGPU sees.

	/** null: all fit; the names of those that go together; or why it cannot be. Decided by what is in the key of the geometry ( names and kinds ), as programs are shared. */
	plan( data, geometry, o ) {

		const buffers = new Map(); for ( const g of data.vertex.inputs ) { const own = g.name === 'instanceMatrix' || g.name === 'instanceColor' && o.isInstancedMesh === true, a = own ? o[ g.name ] : geometry.getAttribute( g.name ); if ( a ) { const b = a.isInterleavedBufferAttribute === true ? a.data : a, free = own === false && b === a && /^(float|vec\d)$/.test( g.type ) && g.name !== 'position'; buffers.set( b, free && ! buffers.has( b ) ? g : null ); } }
		const over = buffers.size - this.maxBuffers; if ( over <= 0 ) return null;
		for ( const instanced of [ false, true ] ) { const free = [ ...buffers ].filter( ( [ b, g ] ) => g !== null && ( b.isInstancedBufferAttribute === true ) === instanced && ( b.meshPerAttribute || 1 ) === 1 ).sort( ( [ , g ], [ , h ] ) => COUNT[ g.type ] - COUNT[ h.type ] || ( g.name < h.name ? - 1 : 1 ) ); if ( free.length > over ) return { instanced, inputs: free.slice( 0, over + 1 ).map( ( [ , g ] ) => g ) }; }
		return `${ buffers.size } vertex buffers`;

	}

	packed( geometry, plan, fresh = false ) { // the buffer for that, as the attributes are now

		let all = this.packs.get( geometry ); if ( all === undefined ) { this.packs.set( geometry, all = new Map() ); geometry.addEventListener( 'dispose', () => { for ( const p of all.values() ) this.gpu._attributes.delete( p.buffer ); all.clear(); } ); }
		const key = plan.inputs.map( g => g.name + g.type ).join(), list = plan.inputs.map( g => geometry.getAttribute( g.name ) ), count = Math.max( ...list.map( a => a ? a.count : 0 ) ); let p = all.get( key );
		if ( p === undefined || p.count !== count ) {

			if ( p !== undefined ) this.gpu._attributes.delete( p.buffer );
			const stride = plan.inputs.reduce( ( n, g ) => n + COUNT[ g.type ], 0 ), buffer = plan.instanced ? new InstancedInterleavedBuffer( new Float32Array( stride * count ), stride ) : new InterleavedBuffer( new Float32Array( stride * count ), stride ); let at = 0;
			p = { count, buffer, was: [], attributes: plan.inputs.map( g => { const a = new InterleavedBufferAttribute( buffer, COUNT[ g.type ], at ); at += COUNT[ g.type ]; return a; } ) }; all.set( key, p ); fresh = true; this.counts.packs ++;

		}
		if ( fresh === false ) return p;
		list.forEach( ( a, i ) => { // what WebGL's shader would see: numbers of any kind as floats, the missing ones 0, 0, 0, 1

			const w = p.was[ i ], { itemSize: n, offset } = p.attributes[ i ]; if ( w !== undefined && w.a === a && ( a === undefined || w.version === a.version ) ) return;
			p.was[ i ] = { a, version: a && a.version }; const { array: out, stride } = p.buffer, have = a ? Math.min( n, a.itemSize ) : 0;
			for ( let k = 0; k < count; k ++ ) for ( let c = 0; c < n; c ++ ) out[ k * stride + offset + c ] = c < have && k < a.count ? a.getComponent( k, c ) : c === 3 ? 1 : 0;
			p.buffer.needsUpdate = true;

		} );
		return p;

	}

	// Pictures that WebGL has drawn and WebGPU cannot see. Many apps draw some once, at the start ( noise, maps of the ground ): those are read back. What is drawn again and again is refused.

	/** For the caller: WebGL has drawn into this target. */
	drawn( target ) {

		if ( target === null ) return; let d = this.draws.get( target ); if ( d === undefined ) this.draws.set( target, d = { n: 0, at: [] } );
		d.n ++; d.at.push( this.R.info.render.frame ); if ( d.at.length > COPIES + 1 ) d.at.shift();

	}

	/** For the caller: something other than a render has put a picture into this target, or cleared it. It is read anew, and does not count as drawn. */
	changed( target ) {

		if ( target === null ) return; const d = this.draws.get( target ); if ( d === undefined ) this.draws.set( target, { n: 1, at: [] } ); else d.n ++;

	}

	copy( v ) { // null: `stand` has it as it is now

		const lent = this.lend( v ); if ( lent !== null ) { const had = this.stand.get( v ); if ( had !== undefined && had.n >= 0 ) had.texture.dispose(); this.stand.set( v, { n: - 1, texture: lent } ); return null; }
		const target = v.renderTarget, d = target && this.draws.get( target ), n = d ? d.n : 0; let old = this.stand.get( v ); if ( old !== undefined && old.n === - 1 ) { this.stand.delete( v ); old = undefined; } // a loan is the lender's, and over
		if ( old !== undefined && ( old.n === undefined || old.n === n ) ) return null;
		const C = { [ RGBAFormat ]: 4, [ RGFormat ]: 2, [ RedFormat ]: 1 }[ v.format ], A = { [ UnsignedByteType ]: Uint8Array, [ HalfFloatType ]: Uint16Array, [ FloatType ]: Float32Array }[ v.type ];
		if ( ! target || target.isWebGLCubeRenderTarget === true || v.isCubeTexture === true || v.isDepthTexture === true || target.depth > 1 || v.mapping === 306 || C === undefined || A === undefined ) return 'is drawn by WebGL';
		if ( n > COPIES && d.at.length > COPIES && target.width * target.height * C * A.BYTES_PER_ELEMENT > this.always && this.R.info.render.frame - d.at[ 0 ] < OFTEN ) return 'is drawn by WebGL again and again';
		const from = performance.now(), { width, height } = target, data = new A( width * height * C ), i = Math.max( 0, target.textures.indexOf( v ) );
		if ( this.R.properties.get( target ).__webglFramebuffer !== undefined ) this.R.readRenderTargetPixels( target, 0, 0, width, height, data, undefined, i );
		let t = old && old.texture; if ( t && t.image.width === width && t.image.height === height ) t.image.data = data; else { if ( t ) t.dispose(); t = new DataTexture( data, width, height, v.format, v.type ); for ( const k of [ 'wrapS', 'wrapT', 'magFilter', 'minFilter', 'anisotropy', 'colorSpace', 'generateMipmaps', 'unpackAlignment' ] ) t[ k ] = v[ k ]; t.unpackAlignment = 1; v.addEventListener( 'dispose', () => t.dispose() ); }
		t.needsUpdate = true; this.stand.set( v, { n, texture: t } ); this.counts.copies ++; this.counts.copyMs += performance.now() - from; return null;

	}

	// -- into a WebGPURenderer

	environment( m, scene ) { const t = m.envMap || scene.environment; return t.isPMREMTexture === true && this.gpu.lendEnvironment ? this.gpu.lendEnvironment( t ) : t; } // gpu.lendEnvironment: the caller's, for what WebGL's PMREMGenerator made

	nodeOf( m ) { let n = this.nodes.get( m ); if ( n === undefined ) this.nodes.set( m, n = new this.classes.GLSLNodeMaterial( m ) ); return n; } // which program, it asks when it is built, for the object there

	/** For a caller with a slot for a translator: a node material, or the reason why not. `NOT_YET` is no answer for good: WebGL has to draw it once. */
	translate( m, o, scene ) { const why = this.look( m, o, scene ); return why === null ? this.nodeOf( m ) : why; }

	install( gpu ) {

		const { _getPrecompilationState } = gpu; gpu._getPrecompilationState = () => ( { ..._getPrecompilationState.call( gpu ), glTarget: this.R.getRenderTarget() } ); // compileAsync() builds later, when WebGL has gone on to other targets
		const objects = gpu._objects, { createRenderObject } = objects; objects.createRenderObject = ( ...a ) => { const r = createRenderObject.apply( objects, a ), m = a[ 4 ]; if ( this.wants( m ) && this.programOf( m, a[ 3 ] ) === null ) { const l = this.early.get( m ); if ( l === undefined ) this.early.set( m, [ r ] ); else l.push( r ); } return r; };
		gpu._glsl = this; /* see ShadowBaseNode */ this.gpu = gpu; this.maxBuffers = gpu.backend.device ? gpu.backend.device.limits.maxVertexBuffers : 8;
		const nodes = gpu._nodes, { getCustomProgramCacheKey } = nodes, { fromMaterial } = gpu.library, self = this;
		gpu.library.fromMaterial = function ( m ) { return self.wants( m ) ? self.nodeOf( m ) : fromMaterial.call( gpu.library, m ); };
		const { _createNodeBuilder } = nodes; nodes._createNodeBuilder = function ( r, m ) { const own = r.material; if ( m !== own && self.wants( own ) ) { const why = 'its shader could not be built', p = self.programOf( own, r.object ); self.fail( own, why, p || undefined ); if ( p !== null ) self.get( p ).why = why; /* other materials share it */ } return _createNodeBuilder.call( nodes, r, m ); }; // three draws something plain then
		nodes.getCustomProgramCacheKey = function ( m, scene ) { if ( self.wants( m ) === false ) return getCustomProgramCacheKey.call( nodes, m, scene ); const { programs } = self.R.properties.get( m ); return 'glsl' + self.writes( m ) + ( programs === undefined ? '' : [ ...programs.values() ].map( p => p.glsl ? self.get( p ).id : '-' ).join() ); };

	}

	/** The shadow of an object with a material of its own for that, as WebGLShadowMap has it ( nodes/lighting/ShadowBaseNode.js ). False: three's way. Nothing of the renderer is replaced for it: that would read as the user's code, and every list lose its fast paths. */
	shadow( gpu, object, scene, camera, geometry, material, ...rest ) {

		const over = scene.overrideMaterial, own = over !== null && over.isShadowPassMaterial === true ? this.shadowMaterial( object, material, camera, scene ) : null; if ( own === null ) return false;
		this.casters.add( own ); const why = this.look( own, object, null ); if ( why !== null ) { this.failed = why; return true; }
		this.counts.shadows ++; scene.overrideMaterial = null; try { gpu.renderObject( object, scene, camera, geometry, own, ...rest ); } finally { scene.overrideMaterial = over; } return true;

	}

	// -- values

	/** Lights as WebGL counts them, with WebGPU's shadow maps. Once a render. */
	lightState( frame ) {

		const l = this.lightsOf; if ( l.renderId === frame.renderId && l.camera === frame.camera && l.scene === frame.scene ) return this.lights.state;
		l.renderId = frame.renderId; l.camera = frame.camera; l.scene = frame.scene; const list = [ ...frame.renderer.lighting.getNode( frame.scene, frame.camera ).getLights() ];
		this.lights.setup( list ); this.lights.setupView( list, frame.camera ); return this.lights.state;

	}

	prepare( frame ) { // what setProgram of WebGLRenderer does for a material

		const { material: m, scene } = frame, { uniforms: u } = this.R.properties.get( m ), R = this.R; if ( u === undefined ) return null;
		if ( scene.fog && m.fog === true && u.fogColor !== undefined ) this.materials.refreshFogUniforms( u, scene.fog );
		if ( u.dfgLUT !== undefined ) u.dfgLUT.value = getDFGLUT();
		const flag = m.uniformsNeedUpdate; this.materials.refreshMaterialUniforms( u, m, R.getPixelRatio(), R.domElement.height / R.getPixelRatio(), null ); if ( m.isShaderMaterial ) m.uniformsNeedUpdate = flag; // WebGL may have to see it yet
		if ( ( m.isMeshStandardMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial ) && m.envMap === null && scene.environment ) u.envMapIntensity.value = scene.environmentIntensity;
		return u;

	}

}

const TRAITS = new WeakMap();

/** What a program of WebGL is for, by its defines. Read once: the text is long, and this is asked for each object in each picture. */
function traits( program ) {

	let t = TRAITS.get( program );
	if ( t === undefined ) {

		const has = ( stage, k ) => program.glsl[ stage ].includes( '#define ' + k + '\n' );
		t = program.glsl === undefined ? null : { instancing: has( 0, 'USE_INSTANCING' ), colours: has( 0, 'USE_INSTANCING_COLOR' ), skinning: has( 0, 'USE_SKINNING' ), batching: has( 0, 'USE_BATCHING' ), double: has( 1, 'DOUBLE_SIDED' ), back: has( 1, 'FLIP_SIDED' ) };
		TRAITS.set( program, t );

	}

	return t;

}

const blank = t => { t.needsUpdate = true; return t; };
const valueOf = ( uniforms, name ) => { const m = /^(\w+)(?:\[(\d+)\])?$/.exec( name ), u = uniforms && uniforms[ m[ 1 ] ]; return u === undefined ? undefined : m[ 2 ] === undefined ? u.value : u.value && u.value[ m[ 2 ] ]; };

/** What the translation itself allows, but this host does not. */
function vet( { vertex, fragment, slots } ) {

	if ( fragment.outputs.length > 1 ) return 'more than one colour';
	if ( fragment.builtins.includes( 'gl_PointCoord' ) ) return 'gl_PointCoord';
	if ( slots.length > 14 ) return `${ slots.length } varyings`;
	for ( const s of [ vertex, fragment ] ) for ( const t of s.textures ) if ( /^(transmissionSamplerMap|transmissionDepthMap|morphTexture|batching\w*Texture|probesSH)/.test( t.name ) ) return t.name;
	for ( const a of vertex.inputs ) if ( ! COUNT[ a.type ] || /^mat[23]/.test( a.type ) || a.type === 'mat4' && a.name !== 'instanceMatrix' ) return `attribute ${ a.name } of type ${ a.type }`;
	return null;

}

// Uniforms three sets for each draw, by itself and not through a material
const PER_DRAW = {
	glsl_host: ( v, f ) => { const up = f.camera.projectionMatrix.elements[ 5 ] < 0 ? 1 : - 1, t = f.renderer.getRenderTarget(); v.set( up, t === null ? f.renderer.domElement.height : t.height ); }, // x: 1 if row 0 of the picture is its bottom, as in WebGL
	modelMatrix: ( v, f ) => { v.copy( f.object.matrixWorld ); },
	modelViewMatrix: ( v, f ) => { v.multiplyMatrices( f.camera.matrixWorldInverse, f.object.matrixWorld ); },
	normalMatrix: ( v, f ) => { v.getNormalMatrix( _m4.multiplyMatrices( f.camera.matrixWorldInverse, f.object.matrixWorld ) ); },
	projectionMatrix: ( v, f ) => { const e = v.copy( f.camera.projectionMatrix ).elements; if ( e[ 5 ] < 0 ) for ( let i = 1; i < 16; i += 4 ) e[ i ] = - e[ i ]; if ( f.camera.coordinateSystem === WebGPUCoordinateSystem ) for ( let i = 2; i < 16; i += 4 ) e[ i ] = 2 * e[ i ] - e[ i + 1 ]; },
	viewMatrix: ( v, f ) => { v.copy( f.camera.matrixWorldInverse ); },
	cameraPosition: ( v, f ) => { v.setFromMatrixPosition( f.camera.matrixWorld ); },
	isOrthographic: ( v, f ) => f.camera.isOrthographicCamera === true ? 1 : 0,
	logDepthBufFC: ( v, f ) => 2 / ( Math.log( f.camera.far + 1 ) / Math.LN2 ),
	toneMappingExposure: ( v, f, g ) => g.R.toneMappingExposure,
	receiveShadow: ( v, f ) => f.object.receiveShadow === true ? 1 : 0,
	bindMatrix: ( v, f ) => { v.copy( f.object.bindMatrix ); }, bindMatrixInverse: ( v, f ) => { v.copy( f.object.bindMatrixInverse ); },
	center: ( v, f ) => { v.copy( f.object.center ); }
};

const holder = { vec2: () => new Vector2(), vec3: () => new Vector3(), vec4: () => new Vector4(), mat3: () => new Matrix3(), mat4: () => new Matrix4(), float: () => 0, int: () => 0, uint: () => 0, bool: () => 0 };
const KEYS = [ [ 'x', 'y', 'z', 'w' ], [ 'r', 'g', 'b', 'a' ] ];

/** Any form of value an app may give a uniform, as numbers into `out`. */
function numbers( v, n, out, at, from = 0 ) {

	if ( v === null || v === undefined ) return;
	if ( typeof v === 'number' || typeof v === 'boolean' ) { out[ at ] = Number( v ); return; }
	const a = v.elements || ( typeof v.length === 'number' ? v : null );
	if ( a !== null ) { for ( let i = 0; i < n; i ++ ) out[ at + i ] = a[ from + i ]; return; }
	const k = v.isColor === true ? KEYS[ 1 ] : KEYS[ 0 ]; for ( let i = 0; i < n; i ++ ) if ( v[ k[ i ] ] !== undefined ) out[ at + i ] = v[ k[ i ] ];

}

const _n = new Array( 16 );

function nodeClasses( GPU, glsl ) {

	const { Node, NodeMaterial, UniformNode, ReferenceAttributeNode, TextureNode, CubeTextureNode, Texture3DNode, BufferNode, PMREMNode, NodeUpdateType } = GPU, { nodeObject, vec3, vec4, float, referenceAttribute } = GPU.TSL;

	// a texture as a binding and no more: where it is read stands in the translated text
	const bare = C => class extends C {

		constructor( t ) { super( t ); this.mergeable = false; } // two that hold one texture now may hold two in the next material of the program
		setup() {}
		analyze() {}
		generate( builder ) { if ( this.compared === true ) this._samplerComparison = true; return UniformNode.prototype.generate.call( this, builder, 'property' ); }

	};
	const KIND = { '2D': bare( TextureNode ), '2DArray': bare( TextureNode ), Cube: bare( CubeTextureNode ), '3D': bare( Texture3DNode ) };

	class PackedAttribute extends ReferenceAttributeNode { // each object binds the buffer of its own geometry

		constructor( plan, i ) { super( plan.inputs[ i ].name, plan.inputs[ i ].type ); this.plan = plan; this.i = i; }
		getAttribute( o ) { return glsl.packed( o.geometry, this.plan, true ).attributes[ this.i ]; }

	}

	/** All uniforms of one program, and their values before each draw. Programs are shared by materials and objects, so all is read from the frame. */
	class Values extends Node {

		constructor( data ) {

			super( 'void' ); this.updateType = NodeUpdateType.OBJECT; this.updateBeforeType = NodeUpdateType.OBJECT; this.plan = null; this.data = data; this.single = []; this.draw = []; this.packed = []; this.textures = []; this.nodes = {};
			const stages = [ data.vertex, data.fragment ], once = ( list, f ) => { const seen = new Set(); for ( const s of stages ) for ( const g of s[ list ] ) if ( ! seen.has( g.name ) ) { seen.add( g.name ); f( g ); } };
			const add = ( name, type ) => { const n = new UniformNode( holder[ type ](), type === 'bool' ? 'uint' : type ); this.nodes[ name ] = n; return n; };
			this.draw.push( { node: add( 'glsl_host', 'vec2' ), set: PER_DRAW.glsl_host } );
			once( 'uniforms', g => { const node = add( g.name, g.type ); if ( PER_DRAW[ g.name ] ) this.draw.push( { node, set: PER_DRAW[ g.name ] } ); else this.single.push( { node, name: g.name, n: COUNT[ g.type ], light: LIGHTS[ g.name ], number: COUNT[ g.type ] === 1 } ); } );
			once( 'textures', g => { const node = new KIND[ g.shape ]( g.shadow === true && g.shape === '2D' ? glsl.noShadow : glsl.empty[ g.shape ] ); node.compared = g.shadow; this.textures.push( { node, ...g, root: g.name.replace( /\[.*/, '' ), index: Number( /\[(\d+)\]/.exec( g.name )?.[ 1 ] ?? - 1 ), light: LIGHTS[ g.name.replace( /\[.*/, '' ) ] } ); this.nodes[ 'texture ' + g.name ] = node; } );
			this.buffers = stages.map( s => { if ( s.slots === 0 ) return null; const a = new Float32Array( s.slots * 4 ), node = new BufferNode( a, 'vec4', s.slots ); this.packed.push( { a, list: s.packed } ); return node; } );
			this.last = { renderId: - 1, material: null };

		}

		setup() {} // its parts are built by the stages

		updateBefore( frame ) { if ( this.plan !== null ) glsl.packed( frame.object.geometry, this.plan, true ); } // the app may have written into them

		update( frame ) {

			const { material: m, object: o } = frame, { last } = this;
			for ( const d of this.draw ) { const r = d.set( d.node.value, frame, glsl ); if ( r !== undefined ) d.node.value = r; }
			if ( o.isSkinnedMesh === true ) { const s = o.skeleton; if ( s.glslFrame !== frame.frameId ) { s.glslFrame = frame.frameId; if ( s.boneTexture === null ) s.computeBoneTexture(); s.update(); } }

			if ( last.renderId !== frame.renderId || last.material !== m || m.uniformsNeedUpdate === true ) { // else another object of the same material in the same picture

				last.renderId = frame.renderId; last.material = m;
				const u = glsl.prepare( frame ), lights = glsl.lightState( frame ); if ( u === null ) { glsl.fail( m, 'WebGL has let go of it' ); return; }

				for ( const s of this.single ) {

					const v = s.light !== undefined ? lights[ s.light ] : u[ s.name ] === undefined ? undefined : u[ s.name ].value; if ( v === undefined || v === null ) continue;
					numbers( v, s.n, _n, 0 ); const t = s.node; if ( s.number ) t.value = _n[ 0 ]; else if ( t.value.elements !== undefined ) for ( let i = 0; i < s.n; i ++ ) t.value.elements[ i ] = _n[ i ]; else t.value.fromArray( _n );

				}

				for ( const p of this.packed ) for ( const g of p.list ) {

					const root = LIGHTS[ g.name ] !== undefined ? lights[ LIGHTS[ g.name ] ] : u[ g.name ] && u[ g.name ].value, top = array( g.type );
					if ( LIGHTS[ g.name ] !== undefined && top !== null && root.length !== top.n ) { glsl.fail( m, 'another number of lights' ); continue; }
					if ( root === null || root === undefined ) continue;
					for ( const q of g.parts ) { let v = root; for ( const k of q.path ) v = v === undefined || v === null ? v : v[ k ]; fill( p.a, q, v ); }

				}

				this.bind( u, lights, m, frame );

			}

			for ( const t of this.textures ) if ( t.name === 'boneTexture' ) t.node.value = o.skeleton.boneTexture;

		}

		bind( u, lights, m, { scene } ) {

			for ( const t of this.textures ) {

				if ( t.name === 'boneTexture' ) continue;
				let v = t.light !== undefined ? t.index < 0 ? lights[ t.light ] : lights[ t.light ][ t.index ] : valueOf( u, t.name );
				if ( t.root === 'envMap' && this.pmrem !== undefined ) { this.pmrem.value = glsl.environment( m, scene ); v = this.pmrem._texture.value; } else if ( v && ( v.isRenderTargetTexture === true || v.isDepthTexture === true ) && t.light === undefined && glsl.own( v ) === false ) { const why = glsl.copy( v ); if ( why !== null ) { glsl.failed = `${ t.name } ${ why }`; continue; } /* WebGL drew it this time: no lasting verdict */ v = glsl.stand.get( v ).texture; }
				if ( v !== null && v !== undefined && v.isTexture !== true && v.texture ) v = v.texture;
				t.node.value = v || ( t.shadow === true && t.shape === '2D' ? glsl.noShadow : glsl.empty[ t.shape ] );

			}

		}

	}

	class Stage extends Node {

		constructor( values, data, stage ) { super( 'vec4' ); this.values = values; this.data = data; this.stage = stage; }

		setup( builder ) {

			const { values, data, stage } = this, d = data[ stage ], { material: m, scene } = builder;
			values.build( builder ); for ( const k in values.nodes ) values.nodes[ k ].build( builder );
			if ( stage === 'vertex' ) { const plan = values.plan = glsl.plan( data, builder.geometry, builder.object ); this.attributes = d.inputs.map( g => { const at = plan === null || typeof plan === 'string' ? - 1 : plan.inputs.findIndex( p => p.name === g.name ); if ( at >= 0 ) { const node = new PackedAttribute( plan, at ); node.build( builder ); return node; } const from = g.name === 'instanceMatrix' ? 'mat4' : g.name === 'instanceColor' && builder.object.isInstancedMesh ? 'vec3' : null; if ( from === null ) return null; const node = referenceAttribute( g.name, from ); node.build( builder ); return node; } ); } else {

				// the shadow maps are drawn by three's nodes for shadows. One of each light, shared with other materials
				if ( builder.renderer.shadowMap.enabled === true && d.packed.concat( data.vertex.packed ).some( g => /Shadow/.test( g.name ) ) ) { const { context } = builder, nodes = ( builder.context = { ...context, materialLightings: [] }, builder.lightsNode.getLightNodes( builder ) ); builder.context = context; for ( const n of nodes ) if ( n.light.castShadow === true && n.light.shadow ) { if ( n.shadowNode === null || n.shadowNode === undefined ) n.setupShadow( builder ); if ( n.shadowNode ) n.shadowNode.build( builder ); } }
				if ( data.pmrem && d.textures.some( t => t.name === 'envMap' ) ) { if ( m.envMap || scene.environment ) { values.pmrem = new PMREMNode( glsl.environment( m, scene ), vec3( 0, 1, 0 ), float( 0 ) ); values.pmrem.build( builder ); } }
				values.bind( glsl.prepare( { material: m, scene } ), /* WebGL may have compiled it and not drawn with it: it has no values then */ glsl.lightState( { renderId: - 2, renderer: builder.renderer, scene, camera: builder.camera } ), m, { scene } ); // their kind decides the text

			}

		}

		analyze() {}

		generate( builder ) {

			const { values, data, stage } = this, d = data[ stage ], at = stage === 'vertex' ? 0 : 1, name = {}, lines = []; let buffer = '';
			for ( const g of [ { name: 'glsl_host' }, ...d.uniforms ] ) name[ g.name ] = UniformNode.prototype.generate.call( values.nodes[ g.name ], builder, null );
			if ( values.buffers[ at ] !== null ) buffer = values.buffers[ at ].build( builder );

			const access = d.accesses.map( a => textureAccess( builder, a, values.nodes[ 'texture ' + a.texture ] ) );
			const code = builder.getCodeFromNode( this, 'code' ); code.code = '// translated from GLSL\n' + d.code.replace( /§\[§/g, buffer + '[' ).replace( /§\]§/g, ']' ).replace( /§(\w+)§/g, ( _, n ) => name[ n ] ) + '\n' + access.join( '\n' ) + '\n';
			( builder.codes[ stage ] || ( builder.codes[ stage ] = [] ) ).push( code ); const host = name.glsl_host;

			if ( stage === 'vertex' ) {

				if ( d.builtins.includes( 'gl_VertexID' ) ) lines.push( `gl_VertexID = i32( ${ builder.getVertexIndex() } );` );
				if ( d.builtins.includes( 'gl_InstanceID' ) ) lines.push( `gl_InstanceID = i32( ${ builder.getInstanceIndex() } );` );
				d.inputs.forEach( ( g, i ) => lines.push( `${ g.code } = ${ this.attributes[ i ] !== null ? this.attributes[ i ].build( builder, g.name === 'instanceColor' ? 'vec3' : g.type ) : attribute( builder, g ) };` ) );
				lines.push( `${ d.main }();`, `gl_Position.y *= - ${ host }.x;`, 'gl_Position.z = ( gl_Position.z + gl_Position.w ) * 0.5;' );
				for ( const s of data.slots ) if ( s.varying ) lines.push( `varyings.${ s.varying } = ${ s.links.length === 1 ? s.links[ 0 ].from : `${ W[ s.type ] }( ${ s.links.map( l => l.from ).join( ', ' ) } )` };` );
				builder.addFlowCode( '\n' + lines.join( '\n' ) + '\n' ); return 'gl_Position';

			}

			data.slots.forEach( ( s, i ) => { const v = builder.getVaryingFromNode( new Node( s.type ), 'glslVarying' + i, s.type, s.flat ? 'flat' : s.centroid ? 'perspective' : null, s.flat ? 'either' : s.centroid ? 'centroid' : null ); v.needsInterpolation = true; s.varying = v.name; for ( const l of s.links ) lines.push( `${ l.to } = ${ v.name }${ s.links.length === 1 ? '' : '.' + 'xyzw'.slice( l.at, l.at + l.n ) };` ); } );
			if ( d.builtins.includes( 'gl_FragCoord' ) || d.builtins.includes( 'gl_FragDepth' ) ) { builder.getFragCoord(); if ( d.builtins.includes( 'gl_FragCoord' ) ) lines.push( `gl_FragCoord = vec4<f32>( fragCoord.x, select( ${ host }.y - fragCoord.y, fragCoord.y, ${ host }.x > 0.0 ), fragCoord.zw );` ); if ( d.builtins.includes( 'gl_FragDepth' ) ) lines.push( 'gl_FragDepth = fragCoord.z;' ); }
			if ( d.builtins.includes( 'gl_FrontFacing' ) ) lines.push( `gl_FrontFacing = ${ builder.getFrontFacing() };` );
			lines.push( `${ d.main }();` ); if ( d.builtins.includes( 'gl_FragDepth' ) ) lines.push( `${ builder.getFragDepth() } = gl_FragDepth;` );
			builder.addFlowCode( '\n' + lines.join( '\n' ) + '\n' ); return d.outputs.length > 0 ? d.outputs[ 0 ].code : d.builtins.includes( 'gl_FragColor' ) ? 'gl_FragColor' : 'vec4<f32>( 0.0 )';

		}

	}

	class GLSLNodeMaterial extends NodeMaterial {

		static get type() { return 'GLSLNodeMaterial'; }

		constructor( source ) { super(); for ( const k of Object.keys( source ) ) if ( k in this && k !== 'uuid' && k !== 'onBeforeCompile' && k !== 'customProgramCacheKey' ) this[ k ] = source[ k ]; this.fog = false; }

		setup( builder ) {

			const { context } = builder; context.setupNormal = () => this.setupNormal( builder ); context.setupPositionView = () => this.setupPositionView( builder ); context.setupModelViewProjection = () => this.setupModelViewProjection( builder );
			const p = glsl.programOf( builder.material, builder.object ), e = p === null ? null : glsl.get( p );
			if ( e === null || e.why !== null ) { if ( e === null ) glsl.failed = NOT_YET; else glsl.fail( builder.material, e.why, p );
				 this.fragmentNode = vec4( 0 ); super.setup( builder ); this.fragmentNode = null; return; }
			glsl.counts.built ++;
			const data = { ...e.data, slots: e.data.slots.map( s => ( { ...s } ) ) }, values = new Values( data ), stages = [ new Stage( values, data, 'vertex' ), new Stage( values, data, 'fragment' ) ]; 
			stages.forEach( s => { builder.addStack(); builder.stack.outputNode = nodeObject( s ); builder.addFlow( s.stage, builder.removeStack() ); } );
			builder.context.position = null; builder.observer = this.setupObserver( builder ); builder.observer.hasNode = true; // the values are asked for at every draw: the app changes them without a sign

		}

	}

	return { GLSLNodeMaterial };

}

function fill( out, { type, count, at }, v ) {

	const n = COUNT[ type ], cols = /^mat(\d)/.exec( type ), c = cols ? Number( cols[ 1 ] ) : 1, r = n / c, flat = count > 1 && v && typeof v[ 0 ] === 'number';
	if ( v === null || v === undefined ) return;
	for ( let i = 0; i < count; i ++ ) { const x = count === 1 ? Array.isArray( v ) && typeof v[ 0 ] === 'object' ? v[ 0 ] : v : flat ? v : v[ i ]; if ( x === undefined ) return; numbers( x, n, _n, 0, flat ? i * n : 0 ); for ( let j = 0; j < c; j ++ ) for ( let k = 0; k < r; k ++ ) out[ ( at + i * c + j ) * 4 + k ] = _n[ j * r + k ]; }

}

/** A vertex attribute as GLSL would see it: numbers of any kind become floats, what is missing ( 0, 0, 0, 1 ). */
function attribute( builder, g ) {

	const a = builder.geometry.getAttribute( g.name ), n = COUNT[ g.type ], scalar = /^i/.test( g.type ) ? 'i32' : /^u/.test( g.type ) ? 'u32' : 'f32', fixed = builder.material.defaultAttributeValues, rest = a === undefined && fixed && fixed[ g.name ] || [ 0, 0, 0, 1 ];
	if ( a === undefined ) return n === 1 ? `${ scalar }( ${ rest[ 0 ] } )` : `${ W[ g.type ] }( ${ Array.from( { length: n }, ( _, i ) => `${ scalar }( ${ rest[ i ] ?? 0 } )` ).join( ', ' ) } )`;
	const type = builder.getTypeFromAttribute( a ), have = Math.min( a.itemSize, 4 ), { name } = builder.getAttribute( g.name, type );
	if ( type === g.type ) return name;
	const list = Array.from( { length: n }, ( _, i ) => i < have ? `${ scalar }( ${ have === 1 ? name : name + '.' + 'xyzw'[ i ] } )` : `${ scalar }( ${ i === 3 ? 1 : 0 } )` ); return n === 1 ? list[ 0 ] : `${ W[ g.type ] }( ${ list.join( ', ' ) } )`;

}

/** The function behind one kind of access to one texture. */
function textureAccess( builder, a, node ) {

	const t = node.value, name = UniformNode_generate( node, builder ), ours = t.isRenderTargetTexture === true || t.isDepthTexture === true; // drawn by WebGPU: its first row is the top, and its cubes are mirrored
	const head = `fn ${ a.name }( ${ a.params.map( ( p, i ) => `p${ i } : ${ p }` ).join( ', ' ) } ) -> ${ a.result } {`, lod = a.op.startsWith( 'cmp' ) ? 2 : 1, offset = a.op.endsWith( 'offset' ), op = a.op.replace( /^cmp|offset$/g, '' );
	const size = l => `vec2<i32>( textureDimensions( ${ name }, ${ l } ) )`, layer = a.layered ? `i32( p0.z + 0.5 )` : null;
	if ( op === 'size' ) return `${ head } return ${ a.layered ? `vec3<i32>( ${ size( 'p0' ) }, i32( textureNumLayers( ${ name } ) ) )` : a.shape === '3D' ? `vec3<i32>( textureDimensions( ${ name }, p0 ) )` : size( 'p0' ) }; }`;
	const value = s => t.isDepthTexture === true && a.op.startsWith( 'cmp' ) === false ? `vec4<f32>( ${ s }, 0.0, 0.0, 1.0 )` : s;
	if ( op === 'fetch' ) return `${ head } return ${ value( `textureLoad( ${ name }, ${ a.layered ? 'p0.xy, p0.z' : ours ? `vec2<i32>( p0.x, ${ size( 'p1' ) }.y - 1 - p0.y )` : 'p0' }, p1 )` ) }; }`;

	let uv = a.layered ? 'p0.xy' : 'p0'; if ( ours ) uv = a.shape === 'Cube' ? 'vec3<f32>( - p0.x, p0.yz )' : a.shape === '2D' ? 'vec2<f32>( p0.x, 1.0 - p0.y )' : uv;
	const args = s => [ name, name + '_sampler', uv, ...( layer === null ? [] : [ layer ] ), ...s ].join( ', ' );
	if ( a.op.startsWith( 'cmp' ) ) return `${ head } return textureSampleCompareLevel( ${ args( [ 'p1' ] ) } ); }`;

	if ( builder._needsSampler( node ) === false ) { // no filter: the texel itself

		const wrap = ( w, c ) => w === RepeatWrapping ? `fract( ${ c } )` : w === MirroredRepeatWrapping ? `( 1.0 - abs( fract( ${ c } * 0.5 ) * 2.0 - 1.0 ) )` : `clamp( ${ c }, 0.0, 1.0 )`, l = op === 'lod' ? 'i32( p1 + 0.5 )' : '0';
		if ( a.shape === '3D' ) return `${ head } let d = vec3<i32>( textureDimensions( ${ name }, ${ l } ) ); return textureLoad( ${ name }, clamp( vec3<i32>( floor( p0 * vec3<f32>( d ) ) ), vec3<i32>( 0 ), d - 1 ), ${ l } ); }`;
		return `${ head } let d = ${ size( l ) }; let u = ${ uv }; let w = vec2<f32>( ${ wrap( t.wrapS, 'u.x' ) }, ${ wrap( t.wrapT, 'u.y' ) } ); return ${ value( `textureLoad( ${ name }, clamp( vec2<i32>( floor( w * vec2<f32>( d ) ) ), vec2<i32>( 0 ), d - 1 ), ${ layer === null ? '' : layer + ', ' }${ l } )` ) }; }`;

	}

	const last = offset ? [ `p${ a.params.length - 1 }` ] : [], depth = t.isDepthTexture === true;
	if ( op === 'lod' || builder.shaderStage === 'vertex' ) return `${ head } return ${ value( `textureSampleLevel( ${ args( [ op === 'lod' ? depth ? `i32( p${ lod } )` : `p${ lod }` : depth ? '0' : '0.0', ...last ] ) } )` ) }; }`;
	if ( op === 'bias' ) return `${ head } return textureSampleBias( ${ args( [ 'p1', ...last ] ) } ); }`;
	if ( op === 'grad' ) return `${ head } return textureSampleGrad( ${ args( [ 'p1', 'p2', ...last ] ) } ); }`;
	return `${ head } return ${ value( `textureSample( ${ args( last ) } )` ) }; }`;

}

const UniformNode_generate = ( node, builder ) => node.generate( builder, 'property' );
