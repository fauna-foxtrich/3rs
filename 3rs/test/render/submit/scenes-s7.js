// Scenes for the render seam S7 (shadow draws through the replay; 3rs/reports/render-s7.md), run by this directory's
// run.mjs beside organ/mv's scenes and S6's hookbits. Same contract: build( THREE, name, n, renderer, R ) ->
// { frames, frame( f ) }; `R` records.
//
// shadowruns (PCF) / shadowvsm (VSM): a sun, a spot and a point light cast shadows (the point light's distance
// material is never continued: modelMatrix). Long runs of casters that share a depth material, broken and re-joined in
// every way the continuation has to notice:
//   - source materials that differ but give the same depth material (Standard / Lambert): getDepthMaterial runs,
//     the run goes on; others that give another side (DoubleSide, BackSide, shadowSide), a cached variant (map +
//     alphaTest), a version bump of the shared depth material (alphaTest > 0 without a map), wireframe, an invisible
//     material, a material array, a customDepthMaterial
//   - geometries: indexed, non-indexed, a drawRange, a morph target, an InstancedMesh, a Line (not a Mesh)
//   - front-face flips (negative scale), coincident casters (no upload), a zero scale
//   frame 1  an onBeforeShadow assigned to a caster in the middle of a run, after the first render
//   frame 2  an upload callback on a geometry first drawn by the shadow pass (user code inside objects.update):
//            it reads matrices and moves the next caster; the hook of frame 1 deleted again
//   frame 3  the late geometry's position attribute re-uploaded (the callback again, now in a run's objects.update);
//            the alphaTest material at 0 (no version bump at the switch any more), a material's side changed, a
//            drawRange changed
//   frame 4  an index re-uploaded with an upload callback (user code inside bindingStates.setup, in a run);
//            receiveShadow shuffled; casters moved
//   frame 5  plain

export const SCENES = { shadowruns: [ 3000 ], shadowvsm: [ 1500 ] };

