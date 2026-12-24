// A WebGL2 context without a GPU, for Node: it answers what three.js asks and records every call it gets.
// What is recorded is what a real GL would read (as in 3rs/gate/pages/gl-recorder.js): the slice a call selects,
// not the array it selects from, floats as f32, and GL objects by the order in which they were made.
// Uniforms and attributes are found by a small preprocessor over the GLSL three hands to shaderSource: one is
// "active" if the preprocessed text names it outside its declaration. A real driver may drop a few more.
import { CONSTANTS, METHODS } from './gl-names.mjs';

const G = CONSTANTS;
const TYPES = { float: G.FLOAT, int: G.INT, bool: G.BOOL, uint: G.UNSIGNED_INT, vec2: G.FLOAT_VEC2, vec3: G.FLOAT_VEC3, vec4: G.FLOAT_VEC4, ivec2: G.INT_VEC2, ivec3: G.INT_VEC3, ivec4: G.INT_VEC4,
	uvec2: G.UNSIGNED_INT_VEC2, uvec3: G.UNSIGNED_INT_VEC3, uvec4: G.UNSIGNED_INT_VEC4,
	mat2: G.FLOAT_MAT2, mat3: G.FLOAT_MAT3, mat4: G.FLOAT_MAT4, sampler2D: G.SAMPLER_2D, sampler3D: G.SAMPLER_3D, samplerCube: G.SAMPLER_CUBE, sampler2DShadow: G.SAMPLER_2D_SHADOW,
	samplerCubeShadow: G.SAMPLER_CUBE_SHADOW, sampler2DArray: G.SAMPLER_2D_ARRAY, sampler2DArrayShadow: G.SAMPLER_2D_ARRAY_SHADOW, isampler2D: G.INT_SAMPLER_2D, usampler2D: G.UNSIGNED_INT_SAMPLER_2D };

function truth( expr, defs ) {

	let s = expr.replace( /defined\s*\(?\s*(\w+)\s*\)?/g, ( _, n ) => defs.has( n ) ? '1' : '0' );
	for ( let i = 0; i < 8; i ++ ) s = s.replace( /[A-Za-z_]\w*/g, n => defs.has( n ) ? '(' + ( defs.get( n ) || '1' ) + ')' : '0' );
	try { return Boolean( Function( 'return (' + s + ')' )() ); } catch ( e ) { throw new Error( 'first-touch gl: #if ' + expr + ' -> ' + s ); }

}

function preprocess( src ) {

	const defs = new Map( [ [ 'GL_ES', '1' ], [ '__VERSION__', '300' ] ] ), out = [], stack = [];
	let on = true;

	for ( const line of src.replace( /\/\*[\s\S]*?\*\//g, '' ).replace( /\/\/[^\n]*/g, '' ).replace( /\\\n/g, ' ' ).split( '\n' ) ) {

		const m = /^\s*#\s*(\w+)\s*(.*?)\s*$/.exec( line );
		if ( m === null ) { if ( on ) out.push( line ); continue; }
		const [ , d, rest ] = m;
		if ( d === 'ifdef' || d === 'ifndef' || d === 'if' ) {

			const v = on && ( d === 'if' ? truth( rest, defs ) : defs.has( rest.split( /\s/ )[ 0 ] ) === ( d === 'ifdef' ) );
			stack.push( { outer: on, done: v } ); on = v;

		} else if ( d === 'elif' ) { const t = stack[ stack.length - 1 ]; on = t.outer && ! t.done && truth( rest, defs ); if ( on ) t.done = true; }
		else if ( d === 'else' ) { const t = stack[ stack.length - 1 ]; on = t.outer && ! t.done; t.done = true; }
		else if ( d === 'endif' ) on = stack.pop().outer;
		else if ( on && d === 'define' ) { const q = /^(\w+)(\([^)]*\))?\s*(.*)$/.exec( rest ); defs.set( q[ 1 ], q[ 2 ] ? '1' : q[ 3 ] ); out.push( q[ 3 ] ); }
		else if ( on && d === 'undef' ) defs.delete( rest );

	}

	return { text: out.join( '\n' ), defs };

}

