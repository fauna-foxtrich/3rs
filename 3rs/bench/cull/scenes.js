// seeded scenes for the cull organ: a differential generator (every feature projectObject and the
// sort look at) and plain speed scenes. Deterministic: the same calls create the same ids in any tree.

export function prng( seed ) {

	let a = seed >>> 0;
	return function () {

		a |= 0; a = a + 0x6D2B79F5 | 0;
		let t = Math.imul( a ^ a >>> 15, 1 | a );
		t = t + Math.imul( t ^ t >>> 7, 61 | t ) ^ t;
		return ( ( t ^ t >>> 14 ) >>> 0 ) / 4294967296;

	};

}

export function makeRenderer( T, canvas ) {

	const renderer = new T.WebGLRenderer( { canvas, antialias: false } );
	renderer.setSize( 256, 256, false );
	return renderer;

}

// records what reaches the draw stage; nothing is drawn
export function capture( renderer ) {

	const rec = { list: [] };

	renderer.renderBufferDirect = function ( camera, scene, geometry, material, object, group ) {

		rec.list.push( object.id, geometry.id, material.id, group ? geometry.groups.indexOf( group ) : - 1 );

	};

	return rec;

}

// ---- differential scene -----------------------------------------------------------------------

export function diffScene( T, o ) {

	const R = prng( o.seed );
	const pick = a => a[ Math.floor( R() * a.length ) ];
	const n = o.n;
	const extent = o.extent || 60;
	const log = []; // light visits (castShadow is read by projectObject right after pushLight)

	const scene = new T.Scene();
	const camera = o.ortho ? new T.OrthographicCamera( - 30, 30, 30, - 30, 0.1, 200 ) : new T.PerspectiveCamera( 60, 1, 0.1, 300 );
	camera.position.set( 0, 0, 40 );
	camera.layers.enable( 1 );
	if ( o.reversed ) camera._reversedDepth = true;

	// geometries: shared pool; some with the sphere already computed, some not, some empty
	const geoms = [];
	for ( let i = 0; i < 12; i ++ ) {

		const g = pick( [
			() => new T.BoxGeometry( 1 + R() * 2, 1 + R(), 1 + R() ),
			() => new T.SphereGeometry( 0.5 + R(), 6, 4 ),
			() => new T.PlaneGeometry( 1 + R() * 3, 1 + R() * 3 ),
			() => new T.ConeGeometry( 1, 2, 5 )
		] )();
		if ( R() < 0.5 || o.calm ) g.computeBoundingSphere();
		if ( R() < 0.3 ) g.translate( R() * 6 - 3, R() * 6 - 3, R() * 6 - 3 );
		geoms.push( g );

	}

	geoms.push( new T.BufferGeometry() ); // no position: Sphere with radius -1 after compute
	const custom = new T.BoxGeometry();
	custom.boundingSphere = new T.Sphere( new T.Vector3( 1, 2, 3 ), 0 ); // user sphere, radius 0
	geoms.push( custom );

	const lineGeom = new T.BufferGeometry().setFromPoints( [ new T.Vector3( - 1, 0, 0 ), new T.Vector3( 1, 1, 0 ), new T.Vector3( 2, - 1, 1 ) ] );
	const pointGeom = new T.BufferGeometry().setFromPoints( [ new T.Vector3(), new T.Vector3( 1, 1, 1 ), new T.Vector3( - 1, 2, 0 ) ] );

	// materials
	const mats = [];
	for ( let i = 0; i < 10; i ++ ) mats.push( new T.MeshBasicMaterial() );
	for ( let i = 0; i < 4; i ++ ) mats.push( new T.MeshBasicMaterial( { transparent: true, opacity: 0.5 } ) );
	mats.push( new T.MeshBasicMaterial( { transparent: true, side: T.DoubleSide } ) );
	mats.push( new T.MeshBasicMaterial( { visible: false } ) );
	if ( o.transmission ) for ( let i = 0; i < 2; i ++ ) mats.push( new T.MeshPhysicalMaterial( { transmission: 0.5 + i * 0.2, side: i ? T.DoubleSide : T.FrontSide } ) );
	const lineMats = [ new T.LineBasicMaterial(), new T.LineBasicMaterial( { transparent: true } ) ];
	const pointMats = [ new T.PointsMaterial(), new T.PointsMaterial( { transparent: true } ) ];
	const spriteMats = [ new T.SpriteMaterial(), new T.SpriteMaterial( { transparent: false } ), new T.SpriteMaterial( { visible: false } ) ];

	const multiGeom = new T.BoxGeometry(); // 6 groups
	const multiMats = [ mats[ 0 ], mats[ 11 ], mats[ 0 ], null, mats[ 15 ], mats[ 2 ] ];

	const all = [], parents = [ scene ], renderables = [], lods = [];

	function place( x ) {

		const e = R() < 0.1 ? extent * 4 : extent;
		x.position.set( ( R() - 0.5 ) * e, ( R() - 0.5 ) * e, ( R() - 0.5 ) * e );
		if ( R() < 0.5 ) x.rotation.set( R() * 6, R() * 6, R() * 6 );
		const r = R();
		if ( r < 0.3 ) x.scale.set( 0.2 + R() * 3, 0.2 + R() * 3, 0.2 + R() * 3 );
		else if ( r < 0.33 ) x.scale.set( 0, 0, 0 );
		else if ( r < 0.36 ) x.scale.set( - 1, 2, 0.5 );

	}

	function flags( x ) {

		if ( R() < ( o.flat ? 0.01 : 0.08 ) ) x.visible = false;
		const r = R();
		if ( r < 0.1 ) x.layers.set( 1 ); else if ( r < 0.18 ) x.layers.set( 2 ); else if ( r < 0.22 ) x.layers.enableAll(); else if ( r < 0.24 ) x.layers.disableAll();
		if ( R() < 0.1 ) x.frustumCulled = false;
		if ( R() < 0.25 ) x.renderOrder = Math.floor( R() * 5 ) - 2;
		if ( R() < 0.01 ) x.renderOrder = R() < 0.5 ? Infinity : - 0.5;

	}

	function make() {

		let r = R();
		let x;

		// pure: only kinds the kernel decides by itself (no sprites, lights, multi-material, instanced, overrides)
		if ( o.pure && ( ( r >= 0.62 && r < 0.66 ) || ( r >= 0.82 && r < 0.90 ) || ( r >= 0.92 && r < 0.94 ) || r >= 0.96 ) ) r = 0.5;

		// flat: few, shallow groups, so most of the scene is visible
		if ( r < 0.10 ) { x = new T.Group(); ( ! o.flat || parents.length < 30 ) && parents.push( x ); }
		else if ( r < 0.14 ) { x = new T.Object3D(); ( ! o.flat || parents.length < 30 ) && parents.push( x ); }
		else if ( r < 0.62 ) { x = new T.Mesh( pick( geoms ), pick( mats ) ); ! o.flat && parents.length < 40 && R() < 0.05 && parents.push( x ); }
		else if ( r < 0.66 ) x = new T.Mesh( multiGeom, R() < 0.5 ? multiMats : [ pick( mats ), pick( mats ), pick( mats ), pick( mats ), pick( mats ), pick( mats ) ] );
		else if ( r < 0.72 ) x = new T.Line( lineGeom, pick( lineMats ) );
		else if ( r < 0.76 ) x = new T.LineSegments( lineGeom, pick( lineMats ) );
		else if ( r < 0.82 ) x = new T.Points( pointGeom, pick( pointMats ) );
		else if ( r < 0.90 ) { x = new T.Sprite( pick( spriteMats ) ); if ( R() < 0.3 ) x.center.set( R() * 3, R() * 3 ); }
		else if ( r < 0.92 ) { x = new T.Mesh( new T.BoxGeometry( R() + 0.5, 1, 1 ), new T.MeshBasicMaterial( { transparent: R() < 0.5 } ) ); if ( o.calm ) x.geometry.computeBoundingSphere(); } // own geometry and material
		else if ( r < 0.94 ) {

			x = new T.InstancedMesh( pick( geoms.slice( 0, 12 ) ), pick( mats ), 4 );
			for ( let i = 0; i < 4; i ++ ) x.setMatrixAt( i, new T.Matrix4().makeTranslation( R() * 4, R() * 4, R() * 4 ) );

		} else if ( r < 0.96 ) {

			x = new T.LOD();
			for ( let l = 0; l < 3; l ++ ) x.addLevel( new T.Mesh( pick( geoms ), pick( mats ) ), l * 25 );
			if ( R() < 0.2 ) x.autoUpdate = false;
			if ( R() < 0.3 && ! o.flat ) parents.push( x.children[ 1 ] );
			lods.push( x );

		} else if ( r < 0.97 && all.length < 4000 ) {

			x = R() < 0.5 ? new T.PointLight() : new T.DirectionalLight();
			const id = x.id; let cs = R() < 0.5;
			Object.defineProperty( x, 'castShadow', { get() { log.push( id ); return cs; }, set( v ) { cs = v; } } );

		} else if ( r < 0.975 ) {

			x = new T.Mesh( pick( geoms ), pick( mats ) );
			x.matrixWorld = new T.Matrix4(); // reassigned: off the slab
			x.matrixWorldAutoUpdate = R() < 0.5;

		} else if ( r < 0.98 ) {

			x = new T.Mesh( pick( geoms ), pick( mats ) );
			x.boundingSphere = new T.Sphere( new T.Vector3(), 1e9 ); // object-level sphere

		} else if ( r < 0.985 ) {

			x = new T.Mesh( pick( geoms ), pick( mats ) );
			x.intersectsFrustum = () => x.position.x > 0; // overridden test

		} else x = new T.Mesh( pick( geoms ), pick( mats ) );

		place( x );
		flags( x );
		return x;

	}

	for ( let i = 0; i < n; i ++ ) {

		// recent parents are likelier: deep chains as well as wide groups
		const p = o.flat && R() < 0.7 ? scene : ( R() < 0.5 ? parents[ parents.length - 1 - Math.floor( R() * Math.min( 8, parents.length ) ) ] : pick( parents ) );
		const x = make();
		p.add( x );
		all.push( x );
		if ( x.isMesh || x.isLine || x.isPoints ) renderables.push( x );

	}

	if ( o.edge ) edgeCases( T, scene, camera, R );

	// things the kernel's columns cannot see: the whole scene has to take the stock path
	if ( o.odd === 'layers' ) {

		for ( let i = 0; i < 6; i ++ ) { const x = pick( all ); x.layers = new T.Layers(); x.layers.set( i % 3 ); }
		const g = new T.Group(); g.layers = pick( all ).layers; g.renderOrder = 5; g.add( new T.Mesh( geoms[ 0 ], mats[ 12 ] ) ); scene.add( g ); // shares another object's Layers

	} else if ( o.odd === 'field' ) {

		class Hidden extends T.Mesh { visible = false; }
		class Late extends T.Mesh { renderOrder = 3; frustumCulled = false; }
		for ( let i = 0; i < 6; i ++ ) { const x = i % 2 ? new Hidden( geoms[ 1 ], mats[ 1 ] ) : new Late( geoms[ 2 ], mats[ 12 ] ); place( x ); x.add( new T.Mesh( geoms[ 3 ], mats[ 2 ] ) ); pick( parents ).add( x ); }

	} else if ( o.odd === 'order' ) {

		for ( let i = 0; i < 6; i ++ ) pick( renderables ).renderOrder = [ '2', true, '-1' ][ i % 3 ];

	} else if ( o.odd === 'children' ) {

		const x = new T.Mesh( geoms[ 0 ], mats[ 0 ] ); x.parent = scene; x.position.set( 0, 0, 10 );
		scene.frames = 0;
		scene.onAfterRender = () => { if ( ++ scene.frames === 2 ) scene.children.push( x ); if ( scene.frames === 3 ) scene.children.length -= 2; };

	} else if ( o.odd === 'getter' ) {

		// a class that answers `material` and `geometry` itself, and one whose geometry is an own property
		class Own extends T.Mesh { get material() { return mats[ 12 ]; } set material( v ) {} }
		for ( let i = 0; i < 6; i ++ ) { const x = new Own( geoms[ i ] ); place( x ); pick( parents ).add( x ); }
		for ( let i = 0; i < 6; i ++ ) { const x = new T.Mesh( geoms[ i ], mats[ i ] ); Object.defineProperty( x, 'geometry', { value: geoms[ 5 ], writable: true, enumerable: true } ); place( x ); pick( parents ).add( x ); }

	} else if ( o.odd === 'hand' ) {

		// world matrices that user code holds and writes by hand: some on objects three no longer updates
		// (the write stays), some from scene.onBeforeRender, after the renderer's own matrix pass
		const R2 = prng( o.seed + 7 );
		const some = [];
		for ( let i = 0; i < 60; i ++ ) some.push( pick( renderables ) );
		for ( let i = 0; i < 10; i ++ ) some[ i ].matrixWorldAutoUpdate = false;
		for ( let i = 40; i < 60; i ++ ) some[ i ].matrixWorld; // only read
		if ( o.noauto ) scene.matrixWorldAutoUpdate = false;

		scene.onBeforeRender = () => {

			for ( let i = 0; i < 40; i += 2 ) {

				const e = some[ i ].matrixWorld.elements;
				e[ 12 + ( i % 3 ) ] += ( R2() - 0.5 ) * 80;
				if ( i % 8 === 0 ) e[ 0 ] *= 0.5 + R2();

			}

		};

	} else if ( o.odd === 'stockborn' ) {

		// objects born while the matrix organ is switched off are stock objects, in the same scene
		const keep = globalThis.__3RS;
		globalThis.__3RS = { ...( keep || {} ), off: [ 'matrix' ] };
		for ( let i = 0; i < 6; i ++ ) { const x = new T.Mesh( pick( geoms ), pick( mats ) ); place( x ); x.add( new T.Mesh( pick( geoms ), pick( mats ) ) ); pick( parents ).add( x ); all.push( x ); renderables.push( x ); }
		globalThis.__3RS = keep;

	}
	if ( o.nan ) {

		const g = new T.BufferGeometry().setFromPoints( [ new T.Vector3( NaN, 0, 0 ) ] );
		g.boundingSphere = new T.Sphere( new T.Vector3( NaN, 0, 0 ), NaN );
		for ( let i = 0; i < 5; i ++ ) { const x = new T.Mesh( g, pick( mats ) ); x.frustumCulled = i % 2 === 0; pick( parents ).add( x ); }
		const y = new T.Mesh( pick( geoms ), pick( mats ) ); y.renderOrder = NaN; scene.add( y );

	}

	// a deterministic mutation step between frames
	function mutate( step ) {

		const k = Math.max( 4, Math.floor( n / 50 ) );

		for ( let i = 0; i < k; i ++ ) {

			const x = pick( all );
			let r = R();
			if ( o.calm && r >= 0.90 && ( r < 0.93 || r >= 0.96 ) ) r = 0.3; // calm: no new geometries, no sphere edits

			if ( r < 0.15 ) x.visible = ! x.visible;
			else if ( r < 0.25 ) x.layers.toggle( Math.floor( R() * 3 ) );
			else if ( r < 0.45 ) place( x );
			else if ( r < 0.55 ) x.renderOrder = Math.floor( R() * 5 ) - 2;
			else if ( r < 0.60 ) x.frustumCulled = ! x.frustumCulled;
			else if ( r < 0.70 ) { const y = pick( renderables ); if ( y.isMesh && ! Array.isArray( y.material ) ) { y.geometry = pick( geoms ); } }
			else if ( r < 0.78 ) { const y = pick( renderables ); if ( y.isMesh && ! y.isInstancedMesh ) y.material = R() < 0.2 && ! o.pure ? multiMats : pick( mats ); if ( Array.isArray( y.material ) ) y.geometry = multiGeom; }
			else if ( r < 0.84 ) { const p = pick( parents ); let a = p, loop = false; while ( a ) { if ( a === x ) loop = true; a = a.parent; } if ( ! loop && ! ( x.parent && x.parent.isLOD ) ) p.add( x ); }
			else if ( r < 0.88 ) { if ( x.parent && ! x.parent.isLOD && ! x.isLOD ) x.removeFromParent(); }
			else if ( r < 0.90 ) { if ( x.parent === null && ! x.isLOD ) scene.add( x ); }
			else if ( r < 0.93 ) { const y = new T.Mesh( new T.SphereGeometry( R() + 0.2, 4, 3 ), pick( mats ) ); place( y ); pick( parents ).add( y ); all.push( y ); renderables.push( y ); }
			else if ( r < 0.96 ) { const m = pick( mats ); const q = R(); if ( q < 0.4 ) m.transparent = ! m.transparent; else if ( q < 0.7 ) m.visible = ! m.visible; else if ( m.isMeshPhysicalMaterial ) m.transmission = m.transmission > 0 ? 0 : 0.6; }
			else {

				const g = pick( geoms ); const q = R();
				if ( q < 0.3 ) g.boundingSphere = null;
				else if ( q < 0.6 && g.boundingSphere ) g.boundingSphere.radius *= 0.25 + R();
				else if ( q < 0.8 ) g.boundingSphere = new T.Sphere( new T.Vector3( R(), R(), R() ), R() * 5 );
				else if ( g.attributes.position ) { g.translate( R() - 0.5, 0, 0 ); }

			}

		}

		if ( o.noauto && step % 2 === 0 ) scene.updateMatrixWorld();
		camera.position.set( ( R() - 0.5 ) * 20, ( R() - 0.5 ) * 20, 30 + R() * 30 );
		camera.rotation.set( ( R() - 0.5 ) * 0.5, ( R() - 0.5 ) * 0.5, 0 );
		if ( step % 3 === 2 ) camera.layers.toggle( 2 );

	}

	return { scene, camera, mutate, log, lods, all };

}

