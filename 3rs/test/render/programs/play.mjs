// Glass, and everything that can change its program, on a stand-in for WebGL that records every call. run.mjs plays it on two trees and compares.
// argv: the tree, and what to play: each ( every material class times every edit, one at a time ) | mix A B ( random edits, seeds A to B ).
// A line per frame: the GL calls, and as each object was drawn: the material's version, the key of its program, what three noted of it, how
// often the user's hooks ran; after the frame the programs with their use counts. Last line: how many programs were found by memo ( 0 in stock ).
const [ , , tree, what, A, B ] = process.argv;
globalThis.self ??= globalThis;
const T = await import( tree + '/src/Three.js' );
const { makeGL, makeCanvas } = await import( '../../first-touch/gl.mjs' );
const memo = await import( tree + '/src/wasm/programs.js' ).then( m => m.programStats, () => ( { hits: 0, misses: 0, declined: 0 } ) );
console.warn = () => { said ++; }; console.error = ( ...a ) => { said ++; };
let said = 0, s = 1;
const R = () => ( s = ( s * 1103515245 + 12345 ) % 2147483648 ) / 2147483648, I = n => Math.floor( R() * n ), pick = a => a[ I( a.length ) ];
const HS = x => { let h = 0; for ( let i = 0; i < x.length; i ++ ) h = ( h * 31 + x.charCodeAt( i ) ) | 0; return h; };
const VS = 'varying float k; void main() { k = 1.; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1. ); }', FS = 'uniform float u; varying float k; void main() { gl_FragColor = vec4( k * u ); }';

const glass = { transparent: true, side: T.DoubleSide, opacity: 0.5 };
const CLASSES = [ 'MeshBasicMaterial', 'MeshLambertMaterial', 'MeshPhongMaterial', 'MeshStandardMaterial', 'MeshPhysicalMaterial', 'MeshToonMaterial', 'MeshMatcapMaterial', 'MeshNormalMaterial', 'MeshDepthMaterial', 'ShaderMaterial', 'RawShaderMaterial', 'PointsMaterial', 'LineBasicMaterial', 'SpriteMaterial', 'ShadowMaterial' ];

function world( name ) {

	const log = [], canvas = makeCanvas(), r = new T.WebGLRenderer( { canvas, context: makeGL( log, canvas ) } );
	r.shadowMap.enabled = true;
	const scene = new T.Scene(), cam = new T.PerspectiveCamera( 50, 1.6, 0.1, 100 ); cam.position.z = 20;
	const sun = new T.DirectionalLight( 0xffffff, 2 ); sun.position.set( 3, 9, 6 ); sun.shadow.mapSize.set( 16, 16 ); sun.castShadow = true;
	const spot = new T.SpotLight( 0xffffff, 2 ); spot.position.set( - 3, 9, 6 ); spot.shadow.mapSize.set( 16, 16 );
	scene.add( sun, spot, new T.PointLight( 0xff8800, 30 ), new T.HemisphereLight(), new T.AmbientLight( 0x333333 ) );
	const shader = /ShaderMaterial/.test( name ) ? { uniforms: { u: { value: 1 } }, vertexShader: name[ 0 ] === 'R' ? 'uniform mat4 projectionMatrix, modelViewMatrix; attribute vec3 position; ' + VS : VS, fragmentShader: name[ 0 ] === 'R' ? 'precision highp float; ' + FS : FS } : {};
	const m = new T[ name ]( { ...glass, ...shader } ), other = new T[ name ]( { ...glass, ...shader } );
	const g = new T.BoxGeometry(), plain = new T.BoxGeometry(), all = [];
	const tex = ( c = 0 ) => { const t = new T.DataTexture( new Uint8Array( 16 ).fill( 9 ), 2, 2 ); t.channel = c; t.needsUpdate = true; return t; };
	const add = o => { o.position.set( all.length * 1.5 - 5, 0, all.length % 3 ); o.castShadow = o.receiveShadow = true; all.push( o ); scene.add( o ); o.onAfterRender = noted; return o; };
	const notes = [], W = { r, scene, cam, sun, spot, m, other, g, plain, all, tex, calls: 0, keys: 0, rt: null, name };
	function noted( _, __, ___, ____, mat ) {

		const p = r.properties.get( mat ), q = {};
		for ( const k in p ) if ( typeof p[ k ] !== 'object' && k !== 'lightsStateVersion' ) q[ k ] = p[ k ]; // ( the version counts over all renderers )
		delete q.programMemos;
		notes.push( [ mat.version, mat.side, HS( p.currentProgram.cacheKey ), p.currentProgram.id, q, p.envMap && [ p.envMap.mapping, p.envMap.isPMREMTexture ], p.fog && p.fog.name, p.uniformsList && p.uniformsList.length ] );

	}
	const Kind = name === 'PointsMaterial' ? T.Points : name === 'LineBasicMaterial' ? T.LineSegments : T.Mesh;
	add( new Kind( g, m ) ); add( new Kind( g, m ) ); add( new Kind( plain, m ) ); add( new Kind( g, other ) );
	add( new T.Mesh( plain, new T.MeshStandardMaterial() ) );
	W.frame = () => {

		log.length = 0; notes.length = 0; said = 0; let e = '';
		try { r.setRenderTarget( W.rt ); r.render( scene, cam ); } catch ( x ) { e = 'E ' + x.message.slice( 0, 90 ); }
		return [ log.length, HS( JSON.stringify( log ) ), JSON.stringify( notes ), JSON.stringify( r.info.programs.map( p => [ p.id, p.usedTimes, HS( p.cacheKey ) ] ) ), W.calls, W.keys, said, e ].join( ' ' );

	};
	return W;

}

