// Scenes for the render seam S7c (cull's caster kinds in the shadow pass: the groups of material arrays, BatchedMesh's own
// onBeforeShadow; renders made inside the shadow pass; 3rs/reports/render-s7c.md), run by this directory's run.mjs.
// Same contract as scenes-s7.js: build( THREE, name, n, renderer, R ) -> { frames, frame( f ) }; `R` records.
//
// shadowgroups (PCF): a sun and a point light. Meshes with material arrays over 6-group boxes (indexed and not), a
// geometry whose groups include an empty one, one past the index and one cut by the draw range. Arrays that keep one
// depth material across groups (Standard / Lambert sources), and ones that end it: DoubleSide and BackSide sources
// (the depth material's side), a wireframe source, a map + alphaTest source (a variant), an invisible material, a
// missing index; a customDepthMaterial on some; a morph mesh (stock's path); a texture whose onUpdate runs in a group's
// first draw.
//   frame 1  an array's material swapped; a group added to a shared geometry
//   frame 2  a shared geometry's draw range changed; a source's side changed; the onUpdate texture re-uploaded
//   frame 3  a source's needsUpdate (version); the map + alphaTest source's alphaTest set to 0 (no variant any more)
//   frame 4  local clipping: an Array of planes with clipShadows on one source (a variant), array-like planes on another
//   frame 5  plain
//
// shadowgroupedge (PCF): the group cases shadowgroups leaves to other checks, one per kind of mesh (i % 5): a plain
// array; a displacement-map source between plain ones (a variant with the shared depth material's side and version: only
// its identity tells them apart); a source with array-like clipping planes and clipShadows between plain ones (the
// shared depth material: only its clipping fields differ); a customDepthMaterial over sources with and without planes;
// a geometry whose first group lies past its index (stock binds nothing for it). One array has a source whose shadowSide
// getter renders a second scene on frame 2, between two group draws.
//   frame 1  local clipping on   frame 2  the getter renders   frame 3  the displacement scale 0 (no variant)
//   frame 4  local clipping off  frame 5  plain
//
// shadowbatched (PCF): a BatchedMesh first in the scene (its own hook: the walk goes on), plain casters after it, a
// BatchedMesh with a customSort (user code: stock) halfway, a subclass of BatchedMesh (stock) at three quarters, a sun and a point light.
//   frame 1  instances moved and hidden; the first BatchedMesh's perObjectFrustumCulled off
//   frame 2  BatchedMesh.prototype.onBeforeShadow wrapped (user code: stock); sortObjects off on the customSort one
//   frame 3  the wrapper removed; an own onBeforeShadow on the first BatchedMesh
//   frame 4  the own hook deleted; castShadow off on the first BatchedMesh; frame 5 plain
//
// shadownested (PCF): renders made inside the shadow pass. A caster whose onBeforeShadow renders a second scene (a
// shadowed sun and point light of its own, casters that do not receive) into a render target, an index whose onUploadCallback renders that scene in the middle
// of a run (inside bindingStates.setup), a texture whose onUpdate renders it inside a group's first draw, and on one
// frame a render of this same scene (shadows on) from onBeforeShadow, once.
//   frames 1-5  casters moved; frame 2 the upload callback's index re-uploaded; frame 3 the texture re-uploaded;
//               frame 4 the same-scene render; frame 5 a getter on a source material's shadowSide renders scene2
//               from inside a run's material switch; frame 6 the same getter's render throws part way and is caught

