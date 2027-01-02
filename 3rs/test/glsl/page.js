// One scene by WebGL and by WebGPU with its materials translated: the same objects, one after the other.
import * as THREE from 'three'; import * as GPU from 'three/webgpu';
import { GLSLMaterials } from '/src/renderers/auto/glsl/GLSLMaterials.js';
import { shareUploads } from '/src/renderers/auto/uploads.js';
import { cases } from './cases.js';

const W = 480, H = 320, png = async ( px ) => { const c = new OffscreenCanvas( W, H ), x = c.getContext( '2d' ), d = new Uint8ClampedArray( px ); for ( let i = 3; i < d.length; i += 4 ) d[ i ] = 255; x.putImageData( new ImageData( d, W, H ), 0, 0 ); const b = new Uint8Array( await ( await c.convertToBlob( { type: 'image/png' } ) ).arrayBuffer() ); let s = ''; for ( const v of b ) s += String.fromCharCode( v ); return btoa( s ); };
const lightsOf = s => { const l = []; s.traverse( o => { if ( o.isLight && o.shadow ) l.push( o ); } ); return l; };

const off = new URLSearchParams( location.search ).get( 'off' ); if ( off !== null ) ( globalThis.__3RS ||= {} ).off = off.split( ',' );

window.run = async name => {

	const c = cases[ name ], log = [], gl = new THREE.WebGLRenderer( { antialias: false, preserveDrawingBuffer: true } ); gl.setPixelRatio( 1 ); gl.setSize( W, H );
	gl.debug.onShaderError = ( g, p, v, f ) => log.push( 'WebGL: ' + g.getShaderInfoLog( v ) + g.getShaderInfoLog( f ) );
	const gpu = new GPU.WebGPURenderer( { antialias: false, powerPreference: 'high-performance' } ); await gpu.init(); gpu.setPixelRatio( 1 ); gpu.setSize( W, H ); gpu.toneMapping = THREE.NoToneMapping; gpu.outputColorSpace = THREE.LinearSRGBColorSpace;
	gpu.backend.device.onuncapturederror = e => log.push( 'WebGPU: ' + e.error.message.split( ' - While' )[ 0 ].slice( 0, 500 ) );
	const { queue } = gpu.backend.device, { writeBuffer } = queue; let bytes = 0; queue.writeBuffer = function ( b, at, d, from = 0, n = d.length - from ) { bytes += b.usage & GPUBufferUsage.VERTEX ? n * ( d.BYTES_PER_ELEMENT || 1 ) : 0; return writeBuffer.apply( this, arguments ); };
	const warn = console.error; console.error = ( ...a ) => { log.push( a.map( String ).join( ' ' ).slice( 0, 900 ) ); };
	const glsl = new GLSLMaterials( GPU, gl ); glsl.all = true; glsl.install( gpu ); const uploads = shareUploads( gpu ), { render } = gl; gl.render = ( ...a ) => { glsl.drawn( gl.getRenderTarget() ); render.apply( gl, a ); }; const { copyTextureToTexture, clear } = gl; gl.copyTextureToTexture = ( ...a ) => { glsl.changed( a[ 1 ].renderTarget || null ); copyTextureToTexture.apply( gl, a ); }; gl.clear = ( ...a ) => { glsl.changed( gl.getRenderTarget() ); clear.apply( gl, a ); };
	const s = await c( { THREE, gl } ), { scene, camera } = s, target = new THREE.RenderTarget( W, H ), why = [], out = []; if ( gl.shadowMap.enabled ) { gpu.shadowMap.enabled = s.noMaps !== true; gpu.shadowMap.type = gl.shadowMap.type; }
	const maps = new Map(), swap = to => { for ( const l of lightsOf( scene ) ) { const m = maps.get( l ) || { gl: null, gpu: null }; maps.set( l, m ); const from = to === 'gpu' ? 'gl' : 'gpu'; if ( m.now === from || to === 'gpu' && m.now === undefined ) m[ from ] = l.shadow.map; l.shadow.map = m[ to ]; m.now = to; l.shadow.needsUpdate = true; l.shadow.camera.coordinateSystem = to === 'gpu' ? THREE.WebGPUCoordinateSystem : THREE.WebGLCoordinateSystem; l.shadow.camera.updateProjectionMatrix(); } };

	for ( let k = 0; k < ( s.steps || 1 ); k ++ ) {

		if ( s.step ) s.step( k );
		if ( k === 0 && s.ahead ) { gl.compile( scene, camera ); camera.coordinateSystem = THREE.WebGPUCoordinateSystem; camera.updateProjectionMatrix(); gpu.setRenderTarget( target ); gpu.render( scene, camera ); } // built from a program that WebGL has compiled and never drawn with
		if ( k === 0 && s.early ) { camera.coordinateSystem = THREE.WebGPUCoordinateSystem; camera.updateProjectionMatrix(); gpu.setRenderTarget( target ); gpu.render( scene, camera ); if ( glsl.failed === null ) why.push( 'drawn before WebGL had a program, and no word of it' ); glsl.failed = null; } camera.coordinateSystem = THREE.WebGLCoordinateSystem; camera.updateProjectionMatrix(); if ( k > 0 ) swap( 'gl' );
		gl.render( scene, camera ); const a = new Uint8Array( W * H * 4 ), g = gl.getContext(); g.bindFramebuffer( g.FRAMEBUFFER, null ); g.readPixels( 0, 0, W, H, g.RGBA, g.UNSIGNED_BYTE, a ); const up = new Uint8Array( a.length ); for ( let y = 0; y < H; y ++ ) up.set( a.subarray( y * W * 4, ( y + 1 ) * W * 4 ), ( H - 1 - y ) * W * 4 );
		if ( s.between ) s.between( k );
		swap( 'gpu' ); camera.coordinateSystem = THREE.WebGPUCoordinateSystem; camera.updateProjectionMatrix();
		scene.traverse( o => { if ( o.material ) for ( const m of [ o.material ].flat() ) { const w = glsl.look( m, o, scene ); if ( w !== null ) why.push( `${ o.name || o.type } ${ m.type }: ${ w }` ); } } );
		gpu.setRenderTarget( target ); gpu.setClearColor( gl.outputColorSpace === THREE.SRGBColorSpace ? gl.getClearColor( new THREE.Color() ).convertLinearToSRGB() : gl.getClearColor( new THREE.Color() ), 1 ); let built = null; if ( s.elsewhere && k === 0 ) { const p = gpu.compileAsync( scene, camera ); gl.setRenderTarget( s.elsewhere ); await p; gl.setRenderTarget( null ); built = glsl.counts.built; } gpu.render( scene, camera ); gpu.setRenderTarget( null ); if ( built !== null && glsl.counts.built !== built ) why.push( `${ glsl.counts.built - built } built anew after compileAsync()` );
		const px = await gpu.readRenderTargetPixelsAsync( target, 0, 0, W, H ), b = new Uint8Array( W * H * 4 ), row = px.length / H; for ( let y = 0; y < H; y ++ ) b.set( px.subarray( y * row, y * row + W * 4 ), y * W * 4 );
		let over8 = 0, over32 = 0, sum = 0, lit = 0; for ( let i = 0; i < b.length; i += 4 ) { const d = Math.max( Math.abs( up[ i ] - b[ i ] ), Math.abs( up[ i + 1 ] - b[ i + 1 ] ), Math.abs( up[ i + 2 ] - b[ i + 2 ] ) ); sum += d; if ( d > 8 ) over8 ++; if ( d > 32 ) over32 ++; if ( Math.abs( up[ i ] - up[ 0 ] ) + Math.abs( up[ i + 1 ] - up[ 1 ] ) + Math.abs( up[ i + 2 ] - up[ 2 ] ) > 12 ) lit ++; }
		out.push( { over8: over8 / W / H, over32: over32 / W / H, mean: sum / W / H, drawn: lit / W / H, pictures: [ await png( up ), await png( b ) ] } );

	}

	for ( const [ m, b ] of glsl.broken ) why.push( `${ m.type }: ${ b.why }` ); if ( glsl.failed !== null ) why.push( glsl.failed ); console.error = warn;
	const code = { ...glsl.counts, ...uploads, vertexBytes: bytes }; gl.dispose(); gpu.dispose(); return { out, why, log: [ ...new Set( log ) ].slice( 0, 6 ), counts: code };

};
window.adapters = async () => { const g = new OffscreenCanvas( 1, 1 ).getContext( 'webgl2' ); let a = null; for ( let i = 0; i < 3 && a === null; i ++ ) a = await navigator.gpu.requestAdapter( { powerPreference: 'high-performance' } ); return [ g.getParameter( g.getExtension( 'WEBGL_debug_renderer_info' ).UNMASKED_RENDERER_WEBGL ), a === null ? 'none' : a.info.vendor + ' ' + a.info.architecture ]; }; // in software, one of them: then noise by sin() differs
window.names = Object.keys( cases ); window.ready = true;