// ---- the edits. Each gives back what undoes it ( or nothing )

const set = ( o, k, v ) => { const had = k in o, old = o[ k ]; o[ k ] = v; return () => { if ( had ) o[ k ] = old; else delete o[ k ]; }; };
const EDITS = {
	nothing() {},
	'needs update'( W ) { W.m.needsUpdate = true; },
	'fog': W => set( W.scene, 'fog', new T.Fog( 0xff, 1, 50 ) ),
	'fog exp2': W => set( W.scene, 'fog', new T.FogExp2( 0xff, 0.1 ) ),
	'environment': W => set( W.scene, 'environment', equirect( 16 ) ),
	'environment, larger': W => set( W.scene, 'environment', equirect( 256 ) ),
	'environment, cube': W => set( W.scene, 'environment', cube() ),
	'environment, not ready': W => set( W.scene, 'environment', Object.assign( new T.Texture(), { mapping: T.EquirectangularReflectionMapping } ) ),
	'envMap, equirect': W => set( W.m, 'envMap', equirect( 16 ) ),
	'envMap, refraction': W => set( W.m, 'envMap', Object.assign( equirect( 16 ), { mapping: T.EquirectangularRefractionMapping } ) ),
	'envMap, cube': W => set( W.m, 'envMap', cube() ),
	'light more'( W ) { const l = new T.DirectionalLight(); W.scene.add( l ); return () => { l.removeFromParent(); }; },
	'light off': W => set( W.spot, 'visible', false ),
	'rect area light'( W ) { const l = new T.RectAreaLight(); W.scene.add( l ); return () => { l.removeFromParent(); }; },
	'sun light'( W ) { if ( ! T.SunLight ) return; const l = new T.SunLight(); W.scene.add( l ); return () => { l.removeFromParent(); }; },
	'spot map': W => set( W.spot, 'map', W.tex() ),
	'spot shadow': W => set( W.spot, 'castShadow', true ),
	'spot map and shadow'( W ) { const a = set( W.spot, 'castShadow', true ), b = set( W.spot, 'map', W.tex() ); return () => { a(); b(); }; },
	'point shadow'( W ) { const l = W.scene.children.find( c => c.isPointLight ); l.shadow.mapSize.set( 16, 16 ); return set( l, 'castShadow', true ); },
	'sun shadow': W => set( W.sun, 'castShadow', false ),
	'shadows off': W => set( W.r.shadowMap, 'enabled', false ),
	'shadow type': W => set( W.r.shadowMap, 'type', T.VSMShadowMap ),
	'shadow type basic': W => set( W.r.shadowMap, 'type', T.BasicShadowMap ),
	'light probe grid'( W ) { const l = new T.Object3D(); l.isLight = true; l.isLightProbeGrid = true; l.texture = null; l.priority = 0; W.scene.add( l ); return () => { l.removeFromParent(); }; },
	'tone mapping': W => set( W.r, 'toneMapping', T.ACESFilmicToneMapping ),
	'tone mapping other': W => set( W.r, 'toneMapping', T.ReinhardToneMapping ),
	'output color space': W => set( W.r, 'outputColorSpace', T.LinearSRGBColorSpace ),
	'render target': W => set( W, 'rt', new T.WebGLRenderTarget( 32, 32 ) ),
	'render target, xr': W => set( W, 'rt', Object.assign( new T.WebGLRenderTarget( 32, 32, { colorSpace: T.SRGBColorSpace } ), { isXRRenderTarget: true } ) ),
	'render target, xr, linear': W => set( W, 'rt', Object.assign( new T.WebGLRenderTarget( 32, 32, { colorSpace: T.LinearSRGBColorSpace } ), { isXRRenderTarget: true } ) ),
	'working color space'() { const old = T.ColorManagement.workingColorSpace; T.ColorManagement.workingColorSpace = T.SRGBColorSpace; return () => { T.ColorManagement.workingColorSpace = old; }; },
	'precision'( W ) { const c = W.r.capabilities, old = c.precision; c.precision = 'mediump'; return () => { c.precision = old; }; },
	'global clipping': W => set( W.r, 'clippingPlanes', [ new T.Plane( new T.Vector3( 1, 0, 0 ), 9 ) ] ),
	'two planes': W => set( W.r, 'clippingPlanes', [ new T.Plane( new T.Vector3( 1, 0, 0 ), 9 ), new T.Plane( new T.Vector3( 0, 1, 0 ), 9 ) ] ),
	'local clipping'( W ) { const a = set( W.r, 'localClippingEnabled', true ), b = set( W.m, 'clippingPlanes', [ new T.Plane( new T.Vector3( 1, 0, 0 ), 9 ), new T.Plane( new T.Vector3( 0, 1, 0 ), 9 ) ] ); return () => { a(); b(); }; },
	'local clipping, intersection'( W ) { const a = set( W.r, 'localClippingEnabled', true ), b = set( W.m, 'clippingPlanes', [ new T.Plane( new T.Vector3( 1, 0, 0 ), 9 ) ] ), c = set( W.m, 'clipIntersection', true ); return () => { a(); b(); c(); }; },
	'morphs'( W ) { W.g.morphAttributes.position = [ W.g.attributes.position.clone() ]; W.all.forEach( o => { if ( o.geometry === W.g ) o.updateMorphTargets(); } ); },
	'morph normals'( W ) { W.g.morphAttributes.position = [ W.g.attributes.position.clone(), W.g.attributes.position.clone() ]; W.g.morphAttributes.normal = W.g.morphAttributes.position; W.g.dispose(); W.all.forEach( o => { if ( o.geometry === W.g ) o.updateMorphTargets(); } ); },
	'morph colors'( W ) { W.g.morphAttributes.color = [ new T.BufferAttribute( new Float32Array( 96 ), 4 ) ]; W.g.dispose(); W.all.forEach( o => { if ( o.geometry === W.g ) o.updateMorphTargets(); } ); },
	'no normals'( W ) { const n = W.g.attributes.normal; W.g.deleteAttribute( 'normal' ); return () => { if ( n ) W.g.setAttribute( 'normal', n ); }; },
	'normals null': W => set( W.g.attributes, 'normal', null ),
	'no uv'( W ) { const n = W.g.attributes.uv; W.g.deleteAttribute( 'uv' ); return () => { if ( n ) W.g.setAttribute( 'uv', n ); }; },
	'tangents'( W ) { W.g.setAttribute( 'tangent', new T.BufferAttribute( new Float32Array( 96 ), 4 ) ); return () => { W.g.deleteAttribute( 'tangent' ); }; },
	'tangents and normal map'( W ) { W.g.setAttribute( 'tangent', new T.BufferAttribute( new Float32Array( 96 ), 4 ) ); const u = set( W.m, 'normalMap', W.tex() ); return () => { u(); W.g.deleteAttribute( 'tangent' ); }; },
	'normal map, two channels'( W ) { const t = W.tex(); t.format = T.RGFormat; t.image.data = new Uint8Array( 8 ); return set( W.m, 'normalMap', t ); },
	'normal map, then its format'( W ) { const t = W.tex(); W.m.normalMap = t; W.frame(); W.frame(); t.format = T.RGFormat; },
	'normal map, object space'( W ) { const a = set( W.m, 'normalMap', W.tex() ), b = set( W.m, 'normalMapType', T.ObjectSpaceNormalMap ); return () => { a(); b(); }; },
	'colors'( W ) { W.g.setAttribute( 'color', new T.BufferAttribute( new Float32Array( 72 ), 3 ) ); const u = set( W.m, 'vertexColors', true ); return () => { u(); W.g.deleteAttribute( 'color' ); }; },
	'colors with alpha'( W ) { W.g.setAttribute( 'color', new T.BufferAttribute( new Float32Array( 96 ), 4 ) ); const u = set( W.m, 'vertexColors', true ); return () => { u(); W.g.deleteAttribute( 'color' ); }; },
	'colors, then without'( W ) { W.g.setAttribute( 'color', new T.BufferAttribute( new Float32Array( 96 ), 4 ) ); W.m.vertexColors = true; W.frame(); W.frame(); W.m.vertexColors = 1; },
	'a channel changes'( W ) { const t = W.tex(); W.m.map = t; W.m.alphaMap = t; W.frame(); W.frame(); t.channel = 2; },
	'a color space changes'( W ) { const t = W.tex(); t.isVideoTexture = true; t.update = () => {}; t.colorSpace = T.SRGBColorSpace; W.m.map = t; W.frame(); W.frame(); t.colorSpace = T.NoColorSpace; },
	'emissive video'( W ) { const t = W.tex(); t.isVideoTexture = true; t.update = () => {}; t.colorSpace = T.SRGBColorSpace; W.m.emissiveMap = t; W.frame(); W.frame(); t.isVideoTexture = false; },
	'instances'( W ) { const o = new T.InstancedMesh( W.g, W.m, 3 ); W.scene.add( o ); o.onAfterRender = W.all[ 0 ].onAfterRender; W.frame(); W.frame(); o.setColorAt( 0, new T.Color() ); W.frame(); W.frame(); o.morphTexture = new T.DataTexture( new Float32Array( 3 ), 1, 3, T.RedFormat, T.FloatType ); return () => { o.removeFromParent(); }; },
	'batches'( W ) { const o = new T.BatchedMesh( 3, 99, 99, W.m ); o.addInstance( o.addGeometry( W.plain ) ); W.scene.add( o ); o.onAfterRender = W.all[ 0 ].onAfterRender; W.frame(); W.frame(); o.setColorAt( 0, new T.Color() ); return () => { o.removeFromParent(); }; },
	'skins'( W ) { const g = new T.BoxGeometry(); g.setAttribute( 'skinIndex', new T.Uint16BufferAttribute( new Uint16Array( 96 ), 4 ) ); g.setAttribute( 'skinWeight', new T.Float32BufferAttribute( new Float32Array( 96 ).fill( 0.25 ), 4 ) ); const b = new T.Bone(), o = new T.SkinnedMesh( g, W.m ); o.add( b ); o.bind( new T.Skeleton( [ b ] ) ); W.scene.add( o ); o.onAfterRender = W.all[ 0 ].onAfterRender; return () => { o.removeFromParent(); }; },
	'define more'( W ) { W.m.defines = { ...W.m.defines, MINE: 1 }; },
	'define in place'( W ) { ( W.m.defines ||= {} ).MINE = 2; },
	'define taken'( W ) { if ( W.m.defines ) delete W.m.defines[ Object.keys( W.m.defines )[ 0 ] ]; },
	'define moves'( W ) { W.m.defines = { P: 1, Q: 2 }; W.frame(); W.frame(); W.m.defines = { Q: 2, P: 1 }; },
	'define, an object'( W ) { const o = { x: 1, toString() { return String( this.x ); } }; W.m.defines = { ...W.m.defines, OBJ: o }; W.frame(); W.frame(); o.x = 2; },
	'define taken all'( W ) { delete W.m.defines; },
	'own precision': W => set( W.m, 'precision', 'mediump' ),
	'onBeforeCompile'( W ) { W.m.onBeforeCompile = function ( p ) { W.calls ++; p.uniforms.extra = { value: 1 }; p.skinning = 'mine'; p.toneMapping = 77; }; },
	'onBeforeCompile, another'( W ) { W.m.onBeforeCompile = () => { W.calls ++; }; W.frame(); W.frame(); W.m.onBeforeCompile = () => { W.calls += 2; }; },
	'onBeforeCompile, own text'( W ) { let x = 1; const f = () => { W.calls ++; }; f.toString = () => { W.keys ++; return 'k' + ( x >> 2 ); }; W.m.onBeforeCompile = f; W.frame(); x = 9; },
	'customProgramCacheKey'( W ) { let x = 1; W.m.customProgramCacheKey = () => { W.keys ++; return 'k' + x; }; W.frame(); W.frame(); x = 2; },
	'shader text'( W ) { if ( ! W.m.fragmentShader ) return; const old = W.m.fragmentShader; W.m.fragmentShader = old.replace( 'k * u', 'k + u' ); return () => { W.m.fragmentShader = old; }; },
	'shader text, vertex'( W ) { if ( ! W.m.vertexShader ) return; const old = W.m.vertexShader; W.m.vertexShader = old.replace( 'k = 1.', 'k = 2.' ); return () => { W.m.vertexShader = old; }; },
	'type': W => set( W.m, 'type', 'MeshBasicMaterial' ),
	'disposed'( W ) { W.m.dispose(); },
	'the other disposed'( W ) { W.other.dispose(); },
	'other object, same material'( W ) { W.all[ 4 ].material = W.m; },
	'one pass': W => set( W.m, 'forceSinglePass', true ),
	'material hook'( W ) { let n = 0; W.m.onBeforeRender = function () { n ++; this.alphaTest = n % 3 === 0 ? 0.5 : 0; W.scene.fog = n % 4 === 0 ? new T.Fog( 1, 1, 9 ) : null; }; return () => { delete W.m.onBeforeRender; }; },
	'object hook'( W ) { let n = 0; W.all[ 1 ].onBeforeRender = () => { W.m.map = ++ n % 2 ? W.t ||= W.tex() : null; W.r.toneMapping = n % 3 ? 0 : T.ACESFilmicToneMapping; }; return () => { delete W.all[ 1 ].onBeforeRender; }; },
	'nested render'( W ) { let n = 0; const rt = new T.WebGLRenderTarget( 8, 8 ), s2 = new T.Scene(); s2.fog = new T.Fog( 1, 1, 9 ); W.s2 = s2; W.all[ 1 ].onBeforeRender = () => { if ( n ++ > 3 || W.deep ) return; W.deep = true; s2.add( W.all[ 0 ].clone() ); W.r.setRenderTarget( rt ); W.r.render( s2, W.cam ); W.r.setRenderTarget( W.rt ); W.deep = false; }; return () => { delete W.all[ 1 ].onBeforeRender; }; },
	'lost and restored'( W ) { const c = W.r.domElement; c.on.get( 'webglcontextlost' )( { preventDefault() {} } ); c.on.get( 'webglcontextrestored' )( {} ); },
	'compile'( W ) { W.r.compile( W.scene, W.cam ); },
	'pre-multiplied blending'( W ) { const a = set( W.m, 'blending', T.CustomBlending ), b = set( W.m, 'premultipliedAlpha', true ); return () => { a(); b(); }; },
	'transmission'( W ) { if ( ! ( 'transmission' in W.m ) ) return; const a = set( W.m, 'transmission', 0.5 ), b = set( W.m, 'thicknessMap', W.tex( 1 ) ); return () => { a(); b(); }; },
	'transmission, opaque'( W ) { if ( ! ( 'transmission' in W.m ) ) return; const a = set( W.m, 'transmission', 0.5 ), b = set( W.m, 'transparent', false ); return () => { a(); b(); }; },
};
const equirects = new Map();
function equirect( n ) { if ( ! equirects.has( n ) ) { const t = new T.DataTexture( new Uint8Array( n * n * 8 ).fill( 99 ), n * 2, n ); t.mapping = T.EquirectangularReflectionMapping; t.needsUpdate = true; equirects.set( n, t ); } return equirects.get( n ); }
function cube() { const t = new T.CubeTexture( Array.from( { length: 6 }, () => { const f = new T.DataTexture( new Uint8Array( 256 ), 8, 8 ); f.needsUpdate = true; return f; } ) ); t.needsUpdate = true; return t; }

