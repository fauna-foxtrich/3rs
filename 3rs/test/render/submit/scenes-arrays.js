// Material arrays in the main pass: every mesh is new Mesh( geometry, [ ... ] ) with groups, as viewers and converters make them; each group is an item
// of the list with a range of its own. Same contract as the others: build( THREE, name, n, renderer, R ) -> { frames, frame( f ) }; `R` records.
//
// arrays: one group or up to four; groups with one material in a row (a FAST draw of the same object, other range), materials shared between meshes
// and with meshes of a single one; a missing index, an invisible material, null; groups that are open (Infinity), empty, past the end, out of the draw
// range, not whole, negative, overlapping; geometries shared and not, indexed and not, with a draw range; back sides, transparent, glass, wireframe, ShaderMaterial;
// mirrored; the user's own objects as groups; an instanced mesh and skinned ones. Two lights, with shadows (n 300: without, so that no
// shadow pass has the facts read again; n 40: a sun and two meshes at NaN, whose matrices three uploads for every group).
//   frame 1  plain, other camera (the facts are cull's now)
//   frame 2  groups changed between renders: a range, a material index, one more, one fewer; a material put into an array; a draw range
//   frame 3  a draw hook in the middle of the list changes ranges, material and draw range of meshes behind it, and reads two matrices
//   frame 4  an onBeforeCompile changes the range of its own group and of the next, and moves its mesh; a texture's onUpdate makes its group empty
//   frame 5  an index upload inside a draw changes groups behind it
//   frame 6  a hook that renders the scene into a target (another camera, a material hidden meanwhile)
//   frame 7  no sorting; groups cleared on some geometries
//   frame 8  sorted by the user; plain otherwise
//   frame 9  casters in one place, single materials and arrays: the shadowSide getter of one renders another scene inside the shadow pass, so the next upload
//            of the same matrix is not the one before it
//   frame 10 an index upload inside a shadow draw of an array renders that scene, gives its mesh hooks and changes its groups
//   frame 11 as frame 9, between two groups of a mesh that starts a run

export const SCENES = { arrays: [ 600, 300, 40 ] };

