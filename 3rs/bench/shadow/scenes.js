// seeded shadowed scenes for the shadow organ: a differential generator (everything WebGLShadowMap's
// walk looks at) and plain speed scenes. Deterministic: the same calls build the same scene in any tree.

export function prng( seed ) {

	let a = seed >>> 0;
	return function () {

		a |= 0; a = a + 0x6D2B79F5 | 0;
		let t = Math.imul( a ^ a >>> 15, 1 | a );
		t = t + Math.imul( t ^ t >>> 7, 61 | t ) ^ t;
		return ( ( t ^ t >>> 14 ) >>> 0 ) / 4294967296;

	};

}

function makeLight( T, kind, j, extent, mapSize ) {

	let light;
	const a = j * 1.7 + 0.4;

	if ( kind === 'dir' ) {

		light = new T.DirectionalLight( 0xffffff, 1.5 );
		light.position.set( Math.cos( a ) * extent * 0.4, extent * 0.9, Math.sin( a ) * extent * 0.4 );
		const c = light.shadow.camera, h = extent * 0.55; // smaller than the scene: casters fall outside
		c.left = - h; c.right = h; c.bottom = - h; c.top = h; c.near = 1; c.far = extent * 3;

	} else if ( kind === 'spot' ) {

		light = new T.SpotLight( 0xffeedd, 3000, 0, 0.5, 0.3, 1.2 );
		light.position.set( Math.cos( a ) * extent * 0.6, extent * 0.7, Math.sin( a ) * extent * 0.6 );
		light.shadow.camera.near = 1; light.shadow.camera.far = extent * 3;

	} else {

		light = new T.PointLight( 0xddeeff, 3000, 0, 1.2 );
		light.position.set( Math.cos( a ) * extent * 0.2, extent * 0.25, Math.sin( a ) * extent * 0.2 );
		light.shadow.camera.near = 0.5; light.shadow.camera.far = extent * 0.8; // casters beyond far

	}

	light.castShadow = true;
	light.shadow.mapSize.set( mapSize, mapSize );
	return light;

}

function skinned( T, material ) {

	const g = new T.CylinderGeometry( 0.4, 0.4, 2, 6, 4 );
	const pos = g.attributes.position, si = [], sw = [];

	for ( let i = 0; i < pos.count; i ++ ) {

		const w = ( pos.getY( i ) + 1 ) / 2;
		si.push( 0, 1, 0, 0 ); sw.push( 1 - w, w, 0, 0 );

	}

	g.setAttribute( 'skinIndex', new T.Uint16BufferAttribute( si, 4 ) );
	g.setAttribute( 'skinWeight', new T.Float32BufferAttribute( sw, 4 ) );
	const b0 = new T.Bone(), b1 = new T.Bone();
	b0.position.y = - 1; b1.position.y = 2; b0.add( b1 );
	const mesh = new T.SkinnedMesh( g, material );
	mesh.add( b0 );
	mesh.bind( new T.Skeleton( [ b0, b1 ] ) );
	mesh.userData.bone = b1;
	return mesh;

}

/**
 * o: { seed, n, lights: [ 'dir' | 'spot' | 'point', ... ], type: 'pcf' | 'basic' | 'vsm', extent,
 *      hooks, csm, manual (shadow.autoUpdate=false on the lights, needsUpdate now and then), mapAuto
 *      (shadowMap.autoUpdate=false), odd (class field named castShadow), typeFlip, mapSize, hand (world
 *      matrices written by hand), idBase (subtracted from the material ids the hooks log) }
 */
