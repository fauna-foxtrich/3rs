// Upload microbenchmark (3rs/reports/wasm-uploads.md). Per "frame": N draws, each preceded by uniform matrix uploads
// (mat4 + mat3 + mat4, the S5 FAST draw's three uploads) from one source form. Time = CPU of the loop (the GL calls
// return once the command is in Chrome's command buffer), median over frames, per draw in ns, minus nothing.
const gl = document.getElementById( 'c' ).getContext( 'webgl2', { antialias: false } );
const vs = `#version 300 es
uniform mat4 mv; uniform mat3 nm; uniform mat4 mm;
void main(){ vec3 n = nm * vec3(1.0); gl_Position = mv * mm * vec4(n, 1.0) * 0.0; gl_PointSize = 1.0; }`;
const fs = `#version 300 es
precision highp float; out vec4 o; void main(){ o = vec4(1.0); }`;
const sh = ( t, s ) => { const x = gl.createShader( t ); gl.shaderSource( x, s ); gl.compileShader( x ); if ( ! gl.getShaderParameter( x, gl.COMPILE_STATUS ) ) throw new Error( gl.getShaderInfoLog( x ) ); return x; };
const prog = gl.createProgram(); gl.attachShader( prog, sh( gl.VERTEX_SHADER, vs ) ); gl.attachShader( prog, sh( gl.FRAGMENT_SHADER, fs ) ); gl.linkProgram( prog ); gl.useProgram( prog );
const L = { mv: gl.getUniformLocation( prog, 'mv' ), nm: gl.getUniformLocation( prog, 'nm' ), mm: gl.getUniformLocation( prog, 'mm' ) };
gl.bindVertexArray( gl.createVertexArray() );

const N = 10000, W = 41;
const fill = ( f, base ) => { for ( let i = 0; i < N; i ++ ) for ( let j = 0; j < W; j ++ ) f[ base + i * W + j ] = Math.fround( Math.sin( i * 7 + j ) ); };

// sources -------------------------------------------------------------------------------------------------
const MB = 1048576, PAGE = 65536;
const memPages = Number( new URLSearchParams( location.search ).get( 'pages' ) || 1024 ); // 64 MB like a 10k scene's slab
function wasmMem( opts ) { const m = new WebAssembly.Memory( opts ); if ( m.buffer.byteLength < memPages * PAGE ) m.grow( memPages - m.buffer.byteLength / PAGE ); return m; }
const S = {};
const OFF = 0x270000 / 4; // payload deep inside the memory, as in the slab
S.wasmBig = new Float32Array( wasmMem( { initial: 48, maximum: 65536 } ).buffer );             // the slab's memory (4 GiB max)
S.wasmFix = new Float32Array( wasmMem( { initial: memPages, maximum: memPages } ).buffer );     // max = current
S.wasmTiny = new Float32Array( new WebAssembly.Memory( { initial: 32, maximum: 32 } ).buffer );    // 2 MB wasm memory
// a resizable buffer (growth: 'resizable') is refused by WebGL: "The provided ArrayBuffer value must not be resizable"
try { if ( self.crossOriginIsolated ) S.wasmShared = new Float32Array( wasmMem( { initial: 48, maximum: 65536, shared: true } ).buffer ); } catch ( e ) {}
S.abBig = new Float32Array( new ArrayBuffer( memPages * PAGE ) );
S.abTiny = new Float32Array( new ArrayBuffer( 2 * MB ) );
for ( const k in S ) fill( S[ k ], k.endsWith( 'Tiny' ) ? 0 : OFF );
const baseOf = k => k.endsWith( 'Tiny' ) ? 0 : OFF;
const small = []; for ( let i = 0; i < N; i ++ ) small.push( S.abTiny.slice( i * W, i * W + W ) ); // own small buffers
const smallM = []; for ( let i = 0; i < N; i ++ ) smallM.push( [ small[ i ].slice( 0, 16 ), small[ i ].slice( 16, 25 ), small[ i ].slice( 25, 41 ) ] );
const subs = {}; // cached per-slot subarrays over each source
const subsOf = k => subs[ k ] || ( subs[ k ] = Array.from( { length: N }, ( _, i ) => { const b = baseOf( k ) + i * W, F = S[ k ]; return [ F.subarray( b, b + 16 ), F.subarray( b + 16, b + 25 ), F.subarray( b + 25, b + 41 ) ]; } ) );
const T16 = new Float32Array( 16 ), T9 = new Float32Array( 9 ), U16 = new Float32Array( 16 );

