// Seeded scenes for the organ/mv differential test. The same code builds each scene against any
// three.js module (stock r187 build, this tree with the organ off, this tree with it on); `R` records.
//
// build( THREE, name, n, renderer, R ) -> { frames, frame( f ) }

export const SCENES = {
	flat: [ 1000, 10000, 50000 ], hier: [ 10000 ], shadows: [ 3000 ], vsm: [ 1000 ], transmission: [ 2000 ],
	hooks: [ 5000 ], multicam: [ 4000 ], mixed: [ 3000 ], usercode: [ 2000 ], userread: [ 1000 ], shadowuser: [ 2000 ], exposed: [ 2000 ]
};

export function build( THREE, name, n, renderer, R ) {

	let seed = 987654321;
	const rnd = () => ( seed = ( seed * 1664525 + 1013904223 ) >>> 0 ) / 4294967296;
	const W = 640, H = 360;

	const scene = new THREE.Scene();
	scene.background = new THREE.Color( 0x202428 );
	const camera = new THREE.PerspectiveCamera( 50, W / H, 0.5, 5000 );
	const side = Math.ceil( Math.sqrt( n ) );
	camera.position.set( 3, - 2, side * 2.3 + 10 );
	camera.lookAt( 0, 0, 0 );
	scene.add( new THREE.AmbientLight( 0xffffff, 0.4 ) );
	const sun = new THREE.DirectionalLight( 0xffffff, 2 );
	sun.position.set( side * 0.3, side * 0.4, side * 1.5 );
	scene.add( sun );

	const box = new THREE.BoxGeometry( 1, 1, 1 );
	const geos = [ box, new THREE.SphereGeometry( 0.6, 6, 4 ), new THREE.ConeGeometry( 0.5, 1, 5 ), new THREE.TorusGeometry( 0.5, 0.2, 4, 6 ) ];
	const mats = [
		new THREE.MeshStandardMaterial( { color: 0x88aacc } ), new THREE.MeshLambertMaterial( { color: 0xcc8844 } ),
		new THREE.MeshBasicMaterial( { color: 0x44cc88 } ), new THREE.MeshPhongMaterial( { color: 0xcc44aa } ),
		new THREE.MeshNormalMaterial(), new THREE.MeshStandardMaterial( { color: 0xffffff, transparent: true, opacity: 0.5, side: THREE.DoubleSide } )
	];
	const meshes = [];
	const pick = a => a[ Math.floor( rnd() * a.length ) ];

	function weirdScale( m ) {

		const r = rnd();
		if ( r < 0.60 ) m.scale.set( 0.2 + rnd() * 2.8, 0.2 + rnd() * 2.8, 0.2 + rnd() * 2.8 );
		else if ( r < 0.66 ) m.scale.set( 0, 1 + rnd(), 1 );
		else if ( r < 0.70 ) m.scale.set( 0, 0, 0 );
		else if ( r < 0.76 ) m.scale.set( - 1 - rnd(), 1, 1 + rnd() );
		else if ( r < 0.79 ) m.scale.set( 1e200, 1e200, 1e180 * rnd() );
		else if ( r < 0.82 ) m.scale.set( 1e-200 * rnd(), 1e-150, 1e-160 );
		else if ( r < 0.84 ) m.scale.set( 1, 1e-320, 3 ); // denormal
		else if ( r < 0.85 ) m.scale.set( Infinity, 1, 1 );
		else if ( r < 0.86 ) m.scale.set( NaN, 1, 1 );
		else m.scale.setScalar( 0.5 + rnd() );

	}

	function grid( i, sp, out ) { out.set( ( ( i % side ) - ( side - 1 ) / 2 ) * sp, ( Math.floor( i / side ) - ( side - 1 ) / 2 ) * sp, ( rnd() - 0.5 ) * 4 ); }

	function populate( count, matList, weird = true ) {

		for ( let i = 0; i < count; i ++ ) {

			const m = new THREE.Mesh( pick( geos ), pick( matList ) );
			grid( i, 2, m.position );
			m.rotation.set( rnd() * 6, rnd() * 6, rnd() * 6 );
			if ( weird ) weirdScale( m );
			if ( rnd() < 0.5 ) m.frustumCulled = false;
			scene.add( m ); meshes.push( m );

		}

	}

	const ix = o => o.userData.ix | 0; // position in `meshes` (object.id would differ between two builds in one page)
	const read = ( tag, o ) => { R.add( tag, o.modelViewMatrix.elements ); R.add( tag + 1, o.normalMatrix.elements ); };
	// R.dumpNow === false (page.html?dump=last, every frame but the last): no dump, so objects are not handed out by it
	// and later frames run the mirrors' column path (RENDER-SEAM S4) rather than the copy into a held Matrix4
	function dump() { if ( R.dumpNow === false ) return; scene.traverse( o => read( 30, o ) ); read( 30, camera ); }
	function moveSome( f, frac = 10 ) {

		for ( let i = f % frac; i < meshes.length; i += frac ) { const m = meshes[ i ]; m.position.z += Math.sin( f + i ); m.rotation.x += 0.1; }
		camera.position.x += 0.37; camera.rotation.z += 0.01;

	}

	let frames = 3, frame;
	const plain = f => { moveSome( f ); renderer.render( scene, camera ); dump(); };

	if ( name === 'flat' ) {

		populate( n, mats ); frame = plain;

	} else if ( name === 'hier' ) {

		const depth = 20, chains = Math.floor( n / depth ), roots = [];
		for ( let c = 0; c < chains; c ++ ) {

			let parent = scene;
			for ( let d = 0; d < depth; d ++ ) {

				const m = new THREE.Mesh( box, pick( mats ) );
				if ( d === 0 ) { m.position.set( ( rnd() - 0.5 ) * side * 2, ( rnd() - 0.5 ) * side * 2, 0 ); roots.push( m ); } else { m.position.set( 0.25, 0.25, 0.1 ); m.rotation.z = rnd(); }
				if ( rnd() < 0.3 ) m.scale.set( 0.8 + rnd() * 0.4, 0.8 + rnd() * 0.4, 0.8 + rnd() * 0.4 );
				if ( rnd() < 0.01 ) m.scale.set( 1, 0, 1 );
				if ( rnd() < 0.02 ) m.visible = false;
				parent.add( m ); parent = m; meshes.push( m );

			}

		}

		frame = f => { for ( let i = 0; i < roots.length; i ++ ) roots[ i ].rotation.z = f * 0.3 + i; plain( f ); };

	} else if ( name === 'shadows' || name === 'vsm' ) {

		renderer.shadowMap.enabled = true;
		if ( name === 'vsm' ) renderer.shadowMap.type = THREE.VSMShadowMap;
		sun.castShadow = true; sun.shadow.mapSize.set( 512, 512 );
		const sc = sun.shadow.camera; sc.left = sc.bottom = - side * 1.2; sc.right = sc.top = side * 1.2; sc.near = 1; sc.far = side * 6;
		const spot = new THREE.SpotLight( 0xffffff, 500, 0, 0.6 ); spot.position.set( - side, side, side * 1.5 ); spot.castShadow = true; spot.shadow.mapSize.set( 256, 256 ); scene.add( spot );
		const point = new THREE.PointLight( 0xffeecc, 500 ); point.position.set( 0, 0, 12 ); point.castShadow = true; point.shadow.mapSize.set( 128, 128 ); scene.add( point );
		populate( n, mats.slice( 0, 4 ) );
		const depthMat = new THREE.MeshDepthMaterial( { depthPacking: THREE.RGBADepthPacking } );
		const floor = new THREE.Mesh( new THREE.PlaneGeometry( side * 3, side * 3 ), mats[ 0 ] ); floor.position.z = - 4; floor.receiveShadow = true; scene.add( floor );
		meshes.forEach( ( m, i ) => {

			m.castShadow = rnd() < 0.8; m.receiveShadow = rnd() < 0.7;
			if ( i % 97 === 5 ) m.customDepthMaterial = depthMat;
			if ( i % 53 === 7 ) m.onBeforeShadow = function () { read( 40, this ); read( 42, meshes[ ( i + 1 ) % n ] ); read( 44, meshes[ ( i + n - 1 ) % n ] ); read( 46, meshes[ ( i * 7 ) % n ] ); };
			if ( i % 61 === 9 ) m.onAfterShadow = function () { read( 48, this ); read( 50, meshes[ ( i + 1 ) % n ] ); };
			if ( i % 211 === 3 ) m.onBeforeShadow = function () { meshes[ ( i + 1 ) % n ].position.x += 0.01; meshes[ ( i + 1 ) % n ].updateMatrixWorld(); read( 52, this ); };
			if ( i % 71 === 11 ) m.onBeforeRender = function () { read( 54, this ); read( 56, meshes[ ( i + 1 ) % n ] ); };

		} );
		// a group of casters under an invisible parent, and one under a parent on another layer
		const hidden = new THREE.Group(); hidden.visible = false; scene.add( hidden );
		for ( let i = 0; i < 20; i ++ ) { const m = new THREE.Mesh( box, mats[ 0 ] ); m.castShadow = true; m.position.set( i, 0, 3 ); hidden.add( m ); }
		frame = f => { if ( f === 2 ) hidden.visible = true; plain( f ); };
		frames = 4;

	} else if ( name === 'transmission' ) {

		const tm = [
			new THREE.MeshPhysicalMaterial( { transmission: 1, roughness: 0.2, thickness: 0.5 } ),
			new THREE.MeshPhysicalMaterial( { transmission: 0.8, roughness: 0.1, thickness: 1, side: THREE.DoubleSide } ),
			new THREE.MeshPhysicalMaterial( { transmission: 0.5, transparent: true, opacity: 0.9, side: THREE.DoubleSide } )
		];
		populate( n, mats.concat( tm ) );
		meshes.forEach( ( m, i ) => {

			if ( i % 67 === 3 ) m.onBeforeRender = function () { read( 60, this ); read( 62, meshes[ ( i + 1 ) % n ] ); read( 64, meshes[ ( i * 13 ) % n ] ); };
			if ( i % 89 === 4 ) m.onAfterRender = function () { read( 66, this ); read( 68, meshes[ ( i + 1 ) % n ] ); };

		} );
		frame = plain;

	} else if ( name === 'hooks' ) {

		const hm = new THREE.MeshStandardMaterial( { color: 0x336699 } );
		populate( n, mats.concat( [ hm ] ) );
		hm.onBeforeRender = function ( r, s, c, g, object ) { read( 70, object ); read( 71, meshes[ ( ix( object ) * 31 ) % n ] ); const o = meshes[ ( ix( object ) * 7 + 3 ) % n ]; read( 73, o ); o.position.z += 0.125; o.updateMatrixWorld(); }; // reads, and moves another object
		meshes.forEach( ( m, i ) => {

			const k = i % 40, next = meshes[ ( i + 1 ) % n ], prev = meshes[ ( i + n - 1 ) % n ], far = meshes[ ( i * 31 + 17 ) % n ];
			if ( k === 1 ) m.onBeforeRender = function () { read( 72, this ); read( 74, next ); read( 76, prev ); read( 78, far ); };
			else if ( k === 2 ) m.onAfterRender = function () { read( 80, this ); read( 82, next ); read( 84, far ); };
			else if ( k === 3 ) m.onBeforeRender = function () { this.position.x += 0.01; this.updateMatrixWorld(); read( 86, this ); }; // moves itself: stock uses the moved matrix
			else if ( k === 4 && i % 400 === 4 ) m.onBeforeRender = function ( r, s, cam ) { cam.position.y += 0.001; cam.updateMatrixWorld(); read( 88, far ); }; // moves the camera mid-loop
			else if ( k === 5 ) m.onBeforeRender = function () { far.position.y += 0.01; far.updateMatrixWorld(); next.rotation.y += 0.1; next.updateMatrixWorld(); }; // moves others
			else if ( k === 6 && i % 200 === 6 ) m.onBeforeRender = function () { far.matrixWorld.elements[ 12 ] += 0.5; }; // writes a world matrix directly
			else if ( k === 7 && i % 400 === 7 ) m.onAfterRender = function () { next.scale.set( 0, 0, 0 ); next.updateMatrixWorld(); read( 90, next ); };
			else if ( k === 8 ) { m.onBeforeRender = function () { read( 92, this ); }; m.onAfterRender = function () { read( 94, this ); }; } // adjacent hooked items

		} );
		// hooked objects back to back, then a lone plain one between two hooked ones
		for ( let i = 1000; i < 1010 && i < n; i ++ ) if ( i !== 1005 ) meshes[ i ].onBeforeRender = function () { read( 96, this ); read( 98, meshes[ 1005 ] ); };
		scene.onBeforeRender = () => { read( 100, meshes[ 0 ] ); read( 102, meshes[ n - 1 ] ); };
		scene.onAfterRender = () => { read( 104, meshes[ 0 ] ); read( 106, meshes[ n >> 1 ] ); };
		frame = plain;
		frames = 4;

	} else if ( name === 'multicam' ) {

		populate( n, mats );
		meshes.forEach( ( m, i ) => {

			const k = i % 10;
			if ( k === 1 ) m.layers.set( 1 ); else if ( k === 2 ) m.layers.set( 2 ); else if ( k === 3 ) m.layers.enable( 1 ); else if ( k === 4 ) m.layers.set( 5 );
			if ( i % 77 === 6 ) m.onBeforeRender = function ( r, s, cam ) { read( 110, this ); read( 112, meshes[ ( i + 1 ) % n ] ); R.add( 114, cam.matrixWorldInverse.elements ); };

		} );
		const subs = [];
		for ( let i = 0; i < 4; i ++ ) {

			const c = new THREE.PerspectiveCamera( 40 + i * 10, 1, 0.5, 5000 );
			c.viewport = new THREE.Vector4( ( i % 2 ) * W / 2, ( i >> 1 ) * H / 2, W / 2, H / 2 );
			c.position.set( ( i - 1.5 ) * side, ( i % 2 ) * 10, side * 2 + 10 ); c.lookAt( 0, 0, 0 );
			if ( i === 1 ) c.layers.enable( 1 ); if ( i === 2 ) c.layers.set( 2 ); if ( i === 3 ) { c.layers.enable( 1 ); c.layers.enable( 2 ); }
			subs.push( c );

		}

		const array = new THREE.ArrayCamera( subs );
		array.position.copy( camera.position ); array.far = 5000; array.updateProjectionMatrix(); array.layers.enableAll();
		const rt = new THREE.WebGLRenderTarget( 128, 128 );
		const cam2 = new THREE.OrthographicCamera( - side, side, side, - side, 0.1, 5000 ); cam2.position.set( 0, 40, side * 2 ); cam2.lookAt( 0, 0, 0 ); cam2.layers.enable( 1 );
		const override = new THREE.MeshNormalMaterial();
		override.onBeforeRender = function ( r, s, c, g, object ) { read( 116, object ); const o = meshes[ ( ix( object ) * 31 ) % n ]; read( 118, o ); if ( ix( object ) % 5 === 0 ) for ( let d = 0; d < 6; d ++ ) { const q = meshes[ ( ix( object ) * 31 + d * 17 ) % n ]; q.position.z += 0.125; q.updateMatrixWorld(); } };
		frame = f => {

			moveSome( f );
			subs.forEach( ( c, i ) => { c.position.x += 0.1 * ( i + 1 ); c.updateMatrixWorld(); } );
			renderer.render( scene, array ); dump();
			renderer.setRenderTarget( rt ); renderer.render( scene, cam2 ); renderer.setRenderTarget( null ); dump();
			scene.overrideMaterial = f % 2 === 1 ? override : null;
			renderer.render( scene, camera ); dump();
			scene.overrideMaterial = null;

		};
		frames = 4;

	} else if ( name === 'mixed' ) {

		const data = new Uint8Array( 16 ).fill( 128 );
		const bg = new THREE.DataTexture( data, 2, 2 ); bg.needsUpdate = true;
		scene.background = bg;
		populate( n - 400, mats );
		const multi = [ mats[ 0 ], mats[ 1 ], mats[ 0 ], mats[ 2 ], mats[ 5 ], mats[ 1 ] ];
		for ( let i = 0; i < 100; i ++ ) { const m = new THREE.Mesh( box, multi ); grid( i * 7, 2, m.position ); m.position.z = 6; weirdScale( m ); scene.add( m ); meshes.push( m ); }
		// objects born while the matrix organ is switched off: stock Object3Ds with no slot, in a page where mv is on
		{ const cfg = globalThis.__3RS; globalThis.__3RS = { ...cfg, off: [ 'matrix' ] }; for ( let i = 0; i < 60; i ++ ) { const m = new THREE.Mesh( pick( geos ), mats[ i % 4 ] ); grid( i * 13 + 5, 2, m.position ); m.position.z = 3; m.rotation.set( rnd(), rnd(), rnd() ); scene.add( m ); meshes.push( m ); } globalThis.__3RS = cfg; }
		const sm = new THREE.SpriteMaterial( { color: 0xffaa00 } );
		for ( let i = 0; i < 100; i ++ ) { const s = new THREE.Sprite( sm ); grid( i * 11, 2, s.position ); s.position.z = 8; s.scale.set( 1 + rnd(), 0.5 + rnd(), 1 ); scene.add( s ); meshes.push( s ); }
		const im = new THREE.InstancedMesh( box, mats[ 1 ], 16 ); const tmp = new THREE.Matrix4();
		for ( let i = 0; i < 16; i ++ ) im.setMatrixAt( i, tmp.makeTranslation( i * 2 - 16, 0, 10 ) );
		im.rotation.z = 0.3; im.scale.set( 1, 2, 0.5 ); scene.add( im ); meshes.push( im );
		const lg = new THREE.BufferGeometry().setFromPoints( [ new THREE.Vector3( 0, 0, 0 ), new THREE.Vector3( 1, 1, 0 ), new THREE.Vector3( 2, 0, 1 ), new THREE.Vector3( 3, 1, 1 ) ] );
		for ( let i = 0; i < 80; i ++ ) { const l = i % 2 ? new THREE.LineSegments( lg, new THREE.LineBasicMaterial() ) : new THREE.Points( lg, new THREE.PointsMaterial( { size: 3 } ) ); grid( i * 13, 2, l.position ); l.rotation.y = rnd(); scene.add( l ); meshes.push( l ); }
		// foreign world matrices (reassigned): must take the stock path
		for ( let i = 0; i < 40; i ++ ) { const m = new THREE.Mesh( box, mats[ 3 ] ); m.matrixWorldAutoUpdate = false; m.matrixWorld = new THREE.Matrix4().makeRotationX( i ).setPosition( i - 20, - 5, 5 ); m.frustumCulled = false; scene.add( m ); meshes.push( m ); }
		// groups with renderOrder, LOD
		for ( let i = 0; i < 20; i ++ ) { const g = new THREE.Group(); g.renderOrder = i % 3; g.position.set( i - 10, 8, 4 ); g.scale.set( 1, 1 + i * 0.1, 1 ); const m = new THREE.Mesh( box, mats[ i % 6 ] ); m.position.x = 0.5; g.add( m ); scene.add( g ); meshes.push( m );
			const lod = new THREE.LOD(); lod.addLevel( new THREE.Mesh( geos[ 1 ], mats[ 0 ] ), 0 ); lod.addLevel( new THREE.Mesh( box, mats[ 1 ] ), side ); lod.position.set( i - 10, - 8, 4 ); scene.add( lod ); }
		// nested render from a hook (Reflector-like): renders the same scene with another camera into a target
		const rt = new THREE.WebGLRenderTarget( 64, 64 );
		const mirrorCam = new THREE.PerspectiveCamera( 60, 1, 0.5, 5000 ); mirrorCam.position.set( - 10, 5, side ); mirrorCam.lookAt( 0, 0, 0 );
		const mirror = new THREE.Mesh( new THREE.PlaneGeometry( 6, 6 ), new THREE.MeshBasicMaterial( { map: rt.texture } ) ); mirror.position.set( 0, 0, 12 );
		let nested = false;
		mirror.onBeforeRender = function ( r, s, cam ) {

			if ( nested ) return; nested = true;
			read( 120, meshes[ 3 ] );
			const cur = r.getRenderTarget(); this.visible = false; mirrorCam.position.x += 0.2;
			r.setRenderTarget( rt ); r.render( s, mirrorCam ); r.setRenderTarget( cur ); this.visible = true;
			read( 122, meshes[ 3 ] ); read( 124, meshes[ meshes.length - 5 ] );
			nested = false;

		};
		scene.add( mirror );
		frame = plain;

	} else if ( name === 'usercode' || name === 'userread' ) {

		// user callbacks three fires from INSIDE a draw: onBeforeCompile, customProgramCacheKey, texture.onUpdate.
		// 'usercode': they move later objects and the camera (stock picks the change up for every later object).
		// 'userread': they READ the matrices of objects drawn earlier and later in the same list (later ones must still hold the previous pass's values).
		populate( n, mats.slice( 0, 4 ), false );
		const act = name === 'usercode'
			? i => { const o = meshes[ ( i * 37 + 11 ) % n ]; o.position.z += 0.25; o.updateMatrixWorld(); camera.position.x += 0.01; camera.updateMatrixWorld(); R.add( 130, o.matrixWorld.elements ); }
			: i => { for ( let k = 0; k < n; k += 7 ) read( 132, meshes[ k ] ); };
		for ( let j = 0; j < 12; j ++ ) {

			const data = new Uint8Array( 16 ).fill( 100 + j );
			const tex = new THREE.DataTexture( data, 2, 2 ); tex.needsUpdate = true;
			if ( j % 2 === 0 ) tex.onUpdate = () => act( j ); // even: texture callback only
			const m = new THREE.MeshStandardMaterial( { map: tex, color: 0xffffff } );
			if ( j % 2 === 1 ) m.onBeforeCompile = () => act( j + 100 ); // odd: compile callbacks only
			if ( j % 4 === 3 ) m.customProgramCacheKey = () => { act( j + 200 ); return 'k' + j; };
			for ( let i = j * 5 + 2; i < n; i += 61 ) meshes[ i ].material = m;
			m.userData.tex = tex;
			mats.push( m );

		}

		frame = f => { for ( let j = 6; j < mats.length; j ++ ) if ( ( f + j ) % 2 === 0 ) mats[ j ].userData.tex.needsUpdate = true; if ( f >= 1 ) { mats[ 7 + f ].needsUpdate = true; mats[ 13 ].needsUpdate = true; } plain( f ); }; // recompiles in later frames, too
		frames = 4;

	} else if ( name === 'exposed' ) {

		// world matrices handed out to user code ( obj.matrixWorld read ) and then written in place, behind the
		// slab's back: by hooks of other objects during the main and the shadow pass, by a callback inside a draw,
		// and between frames on objects three does not update itself. Stock reads the Matrix4 as it then stands.
		renderer.shadowMap.enabled = true;
		sun.castShadow = true; sun.shadow.mapSize.set( 512, 512 );
		const sc = sun.shadow.camera; sc.left = sc.bottom = - side * 1.2; sc.right = sc.top = side * 1.2; sc.near = 1; sc.far = side * 6;
		populate( n, mats.slice( 0, 4 ), false );
		const poke = ( tag, i ) => {

			for ( let k = i % 4; k < n; k += 13 ) { const e = meshes[ k ].matrixWorld.elements; e[ 12 ] += 0.5; e[ 0 ] *= 1.25; e[ 5 ] = - e[ 5 ]; }
			R.add( tag, [ i ] );

		};
		for ( let i = 0; i < n; i ++ ) {

			const m = meshes[ i ];
			m.castShadow = true; m.receiveShadow = true;
			if ( i % 3 === 0 ) R.add( 150, m.matrixWorld.elements ); // handed out, never written
			if ( i % 97 === 4 ) m.onBeforeRender = () => poke( 152, i );
			if ( i % 89 === 7 ) m.onBeforeShadow = () => poke( 154, i );
			if ( i % 29 === 1 ) m.matrixWorldAutoUpdate = false;
			if ( i % 31 === 2 ) m.matrixAutoUpdate = false;

		}

		const data = new Uint8Array( 16 ).fill( 200 );
		const tex = new THREE.DataTexture( data, 2, 2 ); tex.needsUpdate = true; tex.onUpdate = () => poke( 156, 3 );
		const tm = new THREE.MeshStandardMaterial( { map: tex } );
		for ( let i = 9; i < n; i += 211 ) meshes[ i ].material = tm;
		scene.updateMatrixWorld();
		frame = f => {

			tex.needsUpdate = true;
			for ( let i = 0; i < n; i ++ ) {

				if ( i % 29 === 1 ) meshes[ i ].matrixWorld.elements[ 13 ] += 0.75;
				if ( i % 31 === 2 ) meshes[ i ].matrix.elements[ 12 ] -= 0.5;
				if ( i % 37 === 3 ) meshes[ i ].matrixWorld.elements[ 14 ] += 2; // overwritten by the update inside render()

			}

			plain( f );

		};

	} else if ( name === 'shadowuser' ) {

		// user code three fires from inside a SHADOW draw (attribute upload callbacks, texture.onUpdate through an
		// alpha-tested map, onBeforeCompile of a custom depth material): it reads matrices of earlier and later
		// casters, moves them, and flips visible / castShadow / layers / frustumCulled of objects later in the traversal.
		renderer.shadowMap.enabled = true;
		sun.castShadow = true; sun.shadow.mapSize.set( 512, 512 );
		const sc = sun.shadow.camera; sc.left = sc.bottom = - side * 1.2; sc.right = sc.top = side * 1.2; sc.near = 1; sc.far = side * 6;
		const point = new THREE.PointLight( 0xffeecc, 500 ); point.position.set( 0, 0, 12 ); point.castShadow = true; point.shadow.mapSize.set( 128, 128 ); scene.add( point );
		populate( n, mats.slice( 0, 4 ), false );
		for ( let i = 0; i < n; i ++ ) { const m = meshes[ i ]; m.castShadow = rnd() < 0.85; m.receiveShadow = true; if ( i % 5 === 3 && i > 10 ) meshes[ i - 1 - Math.floor( rnd() * 9 ) ].add( m ); } // some depth
		const tick = [ 0 ];
		const act = i => {

			const t = tick[ 0 ] ++;
			for ( let k = i % 7; k < n; k += 41 ) read( 140, meshes[ k ] );
			const a = meshes[ ( i * 37 + 11 + t ) % n ], b = meshes[ ( i * 53 + 29 + t ) % n ], c = meshes[ ( i * 71 + 5 + t ) % n ], d = meshes[ ( i * 13 + 2 + t ) % n ];
			a.visible = ! a.visible; b.castShadow = ! b.castShadow; c.position.z += 0.25; c.updateMatrixWorld(); d.frustumCulled = ! d.frustumCulled;
			if ( t % 3 === 0 ) meshes[ ( i * 17 + t ) % n ].layers.toggle( 0 );
			R.add( 142, [ t, i ] );

		};
		camera.fov = 12; camera.updateProjectionMatrix(); // most casters are outside the view: the shadow pass is the first to touch their geometry
		const dyn = [];
		for ( let j = 0; j < 10; j ++ ) {

			const g = box.clone(); g.attributes.position.onUpload( () => act( j ) ); dyn.push( g );
			// only meshes far to the left: outside the view, inside the shadow frusta, so the upload happens inside a shadow draw
			for ( let i = 0; i < n; i ++ ) if ( ( i % side ) < side * 0.15 && i % 5 !== 3 && i % 23 === j ) { meshes[ i ].geometry = g; meshes[ i ].frustumCulled = true; meshes[ i ].castShadow = true; }

		}

		const texMats = [];
		for ( let j = 0; j < 6; j ++ ) {

			const data = new Uint8Array( 16 ).fill( 255 );
			const tex = new THREE.DataTexture( data, 2, 2 ); tex.needsUpdate = true; tex.onUpdate = () => act( 20 + j );
			const m = new THREE.MeshStandardMaterial( { map: tex, alphaTest: 0.5 } ); m.userData.tex = tex; texMats.push( m );
			for ( let i = j * 11 + 7; i < n; i += 131 ) meshes[ i ].material = m;

		}

		const depth = new THREE.MeshDepthMaterial( { depthPacking: THREE.RGBADepthPacking } ); depth.onBeforeCompile = () => act( 40 );
		for ( let i = 50; i < n; i += 97 ) meshes[ i ].customDepthMaterial = depth;
		meshes.forEach( ( m, i ) => { if ( i % 601 === 8 ) m.onBeforeShadow = function () { read( 144, this ); read( 146, meshes[ ( i + 1 ) % n ] ); }; } );
		frame = f => {

			dyn.forEach( ( g, j ) => { if ( ( f + j ) % 2 === 0 ) g.attributes.position.needsUpdate = true; } );
			texMats.forEach( ( m, j ) => { if ( ( f + j ) % 3 === 0 ) m.userData.tex.needsUpdate = true; } );
			if ( f === 2 ) depth.needsUpdate = true;
			plain( f );

		};
		frames = 5;

	} else throw new Error( 'unknown scene ' + name );

	meshes.forEach( ( m, i ) => { m.userData.ix = i; } );

	return { frames, frame, scene, camera };

}
