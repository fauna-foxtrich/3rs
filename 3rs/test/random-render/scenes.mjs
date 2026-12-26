// Random scenes, edits and draw hooks through WebGLRenderer on a stand-in for WebGL that records every call. run.mjs plays it on two trees
// and compares. argv: the tree. Environment: A, B the seeds; STEPS frames of each; V=1 a line per frame ( V=N: and all GL calls of
// frame N ); FORCE the submit organ never declines a list; MANY 90 more like meshes; ARRAYS 40 meshes with material arrays, and glass; THROW hooks are frequent and some throw;
// OWN some objects have accessors of their own; NO=hooks,kinds,read leaves those out. The numbers drawn are part of a seed: a new edit goes
// at the end of the switch and changes what every seed plays.
if ( process.env.FORCE ) globalThis.__3RS = { submitDecline: false, alwaysWasm: true };
const T = await import( process.argv[ 2 ] + '/src/Three.js' );
const { makeGL } = await import( '../first-touch/gl.mjs' );
globalThis.self ??= globalThis;
let s = 1; const R = () => ( s = ( s * 1103515245 + 12345 ) % 2147483648 ) / 2147483648, I = n => Math.floor( R() * n ), pick = a => a[ I( a.length ) ];
const A = + process.env.A || 1, B = + process.env.B || 60, V = process.env.V, STEPS = + process.env.STEPS || 40, NO = new Set( ( process.env.NO || '' ).split( ',' ) );
console.warn = () => {}; console.error = ( ...a ) => { errs.push( String( a[ 0 ] ).slice( 0, 90 ) ); }; let errs = [];
const HS = x => { let h = 0; for ( let i = 0; i < x.length; i ++ ) h = ( h * 31 + x.charCodeAt( i ) ) | 0; return h; };
const J = v => JSON.stringify( v, ( k, x ) => typeof x === 'number' && Object.is( x, - 0 ) ? '-0' : ( ArrayBuffer.isView( x ) ? [ ...x ].map( String ) : x ) );
for ( let seed = A; seed <= B; seed ++ ) {
	s = seed * 7919 + 1; errs = [];
	const log = [], canvas = { width: 320, height: 200, clientWidth: 320, clientHeight: 200, style: {}, getContext() { return null; }, addEventListener() {}, removeEventListener() {} };
	const r = new T.WebGLRenderer( { canvas, context: makeGL( log, canvas ) } ); r.shadowMap.enabled = I( 2 ) === 0; r.shadowMap.type = pick( [ T.PCFShadowMap, T.VSMShadowMap, T.BasicShadowMap ] );
	const scene = new T.Scene(), cam = new T.PerspectiveCamera( 50, 1.6, 0.1, 100 ); cam.position.z = 20; if ( I( 2 ) ) scene.add( cam );
	const L = [ new T.DirectionalLight( 0xffffff, 2 ), new T.PointLight( 0xff8800, 30 ), new T.AmbientLight( 0x333333 ) ]; for ( const l of L ) { l.position.set( 3, 9, 6 ); if ( l.shadow ) { l.castShadow = I( 2 ) === 0; l.shadow.mapSize.set( 16, 16 ); } scene.add( l ); }
	const G = [ new T.BoxGeometry(), new T.SphereGeometry( 1, 6, 4 ), new T.PlaneGeometry( 2, 2 ).toNonIndexed(), new T.BoxGeometry( 2, 1, 1 ) ];
	G[ 2 ].setAttribute( 'color', new T.BufferAttribute( new Float32Array( 24 ).fill( 0.5 ), 4 ) );
	const mg = new T.BoxGeometry(); mg.morphAttributes.position = [ mg.attributes.position.clone() ]; G.push( mg );
	const M = [ new T.MeshBasicMaterial(), new T.MeshStandardMaterial(), new T.MeshLambertMaterial( { transparent: true, opacity: 0.5 } ), new T.MeshPhongMaterial( { side: T.DoubleSide } ), new T.MeshStandardMaterial( { transparent: true, side: T.DoubleSide } ), new T.MeshPhysicalMaterial( { transmission: 0.5 } ), new T.ShaderMaterial( { uniforms: { k: { value: 1 } }, vertexShader: 'void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: 'uniform float k;void main(){gl_FragColor=vec4(k);}' } ) ];
	const tex = new T.DataTexture( new Uint8Array( 16 ).fill( 9 ), 2, 2 ); tex.needsUpdate = true;
	const all = [ scene ], hooks = []; let note = [];
	const pos = o => { o.position.set( R() * 16 - 8, R() * 10 - 5, R() * 16 - 12 ); o.rotation.set( R(), R(), 0 ); return o; };
	function own( o ) { // properties with accessors of the object's own, as InstancedMesh2's levels have; there before the first render
		const name = pick( [ 'renderOrder', 'frustumCulled', 'renderOrder', 'visible', 'castShadow' ] ); let v = o[ name ];
		Object.defineProperty( o, name, { get: () => v, set( x ) { v = x; }, configurable: true, enumerable: true } );
	}
	const add = o => { pos( o ); o.castShadow = I( 2 ) === 0; o.receiveShadow = I( 2 ) === 0; ( I( 4 ) ? scene : pick( all ) ).add( o ); if ( process.env.OWN && I( 5 ) === 0 ) own( o ); all.push( o ); return o; };
	function make() {
		const g = pick( G ), m = pick( M );
		switch ( NO.has( 'kinds' ) ? 9 : I( 14 ) ) {
			case 0: { const o = new T.InstancedMesh( g, m, 4 ); for ( let i = 0; i < 4; i ++ ) o.setMatrixAt( i, new T.Matrix4().makeTranslation( i, 0, 0 ) ); if ( I( 2 ) ) o.setColorAt( 1, new T.Color( 1, 0, 0 ) ); return add( o ); }
			case 1: return add( new T.Group() );
			case 2: return add( new T.Points( g, new T.PointsMaterial( { size: 2 } ) ) );
			case 3: return add( new T.LineSegments( g, new T.LineBasicMaterial() ) );
			case 4: return add( new T.Sprite( new T.SpriteMaterial( { color: 0xff } ) ) );
			case 5: { const o = new T.LOD(); o.addLevel( new T.Mesh( g, m ), 0 ); o.addLevel( new T.Mesh( G[ 0 ], M[ 0 ] ), 18 ); return add( o ); }
			case 6: { const o = new T.BatchedMesh( 6, 200, 300, new T.MeshBasicMaterial() ); const id = o.addGeometry( G[ 0 ].clone().deleteAttribute( 'uv' ) ); for ( let i = 0; i < 4; i ++ ) o.setMatrixAt( o.addInstance( id ), new T.Matrix4().makeTranslation( i * 4, 0, 0 ) ); return add( o ); }
			case 7: { const bg = new T.BoxGeometry(); bg.addGroup( 0, 12, 0 ); return add( new T.Mesh( bg, [ m, pick( M ), pick( M ), pick( M ), pick( M ), pick( M ) ] ) ); }
			case 8: { const n = g.attributes.position.count, sg = g.clone(); sg.setAttribute( 'skinIndex', new T.Uint16BufferAttribute( new Uint16Array( n * 4 ), 4 ) ); sg.setAttribute( 'skinWeight', new T.Float32BufferAttribute( new Float32Array( n * 4 ).fill( 0.25 ), 4 ) ); const b = new T.Bone(), o = new T.SkinnedMesh( sg, pick( [ M[ 0 ], M[ 1 ] ] ) ); o.add( b ); o.bind( new T.Skeleton( [ b ] ) ); all.push( b ); return add( o ); }
			default: { const o = add( new T.Mesh( g, m ) ); if ( ! I( 3 ) ) for ( let i = 0; i < 6; i ++ ) add( new T.Mesh( g, m ) ); return o; }
		}
	}
	for ( let i = 0; i < 12; i ++ ) make();
	if ( process.env.MANY ) for ( let i = 0; i < 90; i ++ ) { const o = add( new T.Mesh( G[ I( 2 ) ], M[ I( 8 ) ? 0 : 1 + I( 4 ) ] ) ); o.position.multiplyScalar( 0.6 ); }
	if ( process.env.ARRAYS ) { // most meshes have a material array and groups, and glass is common
		const glass = new T.MeshPhongMaterial( { transparent: true, opacity: 0.4, side: T.DoubleSide } ), few = Array.from( { length: 5 }, () => { const g = pick( G ).clone(); g.clearGroups(); const n = g.index ? g.index.count : g.attributes.position.count; for ( let i = 0; i < 6; i ++ ) g.addGroup( 3 * I( n / 3 ), I( 9 ) ? 3 * I( n / 3 ) : pick( [ Infinity, 0, 4.5 ] ), I( 3 ) ); return g; } );
		for ( let i = 0; i < 40; i ++ ) { const l = Array.from( { length: 6 }, () => I( 5 ) ? M[ I( 2 ) ] : I( 2 ) ? glass : pick( M ) ), o = add( new T.Mesh( few[ I( 5 ) ], l ) ); o.position.multiplyScalar( 0.6 ); if ( I( 9 ) === 0 ) o.scale.x = - 1; }
	}
	const rt = new T.WebGLRenderTarget( 32, 32 );
	let th = 0, depth = 0, cur = cam, who = 0;
	const arr = new T.ArrayCamera( [ cam.clone(), cam.clone() ] ); arr.cameras.forEach( ( q, i ) => { q.viewport = new T.Vector4( i * 160, 0, 160, 200 ); q.position.x = i; q.updateMatrixWorld(); } ); arr.position.copy( cam.position ); arr.updateMatrixWorld();
	const canvas2 = { ...canvas }, r2 = new T.WebGLRenderer( { canvas: canvas2, context: makeGL( log, canvas2 ) } );
	function edit( inHook ) {
		const o = pick( all ), m = o.material && ! Array.isArray( o.material ) ? o.material : pick( M ), g = o.geometry || pick( G ), k = I( 67 );
		note.push( ( inHook ? 'h' : 'e' ) + k );
		switch ( k ) {
			case 0: pos( o ); break; case 1: o.visible = I( 2 ) === 0; if ( o === scene ) o.visible = true; break;
			case 2: o.renderOrder = I( 3 ); break; case 3: o.layers.set( I( 3 ) ? 0 : 1 ); break; case 4: if ( o.isMesh && ! o.isBatchedMesh ) o.material = pick( M ); break;
			case 5: if ( o.isMesh && ! o.isBatchedMesh && ! o.isSkinnedMesh && ! Array.isArray( o.material ) ) { o.geometry = pick( G ); o.updateMorphTargets(); } break;
			case 6: if ( m.color ) m.color.set( I( 0xffffff ) ); break; case 7: m.opacity = R(); break; case 8: m.transparent = ! m.transparent; m.needsUpdate = I( 2 ) === 0; break;
			case 9: m.side = I( 3 ); if ( I( 2 ) ) m.needsUpdate = true; break; case 10: m.map = I( 2 ) ? tex : null; m.needsUpdate = true; break; case 11: m.visible = I( 4 ) > 0; break;
			case 12: g.attributes.position.array[ I( 12 ) ] += R(); g.attributes.position.needsUpdate = true; break; case 13: g.setDrawRange( I( 4 ) * 3, I( 3 ) ? Infinity : 6 ); break;
			case 14: g.computeBoundingSphere(); break; case 15: g.boundingSphere = I( 2 ) ? null : new T.Sphere( new T.Vector3( 50, 0, 0 ), 1 ); break;
			case 16: g.setAttribute( 'position', g.attributes.position.clone() ); break; case 17: if ( g.index && ! g.groups.length ) { g.setIndex( g.index.clone() ); } break;
			case 18: if ( I( 3 ) === 0 ) g.dispose(); break; case 19: if ( I( 3 ) === 0 ) m.dispose(); break;
			case 20: o.matrixAutoUpdate = ! o.matrixAutoUpdate; break; case 21: o.matrix.makeTranslation( R(), R(), R() ); o.matrixWorldNeedsUpdate = I( 2 ) === 0; break;
			case 22: o.matrixWorld.elements[ 12 ] = R() * 3; break; case 23: o.matrixWorldAutoUpdate = I( 3 ) > 0; break; case 24: o.frustumCulled = I( 2 ) === 0; break;
			case 25: if ( o !== scene && o !== cam ) { o.removeFromParent(); } break; case 26: { const p = pick( all ); let q = p; while ( q && q !== o ) q = q.parent; if ( ! q && o !== scene ) p.add( o ); break; }
			case 27: if ( all.length < 60 ) make(); break; case 28: if ( o.isInstancedMesh ) { o.count = 1 + I( 4 ); o.instanceMatrix.array[ 12 ] = R(); o.instanceMatrix.needsUpdate = true; if ( I( 2 ) ) o.setColorAt( 0, new T.Color( R(), 0, 0 ) ), o.instanceColor.needsUpdate = true; } break;
			case 29: if ( o.isBatchedMesh ) { o.setMatrixAt( I( 4 ), new T.Matrix4().makeTranslation( R() * 9, 0, 0 ) ); o.setVisibleAt( I( 4 ), I( 2 ) === 0 ); o.sortObjects = I( 2 ) === 0; } break;
			case 30: if ( o.morphTargetInfluences ) o.morphTargetInfluences[ 0 ] = R(); break; case 31: m.wireframe = ! m.wireframe; break; case 32: m.depthWrite = ! m.depthWrite; break;
			case 33: m.uniforms ? ( m.uniforms.k.value = R(), m.uniformsNeedUpdate = I( 2 ) === 0 ) : ( m.roughness = R() ); break;
			case 34: o.castShadow = ! o.castShadow; o.receiveShadow = ! o.receiveShadow; break; case 35: L[ 0 ].castShadow = ! L[ 0 ].castShadow; break; case 36: pos( pick( L ) ); pick( L ).visible = I( 4 ) > 0; break;
			case 37: scene.overrideMaterial = I( 3 ) ? null : pick( M ); break; case 38: scene.fog = I( 2 ) ? new T.Fog( 0xff, 1, 50 ) : null; break; case 39: cam.position.x = R() * 4; if ( cam.parent === null ) cam.updateMatrixWorld(); cam.layers.mask = I( 2 ) ? 1 : 3; break;
			case 40: r.sortObjects = I( 4 ) > 0; break; case 41: r.shadowMap.autoUpdate = I( 3 ) > 0; r.shadowMap.needsUpdate = I( 2 ) === 0; break;
			case 42: o.customDepthMaterial = I( 2 ) ? undefined : new T.MeshDepthMaterial(); break; case 43: m.clippingPlanes = I( 2 ) ? null : [ new T.Plane( new T.Vector3( 1, 0, 0 ), R() ) ]; r.localClippingEnabled = I( 2 ) === 0; break;
			case 44: M[ 6 ].uniforms.k.value = R(); M[ 6 ].uniformsNeedUpdate = true; break; case 45: { let n = 6; m.onBeforeRender = I( 3 ) ? function () { if ( n -- > 0 ) { if ( this.uniforms ) { this.uniforms.k.value = R(); this.uniformsNeedUpdate = true; } else if ( this.color ) { this.color.setRGB( R(), 0, 1 ); } } } : T.Material.prototype.onBeforeRender; break; }
			case 46: if ( I( 2 ) ) { o.updateMatrixWorld = function ( f ) { this.position.y += 0.01; T.Object3D.prototype.updateMatrixWorld.call( this, f ); }; } else delete o.updateMatrixWorld; break;
			case 47: scene.background = I( 2 ) ? new T.Color( I( 0xffffff ) ) : null; break; case 48: cur = I( 3 ) ? cam : arr; break; case 49: who = I( 2 ); break;
			case 50: if ( o.isInstancedMesh && o.geometry === mg ) { const q = new T.Mesh( mg, M[ 0 ] ); q.morphTargetInfluences[ 0 ] = R(); o.setMorphAt( I( 4 ), q ); o.morphTexture.needsUpdate = true; } break;
			case 51: tex.image.data[ 3 ] = I( 200 ); tex.needsUpdate = true; break; case 52: if ( o !== scene ) { const q = o.children.slice(); if ( q.length ) o.remove( ...q ); } break;
			case 53: if ( o.isMesh && ! o.isSkinnedMesh && ! o.isBatchedMesh && ! o.isInstancedMesh ) { const q = o.clone(); scene.add( q ); all.push( q ); q.position.x += 1; } break;
			case 54: if ( o.skeleton ) { o.skeleton.bones[ 0 ].position.x = R(); } break; case 55: r.compile( scene, cam ); break;
			case 56: if ( g.index ) { g.index.array[ I( 6 ) ] = I( 8 ); g.index.needsUpdate = true; } break; case 57: for ( const n in g.attributes ) { const a = g.attributes[ n ]; if ( ! a.isInterleavedBufferAttribute ) { a.array[ I( 9 ) ] = R(); a.addUpdateRange( 0, 9 ); a.needsUpdate = true; } } break; case 58: if ( Array.isArray( o.material ) ) { if ( I( 2 ) ) o.material[ I( 6 ) ] = pick( M ); else o.geometry.groups[ I( 6 ) ].materialIndex = I( 6 ); } else if ( I( 2 ) ) g.clearGroups(); else g.addGroup( 0, 12, 0 ); break;
			// r188: a LOD in transition, half floats, an index shorter than its groups, vertices through the user's getVertexAttribute, relative morphs, ...
			case 59: { const l = pick( all.filter( q => q.isLOD ) ); if ( l ) { l.transition = I( 4 ) > 0; const v = l.levels[ 1 ]; v.hysteresis = pick( [ 0, 0.3, 0.8, 1.2 ] ); v.distance = cam.position.distanceTo( l.position ) * ( 0.8 + R() ); } break; }
			case 60: { const n = pick( Object.keys( g.attributes ) ), a = g.attributes[ n ]; if ( n !== 'skinIndex' && a.array instanceof Float32Array ) g.setAttribute( n, new T.Float16BufferAttribute( Array.from( a.array ), a.itemSize ) ); break; }
			case 61: if ( g.index && g.index.count > 12 ) { if ( I( 2 ) ) g.addGroup( 6, 999, 0 ); g.setIndex( Array.from( g.index.array.slice( 0, g.index.count - 1 - I( 6 ) ) ) ); } break;
			case 62: if ( o.isMesh && I( 2 ) ) o.getVertexAttribute = function ( n, i, t ) { T.Mesh.prototype.getVertexAttribute.call( this, n, i, t ); t.y += 0.3; return t; }; else delete o.getVertexAttribute; break;
			case 63: { const v = pick( [ true, false, undefined ] ); if ( I( 2 ) ) o.updateWorldMatrix = function ( u, d, f ) { T.Object3D.prototype.updateWorldMatrix.call( this, u, d, f ); return v; }; else delete o.updateWorldMatrix; break; }
			case 64: mg.morphTargetsRelative = ! mg.morphTargetsRelative; mg.boundingSphere = null; break; case 65: r.setPixelRatio( pick( [ 1, 1, 1.25, 1.5 ] ) ); r.setViewport( R(), R(), 300 + R(), 180 ); break;
			case 66: if ( o.skeleton ) { const b = new T.Bone(); for ( const n of [ 'matrixWorld', 'matrix' ] ) if ( I( 2 ) ) Object.defineProperty( b, n, { value: new T.Matrix4().makeTranslation( R(), 0, 0 ), writable: true, enumerable: true, configurable: true } ); if ( I( 2 ) ) o.add( b ); o.skeleton.bones[ 0 ] = b; } break;
		}
	}
	function hook() {
		const o = pick( all ), name = pick( [ 'onBeforeRender', 'onAfterRender', 'onBeforeShadow' ] );
		let left = 3; const nest = I( 6 ) === 0;
		o[ name ] = I( 4 ) === 0 ? T.Object3D.prototype[ name ] : function () { if ( left -- > 0 ) { if ( nest && depth === 0 && name !== 'onBeforeShadow' ) { depth ++; try { const t = r.getRenderTarget(); r.setRenderTarget( rt ); r.render( scene, cam ); r.setRenderTarget( t ); } finally { depth --; } } else edit( true ); if ( process.env.THROW && ++ th % 5 === 0 ) throw new Error( 'user' ); } };
	}
	const out = [];
	for ( let k = 0; k < STEPS; k ++ ) {
		note = []; let e = '';
		for ( let i = I( 4 ); i --; ) edit( false ); if ( ! NO.has( 'hooks' ) && I( process.env.THROW ? 2 : 6 ) === 0 ) hook();
		let extra = ''; scene.traverse( o => { if ( o.geometry && o.geometry.morphAttributes.position && ! o.morphTargetInfluences ) o.updateMorphTargets(); } );
		if ( ! NO.has( 'read' ) && I( 3 ) === 0 ) try { const o = pick( all ); switch ( I( 5 ) ) {
			case 0: { const ray = new T.Raycaster(); ray.setFromCamera( new T.Vector2( R() - 0.5, R() - 0.5 ), cam ); extra = ray.intersectObject( scene ).map( h => [ all.indexOf( h.object ), h.distance, h.faceIndex, h.instanceId, h.batchId, h.uv, h.normal ] ); break; }
			case 1: extra = o.matrixWorld.elements.slice(); break; case 2: extra = o.getWorldPosition( new T.Vector3() ); break;
			case 3: extra = new T.Box3().setFromObject( o ); break; case 4: scene.updateMatrixWorld( I( 2 ) === 0 ); extra = [ o.matrix.elements, o.modelViewMatrix.elements, o.normalMatrix.elements ]; break;
		} } catch ( x ) { extra = 'E ' + x.message; }
		log.length = 0; errs = [];
		try { if ( I( 8 ) === 0 ) { r.setRenderTarget( rt ); r.render( scene, cam ); r.setRenderTarget( null ); } else { ( who ? r2 : r ).render( scene, cur ); if ( I( 9 ) === 0 ) ( who ? r : r2 ).render( scene, cur ); } } catch ( x ) { e = 'E ' + x.message.slice( 0, 90 ); r.setRenderTarget( null ); }
		const calls = log.slice();
		out.push( note.join( ' ' ) + J( extra ) + ' | ' + calls.length + ' ' + HS( J( calls ) ) + ' ' + e + ' ' + J( [ all.filter( q => q.isLOD ).map( q => q.getTransitionProgress() ), r.info.render.calls, r.info.render.triangles, r.info.memory, errs ] ) + ( + V === k + 1 ? '\n' + calls.map( J ).join( '\n' ) : '' ) );
		if ( e && process.env.STOP ) break;
		if ( /call stack/.test( extra + e + errs ) ) break; // an object below itself: how far that got depends on the size of the stack, in r187 too
	}
	if ( V ) out.forEach( ( l, i ) => console.log( seed + '.' + ( i + 1 ), l ) ); else console.log( seed, HS( out.join() ) );
}
