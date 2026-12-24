// Scene for the render seam S8's HEAD draws (a run start whose geometry side the plan proved; 3rs/reports/render-s8.md), run by this
// directory's run.mjs. Same contract: build( THREE, name, n, renderer, R ) -> { frames, frame( f ) }; `R` records.
//
// heads: nearly every mesh has a material of its own, in few programs, so nearly every draw is a HEAD: Basic, Lambert, Phong, Standard, Toon,
// Normal, Shader; BackSide / DoubleSide; pairs that share a material (a FAST draw continues a HEAD) and pairs that share a
// ShaderMaterial (it must not); equal transforms in a row (no upload); negative and zero scales; receiveShadow mixed; indexed,
// non-indexed, ranged geometries; empty ranges; hooks, wireframe and lines in between (STOCK draws).
//   frame 2   a hook in the middle of the list that moves a later object and the camera
//   frame 3   onBeforeCompile and texture.onUpdate callbacks that change, for their own draw: draw range, index, matrices; and the next mesh's
//   frame 4   texture.onUpdate callbacks: one mirrors its mesh and makes the material wireframe, one empties the range
//   frame 5   transforms and draw ranges changed; the ShaderMaterials' uniforms changed
//   frame 6   an index upload callback inside a HEAD draw that moves everything
//   frame 7   plain, other camera

export const SCENES = { heads: [ 700 ] };

