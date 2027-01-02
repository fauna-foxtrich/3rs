// Shaders of the shapes that apps use ( written here, none of them an app's )
import * as THREE from 'three';

const noise = ( n, f ) => { const d = new Uint8Array( n * n * 4 ); for ( let y = 0; y < n; y ++ ) for ( let x = 0; x < n; x ++ ) d.set( f( x / n, y / n ), ( y * n + x ) * 4 ); const t = new THREE.DataTexture( d, n, n ); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true; return t; };
const checks = srgb => { const t = noise( 64, ( x, y ) => { const c = ( Math.floor( x * 8 ) + Math.floor( y * 8 ) ) % 2; return [ c ? 230 : 60, 90 + x * 150, c ? 70 : 200 * y + 30, 255 ]; } ); if ( srgb ) t.colorSpace = THREE.SRGBColorSpace; return t; };
const bumps = () => noise( 64, ( x, y ) => [ 128 + 60 * Math.sin( x * 25 ), 128 + 60 * Math.cos( y * 25 ), 230, 255 ] );
const camera = ( x = 4, y = 3, z = 7 ) => { const c = new THREE.PerspectiveCamera( 45, 480 / 320, 0.1, 60 ); c.position.set( x, y, z ); c.lookAt( 0, 0, 0 ); return c; };
const sun = ( scene, shadow = false ) => { const l = new THREE.DirectionalLight( 0xfff0dd, 2.5 ); l.position.set( 4, 7, 3 ); if ( shadow ) { l.castShadow = true; l.shadow.mapSize.set( 1024, 1024 ); Object.assign( l.shadow.camera, { left: - 6, right: 6, top: 6, bottom: - 6, near: 1, far: 20 } ); l.shadow.bias = - 0.002; l.shadow.normalBias = 0.02; } scene.add( l, new THREE.HemisphereLight( 0x8899ff, 0x443322, 0.8 ) ); return l; };
const ground = scene => { const m = new THREE.Mesh( new THREE.PlaneGeometry( 14, 14 ), new THREE.MeshStandardMaterial( { color: 0x99aa88, roughness: 0.9 } ) ); m.rotation.x = - Math.PI / 2; m.position.y = - 1.2; m.receiveShadow = true; m.name = 'ground'; scene.add( m ); return m; };
const world = ( gl, back = 0x334455 ) => { gl.toneMapping = THREE.ACESFilmicToneMapping; const s = new THREE.Scene(); gl.setClearColor( back, 1 ); return s; };
const grid = ( scene, list, geo = new THREE.SphereGeometry( 0.75, 32, 20 ), n = 4 ) => list.map( ( m, i ) => { const o = new THREE.Mesh( geo, m ); o.position.set( ( i % n - ( n - 1 ) / 2 ) * 1.8, ( Math.floor( i / n ) - 0.5 ) * - 1.8, 0 ); o.castShadow = o.receiveShadow = true; o.name = m.type; scene.add( o ); return o; } );

