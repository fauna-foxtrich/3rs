// Synthetic scenes shared by the trace and speed components. Deterministic: seeded PRNG, per-frame mutation driven
// by the frame number, never by the clock. The five benchmark scenes (static, moving, hierarchy, multi, culled)
// follow the baseline bench in 3rs-bench/bench.html, so numbers are comparable with that baseline.
// build( THREE, kind, n ) -> { scene, camera, renderer, canvas, mutate( frame ) | null, objects, dispose() }

export const W = 1280, H = 720;

export function build( THREE, kind, N, opts = {} ) {

	let seed = 12345;
	const rnd = () => ( seed = ( seed * 1664525 + 1013904223 ) >>> 0 ) / 4294967296;

	const canvas = document.createElement( 'canvas' );
	document.body.appendChild( canvas );
	const renderer = new THREE.WebGLRenderer( { canvas, antialias: false, powerPreference: 'high-performance' } );
	renderer.setPixelRatio( 1 );
	renderer.setSize( opts.width || W, opts.height || H, false );

	const scene = new THREE.Scene();
	scene.background = new THREE.Color( 0x202428 );
	const camera = new THREE.PerspectiveCamera( 50, W / H, 1, 20000 );
	const sharedGeo = new THREE.BoxGeometry( 1, 1, 1 );
	const sharedMat = new THREE.MeshStandardMaterial( { color: 0x88aacc, roughness: 0.6, metalness: 0.1 } );
	const meshes = [];
	let mutate = null;

	const baseLights = () => {

		scene.add( new THREE.AmbientLight( 0xffffff, 0.4 ) );
		const d = new THREE.DirectionalLight( 0xffffff, 2 );
		d.position.set( 1, 2, 3 );
		scene.add( d );

	};

	const gridPos = ( i, side, spacing, out ) => out.set( ( ( i % side ) - ( side - 1 ) / 2 ) * spacing, ( Math.floor( i / side ) - ( side - 1 ) / 2 ) * spacing, 0 );
	const fitCamera = ( side, spacing ) => {

		const half = side * spacing / 2 + 2;
		camera.position.set( 0, 0, half / Math.tan( THREE.MathUtils.degToRad( 25 ) ) * 1.05 );
		camera.lookAt( 0, 0, 0 );

	};

	if ( kind === 'static' || kind === 'moving' ) {

		// N meshes, one geometry, one material, all in view; in `moving`, 10% of them move every frame
		baseLights();
		const side = Math.ceil( Math.sqrt( N ) );
		for ( let i = 0; i < N; i ++ ) {

			const m = new THREE.Mesh( sharedGeo, sharedMat );
			gridPos( i, side, 2, m.position );
			m.rotation.set( rnd(), rnd(), rnd() );
			scene.add( m ); meshes.push( m );

		}

		fitCamera( side, 2 );
		if ( kind === 'moving' ) {

			const movers = meshes.filter( ( _, i ) => i % 10 === 0 );
			mutate = f => { for ( let i = 0; i < movers.length; i ++ ) { const m = movers[ i ]; m.position.z = Math.sin( f * 0.05 + i ) * 2; m.rotation.x += 0.01; } };

		}

	} else if ( kind === 'hierarchy' ) {

		// chains of depth 20; chain roots rotate every frame, so every world matrix is dirty every frame
		baseLights();
		const depth = 20, chains = Math.max( 1, Math.floor( N / depth ) ), side = Math.ceil( Math.sqrt( chains ) ), roots = [];
		for ( let c = 0; c < chains; c ++ ) {

			let parent = scene;
			for ( let d = 0; d < depth; d ++ ) {

				const m = new THREE.Mesh( sharedGeo, sharedMat );
				if ( d === 0 ) { gridPos( c, side, 14, m.position ); roots.push( m ); } else { m.position.set( 0.25, 0.25, 0.1 ); m.rotation.z = 0.1; }
				m.scale.setScalar( d === 0 ? 1 : 0.97 );
				parent.add( m ); parent = m; meshes.push( m );

			}

		}

		fitCamera( side, 14 );
		mutate = f => { for ( let i = 0; i < roots.length; i ++ ) roots[ i ].rotation.z = f * 0.01 + i; };

	} else if ( kind === 'multi' ) {

		// 50 materials x 50 geometries, 4 point lights and a shadow-casting sun: the render list really has to be sorted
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

	} else if ( kind === 'culled' ) {

		// 10% in front of the camera, 90% behind it
		baseLights();
		const vis = Math.max( 1, Math.floor( N / 10 ) ), side = Math.ceil( Math.sqrt( vis ) ), side2 = Math.ceil( Math.sqrt( N - vis ) );
		for ( let i = 0; i < N; i ++ ) {

			const m = new THREE.Mesh( sharedGeo, sharedMat );
			if ( i < vis ) gridPos( i, side, 2, m.position ); else { gridPos( i - vis, side2, 2, m.position ); m.position.z = 5000; }
			m.rotation.set( rnd(), rnd(), rnd() );
			scene.add( m ); meshes.push( m );

		}

		fitCamera( side, 2 );

	} else if ( kind === 'transparent' ) {

		// (trace only) overlapping transparent meshes at changing depths: the draw order is the back-to-front sort
		baseLights();
		const side = Math.ceil( Math.sqrt( N ) ), mats = [ 0xff5555, 0x55ff55, 0x5555ff ].map( c => new THREE.MeshBasicMaterial( { color: c, transparent: true, opacity: 0.5 } ) );
		for ( let i = 0; i < N; i ++ ) {

			const m = new THREE.Mesh( sharedGeo, i % 4 === 0 ? sharedMat : mats[ i % 3 ] );
			gridPos( i, side, 0.7, m.position );
			m.position.z = rnd() * 20;
			m.renderOrder = i % 17 === 0 ? 1 : 0;
			scene.add( m ); meshes.push( m );

		}

		fitCamera( side, 0.7 );
		mutate = f => { for ( let i = 0; i < meshes.length; i += 3 ) meshes[ i ].position.z = Math.sin( f * 0.7 + i ) * 10; camera.position.x = Math.sin( f * 0.3 ) * 3; camera.lookAt( 0, 0, 0 ); };

	} else if ( kind === 'churn' ) {

		// (trace only) everything an organ's fast path has to bail out of or keep up with: reparenting, add/remove,
		// visibility and layer toggles, matrixAutoUpdate off with hand-written matrices, a reassigned matrix,
		// an overridden updateMatrixWorld, onBeforeRender, lookAt, attach, a camera under a moving parent
		baseLights();
		const side = Math.ceil( Math.sqrt( N ) ), groups = [];
		for ( let g = 0; g < 8; g ++ ) { const grp = new THREE.Group(); grp.position.set( ( g % 4 - 1.5 ) * side * 0.5, ( g < 4 ? - 1 : 1 ) * side * 0.5, 0 ); scene.add( grp ); groups.push( grp ); }
		for ( let i = 0; i < N; i ++ ) {

			const m = new THREE.Mesh( sharedGeo, sharedMat );
			m.position.set( ( rnd() - 0.5 ) * side, ( rnd() - 0.5 ) * side, ( rnd() - 0.5 ) * 4 );
			m.rotation.set( rnd(), rnd(), rnd() );
			groups[ i % 8 ].add( m ); meshes.push( m );

		}

		const manual = meshes[ 1 ]; manual.matrixAutoUpdate = false;
		const reassigned = meshes[ 2 ]; reassigned.matrixAutoUpdate = false; reassigned.matrix = new THREE.Matrix4().makeTranslation( 3, 3, 0 );
		const overridden = meshes[ 3 ]; overridden.updateMatrixWorld = function ( force ) { this.position.y += 0.125; THREE.Mesh.prototype.updateMatrixWorld.call( this, force ); };
		meshes[ 4 ].onBeforeRender = function () { this.material = this.material === sharedMat ? altMat : sharedMat; };
		const altMat = new THREE.MeshStandardMaterial( { color: 0xcc8844 } );
		const rig = new THREE.Group(); scene.add( rig ); rig.add( camera );
		camera.position.set( 0, 0, side * 2.6 );
		const tmp = new THREE.Vector3();
		mutate = f => {

			for ( let g = 0; g < 8; g ++ ) { groups[ g ].rotation.z = f * 0.02 * ( g + 1 ); groups[ g ].scale.setScalar( 1 + 0.1 * Math.sin( f + g ) ); }
			const a = meshes[ 10 + ( f % 20 ) ], to = groups[ ( f * 3 ) % 8 ];
			if ( f % 2 ) to.attach( a ); else to.add( a );
			const b = meshes[ 40 + ( f % 20 ) ]; if ( b.parent ) b.parent.remove( b ); else groups[ f % 8 ].add( b );
			meshes[ 70 + ( f % 10 ) ].visible = f % 3 !== 0;
			meshes[ 80 ].layers.set( f % 2 );
			manual.matrix.makeRotationZ( f * 0.1 ).setPosition( f, 0, 1 );
			reassigned.matrix.elements[ 12 ] = f;
			meshes[ 90 ].lookAt( tmp.set( f, - f, 5 ) );
			meshes[ 91 ].quaternion.setFromAxisAngle( tmp.set( 0, 0, 1 ), f * 0.3 );
			meshes[ 92 ].matrixWorldNeedsUpdate = true;
			rig.rotation.y = Math.sin( f * 0.2 ) * 0.1; rig.position.x = f * 0.25;

		};

	} else if ( kind === 'mixed' ) {

		// (trace only) every kind of renderable in one list: sprites, an instanced mesh, lines, points, a
		// multi-material mesh, an LOD that switches levels, plain meshes; the camera moves so the LOD and sort change
		baseLights();
		const side = Math.ceil( Math.sqrt( N ) );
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
			else if ( k === 4 ) { o = new THREE.LOD(); lodGeos.forEach( ( g, l ) => o.addLevel( new THREE.Mesh( g, sharedMat ), l * 15 ) ); }
			else o = new THREE.Mesh( sharedGeo, k === 5 ? multiMat[ 1 ] : sharedMat );
			gridPos( i, side, 2, o.position ); o.rotation.set( rnd(), rnd(), rnd() );
			scene.add( o ); meshes.push( o );

		}

		const inst = new THREE.InstancedMesh( sharedGeo, multiMat[ 1 ], 64 );
		const m4 = new THREE.Matrix4();
		for ( let i = 0; i < 64; i ++ ) inst.setMatrixAt( i, m4.makeTranslation( ( rnd() - 0.5 ) * side * 2, ( rnd() - 0.5 ) * side * 2, - 3 ) );
		scene.add( inst );
		fitCamera( side, 2 );
		const z0 = camera.position.z;
		mutate = f => { camera.position.z = z0 * ( 0.4 + 0.25 * f ); camera.position.x = f; camera.lookAt( 0, 0, 0 ); inst.setMatrixAt( f, m4.makeTranslation( f, - f, 0 ) ); inst.instanceMatrix.needsUpdate = true; };

	} else if ( kind === 'unique' ) {

		// (trace only) every mesh its own geometry and its own material: no two draws share a program state
		baseLights();
		const side = Math.ceil( Math.sqrt( N ) );
		for ( let i = 0; i < N; i ++ ) {

			const g = i % 2 ? new THREE.BoxGeometry( 0.5 + rnd(), 0.5 + rnd(), 0.5 + rnd() ) : new THREE.SphereGeometry( 0.4 + rnd() * 0.4, 6 + ( i % 5 ), 4 + ( i % 3 ) );
			const mat = i % 3 ? new THREE.MeshStandardMaterial( { color: new THREE.Color( rnd(), rnd(), rnd() ), roughness: rnd() } ) : new THREE.MeshLambertMaterial( { color: new THREE.Color( rnd(), rnd(), rnd() ) } );
			const m = new THREE.Mesh( g, mat );
			gridPos( i, side, 2, m.position ); m.rotation.set( rnd(), rnd(), rnd() );
			scene.add( m ); meshes.push( m );

		}

		fitCamera( side, 2 );
		mutate = f => { for ( let i = f % 7; i < meshes.length; i += 7 ) meshes[ i ].rotation.y += 0.1; };

	} else if ( kind === 'lensflare' ) {

		// (trace only) three's Lensflare: its onBeforeRender copies the framebuffer and calls renderBufferDirect
		baseLights();
		const { Lensflare, LensflareElement } = opts.addons;
		const side = Math.ceil( Math.sqrt( N ) );
		for ( let i = 0; i < N; i ++ ) { const m = new THREE.Mesh( sharedGeo, sharedMat ); gridPos( i, side, 2, m.position ); scene.add( m ); meshes.push( m ); }
		const data = new Uint8Array( 16 * 16 * 4 ); for ( let i = 0; i < data.length; i ++ ) data[ i ] = ( i * 37 ) & 255;
		const tex = new THREE.DataTexture( data, 16, 16 ); tex.needsUpdate = true;
		const light = new THREE.PointLight( 0xffffff, 10 ); light.position.set( 0, 0, 4 );
		const flare = new Lensflare(); flare.addElement( new LensflareElement( tex, 64, 0 ) ); flare.addElement( new LensflareElement( tex, 32, 0.6, new THREE.Color( 0xff8800 ) ) );
		light.add( flare ); scene.add( light );
		fitCamera( side, 2 );
		mutate = f => { light.position.x = ( f - 3 ) * 0.7; light.position.y = Math.sin( f ) * 2; };

	} else if ( kind === 'reflector' ) {

		// (trace only) three's Reflector: its onBeforeRender renders the whole scene again, into a render target
		baseLights();
		const { Reflector } = opts.addons;
		const side = Math.ceil( Math.sqrt( N ) );
		for ( let i = 0; i < N; i ++ ) { const m = new THREE.Mesh( sharedGeo, sharedMat ); gridPos( i, side, 2, m.position ); m.position.z = 2 + rnd() * 2; scene.add( m ); meshes.push( m ); }
		const mirror = new Reflector( new THREE.PlaneGeometry( side * 2, side * 2 ), { textureWidth: 128, textureHeight: 128, color: 0x889999 } );
		scene.add( mirror );
		fitCamera( side, 2 );
		camera.position.y = - side * 0.8; camera.lookAt( 0, 0, 0 );
		mutate = f => { meshes[ f % meshes.length ].position.z += 0.5; mirror.rotation.x = f * 0.02; };

	} else if ( kind === 'hooks' ) {

		// (trace only) user code the render path calls: texture.onUpdate, an attribute's onUploadCallback, a mesh
		// that changes its draw range and its material's colour from onBeforeRender, and onAfterRender
		baseLights();
		const side = Math.ceil( Math.sqrt( N ) );
		const data = new Uint8Array( 8 * 8 * 4 ).fill( 200 );
		const tex = new THREE.DataTexture( data, 8, 8 ); let updates = 0;
		tex.onUpdate = () => { updates ++; data[ 0 ] = updates & 255; };
		const texMat = new THREE.MeshBasicMaterial( { map: tex } );
		const ranged = new THREE.SphereGeometry( 0.6, 12, 8 );
		const freed = new THREE.BoxGeometry(); freed.attributes.uv.onUploadCallback = function () { this.array = null; };
		const freedMat = new THREE.MeshBasicMaterial( { color: 0x777777 } );
		for ( let i = 0; i < N; i ++ ) {

			const k = i % 5;
			const m = new THREE.Mesh( k === 0 ? ranged : k === 1 ? freed : sharedGeo, k === 2 ? texMat : k === 1 ? freedMat : sharedMat );
			gridPos( i, side, 2, m.position ); m.rotation.set( rnd(), rnd(), rnd() );
			scene.add( m ); meshes.push( m );

		}

		let frame = 0;
		const hooked = meshes[ 0 ];
		hooked.material = new THREE.MeshStandardMaterial( { color: 0x336699 } );
		hooked.onBeforeRender = function () { this.geometry.setDrawRange( 0, 36 * ( 1 + frame % 4 ) ); this.material.color.setHSL( frame / 6, 0.5, 0.5 ); };
		meshes[ 5 ].onAfterRender = function () { this.geometry.setDrawRange( 0, Infinity ); };
		fitCamera( side, 2 );
		mutate = f => { frame = f; tex.needsUpdate = f % 2 === 0; };

	} else throw new Error( 'unknown scene ' + kind );

	// instrumentation from outside, as an application could do it
	const timers = { umw: 0, shadow: 0 };
	const origUMW = scene.updateMatrixWorld;
	scene.updateMatrixWorld = function ( force ) { const t = performance.now(); origUMW.call( this, force ); timers.umw += performance.now() - t; };
	const origShadow = renderer.shadowMap.render;
	renderer.shadowMap.render = function ( a, b, c ) { const t = performance.now(); origShadow.call( this, a, b, c ); timers.shadow += performance.now() - t; };
	renderer.shadowMap.render.__3rsObserver = true; // a timer: it changes nothing (3rs/SEAM.md, 6)

	const dispose = () => {

		renderer.dispose();
		renderer.forceContextLoss();
		canvas.remove();

	};

	return { scene, camera, renderer, canvas, mutate, objects: meshes.length, timers, dispose };

}
