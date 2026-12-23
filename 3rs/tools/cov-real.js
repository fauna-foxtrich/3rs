// A second escape-hatch workload, shaped like three.js's own examples rather than like the gate's barrier list
// (3rs/reports/coverage-low.md). Same interface as 3rs/gate/pages/coverage.js: run( t, modules ) -> { organs, errors }.
// Proposed to the maintainer as an addition to the gate's workload; until then 3rs/tools/cov-node.mjs runs it.
//   raycast  webgl_interactive_cubes (2000 cubes picked by intersectObjects), webgl_interactive_voxelpainter
//            (a 2-triangle ground plane plus cubes), webgl_instancing_raycast (InstancedMesh of a detail-3 icosahedron)
//   anim     a morph-target animation the way GLTFLoader builds it (one NumberKeyframeTrack on
//            .morphTargetInfluences per mesh), a bone rig with TRS tracks, and webgl_animation_keyframes-like
//            object TRS clips; two mixers cross-faded
//   parse    the example files webgl_loader_stl / _ply / _obj load, once each, in that order

export async function run( t, modules ) {

	const T = await import( t + 'src/Three.js' );
	const errors = [];
	let seed = 4321;
	const rnd = () => ( ( seed = ( seed * 1103515245 + 12345 ) >>> 0 ) / 4294967296 );
	const step = async ( name, fn ) => { try { await fn(); } catch ( e ) { errors.push( name + ': ' + ( e && e.message || e ) ); } };
	const scene = new T.Scene();

	await step( 'raycast', () => {

		const rc = new T.Raycaster();
		const box = new T.BoxGeometry( 20, 20, 20 ), mat = new T.MeshLambertMaterial();
		const cubes = new T.Group();
		for ( let i = 0; i < 2000; i ++ ) { const m = new T.Mesh( box, mat ); m.position.set( rnd() * 800 - 400, rnd() * 800 - 400, rnd() * 800 - 400 ); m.rotation.set( rnd() * 6, rnd() * 6, rnd() * 6 ); cubes.add( m ); }
		scene.add( cubes );
		const cam = new T.PerspectiveCamera( 70, 1.5, 1, 10000 ); cam.position.set( 0, 0, 1000 ); cam.updateMatrixWorld();
		scene.updateMatrixWorld();
		const p = new T.Vector2();
		for ( let i = 0; i < 60; i ++ ) { p.set( rnd() * 2 - 1, rnd() * 2 - 1 ); rc.setFromCamera( p, cam ); rc.intersectObject( cubes, true ); }

		// voxel painter: the ground plane and the voxels placed so far
		const plane = new T.Mesh( new T.PlaneGeometry( 1000, 1000 ).rotateX( - Math.PI / 2 ), new T.MeshBasicMaterial( { visible: false } ) );
		const objects = [ plane ];
		const voxel = new T.BoxGeometry( 50, 50, 50 );
		for ( let i = 0; i < 40; i ++ ) { const v = new T.Mesh( voxel, mat ); v.position.set( ( rnd() * 20 | 0 ) * 50 - 475, 25, ( rnd() * 20 | 0 ) * 50 - 475 ); objects.push( v ); }
		const vcam = new T.PerspectiveCamera( 45, 1.5, 1, 10000 ); vcam.position.set( 500, 800, 1300 ); vcam.lookAt( 0, 0, 0 ); vcam.updateMatrixWorld();
		for ( const o of objects ) o.updateMatrixWorld();
		for ( let i = 0; i < 60; i ++ ) { p.set( rnd() * 2 - 1, rnd() * 2 - 1 ); rc.setFromCamera( p, vcam ); rc.intersectObjects( objects, false ); }

		// instancing raycast
		const im = new T.InstancedMesh( new T.IcosahedronGeometry( 0.5, 3 ), new T.MeshPhongMaterial(), 1000 );
		const m4 = new T.Matrix4();
		for ( let i = 0; i < 1000; i ++ ) im.setMatrixAt( i, m4.makeTranslation( ( i % 10 ) - 5, ( ( i / 10 | 0 ) % 10 ) - 5, ( i / 100 | 0 ) - 5 ) );
		const icam = new T.PerspectiveCamera( 60, 1.5, 0.1, 100 ); icam.position.set( 10, 10, 10 ); icam.lookAt( 0, 0, 0 ); icam.updateMatrixWorld();
		im.updateMatrixWorld();
		for ( let i = 0; i < 30; i ++ ) { p.set( rnd() * 2 - 1, rnd() * 2 - 1 ); rc.setFromCamera( p, icam ); rc.intersectObject( im ); }

	} );

	await step( 'anim', () => {

		// a morph mesh animated like a GLTFLoader clip
		const g = new T.SphereGeometry( 1, 16, 8 );
		const p0 = g.attributes.position;
		g.morphAttributes.position = [ 0, 1, 2 ].map( k => { const a = p0.clone(); for ( let i = 0; i < a.count; i ++ ) a.setY( i, a.getY( i ) * ( 1.2 + 0.2 * k ) ); return a; } );
		const morph = new T.Mesh( g, new T.MeshBasicMaterial() ); morph.name = 'Body'; scene.add( morph );
		const times = [], vals = [];
		for ( let k = 0; k < 24; k ++ ) { times.push( k / 24 ); vals.push( k % 3 === 0 ? 1 : 0, k % 3 === 1 ? 1 : 0, k % 3 === 2 ? 1 : 0 ); }
		const mm = new T.AnimationMixer( morph );
		mm.clipAction( new T.AnimationClip( 'gallop', 1, [ new T.NumberKeyframeTrack( 'Body.morphTargetInfluences', times, vals ) ] ) ).play();

		// a 20-bone rig with position / quaternion / scale tracks (glTF export shape), two clips cross-faded
		const bones = [];
		for ( let i = 0; i < 20; i ++ ) { const b = new T.Bone(); b.name = 'bone' + i; b.position.y = 0.3; if ( i ) bones[ i - 1 ].add( b ); bones.push( b ); }
		const rig = new T.Group(); rig.add( bones[ 0 ] ); scene.add( rig );
		const clip = ( name, amp ) => new T.AnimationClip( name, 1, bones.flatMap( b => {

			const tt = [ 0, 0.5, 1 ], q = new T.Quaternion().setFromAxisAngle( new T.Vector3( 1, 0, 0 ), amp );
			return [ new T.VectorKeyframeTrack( b.name + '.position', tt, [ 0, 0.3, 0, 0, 0.32, 0, 0, 0.3, 0 ] ),
				new T.QuaternionKeyframeTrack( b.name + '.quaternion', tt, [ 0, 0, 0, 1, q.x, q.y, q.z, q.w, 0, 0, 0, 1 ] ),
				new T.VectorKeyframeTrack( b.name + '.scale', tt, [ 1, 1, 1, 1, 1.05, 1, 1, 1, 1 ] ) ];

		} ) );
		const rm = new T.AnimationMixer( rig );
		const walk = rm.clipAction( clip( 'walk', 0.3 ) ).play(), run = rm.clipAction( clip( 'run', 0.6 ) );

		for ( let f = 0; f < 60; f ++ ) {

			if ( f === 20 ) walk.crossFadeTo( run.play(), 0.5, true );
			mm.update( 1 / 60 ); rm.update( 1 / 60 );

		}

	} );

	await step( 'parse', async () => {

		const { STLLoader } = await import( t + 'examples/jsm/loaders/STLLoader.js' );
		const { PLYLoader } = await import( t + 'examples/jsm/loaders/PLYLoader.js' );
		const { OBJLoader } = await import( t + 'examples/jsm/loaders/OBJLoader.js' );
		const get = async f => { const fs = await import( 'node:fs' ); return fs.readFileSync( new URL( f, t ) ); };
		const ab = b => b.buffer.slice( b.byteOffset, b.byteOffset + b.byteLength );
		for ( const f of [ 'ascii/slotted_disk.stl', 'binary/pr2_head_pan.stl', 'binary/pr2_head_tilt.stl', 'binary/colored.stl' ] ) new STLLoader().parse( ab( await get( 'examples/models/stl/' + f ) ) );
		for ( const f of [ 'ascii/dolphins.ply', 'binary/Lucy100k.ply' ] ) new PLYLoader().parse( ab( await get( 'examples/models/ply/' + f ) ) );
		for ( const f of [ 'male02/male02.obj', 'female02/female02.obj', 'walt/WaltHead.obj' ] ) new OBJLoader().parse( ( await get( 'examples/models/obj/' + f ) ).toString( 'utf8' ) );

	} );

	const organs = {};
	for ( const name of Object.keys( modules ) ) {

		const c = ( await import( modules[ name ] ) ).coverage;
		organs[ name ] = c ? { handled: c.handled, declined: c.declined } : null;

	}

	return { organs, errors };

}