export function diffScene( T, renderer, o ) {

	const R = prng( o.seed );
	const pick = a => a[ Math.floor( R() * a.length ) ];
	const n = o.n, extent = o.extent || 60;

	renderer.shadowMap.enabled = true;
	renderer.shadowMap.type = o.type === 'vsm' ? T.VSMShadowMap : ( o.type === 'basic' ? T.BasicShadowMap : T.PCFShadowMap );
	if ( o.clip ) { renderer.localClippingEnabled = true; }

	const scene = new T.Scene();
	const camera = new T.PerspectiveCamera( 55, 16 / 9, 0.5, extent * 4 );
	camera.position.set( extent * 0.8, extent * 0.6, extent * 0.8 );
	camera.lookAt( 0, 0, 0 );
	camera.layers.enable( 1 );

	scene.add( new T.AmbientLight( 0xffffff, 0.3 ) );

	const lights = o.lights.map( ( kind, j ) => {

		const light = makeLight( T, kind, j, extent, o.mapSize || 256 );
		if ( j % 2 === 1 ) light.shadow.camera.layers.enable( 2 ); // this light's shadow camera has its own layers: 0 and 2
		if ( o.manual ) light.shadow.autoUpdate = false;
		scene.add( light );
		if ( light.target ) scene.add( light.target );
		return light;

	} );

	if ( o.mapAuto ) renderer.shadowMap.autoUpdate = false;

	const geoms = [ new T.BoxGeometry( 1, 1, 1 ), new T.SphereGeometry( 0.6, 6, 4 ), new T.ConeGeometry( 0.5, 1.2, 5 ), new T.TetrahedronGeometry( 0.7 ), new T.TorusGeometry( 0.5, 0.2, 4, 6 ) ];
	const grouped = new T.BoxGeometry( 1, 1, 1 ); // six groups, materialIndex 0..5
	const lineGeom = new T.BufferGeometry().setFromPoints( [ new T.Vector3( - 1, 0, 0 ), new T.Vector3( 0, 1, 0 ), new T.Vector3( 1, 0, 0 ) ] );

	const tex = new T.DataTexture( new Uint8Array( [ 255, 255, 255, 255, 0, 0, 0, 0, 0, 0, 0, 0, 255, 255, 255, 255 ] ), 2, 2 );
	tex.needsUpdate = true;

	const mats = [
		new T.MeshStandardMaterial( { color: 0xcc8844 } ),
		new T.MeshLambertMaterial( { color: 0x4488cc } ),
		new T.MeshPhongMaterial( { color: 0x88cc44, side: T.DoubleSide } ),
		new T.MeshStandardMaterial( { color: 0xcc44aa, side: T.BackSide } ),
		new T.MeshLambertMaterial( { color: 0xaaaaaa, shadowSide: T.FrontSide } ),
		new T.MeshStandardMaterial( { color: 0x44ccaa, wireframe: true } ),
		new T.MeshLambertMaterial( { color: 0xffffff, map: tex, alphaTest: 0.5 } ), // a depth material variant of its own
		new T.MeshLambertMaterial( { color: 0xff0000, visible: false } ),
		new T.MeshBasicMaterial( { color: 0x999944, transparent: true, opacity: 0.6 } ),
		new T.MeshStandardMaterial( { color: 0x777777, alphaToCoverage: true } )
	];

	if ( o.clip ) mats.push( new T.MeshLambertMaterial( { color: 0x33ff33, clipShadows: true, clippingPlanes: [ new T.Plane( new T.Vector3( 0, - 1, 0 ), 3 ) ] } ) );

	const lineMat = new T.LineBasicMaterial( { color: 0xffffff } ), pointsMat = new T.PointsMaterial( { color: 0xffffff, size: 2 } );
	const customDepth = new T.MeshDepthMaterial( { depthPacking: T.RGBADepthPacking, side: T.DoubleSide } );
	const customDistance = new T.MeshDistanceMaterial();

	const floor = new T.Mesh( new T.PlaneGeometry( extent * 2.2, extent * 2.2 ), new T.MeshStandardMaterial( { color: 0x666666 } ) );
	floor.rotation.x = - Math.PI / 2; floor.position.y = - 2; floor.receiveShadow = true;
	scene.add( floor );

	class OddMesh extends T.Mesh { castShadow = true; } // shadows the accessor: the scene is stock's

	const objects = [], groups = [ scene ], log = [], hand = [];
	let hookCount = 0;

	const place = m => {

		m.position.set( ( R() - 0.5 ) * extent * 2, R() * extent * 0.3, ( R() - 0.5 ) * extent * 2 );
		m.rotation.set( R() * 3, R() * 3, R() * 3 );
		const s = 0.5 + R() * 1.5; m.scale.set( s, s * ( 0.5 + R() ), s );

	};

	const flags = m => {

		m.castShadow = R() < 0.7;
		m.receiveShadow = R() < 0.5;
		const r = R();
		if ( r < 0.05 ) m.layers.set( 1 ); else if ( r < 0.10 ) m.layers.set( 2 ); else if ( r < 0.13 ) m.layers.enableAll(); else if ( r < 0.15 ) m.layers.disableAll();
		if ( R() < 0.04 ) m.visible = false;
		if ( R() < 0.06 ) m.frustumCulled = false;

	};

	const make = () => {

		const r = R();
		let m;

		if ( r < 0.05 ) {

			m = new T.Group();
			if ( R() < 0.15 ) m.visible = false;
			m.position.set( ( R() - 0.5 ) * 6, 0, ( R() - 0.5 ) * 6 );
			groups.push( m );
			return m;

		} else if ( r < 0.07 ) m = new T.Line( lineGeom, lineMat );
		else if ( r < 0.09 ) m = new T.Points( lineGeom, pointsMat );
		else if ( r < 0.12 ) m = new T.Mesh( grouped, [ mats[ 0 ], mats[ 1 ], o.type === 'pcf' && ! o.typeFlip ? null : mats[ 3 ], mats[ 7 ], mats[ 6 ], mats[ 2 ] ] );
		else if ( r < 0.13 ) {

			m = new T.InstancedMesh( pick( geoms ), pick( mats ), 3 );
			for ( let i = 0; i < 3; i ++ ) m.setMatrixAt( i, new T.Matrix4().makeTranslation( i * 1.5, 0, 0 ) );

		} else if ( r < 0.135 ) m = skinned( T, mats[ 0 ] );
		else if ( r < 0.14 ) { m = new T.Sprite( new T.SpriteMaterial( { color: 0xffffff } ) ); }
		else if ( r < 0.145 ) { m = new T.Object3D(); }
		else if ( r < 0.15 && o.lod ) {

			m = new T.LOD();
			m.addLevel( new T.Mesh( geoms[ 1 ], mats[ 0 ] ), 0 );
			m.addLevel( new T.Mesh( geoms[ 0 ], mats[ 1 ] ), extent );
			m.levels.forEach( l => { l.object.castShadow = true; } );

		} else if ( r < 0.155 && o.odd ) m = new OddMesh( pick( geoms ), pick( mats ) );
		else m = new T.Mesh( pick( geoms ), pick( mats ) );

		place( m );
		if ( ! ( m instanceof OddMesh ) ) flags( m );

		if ( m.isMesh && R() < 0.03 ) { m.customDepthMaterial = customDepth; m.customDistanceMaterial = customDistance; }

		// user code reads the world matrix and later writes into it by hand (the seam calls it handed out)
		if ( o.hand && m.isMesh && ! m.isSkinnedMesh && R() < 0.1 ) { m.updateMatrix(); m.matrixAutoUpdate = false; hand.push( m ); }

		if ( o.hooks && m.isMesh && R() < o.hooks ) {

			// user code inside the walk: it records, and it changes what stock has not walked yet
			const id = hookCount ++;
			m.onBeforeShadow = function ( rnd, obj, cam, shadowCam, geometry, depthMaterial, group ) {

				log.push( 'b', id, depthMaterial.id - ( o.idBase || 0 ), group ? 1 : 0 );
				const victim = objects[ ( id * 7919 + log.length ) % objects.length ];
				if ( id % 3 === 0 ) victim.visible = ! victim.visible;
				else if ( id % 3 === 1 ) victim.castShadow = ! victim.castShadow;
				else victim.position.y += 0.25, victim.updateMatrixWorld();

			};

			if ( id % 2 === 0 ) m.onAfterShadow = function () { log.push( 'a', id ); };

		}

		objects.push( m );
		return m;

	};

	for ( let i = 0; i < n; i ++ ) {

		const parent = R() < 0.25 ? pick( groups ) : scene;
		parent.add( make() );

	}

	let f = 0;

	const mutate = () => {

		f ++;
		const k = Math.max( 4, Math.floor( objects.length * 0.02 ) );

		for ( let j = 0; j < k; j ++ ) {

			const m = pick( objects ), r = R();
			if ( r < 0.35 ) { m.position.x += ( R() - 0.5 ) * 8; m.position.z += ( R() - 0.5 ) * 8; m.rotation.y += 0.3; }
			else if ( r < 0.5 ) m.visible = ! m.visible;
			else if ( r < 0.65 ) m.castShadow = ! m.castShadow;
			else if ( r < 0.72 ) m.receiveShadow = ! m.receiveShadow;
			else if ( r < 0.8 ) m.layers.toggle( pick( [ 0, 1, 2 ] ) );
			else if ( r < 0.85 ) m.frustumCulled = ! m.frustumCulled;
			else if ( r < 0.9 ) { if ( m.parent ) { const g = pick( groups ); let a = g, cyc = false; while ( a ) { if ( a === m ) cyc = true; a = a.parent; } if ( ! cyc ) g.add( m ); } }
			else if ( r < 0.93 ) { if ( m.parent ) m.parent.remove( m ); else scene.add( m ); }
			else if ( r < 0.96 && m.isMesh && ! m.isSkinnedMesh && ! m.isInstancedMesh && ! Array.isArray( m.material ) ) m.material = pick( mats );
			else if ( m.isMesh && ! m.isSkinnedMesh && ! m.isInstancedMesh && m.geometry !== grouped ) m.geometry = pick( geoms );

		}

		for ( let j = 0; j < hand.length; j ++ ) if ( ( j + f ) % 3 === 0 ) { const e = hand[ j ].matrixWorld.elements; e[ 12 ] += 3; e[ 13 ] += 1; }

		for ( const m of objects ) if ( m.userData.bone ) m.userData.bone.rotation.z = Math.sin( f * 0.7 ) * 0.5;

		if ( f % 3 === 0 ) { const m = make(); scene.add( m ); }

		lights.forEach( ( light, j ) => {

			light.position.x += Math.sin( f + j ) * 2;
			light.position.z += Math.cos( f * 0.7 + j ) * 2;

			if ( o.csm && light.isDirectionalLight ) {

				// what the cascaded-shadow addons do each frame: refit and move the light's shadow camera
				const c = light.shadow.camera, h = extent * ( 0.15 + 0.12 * ( ( f + j ) % 4 ) );
				c.left = - h; c.right = h; c.top = h; c.bottom = - h; c.updateProjectionMatrix();
				light.target.position.set( Math.sin( f * 0.5 ) * extent * 0.3, 0, Math.cos( f * 0.4 + j ) * extent * 0.3 );

			}

			if ( o.manual && ( f + j ) % 3 === 0 ) light.shadow.needsUpdate = true;
			if ( f === 4 && j === 0 && o.lights.length > 1 ) light.castShadow = false;
			if ( f === 6 && j === 0 ) light.castShadow = true;

		} );

		if ( o.mapAuto && f % 2 === 0 ) renderer.shadowMap.needsUpdate = true;
		if ( o.typeFlip && f === 3 ) renderer.shadowMap.type = renderer.shadowMap.type === T.VSMShadowMap ? T.PCFShadowMap : T.VSMShadowMap;
		if ( f % 4 === 0 ) camera.layers.toggle( 1 );

		camera.position.x += 1.5; camera.lookAt( 0, 0, 0 );

	};

	return { scene, camera, mutate, log, objects };

}

