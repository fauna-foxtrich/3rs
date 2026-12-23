// Scene for the render seam S8 (binding records, src/wasm/bind.js; 3rs/reports/render-s8.md), run by this directory's run.mjs.
// Same contract as the others: build( THREE, name, n, renderer, R ) -> { frames, frame( f ) }; `R` records.
//
// bindings: many geometries drawn by many programs, main pass and a sun's shadow pass; every frame changes one of the things three's
// bindingStates.setup looks at, one that must send the draw back to three's setup:
//   frame 1   nothing (the records of frame 0 are used)
//   frame 2   a position attribute replaced (setAttribute); an attribute map entry replaced by plain assignment
//   frame 3   normal, uv, uv1, color, tangent and a ShaderMaterial's own attribute replaced, one geometry each
//   frame 4   an index replaced; an index removed; an index's version bumped
//   frame 5   an InterleavedBufferAttribute's data object replaced
//   frame 6   a geometry disposed (and hidden) whose index another geometry shares; two disposed and drawn again
//   frame 7   renderer.resetState() before the render, and again from a hook in the middle of the list
//   frame 8   a material disposed (its program goes) and drawn again
//   frame 9   an index upload callback that replaces the geometry's normal while three sets the VAO up
//   frame 10  ... and the normal it replaced put back; a mesh whose new normal was set up while a callback ran gets its first one back
//   frame 11  onBeforeRender hooks that swap a geometry's position between draws of the same frame: A B A
//   frame 12  another renderer draws the scene, then an index is bumped, it draws again, then this one
//   frame 13  plain
// Always there: a wireframe and a solid user of one program and geometry, more programs on one geometry than are recorded, a
// ShaderMaterial with an attribute of its own and one with defaultAttributeValues, a RawShaderMaterial shared by a Mesh
// and an InstancedMesh, an InstancedMesh and a Mesh of one geometry and material.

export const SCENES = { bindings: [ 400 ] };

