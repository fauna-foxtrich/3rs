// Scenes for release 4's F1 and F2 (3rs/reports/held-matrix.md), run by this directory's run.mjs.
// Same contract as scenes-s7.js: build( THREE, name, n, renderer, R ) -> { frames, frame( f ) }; `R` records.
//
// held (PCF, a sun and a point light): every mesh's matrixWorld is read once before the first render (handed out, as
// three-mesh-bvh, rapier or camera-controls do), most of them move each frame (three's update writes the slab and the
// seam copies it out). Then, one place per frame, user code writes some of those held matrices by hand between cull's
// compare and the draw, as absolute values (a getter or a sort function may run any number of times). Each place is
// one F1 case in the report's list:
//   frame 1  scene.onBeforeRender (before cull: its compare sees it)
//   frame 2  one mesh's onBeforeRender writes later meshes and its own; another's onAfterRender writes later meshes
//   frame 3  a caster's onBeforeShadow writes later casters and meshes (the main pass draws them after the shadow pass)
//   frame 4  an index's onUploadCallback, inside a FAST run's geometry setup, writes later meshes and the one drawn
//   frame 5  a getter three reads in setProgram (material.toneMapped), no user epoch, on the material of one mesh only:
//            it writes that mesh, a HEAD draw (stock's modelMatrix is the new one, its modelViewMatrix the old one)
//   frame 6  a sort function of the user's (renderer.setOpaqueSort) writes meshes before the shadow pass reads them
//   frame 7  a render of a second scene from one mesh's onBeforeRender, which then writes outer meshes
//   frame 8  a wrapper of shadowMap.render (user code between the shadow and the main pass) writes meshes after it
//   frame 9  matrixWorldAutoUpdate off on some, written between frames (cull's compare); a write to the matrix
//            that the update inside render() then overwrites
//   frame 10 the transmission pass: a transmissive mesh's onBeforeRender writes opaque meshes it draws again after
//   frame 11 an onBeforeCompile (a recompile of one material) writes every mesh, the one drawn included
// Not here, because it is not covered (the report's list): a getter three reads that writes another object's matrix.
//   frame 12 plain (the written ones come back: three's update writes them again)
//   frame 13 a caster's onBeforeShadow inside three's own walk of the sun (__3RS.off: [ 'shadow' ] for that walk) writes
//            casters the point light's walks draw (kernel walks: only the shadow epoch moved)
//
// heldmoving: every matrixWorld read once (and the local matrix of every other mesh; the dump reads modelViewMatrix and
// normalMatrix of all, every frame), every mesh moving every frame, nothing written by hand (the counters show
// that held meshes are drawn FAST, the shadow walk takes them, and nothing is found written).
//
// ownaccessor (F2, PCF sun): plain meshes and, beside them, objects with an own accessor for renderOrder or frustumCulled (as
// InstancedMesh2's LOD levels define renderOrder): opaque, transparent and instanced, a Line, a Sprite, whose values
// change per frame, so that their place in the sort moves. Only those objects are three's; the rest of the scene stays
// on the kernels. Frame 3 adds a Group with an own renderOrder accessor (its children's groupOrder: the scene goes to
// stock, as before); frame 4 puts in its place an object with an own visible accessor, hidden (its subtree: the same);
// frame 5 removes it.

export const SCENES = { held: [ 2000 ], heldmoving: [ 3000 ], ownaccessor: [ 1500 ] };