const parsed = new Map(); // source -> { uniforms, attributes }

function parse( src, vertex ) {

	let r = parsed.get( src );
	if ( r !== undefined ) return r;
	const { text, defs } = preprocess( src );
	const size = s => { if ( ! s ) return 0; let v = s; for ( let i = 0; i < 4; i ++ ) v = v.replace( /[A-Za-z_]\w*/g, n => defs.get( n ) || '0' ); return Function( 'return (' + v + ')' )() | 0; };
	const count = new Map();
	for ( const w of text.match( /[A-Za-z_]\w*/g ) || [] ) count.set( w, ( count.get( w ) || 0 ) + 1 );
	const structs = new Map();
	for ( const m of text.matchAll( /struct\s+(\w+)\s*\{([^}]*)\}/g ) ) structs.set( m[ 1 ], [ ...m[ 2 ].matchAll( /(\w+)\s+(\w+)\s*(?:\[([^\]]*)\])?\s*;/g ) ].map( f => [ f[ 1 ], f[ 2 ], size( f[ 3 ] ) ] ) );
	const uniforms = [], attributes = [];

	for ( const m of text.matchAll( /\buniform\s+(?:(?:lowp|mediump|highp)\s+)?(\w+)\s+(\w+)\s*(?:\[([^\]]*)\])?\s*;/g ) ) {

		const [ , type, name, arr ] = m, n = size( arr );
		if ( count.get( name ) < 2 ) continue;
		if ( TYPES[ type ] !== undefined ) uniforms.push( { name: arr ? name + '[0]' : name, type: TYPES[ type ], size: arr ? n : 1 } );
		else if ( structs.has( type ) ) for ( let i = 0; i < ( arr ? n : 1 ); i ++ ) for ( const [ t, f, k ] of structs.get( type ) ) uniforms.push( { name: ( arr ? `${name}[${i}].${f}` : `${name}.${f}` ) + ( k ? '[0]' : '' ), type: TYPES[ t ], size: k || 1 } );
		else throw new Error( 'first-touch gl: uniform type ' + type );

	}

	if ( vertex ) for ( const m of text.matchAll( /\b(?:attribute|in)\s+(?:(?:lowp|mediump|highp)\s+)?(vec[234]|float|mat[234]|u?int|[iu]vec[234])\s+(\w+)\s*;/g ) ) if ( count.get( m[ 2 ] ) >= 2 ) attributes.push( { name: m[ 2 ], type: TYPES[ m[ 1 ] ], size: 1 } );
	r = { uniforms, attributes };
	parsed.set( src, r );
	return r;

}

const f32 = Math.fround;
const EXT = {
	EXT_color_buffer_float: {}, EXT_color_buffer_half_float: {}, OES_texture_float_linear: {}, EXT_texture_filter_anisotropic: { MAX_TEXTURE_MAX_ANISOTROPY_EXT: 0x84FF, TEXTURE_MAX_ANISOTROPY_EXT: 0x84FE },
	KHR_parallel_shader_compile: { COMPLETION_STATUS_KHR: 0x91B1 }, WEBGL_multi_draw: 'multi'
};
const PARAMS = { [ G.VERSION ]: 'WebGL 2.0 (3rs first-touch)', [ G.MAX_VERTEX_ATTRIBS ]: 16, [ G.MAX_TEXTURE_IMAGE_UNITS ]: 16, [ G.MAX_VERTEX_TEXTURE_IMAGE_UNITS ]: 16, [ G.MAX_COMBINED_TEXTURE_IMAGE_UNITS ]: 32,
	[ G.MAX_TEXTURE_SIZE ]: 8192, [ G.MAX_CUBE_MAP_TEXTURE_SIZE ]: 8192, [ G.MAX_VERTEX_UNIFORM_VECTORS ]: 4096, [ G.MAX_VARYING_VECTORS ]: 30, [ G.MAX_FRAGMENT_UNIFORM_VECTORS ]: 1024, [ G.MAX_SAMPLES ]: 4, [ G.SAMPLES ]: 0,
	[ G.MAX_UNIFORM_BUFFER_BINDINGS ]: 72, [ 0x84FF ]: 16, [ G.IMPLEMENTATION_COLOR_READ_FORMAT ]: G.RGBA, [ G.IMPLEMENTATION_COLOR_READ_TYPE ]: G.UNSIGNED_BYTE };

