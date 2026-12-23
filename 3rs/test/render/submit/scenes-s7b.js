// Scenes for the render seam S7b (shadow continuation draws for point lights, local clipping and scenes whose main
// lists the submit organ declines; 3rs/reports/render-s7b.md), run by this directory's run.mjs. Same contract as
// scenes-s7.js: build( THREE, name, n, renderer, R ) -> { frames, frame( f ) }; `R` records.
//
// shadowpoint (PCF): two point lights and a sun. Runs of the distance material, which uploads modelMatrix beside
// modelViewMatrix: coincident casters (neither uploads), casters that share a world matrix but not a modelView
// (a parent moved under the light: impossible) are approximated by a child at the origin of a moved group, negative
// scales, Standard / Lambert sources (same distance material), DoubleSide, a map + alphaTest variant, a
// customDistanceMaterial (the point's custom), a customDepthMaterial (the sun's custom only: a point run goes on),
// a morph target, a drawRange.
//   frame 1  a light moved (its distance material's referencePosition: refreshed at the run's first draw)
//   frame 2  a customDistanceMaterial assigned in the middle of a run; a caster's world matrix copied from its
//            neighbour (modelMatrix equal, modelView equal)
//   frame 3  the second point light's shadow.camera.far changed; casters moved
//   frame 4  plain
//
// shadowclip (PCF): renderer.localClippingEnabled, a sun and a point light. Source materials with clipping planes
// and clipShadows (a depth-material variant each), the same planes without clipShadows (the shared depth material, its
// clippingPlanes field changed by getDepthMaterial: a run of the shared material must end there), clipIntersection,
// an empty plane array, materials without planes; a global plane on some frames.
// Array-like planes (not an Array: no variant) on the shared depth material, with clipShadows and clipIntersection
// differing on one planes object.
//   frame 1  a plane's constant moved (user code between renders)
//   frame 2  renderer.clippingPlanes gets a global plane
//   frame 3  clipShadows turned off on one material, clipIntersection on another; localClippingEnabled off
//   frame 4  localClippingEnabled on again; the global plane removed
//
// shadowunique (PCF): every caster its own material, geometries shared in blocks (the submit organ declines the main
// lists, so no geometry facts unless the shadow walk asks for them), a sun and a spot light.
//   frame 1  the first render with facts (the shadow walks of frame 0 asked for them)
//   frame 2  a drawRange changed, a geometry's index removed (non-indexed now), a mesh given a morph-target geometry, a
//            geometry swapped between two meshes
//   frame 3  shadow maps not updated (autoUpdate false: no walks), casters moved
//   frame 4  updated again, casters moved; frame 5 plain

export const SCENES = { shadowpoint: [ 1500 ], shadowclip: [ 1500 ], shadowunique: [ 1200 ] };