// spheres on, and within a few ulp of, a frustum plane: the cull decision turns on the last bit
function edgeCases( T, scene, camera, R ) {

	const f64 = new Float64Array( 1 ), u64 = new BigUint64Array( f64.buffer );
	const nudge = ( v, k ) => { f64[ 0 ] = v; u64[ 0 ] += BigInt( v > 0 ? k : - k ); return f64[ 0 ]; };

	camera.updateMatrixWorld();
	camera.updateProjectionMatrix();
	const frustum = new T.Frustum().setFromProjectionMatrix( new T.Matrix4().multiplyMatrices( camera.projectionMatrix, camera.matrixWorldInverse ) );
	const mat = new T.MeshBasicMaterial();

	for ( let i = 0; i < 600; i ++ ) {

		const plane = frustum.planes[ i % 6 ];
		const radius = [ 1, 0.1 + R() * 3, 0, 1e-200, 1e-140, 1e150, - 1, - ( 0.5 + R() ) ][ i % 8 ];
		const scale = [ 1, 0.5 + R() * 4, 1, 1e-3, 1, 1, 1, 2 ][ ( i >> 3 ) % 8 ];
		const g = new T.BufferGeometry();
		g.boundingSphere = new T.Sphere( new T.Vector3(), radius );
		const x = new T.Mesh( g, mat );
		x.scale.setScalar( scale );
		// a point at signed distance -radius*scale from the plane, then a few ulp either way
		const p = new T.Vector3( ( R() - 0.5 ) * 4, ( R() - 0.5 ) * 4, - 20 - R() * 10 );
		const d = plane.distanceToPoint( p );
		const target = - radius * scale;
		p.addScaledVector( plane.normal, target - d );
		if ( i % 2 === 0 ) {

			const axis = [ 'x', 'y', 'z' ][ i % 3 ];
			p[ axis ] = nudge( p[ axis ], ( i % 7 ) - 3 );

		} else {

			// a relative distance from the plane of the order of rounding error and a little more
			// (these straddled the guard band the kernel had before it could take an exact sqrt)
			const rel = [ 0.5e-14, 0.9e-14, 1.1e-14, 2e-14, 1e-13, 1e-12, 1e-9 ][ ( i >> 1 ) % 7 ] * ( ( i >> 4 ) % 2 ? 1 : - 1 );
			p.addScaledVector( plane.normal, Math.abs( target ) * rel );

		}
		x.position.copy( p );
		scene.add( x );

	}

}