export function build( THREE, name, n, renderer, R ) {

	let seed = 8642;
	const rnd = () => ( seed = ( seed * 1664525 + 1013904223 ) >>> 0 ) / 4294967296;
	const scene = new THREE.Scene();
	const camera = new THREE.PerspectiveCamera( 50, 640 / 360, 0.5, 5000 );
	const side = Math.ceil( Math.sqrt( n ) );
	camera.position.set( 0, 0, side * 2.5 + 10 );
	scene.add( new THREE.AmbientLight( 0xffffff, 0.4 ) );
	const sun = new THREE.DirectionalLight( 0xffffff, 2 );
	sun.position.set( side * 0.3, side * 0.4, side * 1.5 ); sun.castShadow = true; sun.shadow.mapSize.set( 128, 128 );
	const sc = sun.shadow.camera; sc.left = sc.bottom = - side * 1.2; sc.right = sc.top = side * 1.2; sc.near = 1; sc.far = side * 6;
	scene.add( sun );
	renderer.shadowMap.enabled = true;

	const texture = () => { const t = new THREE.DataTexture( new Uint8Array( 16 ).fill( 200 ), 2, 2 ); t.needsUpdate = true; return t; };
	const colour = () => new THREE.Color( rnd(), rnd(), rnd() );
	const vs = 'uniform float k; varying vec3 vN; void main() { vN = normalMatrix * normal * k; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }';
	const fs = 'varying vec3 vN; void main() { gl_FragColor = vec4( vN, 1.0 ); }';
	const makers = [
		() => new THREE.MeshStandardMaterial( { color: colour() } ), () => new THREE.MeshLambertMaterial( { color: colour() } ),
		() => new THREE.MeshPhongMaterial( { color: colour() } ), () => new THREE.MeshBasicMaterial( { color: colour() } ),
		() => new THREE.MeshStandardMaterial( { color: colour(), side: THREE.BackSide } ), () => new THREE.MeshLambertMaterial( { color: colour(), side: THREE.DoubleSide } ),
		() => new THREE.MeshToonMaterial( { color: colour() } ), () => new THREE.MeshNormalMaterial(),
		() => new THREE.ShaderMaterial( { vertexShader: vs, fragmentShader: fs, uniforms: { k: { value: rnd() } } } ),
		() => new THREE.MeshStandardMaterial( { color: colour(), map: texture() } )
	];
	const geos = [];
	for ( let i = 0; i < 40; i ++ ) {

		let g = i % 3 ? new THREE.BoxGeometry( 0.5 + rnd(), 1, 1 ) : new THREE.SphereGeometry( 0.6, 5 + i % 4, 4 );
		if ( i % 7 === 3 ) g = g.toNonIndexed();
		if ( i % 9 === 4 ) g.setDrawRange( 6, 18 );
		if ( i === 20 ) g.setDrawRange( 0, 0 );
		if ( i === 30 ) g.setDrawRange( 100000, 6 );
		geos.push( g );

	}

	const lineGeo = new THREE.BufferGeometry().setFromPoints( [ new THREE.Vector3(), new THREE.Vector3( 1, 1, 0 ) ] );
	const LINE = new THREE.LineBasicMaterial();
	const meshes = [];
	const place = ( m, i ) => {

		m.position.set( ( ( i % side ) - ( side - 1 ) / 2 ) * 2, ( Math.floor( i / side ) - ( side - 1 ) / 2 ) * 2, rnd() * 2 );
		m.rotation.set( rnd() * 6, rnd() * 6, rnd() * 6 );
		if ( i % 11 === 5 ) m.scale.x = - 1;
		if ( i % 101 === 50 ) m.scale.set( 0, 0, 0 );

	};

	let mat = null;
	for ( let i = 0; i < n; i ++ ) {

		const prev = meshes[ i - 1 ];
		if ( i % 5 !== 2 ) mat = makers[ Math.floor( rnd() * makers.length ) ](); // else the previous mesh's: a continuation, or a second ShaderMaterial draw
		const geo = geos[ Math.floor( rnd() * geos.length ) ];
		const m = i % 97 === 60 ? new THREE.Line( lineGeo, LINE ) : new THREE.Mesh( geo, i % 89 === 70 ? new THREE.MeshStandardMaterial( { wireframe: true } ) : mat );
		place( m, i );
		if ( i % 13 === 7 ) { m.position.copy( prev.position ); m.quaternion.copy( prev.quaternion ); m.scale.copy( prev.scale ); }
		m.castShadow = i % 3 === 0; m.receiveShadow = rnd() < 0.5;
		m.renderOrder = i; // drawn in this order
		scene.add( m ); meshes.push( m );

	}

	const read = ( tag, o ) => { R.add( tag, o.modelViewMatrix.elements ); R.add( tag + 1, o.normalMatrix.elements ); };
	const nudge = i => { meshes[ i ].position.y += 1; meshes[ i ].updateMatrixWorld(); };
	const own = ( i, material ) => { meshes[ i ].geometry = new THREE.BoxGeometry( 1, 1, 1 ); meshes[ i ].material = material; return meshes[ i ].geometry; };
	// meshes whose materials run user code inside setProgram, and one whose index does inside the binding setup
	const cm = new THREE.MeshPhongMaterial(), tm = new THREE.MeshLambertMaterial( { map: texture() } );
	const em = new THREE.MeshBasicMaterial( { map: texture() } ), xm = new THREE.MeshPhongMaterial( { map: texture() } );
	const cg = own( 200, cm ), eg = own( 400, em ), xg = own( 250, xm ), ig = own( 500, new THREE.MeshStandardMaterial() );
	own( 300, tm );

	const frame = f => {

		if ( f === 2 ) meshes[ 350 ].onBeforeRender = function () {

			read( 40, meshes[ 351 ] );
			nudge( 351 );
			camera.matrixWorldInverse.elements[ 12 ] += 0.25;

		};
		if ( f === 3 ) {

			delete meshes[ 350 ].onBeforeRender;
			cm.onBeforeCompile = () => { read( 42, meshes[ 200 ] ); read( 44, meshes[ 201 ] ); cg.setDrawRange( 3, 12 ); nudge( 200 ); nudge( 201 ); };
			cm.needsUpdate = true;
			xm.map.onUpdate = () => { xg.setIndex( null ); meshes[ 250 ].modelViewMatrix.elements[ 13 ] += 0.5; };
			xm.map.needsUpdate = true;

		}

		if ( f === 4 ) {

			xm.map.onUpdate = null;
			tm.map.onUpdate = () => { meshes[ 300 ].scale.x = - 1; meshes[ 300 ].updateMatrixWorld(); tm.wireframe = true; };
			tm.map.needsUpdate = true;
			em.map.onUpdate = () => { eg.setDrawRange( 100000, 3 ); };
			em.map.needsUpdate = true;

		}

		if ( f === 5 ) {

			tm.map.onUpdate = null; em.map.onUpdate = null; tm.wireframe = false; eg.setDrawRange( 0, Infinity );
			for ( let i = 0; i < n; i += 7 ) { meshes[ i ].rotation.x += 0.3; meshes[ i ].receiveShadow = ! meshes[ i ].receiveShadow; }
			for ( let i = 1; i < geos.length; i += 6 ) geos[ i ].setDrawRange( 0, 12 );
			for ( const m of meshes ) if ( m.material.isShaderMaterial ) { m.material.uniforms.k.value += 0.5; m.material.uniformsNeedUpdate = true; }

		}

		if ( f === 6 ) {

			meshes[ 500 ].castShadow = false; // uploaded in the main pass only
			ig.index.onUploadCallback = () => { read( 46, meshes[ 501 ] ); for ( const m of meshes ) { m.position.x += 0.1; m.updateMatrixWorld(); } };
			ig.index.needsUpdate = true;

		}

		camera.position.x += 0.21;
		if ( f === 7 ) camera.rotation.z = 0.2;
		renderer.render( scene, camera );
		for ( const m of meshes ) read( 30, m );

	};

	return { frames: 8, frame };

}