export function build( THREE, name, n, renderer, R ) {

	let seed = 13579;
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

	const tex = new THREE.DataTexture( new Uint8Array( [ 255, 255, 255, 255, 0, 0, 0, 0, 255, 255, 255, 255, 0, 0, 0, 0 ] ), 2, 2 );
	tex.needsUpdate = true;
	const box = new THREE.BoxGeometry( 1, 1, 1 ), ball = new THREE.SphereGeometry( 0.6, 6, 4 );
	const ranged = new THREE.BoxGeometry( 1, 1, 1 ); ranged.setDrawRange( 6, 18 );
	const morph = new THREE.BoxGeometry( 1, 1, 1 ); morph.morphAttributes.position = [ morph.attributes.position.clone() ];
	const A = new THREE.MeshStandardMaterial( { color: 0x88aacc } );
	const B = new THREE.MeshLambertMaterial( { color: 0xcc8844 } );

	let frame;

	if ( name === 'shadowpoint' ) {

		const p1 = new THREE.PointLight( 0xffeecc, 800 ); p1.position.set( 0, 0, 10 ); p1.castShadow = true; p1.shadow.mapSize.set( 64, 64 ); scene.add( p1 );
		const p2 = new THREE.PointLight( 0xccffee, 800 ); p2.position.set( side * 0.4, - side * 0.3, 6 ); p2.castShadow = true; p2.shadow.mapSize.set( 64, 64 ); scene.add( p2 );
		const DBL = new THREE.MeshStandardMaterial( { color: 0x8888ff, side: THREE.DoubleSide } );
		const MAPT = new THREE.MeshStandardMaterial( { color: 0xffffff, map: tex, alphaTest: 0.5 } );
		const distCustom = new THREE.MeshDistanceMaterial();
		const depthCustom = new THREE.MeshDepthMaterial( { depthPacking: THREE.RGBADepthPacking } );
		const matOf = i => { const r = rnd(); if ( r < 0.02 ) return DBL; if ( r < 0.035 ) return MAPT; return Math.floor( i / 150 ) % 2 === 0 ? A : ( i % 2 ? A : B ); };
		const geoOf = i => { const r = rnd(); if ( r < 0.03 ) return ranged; if ( r < 0.04 ) return morph; return i % 7 === 0 ? ball : box; };
		let prev = null;
		for ( let i = 0; i < n; i ++ ) {

			const m = new THREE.Mesh( geoOf( i ), matOf( i ) );
			if ( i % 131 === 17 && prev !== null ) { m.position.copy( prev.position ); m.rotation.copy( prev.rotation ); m.scale.copy( prev.scale ); } else place( m, i );
			if ( i % 89 === 3 ) m.customDistanceMaterial = distCustom;
			if ( i % 61 === 9 ) m.customDepthMaterial = depthCustom;
			m.castShadow = i % 17 !== 0; m.receiveShadow = i % 2 === 0;
			scene.add( m ); meshes.push( m ); prev = m;

		}

		frame = f => {

			if ( f === 1 ) p1.position.x += 1.5;
			if ( f === 2 ) {

				meshes[ ( n / 3 | 0 ) + 5 ].customDistanceMaterial = distCustom;
				const a = meshes[ ( n / 2 | 0 ) ], b = meshes[ ( n / 2 | 0 ) + 1 ];
				b.position.copy( a.position ); b.rotation.copy( a.rotation ); b.scale.copy( a.scale ); b.material = a.material; b.geometry = a.geometry;

			}

			if ( f === 3 ) { p2.shadow.camera.far = 40; p2.shadow.camera.updateProjectionMatrix(); for ( let i = f; i < n; i += 9 ) meshes[ i ].position.z += 0.4; }
			camera.position.x += 0.37;
			renderer.render( scene, camera );
			if ( R.dumpNow !== false ) { scene.traverse( o => read( 30, o ) ); read( 30, camera ); }

		};

	} else if ( name === 'shadowclip' ) {

		renderer.localClippingEnabled = true;
		const pt = new THREE.PointLight( 0xffeecc, 600 ); pt.position.set( 0, 0, 10 ); pt.castShadow = true; pt.shadow.mapSize.set( 64, 64 ); scene.add( pt );
		const P1 = [ new THREE.Plane( new THREE.Vector3( 1, 0, 0 ), side * 0.5 ) ];
		const P2 = [ new THREE.Plane( new THREE.Vector3( 0, 1, 0 ), side * 0.3 ), new THREE.Plane( new THREE.Vector3( - 1, 0, 0 ), side * 0.6 ) ];
		const C1 = new THREE.MeshStandardMaterial( { color: 0xffcc88, clippingPlanes: P1, clipShadows: true } ); // a variant of its own
		const C1b = new THREE.MeshLambertMaterial( { color: 0xffaa88, clippingPlanes: P1, clipShadows: true } ); // another variant
		const C2 = new THREE.MeshStandardMaterial( { color: 0x88ffcc, clippingPlanes: P1 } ); // the shared depth material, planes copied on
		const C3 = new THREE.MeshStandardMaterial( { color: 0xcc88ff, clippingPlanes: P2, clipShadows: true, clipIntersection: true } );
		const C4 = new THREE.MeshLambertMaterial( { color: 0x88ccff, clippingPlanes: [], clipShadows: true } ); // empty: no clipping
		// planes that are not an Array (array-like): getDepthMaterial makes no variant, so the shared depth material
		// clips with them; three sets only these fields apart (clipShadows, clipIntersection), on one planes object
		const AL = { length: 1, 0: new THREE.Plane( new THREE.Vector3( 0, - 1, 0 ), side * 0.4 ) };
		const C5 = new THREE.MeshStandardMaterial( { color: 0xaaff88 } ); C5.clippingPlanes = AL; C5.clipShadows = true;
		const C6 = new THREE.MeshStandardMaterial( { color: 0xaa88ff } ); C6.clippingPlanes = AL; C6.clipShadows = false;
		const C7 = new THREE.MeshStandardMaterial( { color: 0x88aaff } ); C7.clippingPlanes = AL; C7.clipShadows = true; C7.clipIntersection = true;
		const matOf = i => {

			const r = rnd();
			if ( i % 100 >= 50 && i % 100 < 58 ) return [ C5, C5, C6, C6, C7, C7, C5, C6 ][ i % 100 - 50 ]; // switches on one planes object
			if ( r < 0.04 ) return C2; if ( r < 0.06 ) return C4; if ( r < 0.075 ) return C3;
			if ( r < 0.10 ) return r < 0.085 ? C5 : r < 0.093 ? C6 : C7;
			const block = Math.floor( i / 120 ) % 3;
			return block === 0 ? A : block === 1 ? ( i % 2 ? A : B ) : ( i % 4 === 0 ? C1b : C1 );

		};

		for ( let i = 0; i < n; i ++ ) {

			const m = new THREE.Mesh( i % 5 === 0 ? ball : ( rnd() < 0.03 ? ranged : box ), matOf( i ) );
			place( m, i ); m.castShadow = i % 19 !== 0; m.receiveShadow = i % 2 === 0;
			scene.add( m ); meshes.push( m );

		}

		const global = new THREE.Plane( new THREE.Vector3( 0, 0, - 1 ), 1.5 );
		frame = f => {

			if ( f === 1 ) P1[ 0 ].constant -= 3;
			if ( f === 2 ) renderer.clippingPlanes = [ global ];
			if ( f === 3 ) { C1.clipShadows = false; C2.clipIntersection = true; renderer.localClippingEnabled = false; }
			if ( f === 4 ) { renderer.localClippingEnabled = true; renderer.clippingPlanes = []; }
			camera.position.x += 0.37;
			renderer.render( scene, camera );
			if ( R.dumpNow !== false ) { scene.traverse( o => read( 30, o ) ); read( 30, camera ); }

		};

	} else {

		const spot = new THREE.SpotLight( 0xffffff, 500, 0, 0.6 ); spot.position.set( - side, side, side * 1.5 ); spot.castShadow = true; spot.shadow.mapSize.set( 128, 128 ); scene.add( spot );
		const pool = [];
		for ( let i = 0; i < 40; i ++ ) pool.push( i % 2 ? new THREE.BoxGeometry( 0.5 + rnd(), 0.5 + rnd(), 0.5 + rnd() ) : new THREE.SphereGeometry( 0.4 + rnd() * 0.4, 6 + ( i % 5 ), 4 + ( i % 3 ) ) );
		for ( let i = 0; i < n; i ++ ) {

			// blocks of casters on one geometry (the walk asks for facts: most plain casters share the previous one's
			// geometry), every 9th a geometry of its own
			const g = i % 9 === 4 ? new THREE.BoxGeometry( 0.5 + rnd(), 0.6, 0.7 ) : pool[ Math.floor( i / 30 ) % pool.length ];
			const mat = i % 3 ? new THREE.MeshStandardMaterial( { color: new THREE.Color( rnd(), rnd(), rnd() ) } ) : new THREE.MeshLambertMaterial( { color: new THREE.Color( rnd(), rnd(), rnd() ), side: i % 29 === 0 ? THREE.DoubleSide : THREE.FrontSide } );
			const m = new THREE.Mesh( g, mat );
			place( m, i ); m.castShadow = i % 23 !== 0; m.receiveShadow = i % 2 === 0;
			scene.add( m ); meshes.push( m );

		}

		frame = f => {

			if ( f === 2 ) {

				const a = meshes[ n / 3 | 0 ], b = meshes[ ( n / 3 | 0 ) + 2 ], c = meshes[ ( n / 2 | 0 ) + 1 ], d = meshes[ ( n / 2 | 0 ) + 4 ];
				a.geometry.setDrawRange( 3, 12 );
				b.geometry = b.geometry.toNonIndexed();
				c.geometry = morph; c.updateMorphTargets(); // a morph-target geometry (new to the walk: its first user)
				const t = d.geometry; d.geometry = a.geometry; a.geometry = t;

			}

			if ( f === 3 ) { sun.shadow.autoUpdate = false; spot.shadow.autoUpdate = false; }
			if ( f === 4 ) { sun.shadow.autoUpdate = true; spot.shadow.autoUpdate = true; for ( let i = f; i < n; i += 9 ) meshes[ i ].position.z += 0.4; }
			camera.position.x += 0.37;
			renderer.render( scene, camera );
			if ( R.dumpNow !== false ) { scene.traverse( o => read( 30, o ) ); read( 30, camera ); }

		};

	}

	const floor = new THREE.Mesh( new THREE.PlaneGeometry( side * 3, side * 3 ), A ); floor.position.z = - 4; floor.receiveShadow = true; scene.add( floor );

	return { frames: 6, frame, scene, camera };

}
