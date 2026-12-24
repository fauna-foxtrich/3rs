// The gate's escape-hatch workload (lib/coverage.mjs). One fixed, seeded program that reaches every organ the way
// an application would: easy cases and the hard ones an organ is allowed to decline (barriers, pivots, replaced
// matrices, overridden methods, multi-material, morph targets, tiny inputs, JS-only tracks). It is the gate's, not
// the change's: a change cannot move what is measured. Afterwards every organ glue module's `coverage` export is
// read: { handled, declined } (3rs/gate/README.md, "coverage").
//
// run( t, modules ) -> { organs: { name: { handled, declined } | null }, errors: [ ... ] }

export async function run( t, modules ) {

	const T = await import( t + 'src/Three.js' );
	const errors = [];
	await ( await import( '/@gate/organs.js' ) ).organsHere( new URL( t, location.href ).href ); // fetched organs: measured from the first geometry on
	let seed = 12345;
	const rnd = () => ( ( seed = ( seed * 1103515245 + 12345 ) >>> 0 ) / 4294967296 );
	const step = async ( name, fn ) => { try { await fn(); } catch ( e ) { errors.push( name + ': ' + ( e && e.message || e ) ); } };

	// ---- matrix: a tree with every kind of barrier, moved and updated
	const scene = new T.Scene();
	await step( 'matrix', () => {

		class Custom extends T.Object3D { updateMatrixWorld( force ) { super.updateMatrixWorld( force ); } }
		const groups = [];
		for ( let g = 0; g < 40; g ++ ) {

			const group = g % 10 === 3 ? new Custom() : new T.Group();
			if ( g % 10 === 5 ) group.pivot = new T.Vector3( 1, 0, 0 );
			if ( g % 10 === 7 ) group.matrix = new T.Matrix4().makeTranslation( g, 0, 0 );
			if ( g % 10 === 7 ) group.matrixAutoUpdate = false;
			for ( let i = 0; i < 25; i ++ ) { const o = new T.Object3D(); o.position.set( rnd(), rnd(), rnd() ); group.add( o ); }
			scene.add( group ); groups.push( group );

		}

		for ( let f = 0; f < 10; f ++ ) {

			for ( let g = 0; g < groups.length; g += 3 ) groups[ g ].rotation.y += 0.1;
			scene.updateMatrixWorld();
			groups[ f ].children[ 0 ].updateWorldMatrix( true, false );
			groups[ f + 1 ].updateWorldMatrix( false, true );

		}

	} );

	// ---- geometry: normals, bounds, transforms, tangents, merging, on large and tiny inputs
	const big = new T.SphereGeometry( 1, 48, 32 ), small = new T.BoxGeometry();
	await step( 'geom', async () => {

		for ( const g of [ big, small, new T.PlaneGeometry( 2, 2, 20, 20 ), new T.TorusKnotGeometry( 1, 0.3, 64, 8 ) ] ) {

			g.computeVertexNormals(); g.computeBoundingBox(); g.computeBoundingSphere();
			g.applyMatrix4( new T.Matrix4().makeRotationX( 0.3 ) ); g.translate( 0.1, 0, 0 );
			if ( g.index !== null ) { g.computeTangents(); g.toNonIndexed().computeVertexNormals(); }
			g.normalizeNormals && g.normalizeNormals();

		}

		const U = await import( t + 'examples/jsm/utils/BufferGeometryUtils.js' );
		U.mergeVertices( big.clone().deleteAttribute( 'normal' ).deleteAttribute( 'uv' ) );
		U.mergeGeometries( [ big.clone(), new T.SphereGeometry( 1, 40, 20 ) ] );
		U.mergeVertices( small.clone() );

	} );

	// ---- raycast: big and tiny meshes, multi-material, morph targets, a far ray, an override
	await step( 'raycast', () => {

		const targets = new T.Group();
		const mat = new T.MeshBasicMaterial( { side: T.DoubleSide } );
		targets.add( new T.Mesh( big, mat ) );
		targets.add( new T.Mesh( small, mat ) );
		const multi = new T.BoxGeometry( 1, 1, 1, 8, 8, 8 );
		targets.add( new T.Mesh( multi, [ mat, mat, mat, mat, mat, new T.MeshBasicMaterial() ] ) );
		const morph = new T.SphereGeometry( 1, 16, 8 );
		morph.morphAttributes.position = [ morph.attributes.position.clone() ];
		const mm = new T.Mesh( morph, mat ); mm.updateMorphTargets(); mm.morphTargetInfluences[ 0 ] = 0.5; targets.add( mm );
		class Odd extends T.Mesh { getVertexPosition( i, v ) { return super.getVertexPosition( i, v ); } }
		targets.add( new Odd( big, mat ) );
		targets.children.forEach( ( m, i ) => m.position.set( i * 0.3, 0, 0 ) );
		scene.add( targets ); scene.updateMatrixWorld();
		const rc = new T.Raycaster();
		for ( let i = 0; i < 120; i ++ ) {

			rc.set( new T.Vector3( rnd() * 2 - 1, rnd() * 2 - 1, 5 ), new T.Vector3( rnd() * 0.2 - 0.1, rnd() * 0.2 - 0.1, - 1 ).normalize() );
			rc.intersectObject( targets, true );

		}

		rc.set( new T.Vector3( 0, 0, 1e9 ), new T.Vector3( 0, 0, - 1 ) );
		rc.intersectObject( targets, true );

	} );

	// ---- animation: object tracks, a material track, a skinned mesh, bounds of the skinned mesh
	await step( 'anim', () => {

		const root = new T.Group(); scene.add( root );
		const objs = [];
		for ( let i = 0; i < 30; i ++ ) { const o = new T.Object3D(); o.name = 'o' + i; root.add( o ); objs.push( o ); }
		const tracks = [];
		for ( let i = 0; i < 30; i ++ ) {

			tracks.push( new T.VectorKeyframeTrack( `o${i}.position`, [ 0, 1, 2 ], [ 0, 0, 0, 1, 2, 3, 0, 1, 0 ] ) );
			tracks.push( new T.QuaternionKeyframeTrack( `o${i}.quaternion`, [ 0, 2 ], [ 0, 0, 0, 1, 0, 0.7071, 0, 0.7071 ] ) );
			if ( i % 3 === 0 ) tracks.push( new T.NumberKeyframeTrack( `o${i}.scale[x]`, [ 0, 2 ], [ 1, 3 ] ) );
			if ( i % 5 === 0 ) tracks.push( new T.BooleanKeyframeTrack( `o${i}.visible`, [ 0, 1 ], [ true, false ] ) );

		}

		const mixer = new T.AnimationMixer( root );
		mixer.clipAction( new T.AnimationClip( 'a', 2, tracks ) ).play();
		mixer.clipAction( new T.AnimationClip( 'b', 2, tracks.slice( 0, 20 ) ) ).play().setEffectiveWeight( 0.5 );

		// skinned mesh: a strip of bones
		const geo = new T.CylinderGeometry( 0.2, 0.2, 4, 8, 16 );
		const pos = geo.attributes.position, si = [], sw = [];
		for ( let i = 0; i < pos.count; i ++ ) { const b = Math.min( 3, Math.max( 0, Math.floor( pos.getY( i ) + 2 ) ) ); si.push( b, Math.min( 3, b + 1 ), 0, 0 ); sw.push( 0.7, 0.3, 0, 0 ); }
		geo.setAttribute( 'skinIndex', new T.Uint16BufferAttribute( si, 4 ) );
		geo.setAttribute( 'skinWeight', new T.Float32BufferAttribute( sw, 4 ) );
		const bones = [];
		for ( let i = 0; i < 4; i ++ ) { const b = new T.Bone(); b.position.y = i === 0 ? - 2 : 1; b.name = 'b' + i; if ( i ) bones[ i - 1 ].add( b ); bones.push( b ); }
		const sm = new T.SkinnedMesh( geo, new T.MeshBasicMaterial() );
		sm.add( bones[ 0 ] ); sm.bind( new T.Skeleton( bones ) ); scene.add( sm );
		const bm = new T.AnimationMixer( sm );
		bm.clipAction( new T.AnimationClip( 'bend', 2, bones.map( b => new T.QuaternionKeyframeTrack( b.name + '.quaternion', [ 0, 2 ], [ 0, 0, 0, 1, 0, 0, 0.2588, 0.9659 ] ) ) ) ).play();

		for ( let f = 0; f < 30; f ++ ) {

			mixer.update( 1 / 30 ); bm.update( 1 / 30 );
			scene.updateMatrixWorld(); sm.skeleton.update();
			if ( f % 10 === 0 ) { sm.computeBoundingBox(); sm.computeBoundingSphere(); }

		}

	} );

	// ---- batched and instanced
	await step( 'batched', () => {

		const bm = new T.BatchedMesh( 300, 20000, 40000, new T.MeshBasicMaterial() );
		const ids = [ bm.addGeometry( new T.SphereGeometry( 0.2, 8, 6 ) ), bm.addGeometry( new T.BoxGeometry( 0.3, 0.3, 0.3 ) ) ];
		const m = new T.Matrix4();
		for ( let i = 0; i < 300; i ++ ) { const k = bm.addInstance( ids[ i & 1 ] ); bm.setMatrixAt( k, m.makeTranslation( rnd() * 10, rnd() * 10, rnd() * 10 ) ); }
		const im = new T.InstancedMesh( small, new T.MeshBasicMaterial(), 500 );
		for ( let i = 0; i < 500; i ++ ) im.setMatrixAt( i, m.makeTranslation( rnd() * 10, rnd() * 10, rnd() * 10 ) );
		const tiny = new T.InstancedMesh( small, new T.MeshBasicMaterial(), 2 );
		scene.add( bm, im, tiny ); scene.updateMatrixWorld();
		for ( const o of [ bm, im, tiny ] ) { o.computeBoundingBox(); o.computeBoundingSphere(); }
		const rc = new T.Raycaster();
		for ( let i = 0; i < 20; i ++ ) { rc.set( new T.Vector3( rnd() * 10, rnd() * 10, 20 ), new T.Vector3( 0, 0, - 1 ) ); rc.intersectObjects( [ bm, im, tiny ] ); }

	} );

	// ---- shapes, extrusions, tubes, curves, triangulation
	await step( 'shape', () => {

		const star = ( n, r1, r2 ) => { const s = new T.Shape(); for ( let i = 0; i <= 2 * n; i ++ ) { const r = i & 1 ? r2 : r1, a = i / ( 2 * n ) * Math.PI * 2; i ? s.lineTo( Math.cos( a ) * r, Math.sin( a ) * r ) : s.moveTo( r, 0 ); } return s; };
		const big = star( 200, 2, 1.5 ); big.holes.push( new T.Path().absarc( 0, 0, 0.5, 0, Math.PI * 2, true ) );
		new T.ShapeGeometry( big, 24 ); new T.ShapeGeometry( star( 5, 1, 0.5 ) );
		new T.ExtrudeGeometry( big, { depth: 1, bevelEnabled: true, steps: 3 } ); new T.ExtrudeGeometry( star( 5, 1, 0.5 ) );
		const curve = new T.CatmullRomCurve3( Array.from( { length: 40 }, ( _, i ) => new T.Vector3( Math.sin( i ), Math.cos( i * 0.7 ), i * 0.1 ) ) );
		new T.TubeGeometry( curve, 400, 0.1, 12 ); new T.TubeGeometry( new T.LineCurve3( new T.Vector3(), new T.Vector3( 1, 1, 1 ) ), 2, 0.1, 3 );
		curve.getPoints( 2000 ); curve.getSpacedPoints( 500 ); curve.getPoints( 4 );
		new T.EllipseCurve( 0, 0, 1, 1 ).getPoints( 500 );
		T.ShapeUtils.triangulateShape( big.getPoints(), big.holes.map( h => h.getPoints() ) );
		const sp = new T.ShapePath(); sp.moveTo( 0, 0 ); for ( let i = 0; i < 60; i ++ ) sp.lineTo( Math.cos( i / 10 ) * i, Math.sin( i / 10 ) * i ); sp.toShapes( true );

	} );

	// ---- loaders: one small and one large file of each kind
	await step( 'parse', async () => {

		const { STLLoader } = await import( t + 'examples/jsm/loaders/STLLoader.js' );
		const { OBJLoader } = await import( t + 'examples/jsm/loaders/OBJLoader.js' );
		const { PLYLoader } = await import( t + 'examples/jsm/loaders/PLYLoader.js' );
		const stl = n => { const b = new ArrayBuffer( 84 + 50 * n ), v = new DataView( b ); v.setUint32( 80, n, true ); for ( let i = 0; i < n; i ++ ) for ( let k = 0; k < 12; k ++ ) v.setFloat32( 84 + 50 * i + 4 * k, rnd(), true ); return b; };
		const obj = n => { let s = ''; for ( let i = 0; i < n; i ++ ) s += `v ${rnd().toFixed( 5 )} ${rnd().toFixed( 5 )} ${rnd().toFixed( 5 )}\n`; for ( let i = 1; i + 2 <= n; i += 3 ) s += `f ${i} ${i + 1} ${i + 2}\n`; return s; };
		const ply = n => { let s = `ply\nformat ascii 1.0\nelement vertex ${n}\nproperty float x\nproperty float y\nproperty float z\nelement face ${Math.floor( n / 3 )}\nproperty list uchar int vertex_indices\nend_header\n`; for ( let i = 0; i < n; i ++ ) s += `${rnd().toFixed( 5 )} ${rnd().toFixed( 5 )} ${rnd().toFixed( 5 )}\n`; for ( let i = 0; i + 3 <= n; i += 3 ) s += `3 ${i} ${i + 1} ${i + 2}\n`; return s; };
		const stlA = n => { let s = 'solid x\n'; for ( let i = 0; i < n; i ++ ) s += `facet normal 0 0 1\nouter loop\nvertex ${rnd()} ${rnd()} 0\nvertex ${rnd()} ${rnd()} 0\nvertex ${rnd()} ${rnd()} 0\nendloop\nendfacet\n`; return s + 'endsolid x\n'; };
		const enc = s => new TextEncoder().encode( s ).buffer;
		new STLLoader().parse( stl( 100 ) ); new STLLoader().parse( stl( 60000 ) );
		new STLLoader().parse( enc( stlA( 50 ) ) ); new STLLoader().parse( enc( stlA( 12000 ) ) );
		new OBJLoader().parse( obj( 300 ) ); new OBJLoader().parse( obj( 40000 ) );
		new PLYLoader().parse( enc( ply( 300 ) ) ); new PLYLoader().parse( enc( ply( 40000 ) ) );

	} );

	// ---- the render path: a few frames with shadows (reaches cull, model-view, shadow and submit organs)
	await step( 'render', () => {

		const canvas = document.createElement( 'canvas' ); canvas.width = canvas.height = 64;
		const renderer = new T.WebGLRenderer( { canvas } );
		renderer.shadowMap.enabled = true;
		const light = new T.DirectionalLight(); light.castShadow = true; light.position.set( 3, 5, 2 ); scene.add( light );
		const cam = new T.PerspectiveCamera( 60, 1, 0.1, 100 ); cam.position.set( 0, 0, 8 );
		for ( let i = 0; i < 200; i ++ ) { const m = new T.Mesh( small, new T.MeshStandardMaterial() ); m.position.set( rnd() * 20 - 10, rnd() * 20 - 10, rnd() * 20 - 10 ); m.castShadow = m.receiveShadow = true; scene.add( m ); }
		for ( let f = 0; f < 5; f ++ ) { scene.children[ f ].rotation.x += 0.1; renderer.render( scene, cam ); }
		renderer.dispose();

	} );

	const read = async names => {

		const out = {};
		for ( const name of names ) {

			try {

				const m = await import( modules[ name ] );
				const c = m.coverage;
				out[ name ] = c && Number.isFinite( c.handled ) && Number.isFinite( c.declined ) ? { handled: c.handled, declined: c.declined } : null;

			} catch ( e ) { errors.push( name + ' (module): ' + ( e && e.message || e ) ); out[ name ] = null; }

		}

		return out;

	};

	const organs = await read( Object.keys( modules ) );

	// ---- submit: many meshes sharing few materials (the render step above gives each mesh its own material, which
	// the submit organ declines by design). Static frames, then 10 % of the meshes moving, then the same scene with a
	// shadow-casting light. A scene of its own, run after every other organ was read: their numbers are those of the
	// workload above (cull, shadow and matrix also see these frames, uncounted); only submit is read again.
	if ( 'submit' in modules ) {

		await step( 'render-shared', () => {

			const canvas = document.createElement( 'canvas' ); canvas.width = canvas.height = 64;
			const renderer = new T.WebGLRenderer( { canvas } );
			const s2 = new T.Scene();
			const cam = new T.PerspectiveCamera( 60, 1, 0.1, 100 ); cam.position.set( 0, 0, 30 );
			const geos = [ new T.BoxGeometry( 0.5, 0.5, 0.5 ), new T.SphereGeometry( 0.3, 8, 6 ) ];
			const mats = [ new T.MeshLambertMaterial( { color: 0xff8040 } ), new T.MeshStandardMaterial( { color: 0x4080ff } ), new T.MeshBasicMaterial(),
				new T.MeshLambertMaterial( { color: 0x80ff40, transparent: true, opacity: 0.5 } ) ];
			const meshes = [];
			for ( let i = 0; i < 400; i ++ ) {

				const m = new T.Mesh( geos[ i % 2 ], mats[ ( i >> 1 ) % 4 ] );
				m.position.set( rnd() * 20 - 10, rnd() * 20 - 10, rnd() * 20 - 10 ); m.rotation.y = rnd() * 6;
				s2.add( m ); meshes.push( m );

			}

			s2.add( new T.AmbientLight( 0xffffff, 0.5 ) );
			for ( let f = 0; f < 4; f ++ ) renderer.render( s2, cam );
			for ( let f = 0; f < 6; f ++ ) { for ( let i = f; i < meshes.length; i += 10 ) { meshes[ i ].position.x += 0.1; meshes[ i ].rotation.z += 0.05; } renderer.render( s2, cam ); }
			renderer.shadowMap.enabled = true;
			const light = new T.DirectionalLight(); light.castShadow = true; light.position.set( 3, 5, 2 ); s2.add( light );
			for ( const m of meshes ) m.castShadow = m.receiveShadow = true;
			for ( let f = 0; f < 4; f ++ ) { meshes[ f ].position.y += 0.1; renderer.render( s2, cam ); }
			renderer.dispose();

		} );

		Object.assign( organs, await read( [ 'submit' ] ) );

	}

	return { organs, errors };

}