export const SCENES = { shadowgroups: [ 800 ], shadowgroupedge: [ 300 ], shadowbatched: [ 600 ], shadownested: [ 400 ] };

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

	const read = ( tag, o ) => { R.add( tag, o.modelViewMatrix.elements ); R.add( tag + 1, o.normalMatrix.elements ); };
	const meshes = [];
	const place = ( m, i ) => {

		m.position.set( ( ( i % side ) - ( side - 1 ) / 2 ) * 2, ( Math.floor( i / side ) - ( side - 1 ) / 2 ) * 2, ( rnd() - 0.5 ) * 4 );
		m.rotation.set( rnd() * 6, rnd() * 6, rnd() * 6 );
		if ( rnd() < 0.06 ) m.scale.set( - 1, 1, 1 );

	};

	const sun = new THREE.DirectionalLight( 0xffffff, 2 );
	sun.position.set( side * 0.3, side * 0.4, side * 1.5 );
	sun.castShadow = true; sun.shadow.mapSize.set( 256, 256 );
	const sc = sun.shadow.camera; sc.left = sc.bottom = - side * 1.2; sc.right = sc.top = side * 1.2; sc.near = 1; sc.far = side * 6;
	scene.add( sun );
	const pl = new THREE.PointLight( 0xffeecc, 800 ); pl.position.set( 0, 0, 10 ); pl.castShadow = true; pl.shadow.mapSize.set( 64, 64 ); scene.add( pl );

	const texOf = () => { const t = new THREE.DataTexture( new Uint8Array( [ 255, 255, 255, 255, 0, 0, 0, 0, 255, 255, 255, 255, 0, 0, 0, 0 ] ), 2, 2 ); t.needsUpdate = true; return t; };
	const tex = texOf();
	const box = new THREE.BoxGeometry( 1, 1, 1 ), ball = new THREE.SphereGeometry( 0.6, 6, 4 );
	const A = new THREE.MeshStandardMaterial( { color: 0x88aacc } );
	const B = new THREE.MeshLambertMaterial( { color: 0xcc8844 } );

	let frame;

	if ( name === 'shadowgroups' ) {

		const boxNI = new THREE.BoxGeometry( 1, 1, 1 ).toNonIndexed();
		const odd = new THREE.BoxGeometry( 1, 1, 1 );
		odd.clearGroups(); odd.addGroup( 0, 6, 0 ); odd.addGroup( 6, 0, 1 ); odd.addGroup( 6, 12, 1 ); odd.addGroup( 30, 6, 0 ); odd.addGroup( 40, 6, 1 ); odd.addGroup( 18, 12, 0 );
		const cut = new THREE.BoxGeometry( 1, 1, 1 ); cut.setDrawRange( 4, 20 );
		const morph = new THREE.BoxGeometry( 1, 1, 1 ); morph.morphAttributes.position = [ morph.attributes.position.clone() ];
		const DBL = new THREE.MeshStandardMaterial( { color: 0x8888ff, side: THREE.DoubleSide } );
		const BS = new THREE.MeshLambertMaterial( { color: 0x88ff88, side: THREE.BackSide } );
		const WIRE = new THREE.MeshBasicMaterial( { color: 0xffffff, wireframe: true } );
		const MAPT = new THREE.MeshStandardMaterial( { color: 0xffffff, map: tex, alphaTest: 0.5 } );
		const INV = new THREE.MeshStandardMaterial( { color: 0xff0000, visible: false } );
		const texU = texOf(); let updates = 0; texU.onUpdate = () => { updates ++; };
		const UPD = new THREE.MeshStandardMaterial( { color: 0xffffff, map: texU } ); // map without alphaTest: the shared depth material, map set
		const C = new THREE.MeshStandardMaterial( { color: 0xaaaaaa } ), D = new THREE.MeshLambertMaterial( { color: 0x444444 } );
		const arrays = [ [ A, A, B, B, A, B ], [ A, DBL, A, A, BS, A ], [ A, WIRE, A, A, A, A ], [ A, MAPT, MAPT, A, A, A ], [ A, INV, A, A, A, A ], [ A, B, A, B ], [ UPD, UPD, A, A, B, B ], [ C, D, C, D, C, D ] ];
		const depthCustom = new THREE.MeshDepthMaterial( { depthPacking: THREE.RGBADepthPacking } );
		for ( let i = 0; i < n; i ++ ) {

			const r = rnd();
			const g = r < 0.1 ? boxNI : r < 0.18 ? odd : r < 0.24 ? cut : r < 0.27 ? morph : i % 11 === 0 ? ball : box;
			const m = new THREE.Mesh( g, g === ball ? A : arrays[ Math.floor( i / 40 ) % arrays.length ].slice() );
			if ( g === morph ) m.updateMorphTargets();
			if ( i % 97 === 5 ) m.customDepthMaterial = depthCustom;
			place( m, i ); m.castShadow = i % 19 !== 0; m.receiveShadow = i % 2 === 0;
			scene.add( m ); meshes.push( m );

		}

		const planes = [ new THREE.Plane( new THREE.Vector3( 1, 0, 0 ), 2 ) ];
		const like = { length: 1, 0: new THREE.Plane( new THREE.Vector3( 0, 1, 0 ), 3 ) };
		frame = f => {

			if ( f === 1 ) { meshes[ 45 ].material[ 2 ] = DBL; box.addGroup( 0, 6, 1 ); }
			if ( f === 2 ) { cut.setDrawRange( 6, 12 ); B.side = THREE.DoubleSide; texU.needsUpdate = true; }
			if ( f === 3 ) { A.needsUpdate = true; MAPT.alphaTest = 0; box.groups.pop(); }
			if ( f === 4 ) { renderer.localClippingEnabled = true; C.clippingPlanes = planes; C.clipShadows = true; D.clippingPlanes = like; D.clipShadows = true; }
			if ( f === 5 ) { renderer.localClippingEnabled = false; }
			for ( let i = f; i < n; i += 13 ) meshes[ i ].position.z += 0.3;
			camera.position.x += 0.37;
			renderer.render( scene, camera );
			R.add( 40, [ updates ] );
			if ( R.dumpNow !== false ) { scene.traverse( o => read( 30, o ) ); read( 30, camera ); }

		};

	} else if ( name === 'shadowgroupedge' ) {

		const scene2 = new THREE.Scene();
		const sun2 = new THREE.DirectionalLight( 0xffffff, 2 ); sun2.position.set( 3, 4, 10 ); sun2.castShadow = true; sun2.shadow.mapSize.set( 64, 64 ); scene2.add( sun2 );
		for ( let i = 0; i < 20; i ++ ) { const m = new THREE.Mesh( ball, B ); m.position.set( ( i % 5 ) * 2 - 4, Math.floor( i / 5 ) * 2 - 4, 0 ); m.castShadow = true; scene2.add( m ); }
		const camera2 = new THREE.PerspectiveCamera( 50, 1, 0.5, 100 ); camera2.position.set( 0, 0, 20 );
		const target = new THREE.WebGLRenderTarget( 64, 64 );
		let curFrame = 0, inside = 0, depth = 0;
		const G = new THREE.MeshStandardMaterial( { color: 0x77aa77 } );
		Object.defineProperty( G, 'shadowSide', { get() {

			if ( curFrame === 2 && depth === 0 ) {

				depth ++; inside ++;
				const rt = renderer.getRenderTarget(), ac = renderer.getActiveCubeFace(), am = renderer.getActiveMipmapLevel();
				renderer.setRenderTarget( target ); renderer.render( scene2, camera2 ); renderer.setRenderTarget( rt, ac, am );
				depth --;

			}

			return null;

		}, set() {}, configurable: true } );
		const DISP = new THREE.MeshStandardMaterial( { color: 0xddccbb, displacementMap: tex, displacementScale: 0.3 } );
		const like = { length: 1, 0: new THREE.Plane( new THREE.Vector3( 0, 1, 0 ), 3 ) };
		const LIKE = new THREE.MeshLambertMaterial( { color: 0x99bb99, clippingPlanes: like, clipShadows: true } );
		const CPL = new THREE.MeshStandardMaterial( { color: 0xbb9999, clippingPlanes: [ new THREE.Plane( new THREE.Vector3( 1, 0, 0 ), 2 ) ], clipShadows: true } );
		const CD = new THREE.MeshDepthMaterial( { depthPacking: THREE.RGBADepthPacking } );
		const CDD = new THREE.MeshDistanceMaterial();
		const late = new THREE.BoxGeometry( 1, 1, 1 ); late.clearGroups(); late.addGroup( 40, 6, 0 ); late.addGroup( 0, 36, 0 );
		const lateNI = late.toNonIndexed(); lateNI.clearGroups(); lateNI.addGroup( 40, 6, 0 ); lateNI.addGroup( 0, 36, 0 );
		const kinds = [ [ A, B, A, B, A, B ], [ A, DISP, A, DISP, A, B ], [ A, LIKE, A, LIKE, B, A ], [ CPL, A, CPL, A, A, B ], [ A ] ];
		for ( let i = 0; i < n; i ++ ) {

			const k = i % 5;
			const m = new THREE.Mesh( k === 4 ? ( i % 2 ? late : lateNI ) : box, i === 7 ? [ A, G, A, A, A, A ] : kinds[ k ].slice() );
			if ( k === 3 ) { m.customDepthMaterial = CD; m.customDistanceMaterial = CDD; }
			place( m, i ); m.castShadow = true; m.receiveShadow = i % 2 === 0;
			scene.add( m ); meshes.push( m );

		}

		frame = f => {

			curFrame = f;
			if ( f === 1 ) renderer.localClippingEnabled = true;
			if ( f === 3 ) DISP.displacementScale = 0;
			if ( f === 4 ) renderer.localClippingEnabled = false;
			for ( let i = f; i < n; i += 7 ) meshes[ i ].position.z += 0.3;
			camera.position.x += 0.37;
			renderer.render( scene, camera );
			R.add( 40, [ inside ] );
			if ( R.dumpNow !== false ) { scene.traverse( o => read( 30, o ) ); read( 30, camera ); }

		};

	} else if ( name === 'shadowbatched' ) {

		const makeBM = ( Klass, count, mat ) => {

			const bm = new Klass( count, count * 30, count * 90, mat ), m4 = new THREE.Matrix4();
			const ids = [ bm.addGeometry( box ), bm.addGeometry( ball ) ];
			const s2 = Math.ceil( Math.sqrt( count ) );
			for ( let k = 0; k < count; k ++ ) bm.setMatrixAt( bm.addInstance( ids[ k % 2 ] ), m4.makeTranslation( ( k % s2 - s2 / 2 ) * 2.2, ( Math.floor( k / s2 ) - s2 / 2 ) * 2.2, 3 ) );
			bm.castShadow = true; bm.receiveShadow = true;
			return bm;

		};

		// user code reached from a BatchedMesh's hook moves a later caster (the walk must not have drawn it from its rows: the
		// kernel made its modelViewMatrix at the walk's start). Each moves one between itself and the next object that hands
		// the walk to stock anyway (B3, the subclass, now after B2), or a difference could not show
		const nudge = ( m = meshes[ meshes.length - 3 ] ) => { m.position.x += 0.01; m.updateMatrixWorld(); };
		class SubBM extends THREE.BatchedMesh { getMatrixAt( i, m ) { if ( i === 0 ) nudge(); return super.getMatrixAt( i, m ); } }
		const B1 = makeBM( THREE.BatchedMesh, 120, A );
		scene.add( B1 );
		const half = n >> 1;
		for ( let i = 0; i < n; i ++ ) {

			const m = new THREE.Mesh( i % 7 === 0 ? ball : box, i % 3 ? A : B );
			place( m, i ); m.castShadow = i % 17 !== 0; m.receiveShadow = i % 2 === 0;
			scene.add( m ); meshes.push( m );
			if ( i === half + ( n >> 2 ) ) { const B3 = makeBM( SubBM, 40, A ); B3.position.set( - 6, 4, 2 ); scene.add( B3 ); } // a subclass whose getMatrixAt is user code
			if ( i === half ) {

				// a BatchedMesh with a user sort, in the middle of the walk
				const B2 = makeBM( THREE.BatchedMesh, 60, B ); B2.position.set( 5, - 5, 1 );
				let sorts = 0; B2.setCustomSort( function ( list ) { sorts ++; nudge( meshes[ half + 3 ] ); list.sort( ( a, b ) => a.z - b.z ); } );
				B2.userData.sorts = () => sorts;
				scene.add( B2 ); meshes.push( B2 );

			}

		}

		const stockHook = THREE.BatchedMesh.prototype.onBeforeShadow;
		let wrapped = 0;
		frame = f => {

			if ( f === 1 ) { const m4 = new THREE.Matrix4(); B1.getMatrixAt( 3, m4 ); m4.elements[ 12 ] += 1; B1.setMatrixAt( 3, m4 ); B1.setVisibleAt( 5, false ); B1.perObjectFrustumCulled = false; }
			if ( f === 2 ) { THREE.BatchedMesh.prototype.onBeforeShadow = function ( ...a ) { wrapped ++; nudge( meshes[ 2 ] ); return stockHook.apply( this, a ); }; meshes[ half + 1 ].sortObjects = false; }
			if ( f === 3 ) { THREE.BatchedMesh.prototype.onBeforeShadow = stockHook; B1.onBeforeShadow = function ( ...a ) { wrapped ++; nudge( meshes[ 2 ] ); return stockHook.apply( this, a ); }; }
			if ( f === 4 ) { delete B1.onBeforeShadow; B1.castShadow = false; }
			for ( let i = f; i < n; i += 11 ) meshes[ i ].position.z += 0.3;
			camera.position.x += 0.37;
			renderer.render( scene, camera );
			R.add( 40, [ wrapped, meshes[ half + 1 ].userData.sorts() ] ); // the user sort: as often as in r187 (and with the shadow cameras: its draws)
			if ( R.dumpNow !== false ) { scene.traverse( o => read( 30, o ) ); read( 30, camera ); }

		};

	} else {

		// the second scene, rendered from inside this one's shadow pass
		const scene2 = new THREE.Scene();
		const sun2 = new THREE.DirectionalLight( 0xffffff, 2 ); sun2.position.set( 3, 4, 10 ); sun2.castShadow = true; sun2.shadow.mapSize.set( 64, 64 );
		const s2c = sun2.shadow.camera; s2c.left = s2c.bottom = - 10; s2c.right = s2c.top = 10; s2c.near = 1; s2c.far = 40;
		scene2.add( sun2 );
		const pl2 = new THREE.PointLight( 0xffffff, 300 ); pl2.position.set( 0, 0, 6 ); pl2.castShadow = true; pl2.shadow.mapSize.set( 32, 32 ); scene2.add( pl2 );
		for ( let i = 0; i < 60; i ++ ) { const m = new THREE.Mesh( box, i % 2 ? A : B ); m.position.set( ( i % 8 ) * 2 - 8, Math.floor( i / 8 ) * 2 - 8, 0 ); m.castShadow = true; m.receiveShadow = false; scene2.add( m ); }
		const camera2 = new THREE.PerspectiveCamera( 50, 1, 0.5, 100 ); camera2.position.set( 0, 0, 30 );
		const target = new THREE.WebGLRenderTarget( 64, 64 );
		let nested = 0, depth = 0;
		const renderInside = ( s, c ) => {

			if ( depth > 0 ) return;
			depth ++; nested ++;
			const rt = renderer.getRenderTarget(), ac = renderer.getActiveCubeFace(), am = renderer.getActiveMipmapLevel();
			renderer.setRenderTarget( target );
			renderer.render( s, c );
			renderer.setRenderTarget( rt, ac, am );
			depth --;

		};

		// a geometry whose index's onUploadCallback renders scene2 (it fires inside bindingStates.setup, in a run)
		const upGeo = new THREE.BoxGeometry( 1, 1, 1 );
		let upFrame = - 1;
		upGeo.index.onUpload( () => { if ( upFrame === curFrame ) renderInside( scene2, camera2 ); } );
		const texN = texOf(); texN.onUpdate = () => { if ( curFrame === 3 ) renderInside( scene2, camera2 ); };
		const TM = new THREE.MeshStandardMaterial( { color: 0xffffff, map: texN } );
		let curFrame = 0, same = false;
		// a source material whose shadowSide is a getter that renders scene2 on frame 5: getDepthMaterial reads it inside a
		// run's material switch (cont), with the run open
		const G = new THREE.MeshStandardMaterial( { color: 0x77aa77 } );
		// frame 6: the getter's render throws part way (a getter of its own scene's material, after the program is set up) and the
		// getter catches it: that render never reaches its end, so only its start says that user code ran
		const T6 = new THREE.MeshBasicMaterial( { color: 0xaa3333 } ), sceneT = new THREE.Scene(); let boom = false;
		Object.defineProperty( T6, 'side', { get() { if ( boom ) throw new Error( 'side' ); return THREE.FrontSide; }, set() {}, configurable: true } );
		sceneT.add( new THREE.Mesh( box, T6 ) );
		const renderThrowing = () => { if ( depth > 0 ) return; depth ++; nested ++; const rt = renderer.getRenderTarget(); boom = true; try { renderer.setRenderTarget( target ); renderer.render( sceneT, camera2 ); } catch ( e ) { /* caught by the user */ } boom = false; renderer.setRenderTarget( rt ); depth --; };
		Object.defineProperty( G, 'shadowSide', { get() { if ( curFrame === 5 ) renderInside( scene2, camera2 ); else if ( curFrame === 6 ) renderThrowing(); return null; }, set() {}, configurable: true } );
		for ( let i = 0; i < n; i ++ ) {

			const g = i === ( n >> 1 ) ? upGeo : i % 7 === 0 ? ball : box;
			const m = new THREE.Mesh( g, i % 53 === 7 ? [ TM, TM, A, A, A, A ] : i % 41 === 20 ? G : i % 3 ? A : B );
			if ( i % 53 === 7 ) m.geometry = box;
			place( m, i ); m.castShadow = true; m.receiveShadow = i % 2 === 0;
			if ( i === 30 ) m.onBeforeShadow = () => { if ( same === true ) { same = false; renderInside( scene, camera ); } else renderInside( scene2, camera2 ); };
			scene.add( m ); meshes.push( m );

		}

		frame = f => {

			curFrame = f;
			if ( f === 2 ) { upFrame = 2; upGeo.index.needsUpdate = true; }
			if ( f === 3 ) texN.needsUpdate = true;
			if ( f === 4 ) same = true;
			for ( let i = f; i < n; i += 9 ) meshes[ i ].position.z += 0.3;
			camera.position.x += 0.37;
			renderer.render( scene, camera );
			R.add( 40, [ nested ] );
			if ( R.dumpNow !== false ) { scene.traverse( o => read( 30, o ) ); read( 30, camera ); }

		};

	}

	const floor = new THREE.Mesh( new THREE.PlaneGeometry( side * 3, side * 3 ), A ); floor.position.z = - 4; floor.receiveShadow = true; scene.add( floor );

	return { frames: name === 'shadownested' ? 7 : 6, frame, scene, camera };

}