export function build( THREE, name, n, renderer, R ) {

	let seed = 97531;
	const rnd = () => ( seed = ( seed * 1664525 + 1013904223 ) >>> 0 ) / 4294967296;
	const W = 640, H = 360;

	const scene = new THREE.Scene();
	scene.background = new THREE.Color( 0x202428 );
	const camera = new THREE.PerspectiveCamera( 50, W / H, 0.5, 5000 );
	const side = Math.ceil( Math.sqrt( n ) );
	camera.position.set( 3, - 2, side * 2.3 + 10 );
	camera.lookAt( 0, 0, 0 );
	scene.add( new THREE.AmbientLight( 0xffffff, 0.4 ) );

	const read = ( tag, o ) => { R.add( tag, o.modelViewMatrix.elements ); R.add( tag + 1, o.normalMatrix.elements ); };
	const meshes = [];
	const place = ( m, i ) => {

		m.position.set( ( ( i % side ) - ( side - 1 ) / 2 ) * 2, ( Math.floor( i / side ) - ( side - 1 ) / 2 ) * 2, ( rnd() - 0.5 ) * 4 );
		m.rotation.set( rnd() * 6, rnd() * 6, rnd() * 6 );
		if ( rnd() < 0.06 ) m.scale.set( - 1, 1, 1 );

	};

	const box = new THREE.BoxGeometry( 1, 1, 1 ), ball = new THREE.SphereGeometry( 0.6, 6, 4 );
	const A = new THREE.MeshStandardMaterial( { color: 0x88aacc } );
	const B = new THREE.MeshLambertMaterial( { color: 0xcc8844 } );
	const C = new THREE.MeshPhongMaterial( { color: 0x66cc66 } );
	let frame, frames = 14;
	const dump = () => { if ( R.dumpNow !== false ) { scene.traverse( o => read( 30, o ) ); read( 30, camera ); } };

	if ( name === 'held' || name === 'heldmoving' ) {

		renderer.shadowMap.enabled = true;
		const sun = new THREE.DirectionalLight( 0xffffff, 2 );
		sun.position.set( side * 0.3, side * 0.4, side * 1.5 );
		sun.castShadow = true; sun.shadow.mapSize.set( 256, 256 );
		const sc = sun.shadow.camera; sc.left = sc.bottom = - side * 1.2; sc.right = sc.top = side * 1.2; sc.near = 1; sc.far = side * 6;
		scene.add( sun );
		const pl = new THREE.PointLight( 0xffeecc, 800 ); pl.position.set( 0, 0, 10 ); pl.castShadow = true; pl.shadow.mapSize.set( 64, 64 ); scene.add( pl );

		// two geometries in one material's runs (the run's geometry changes: B_GEO, a setup inside the run)
		const box2 = new THREE.BoxGeometry( 1, 1.2, 1 );
		const mats = [ A, B, C ];
		for ( let i = 0; i < n; i ++ ) {

			const m = new THREE.Mesh( i % 11 === 0 ? ball : ( i % 5 === 2 ? box2 : box ), mats[ Math.floor( i / 60 ) % 3 ] );
			place( m, i ); m.castShadow = i % 7 !== 0; m.receiveShadow = i % 2 === 0;
			scene.add( m ); meshes.push( m );

		}

		scene.updateMatrixWorld();
		const held = [];
		for ( let i = 0; i < n; i ++ ) held.push( meshes[ i ].matrixWorld ); // read once: handed out for good
		for ( let i = 0; i < n; i += 2 ) void meshes[ i ].matrix; // the local matrix too, on half of them
		let curFrame = 0;

		if ( name === 'heldmoving' ) {

			frames = 6;
			frame = f => {

				for ( let i = 0; i < n; i ++ ) { const m = meshes[ i ]; m.position.x += 0.01 * ( ( i % 7 ) - 3 ); m.rotation.y += 0.02; }
				camera.position.x += 0.37;
				renderer.render( scene, camera );
				dump();

			};
			return { frames, frame };

		}

		// absolute writes: the same values however often the code runs
		const poke = ( from, step, salt ) => {

			for ( let k = from; k < n; k += step ) {

				const e = held[ k ].elements;
				e[ 12 ] = ( k % side ) * 2 - side + 0.5 * salt; e[ 13 ] = 1.5 * salt - ( k % 5 ); e[ 0 ] = 1 + 0.125 * salt; e[ 5 ] = ( salt & 1 ) ? - 1 : 1;

			}

		};

		// frame 2: hooks of the main pass
		const hookB = meshes[ 301 ], hookA = meshes[ 777 ];
		hookB.onBeforeRender = () => { if ( curFrame === 2 ) { poke( 302, 9, 2 ); poke( 301, n, 3 ); } };
		hookA.onAfterRender = () => { if ( curFrame === 2 ) poke( 778, 7, 4 ); };

		// frame 3: a caster's onBeforeShadow
		meshes[ 120 ].onBeforeShadow = () => {

			if ( curFrame === 3 ) poke( 121, 6, 5 );
			// frame 13: inside three's own walk of the sun (the organ switched off for it), so only the shadow epoch moves; the
			// point light's walks after it are the kernel's
			const c = globalThis.__3RS;
			if ( curFrame === 13 && c && c.off ) { poke( 0, 5, 14 ); c.off = false; }

		};

		// frame 4: an index whose upload callback runs in a run's setup (box2's index, re-uploaded on frame 4)
		box2.index.onUploadCallback = function () { if ( curFrame === 4 ) { poke( 3, 8, 6 ); poke( 2, 5, 7 ); } }; // the box2 meshes are i % 5 === 2

		// frame 5: a getter three reads in setProgram (no user epoch), on the material of one mesh only (a HEAD draw): it
		// writes that mesh
		const U = new THREE.MeshStandardMaterial( { color: 0xddddff } ); meshes[ 400 ].material = U;
		let tm = true;
		Object.defineProperty( U, 'toneMapped', { configurable: true, get() { if ( curFrame === 5 ) poke( 400, n, 8 ); return tm; }, set( v ) { tm = v; } } );

		// frame 11: an onBeforeCompile (user code the epoch counts) in the first draw of a material's run writes every mesh
		const obc = () => { if ( curFrame === 11 ) poke( 0, 1, 13 ); };

		// frame 7: a render of a second scene from an onBeforeRender, then writes
		const scene2 = new THREE.Scene();
		for ( let i = 0; i < 30; i ++ ) { const m = new THREE.Mesh( ball, A ); m.position.set( ( i % 6 ) * 2 - 5, Math.floor( i / 6 ) * 2 - 4, 0 ); scene2.add( m ); void m.matrixWorld; }
		const camera2 = new THREE.PerspectiveCamera( 50, 1, 0.5, 100 ); camera2.position.set( 0, 0, 20 );
		const target = new THREE.WebGLRenderTarget( 64, 64 );
		let inside = false;
		meshes[ 555 ].onBeforeRender = ( r ) => {

			if ( curFrame !== 7 || inside ) return;
			inside = true;
			const rt = r.getRenderTarget();
			r.setRenderTarget( target ); r.render( scene2, camera2 ); r.setRenderTarget( rt );
			inside = false;
			poke( 556, 3, 9 );

		};

		// frame 10: transmission
		const T = new THREE.MeshPhysicalMaterial( { color: 0xffffff, transmission: 1, thickness: 0.5 } );
		const glass = new THREE.Mesh( ball, T ); glass.position.set( 0, 0, 3 );
		glass.onBeforeRender = () => { if ( curFrame === 10 ) poke( 10, 3, 10 ); };

		frame = f => {

			curFrame = f;
			if ( f === 1 ) scene.onBeforeRender = () => poke( 0, 13, 1 );
			if ( f === 2 ) scene.onBeforeRender = () => {};
			if ( f === 4 ) box2.index.needsUpdate = true;
			if ( f === 13 && globalThis.__3RS ) globalThis.__3RS.off = [ 'shadow' ]; // until the hook above
			if ( f === 6 ) renderer.setOpaqueSort( ( a, b ) => { poke( 4, 11, 11 ); return a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder || a.material.id - b.material.id || a.z - b.z || a.id - b.id; } );
			if ( f === 7 ) renderer.setOpaqueSort( null );
			let sm = null;
			if ( f === 8 ) { const sr = renderer.shadowMap.render; sm = sr; renderer.shadowMap.render = function ( ...a ) { sr.apply( this, a ); poke( 5, 4, 12 ); }; }
			if ( f === 9 ) for ( let i = 0; i < n; i += 29 ) { meshes[ i ].matrixWorldAutoUpdate = false; held[ i ].elements[ 13 ] += 0.75; }
			if ( f === 9 ) for ( let i = 3; i < n; i += 37 ) held[ i ].elements[ 14 ] += 2; // overwritten by the update inside render()
			if ( f === 10 ) scene.add( glass );
			if ( f === 11 ) { scene.remove( glass ); for ( let i = 0; i < n; i += 29 ) meshes[ i ].matrixWorldAutoUpdate = true; B.onBeforeCompile = obc; B.needsUpdate = true; }
			for ( let i = f % 3; i < n; i += 3 ) meshes[ i ].position.z += 0.05; // moving: the seam writes these, and copies them out
			camera.position.x += 0.37;
			renderer.render( scene, camera );
			if ( sm !== null ) renderer.shadowMap.render = sm;
			dump();

		};

	} else if ( name === 'ownaccessor' ) {

		renderer.shadowMap.enabled = true;
		const sun = new THREE.DirectionalLight( 0xffffff, 2 );
		sun.position.set( side * 0.3, side * 0.4, side * 1.5 );
		sun.castShadow = true; sun.shadow.mapSize.set( 256, 256 );
		const sc = sun.shadow.camera; sc.left = sc.bottom = - side * 1.2; sc.right = sc.top = side * 1.2; sc.near = 1; sc.far = side * 6;
		scene.add( sun );

		for ( let i = 0; i < n; i ++ ) {

			const m = new THREE.Mesh( i % 11 === 0 ? ball : box, i % 3 === 0 ? B : A );
			place( m, i ); m.castShadow = true; m.receiveShadow = i % 2 === 0; scene.add( m ); meshes.push( m );

		}

		let curFrame = 0;
		const own = ( o, name, fn ) => Object.defineProperty( o, name, { configurable: true, enumerable: true, get: fn, set() {} } );

		// renderOrder accessors on single objects (InstancedMesh2's LOD levels: `Object.defineProperty( level, 'renderOrder', ... )`)
		const TA = new THREE.MeshBasicMaterial( { color: 0xff8888, transparent: true, opacity: 0.5 } );
		const tr = [];
		for ( let j = 0; j < 6; j ++ ) {

			const o = new THREE.Mesh( box, j % 2 === 0 ? TA : A ); o.position.set( j * 1.5 - 4, 1, 2 );
			own( o, 'renderOrder', () => ( ( curFrame + j ) % 4 ) - 2 ); o.castShadow = true; scene.add( o ); tr.push( o );

		}

		for ( let i = 0; i < 40; i ++ ) meshes[ i * 7 ].material = TA; // transparent ones to sort against
		for ( let i = 0; i < 20; i ++ ) meshes[ i * 13 + 1 ].renderOrder = ( i % 3 ) - 1;

		const inst = new THREE.InstancedMesh( ball, B, 8 );
		for ( let i = 0; i < 8; i ++ ) { const mx = new THREE.Matrix4().makeTranslation( i - 4, - 2, 1 ); inst.setMatrixAt( i, mx ); }
		own( inst, 'renderOrder', () => curFrame % 2 ); inst.castShadow = true;
		scene.add( inst );

		// frustumCulled accessors: one far outside the view, one inside
		const out = new THREE.Mesh( box, A ); out.position.set( 0, 0, - 9000 );
		own( out, 'frustumCulled', () => curFrame % 2 === 0 ); scene.add( out );
		const inside = new THREE.Mesh( box, B ); inside.position.set( 2, 2, 0 );
		own( inside, 'frustumCulled', () => true ); inside.castShadow = true; scene.add( inside );

		const line = new THREE.Line( new THREE.BufferGeometry().setFromPoints( [ new THREE.Vector3( - 3, 0, 0 ), new THREE.Vector3( 3, 1, 0 ) ] ), new THREE.LineBasicMaterial() );
		own( line, 'renderOrder', () => - curFrame ); scene.add( line );
		const sprite = new THREE.Sprite( new THREE.SpriteMaterial( { color: 0x8888ff } ) ); sprite.position.set( - 2, 3, 0 );
		own( sprite, 'renderOrder', () => curFrame % 3 ); scene.add( sprite );

		// frame 3: a Group with its own renderOrder (its children's groupOrder); frame 4: an own visible (its subtree)
		const grp = new THREE.Group(); own( grp, 'renderOrder', () => curFrame );
		for ( let j = 0; j < 5; j ++ ) { const c = new THREE.Mesh( box, A ); c.position.set( j - 2, - 3, 0 ); grp.add( c ); }
		const hid = new THREE.Object3D(); own( hid, 'visible', () => curFrame !== 4 ); // hidden while it is in the scene
		for ( let j = 0; j < 5; j ++ ) { const c = new THREE.Mesh( ball, B ); c.position.set( j - 2, 3, 0 ); hid.add( c ); }

		frames = 7;
		frame = f => {

			curFrame = f;
			if ( f === 3 ) scene.add( grp );
			if ( f === 4 ) { scene.remove( grp ); scene.add( hid ); } // one at a time: each alone sends the scene to stock
			if ( f === 5 ) scene.remove( hid );
			for ( let i = f; i < n; i += 13 ) meshes[ i ].position.z += 0.3;
			camera.position.x += 0.37;
			renderer.render( scene, camera );
			dump();

		};

	}

	return { frames, frame };

}