export function build( THREE, name, n, renderer, R ) {

	let seed = 24680;
	const rnd = () => ( seed = ( seed * 1664525 + 1013904223 ) >>> 0 ) / 4294967296;
	const W = 640, H = 360;

	const scene = new THREE.Scene();
	scene.background = new THREE.Color( 0x202428 );
	const camera = new THREE.PerspectiveCamera( 50, W / H, 0.5, 5000 );
	const side = Math.ceil( Math.sqrt( n ) );
	camera.position.set( 3, - 2, side * 2.3 + 10 );
	camera.lookAt( 0, 0, 0 );
	scene.add( new THREE.AmbientLight( 0xffffff, 0.4 ) );
	renderer.shadowMap.enabled = true;
	if ( name === 'shadowvsm' ) renderer.shadowMap.type = THREE.VSMShadowMap;

	const sun = new THREE.DirectionalLight( 0xffffff, 2 );
	sun.position.set( side * 0.3, side * 0.4, side * 1.5 );
	sun.castShadow = true; sun.shadow.mapSize.set( 256, 256 );
	const sc = sun.shadow.camera; sc.left = sc.bottom = - side * 1.2; sc.right = sc.top = side * 1.2; sc.near = 1; sc.far = side * 6;
	scene.add( sun );
	const spot = new THREE.SpotLight( 0xffffff, 500, 0, 0.6 ); spot.position.set( - side, side, side * 1.5 ); spot.castShadow = true; spot.shadow.mapSize.set( 128, 128 ); scene.add( spot );
	const point = new THREE.PointLight( 0xffeecc, 500 ); point.position.set( 0, 0, 12 ); point.castShadow = true; point.shadow.mapSize.set( 64, 64 ); scene.add( point );

	const tex = new THREE.DataTexture( new Uint8Array( [ 255, 255, 255, 255, 0, 0, 0, 0, 255, 255, 255, 255, 0, 0, 0, 0 ] ), 2, 2 );
	tex.needsUpdate = true;
	const A = new THREE.MeshStandardMaterial( { color: 0x88aacc } );
	const B = new THREE.MeshLambertMaterial( { color: 0xcc8844 } );
	const B2 = new THREE.MeshPhongMaterial( { color: 0x44cc88 } );
	const DBL = new THREE.MeshStandardMaterial( { color: 0x8888ff, side: THREE.DoubleSide } );
	const BACK = new THREE.MeshLambertMaterial( { color: 0xff8888, side: THREE.BackSide } );
	const SHS = new THREE.MeshStandardMaterial( { color: 0xffff88 } ); SHS.shadowSide = THREE.FrontSide;
	const MAPT = new THREE.MeshStandardMaterial( { color: 0xffffff, map: tex, alphaTest: 0.5 } );
	const ALT = new THREE.MeshStandardMaterial( { color: 0x88ffff, alphaTest: 0.3 } );
	const WIRE = new THREE.MeshBasicMaterial( { color: 0xffffff, wireframe: true } );
	const HIDE = new THREE.MeshStandardMaterial( { color: 0x000000 } ); HIDE.visible = false;
	const LINE = new THREE.LineBasicMaterial( { color: 0xffffff } );
	const depthCustom = new THREE.MeshDepthMaterial( { depthPacking: THREE.RGBADepthPacking } );

	const box = new THREE.BoxGeometry( 1, 1, 1 ), ball = new THREE.SphereGeometry( 0.6, 6, 4 );
	const flat = box.toNonIndexed();
	const ranged = new THREE.BoxGeometry( 1, 1, 1 ); ranged.setDrawRange( 6, 18 );
	const morph = new THREE.BoxGeometry( 1, 1, 1 );
	morph.morphAttributes.position = [ morph.attributes.position.clone() ];
	const late = new THREE.BoxGeometry( 0.8, 0.8, 0.8 ); // first drawn in frame 2
	const lineGeo = new THREE.BufferGeometry().setFromPoints( [ new THREE.Vector3( 0, 0, 0 ), new THREE.Vector3( 1, 1, 0 ) ] );

	const read = ( tag, o ) => { R.add( tag, o.modelViewMatrix.elements ); R.add( tag + 1, o.normalMatrix.elements ); };
	const meshes = [];

	function place( m, i ) {

		m.position.set( ( ( i % side ) - ( side - 1 ) / 2 ) * 2, ( Math.floor( i / side ) - ( side - 1 ) / 2 ) * 2, ( rnd() - 0.5 ) * 4 );
		m.rotation.set( rnd() * 6, rnd() * 6, rnd() * 6 );
		if ( rnd() < 0.06 ) m.scale.set( - 1, 1, 1 ); // a front-face flip inside a run

	}

	// the material of caster i: long runs of A, then of A/B/B2 alternating (same depth material), sprinkled breakers
	function matOf( i ) {

		const r = rnd();
		if ( r < 0.015 ) return DBL;
		if ( r < 0.025 ) return BACK;
		if ( r < 0.035 ) return SHS;
		if ( r < 0.045 ) return MAPT;
		if ( r < 0.060 ) return ALT;
		if ( r < 0.065 ) return WIRE;
		if ( r < 0.070 ) return HIDE;
		if ( r < 0.073 ) return [ A, B ];
		const block = Math.floor( i / 200 ) % 3;
		return block === 0 ? A : ( block === 1 ? ( i % 2 === 0 ? A : B ) : ( i % 3 === 0 ? B2 : B ) );

	}

	function geoOf( i ) {

		const r = rnd();
		if ( r < 0.03 ) return flat;
		if ( r < 0.05 ) return ranged;
		if ( r < 0.06 ) return morph;
		return i % 9 === 0 ? ball : box;

	}

	let prev = null;
	for ( let i = 0; i < n; i ++ ) {

		const geometry = geoOf( i ), material = matOf( i );
		let m;
		if ( i % 401 === 200 ) { m = new THREE.InstancedMesh( box, A, 3 ); for ( let k = 0; k < 3; k ++ ) m.setMatrixAt( k, new THREE.Matrix4().makeTranslation( k, 0, 0 ) ); } else if ( i % 333 === 100 ) m = new THREE.Line( lineGeo, LINE );
		else m = new THREE.Mesh( geometry, material );
		if ( Array.isArray( material ) && m.isMesh && ! m.isInstancedMesh ) { m.geometry = box; }
		if ( i % 157 === 21 && prev !== null ) { m.position.copy( prev.position ); m.rotation.copy( prev.rotation ); m.scale.copy( prev.scale ); } // coincident with the previous caster: no upload
		else place( m, i );
		if ( i % 499 === 77 ) m.scale.set( 0, 0, 0 );
		if ( i % 97 === 5 ) m.customDepthMaterial = depthCustom;
		m.castShadow = i % 13 !== 0;
		m.receiveShadow = i % 2 === 0;
		scene.add( m ); meshes.push( m ); prev = m;

	}

	// a group of casters, in a run of their own, under a parent with a world transform
	const grp = new THREE.Group(); grp.position.set( 1, 2, 3 ); grp.rotation.set( 0.3, 0.2, 0.1 ); scene.add( grp );
	for ( let i = 0; i < 40; i ++ ) { const m = new THREE.Mesh( box, A ); m.castShadow = true; m.position.set( i % 8, Math.floor( i / 8 ), 1 ); grp.add( m ); meshes.push( m ); }
	const floor = new THREE.Mesh( new THREE.PlaneGeometry( side * 3, side * 3 ), A ); floor.position.z = - 4; floor.receiveShadow = true; scene.add( floor );

	function dump() { if ( R.dumpNow === false ) return; scene.traverse( o => read( 30, o ) ); read( 30, camera ); }

	let hooked = null, lateMesh = null;

	const frame = f => {

		if ( f === 1 ) {

			// a hook on a caster in the middle of an A run, after it was rendered
			hooked = meshes[ ( n / 3 | 0 ) + 3 ];
			const next = meshes[ ( n / 3 | 0 ) + 4 ];
			hooked.onBeforeShadow = function () { read( 40, this ); read( 42, next ); next.position.x += 0.25; next.updateMatrixWorld(); };

		}

		if ( f === 2 ) {

			delete hooked.onBeforeShadow;
			// a geometry first used by this render's shadow pass, with an upload callback (user code inside objects.update)
			// on layer 1, which only the sun's shadow camera sees: the main pass never updates the geometry, the sun's walk
			// does, in the middle of a run; the callback mirrors the mesh itself (stock's frontFaceCW reads the new world
			// matrix, its modelView was taken before) and turns a later caster
			lateMesh = new THREE.Mesh( late, A ); lateMesh.castShadow = true; lateMesh.position.set( 0.5, 0.5, 0.5 ); lateMesh.layers.set( 1 );
			sun.shadow.camera.layers.enable( 1 );
			const after = meshes[ ( n / 2 | 0 ) + 100 ];
			late.attributes.position.onUploadCallback = function () { read( 44, after ); after.rotation.y += 0.5; after.updateMatrixWorld(); lateMesh.scale.x = - lateMesh.scale.x; lateMesh.updateMatrixWorld(); };
			meshes[ n / 2 | 0 ].add( lateMesh ); // drawn right after it in traversal order

		}

		if ( f === 3 ) {

			late.attributes.position.needsUpdate = true; // the callback again, now inside a run (its geometry's facts are synced from frame 3)
			ALT.alphaTest = 0; // the shared depth material no longer changes version at the switch
			B2.side = THREE.DoubleSide; B2.needsUpdate = true;
			box.setDrawRange( 0, 30 );

		}

		if ( f === 4 ) {

			// an upload callback on an index: the upload is in bindingStates.setup, inside a run's geometry change
			// the callback moves every caster: the rows after it in the run must be drawn from the new matrices
			const far = meshes[ n - 5 ];
			ranged.index.onUploadCallback = function () { read( 46, far ); for ( const m of meshes ) { m.position.y += 0.03; m.updateMatrixWorld(); } };
			ranged.index.needsUpdate = true;
			for ( let i = 1; i < meshes.length; i += 7 ) meshes[ i ].receiveShadow = rnd() < 0.5;
			for ( let i = f; i < meshes.length; i += 11 ) { meshes[ i ].position.z += 0.5; meshes[ i ].rotation.x += 0.2; }

		}

		if ( f === 5 ) box.setDrawRange( 0, Infinity );

		camera.position.x += 0.37;
		renderer.render( scene, camera );
		dump();

	};

	return { frames: 6, frame, scene, camera };

}
