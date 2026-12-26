// Scenes for the whole-frame bench. Derived from 3rs/gate/pages/scenes.js (same construction, same seeded PRNG,
// so static/moving/multi match the gate and the baseline bench), with: an optional shadow-casting sun on any
// scene, steady-state mutation for `mixed` (the gate's version is for 6-frame traces and drifts off), a static
// variant of `unique`, and one real three.js example (webgl_animation_keyframes: Littlest Tokyo glTF + Draco,
// AnimationMixer, Sky PMREM environment, ACES tone mapping, antialias).
// build( THREE, kind, N, opts ) -> Promise<{ scene, camera, renderer, canvas, mutate( f ) | null, objects, dispose }>

export const W = 1280, H = 720;

export async function build( THREE, kind, N, opts = {} ) {

	let seed = 12345;
	const rnd = () => ( seed = ( seed * 1664525 + 1013904223 ) >>> 0 ) / 4294967296;

	const canvas = document.createElement( 'canvas' );
	canvas.style.cssText = `position:absolute;left:0;top:0;width:${W}px;height:${H}px;z-index:0`;
	document.body.appendChild( canvas );
	const renderer = new THREE.WebGLRenderer( { canvas, antialias: kind === 'gltf', powerPreference: 'high-performance' } );
	renderer.setPixelRatio( 1 );
	renderer.setSize( W, H, false );

	const scene = new THREE.Scene();
	scene.background = new THREE.Color( 0x202428 );
	const camera = new THREE.PerspectiveCamera( 50, W / H, 1, 20000 );
	const sharedGeo = new THREE.BoxGeometry( 1, 1, 1 );
	const sharedMat = new THREE.MeshStandardMaterial( { color: 0x88aacc, roughness: 0.6, metalness: 0.1 } );
	const meshes = [];
	let mutate = null;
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

	} else if ( kind.startsWith( 'runs-' ) ) {

		// the decline threshold: N meshes, one geometry, materials of one class in runs of length L ( kind runs-L ):
		// three sorts opaque items by material id, so each material's items are adjacent and the FAST share is 1 - 1/L
		const L = Number( kind.slice( 5 ) ), M = Math.max( 1, Math.round( N / L ) ), side = Math.ceil( Math.sqrt( N ) );
		baseLights( side );
		const mats = []; for ( let k = 0; k < M; k ++ ) mats.push( new THREE.MeshLambertMaterial( { color: new THREE.Color( rnd(), rnd(), rnd() ) } ) );
		for ( let i = 0; i < N; i ++ ) {

			const m = new THREE.Mesh( sharedGeo, mats[ i % M ] );
			gridPos( i, side, 2, m.position ); m.rotation.set( rnd(), rnd(), rnd() );
			scene.add( m ); meshes.push( m );

		}

		fitCamera( side, 2 );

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

		// A building as a viewer builds it (Online3DViewer with an IFC file): each object its own small geometry, 20 materials.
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

	} else throw new Error( 'unknown scene ' + kind );

	// instrumentation from outside, as an application could do it (the gate's)
	const timers = { umw: 0, shadow: 0 };
	const origUMW = scene.updateMatrixWorld;
	scene.updateMatrixWorld = function ( force ) { const t = performance.now(); origUMW.call( this, force ); timers.umw += performance.now() - t; };
	const origShadow = renderer.shadowMap.render;
	renderer.shadowMap.render = function ( a, b, c ) { const t = performance.now(); origShadow.call( this, a, b, c ); timers.shadow += performance.now() - t; };
	renderer.shadowMap.render.__3rsObserver = true; // a timer: it changes nothing (WebGLRenderer.js)

	const dispose = () => {

		renderer.dispose();
		renderer.forceContextLoss();
		canvas.remove();

	};

	return { scene, camera, renderer, canvas, mutate, objects: meshes.length, timers, dispose };

}