// every field of a material, whatever its name: so one that three adds is tried here from the day it comes
const SKIP = new Set( [ 'uuid', 'name', 'userData', 'uniforms', 'uniformsGroups', 'version', 'blendColor', 'side', 'transparent', 'visible' ] );
function fields( m ) {

	const l = [], own = [ ...new Set( [ ...Object.keys( m ), '_alphaTest', 'alphaTest', 'anisotropy', 'clearcoat', 'iridescence', 'dispersion', 'retroreflectivity', 'sheen', 'transmission' ] ) ];
	for ( const k of own ) {

		if ( SKIP.has( k ) || k[ 0 ] === '_' || k.startsWith( 'is' ) || ! ( k in m ) ) continue;
		const v = m[ k ];
		if ( v === null && /map$/i.test( k ) ) for ( const c of [ 0, 1, 3 ] ) l.push( [ `${k} = texture, channel ${c}`, W => {

			// ( with the strength that its feature needs )
			const base = [ 'anisotropy', 'clearcoat', 'iridescence', 'sheen', 'transmission', 'diffuseRoughness' ].find( b => k !== b && ( k.startsWith( b ) || ( b === 'transmission' && k === 'thicknessMap' ) ) );
			const a = set( W.m, k, W.tex( c ) ), b = base && base in W.m ? set( W.m, base, 0.5 ) : () => {};
			return () => { a(); b(); };

		} ] );
		else if ( typeof v === 'boolean' ) l.push( [ `${k} = ${! v}`, W => set( W.m, k, ! v ) ] );
		else if ( typeof v === 'number' ) for ( const x of [ 0, 0.5, 1, 2 ] ) if ( x !== v ) l.push( [ `${k} = ${x}`, W => set( W.m, k, x ) ] );

	}
	if ( m.extensions ) for ( const k of [ 'clipCullDistance', 'multiDraw' ] ) l.push( [ `extensions.${k}`, W => { W.m.extensions = { [ k ]: true }; } ] );
	return l;

}