// variants: function( frame ) running N draws -------------------------------------------------------------------
const V = {};
V.drawOnly = () => { for ( let i = 0; i < N; i ++ ) gl.drawArrays( gl.POINTS, 0, 1 ); };
V.small3 = () => { for ( let i = 0; i < N; i ++ ) { const s = smallM[ i ]; gl.uniformMatrix4fv( L.mv, false, s[ 0 ] ); gl.uniformMatrix3fv( L.nm, false, s[ 1 ] ); gl.uniformMatrix4fv( L.mm, false, s[ 2 ] ); gl.drawArrays( gl.POINTS, 0, 1 ); } };
V.small5 = () => { for ( let i = 0; i < N; i ++ ) { const s = small[ i ]; gl.uniformMatrix4fv( L.mv, false, s, 0, 16 ); gl.uniformMatrix3fv( L.nm, false, s, 16, 9 ); gl.uniformMatrix4fv( L.mm, false, s, 25, 16 ); gl.drawArrays( gl.POINTS, 0, 1 ); } };

const slice5 = k => { const F = S[ k ], b0 = baseOf( k ); return () => { for ( let i = 0; i < N; i ++ ) { const p = b0 + i * W; gl.uniformMatrix4fv( L.mv, false, F, p, 16 ); gl.uniformMatrix3fv( L.nm, false, F, p + 16, 9 ); gl.uniformMatrix4fv( L.mm, false, F, p + 25, 16 ); gl.drawArrays( gl.POINTS, 0, 1 ); } }; };
const sub3 = k => { const ss = subsOf( k ); return () => { for ( let i = 0; i < N; i ++ ) { const s = ss[ i ]; gl.uniformMatrix4fv( L.mv, false, s[ 0 ] ); gl.uniformMatrix3fv( L.nm, false, s[ 1 ] ); gl.uniformMatrix4fv( L.mm, false, s[ 2 ] ); gl.drawArrays( gl.POINTS, 0, 1 ); } }; };
const stage = k => { const F = S[ k ], b0 = baseOf( k ); return () => { for ( let i = 0; i < N; i ++ ) { const p = b0 + i * W;
	for ( let j = 0; j < 16; j ++ ) T16[ j ] = F[ p + j ]; gl.uniformMatrix4fv( L.mv, false, T16 );
	for ( let j = 0; j < 9; j ++ ) T9[ j ] = F[ p + 16 + j ]; gl.uniformMatrix3fv( L.nm, false, T9 );
	for ( let j = 0; j < 16; j ++ ) U16[ j ] = F[ p + 25 + j ]; gl.uniformMatrix4fv( L.mm, false, U16 ); gl.drawArrays( gl.POINTS, 0, 1 ); } }; };
// a sliding window: a typed array over the payload only (re-made when the buffer changes), slice form at small offsets
const win5 = k => { const F = S[ k ], b0 = baseOf( k ); const Wn = new Float32Array( F.buffer, b0 * 4, N * W ); return () => { for ( let i = 0; i < N; i ++ ) { const p = i * W; gl.uniformMatrix4fv( L.mv, false, Wn, p, 16 ); gl.uniformMatrix3fv( L.nm, false, Wn, p + 16, 9 ); gl.uniformMatrix4fv( L.mm, false, Wn, p + 25, 16 ); gl.drawArrays( gl.POINTS, 0, 1 ); } }; };
for ( const k in S ) { V[ k + '_slice5' ] = slice5( k ); V[ k + '_sub3' ] = sub3( k ); V[ k + '_win5' ] = win5( k ); }
for ( const k of [ 'wasmBig', 'abBig' ] ) V[ k + '_stage' ] = stage( k );

const median = a => { const s = Float64Array.from( a ).sort(); return ( s[ ( s.length - 1 ) >> 1 ] + s[ s.length >> 1 ] ) / 2; };
const raf = () => new Promise( r => requestAnimationFrame( r ) );
const px = new Uint8Array( 4 );
async function run( { names, frames = 40, warm = 10, rounds = 3 } ) {

	const out = {}; for ( const n of names ) out[ n ] = [];
	for ( let r = 0; r < rounds; r ++ ) for ( let k = 0; k < names.length; k ++ ) {

		const n = names[ ( k + r ) % names.length ], f = V[ n ], t = [];
		for ( let i = 0; i < warm + frames; i ++ ) {

			await raf();
			const t0 = performance.now(); f(); const t1 = performance.now();
			gl.readPixels( 0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px ); // drain, so the next frame starts empty
			if ( i >= warm ) t.push( t1 - t0 );

		}

		out[ n ].push( median( t ) * 1e6 / N ); // ns per draw

	}

	const res = {}; for ( const n of names ) res[ n ] = median( out[ n ] );
	return res;

}
window.micro = { run, names: Object.keys( V ), info: { isolated: self.crossOriginIsolated, ua: navigator.userAgent, renderer: ( () => { const e = gl.getExtension( 'WEBGL_debug_renderer_info' ); return e ? gl.getParameter( e.UNMASKED_RENDERER_WEBGL ) : '?'; } )(), sources: Object.keys( S ) } };
