// Each case: a scene drawn by a plain WebGLRenderer and by one with the twin, until the twin draws; then their canvases, pixel by pixel.
// make( T, canvas size ) returns { frame( renderer ), want: 'gpu' | 'gl' | 'both', why }: which side has to have drawn the last frame, and the reason if it was not WebGPU
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';

const W = 480, H = 320;
const base = ( r, { shadows = false, tone = THREE.NoToneMapping } = {} ) => {

	r.setSize( W, H ); r.toneMapping = tone; r.shadowMap.enabled = shadows;
	const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera( 45, W / H, 0.1, 100 ); camera.position.set( 3, 3, 7 ); camera.lookAt( 0, 0, 0 );
	scene.background = new THREE.Color( 0x335577 );
	const sun = new THREE.DirectionalLight( 0xffffff, 2 ); sun.position.set( 3, 5, 2 ); sun.castShadow = shadows; scene.add( sun, new THREE.HemisphereLight( 0xbbccff, 0x332211, 1 ) );
	const kinds = [ THREE.MeshStandardMaterial, THREE.MeshPhongMaterial, THREE.MeshLambertMaterial, THREE.MeshPhysicalMaterial, THREE.MeshBasicMaterial, THREE.MeshToonMaterial, THREE.MeshNormalMaterial ];
	kinds.forEach( ( M, i ) => { const m = new THREE.Mesh( i & 1 ? new THREE.BoxGeometry( 0.9, 0.9, 0.9 ) : new THREE.SphereGeometry( 0.55, 32, 16 ), new M( M === THREE.MeshNormalMaterial ? {} : { color: new THREE.Color().setHSL( i / 7, 0.7, 0.5 ) } ) ); m.position.set( i % 4 * 1.3 - 2, i > 3 ? - 0.9 : 0.6, i % 3 * 0.4 ); m.castShadow = m.receiveShadow = true; scene.add( m ); } );
	const floor = new THREE.Mesh( new THREE.PlaneGeometry( 12, 12 ), new THREE.MeshStandardMaterial( { color: 0x999999 } ) ); floor.rotation.x = - Math.PI / 2; floor.position.y = - 1.6; floor.receiveShadow = true; scene.add( floor );
	return { scene, camera, sun, frame: () => r.render( scene, camera ), want: 'gpu' };

};
const plain = scene => scene.traverse( o => { if ( o.isMesh && ( o.material.isMeshPhongMaterial || o.material.isMeshLambertMaterial ) ) o.material = new THREE.MeshStandardMaterial( { color: o.material.color } ); } );
const sky = ( colorSpace, w = 64, h = 32 ) => { const d = new Uint8Array( w * h * 4 ); for ( let i = 0; i < w * h; i ++ ) { d[ i * 4 ] = i % w * 255 / w; d[ i * 4 + 1 ] = ( i / w | 0 ) * 255 / h; d[ i * 4 + 2 ] = 120; d[ i * 4 + 3 ] = 255; } const t = new THREE.DataTexture( d, w, h ); t.colorSpace = colorSpace; t.mapping = THREE.EquirectangularReflectionMapping; t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true; return t; };