// ---- speed scenes ------------------------------------------------------------------------------
// n casters on a grid, one shared geometry class set and materials, every caster castShadow + receiveShadow

export function speedScene( T, renderer, o ) {

	const R = prng( 7 );
	const n = o.n, side = Math.ceil( Math.sqrt( n ) ), spacing = 2, extent = side * spacing;

	renderer.shadowMap.enabled = true;
	renderer.shadowMap.type = T.PCFShadowMap;

	const scene = new T.Scene();
	const camera = new T.PerspectiveCamera( 50, 1, 1, extent * 6 );
	camera.position.set( 0, extent * 1.1, extent * 0.9 );
	camera.lookAt( 0, 0, 0 );
	scene.add( new T.AmbientLight( 0xffffff, 0.3 ) );

	const lights = [];

	if ( o.lights === 'dir' ) {

		const l = new T.DirectionalLight( 0xffffff, 2 );
		l.position.set( extent * 0.3, extent, extent * 0.2 );
		const c = l.shadow.camera, h = extent * 0.75;
		c.left = - h; c.right = h; c.bottom = - h; c.top = h; c.near = 1; c.far = extent * 3;
		lights.push( l );

	} else if ( o.lights === 'spot4' ) {

		for ( let j = 0; j < 4; j ++ ) {

			const l = new T.SpotLight( 0xffffff, extent * extent, 0, 0.6, 0.3, 1 );
			l.position.set( ( j & 1 ? 1 : - 1 ) * extent * 0.5, extent * 0.8, ( j & 2 ? 1 : - 1 ) * extent * 0.5 );
			l.shadow.camera.near = 1; l.shadow.camera.far = extent * 3;
			lights.push( l );

		}

	} else {

		const l = new T.PointLight( 0xffffff, extent * extent, 0, 1 );
		l.position.set( 0, extent * 0.3, 0 );
		l.shadow.camera.near = 0.5; l.shadow.camera.far = extent * 3;
		lights.push( l );

	}

	for ( const l of lights ) { l.castShadow = true; l.shadow.mapSize.set( 1024, 1024 ); scene.add( l ); if ( l.target ) scene.add( l.target ); }

	const geoms = [ new T.BoxGeometry( 1, 1, 1 ), new T.SphereGeometry( 0.6, 8, 6 ), new T.ConeGeometry( 0.5, 1.2, 8 ), new T.TorusGeometry( 0.5, 0.2, 6, 8 ) ];
	const mats = [];
	for ( let i = 0; i < 8; i ++ ) mats.push( new T.MeshLambertMaterial( { color: new T.Color().setHSL( i / 8, 0.6, 0.5 ) } ) );

	const floor = new T.Mesh( new T.PlaneGeometry( extent * 1.2, extent * 1.2 ), new T.MeshLambertMaterial( { color: 0x666666 } ) );
	floor.rotation.x = - Math.PI / 2; floor.position.y = - 1; floor.receiveShadow = true;
	scene.add( floor );

	const meshes = [];

	for ( let i = 0; i < n; i ++ ) {

		const m = new T.Mesh( geoms[ Math.floor( R() * 4 ) ], mats[ Math.floor( R() * 8 ) ] );
		m.position.set( ( ( i % side ) - side / 2 ) * spacing, R() * 2, ( Math.floor( i / side ) - side / 2 ) * spacing );
		m.rotation.set( R() * 3, R() * 3, 0 );
		m.castShadow = true; m.receiveShadow = true;
		scene.add( m ); meshes.push( m );

	}

	// a tenth of the casters move every frame
	const moving = meshes.filter( ( m, i ) => i % 10 === 0 );
	let f = 0;
	const mutate = () => { f ++; for ( let i = 0; i < moving.length; i ++ ) moving[ i ].rotation.y = f * 0.05 + i; };

	return { scene, camera, mutate };

}
