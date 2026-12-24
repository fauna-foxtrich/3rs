// Scene for renders inside renders, run by this directory's run.mjs (default settings: nothing here needs --nodecline). Same contract:
// build( THREE, name, n, renderer, R ) -> { frames, frame( f ) }; `R` records.
//
// nested: a list of n meshes (runs of shared materials, and stretches where every mesh has a material of its own) in which user code
// renders other scenes. Both lists are planned, so the inner one overwrites the parameter block, command words and payload
// the outer replay works from (submit.js, planSeq):
//   every frame   a mirror: onBeforeRender renders another scene of n / 2 opaque and 150 transparent meshes, with its own camera, into a render target
//   frame 2       a second mirror later in the list, which renders the outer scene itself (and so meets the first mirror)
//   frame 3       an index's onUploadCallback, inside a run of one material: renders a scene to the canvas whose first mesh stands where
//                 the run began (so its matrices are the ones the uniform caches would still hold if the run had not been flushed)
//   frame 4       the same callback on a mesh with a material of its own (a HEAD draw)
//   frame 5       onBeforeCompile of a material in the middle renders the other scene
//   frame 6       user code the seam does not count: a getter on a material's opacity renders the other scene (in setProgram)
//   frame 7       plain

export const SCENES = { nested: [ 600 ] };

export function build( THREE, name, n, renderer, R ) {

	let seed = 1357;
	const rnd = () => ( seed = ( seed * 1664525 + 1013904223 ) >>> 0 ) / 4294967296;
	const side = Math.ceil( Math.sqrt( n ) );
	const eye = z => { const c = new THREE.PerspectiveCamera( 50, 640 / 360, 0.5, 5000 ); c.position.set( 0, 0, z ); return c; };
	const camera = eye( side * 2.5 + 10 ), camera2 = eye( side * 3 + 12 );
	const target = new THREE.WebGLRenderTarget( 64, 36 ), target2 = new THREE.WebGLRenderTarget( 64, 36 );
	const geos = Array.from( { length: 8 }, ( _, i ) => i % 2 ? new THREE.BoxGeometry( 1, 1 + i / 8, 1 ) : new THREE.SphereGeometry( 0.6, 5 + i, 4 ) );
	const shared = [ new THREE.MeshBasicMaterial(), new THREE.MeshLambertMaterial(), new THREE.MeshStandardMaterial() ];
	const glass = new THREE.MeshLambertMaterial( { transparent: true, opacity: 0.5 } );
	const lights = s => { s.add( new THREE.AmbientLight( 0xffffff, 0.4 ) ); const l = new THREE.DirectionalLight( 0xffffff, 2 ); l.position.set( 1, 2, 3 ); s.add( l ); };
	const fill = ( scene, count, own ) => {

		const a = [];
		for ( let i = 0; i < count; i ++ ) {

			// 40 meshes of one material, then 20 with one each
			const m = new THREE.Mesh( geos[ Math.floor( rnd() * 8 ) ], own && i % 60 >= 40 ? new THREE.MeshLambertMaterial( { color: Math.floor( rnd() * 0xffffff ) } ) : shared[ Math.floor( i / 60 ) % 3 ] );
			m.position.set( ( ( i % side ) - ( side - 1 ) / 2 ) * 2, ( Math.floor( i / side ) - ( side - 1 ) / 2 ) * 2, rnd() * 2 );
			m.rotation.set( rnd() * 6, rnd() * 6, rnd() * 6 );
			if ( i % 17 === 3 ) m.scale.x = - 1;
			m.renderOrder = i;
			scene.add( m ); a.push( m );

		}

		return a;

	};

	const outer = new THREE.Scene(), inner = new THREE.Scene(), echo = new THREE.Scene();
	lights( outer ); lights( inner );
	const meshes = fill( outer, n, true ), others = fill( inner, Math.floor( n / 2 ), true );
	// the inner scene's last list is the transparent one: another list, base and count than the outer list it interrupts
	for ( const m of fill( inner, 150, false ) ) { m.material = glass; m.position.z += 3; others.push( m ); }
	const read = ( tag, o ) => { R.add( tag, o.modelViewMatrix.elements ); R.add( tag + 1, o.normalMatrix.elements ); };

	const into = ( rt, scene, cam ) => { const old = renderer.getRenderTarget(); renderer.setRenderTarget( rt ); renderer.render( scene, cam ); renderer.setRenderTarget( old ); };
	const mirror = meshes[ 130 ], mirror2 = meshes[ 400 ];
	mirror.onBeforeRender = () => { into( target, inner, camera2 ); read( 40, others[ 7 ] ); };

	// the run of the basic material that starts at 180: its first mesh again, then enough others to be planned
	const start = meshes[ 180 ], late = meshes[ 195 ], alone = meshes[ 345 ], compiled = meshes[ 290 ], got = meshes[ 296 ];
	const k = { once: false };
	Object.defineProperty( got.material, 'opacity', { get() { if ( k.once ) { k.once = false; into( target, inner, camera2 ); } return 1; } } );
	for ( let i = 0; i < 120; i ++ ) { const s = i === 0 ? start : others[ i ], m = new THREE.Mesh( s.geometry, shared[ 0 ] ); m.position.copy( s.position ); m.rotation.copy( s.rotation ); m.scale.copy( s.scale ); m.renderOrder = i; echo.add( m ); }
	late.geometry = new THREE.BoxGeometry( 1, 2, 1 ); alone.geometry = new THREE.BoxGeometry( 2, 1, 1 );
	const canvasEcho = () => { const a = renderer.autoClear; renderer.autoClear = false; renderer.render( echo, camera ); renderer.autoClear = a; };

	const frame = f => {

		if ( f === 2 ) { let deep = 0; mirror2.onBeforeRender = () => { if ( deep === 0 ) { deep = 1; into( target2, outer, camera2 ); deep = 0; read( 42, meshes[ 401 ] ); read( 44, meshes[ 5 ] ); } }; }
		if ( f === 3 ) { delete mirror2.onBeforeRender; late.geometry.index.onUploadCallback = canvasEcho; late.geometry.index.needsUpdate = true; }
		if ( f === 4 ) { alone.geometry.index.onUploadCallback = canvasEcho; alone.geometry.index.needsUpdate = true; }
		if ( f === 5 ) { let once = true; compiled.material.onBeforeCompile = () => { if ( once ) { once = false; into( target, inner, camera2 ); } }; compiled.material.needsUpdate = true; }

		k.once = f === 6;

		camera.position.x += 0.2; camera2.position.y += 0.1;
		meshes[ f * 3 ].position.z += 1;
		renderer.render( outer, camera );
		for ( const m of meshes ) read( 30, m );
		for ( const m of others ) read( 32, m );

	};

	return { frames: 8, frame };

}