export const cases = {
	materials: r => base( r ),
	'tone mapping': r => base( r, { tone: THREE.ACESFilmicToneMapping } ),
	'toneMapped false': r => { const c = base( r, { tone: THREE.ACESFilmicToneMapping } ); c.scene.traverse( o => { if ( o.isMesh && c.scene.children.indexOf( o ) % 2 ) o.material.toneMapped = false; } ); return c; },
	transparent: r => { const c = base( r, { tone: THREE.NeutralToneMapping } ); c.scene.traverse( o => { if ( o.isMesh && o.geometry.type !== 'PlaneGeometry' ) { o.material.transparent = true; o.material.opacity = 0.5; } } ); return c; },
	shadows: r => base( r, { shadows: true } ),
	'spot and point shadows': r => { const c = base( r, { shadows: true } ); const s = new THREE.SpotLight( 0xffaa66, 80, 0, 0.5, 0.3 ); s.position.set( - 4, 5, 3 ); s.castShadow = true; const p = new THREE.PointLight( 0x66aaff, 20 ); p.position.set( 0, 2, 3 ); p.castShadow = true; c.scene.add( s, p ); return c; },
	orthographic: r => { const c = base( r, { shadows: true } ), o = new THREE.OrthographicCamera( - 4, 4, 3, - 3, 0.1, 50 ); o.position.copy( c.camera.position ); o.lookAt( 0, 0, 0 ); return { ...c, frame: () => r.render( c.scene, o ) }; },
	'own projection': r => { const c = base( r ); c.camera.projectionMatrix.elements[ 8 ] += 0.3; c.camera.projectionMatrix.elements[ 4 ] += 0.1; c.camera.projectionMatrixInverse.copy( c.camera.projectionMatrix ).invert(); return c; },
	'environment on Lambert and Phong': r => { const c = base( r, { tone: THREE.ACESFilmicToneMapping } ), g = new THREE.PMREMGenerator( r ); c.scene.environment = g.fromScene( new RoomEnvironment(), 0.04 ).texture; g.dispose(); return { ...c, want: 'gl', why: 'scene.environment' }; },
	'environment, standard materials': r => { const c = base( r, { tone: THREE.ACESFilmicToneMapping } ), g = new THREE.PMREMGenerator( r ); c.scene.environment = g.fromScene( new RoomEnvironment(), 0.04 ).texture; g.dispose(); c.scene.traverse( o => { if ( o.isMesh && ! o.material.isMeshStandardMaterial ) o.material = new THREE.MeshStandardMaterial( { color: 0xcc4422, roughness: 0.3, metalness: c.scene.children.indexOf( o ) % 2 } ); } ); return c; },
	'environment without symmetry': r => { const c = base( r ), g = new THREE.PMREMGenerator( r ); c.scene.environment = g.fromEquirectangular( sky( THREE.SRGBColorSpace ) ).texture; plain( c.scene ); c.scene.traverse( o => { if ( o.isMesh && o.material.isMeshStandardMaterial ) { o.material.metalness = 1; o.material.roughness = 0.1; o.material.color.set( 0xffffff ); } } ); return c; },
	'equirect background and environment': r => { const c = base( r, { tone: THREE.ACESFilmicToneMapping } ); c.scene.background = c.scene.environment = sky( THREE.SRGBColorSpace ); plain( c.scene ); c.scene.traverse( o => { if ( o.isMesh && o.material.isMeshStandardMaterial ) { o.material.metalness = 1; o.material.roughness = 0.1; } } ); return c; },
	'linear background, tone mapped': r => { const c = base( r, { tone: THREE.ACESFilmicToneMapping } ); c.scene.background = sky( THREE.LinearSRGBColorSpace ); return c; },
	'flat shading, normal and bump maps': r => { const c = base( r ), map = sky( THREE.NoColorSpace ); map.mapping = THREE.UVMapping; c.scene.traverse( o => { if ( o.isMesh && ! o.material.isMeshBasicMaterial ) { const i = c.scene.children.indexOf( o ); if ( i % 3 === 0 ) o.material.flatShading = true; else if ( i % 3 === 1 ) o.material.normalMap = map; else { o.material.bumpMap = map; o.material.bumpScale = 5; } } } ); return c; }, // all three by derivatives on the screen
	'a picture as background': r => { const c = base( r ); c.scene.background = sky( THREE.SRGBColorSpace ); c.scene.background.mapping = THREE.UVMapping; return c; },
	'mirrored and seen from inside': r => { const c = base( r ); c.scene.traverse( o => { if ( o.isMesh && o.geometry.type === 'SphereGeometry' ) o.scale.x = - 1; else if ( o.isMesh && o.geometry.type === 'BoxGeometry' ) o.material.side = THREE.BackSide; } ); return c; },
	'instances, lines, sprites': r => { const c = base( r ); const n = 200, m = new THREE.InstancedMesh( new THREE.BoxGeometry( 0.1, 0.1, 0.1 ), new THREE.MeshLambertMaterial(), n ), q = new THREE.Matrix4(); for ( let i = 0; i < n; i ++ ) { m.setMatrixAt( i, q.makeTranslation( Math.sin( i ) * 2, Math.cos( i * 1.7 ) * 2, Math.sin( i * 2.3 ) * 2 ) ); m.setColorAt( i, new THREE.Color().setHSL( i / n, 1, 0.5 ) ); } const s = new THREE.Sprite( new THREE.SpriteMaterial( { color: 0xff8800 } ) ); s.position.set( 1.5, 1.8, 1 ); c.scene.add( m, s, new THREE.GridHelper( 6, 12 ), new THREE.AxesHelper( 2 ).translateY( 0.05 ) ); return { ...c, edges: 0.004 }; },
	'fat lines': r => { const c = base( r ), g = new LineSegmentsGeometry().fromEdgesGeometry( new THREE.EdgesGeometry( new THREE.BoxGeometry( 3, 3, 3 ) ) ), m = new LineMaterial( { color: 0xffee00, linewidth: 4 } ); c.scene.add( new LineSegments2( g, m ) ); return { ...c, edges: 0.004 }; },
	alpha: r => { const c = base( r ); c.scene.background = null; r.setClearColor( 0x3366aa, 0.4 ); return c; },
	'pixel ratio 1.5': r => { const c = base( r ); r.setPixelRatio( 1.5 ); return c; },
	// both sides in one frame
	bloom: r => { const c = base( r, { tone: THREE.ACESFilmicToneMapping } ); c.sun.intensity = 9; const e = new EffectComposer( r ); e.addPass( new RenderPass( c.scene, c.camera ) ); e.addPass( new UnrealBloomPass( new THREE.Vector2( W, H ), 0.6, 0.4, 0.6 ) ); e.addPass( new OutputPass() ); return { ...c, frame: () => e.render(), want: 'both' }; },
	'gizmo over a cleared depth': r => { const c = base( r ), s = new THREE.Scene(), b = new THREE.Mesh( new THREE.BoxGeometry(), new THREE.MeshNormalMaterial() ); s.add( b ); return { ...c, frame: () => { r.autoClear = false; r.clear(); r.render( c.scene, c.camera ); r.clearDepth(); r.render( s, c.camera ); }, want: 'both' }; },
	'readRenderTargetPixels': r => { const c = base( r ), t = new THREE.WebGLRenderTarget( 64, 64 ); return { ...c, want: 'gpu', frame: () => { r.setRenderTarget( t ); r.render( c.scene, c.camera ); r.setRenderTarget( null ); r.render( c.scene, c.camera ); const d = new Uint8Array( 64 * 64 * 4 ); r.readRenderTargetPixels( t, 0, 0, 64, 64, d ); c.data = d; }, read: () => c.data }; },
	'a half float target': r => { const c = base( r ), t = new THREE.WebGLRenderTarget( W, H, { type: THREE.HalfFloatType } ); c.sun.intensity = 9; return { ...c, want: 'gpu', frame: () => { r.setRenderTarget( t ); r.render( c.scene, c.camera ); const d = new Uint16Array( W * H * 4 ); r.readRenderTargetPixels( t, 0, 0, W, H, d ); r.setRenderTarget( null ); c.data = d.map( v => THREE.DataUtils.fromHalfFloat( v ) * 25 ); }, read: () => c.data }; }, // 255: 10.2
	// WebGL's, each with its reason
	'drawn over, with the depth': r => { const c = base( r ), s = new THREE.Scene(), b = new THREE.Mesh( new THREE.BoxGeometry( 3, 3, 3 ), new THREE.MeshNormalMaterial() ); s.add( b ); return { ...c, frame: () => { r.autoClear = true; r.render( c.scene, c.camera ); r.autoClear = false; r.render( s, c.camera ); }, want: 'gl', why: 'its depth is used by a later render' }; },
	// one scene, two halves
	ShaderMaterial: r => { const c = base( r ); c.scene.add( new THREE.Mesh( new THREE.TorusGeometry(), new THREE.ShaderMaterial( { fragmentShader: 'void main() { gl_FragColor = vec4( 1., 0., 1., 1. ); }' } ) ) ); return { ...c, want: 'mix' }; },
	'ShaderMaterial that comes later': r => { const c = base( r ); let n = 0; return { ...c, late: () => { if ( n ++ === 0 ) c.scene.add( new THREE.Mesh( new THREE.TorusGeometry(), new THREE.ShaderMaterial( { fragmentShader: 'void main() { gl_FragColor = vec4( 1., 0., 1., 1. ); }' } ) ) ); }, later: true, want: 'mix' }; },
	onBeforeCompile: r => { const c = base( r ); c.scene.children[ 2 ].material.onBeforeCompile = s => { s.fragmentShader = s.fragmentShader.replace( '#include <opaque_fragment>', '#include <opaque_fragment>\ngl_FragColor.r = 1.;' ); }; return { ...c, want: 'mix' }; },
	points: r => { const c = base( r ); c.scene.add( new THREE.Points( new THREE.SphereGeometry( 2, 20, 10 ), new THREE.PointsMaterial( { size: 0.1 } ) ) ); return { ...c, want: 'mix', edges: 0.004 }; },
	glass: r => { const c = base( r ); c.scene.children[ 5 ].material.transmission = 1; c.scene.children[ 5 ].material.needsUpdate = true; return { ...c, want: 'gl', why: 'transmission' }; },
	LineLoop: r => { const c = base( r ); c.scene.add( new THREE.LineLoop( new THREE.BufferGeometry().setFromPoints( [ new THREE.Vector3( - 2, 2, 1 ), new THREE.Vector3( 2, 2, 1 ), new THREE.Vector3( 0, - 2, 2 ) ] ), new THREE.LineBasicMaterial( { color: 0xff00ff } ) ) ); return { ...c, want: 'mix', edges: 0.004 }; },
	'a sky and a sea of their own': r => { const c = base( r, { tone: THREE.ACESFilmicToneMapping } ); c.scene.background = null; r.setClearColor( 0xff0000 ); c.scene.add( new THREE.Mesh( new THREE.SphereGeometry( 50, 32, 16 ), new THREE.ShaderMaterial( { side: THREE.BackSide, depthWrite: false, vertexShader: 'varying vec3 v; void main() { v = position; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1. ); }', fragmentShader: 'varying vec3 v; void main() { gl_FragColor = vec4( mix( vec3( 1., .6, .2 ), vec3( .1, .3, .8 ), smoothstep( -.2, .5, normalize( v ).y ) ), 1. ); }' } ) ), new THREE.Mesh( new THREE.PlaneGeometry( 9, 9 ).rotateX( - 1.5 ), new THREE.ShaderMaterial( { transparent: true, fragmentShader: 'void main() { gl_FragColor = vec4( 0., .5, .5, .5 ); }' } ) ) ); return { ...c, want: 'mix' }; },
	'glass panes on both sides': r => { const c = base( r ), p = ( m, z ) => { const o = new THREE.Mesh( new THREE.PlaneGeometry( 3, 3 ), m ); o.position.z = z; c.scene.add( o ); }; p( new THREE.MeshBasicMaterial( { color: 0xff0000, transparent: true, opacity: 0.5 } ), 1 ); p( new THREE.ShaderMaterial( { transparent: true, fragmentShader: 'void main() { gl_FragColor = vec4( 0., 1., 0., .5 ); }' } ), 1.5 ); p( new THREE.MeshLambertMaterial( { color: 0x0000ff, transparent: true, opacity: 0.5 } ), 2 ); return { ...c, want: 'mix' }; },
	'two halves into a half float target': r => { const c = base( r ), e = new EffectComposer( r ); c.scene.add( new THREE.Mesh( new THREE.TorusGeometry( 1.5 ), new THREE.ShaderMaterial( { fragmentShader: 'void main() { gl_FragColor = vec4( 3., 0., 1., 1. ); }' } ) ) ); e.addPass( new RenderPass( c.scene, c.camera ) ); e.addPass( new UnrealBloomPass( new THREE.Vector2( W, H ), 0.3, 0.4, 0.9 ) ); e.addPass( new OutputPass() ); return { ...c, frame: () => e.render(), want: 'mix' }; },
	'one that fades later': r => { const c = base( r ); c.scene.add( new THREE.Mesh( new THREE.TorusGeometry(), new THREE.ShaderMaterial( { fragmentShader: 'void main() { gl_FragColor = vec4( 1., 0., 1., 1. ); }' } ) ) ); return { ...c, want: 'mix', later: true, late: () => { const { material } = c.scene.children[ 4 ]; material.transparent = true; material.opacity = 0.4; material.needsUpdate = true; } }; },
	'a ShaderMaterial that casts a shadow': r => { const c = base( r, { shadows: true } ), t = new THREE.Mesh( new THREE.TorusGeometry(), new THREE.ShaderMaterial( { fragmentShader: 'void main() { gl_FragColor = vec4( 1., 0., 1., 1. ); }' } ) ); t.castShadow = true; c.scene.add( t ); return { ...c, want: 'gl', why: 'ShaderMaterial ( it casts a shadow )' }; },
	'onBeforeCompile in the shadow': r => { const c = base( r, { shadows: true } ); c.scene.children[ 2 ].material.onBeforeCompile = () => {}; c.scene.children[ 2 ].castShadow = false; return { ...c, want: 'gl', why: 'onBeforeCompile ( a shadow falls on it )' }; },
	'two views on one canvas': r => { const c = base( r ); return { ...c, want: 'gl', not: 'part of the canvas', frame: () => { r.setScissorTest( true ); for ( const x of [ 0, W / 2 ] ) { r.setViewport( x, 0, W / 2, H ); r.setScissor( x, 0, W / 2, H ); r.render( c.scene, c.camera ); } } }; },
	'clipping planes of the renderer': r => { const c = base( r ); return { ...c, want: 'gl', not: 'clippingPlanes', frame: () => { r.clippingPlanes = [ new THREE.Plane( new THREE.Vector3( 1, 0, 0 ), 0.3 ) ]; r.render( c.scene, c.camera ); } }; },
	'clipping planes of a material': r => { const c = base( r ); r.localClippingEnabled = true; c.scene.children[ 2 ].material.clippingPlanes = [ new THREE.Plane( new THREE.Vector3( 1, 0, 0 ), 1.9 ) ]; return { ...c, want: 'mix' }; },
	'a render target as map': r => { const c = base( r ), t = new THREE.WebGLRenderTarget( 64, 64 ), s = new THREE.Scene(); s.background = new THREE.Color( 0xff8800 ); c.scene.children[ 2 ].material.map = t.texture; return { ...c, want: 'mix', frame: () => { r.setRenderTarget( t ); r.render( s, c.camera ); r.setRenderTarget( null ); r.render( c.scene, c.camera ); } }; },
	'a depth material of its own': r => { const c = base( r, { shadows: true } ), m = new THREE.MeshDepthMaterial( { depthPacking: THREE.RGBADepthPacking } ); m.onBeforeCompile = s => { s.vertexShader = s.vertexShader.replace( '#include <project_vertex>', 'transformed *= 2.;\n#include <project_vertex>' ); }; c.scene.children[ 2 ].customDepthMaterial = m; return { ...c, want: 'gl', why: 'customDepthMaterial' }; },
	'a target with a depth texture': r => { const c = base( r ), t = new THREE.WebGLRenderTarget( W, H, { depthTexture: new THREE.DepthTexture( W, H ) } ), q = new THREE.Scene(), o = new THREE.OrthographicCamera( - 1, 1, 1, - 1, 0, 1 ); q.add( new THREE.Mesh( new THREE.PlaneGeometry( 2, 2 ), new THREE.ShaderMaterial( { depthTest: false, uniforms: { d: { value: t.depthTexture } }, vertexShader: 'varying vec2 v; void main() { v = uv; gl_Position = vec4( position.xy, 0., 1. ); }', fragmentShader: 'varying vec2 v; uniform sampler2D d; void main() { gl_FragColor = vec4( vec3( ( 1. - texture2D( d, v ).r ) * 20. ), 1. ); }' } ) ) ); return { ...c, want: 'gl', not: 'kind of render target', frame: () => { r.setRenderTarget( t ); r.render( c.scene, c.camera ); r.setRenderTarget( null ); r.render( q, o ); } }; },
	'a light that changes': r => { const c = base( r ); let n = 0; return { ...c, late: () => { c.sun.color.set( 0xff0000 ); c.sun.intensity = 5; c.camera.position.x = - 3; c.camera.lookAt( 0, 0, 0 ); } }; },
	'an edited ShaderChunk': r => { const c = base( r ), { opaque_fragment } = THREE.ShaderChunk; THREE.ShaderChunk.opaque_fragment += '\ngl_FragColor.g = 1.;'; return { ...c, want: 'gl', why: 'ShaderChunk edited', end: () => { THREE.ShaderChunk.opaque_fragment = opaque_fragment; } }; },
};