export function build( THREE, name, n, renderer, R ) {

	let seed = 97531;
	const rnd = () => ( seed = ( seed * 1664525 + 1013904223 ) >>> 0 ) / 4294967296;
	const scene = new THREE.Scene();
	const camera = new THREE.PerspectiveCamera( 50, 640 / 360, 0.5, 5000 );
	const side = Math.ceil( Math.sqrt( n ) );
	camera.position.set( 0, 0, side * 2.5 + 10 );
	scene.add( new THREE.AmbientLight( 0xffffff, 0.4 ) );
	const sun = new THREE.DirectionalLight( 0xffffff, 2 );
	sun.position.set( side * 0.3, side * 0.4, side * 1.5 );
	sun.castShadow = true; sun.shadow.mapSize.set( 128, 128 );
	const sc = sun.shadow.camera; sc.left = sc.bottom = - side * 1.2; sc.right = sc.top = side * 1.2; sc.near = 1; sc.far = side * 6;
	scene.add( sun );
	renderer.shadowMap.enabled = true;

	const tex = new THREE.DataTexture( new Uint8Array( 16 ).fill( 200 ), 2, 2 ); tex.needsUpdate = true;
	const tex1 = new THREE.DataTexture( new Uint8Array( 16 ).fill( 100 ), 2, 2 ); tex1.needsUpdate = true; tex1.channel = 1;

	const box = () => {

		const g = new THREE.BoxGeometry( 1, 1, 1 ), k = g.attributes.position.count;
		g.setAttribute( 'uv1', g.attributes.uv.clone() );
		g.setAttribute( 'color', new THREE.BufferAttribute( new Float32Array( k * 3 ).fill( 0.7 ), 3 ) );
		g.setAttribute( 'tangent', new THREE.BufferAttribute( new Float32Array( k * 4 ).fill( 0.5 ), 4 ) );
		return g;

	};

	const G = {};
	for ( const k of [ 'pos', 'assign', 'normal', 'uv', 'uv1', 'color', 'tangent', 'index', 'noindex', 'version', 'disposed', 'callback', 'swap', 'many', 'shaderA', 'shaderD', 'raw', 'inst', 'two' ] ) G[ k ] = box();
	G.shareA = box(); G.shareB = box(); G.shareB.setIndex( G.shareA.index );
	G.flat = box().toNonIndexed();
	const single = box();
	G.shaderA.setAttribute( 'wobble', new THREE.BufferAttribute( new Float32Array( G.shaderA.attributes.position.count ).fill( 0.1 ), 1 ) );
	G.shaderD.deleteAttribute( 'color' );
	const inter = ( src, v ) => {

		const p = src.attributes.position, q = src.attributes.normal, a = new Float32Array( p.count * 6 );
		for ( let i = 0; i < p.count; i ++ ) a.set( [ p.getX( i ) * v, p.getY( i ), p.getZ( i ), q.getX( i ), q.getY( i ), q.getZ( i ) ], i * 6 );
		return new THREE.InterleavedBuffer( a, 6 );

	};

	G.inter = box();
	const ib0 = inter( G.pos, 1 ), ib1 = inter( G.pos, 1.5 );
	G.inter.setAttribute( 'position', new THREE.InterleavedBufferAttribute( ib0, 3, 0 ) );
	G.inter.setAttribute( 'normal', new THREE.InterleavedBufferAttribute( ib0, 3, 3 ) );

	const all = { vertexColors: true, map: tex, aoMap: tex1, normalMap: tex };
	const STD = new THREE.MeshStandardMaterial( all );
	const LAM = new THREE.MeshLambertMaterial( { vertexColors: true, map: tex } );
	const GONE = new THREE.MeshPhongMaterial( { vertexColors: true } );
	const WIRE = new THREE.MeshStandardMaterial( { ...all, wireframe: true } );
	const vs = 'varying vec3 vC; void main() { vC = vec3( 1.0 ); gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }';
	const fs = 'varying vec3 vC; void main() { gl_FragColor = vec4( vC, 1.0 ); }';
	const SHA = new THREE.ShaderMaterial( { vertexShader: 'attribute float wobble; ' + vs.replace( 'vec3( 1.0 )', 'vec3( wobble )' ), fragmentShader: fs } );
	const SHD = new THREE.ShaderMaterial( { vertexShader: vs.replace( 'vec3( 1.0 )', 'color' ), fragmentShader: fs, vertexColors: true } );
	const RAW = new THREE.RawShaderMaterial( { vertexShader: 'precision highp float; attribute vec3 position; uniform mat4 projectionMatrix; uniform mat4 modelViewMatrix; ' + vs, fragmentShader: 'precision highp float; ' + fs } );
	const MANY = [ new THREE.MeshBasicMaterial(), new THREE.MeshLambertMaterial(), new THREE.MeshPhongMaterial(), new THREE.MeshStandardMaterial(), new THREE.MeshToonMaterial(), new THREE.MeshNormalMaterial(), new THREE.MeshMatcapMaterial(),
		new THREE.MeshDepthMaterial(), new THREE.MeshBasicMaterial( { map: tex } ), new THREE.MeshPhysicalMaterial( { clearcoat: 1 } ), new THREE.MeshLambertMaterial( { map: tex } ) ];

	const meshes = [], users = {};
	const add = ( m, key ) => {

		const i = meshes.length;
		m.position.set( ( ( i % side ) - ( side - 1 ) / 2 ) * 2, ( Math.floor( i / side ) - ( side - 1 ) / 2 ) * 2, rnd() );
		m.rotation.set( rnd(), rnd(), rnd() );
		m.castShadow = true; m.receiveShadow = i % 2 === 0;
		scene.add( m ); meshes.push( m ); ( users[ key ] ||= [] ).push( m );
		return m;

	};

	const keys = Object.keys( G );

	for ( let i = 0; meshes.length < n; i ++ ) {

		const key = keys[ i % keys.length ], g = G[ key ];
		if ( key === 'many' ) for ( const mat of MANY ) add( new THREE.Mesh( g, mat ), key );
		else if ( key === 'shaderA' ) add( new THREE.Mesh( g, SHA ), key );
		else if ( key === 'shaderD' ) { SHD.defaultAttributeValues.color = [ 0.2, 0.4, 0.6 ]; add( new THREE.Mesh( g, SHD ), key ); }
		else if ( key === 'raw' ) { add( new THREE.Mesh( g, RAW ), key ); const im = new THREE.InstancedMesh( g, RAW, 2 ); im.setMatrixAt( 0, new THREE.Matrix4() ); im.setMatrixAt( 1, new THREE.Matrix4() ); add( im, key ); }
		else if ( key === 'inst' ) { add( new THREE.Mesh( g, STD ), key ); const im = new THREE.InstancedMesh( g, STD, 2 ); im.setMatrixAt( 0, new THREE.Matrix4() ); im.setMatrixAt( 1, new THREE.Matrix4() ); add( im, key ); }
		else {

			add( new THREE.Mesh( g, STD ), key );
			add( new THREE.Mesh( g, i % 2 ? LAM : GONE ), key );
			if ( key === 'two' ) add( new THREE.Mesh( g, WIRE ), key );

		}

	}

	const lone = add( new THREE.Mesh( single, STD ), 'lone' ); // one draw of its program a frame

	// the draw order is the order they were made in: hooks run between known draws
	meshes.forEach( ( m, i ) => { m.renderOrder = Math.floor( i / 40 ); } );

	let other = null, oldNormal = null, loneNormal = null;

	const frame = f => {

		if ( f === 2 ) { G.pos.setAttribute( 'position', G.pos.attributes.position.clone() ); G.assign.attributes.position = G.assign.attributes.position.clone(); }
		if ( f === 3 ) for ( const k of [ 'normal', 'uv', 'uv1', 'color', 'tangent' ] ) G[ k ].attributes[ k ] = G[ k ].attributes[ k ].clone();
		if ( f === 3 ) G.shaderA.attributes.wobble = G.shaderA.attributes.wobble.clone(); // the attribute only a custom program reads
		if ( f === 4 ) { G.index.setIndex( G.index.index.clone() ); G.noindex.setIndex( null ); G.version.index.needsUpdate = true; }
		if ( f === 5 ) G.inter.attributes.position.data = ib1;
		if ( f === 6 ) { G.shareA.dispose(); for ( const m of users.shareA ) m.visible = false; G.disposed.dispose(); G.flat.dispose(); }

		if ( f === 7 ) {

			renderer.resetState();
			users.two[ 1 ].onBeforeRender = () => renderer.resetState();

		}

		if ( f === 8 ) { delete users.two[ 1 ].onBeforeRender; GONE.dispose(); }

		if ( f === 9 ) {

			// from a hook of the main pass: the program that reads the normal is the one being set up
			oldNormal = G.callback.attributes.normal;
			const next = oldNormal.clone(), g = G.callback;
			g.index.onUploadCallback = () => { g.attributes.normal = next; };
			users.callback[ 0 ].onBeforeRender = () => { g.index.needsUpdate = true; };
			renderer.render( scene, camera ); // `next` has no buffer yet in the first of these
			g.attributes.normal = oldNormal;

			// the lone mesh: another normal, set up while user code runs, then (frame 10) the first one again
			loneNormal = single.attributes.normal;
			single.attributes.normal = loneNormal.clone();
			single.index.onUploadCallback = () => {};
			lone.onBeforeRender = () => { single.index.needsUpdate = true; };

		}

		if ( f === 10 ) { delete users.callback[ 0 ].onBeforeRender; delete lone.onBeforeRender; G.callback.attributes.normal = oldNormal; single.attributes.normal = loneNormal; }

		if ( f === 11 ) {

			const a = G.swap.attributes.position, b = a.clone(), u = users.swap;
			G.swap.attributes.position = b; renderer.render( scene, camera ); // both have buffers
			G.swap.attributes.position = a;
			u.forEach( ( m, i ) => { m.onBeforeRender = () => { G.swap.attributes.position = i % 2 ? b : a; }; } );

		}

		if ( f === 12 ) {

			for ( const m of users.swap ) delete m.onBeforeRender;
			other = new THREE.WebGLRenderer( { antialias: false } );
			other.setSize( 64, 36 ); other.shadowMap.enabled = true;
			other.render( scene, camera );
			G.version.index.needsUpdate = true;
			sun.shadow.map.dispose(); sun.shadow.map = null; // a shadow map belongs to one renderer
			other.render( scene, camera );
			sun.shadow.map.dispose(); sun.shadow.map = null;

		}

		if ( f === 13 ) other.dispose();

		camera.position.x += 0.1;
		renderer.render( scene, camera );
		R.add( 30, camera.modelViewMatrix.elements );

	};

	return { frames: 14, frame, scene, camera };

}
