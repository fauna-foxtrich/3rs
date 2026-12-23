// A WebGL2 context that answers just enough for three to draw; every program has the matrix uniforms (three's depth
// material does not use modelMatrix, as in a real driver: 3rs then draws runs of casters)
const canvas = () => ( { width: 64, height: 64, style: {}, addEventListener() {}, removeEventListener() {} } );
const names = new Map( [ [ 'POINTS', 0 ], [ 'LINES', 1 ], [ 'LINE_LOOP', 2 ], [ 'LINE_STRIP', 3 ], [ 'TRIANGLES', 4 ] ] ), UNIFORMS = [ 'modelViewMatrix', 'projectionMatrix', 'normalMatrix', 'modelMatrix' ];
const constant = n => { if ( ! names.has( n ) ) names.set( n, 0x10000 + names.size ); return names.get( n ); };
export function fakeGL( log ) { // log( name, args ): called for every call that has no answer, if given

	let programs = 0;
	const own = {
		createProgram: () => ( { name: 'program' + programs ++ } ), useProgram: p => { if ( log !== undefined ) log( 'useProgram', [ p ] ); },
		canvas: canvas(), drawingBufferWidth: 64, drawingBufferHeight: 64,
		getContextAttributes: () => ( {} ), getExtension: () => null, getSupportedExtensions: () => [], isContextLost: () => false, getError: () => 0,
		getParameter: p => p === constant( 'VERSION' ) ? 'WebGL 2.0' : ( p === constant( 'SCISSOR_BOX' ) || p === constant( 'VIEWPORT' ) ? [ 0, 0, 64, 64 ] : 1024 ),
		getShaderPrecisionFormat: () => ( { precision: 23 } ), getShaderInfoLog: () => '', getProgramInfoLog: () => '', getShaderParameter: () => true,
		getProgramParameter: ( p, w ) => w === constant( 'ACTIVE_UNIFORMS' ) ? ( p.depth ? 3 : 4 ) : ( w === constant( 'ACTIVE_ATTRIBUTES' ) ? 1 : true ),
		getActiveUniform: ( p, i ) => ( { name: UNIFORMS[ i ], type: 0x8b5c, size: 1 } ), getActiveAttrib: () => ( { name: 'position', type: 0x8b51, size: 1 } ),
		shaderSource: ( s, text ) => { s.depth = text.includes( 'SHADER_TYPE MeshDepthMaterial' ); }, attachShader: ( p, s ) => { p.depth = s.depth; },
		getUniformLocation: ( p, name ) => ( { name } ), getAttribLocation: () => 0, checkFramebufferStatus: () => constant( 'FRAMEBUFFER_COMPLETE' )
	};
	return new Proxy( own, { get: ( t, n ) => n in t ? t[ n ] : ( typeof n !== 'string' ? undefined : ( /^[A-Z0-9_]+$/.test( n ) ? constant( n ) : ( n.startsWith( 'create' ) ? () => ( {} ) : ( log === undefined ? () => undefined : ( ...a ) => log( n, a ) ) ) ) ), has: () => true } );

}
