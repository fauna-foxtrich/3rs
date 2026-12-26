// Scenes for the whole-frame bench. Derived from 3rs/gate/pages/scenes.js (same construction, same seeded PRNG,
// so static/moving/multi match the gate and the baseline bench), with: an optional shadow-casting sun on any
// scene, steady-state mutation for `mixed` (the gate's version is for 6-frame traces and drifts off), a static
// variant of `unique`, and one real three.js example (webgl_animation_keyframes: Littlest Tokyo glTF + Draco,
// AnimationMixer, Sky PMREM environment, ACES tone mapping, antialias).
// survey2 copy (2026-12-23): outside timers removed; examples skin / inst / bloom added; s.render() draws a frame.
// build( THREE, kind, N, opts ) -> Promise<{ scene, camera, renderer, canvas, mutate( f ) | null, objects, dispose }>

export const W = 1280, H = 720;

export async function build( THREE, kind, N, opts = {} ) {

	let seed = 12345;
	const rnd = () => ( seed = ( seed * 1664525 + 1013904223 ) >>> 0 ) / 4294967296;

	const canvas = document.createElement( 'canvas' );
	canvas.style.cssText = `position:absolute;left:0;top:0;width:${W}px;height:${H}px;z-index:0`;
	document.body.appendChild( canvas );
	const renderer = new THREE.WebGLRenderer( { canvas, antialias: [ 'gltf', 'skin', 'inst', 'instpose', 'bloom' ].includes( kind ), powerPreference: 'high-performance' } );
	renderer.setPixelRatio( 1 );
	renderer.setSize( W, H, false );

	const scene = new THREE.Scene();
	scene.background = new THREE.Color( 0x202428 );
	const camera = new THREE.PerspectiveCamera( 50, W / H, 1, 20000 );
	const sharedGeo = new THREE.BoxGeometry( 1, 1, 1 );
	const sharedMat = new THREE.MeshStandardMaterial( { color: 0x88aacc, roughness: 0.6, metalness: 0.1 } );
	const meshes = [];
	let mutate = null, draw0 = null;
	const addon = p => import( opts.prefix + 'examples/jsm/' + p );
	const shadow = opts.shadow === true;

	const baseLights = ( ext ) => {

		scene.add( new THREE.AmbientLight( 0xffffff, 0.4 ) );
		const d = new THREE.DirectionalLight( 0xffffff, 2 );
		d.position.set( 1, 2, 3 );
		if ( shadow ) {

			// the shadowed light: a 2048 map covering the whole grid, every mesh casts and receives
			d.position.set( ext * 0.3, ext * 0.4, ext * 1.5 );
			d.castShadow = true;
			d.shadow.mapSize.set( 2048, 2048 );
			const sc = d.shadow.camera; sc.left = sc.bottom = - ext * 1.1; sc.right = sc.top = ext * 1.1; sc.near = 1; sc.far = ext * 4;
			renderer.shadowMap.enabled = true;
			const floor = new THREE.Mesh( new THREE.PlaneGeometry( ext * 2.4, ext * 2.4 ), new THREE.MeshStandardMaterial( { color: 0x666666 } ) );
			floor.position.z = - 2; floor.receiveShadow = true; scene.add( floor );

		}

		scene.add( d );

	};

	const caster = m => { if ( shadow ) { m.castShadow = true; m.receiveShadow = true; } };
	const gridPos = ( i, side, spacing, out ) => out.set( ( ( i % side ) - ( side - 1 ) / 2 ) * spacing, ( Math.floor( i / side ) - ( side - 1 ) / 2 ) * spacing, 0 );
	const fitCamera = ( side, spacing ) => {

		const half = side * spacing / 2 + 2;
		camera.position.set( 0, 0, half / Math.tan( THREE.MathUtils.degToRad( 25 ) ) * 1.05 );
		camera.lookAt( 0, 0, 0 );

	};

	if ( kind === 'static' || kind === 'moving' ) {

		// N meshes, one geometry, one material, all in view; in `moving`, 10% of them move every frame
		const side = Math.ceil( Math.sqrt( N ) );
		baseLights( side );
		for ( let i = 0; i < N; i ++ ) {

			const m = new THREE.Mesh( sharedGeo, sharedMat );
			gridPos( i, side, 2, m.position );
			m.rotation.set( rnd(), rnd(), rnd() );
			caster( m );
			scene.add( m ); meshes.push( m );

		}

		fitCamera( side, 2 );
		if ( kind === 'moving' ) {

			const movers = meshes.filter( ( _, i ) => i % 10 === 0 );
			mutate = f => { for ( let i = 0; i < movers.length; i ++ ) { const m = movers[ i ]; m.position.z = Math.sin( f * 0.05 + i ) * 2; m.rotation.x += 0.01; } };

		}

	} else if ( kind === 'unique' || kind === 'unique-moving' ) {

		// every mesh its own geometry and its own material: no two draws share a program state;
		// in unique-moving, one mesh in 7 turns every frame
		const side = Math.ceil( Math.sqrt( N ) );
		baseLights( side );
		for ( let i = 0; i < N; i ++ ) {

			const g = i % 2 ? new THREE.BoxGeometry( 0.5 + rnd(), 0.5 + rnd(), 0.5 + rnd() ) : new THREE.SphereGeometry( 0.4 + rnd() * 0.4, 6 + ( i % 5 ), 4 + ( i % 3 ) );
			const mat = i % 3 ? new THREE.MeshStandardMaterial( { color: new THREE.Color( rnd(), rnd(), rnd() ), roughness: rnd() } ) : new THREE.MeshLambertMaterial( { color: new THREE.Color( rnd(), rnd(), rnd() ) } );
			const m = new THREE.Mesh( g, mat );
			gridPos( i, side, 2, m.position ); m.rotation.set( rnd(), rnd(), rnd() );
			caster( m );
			scene.add( m ); meshes.push( m );

		}

		fitCamera( side, 2 );
		if ( kind === 'unique-moving' ) mutate = f => { for ( let i = f % 7; i < meshes.length; i += 7 ) meshes[ i ].rotation.y += 0.1; };

	} else if ( kind === 'multi' ) {

		// the gate's multi: 50 materials x 50 geometries, 4 point lights and a shadow-casting sun
		scene.add( new THREE.AmbientLight( 0xffffff, 0.2 ) );
		const side = Math.ceil( Math.sqrt( N ) ), ext = side;
		for ( let i = 0; i < 4; i ++ ) {

			const p = new THREE.PointLight( [ 0xff8866, 0x66ff88, 0x6688ff, 0xffff88 ][ i ], 4000, 0, 1.2 );
			p.position.set( ( i % 2 ? 1 : - 1 ) * ext * 0.5, ( i < 2 ? 1 : - 1 ) * ext * 0.5, 40 );
			scene.add( p );

		}

		const sun = new THREE.DirectionalLight( 0xffffff, 2 );
		sun.position.set( ext * 0.3, ext * 0.4, ext * 1.5 );
		sun.castShadow = true;
		sun.shadow.mapSize.set( 2048, 2048 );
		const sc = sun.shadow.camera; sc.left = sc.bottom = - ext * 1.1; sc.right = sc.top = ext * 1.1; sc.near = 1; sc.far = ext * 4;
		scene.add( sun );
		renderer.shadowMap.enabled = true;
		const geos = [], mats = [];
		for ( let i = 0; i < 50; i ++ ) {

			const t = i % 5, s = 0.4 + ( i % 7 ) * 0.05;
			geos.push( t === 0 ? new THREE.BoxGeometry( s * 2, s * 2, s * 2 ) : t === 1 ? new THREE.SphereGeometry( s, 8 + ( i % 4 ), 6 ) : t === 2 ? new THREE.CylinderGeometry( s, s, s * 2, 8 + ( i % 4 ) )
				: t === 3 ? new THREE.ConeGeometry( s, s * 2, 8 + ( i % 4 ) ) : new THREE.TorusGeometry( s, s * 0.35, 6, 10 + ( i % 4 ) ) );
			mats.push( new THREE.MeshStandardMaterial( { color: new THREE.Color().setHSL( i / 50, 0.6, 0.55 ), roughness: 0.2 + ( i % 5 ) * 0.15, metalness: ( i % 3 ) * 0.3 } ) );

		}

		const floor = new THREE.Mesh( new THREE.PlaneGeometry( ext * 2.4, ext * 2.4 ), new THREE.MeshStandardMaterial( { color: 0x666666 } ) );
		floor.position.z = - 2; floor.receiveShadow = true; scene.add( floor );
		for ( let i = 0; i < N; i ++ ) {

			const m = new THREE.Mesh( geos[ Math.floor( rnd() * 50 ) ], mats[ Math.floor( rnd() * 50 ) ] );
			gridPos( i, side, 2, m.position );
			m.rotation.set( rnd(), rnd(), rnd() );
			m.castShadow = true; m.receiveShadow = true;
			scene.add( m ); meshes.push( m );

		}

		fitCamera( side, 2 );

	} else if ( kind === 'mixed' ) {

		// sprites, lines, points, multi-material meshes, LODs, plain meshes and an instanced mesh in one list;
		// the camera dollies in and out (steady state), so LOD levels and the sort keep changing
		const side = Math.ceil( Math.sqrt( N ) );
		baseLights( side );
		const spriteMat = new THREE.SpriteMaterial( { color: 0xffcc88 } );
		const lineMat = new THREE.LineBasicMaterial( { color: 0x88ffcc } ), pointMat = new THREE.PointsMaterial( { color: 0xcc88ff, size: 3, sizeAttenuation: false } );
		const multiMat = [ sharedMat, new THREE.MeshLambertMaterial( { color: 0xff4444 } ), new THREE.MeshBasicMaterial( { color: 0x44ff44 } ) ];
		const lineGeo = new THREE.BufferGeometry().setFromPoints( [ new THREE.Vector3( - 0.5, 0, 0 ), new THREE.Vector3( 0, 0.5, 0 ), new THREE.Vector3( 0.5, 0, 0 ) ] );
		const pointGeo = new THREE.BufferGeometry().setAttribute( 'position', new THREE.Float32BufferAttribute( Array.from( { length: 30 }, () => rnd() - 0.5 ), 3 ) );
		const lodGeos = [ new THREE.SphereGeometry( 0.5, 16, 12 ), new THREE.SphereGeometry( 0.5, 8, 6 ), new THREE.SphereGeometry( 0.5, 4, 3 ) ];
		for ( let i = 0; i < N; i ++ ) {

			const k = i % 8;
			let o;
			if ( k === 0 ) o = new THREE.Sprite( spriteMat );
			else if ( k === 1 ) o = new ( [ THREE.Line, THREE.LineSegments, THREE.LineLoop ][ i % 3 ] )( lineGeo, lineMat );
			else if ( k === 2 ) o = new THREE.Points( pointGeo, pointMat );
			else if ( k === 3 ) o = new THREE.Mesh( sharedGeo, multiMat );
			else if ( k === 4 ) { o = new THREE.LOD(); lodGeos.forEach( ( g, l ) => o.addLevel( new THREE.Mesh( g, sharedMat ), l * side * 0.6 ) ); }
			else o = new THREE.Mesh( sharedGeo, k === 5 ? multiMat[ 1 ] : sharedMat );
			gridPos( i, side, 2, o.position ); o.rotation.set( rnd(), rnd(), rnd() );
			scene.add( o ); meshes.push( o );

		}

		const inst = new THREE.InstancedMesh( sharedGeo, multiMat[ 1 ], 1024 );
		const m4 = new THREE.Matrix4();
		for ( let i = 0; i < 1024; i ++ ) inst.setMatrixAt( i, m4.makeTranslation( ( rnd() - 0.5 ) * side * 2, ( rnd() - 0.5 ) * side * 2, - 3 ) );
		scene.add( inst );
		fitCamera( side, 2 );
		const z0 = camera.position.z;
		mutate = f => {

			camera.position.z = z0 * ( 0.75 + 0.35 * Math.sin( f * 0.02 ) );
			camera.position.x = Math.sin( f * 0.013 ) * side * 0.2;
			camera.lookAt( 0, 0, 0 );
			const j = f % 1024;
			inst.setMatrixAt( j, m4.makeTranslation( Math.sin( f ) * side, Math.cos( f ) * side, - 3 ) );
			inst.instanceMatrix.needsUpdate = true;

		};

	} else if ( kind === 'glass' || kind === 'groups' || kind === 'groups-shared' ) {

		// ( 3rs/bench/submit/scenes.js ) A building as a viewer builds it (Online3DViewer with an IFC file): each object its own small geometry, 20 materials.
		// glass: every tenth object is a window, its material transparent and DoubleSide, which three draws twice and asks for
		// the program anew each time. groups: every mesh has an array of materials ( new Mesh( geometry, [ material ] ) ), every
		// fourth two of them; groups-shared: the same on 20 geometries. The camera goes round.
		const side = Math.ceil( Math.sqrt( N ) );
		baseLights( side );
		const mats = Array.from( { length: 20 }, () => new THREE.MeshPhongMaterial( { color: new THREE.Color( rnd(), rnd(), rnd() ), side: THREE.DoubleSide } ) );
		const panes = [ 0.3, 0.5, 0.7 ].map( opacity => new THREE.MeshPhongMaterial( { color: 0x88ccff, opacity, transparent: true, side: THREE.DoubleSide } ) );
		const few = [];
		for ( let i = 0; i < N; i ++ ) {

			const old = kind === 'groups-shared' && few.length === 20 ? few[ i % 20 ] : null;
			const g = old || new THREE.BoxGeometry( 0.5 + rnd(), 0.5 + rnd(), 0.5 + rnd() );
			let mat = mats[ Math.floor( rnd() * 20 ) ];
			if ( old === null && few.length < 20 ) few.push( g );
			g.clearGroups();
			if ( kind === 'glass' ) { if ( i % 10 === 0 ) mat = panes[ i / 10 % 3 ]; } else if ( i % 4 === 0 ) { g.addGroup( 0, 18, 0 ); g.addGroup( 18, 18, 1 ); mat = [ mat, mats[ i / 4 % 20 ] ]; } else { g.addGroup( 0, 36, 0 ); mat = [ mat ]; }
			const m = new THREE.Mesh( g, mat );
			gridPos( i, side, 2, m.position ); m.rotation.set( rnd(), rnd(), rnd() );
			caster( m );
			scene.add( m ); meshes.push( m );

		}

		fitCamera( side, 2 );
		const z0 = camera.position.z;
		mutate = f => { camera.position.set( Math.sin( f * 0.01 ) * z0 * 0.4, 0, z0 ); camera.lookAt( 0, 0, 0 ); };

	} else if ( kind === 'gltf' ) {

		// three's webgl_animation_keyframes, minus OrbitControls and Stats; fixed 1/60 s animation step
		const { GLTFLoader, DRACOLoader, Sky } = opts.addons;
		renderer.toneMapping = THREE.ACESFilmicToneMapping;
		const sky = new Sky();
		sky.scale.setScalar( 10000 );
		scene.add( sky );
		const u = sky.material.uniforms;
		u[ 'turbidity' ].value = 0; u[ 'rayleigh' ].value = 3; u[ 'mieDirectionalG' ].value = 0.7;
		if ( u[ 'cloudElevation' ] ) u[ 'cloudElevation' ].value = 1;
		u[ 'sunPosition' ].value.set( - 0.8, 0.19, 0.56 );
		const pmrem = new THREE.PMREMGenerator( renderer );
		scene.environment = pmrem.fromScene( sky ).texture;
		scene.background = null;
		camera.fov = 40; camera.near = 1; camera.far = 100; camera.updateProjectionMatrix();
		camera.position.set( 5, 2, 8 );
		camera.lookAt( 0, 0.7, 0 );
		const draco = new DRACOLoader();
		draco.setDecoderPath( opts.prefix + 'examples/jsm/libs/draco/gltf/' );
		const loader = new GLTFLoader();
		loader.setDRACOLoader( draco );
		const gltf = await loader.loadAsync( opts.prefix + 'examples/models/gltf/LittlestTokyo.glb' );
		draco.dispose();
		const model = gltf.scene;
		model.position.set( 1, 1, 0 );
		model.scale.set( 0.01, 0.01, 0.01 );
		scene.add( model );
		model.traverse( o => meshes.push( o ) );
		const mixer = new THREE.AnimationMixer( model );
		mixer.clipAction( gltf.animations[ 0 ] ).play();
		mutate = () => mixer.update( 1 / 60 );

	} else if ( kind === 'skin' ) {

		// three's webgl_animation_skinning_blending (Soldier.glb, hemi + shadowed sun, ground), N soldiers cloned
		// with SkeletonUtils, each with its own mixer playing idle / walk / run at fixed weights; fixed 1/60 s step
		const { GLTFLoader } = await addon( 'loaders/GLTFLoader.js' );
		const SkeletonUtils = await addon( 'utils/SkeletonUtils.js' );
		scene.background = new THREE.Color( 0xa0a0a0 );
		scene.fog = new THREE.Fog( 0xa0a0a0, 10, 50 );
		const hemi = new THREE.HemisphereLight( 0xffffff, 0x8d8d8d, 3 ); hemi.position.set( 0, 20, 0 ); scene.add( hemi );
		const dl = new THREE.DirectionalLight( 0xffffff, 3 ); dl.position.set( - 3, 10, - 10 ); dl.castShadow = true;
		const side = Math.ceil( Math.sqrt( N ) );
		const e = Math.max( 2, side * 0.8 );
		Object.assign( dl.shadow.camera, { top: e, bottom: - e, left: - e, right: e, near: 0.1, far: 40 + e } );
		scene.add( dl );
		const ground = new THREE.Mesh( new THREE.PlaneGeometry( 100, 100 ), new THREE.MeshPhongMaterial( { color: 0xcbcbcb, depthWrite: false } ) );
		ground.rotation.x = - Math.PI / 2; ground.receiveShadow = true; scene.add( ground );
		renderer.shadowMap.enabled = true;
		const gltf = await new GLTFLoader().loadAsync( opts.prefix + 'examples/models/gltf/Soldier.glb' );
		const mixers = [];
		for ( let i = 0; i < N; i ++ ) {

			const model = i === 0 ? gltf.scene : SkeletonUtils.clone( gltf.scene );
			model.position.set( ( ( i % side ) - ( side - 1 ) / 2 ) * 1.2, 0, ( Math.floor( i / side ) - ( side - 1 ) / 2 ) * 1.2 );
			model.traverse( o => { if ( o.isMesh ) o.castShadow = true; meshes.push( o ); } );
			scene.add( model );
			const mx = new THREE.AnimationMixer( model );
			const w = [ [ 0, 1 ], [ 3, 0.6 ], [ 1, 0.4 ] ];
			for ( const [ c, wt ] of w ) { const a = mx.clipAction( gltf.animations[ c ] ); a.setEffectiveWeight( wt ); a.time = ( i * 0.37 ) % 1; a.play(); }
			mixers.push( mx );

		}

		camera.fov = 45; camera.near = 1; camera.far = 100; camera.updateProjectionMatrix();
		camera.position.set( 1, 2 + side * 0.4, - 5 - side * 1.1 ); camera.lookAt( 0, 1, 0 );
		mutate = () => { for ( let i = 0; i < mixers.length; i ++ ) mixers[ i ].update( 1 / 60 ); };

	} else if ( kind === 'lod' ) {

		// N LODs of three levels, the camera moving in and out over them, so that levels change in every frame
		const side = Math.ceil( Math.sqrt( N ) );
		baseLights( side );
		const geos = [ new THREE.SphereGeometry( 0.5, 16, 12 ), new THREE.SphereGeometry( 0.5, 8, 6 ), new THREE.SphereGeometry( 0.5, 4, 3 ) ];
		for ( let i = 0; i < N; i ++ ) {

			const o = new THREE.LOD(); geos.forEach( ( g, l ) => o.addLevel( new THREE.Mesh( g, sharedMat ), l * side * 0.6 ) );
			gridPos( i, side, 2, o.position ); scene.add( o ); meshes.push( o );

		}

		fitCamera( side, 2 );
		const z0 = camera.position.z;
		mutate = f => { camera.position.z = z0 * ( 0.75 + 0.35 * Math.sin( f * 0.02 ) ); camera.position.x = Math.sin( f * 0.013 ) * side * 0.2; camera.lookAt( 0, 0, 0 ); };

	} else if ( kind === 'mixers' ) {

		// many small mixers: N boxes, each with an AnimationMixer of its own playing one clip shared by all ( position,
		// quaternion and scale, 9 keys of 2 s ), each at another time. Variants ( opts.mix ), one per mixer fix of release 8:
		// `onekey`: the scale is a smooth track with one key, which three's own JS evaluates; `uncache`: 10 mixers a frame
		// drop their root and start again; `proxy`: the app holds the mixers in a reactive store as Vue's and updates them through it
		const side = Math.ceil( Math.sqrt( N ) ), mix = opts.mix || '';
		baseLights( side );
		const times = [], ps = [], qs = [], ss = [], q = new THREE.Quaternion(), e = new THREE.Euler();
		for ( let k = 0; k <= 8; k ++ ) {

			const a = k / 8 * Math.PI * 2;
			times.push( k / 4 ); ps.push( 0, 0, Math.sin( a ) * 2 ); q.setFromEuler( e.set( a, a / 2, 0 ) ); qs.push( q.x, q.y, q.z, q.w );
			ss.push( 1 + 0.3 * Math.sin( a ), 1, 1 );

		}

		const one = mix === 'onekey';
		const clip = new THREE.AnimationClip( 'c', 2, [ new THREE.VectorKeyframeTrack( '.position', times, ps ), new THREE.QuaternionKeyframeTrack( '.quaternion', times, qs ),
			new THREE.VectorKeyframeTrack( '.scale', one ? [ 0 ] : times, one ? [ 1, 1.2, 1 ] : ss, one ? THREE.InterpolateSmooth : THREE.InterpolateLinear ) ] );
		const mixers = [], start = ( mx, t ) => { const a = mx.clipAction( clip ); a.time = t; a.play(); };
		for ( let i = 0; i < N; i ++ ) {

			const o = new THREE.Group(), m = new THREE.Mesh( sharedGeo, sharedMat );
			gridPos( i, side, 2, o.position ); o.add( m ); scene.add( o ); meshes.push( m );
			const mx = new THREE.AnimationMixer( m );
			start( mx, ( i * 0.37 ) % 2 ); mixers.push( mx );

		}

		fitCamera( side, 2 );
		let list = mixers;
		if ( mix === 'proxy' ) {

			const known = new WeakMap(), raw = new WeakMap(), un = v => raw.get( v ) || v;
			const wrap = v => {

				if ( v === null || typeof v !== 'object' || raw.has( v ) || ! [ '[object Object]', '[object Array]' ].includes( Object.prototype.toString.call( v ) ) ) return v;
				let p = known.get( v );
				if ( p === undefined ) { p = new Proxy( v, { get: ( t, k, r ) => wrap( Reflect.get( t, k, r ) ), set: ( t, k, x, r ) => Reflect.set( t, k, un( x ), r ) } ); known.set( v, p ); raw.set( p, v ); }
				return p;

			};

			list = wrap( mixers );

		}

		mutate = f => {

			if ( mix === 'uncache' ) for ( let j = 0; j < 10; j ++ ) { const i = ( f * 10 + j ) % N, mx = mixers[ i ]; mx.stopAllAction(); mx.uncacheRoot( mx.getRoot() ); start( mx, ( i * 0.37 ) % 2 ); }
			for ( let i = 0; i < list.length; i ++ ) list[ i ].update( 1 / 60 );

		};

	} else if ( kind === 'morph' ) {

		// N of the horses of three's webgl_morphtargets_horse ( 15 morph targets, one track that sets all influences ), a mixer each, at different times
		const { GLTFLoader } = await addon( 'loaders/GLTFLoader.js' );
		const gltf = await new GLTFLoader().loadAsync( opts.prefix + 'examples/models/gltf/Horse.glb' ), horse = gltf.scene.children[ 0 ];
		const side = Math.ceil( Math.sqrt( N ) ), mixers = [];
		baseLights( side );
		for ( let i = 0; i < N; i ++ ) {

			const m = horse.clone();
			gridPos( i, side, 2, m.position ); m.scale.setScalar( 0.008 ); m.rotation.y = 1;
			scene.add( m ); meshes.push( m );
			const mx = new THREE.AnimationMixer( m ), a = mx.clipAction( gltf.animations[ 0 ] );
			a.setDuration( 1 ).play(); a.time = ( i * 0.37 ) % 1; mixers.push( mx );

		}

		fitCamera( side, 2 );
		mutate = () => { for ( let i = 0; i < mixers.length; i ++ ) mixers[ i ].update( 1 / 60 ); };

	} else if ( kind === 'inst' || kind === 'instpose' ) {

		// three's webgl_instancing_dynamic: 100x100 InstancedMesh, RoomEnvironment PMREM, every instance's matrix
		// decomposed / recomposed / set each frame by the app, computeBoundingSphere each frame; colour tween off
		const { RoomEnvironment } = await addon( 'environments/RoomEnvironment.js' );
		renderer.toneMapping = THREE.NeutralToneMapping;
		camera.fov = 60; camera.near = 0.1; camera.far = 100; camera.updateProjectionMatrix();
		const pmrem = new THREE.PMREMGenerator( renderer );
		scene.background = new THREE.Color( 0xadd8e6 );
		scene.environment = pmrem.fromScene( new RoomEnvironment(), 0.04 ).texture;
		const texture = await new THREE.TextureLoader().loadAsync( opts.prefix + 'examples/textures/edge3.jpg' );
		texture.colorSpace = THREE.SRGBColorSpace;
		const amount = Math.round( Math.sqrt( N ) ), count = amount * amount;
		const mesh = new THREE.InstancedMesh( new THREE.BoxGeometry(), new THREE.MeshStandardMaterial( { map: texture } ), count );
		mesh.instanceMatrix.setUsage( THREE.DynamicDrawUsage );
		scene.add( mesh ); meshes.push( mesh );
		// 3rs/bench-fresh, tag 'scratchoff': the calculator object is born stock ( matrix organ off for that one constructor )
		const G = globalThis.__3RS, off = opts.tag === 'scratchoff';
		if ( off ) globalThis.__3RS = { off: true };
		const dummy = new THREE.Object3D(), color = new THREE.Color(), seeds = [];
		if ( off ) globalThis.__3RS = G;
		const offset = ( amount - 1 ) / 2;
		let i = 0;
		for ( let x = 0; x < amount; x ++ ) for ( let z = 0; z < amount; z ++ ) {

			dummy.position.set( offset - x, 0, offset - z ); dummy.scale.set( 1, 2, 1 ); dummy.updateMatrix();
			color.setHSL( 1, 0.5 + rnd() * 0.5, 0.5 + rnd() * 0.5 );
			mesh.setMatrixAt( i, dummy.matrix ); mesh.setColorAt( i, color.multiply( new THREE.Color( 0x00ffff ) ) );
			i ++; seeds.push( rnd() );

		}

		const target = new THREE.Vector3();
		mutate = f => {

			const time = f / 60;
			camera.position.set( Math.sin( time / 4 ) * 10, 8 + Math.cos( time / 2 ) * 2, Math.cos( time / 4 ) * 10 );
			target.set( Math.sin( time / 4 ) * - 8, 0, Math.cos( time / 2 ) * - 8 );
			camera.lookAt( target );
			for ( let i = 0; i < mesh.count; i ++ ) {

				if ( kind === 'instpose' ) { // the other common idiom: every instance's pose set from numbers, nothing read back

					dummy.position.set( offset - i % amount, Math.sin( time + i ), offset - Math.floor( i / amount ) );
					dummy.rotation.set( 0, time + i, 0 );
					dummy.updateMatrix();
					mesh.setMatrixAt( i, dummy.matrix );
					continue;

				}

				mesh.getMatrixAt( i, dummy.matrix );
				dummy.matrix.decompose( dummy.position, dummy.quaternion, dummy.scale );
				dummy.position.y = Math.abs( Math.sin( ( time + seeds[ i ] ) * 2 + seeds[ i ] ) );
				dummy.updateMatrix();
				mesh.setMatrixAt( i, dummy.matrix );

			}

			mesh.instanceMatrix.needsUpdate = true;
			mesh.computeBoundingSphere();

		};

	} else if ( kind === 'bloom' ) {

		// three's webgl_postprocessing_unreal_bloom: PrimaryIonDrive.glb + its animation, point light on the camera,
		// EffectComposer( RenderPass, UnrealBloomPass, OutputPass ), ACES; fixed 1/60 s step, no controls / GUI
		const { GLTFLoader } = await addon( 'loaders/GLTFLoader.js' );
		const { EffectComposer } = await addon( 'postprocessing/EffectComposer.js' );
		const { RenderPass } = await addon( 'postprocessing/RenderPass.js' );
		const { UnrealBloomPass } = await addon( 'postprocessing/UnrealBloomPass.js' );
		const { OutputPass } = await addon( 'postprocessing/OutputPass.js' );
		scene.background = null;
		camera.fov = 40; camera.near = 1; camera.far = 100; camera.updateProjectionMatrix();
		camera.position.set( - 5, 2.5, - 3.5 ); camera.lookAt( 0, 0, 0 );
		scene.add( camera );
		scene.add( new THREE.AmbientLight( 0xcccccc ) );
		camera.add( new THREE.PointLight( 0xffffff, 100 ) );
		const gltf = await new GLTFLoader().loadAsync( opts.prefix + 'examples/models/gltf/PrimaryIonDrive.glb' );
		scene.add( gltf.scene ); gltf.scene.traverse( o => meshes.push( o ) );
		const mixer = new THREE.AnimationMixer( gltf.scene );
		mixer.clipAction( gltf.animations[ 0 ].optimize() ).play();
		renderer.toneMapping = THREE.ACESFilmicToneMapping;
		const composer = new EffectComposer( renderer );
		composer.setPixelRatio( 1 ); composer.setSize( W, H );
		composer.addPass( new RenderPass( scene, camera ) );
		const bloom = new UnrealBloomPass( new THREE.Vector2( W, H ), 1.5, 0.4, 0.85 );
		bloom.threshold = 0; bloom.strength = 1; bloom.radius = 0.5;
		composer.addPass( bloom ); composer.addPass( new OutputPass() );
		mutate = () => mixer.update( 1 / 60 );
		draw0 = () => composer.render( 1 / 60 );

	} else throw new Error( 'unknown scene ' + kind );

	if ( opts.read === true || opts.readall === true ) {

		// `:read`: after the first frame the app reads every mesh's matrixWorld once ( for a sound, a label, a physics body ); `:readall`: in every frame
		const inner = mutate;
		let sum = 0;
		mutate = f => {

			if ( f === 1 || ( f > 1 && opts.readall === true ) ) { for ( const m of meshes ) sum += m.matrixWorld.elements[ 12 ]; if ( Number.isNaN( sum ) ) throw new Error( 'matrixWorld' ); }
			if ( inner !== null ) inner( f );

		};

	}

	// `:own`: 7 meshes of 10 have their own renderOrder accessor ( as InstancedMesh2's LOD levels ): cull gives each to three's
	// own code ( from 3 of 4 on it leaves the whole list to three, and nothing of ours runs per object )
	if ( opts.own === true ) for ( const m of meshes.filter( ( _, i ) => i % 10 < 7 ) ) Object.defineProperty( m, 'renderOrder', { configurable: true, enumerable: true, get: () => 0, set() {} } );

	// `:sort`: the app's own opaque sort, an ordinary compare function ( front to back, ties by id )
	if ( opts.sort === true ) renderer.setOpaqueSort( ( a, b ) => a.z - b.z || a.id - b.id );

	const draw = draw0 || ( () => renderer.render( scene, camera ) );
	const dispose = () => {

		renderer.dispose();
		renderer.forceContextLoss();
		canvas.remove();

	};

	return { scene, camera, renderer, canvas, mutate, render: draw, objects: meshes.length, dispose };

}