// ---- speed scene ------------------------------------------------------------------------------

// n meshes, a fraction `inside` of them in the frustum, the rest behind the camera.
// shared: 4 geometries, 8 opaque + 2 transparent materials (10% of the meshes transparent)
// unique: every mesh has its own geometry and material
export function speedScene( T, o ) {

	const R = prng( o.seed || 1 );
	const scene = new T.Scene();
	const camera = new T.PerspectiveCamera( 60, 1, 0.1, 1000 );
	camera.position.set( 0, 0, 0 );

	const geoms = [ new T.BoxGeometry(), new T.SphereGeometry( 0.5, 6, 4 ), new T.PlaneGeometry(), new T.ConeGeometry( 0.5, 1, 5 ) ];
	const opaque = [], transparent = [];
	for ( let i = 0; i < 8; i ++ ) opaque.push( new T.MeshBasicMaterial() );
	for ( let i = 0; i < 2; i ++ ) transparent.push( new T.MeshBasicMaterial( { transparent: true, opacity: 0.5 } ) );

	let parent = scene;

	// shuffled: every mesh its own material as before, but the materials are made first and handed out in a
	// random order, so material ids do not ascend in traversal order
	let pool = null;

	if ( o.shuffled ) {

		pool = [];
		for ( let i = 0; i < o.n; i ++ ) pool.push( new T.MeshBasicMaterial() );
		for ( let i = o.n - 1; i > 0; i -- ) { const j = Math.floor( R() * ( i + 1 ) ); const t = pool[ i ]; pool[ i ] = pool[ j ]; pool[ j ] = t; }

	}

	for ( let i = 0; i < o.n; i ++ ) {

		if ( o.groups && i % 10 === 0 ) { parent = new T.Group(); scene.add( parent ); }

		const tr = R() < 0.1;
		const g = o.unique ? new T.BoxGeometry() : geoms[ Math.floor( R() * 4 ) ];
		if ( pool !== null ) pool[ i ].transparent = tr;
		const m = pool !== null ? pool[ i ] : o.unique ? new T.MeshBasicMaterial( { transparent: tr } ) : ( tr ? transparent[ Math.floor( R() * 2 ) ] : opaque[ Math.floor( R() * 8 ) ] );
		// arrays: a one-element material array (stock per object in the organ); sprites: Sprites (the same)
		const x = o.sprites ? new T.Sprite( m ) : new T.Mesh( g, o.arrays && ( o.arrays === true || R() < o.arrays ) ? [ m ] : m );
		const z = - ( 5 + R() * 400 );
		const s = Math.abs( z ) * 0.5;

		if ( R() < o.inside ) x.position.set( ( R() - 0.5 ) * s, ( R() - 0.5 ) * s, z );
		else x.position.set( ( R() - 0.5 ) * s, ( R() - 0.5 ) * s, - z + 5 );

		x.rotation.set( R(), R(), R() );
		parent.add( x );

	}

	return { scene, camera };

}

// CPU time of the visibility + sort phase: from scene.onBeforeRender (called just before the
// render state / frustum setup and projectObject) to renderer.info.reset() (called right after the
// sort and background.addToRenderList). No edits to three are needed to observe it.
export function timePhase( renderer, scene, camera, warm, frames ) {

	let t0 = 0, dt = 0;
	const reset = renderer.info.reset;
	scene.onBeforeRender = () => { t0 = performance.now(); };
	renderer.info.reset = function () { dt = performance.now() - t0; reset.call( this ); };

	for ( let i = 0; i < warm; i ++ ) renderer.render( scene, camera );

	const samples = [];
	for ( let i = 0; i < frames; i ++ ) { renderer.render( scene, camera ); samples.push( dt ); }

	renderer.info.reset = reset;
	scene.onBeforeRender = () => {};
	samples.sort( ( a, b ) => a - b );
	return { median: samples[ samples.length >> 1 ], min: samples[ 0 ], p90: samples[ Math.floor( samples.length * 0.9 ) ] };

}