if ( what === 'each' ) for ( const name of CLASSES ) {

	for ( const [ edit, f ] of [ ...Object.entries( EDITS ), ...fields( new T[ name ]() ) ] ) {

		const W = world( name ), l = [ W.frame(), W.frame() ];
		let undo = f( W );
		l.push( W.frame(), W.frame() );
		if ( undo ) { undo(); l.push( W.frame(), W.frame() ); undo = f( W ); l.push( W.frame() ); undo(); }
		console.log( name + ' | ' + edit + ' | ' + l.map( process.env.V ? x => '\n' + x : HS ).join( ' ' ) );

	}

} else for ( let seed = + A; seed <= + B; seed ++ ) {

	s = seed * 7919 + 1;
	const name = pick( CLASSES ), W = world( name ), l = [ W.frame() ], list = [ ...Object.entries( EDITS ), ...fields( W.m ), ...fields( W.m ) ], undo = [];
	for ( let i = 0; i < 25; i ++ ) {

		let e = '';
		for ( let k = 1 + I( 2 ); k --; ) if ( undo.length && I( 3 ) === 0 ) { undo.splice( I( undo.length ), 1 )[ 0 ](); e += ' undo'; } else { const [ n, f ] = pick( list ); e += ' ' + n; try { const u = f( W ); if ( u ) undo.push( u ); } catch ( x ) { e += ' threw ' + x.message.slice( 0, 60 ); } }
		l.push( e + ' ' + W.frame() ); if ( I( 2 ) ) l.push( W.frame() );

	}
	while ( undo.length ) undo.pop()();
	console.log( seed + ' | ' + name + ' | ' + l.map( process.env.V ? x => '\n' + x : HS ).join( ' ' ) );

}
console.log( 'MEMO ' + JSON.stringify( memo ) );