/** hash of a typed array's bytes, NaN payloads aside; short enough for a log line */
function digest( a ) {

	let h = 0x811c9dc5;
	const fl = a instanceof Float32Array || a instanceof Float64Array;
	const v = fl ? new Uint32Array( Float32Array.from( a, x => x !== x ? NaN : x ).buffer ) : a;
	for ( let i = 0; i < v.length; i ++ ) h = Math.imul( h ^ v[ i ], 16777619 );
	return `${a.constructor.name}(${a.length}):${( h >>> 0 ).toString( 16 )}`;

}

/** log: array the calls are appended to, each [ name, ...what the GL reads ] */
export function makeGL( log, canvas ) {

	const ids = new WeakMap();
	let made = 0;
	const make = extra => { const o = { ...extra }; ids.set( o, ++ made ); return o; };
	const plain = v => {

		if ( v === null || v === undefined || typeof v === 'number' || typeof v === 'boolean' ) return v === undefined ? 'undefined' : v;
		if ( typeof v === 'string' ) return v; // shader sources whole: comparing two equal strings costs less than a hash
		if ( ids.has( v ) ) return ( v.label || '' ) + '#' + ids.get( v );
		if ( ArrayBuffer.isView( v ) ) return digest( v );
		if ( v instanceof ArrayBuffer ) return digest( new Uint8Array( v ) );
		if ( Array.isArray( v ) ) return v.join( ',' );
		return 'object';

	};

	const gl = { canvas, drawingBufferWidth: canvas.width, drawingBufferHeight: canvas.height, drawingBufferColorSpace: 'srgb', unpackColorSpace: 'srgb', ...G };
	const rec = ( name, args ) => { const e = [ name ]; for ( let i = 0; i < args.length; i ++ ) e.push( plain( args[ i ] ) ); log.push( e ); };

	const answers = {
		getContextAttributes: () => ( { alpha: true, depth: true, stencil: false, antialias: false, premultipliedAlpha: true, preserveDrawingBuffer: false, powerPreference: 'default', failIfMajorPerformanceCaveat: false } ),
		getExtension: name => { const e = EXT[ name ]; return e === undefined ? null : e === 'multi' ? multi : e; },
		getSupportedExtensions: () => Object.keys( EXT ),
		getParameter: p => p === G.SCISSOR_BOX || p === G.VIEWPORT ? new Int32Array( [ 0, 0, canvas.width, canvas.height ] ) : PARAMS[ p ] !== undefined ? PARAMS[ p ] : 0,
		getShaderPrecisionFormat: () => ( { precision: 23, rangeMin: 127, rangeMax: 127 } ),
		isContextLost: () => canvas.lost === true, getError: () => 0, checkFramebufferStatus: () => G.FRAMEBUFFER_COMPLETE,
		getShaderInfoLog: () => '', getProgramInfoLog: () => '', getShaderParameter: () => true, getShaderSource: s => s.src,
		getProgramParameter: ( p, w ) => w === G.ACTIVE_UNIFORMS ? p.uniforms.length : w === G.ACTIVE_ATTRIBUTES ? p.attributes.length : true,
		getActiveUniform: ( p, i ) => p.uniforms[ i ], getActiveAttrib: ( p, i ) => p.attributes[ i ],
		getUniformLocation: ( p, name ) => { const k = p.uniforms.find( u => u.name === name || u.name === name + '[0]' ); if ( k === undefined ) return null; return p.locs.get( k ) || ( p.locs.set( k, make( { label: name } ) ), p.locs.get( k ) ); },
		getAttribLocation: ( p, name ) => { let at = 0; for ( const a of p.attributes ) { if ( a.name === name ) return at; at += a.type === G.FLOAT_MAT4 ? 4 : a.type === G.FLOAT_MAT3 ? 3 : 1; } return - 1; },
		getUniformBlockIndex: () => G.INVALID_INDEX, clientWaitSync: () => G.ALREADY_SIGNALED, getSyncParameter: () => G.SIGNALED
	};

	for ( const name of METHODS ) {

		if ( answers[ name ] !== undefined ) gl[ name ] = answers[ name ];
		else if ( name.startsWith( 'create' ) ) gl[ name ] = ( ...a ) => { rec( name, a ); return make( { label: '' } ); };
		else if ( name === 'fenceSync' ) gl[ name ] = () => make( {} );
		else if ( /^uniform(Matrix)?\d?.*v$/.test( name ) ) {

			const M = name.startsWith( 'uniformMatrix' ), int = /i?v$/.test( name ) && /\d(ui|i)v$/.test( name );
			gl[ name ] = function ( loc, a, b, c, d ) {

				const data = M ? b : a, off = ( M ? c : b ) || 0, len = ( M ? d : c ) || data.length - off;
				const e = [ name, plain( loc ) ];
				if ( data.length === 0 ) throw new Error( 'first-touch gl: detached or empty data in ' + name );
				if ( len > 64 ) e.push( digest( Float32Array.from( data.slice( off, off + len ) ) ) );
				else for ( let i = off; i < off + len; i ++ ) e.push( int ? data[ i ] | 0 : f32( data[ i ] ) );
				log.push( e );

			};

		} else if ( name === 'bufferData' || name === 'bufferSubData' ) {

			const at = name === 'bufferData' ? 3 : 3;
			gl[ name ] = function ( ...a ) {

				const k = name === 'bufferData' ? 1 : 2, d = a[ k ];
				if ( ArrayBuffer.isView( d ) && a[ at ] !== undefined ) a[ k ] = d.subarray( a[ at ], a[ at + 1 ] ? a[ at ] + a[ at + 1 ] : d.length );
				rec( name, a.slice( 0, 3 ) );

			};

		} else gl[ name ] = ( ...a ) => rec( name, a );

	}

	gl.createShader = type => { rec( 'createShader', [ type ] ); return make( { type, src: '' } ); };
	gl.shaderSource = ( s, src ) => { s.src = src; rec( 'shaderSource', [ s, src ] ); };
	gl.createProgram = () => { rec( 'createProgram', [] ); return make( { shaders: [], uniforms: [], attributes: [], locs: new Map() } ); };
	gl.attachShader = ( p, s ) => { p.shaders.push( s ); rec( 'attachShader', [ p, s ] ); };
	gl.linkProgram = p => {

		rec( 'linkProgram', [ p ] );
		const seen = new Set();
		for ( const s of p.shaders ) { const r = parse( s.src, s.type === G.VERTEX_SHADER ); for ( const u of r.uniforms ) if ( ! seen.has( u.name ) ) { seen.add( u.name ); p.uniforms.push( u ); } p.attributes.push( ...r.attributes ); }

	};

	const part = ( a, off, n ) => Array.from( a.subarray( off, off + n ) ).join( ',' );
	const multi = {
		multiDrawArraysWEBGL: ( mode, s, so, c, co, n ) => log.push( [ 'multiDrawArrays', mode, part( s, so, n ), part( c, co, n ), n ] ),
		multiDrawElementsWEBGL: ( mode, c, co, type, o, oo, n ) => log.push( [ 'multiDrawElements', mode, type, part( c, co, n ), part( o, oo, n ), n ] ),
		multiDrawArraysInstancedWEBGL: ( mode, s, so, c, co, i, io, n ) => log.push( [ 'multiDrawArraysInstanced', mode, part( s, so, n ), part( c, co, n ), part( i, io, n ), n ] ),
		multiDrawElementsInstancedWEBGL: ( mode, c, co, type, o, oo, i, io, n ) => log.push( [ 'multiDrawElementsInstanced', mode, type, part( c, co, n ), part( o, oo, n ), part( i, io, n ), n ] )
	};

	return gl;

}

export function makeCanvas() { return { width: 320, height: 200, clientWidth: 320, clientHeight: 200, style: {}, lost: false, on: new Map(), addEventListener( k, f ) { this.on.set( k, f ); }, removeEventListener( k ) { this.on.delete( k ); }, getContext() { return null; } }; }