const read = ( r, c ) => { if ( c.read ) return c.read(); const g = r.getContext(), d = new Uint8Array( g.drawingBufferWidth * g.drawingBufferHeight * 4 ); g.bindFramebuffer( g.FRAMEBUFFER, null ); g.readPixels( 0, 0, g.drawingBufferWidth, g.drawingBufferHeight, g.RGBA, g.UNSIGNED_BYTE, d ); return d; };
const picture = d => { const c = document.createElement( 'canvas' ), n = d.length / 4, w = n === 64 * 64 ? 64 : n === W * H ? W : W * 1.5, h = n / w, x = c.getContext( '2d' ), i = x.createImageData( w, h ); c.width = w; c.height = h; for ( let y = 0; y < h; y ++ ) i.data.set( d.subarray( y * w * 4, ( y + 1 ) * w * 4 ), ( h - 1 - y ) * w * 4 ); for ( let k = 3; k < i.data.length; k += 4 ) i.data[ k ] = 255; x.putImageData( i, 0, 0 ); return c.toDataURL().split( ',' )[ 1 ]; };

window.names = Object.keys( cases );
window.run = async ( name, pictures ) => {

	const one = async auto => {

		globalThis.__3RS = { auto };
		const r = new THREE.WebGLRenderer( { antialias: true, alpha: name === 'alpha' } ), gate = r._auto, c = cases[ name ]( r );
		const turn = () => new Promise( r => requestAnimationFrame( r ) ); let n = 0;
		const done = () => { if ( ! auto ) return n > 3; if ( gate.twin === null ) return false; const p = gate.twin.report(); return n > 400 || ( c.want === 'gl' ? p.scenes.some( s => s.why !== null || s.not.length > 0 ) : p.scenes.filter( s => s.ready.length ).length >= 1 && p.scenes.every( s => s.why !== null || s.ready.length || s.gpu === 0 && s.scene !== 'x' ) && p.gpu > 2 ) && n > 12; };
		while ( ! done() ) { n ++; await turn(); c.frame(); if ( auto && gate.log.some( l => /stays on/.test( l ) ) ) break; }
		for ( let i = 0; i < 40; i ++ ) { await turn(); c.frame(); }
		if ( c.late ) { c.late(); if ( c.later ) for ( let i = 0; i < ( auto ? 5 : 1 ); i ++ ) { await turn(); c.frame(); } }
		const before = auto && gate.twin ? gate.twin.report() : null; c.frame(); const data = read( r, c ).slice(), after = auto && gate.twin ? gate.twin.report() : null;
		const out = { data, n, side: after ? after.mixed > before.mixed ? 'mix' : ( after.gpu > before.gpu ? after.gl > before.gl ? 'both' : 'gpu' : 'gl' ) : 'gl', after, log: gate ? gate.log : [], want: c.want, why: c.why, not: c.not, edges: c.edges || ( c.want === 'mix' ? 0.004 : 0.001 ) }; // the share of pixels that may differ by more than 16: none to speak of where both use one GPU; WebGPU in software sets its edges a little otherwise; and between the two halves of a mixed scene there is one depth for a pixel
		if ( c.end ) c.end();
		r.dispose(); return out;

	};
	const a = await one( false ), b = await one( true ), d = { differ: 0, over2: 0, over16: 0, max: 0, of: a.data.length / 4 };
	for ( let i = 0; i < a.data.length; i += 4 ) { let m = 0; for ( let k = 0; k < 4; k ++ ) m = Math.max( m, Math.abs( a.data[ i + k ] - b.data[ i + k ] ) ); if ( m ) d.differ ++; if ( m > 2 ) d.over2 ++; if ( m > 16 ) d.over16 ++; d.max = Math.max( d.max, m ); }
	const why = b.after ? b.after.scenes.map( s => s.why ).filter( Boolean ) : [];
	return { name, edges: b.edges, side: b.side, want: b.want, ok: b.side === b.want && ( b.why === undefined || why.some( w => w.startsWith( b.why ) ) ) && ( b.not === undefined || b.after.scenes.some( s => s.not.includes( b.not ) ) ), why, ...d, log: b.log, not: b.after ? b.after.scenes.flatMap( s => s.not ) : [], pictures: pictures ? [ picture( a.data ), picture( b.data ) ] : null };

};
window.ready = true;