export const cases = {

	'boxes with a shader of their own'( { gl } ) { // a modelling program: thousands of boxes, one small shader, lit by the normal alone

		gl.outputColorSpace = THREE.LinearSRGBColorSpace; gl.setClearColor( 0x202428, 1 ); const scene = new THREE.Scene(), map = checks();
		const make = tint => new THREE.ShaderMaterial( { side: THREE.DoubleSide, uniforms: { map: { value: map }, LIT: { value: true }, GAIN: { value: 1 }, tint: { value: new THREE.Color( tint ) } },
			vertexShader: 'attribute float marked; uniform bool LIT; varying vec2 vUv; varying float vLight; varying float vMark; float LOW = 0.45; void main() { if ( LIT ) { vec3 n = normalize( vec3( modelMatrix * vec4( normal, 0.0 ) ) ); float up = ( 1.0 + n.y ) * 0.5; vLight = up * ( 1.0 - LOW ) + n.x * n.x * -0.1 + LOW; } else { vLight = 1.0; } vMark = marked == 2.0 ? 0.25 : ( marked == 1.0 ? 0.1 : 0.0 ); vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }',
			fragmentShader: '#ifdef GL_ES\nprecision mediump float;\n#endif\nuniform sampler2D map; uniform vec3 tint; uniform float GAIN; varying vec2 vUv; varying float vLight; varying float vMark; void main( void ) { vec4 c = texture2D( map, vUv ); if ( c.a < 0.01 ) discard; gl_FragColor = vec4( vMark + c.rgb * tint * vLight * GAIN, 1.0 ); if ( vMark > 0.2 ) { gl_FragColor.r = gl_FragColor.r * 0.6; gl_FragColor.gb *= 0.9; } }' } );
		const mats = [ 0xffffff, 0xff9988, 0x88ff99 ].map( make );
		for ( let i = 0; i < 300; i ++ ) { const g = new THREE.BoxGeometry( 0.3, 0.2 + i % 7 * 0.06, 0.3 ); g.setAttribute( 'marked', new THREE.BufferAttribute( new Uint8Array( 24 ).fill( i % 11 === 0 ? 2 : i % 7 === 0 ? 1 : 0 ), 1 ) ); const o = new THREE.Mesh( g, mats[ i % 3 ] ); o.position.set( ( i % 10 - 4.5 ) * 0.5, Math.floor( i / 100 ) * 0.7 - 1, ( Math.floor( i / 10 ) % 10 - 4.5 ) * 0.5 ); scene.add( o ); }
		return { scene, camera: camera(), steps: 2, step( k ) { if ( k === 1 ) { mats[ 1 ].uniforms.tint.value.set( 0x3355ff ); mats[ 2 ].uniforms.LIT.value = false; scene.children[ 5 ].position.y = 2; } } };

	},

	'patched grass in the wind, shadow and fog'( { gl } ) {

		const scene = world( gl ), kept = []; gl.shadowMap.enabled = true; scene.fog = new THREE.FogExp2( 0x8899aa, 0.06 ); sun( scene, true ); ground( scene );
		const m = new THREE.MeshStandardMaterial( { color: 0x66aa44, roughness: 0.7, side: THREE.DoubleSide, map: checks( true ) } );
		m.onBeforeCompile = s => { s.uniforms.uTime = { value: 0.3 }; s.uniforms.uWind = { value: new THREE.Vector2( 0.4, 0.2 ) }; s.uniforms.uTip = { value: new THREE.Color( 0xffee66 ) }; kept.push( s );
			s.vertexShader = 'uniform float uTime; uniform vec2 uWind; varying float vTall;\n' + s.vertexShader.replace( '#include <project_vertex>', 'vec4 mvPosition = vec4( transformed, 1.0 );\n#ifdef USE_INSTANCING\nmvPosition = instanceMatrix * mvPosition;\n#endif\nvTall = smoothstep( 0.0, 1.0, position.y + 0.5 ); mvPosition.xz += uWind * vTall * sin( uTime * 3.0 + mvPosition.x * 2.0 ); mvPosition = modelViewMatrix * mvPosition; gl_Position = projectionMatrix * mvPosition;' );
			s.fragmentShader = 'uniform vec3 uTip; varying float vTall;\n' + s.fragmentShader.replace( '#include <map_fragment>', '#include <map_fragment>\n diffuseColor.rgb = mix( diffuseColor.rgb, uTip, vTall * 0.6 );' ).replace( '#include <lights_fragment_end>', '#include <lights_fragment_end>\n reflectedLight.directDiffuse += uTip * vTall * 0.05 * max( 0.0, dot( normal, vec3( 0.0, 0.0, 1.0 ) ) );' ); };
		const i = new THREE.InstancedMesh( new THREE.PlaneGeometry( 0.25, 1, 1, 4 ), m, 200 ), t = new THREE.Object3D(); for ( let k = 0; k < 200; k ++ ) { t.position.set( ( k * 37 % 100 ) / 14 - 3.5, - 0.7, ( k * 61 % 100 ) / 14 - 3.5 ); t.rotation.y = k; t.updateMatrix(); i.setMatrixAt( k, t.matrix ); i.setColorAt( k, new THREE.Color().setHSL( k % 10 / 10, 0.4, 0.7 ) ); } i.castShadow = i.receiveShadow = true; scene.add( i );
		return { scene, camera: camera(), steps: 3, step( k ) { for ( const s of kept ) s.uniforms.uTime.value = 0.3 + k; if ( k === 2 ) scene.fog.density = 0.12; } };

	},

	'shadows by materials of their own'( { gl } ) { // leaves that move and have holes, and so do their shadows; of a sun and of a spot light

		const scene = world( gl ), kept = []; gl.shadowMap.enabled = true; const l = sun( scene, true ); l.intensity = 1.5; ground( scene );
		const spot = new THREE.SpotLight( 0x88bbff, 120, 20, Math.PI / 4, 0.3 ); spot.position.set( - 4, 5, 2 ); spot.castShadow = true; spot.shadow.mapSize.set( 1024, 1024 ); spot.shadow.bias = - 0.002; scene.add( spot );
		const holes = noise( 64, ( x, y ) => [ 90, 200, 80, Math.hypot( x % 0.5 - 0.25, y % 0.5 - 0.25 ) < 0.17 ? 0 : 255 ] ), move = { value: 0.2 };
		const wave = s => { s.uniforms.uMove = move; kept.push( s ); s.vertexShader = 'uniform float uMove;\n' + s.vertexShader.replace( '#include <begin_vertex>', '#include <begin_vertex>\n transformed.x += sin( position.y * 4.0 + uMove * 5.0 ) * 0.25;' ); };
		const own = () => { const m = new THREE.MeshDepthMaterial( { depthPacking: THREE.RGBADepthPacking } ); m.onBeforeCompile = wave; return m; }, m = new THREE.MeshStandardMaterial( { map: holes, alphaTest: 0.5, side: THREE.DoubleSide } ); m.onBeforeCompile = wave;
		const a = new THREE.Mesh( new THREE.PlaneGeometry( 1.8, 2, 4, 30 ), m ); a.position.set( - 1.2, 0.2, 0 ); a.customDepthMaterial = own(); scene.add( a );
		const i = new THREE.InstancedMesh( new THREE.PlaneGeometry( 0.6, 1.4, 1, 20 ), m, 6 ), t = new THREE.Object3D(); for ( let k = 0; k < 6; k ++ ) { t.position.set( 0.6 + k * 0.5, - 0.4, k % 2 - 0.5 ); t.rotation.y = k; t.updateMatrix(); i.setMatrixAt( k, t.matrix ); } i.customDepthMaterial = own(); scene.add( i );
		const drop = new THREE.Mesh( new THREE.SphereGeometry( 0.4 ), new THREE.MeshStandardMaterial( { color: 0xcc5544 } ) ); drop.position.set( 0, 1.2, 1 ); drop.customDepthMaterial = new THREE.ShaderMaterial( { vertexShader: 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4( position * vec3( 2.0, 0.5, 2.0 ), 1.0 ); }', fragmentShader: 'void main() { gl_FragColor = vec4( 1.0 ); }' } ); scene.add( drop );
		for ( const o of [ a, i, drop ] ) o.castShadow = o.receiveShadow = true;
		return { scene, camera: camera( 2, 4, 7 ), steps: 3, step( k ) { move.value = 0.2 + k * 0.4; if ( k === 2 ) drop.position.x = - 2.5; } };

	},

	'pictures drawn once by WebGL'( { gl } ) { // an app's noise and ground maps, drawn at the start into targets, one of them anew later

		const scene = world( gl ), bake = ( w, h, type, code, mips ) => { const t = new THREE.WebGLRenderTarget( w, h, { type, depthBuffer: false, generateMipmaps: mips, minFilter: mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping } ), s = new THREE.Scene(), c = new THREE.Camera(), m = new THREE.ShaderMaterial( { uniforms: { k: { value: 0 } }, vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }', fragmentShader: 'uniform float k; varying vec2 vUv; void main() { ' + code + ' }' } ); s.add( new THREE.Mesh( new THREE.PlaneGeometry( 2, 2 ), m ) ); const draw = k => { m.uniforms.k.value = k; gl.setRenderTarget( t ); gl.render( s, c ); gl.setRenderTarget( null ); }; draw( 0 ); return { t, draw }; };
		const A = bake( 128, 64, THREE.UnsignedByteType, 'gl_FragColor = vec4( vUv.y > 0.7 ? vec3( 1.0, 0.2, 0.1 ) : vec3( vUv, k ), vUv.x < 0.3 && vUv.y < 0.3 ? 0.0 : 1.0 );', true ), B = bake( 32, 32, THREE.HalfFloatType, 'gl_FragColor = vec4( 2.0 * vUv.x, step( 0.5, vUv.y ), k, 1.0 );', false ); sun( scene );
		const patched = new THREE.MeshStandardMaterial( { map: A.t.texture, alphaTest: 0.5, side: THREE.DoubleSide } ); patched.onBeforeCompile = s => { s.uniforms.uB = { value: B.t.texture }; s.fragmentShader = 'uniform sampler2D uB;\n' + s.fragmentShader.replace( '#include <emissivemap_fragment>', 'totalEmissiveRadiance += texture2D( uB, vMapUv * 2.0 ).rgb * 0.3;' ); };
		for ( let i = 0; i < 2; i ++ ) { const o = new THREE.Mesh( new THREE.PlaneGeometry( 3, 3 ), patched ); o.position.x = i * 3.2 - 1.6; scene.add( o ); }
		return { scene, camera: camera( 0, 1, 7 ), steps: 3, drawn: [ A.t, B.t ], step( k ) { if ( k === 2 ) { A.draw( 1 ); B.draw( 1 ); } } };

	},

	'a picture that comes by a copy, not by a render'( { gl } ) { // the target is sampled while it is empty, filled by copyTextureToTexture, and cleared at last

		const scene = world( gl ), fill = new Uint8Array( 64 * 64 * 4 ); for ( let i = 0; i < 64 * 64; i ++ ) fill.set( [ 255, 4 * ( i % 64 ), 4 * ( i >> 6 ), 255 ], i * 4 );
		const from = new THREE.DataTexture( fill, 64, 64 ), t = new THREE.WebGLRenderTarget( 64, 64, { depthBuffer: false } ); from.needsUpdate = true; sun( scene ); gl.initRenderTarget( t );
		const m = new THREE.MeshStandardMaterial( { map: t.texture } ); m.onBeforeCompile = s => { s.fragmentShader = s.fragmentShader.replace( '#include <emissivemap_fragment>', 'totalEmissiveRadiance += diffuseColor.rgb * 0.3;' ); };
		scene.add( new THREE.Mesh( new THREE.PlaneGeometry( 4, 4 ), m ) );
		return { scene, camera: camera( 0, 1, 7 ), steps: 3, step( k ) { if ( k === 1 ) gl.copyTextureToTexture( from, t.texture ); if ( k === 2 ) { gl.setRenderTarget( t ); gl.setClearColor( 0x00ff00 ); gl.clear(); gl.setRenderTarget( null ); gl.setClearColor( 0x000000 ); } } };

	},

	'instances that change in parts'( { gl } ) { // one part before WebGL draws, another before WebGPU does, with the values it had: both renderers have to end up with both

		const scene = world( gl ), N = 400; sun( scene );
		const m = new THREE.MeshStandardMaterial(); m.onBeforeCompile = s => { s.fragmentShader = s.fragmentShader.replace( '#include <emissivemap_fragment>', 'totalEmissiveRadiance += diffuseColor.rgb * 0.3;' ); };
		const o = new THREE.InstancedMesh( new THREE.BoxGeometry( 0.2, 0.2, 0.2 ), m, N ), t = new THREE.Object3D(), c = new THREE.Color(), a = o.instanceMatrix; a.setUsage( THREE.DynamicDrawUsage );
		const put = ( from, to, k ) => { for ( let i = from; i < to; i ++ ) { t.position.set( i % 20 * 0.3 - 3, Math.floor( i / 20 ) * 0.3 - 2.5 + k * 0.15, k * 0.4 ); t.rotation.y = k; t.updateMatrix(); o.setMatrixAt( i, t.matrix ); } a.addUpdateRange( from * 16, ( to - from ) * 16 ); a.needsUpdate = true; };
		for ( let i = 0; i < N; i ++ ) o.setColorAt( i, c.setHSL( i / N, 1, 0.5 ) ); o.instanceColor.setUsage( THREE.DynamicDrawUsage ); put( 0, N, 0 ); a.clearUpdateRanges(); o.frustumCulled = false; scene.add( o );
		return { scene, camera: camera( 0, 1, 8 ), steps: 5, step( k ) { if ( k > 0 ) put( k * 60, k * 60 + 60, k ); if ( k === 4 ) { for ( let i = 0; i < 50; i ++ ) o.setColorAt( i, c.set( 0xffffff ) ); o.instanceColor.needsUpdate = true; } }, between( k ) { if ( k > 0 ) { a.addUpdateRange( 0, 16 ); a.needsUpdate = true; } } };

	},

	'a texture that changes in parts'( { gl } ) { // some rows before WebGL draws, others before WebGPU does: both renderers have to end up with all of them; the last rows are out of sight until the end

		const scene = world( gl ), N = 32, data = new Uint8Array( N * N * 4 ).fill( 255 ), map = new THREE.DataTexture( data, N, N ); map.colorSpace = THREE.SRGBColorSpace; map.repeat.y = 0.8; map.needsUpdate = true; sun( scene );
		const m = new THREE.MeshStandardMaterial( { map } ); m.onBeforeCompile = s => { s.fragmentShader = s.fragmentShader.replace( '#include <emissivemap_fragment>', 'totalEmissiveRadiance += diffuseColor.rgb * 0.3;' ); };
		const rows = ( from, r, g, b ) => { for ( let i = from * N; i < ( from + 4 ) * N; i ++ ) data.set( [ r, g, b, 255 ], i * 4 ); for ( let y = from; y < from + 4; y ++ ) map.addUpdateRange( y * N * 4, N * 4 ); map.needsUpdate = true; };
		scene.add( new THREE.Mesh( new THREE.PlaneGeometry( 5, 5 ), m ) );
		return { scene, camera: camera( 0, 0, 6 ), steps: 4, step( k ) { if ( k > 0 ) rows( k * 8 - 8, 255, 40 * k, 0 ); if ( k === 3 ) map.repeat.y = 1; }, between( k ) { if ( k === 1 ) rows( 28, 0, 0, 255 ); } };

	},

	'more attributes than vertex buffers'( { gl } ) { // eleven of them, and with instances, and one shader for two geometries; WebGPU has eight buffers

		const scene = world( gl ), names = [ 'aA', 'aB', 'aC', 'aD', 'aE', 'aF', 'aG' ]; gl.shadowMap.enabled = true; sun( scene, true ); ground( scene );
		const m = new THREE.MeshStandardMaterial( { vertexColors: true, map: checks( true ) } ); m.onBeforeCompile = s => { s.vertexShader = 'attribute float aA; attribute vec2 aB; attribute vec3 aC; attribute vec4 aD; attribute float aE; attribute vec2 aF; attribute vec4 aG; varying vec4 vSum;\n' + s.vertexShader.replace( '#include <begin_vertex>', '#include <begin_vertex>\n transformed += normal * aA * 0.3; vSum = vec4( aB, aC.z, aD.w ) * 0.5 + vec4( aE, aF, aG.w ) * 0.5;' ); s.fragmentShader = 'varying vec4 vSum;\n' + s.fragmentShader.replace( '#include <color_fragment>', '#include <color_fragment>\n diffuseColor.rgb = mix( diffuseColor.rgb, vSum.rgb, 0.6 ) * vSum.a;' ); };
		const full = ( g, k ) => { const n = g.attributes.position.count, add = ( name, size, f, B = THREE.Float32BufferAttribute ) => { const a = []; for ( let i = 0; i < n; i ++ ) for ( let c = 0; c < size; c ++ ) a.push( f( i, c ) ); g.setAttribute( name, B === THREE.Float32BufferAttribute ? new B( a, size ) : new B( new Uint8Array( a ), size, true ) ); }; add( 'color', 3, ( i, c ) => 0.5 + 0.5 * Math.sin( i * 0.1 + c ) ); names.forEach( ( name, j ) => add( name, [ 1, 2, 3, 3, 1, 2, 4 ][ j ], ( i, c ) => j % 2 ? 128 + 127 * Math.sin( i * 0.2 * k + c + j ) : 0.5 + 0.5 * Math.cos( i * 0.15 * k + c * 2 + j ), j % 2 ? THREE.Uint8BufferAttribute : THREE.Float32BufferAttribute ) ); return g; };
		const a = new THREE.Mesh( full( new THREE.SphereGeometry( 0.8, 24, 16 ), 1 ), m ), b = new THREE.Mesh( full( new THREE.BoxGeometry( 1.2, 1.2, 1.2, 4, 4, 4 ), 3 ), m ); a.position.x = - 2; b.position.x = 0.2;
		const i = new THREE.InstancedMesh( full( new THREE.TorusGeometry( 0.4, 0.15, 10, 20 ), 2 ), m, 3 ), t = new THREE.Object3D(); for ( let k = 0; k < 3; k ++ ) { t.position.set( 2, k - 0.6, 0 ); t.updateMatrix(); i.setMatrixAt( k, t.matrix ); }
		for ( const o of [ a, b, i ] ) { o.castShadow = o.receiveShadow = true; scene.add( o ); }
		return { scene, camera: camera( 0, 2, 7 ), steps: 3, step( k ) { if ( k === 1 ) { const x = a.geometry.attributes.aA; x.array.fill( 1 ); x.needsUpdate = true; const y = b.geometry.attributes.aE; y.array.fill( 0 ); y.needsUpdate = true; } if ( k === 2 ) b.geometry.setAttribute( 'aA', new THREE.Float32BufferAttribute( new Float32Array( b.geometry.attributes.position.count ).fill( - 0.8 ), 1 ) ); } };

	},

	'colours as half floats, some far too bright'( { gl } ) { // three to a vertex, which WebGPU wants padded; the shader divides them again

		const scene = world( gl ); sun( scene ); const halves = ( g, k ) => { const n = g.attributes.position.count, a = new Float16Array( n * 3 ); for ( let i = 0; i < n * 3; i ++ ) a[ i ] = k * ( 0.5 + 0.5 * Math.sin( i * 0.37 ) ); g.setAttribute( 'color', new THREE.BufferAttribute( a, 3 ) ); return g; };
		[ 1, 300, 15000 ].forEach( ( k, i ) => { const m = new THREE.MeshStandardMaterial( { vertexColors: true, normalMap: bumps(), map: checks( true ) } ); m.onBeforeCompile = s => { s.fragmentShader = s.fragmentShader.replace( '#include <opaque_fragment>', `outgoingLight *= ${ ( 1 / k ).toFixed( 8 ) };\n#include <opaque_fragment>` ); }; const o = new THREE.InstancedMesh( halves( new THREE.CylinderGeometry( 0.5, 0.7, 2, 24, 8 ), k ), m, 2 ), t = new THREE.Object3D(); for ( let j = 0; j < 2; j ++ ) { t.position.set( i * 2 - 2, 0, j * - 1.5 ); t.updateMatrix(); o.setMatrixAt( j, t.matrix ); o.setColorAt( j, new THREE.Color( 1, 1 - j * 0.4, 1 ) ); } scene.add( o ); } );
		return { scene, camera: camera( 0, 2, 6 ) };

	},

	'leaves with holes, two suns, one of them for a layer'( { gl } ) { // a city's trees: cut out by alpha, their shadow by three's own material; the far sun's map has only what is in layer 3

		const scene = world( gl ); gl.shadowMap.enabled = true; sun( scene, true ).intensity = 1.2; ground( scene );
		const far = new THREE.DirectionalLight( 0xffccaa, 1.5 ); far.position.set( - 6, 6, 2 ); far.castShadow = true; far.shadow.mapSize.set( 512, 512 ); Object.assign( far.shadow.camera, { left: - 9, right: 9, top: 9, bottom: - 9, near: 1, far: 30 } ); far.shadow.camera.layers.set( 3 ); far.shadow.bias = - 0.003; scene.add( far );
		const holes = noise( 64, ( x, y ) => [ 90, 190, 80, Math.hypot( x % 0.25 - 0.125, y % 0.25 - 0.125 ) < 0.08 ? 255 : 20 ] ), tint = s => { s.fragmentShader = s.fragmentShader.replace( '#include <color_fragment>', '#include <color_fragment>\n diffuseColor.rgb *= 0.7 + 0.3 * sin( vViewPosition.y * 9.0 );' ); };
		const leaf = o => { const m = new THREE.MeshStandardMaterial( { map: holes, alphaTest: 0.35, side: THREE.DoubleSide, shadowSide: THREE.DoubleSide, ...o } ); m.onBeforeCompile = tint; return m; };
		const many = ( m, x ) => { const i = new THREE.InstancedMesh( new THREE.PlaneGeometry( 1.4, 1.4 ), m, 5 ), t = new THREE.Object3D(); for ( let k = 0; k < 5; k ++ ) { t.position.set( x + Math.sin( k * 2 ) * 0.5, 0.1 + k * 0.2, Math.cos( k * 2 ) * 0.5 ); t.rotation.set( k, k * 2, 0 ); t.updateMatrix(); i.setMatrixAt( k, t.matrix ); } i.castShadow = i.receiveShadow = true; scene.add( i ); return i; };
		many( leaf( {} ), - 2 ); many( leaf( { alphaToCoverage: true } ), 0 ).layers.enable( 3 ); many( leaf( { alphaTest: 0, transparent: true } ), 2 ).layers.enable( 3 );
		const box = new THREE.Mesh( new THREE.BoxGeometry( 0.5, 1, 0.5 ), leaf( { map: null, alphaTest: 0 } ) ); box.position.set( 3.4, - 0.7, 1 ); box.castShadow = true; box.layers.enable( 3 ); scene.add( box );
		return { scene, camera: camera( 0, 4, 7 ), steps: 2, step( k ) { if ( k ) far.intensity = 3; } };

	},

	'patches inside the lighting'( { gl } ) {

		const scene = world( gl ); gl.shadowMap.enabled = true; sun( scene, true ); ground( scene );
		const patch = f => m => { m.onBeforeCompile = f; return m; }, P = THREE.MeshStandardMaterial;
		grid( scene, [
			patch( s => { s.fragmentShader = s.fragmentShader.replace( '#include <lights_physical_pars_fragment>', THREE.ShaderChunk.lights_physical_pars_fragment.replace( 'void RE_Direct_Physical(', 'vec3 wrapped( const in vec3 n, const in vec3 l, const in vec3 c ) { return c * pow( clamp( ( dot( n, l ) + 0.6 ) / 1.6, 0.0, 1.0 ), 2.0 ); }\nvoid RE_Direct_Physical(' ) ).replace( '#include <lights_fragment_end>', '#include <lights_fragment_end>\n#if NUM_DIR_LIGHTS > 0\n reflectedLight.directDiffuse += 0.3 * wrapped( - normal, directionalLights[ 0 ].direction, directionalLights[ 0 ].color ) * diffuseColor.rgb;\n#endif' ); } )( new P( { color: 0xcc4422, roughness: 0.4 } ) ),
			patch( s => { s.uniforms.uField = { value: checks() }; s.vertexShader = s.vertexShader.replace( '#define STANDARD', '#define STANDARD\nvarying vec3 vWorldP;' ).replace( '#include <worldpos_vertex>', '#include <worldpos_vertex>\n vWorldP = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;' ); s.fragmentShader = s.fragmentShader.replace( '#define STANDARD', '#define STANDARD\nvarying vec3 vWorldP; uniform sampler2D uField;\nvec3 tri( vec3 p, vec3 n ) { vec3 w = pow( abs( n ), vec3( 4.0 ) ); w /= w.x + w.y + w.z; return texture2D( uField, p.yz ).rgb * w.x + texture2D( uField, p.zx ).rgb * w.y + texture2D( uField, p.xy ).rgb * w.z; }' ).replace( '#include <color_fragment>', '#include <color_fragment>\n vec3 gN = normalize( cross( dFdx( vWorldP ), dFdy( vWorldP ) ) ); diffuseColor.rgb = tri( vWorldP, gN );' ).replace( '#include <roughnessmap_fragment>', 'float roughnessFactor = roughness; roughnessFactor *= 0.5 + 0.5 * diffuseColor.g;' ); } )( new P( { roughness: 0.8, metalness: 0.3 } ) ),
			patch( s => { s.fragmentShader = s.fragmentShader.replace( '#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n normal = normalize( normal + 0.3 * sin( vViewPosition * 30.0 ) );' ).replace( '#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n float rim = pow( 1.0 - saturate( dot( normal, normalize( vViewPosition ) ) ), 3.0 ); totalEmissiveRadiance += vec3( 0.2, 0.5, 1.0 ) * rim;' ).replace( '#include <opaque_fragment>', 'outgoingLight = mix( outgoingLight, vec3( luminance( outgoingLight ) ), 0.4 );\n#include <opaque_fragment>' ); } )( new P( { color: 0x44aa66 } ) ),
			patch( s => { s.fragmentShader = s.fragmentShader.replace( '#include <dithering_fragment>', '#include <dithering_fragment>\n{ ivec2 q = ivec2( gl_FragCoord.xy ); int h = ( q.x ^ ( q.y << 1 ) ) & 15; if ( h < 5 ) gl_FragColor.rgb *= 0.5; vec3 dots = gl_FragColor.rgb; for ( int i = 0; i < 3; i ++ ) { if ( i == h ) continue; dots[ i ] += 0.02; } gl_FragColor.rgb = dots; }' ).replace( '#include <alphatest_fragment>', 'if ( fract( vViewPosition.x * 4.0 ) < 0.3 ) discard;' ); } )( new P( { color: 0xaaaaff } ) )
		] );
		return { scene, camera: camera( 0, 1.5, 7.5 ) };

	},

	'64 point lights on a patched material'( { gl } ) {

		const scene = world( gl, 0 ), m = new THREE.MeshStandardMaterial( { roughness: 0.5 } ); m.onBeforeCompile = s => { s.fragmentShader = s.fragmentShader.replace( '#include <color_fragment>', '#include <color_fragment>\n diffuseColor.rgb *= 0.6 + 0.4 * step( 0.5, fract( vViewPosition.x * 2.0 ) );' ); };
		const g = ground( scene ); g.material = m; const s = new THREE.Mesh( new THREE.TorusKnotGeometry( 1, 0.3, 100, 16 ), m ); scene.add( s ); const l = [];
		for ( let i = 0; i < 64; i ++ ) { const p = new THREE.PointLight( new THREE.Color().setHSL( i / 64, 1, 0.5 ), 1.5, 4 ); p.position.set( ( i % 8 - 3.5 ) * 1.4, - 0.6, ( Math.floor( i / 8 ) - 3.5 ) * 1.4 ); scene.add( p ); l.push( p ); }
		return { scene, camera: camera(), steps: 2, step( k ) { if ( k ) l.forEach( ( p, i ) => { p.position.y = Math.sin( i ); p.intensity = i % 3; } ); } };

	},

	'glow, sky and a raw shader'( { gl } ) {

		const scene = world( gl ), flame = new THREE.ShaderMaterial( { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uTime: { value: 1 }, uColor: { value: [ 1, 0.5, 0.1 ] } }, vertexShader: 'varying vec2 vUv; void main() { vUv = uv; vec4 c = modelViewMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ); c.xy += position.xy; gl_Position = projectionMatrix * c; }', fragmentShader: 'uniform float uTime; uniform vec3 uColor; varying vec2 vUv; float h( vec2 p ) { return fract( sin( dot( p, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ); } float n( vec2 p ) { vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f ); return mix( mix( h( i ), h( i + vec2( 1, 0 ) ), f.x ), mix( h( i + vec2( 0, 1 ) ), h( i + vec2( 1, 1 ) ), f.x ), f.y ); } void main() { vec2 p = vUv * 2.0 - 1.0; float a = smoothstep( 1.0, 0.0, length( p ) ) * n( vUv * 6.0 - vec2( 0.0, uTime ) ); gl_FragColor = vec4( uColor * a * 2.0, a ); }' } );
		const sky = new THREE.ShaderMaterial( { side: THREE.BackSide, depthWrite: false, uniforms: { uSun: { value: new THREE.Vector3( 0.3, 0.3, - 0.9 ).normalize() } }, vertexShader: 'varying vec3 vDir; void main() { vDir = position; gl_Position = ( projectionMatrix * mat4( mat3( modelViewMatrix ) ) * vec4( position, 1.0 ) ).xyww; }', fragmentShader: 'uniform vec3 uSun; varying vec3 vDir; void main() { vec3 d = normalize( vDir ); gl_FragColor = vec4( mix( vec3( 0.7, 0.8, 0.9 ), vec3( 0.1, 0.25, 0.6 ), clamp( d.y * 1.5 + 0.3, 0.0, 1.0 ) ) + pow( max( dot( d, uSun ), 0.0 ), 60.0 ), 1.0 );\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}' } );
		const data = new THREE.DataTexture( new Float32Array( [ 1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 1, 1, 1, 0, 1 ] ), 4, 1, THREE.RGBAFormat, THREE.FloatType ); data.needsUpdate = true;
		const raw = new THREE.RawShaderMaterial( { uniforms: { k: { value: 0.6 }, off: { value: [ new THREE.Vector2( 0.1, 0 ), new THREE.Vector2( 0, 0.1 ) ] } }, vertexShader: 'precision highp float; uniform mat4 modelViewMatrix; uniform mat4 projectionMatrix; attribute vec3 position; attribute vec2 uv; varying vec2 v; void main() { v = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }', fragmentShader: 'precision highp float; uniform float k; uniform vec2 off[ 2 ]; varying vec2 v; void main() { float s = 0.0; for ( int i = 0; i < 2; i ++ ) s += step( 0.5, fract( ( v.x + off[ i ].x * v.y + off[ i ].y ) * 6.0 ) ); gl_FragColor = vec4( s * 0.5, k, mod( v.y * 5.0, 1.0 ), 1.0 ); }' } );
		const three = new THREE.ShaderMaterial( { glslVersion: THREE.GLSL3, uniforms: { data: { value: data } }, vertexShader: 'flat out int vId; out vec2 v; void main() { v = uv; vId = gl_VertexID / 3; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }', fragmentShader: 'uniform sampler2D data; flat in int vId; in vec2 v; out vec4 colour; struct Hit { vec3 c; float d; }; void pick( int i, out Hit h, inout float w ) { h.c = texelFetch( data, ivec2( i & 3, 0 ), 0 ).rgb; h.d = float( textureSize( data, 0 ).x ) * 0.1; w *= 0.5; } void main() { Hit h; float w = 2.0; pick( vId, h, w ); switch ( vId % 3 ) { case 0: h.c *= 0.5; case 1: h.c += 0.1; break; default: h.c = h.c.zxy; } colour = vec4( h.c * w + h.d * v.x, 1.0 ); gl_FragDepth = gl_FragCoord.z; }' } );
		const a = new THREE.Mesh( new THREE.BoxGeometry( 1.5, 1.5, 1.5 ), raw ), b = new THREE.Mesh( new THREE.BoxGeometry( 1.5, 1.5, 1.5 ).toNonIndexed(), three ), f = new THREE.Mesh( new THREE.PlaneGeometry( 2.5, 2.5 ), flame ), S = new THREE.Mesh( new THREE.SphereGeometry( 5, 24, 16 ), sky ); a.position.x = - 1.6; b.position.x = 1.6; f.position.z = 2; S.frustumCulled = false; scene.add( S, a, b, f );
		return { scene, camera: camera( 1, 2, 7 ), steps: 2, step( k ) { flame.uniforms.uTime.value = k; raw.uniforms.k.value = 0.6 - k * 0.4; } };

	},

	'built-in materials, maps'( { gl } ) {

		const scene = world( gl ); gl.shadowMap.enabled = true; sun( scene, true ); ground( scene ); const map = checks( true ), normalMap = bumps(), p = new THREE.PointLight( 0xff6644, 20 ); p.position.set( - 3, 1, 3 ); const q = new THREE.SpotLight( 0x66aaff, 60, 0, 0.5, 0.5 ); q.position.set( 3, 4, 4 ); scene.add( p, q );
		grid( scene, [ new THREE.MeshBasicMaterial( { map } ), new THREE.MeshLambertMaterial( { map } ), new THREE.MeshPhongMaterial( { color: 0xcc8844, shininess: 60, normalMap } ), new THREE.MeshToonMaterial( { color: 0x44cc88 } ), new THREE.MeshStandardMaterial( { map, normalMap, roughness: 0.4 } ), new THREE.MeshPhysicalMaterial( { color: 0xaa2233, clearcoat: 1, roughness: 0.5 } ), new THREE.MeshNormalMaterial( { normalMap } ), new THREE.MeshMatcapMaterial( { color: 0xddccaa } ) ] );
		return { scene, camera: camera( 0, 1.5, 7.5 ) };

	},

	'environment'( { gl } ) {

		const scene = world( gl ), d = new Float32Array( 64 * 32 * 4 ); for ( let y = 0; y < 32; y ++ ) for ( let x = 0; x < 64; x ++ ) d.set( [ x / 32, y / 40 + ( x > 40 && x < 46 && y > 18 ? 6 : 0 ), 1 - x / 64, 1 ], ( y * 64 + x ) * 4 );
		const e = new THREE.DataTexture( d, 64, 32, THREE.RGBAFormat, THREE.FloatType ); e.mapping = THREE.EquirectangularReflectionMapping; e.magFilter = e.minFilter = THREE.LinearFilter; e.needsUpdate = true; scene.environment = e; scene.environmentRotation.y = 0.7;
		const m = new THREE.MeshStandardMaterial( { roughness: 0.15, metalness: 1 } ); m.onBeforeCompile = s => { s.fragmentShader = s.fragmentShader.replace( '#include <aomap_fragment>', '#include <aomap_fragment>\n reflectedLight.indirectSpecular *= 0.8 + 0.2 * sin( vViewPosition.y * 20.0 );' ); };
		grid( scene, [ m, new THREE.MeshStandardMaterial( { roughness: 0, metalness: 1 } ), new THREE.MeshStandardMaterial( { roughness: 0.5, metalness: 1 } ), new THREE.MeshStandardMaterial( { roughness: 1 } ), new THREE.MeshPhysicalMaterial( { color: 0x225588, clearcoat: 1, roughness: 0.6 } ), new THREE.MeshStandardMaterial( { metalness: 1, roughness: 0.3, normalMap: bumps() } ) ], undefined, 3 );
		return { scene, camera: camera( 0, 1.5, 7.5 ) };

	},

	async 'drawn by WebGPU before WebGL'( a ) { return { ...cases[ 'boxes with a shader of their own' ]( a ), early: true }; }, // refused then, and right as soon as WebGL has its program

	'one material on plain, instanced and skinned objects'( { gl } ) {

		const scene = world( gl ); gl.shadowMap.enabled = true; sun( scene, true ); ground( scene ); const kept = [], m = new THREE.MeshStandardMaterial( { color: 0xffffff } );
		m.onBeforeCompile = s => { s.uniforms.uMix = { value: 0.2 }; kept.push( s ); s.fragmentShader = 'uniform float uMix;\n' + s.fragmentShader.replace( '#include <color_fragment>', '#include <color_fragment>\n diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.1, 0.4, 0.9 ), uMix );' ); };
		const own = new THREE.ShaderMaterial( { uniforms: { k: { value: 0.3 } }, vertexShader: 'varying vec3 vN; void main() { vec4 p = vec4( position, 1.0 ); vN = normal;\n#ifdef USE_INSTANCING\n p = instanceMatrix * p; vN = vN.zxy;\n#endif\n gl_Position = projectionMatrix * modelViewMatrix * p; }', fragmentShader: 'uniform float k; varying vec3 vN; void main() { gl_FragColor = vec4( abs( vN ) * ( 1.0 - k ) + k, 1.0 ); }' } );
		const g = new THREE.BoxGeometry( 0.5, 0.5, 0.5 ), t = new THREE.Matrix4(), put = ( o, x, y ) => { o.position.set( x, y, 0 ); o.castShadow = o.receiveShadow = true; scene.add( o ); return o; }, many = ( mat, colours ) => { const i = new THREE.InstancedMesh( g, mat, 6 ); for ( let k = 0; k < 6; k ++ ) { i.setMatrixAt( k, t.makeTranslation( k % 3 * 0.7, 0, Math.floor( k / 3 ) * 0.7 ) ); if ( colours ) i.setColorAt( k, new THREE.Color().setHSL( k / 6, 1, 0.5 ) ); } return i; };
		put( new THREE.Mesh( g, m ), - 2.8, - 0.5 ); put( many( m, false ), - 1.8, - 0.5 ); put( many( m, true ), 0.7, - 0.5 ); put( new THREE.Mesh( g, own ), - 2.8, 1 ); put( many( own, false ), - 1.8, 1 );
		const c = new THREE.BoxGeometry( 0.4, 1.4, 0.4, 1, 6, 1 ), n = c.attributes.position.count, w = new Float32Array( n * 4 ), q = new Uint16Array( n * 4 ); for ( let i = 0; i < n; i ++ ) { const y = c.attributes.position.getY( i ) / 1.4 + 0.5; w.set( [ 1 - y, y, 0, 0 ], i * 4 ); q.set( [ 0, 1, 0, 0 ], i * 4 ); } c.setAttribute( 'skinIndex', new THREE.BufferAttribute( q, 4 ) ); c.setAttribute( 'skinWeight', new THREE.BufferAttribute( w, 4 ) );
		const a = new THREE.Bone(), b = new THREE.Bone(); a.add( b ); const s = new THREE.SkinnedMesh( c, m ); s.add( a ); s.bind( new THREE.Skeleton( [ a, b ] ) ); put( s, 1.4, 1 );
		return { scene, camera: camera( 0, 2.5, 7 ), steps: 2, step( k ) { b.rotation.z = 0.4 + k * 0.5; b.position.x = - 0.2; if ( k ) { for ( const s of kept ) s.uniforms.uMix.value = 0.8; own.uniforms.k.value = 0.7; } } };

	},

	'on the screen and in a target'( { gl } ) { // one material, two programs: WebGL writes sRGB, tone mapped, to the screen and plain numbers into a target, and drew into the target last

		const scene = world( gl ); gl.toneMapping = THREE.ACESFilmicToneMapping; sun( scene ); ground( scene ); const m = new THREE.MeshStandardMaterial( { color: 0x336622 } ); m.onBeforeCompile = s => { s.fragmentShader = s.fragmentShader.replace( '#include <color_fragment>', '#include <color_fragment>\n diffuseColor.rgb *= 0.7 + 0.3 * sin( vViewPosition.x * 9.0 );' ); };
		grid( scene, [ m, new THREE.ShaderMaterial( { vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }', fragmentShader: 'varying vec2 vUv; void main() { gl_FragColor = vec4( vUv * 0.3, 0.1, 1.0 );\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}' } ) ] );
		const t = new THREE.WebGLRenderTarget( 64, 64, { type: THREE.HalfFloatType } ), c = camera(); return { scene, camera: c, steps: 2, elsewhere: t, between() { gl.setRenderTarget( t ); gl.render( scene, c ); gl.setRenderTarget( null ); } };

	},

	'a shadow map that nobody has drawn yet'( { gl } ) {

		const scene = world( gl ); gl.shadowMap.enabled = true; sun( scene, true ); ground( scene ); scene.traverse( l => { if ( l.isDirectionalLight ) l.shadow.autoUpdate = l.shadow.needsUpdate = false; } ); grid( scene, [ new THREE.MeshStandardMaterial( { color: 0x44aa66 } ), new THREE.MeshPhongMaterial( { color: 0xaa4466 } ) ] );
		return { scene, camera: camera(), noMaps: true };

	},

	'one texture in two places, and two in another material'( { gl } ) { // one program for both, built for the first

		const scene = world( gl ); sun( scene ); const a = checks( true ), b = bumps(), glow = s => { s.fragmentShader = s.fragmentShader.replace( '#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance *= 0.5;' ); };
		const m = [ [ a, a ], [ a, b ], [ b, a ], [ b, b ] ].map( ( [ map, emissiveMap ] ) => { const m = new THREE.MeshStandardMaterial( { map, emissiveMap, emissive: 0xffffff } ); m.onBeforeCompile = glow; return m; } ); grid( scene, m );
		return { scene, camera: camera(), steps: 2, step( k ) { if ( k === 1 ) m[ 0 ].emissiveMap = b; } };

	},

	'compiled by WebGL and not drawn by it yet'( { gl } ) { // a thin layer over a wall, its picture repeated

		const scene = world( gl ); sun( scene ); ground( scene );
		const map = noise( 64, ( x, y ) => [ 90 * x, 50, 30, Math.hypot( x - 0.5, y - 0.5 ) < 0.3 ? 160 : 0 ] ); map.repeat.set( 3, 2 ); const layer = new THREE.MeshStandardMaterial( { map, transparent: true, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: - 2, polygonOffsetUnits: - 2 } ); layer.onBeforeCompile = s => { s.fragmentShader = s.fragmentShader.replace( '#include <map_fragment>', '#include <map_fragment>\n diffuseColor.a *= 0.9;' ); };
		const g = new THREE.BoxGeometry( 4, 2.5, 1 ); scene.add( new THREE.Mesh( g, new THREE.MeshStandardMaterial( { color: 0xbbaa99 } ) ), new THREE.Mesh( g, layer ) );
		return { scene, camera: camera(), ahead: true };

	},

	'a patched skinned mesh'( { gl } ) {

		const scene = world( gl ); gl.shadowMap.enabled = true; sun( scene, true ); ground( scene ); const g = new THREE.CylinderGeometry( 0.4, 0.4, 3, 12, 12 ), n = g.attributes.position.count, si = new Uint16Array( n * 4 ), sw = new Float32Array( n * 4 ); for ( let i = 0; i < n; i ++ ) { const y = g.attributes.position.getY( i ) + 1.5, k = Math.min( 2, Math.floor( y ) ); si.set( [ k, k + 1, 0, 0 ], i * 4 ); sw.set( [ 1 - ( y - k ), y - k, 0, 0 ], i * 4 ); } g.setAttribute( 'skinIndex', new THREE.BufferAttribute( si, 4 ) ); g.setAttribute( 'skinWeight', new THREE.BufferAttribute( sw, 4 ) );
		const bones = [ 0, 1, 2, 3 ].map( i => { const b = new THREE.Bone(); b.position.y = i ? 1 : - 1.5; return b; } ); bones.forEach( ( b, i ) => i && bones[ i - 1 ].add( b ) ); const m = new THREE.MeshStandardMaterial( { color: 0xcc9966 } ); m.onBeforeCompile = s => { s.fragmentShader = s.fragmentShader.replace( '#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += 0.1 * abs( normal );' ); };
		const o = new THREE.SkinnedMesh( g, m ); o.add( bones[ 0 ] ); o.bind( new THREE.Skeleton( bones ) ); o.castShadow = o.receiveShadow = true; o.frustumCulled = false; o.position.y = 0.4; scene.add( o );
		return { scene, camera: camera(), steps: 2, step( k ) { bones[ 1 ].rotation.z = 0.3 + k * 0.4; bones[ 2 ].rotation.z = 0.3 + k * 0.4; } };

	}

};