export function build( THREE, name, n, renderer, R ) {

	let seed = 97531;
	const rnd = () => ( seed = ( seed * 1664525 + 1013904223 ) >>> 0 ) / 4294967296, int = k => Math.floor( rnd() * k );
	const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera( 50, 640 / 360, 0.5, 5000 ), side = Math.ceil( Math.sqrt( n ) );
	camera.position.set( 0, 0, side * 2.5 + 10 );
	scene.add( new THREE.AmbientLight( 0xffffff, 0.4 ) );
	const sun = new THREE.DirectionalLight( 0xffffff, 2 );
	sun.position.set( n === 40 ? NaN : side * 0.3, side * 0.4, side * 1.5 ); sun.castShadow = true; sun.shadow.mapSize.set( 128, 128 );
	const sc = sun.shadow.camera; sc.left = sc.bottom = - side * 1.2; sc.right = sc.top = side * 1.2; sc.near = 1; sc.far = side * 6;
	const lamp = new THREE.PointLight( 0xffcc88, 900 ); lamp.position.set( 0, 0, side ); lamp.castShadow = true; lamp.shadow.mapSize.set( 64, 64 );
	scene.add( sun, lamp );
	renderer.shadowMap.enabled = n !== 300;

	const texture = () => { const t = new THREE.DataTexture( new Uint8Array( 16 ).fill( 200 ), 2, 2 ); t.needsUpdate = true; return t; };
	const colour = () => new THREE.Color( rnd(), rnd(), rnd() );
	const mats = [];
	for ( let i = 0; i < 16; i ++ ) mats.push( new [ THREE.MeshPhongMaterial, THREE.MeshStandardMaterial, THREE.MeshLambertMaterial, THREE.MeshBasicMaterial ][ i % 4 ]( { color: colour(), side: [ THREE.FrontSide, THREE.DoubleSide, THREE.BackSide ][ i % 5 % 3 ] } ) );
	const odd = [
		new THREE.MeshPhongMaterial( { transparent: true, opacity: 0.5 } ), new THREE.MeshPhongMaterial( { transparent: true, opacity: 0.5, side: THREE.DoubleSide } ),
		new THREE.MeshBasicMaterial( { wireframe: true } ), new THREE.MeshBasicMaterial( { visible: false } ), null, undefined,
		new THREE.ShaderMaterial( { vertexShader: 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }', fragmentShader: 'void main() { gl_FragColor = vec4( 1.0 ); }' } )
	];
	const pick = () => int( 9 ) === 0 ? odd[ int( odd.length ) ] : mats[ int( 16 ) ];
	const GROUPS = [
		g => { g.addGroup( 0, 36, 0 ); }, g => { g.addGroup( 0, Infinity, 0 ); }, g => { g.addGroup( 0, 18, 0 ); g.addGroup( 18, 18, 1 ); }, g => { g.addGroup( 0, 6, 0 ); g.addGroup( 6, 6, 0 ); g.addGroup( 12, 24, 1 ); },
		g => { g.addGroup( 6, 0, 0 ); g.addGroup( 6, 12, 0 ); }, g => { g.addGroup( 30, 60, 0 ); g.addGroup( 90, 6, 0 ); g.addGroup( 0, 6, 0 ); }, g => { g.addGroup( 1.5, 6, 0 ); g.addGroup( 3, 6.5, 0 ); g.addGroup( 0, 12, 0 ); },
		g => { g.addGroup( - 6, 12, 0 ); g.addGroup( 0, 12, 0 ); g.addGroup( 6, 12, 1 ); }, g => { g.groups = [ { start: 0, count: 12, materialIndex: 1 }, { start: 12, count: NaN, materialIndex: 0 }, { start: 12, count: 12, materialIndex: 0 } ]; }, g => { g.addGroup( 0, 36, 7 ); g.addGroup( 12, - 6, 0 ); g.addGroup( 0, 36, 1 ); }
	];
	const geometry = i => {

		let g = i % 4 === 3 ? new THREE.BoxGeometry( 0.5 + rnd(), 1, 1 ).toNonIndexed() : new THREE.BoxGeometry( 0.5 + rnd(), 1, 1 );
		g.clearGroups(); GROUPS[ i < 20 ? i % 10 : ( rnd() < 0.6 ? int( 4 ) : int( 10 ) ) ]( g );
		if ( i % 13 === 6 ) g.setDrawRange( 3, 24 );
		return g;

	};
	const shared = Array.from( { length: 20 }, ( _, i ) => geometry( i ) ), arrays = Array.from( { length: 12 }, () => [ pick(), pick() ] ), meshes = [];
	for ( let i = 0; i < n; i ++ ) {

		const geo = i % 3 ? geometry( 20 + i ) : shared[ int( 20 ) ];
		const m = new THREE.Mesh( geo, i % 10 === 9 ? mats[ int( 8 ) ] : i % 5 === 1 ? arrays[ int( 12 ) ] : [ pick(), pick() ] );
		m.position.set( ( ( i % side ) - ( side - 1 ) / 2 ) * 2, ( Math.floor( i / side ) - ( side - 1 ) / 2 ) * 2, rnd() * 2 ); m.rotation.set( rnd() * 6, rnd() * 6, rnd() * 6 );
		if ( i % 11 === 5 ) m.scale.x = - 1;
		m.castShadow = i % 3 !== 1; m.receiveShadow = rnd() < 0.5;
		scene.add( m ); meshes.push( m );

	}

	// kinds that three uploads more for at each draw, with arrays
	const inst = new THREE.InstancedMesh( shared[ 2 ], [ mats[ 8 ], mats[ 9 ] ], 3 ), v = new THREE.Matrix4();
	for ( let i = 0; i < 3; i ++ ) inst.setMatrixAt( i, v.makeTranslation( i * 2, 1, 3 ) );
	const sg = shared[ 2 ].clone(), c = sg.attributes.position.count; sg.setAttribute( 'skinIndex', new THREE.Uint16BufferAttribute( new Uint16Array( c * 4 ), 4 ) ); sg.setAttribute( 'skinWeight', new THREE.Float32BufferAttribute( new Float32Array( c * 4 ).fill( 0.25 ), 4 ) );
	const skins = [ 0, 1, 2 ].map( i => { const m = new THREE.SkinnedMesh( sg, [ mats[ 8 ], mats[ 9 ] ] ), bone = new THREE.Bone(); bone.position.x = i; m.add( bone ); m.position.set( i * 2, - 1, 3 ); m.bind( new THREE.Skeleton( [ bone ] ) ); return m; } );
	for ( const m of [ inst, ...skins ] ) { m.castShadow = true; scene.add( m ); meshes.push( m ); }

	const read = ( tag, o ) => { R.add( tag, o.modelViewMatrix.elements ); R.add( tag + 1, o.normalMatrix.elements ); };
	// meshes with materials and geometries of their own, drawn first and in this order: the user code of frames 3 to 6 is theirs
	const own = Array.from( { length: 12 }, ( _, i ) => {

		const g = new THREE.BoxGeometry(); g.clearGroups(); g.addGroup( 0, 12, 0 ); g.addGroup( 12, 12, 0 ); g.addGroup( 24, 12, 1 );
		const m = new THREE.Mesh( g, [ new THREE.MeshPhongMaterial( { map: texture() } ), new THREE.MeshLambertMaterial() ] );
		m.position.set( i - 6, 0, 4 ); m.renderOrder = - 20 + i; scene.add( m ); meshes.push( m ); return m;

	} );
	const change = ( m, s, c ) => { m.geometry.groups[ 1 ].start = s; m.geometry.groups[ 1 ].count = c; };
	const target = new THREE.WebGLRenderTarget( 64, 64 ), other = camera.clone(); other.position.set( 3, 2, side * 2 ); other.updateMatrixWorld();

	// casters in one place, in a row, the last things in the scene
	const scene2 = new THREE.Scene(), sun2 = new THREE.DirectionalLight( 0xffffff, 2 ); sun2.position.set( 3, 4, 10 ); sun2.castShadow = true; sun2.shadow.mapSize.set( 64, 64 );
	scene2.add( sun2, new THREE.Mesh( new THREE.BoxGeometry(), mats[ 0 ] ), new THREE.Mesh( new THREE.BoxGeometry(), mats[ 3 ] ) ); scene2.children.forEach( ( o, i ) => { if ( i ) { o.castShadow = true; o.position.x = i; } } );
	let renders = false, deep = false;
	const inside = () => { if ( renders === false || deep ) return; deep = true; const t = renderer.getRenderTarget(); renderer.setRenderTarget( target ); renderer.render( scene2, other ); renderer.setRenderTarget( t ); deep = false; };
	const getter = new THREE.MeshPhongMaterial(); Object.defineProperty( getter, 'shadowSide', { get() { inside(); return null; } } );
	const getter2 = new THREE.MeshPhongMaterial(); let second = false; Object.defineProperty( getter2, 'shadowSide', { get() { if ( second ) { renders = true; inside(); renders = false; } return null; } } );
	const two = new THREE.BoxGeometry(); two.clearGroups(); two.addGroup( 0, 12, 0 ); two.addGroup( 12, 24, 1 );
	const late = two.clone(), unseen = new THREE.MeshBasicMaterial( { visible: false } );
	// ( the first is the first user of `late`, and draws nothing: the upload of its index falls into the run )
	const row = [ unseen, mats[ 0 ], mats[ 5 ], getter, [ mats[ 0 ], mats[ 5 ] ], [ mats[ 0 ], getter ], [ getter, mats[ 0 ] ], mats[ 5 ], [ mats[ 0 ], mats[ 5 ] ], [ mats[ 0 ], mats[ 5 ] ], mats[ 0 ], [ mats[ 0 ], mats[ 5 ] ], mats[ 5 ], [ mats[ 0 ], getter2 ], mats[ 5 ] ].map( ( m, i ) => {

		const o = new THREE.Mesh( i === 0 || i === 9 ? late : two, m ); o.position.set( 0, 0, 6 ); o.castShadow = true; o.frustumCulled = false; if ( i === 11 ) o.customDepthMaterial = new THREE.MeshDepthMaterial( { side: THREE.BackSide } ); scene.add( o ); return o;

	} );

	if ( n === 40 ) meshes[ 2 ].position.x = own[ 0 ].position.x = NaN;

	const frame = f => {

		renders = f === 9; second = f === 11;
		if ( f === 11 ) { for ( const m of meshes ) m.visible = true; delete row[ 9 ].onBeforeShadow; delete row[ 9 ].onAfterShadow; }
		if ( f === 10 ) { late.index.onUploadCallback = () => { renders = true; inside(); renders = false; late.groups[ 1 ].count = 6; row[ 9 ].onBeforeShadow = row[ 9 ].onAfterShadow = ( a, o, b, c, g, m, group ) => R.add( 50, [ g.groups.indexOf( group ) ] ); }; late.index.needsUpdate = true; for ( const m of meshes ) m.visible = false; }
		if ( f === 2 ) {

			for ( let i = 0; i < n; i += 9 ) { const g = meshes[ i ].geometry; g.groups[ 0 ].start = 6; g.groups[ 0 ].count = 6; g.groups.at( - 1 ).materialIndex = 1; }
			for ( let i = 4; i < n; i += 31 ) meshes[ i ].geometry.addGroup( 0, 6, 0 );
			for ( let i = 5; i < n; i += 37 ) meshes[ i ].geometry.groups.pop();
			for ( let i = 6; i < n; i += 41 ) meshes[ i ].geometry.setDrawRange( 6, 12 );
			arrays[ 0 ][ 0 ] = mats[ 3 ]; arrays[ 1 ][ 1 ] = odd[ 1 ];

		}
		if ( f === 3 ) own[ 2 ].onBeforeRender = function ( r, s, c, g, m, group ) {

			if ( group !== g.groups[ 2 ] ) return;
			read( 40, own[ 3 ] ); read( 42, own[ 1 ] );
			change( own[ 3 ], 6, 24 ); change( own[ 4 ], 1.5, 12 ); own[ 5 ].geometry.setDrawRange( 6, 24 ); own[ 6 ].material[ 1 ] = mats[ 1 ]; own[ 7 ].material[ 1 ].side = THREE.BackSide;

		};
		if ( f === 4 ) {

			delete own[ 2 ].onBeforeRender;
			const m = own[ 3 ].material[ 0 ];
			m.onBeforeCompile = () => { own[ 3 ].geometry.groups[ 0 ].count = 6; change( own[ 3 ], 18, 6 ); own[ 3 ].position.y += 1; own[ 3 ].updateMatrixWorld(); }; m.needsUpdate = true;
			const t = own[ 5 ].material[ 0 ].map; t.onUpdate = () => { own[ 5 ].geometry.groups[ 0 ].start = 9999; }; t.needsUpdate = true;

		}
		if ( f === 5 ) {

			own[ 5 ].material[ 0 ].map.onUpdate = null; own[ 5 ].geometry.groups[ 0 ].start = 0;
			own[ 8 ].castShadow = false; own[ 8 ].geometry.index.onUploadCallback = () => { change( own[ 9 ], 0, 6 ); change( own[ 8 ], 0, 24 ); }; own[ 8 ].geometry.index.needsUpdate = true;

		}
		if ( f === 6 ) {

			let deep = false;
			own[ 4 ].onBeforeRender = () => {

				if ( deep ) return;
				deep = true; const m = own[ 6 ].material[ 0 ]; m.visible = false;
				renderer.setRenderTarget( target ); renderer.render( scene, other ); renderer.setRenderTarget( null );
				m.visible = true; change( own[ 6 ], 6, 6 ); deep = false;

			};

		}
		if ( f === 7 ) { delete own[ 4 ].onBeforeRender; renderer.sortObjects = false; for ( let i = 7; i < n; i += 43 ) meshes[ i ].geometry.clearGroups(); }
		if ( f === 8 ) { renderer.sortObjects = true; renderer.setOpaqueSort( ( a, b ) => a.renderOrder - b.renderOrder || a.material.id - b.material.id || a.id - b.id ); }

		camera.position.x += 0.21;
		renderer.render( scene, camera );
		for ( const m of meshes ) read( 30, m );

	};

	return { frames: 12, frame };

}
