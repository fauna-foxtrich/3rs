// Seam robustness: the shared wasm memory growing between frames and INSIDE every organ's phase, with every
// organ live in one scene, against stock. In the default growth mode ('grow') memory.grow() detaches every
// typed array over the old buffer; any organ that keeps such an array across a point where somebody else
// may allocate reads zeros (or writes nowhere) afterwards. This scenario makes the memory grow:
//
//   between    between frames, and by allocating thousands of Object3D
//   level      inside the kernel's render list build: a level of three's own LOD whose `distance` is a getter that allocates
//   cull       inside three's walk: an LOD subclass whose update() allocates (frame 0 only: such a scene is walked by three), and InstancedMesh /
//              BatchedMesh bounds computed lazily by projectObject right after the memory was filled to the brim
//   draw       inside the draw loop (main and shadow passes): renderBufferDirect allocates before some draws,
//              including just before a BatchedMesh's multi-draw arrays are read (mv, submit, batched)
//   shadow     onBeforeShadow hooks that allocate (shadow pass walk)
//   anim       a property setter bound by the AnimationMixer that allocates in the middle of mixer.update()
//   raycast    a custom Object3D.raycast that allocates between BVH meshes in one intersectObjects() call,
//              and BVH rebuilds started with the memory filled to the brim (the build's own allocation grows it)
//   geom/shape geometry and shape operations started with the memory filled to the brim (they grow it themselves)
//   batched    a BatchedMesh's own onBeforeRender / onBeforeShadow has written its draw list, the memory grows
//              before three reads it; setInstanceCount re-adopts started with the memory filled to the brim
//
// Growth is forced on the Rust side only (side B; stock has nothing to detach); everything else, including the
// objects the hooks create, is identical on both sides. Recorded and compared bit for bit with stock: the
// draws of every pass in order (object name), every modelViewMatrix / normalMatrix upload, BatchedMesh
// multi-draw arrays at draw time, world matrices, animated values, raycast hits, geometry and shape outputs,
// bounds. Side B also records self-checks (the stock side records none, so any text is a mismatch): each kind
// of growth above happened, every organ did wasm work, and nothing the organs hand out is detached.
export const name = 'growth-stress';

const CAP = 288 * 1048576; // no forced growth past this (memory never shrinks; each growth is at least 25%)

export async function run( { THREE: T, record, rng, side, slab: slabNs } ) {

	// every organ must do wasm work on side B (its counters move)
	const W = '../../../src/wasm/';
	const org = {};
	for ( const n of [ 'batched', 'anim', 'raycast', 'shape', 'geom', 'solids', 'shadow', 'cull', 'submit' ] ) org[ n ] = await import( W + n + '.js' );
	const work = () => ( {
		batched: org.batched.coverage.handled, anim: org.anim.coverage.handled, raycast: org.raycast.coverage.handled, shape: org.shape.coverage.handled,
		geom: org.geom.coverage.handled, solids: org.solids.coverage.handled, shadow: org.shadow.coverage.handled, cull: org.cull.cullStats.crossings, submit: org.submit.coverage.handled // (size step 5: the mv organ's batches are gone; the column's writer is submit)
	} );
	const work0 = work();

	const S = slabNs.slab;
	const forcing = side === 'B' && S !== null && S !== undefined && S.memory !== null && S.growth === 'grow' && S.growable;
	const grows = {}, budget = {};
	const BUDGET = { between: 2, cull: 1, level: 1, draw: 2, shadow: 1, anim: 1, raycast: 1, geom: 1, shape: 1, batched: 1, readopt: 1, bvh: 1, bounds: 1, customSort: 1, override: 1, getter: 1 };
	const REQUIRED = [ 'between', 'cull', 'level', 'draw', 'shadow', 'anim', 'raycast', 'geom', 'shape', 'batched', 'readopt', 'bvh', 'customSort', 'override', 'getter' ];

	// grow the memory now (where: a phase name), at most BUDGET[ where ] times
	const growNow = where => {

		if ( forcing === false ) return;
		budget[ where ] = ( budget[ where ] || 0 ) + 1;
		if ( budget[ where ] > BUDGET[ where ] || S.buffer.byteLength > CAP ) return;
		const g = S.generation;
		S.alloc( S.buffer.byteLength - S.alloc( 0 ) + 8 );
		if ( S.generation !== g ) grows[ where ] = ( grows[ where ] || 0 ) + 1;

	};

	// fill the memory to the brim: the next allocation by anybody grows it. Returns a probe for "did it grow".
	const brim = where => {

		if ( forcing === false ) return () => {};
		budget[ where ] = ( budget[ where ] || 0 ) + 1;
		if ( budget[ where ] > BUDGET[ where ] || S.buffer.byteLength > CAP ) return () => {};
		const room = S.buffer.byteLength - S.alloc( 0 ) - 8;
		if ( room > 0 ) S.alloc( room );
		const g = S.generation;
		return () => { if ( S.generation !== g ) grows[ where ] = ( grows[ where ] || 0 ) + 1; };

	};

	const junk = [];
	const spawn = n => { for ( let i = 0; i < n; i ++ ) { const o = new T.Object3D(); o.position.set( i, - i, 1 ); junk.push( o ); } };

	// ---- the renderer, with draws and matrix uploads recorded
	const canvas = document.createElement( 'canvas' );
	canvas.width = canvas.height = 96;
	const renderer = new T.WebGLRenderer( { canvas, antialias: false } );
	renderer.setPixelRatio( 1 ); renderer.setSize( 96, 96 );
	renderer.shadowMap.enabled = true;
	const gl = renderer.getContext();
	const names = new WeakMap();
	const gul = gl.getUniformLocation, m4 = gl.uniformMatrix4fv, m3 = gl.uniformMatrix3fv;
	gl.getUniformLocation = function ( program, n ) { const loc = gul.call( gl, program, n ); if ( loc !== null ) names.set( loc, n ); return loc; };
	// WebGL2's ( data, srcOffset, srcLength ) overload: record the slice the call selects and forward every argument
	// (as the gate's GL recorder and mv-draw.js; the submit organ uploads straight from wasm memory)
	const sel = ( v, o, n ) => o === undefined ? v : v.subarray( o, n ? o + n : v.length );
	gl.uniformMatrix4fv = function ( loc, t, v, o, n ) { if ( names.get( loc ) === 'modelViewMatrix' ) record( 'mv', sel( v, o, n ) ); return m4.call( gl, loc, t, v, o, n ); };
	gl.uniformMatrix3fv = function ( loc, t, v, o, n ) { if ( names.get( loc ) === 'normalMatrix' ) record( 'nm', sel( v, o, n ) ); return m3.call( gl, loc, t, v, o, n ); };

	// growth in the middle of the draw loop comes from the GL calls themselves: a patched renderBufferDirect is user
	// code at every draw and sends the mv organ to stock, which would hide it
	let draws = 0;
	for ( const fn of [ 'drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced' ] ) {

		const orig = gl[ fn ];
		gl[ fn ] = function ( ...a ) { draws ++; record( 'draw', 0 ); if ( draws % 37 === 5 ) { growNow( 'draw' ); spawn( 40 ); } return orig.apply( gl, a ); };

	}

	// a BatchedMesh's own hook (main and shadow passes) has just written its draw list: grow before three reads it
	const growAfterHook = bm => {

		for ( const k of [ 'onBeforeRender', 'onBeforeShadow' ] ) {

			const orig = bm[ k ];
			bm[ k ] = function ( ...a ) {

				orig.apply( this, a );
				growNow( 'batched' );
				const n = this._multiDrawCount;
				record( 'multi ' + this.name, [ n, this._multiDrawStarts.slice( 0, n ), this._multiDrawCounts.slice( 0, n ), this._indirectTexture.image.data.slice( 0, n ) ] );

			};

		}

	};

	// ---- the scene
	const scene = new T.Scene();
	const camera = new T.PerspectiveCamera( 55, 1, 0.5, 400 );
	camera.position.set( 4, 6, 60 ); camera.lookAt( 0, 0, 0 );
	scene.add( new T.AmbientLight( 0xffffff, 0.3 ) );
	const sun = new T.DirectionalLight( 0xffffff, 1 ); sun.position.set( 20, 30, 40 ); sun.castShadow = true; sun.shadow.mapSize.set( 64, 64 ); scene.add( sun );
	const spot = new T.SpotLight( 0xffffff, 1 ); spot.position.set( - 20, 20, 30 ); spot.castShadow = true; spot.shadow.mapSize.set( 64, 64 ); scene.add( spot );
	const point = new T.PointLight( 0xffffff, 1 ); point.position.set( 0, 10, 10 ); point.castShadow = true; point.shadow.mapSize.set( 32, 32 ); scene.add( point );

	const geos = [ new T.BoxGeometry( 1, 1, 1 ), new T.SphereGeometry( 0.6, 8, 6 ), new T.ConeGeometry( 0.5, 1, 6 ), new T.TorusGeometry( 0.5, 0.2, 5, 8 ) ];
	const mats = [ new T.MeshStandardMaterial( { color: 0x88aacc } ), new T.MeshLambertMaterial( { color: 0xcc8844 } ), new T.MeshBasicMaterial( { color: 0x44cc88 } ),
		new T.MeshStandardMaterial( { color: 0xffffff, transparent: true, opacity: 0.5, side: T.DoubleSide } ) ];
	const meshes = [];
	const groups = [];
	for ( let g = 0; g < 12; g ++ ) {

		const gr = new T.Group(); gr.name = 'g' + g; gr.position.set( ( g % 4 - 1.5 ) * 14, ( Math.floor( g / 4 ) - 1 ) * 12, 0 ); gr.rotation.z = rng() * 0.5;
		scene.add( gr ); groups.push( gr );

	}

	for ( let i = 0; i < 480; i ++ ) {

		const m = new T.Mesh( geos[ i % 4 ], mats[ Math.floor( rng() * 4 ) ] );
		m.name = 'm' + i;
		m.position.set( ( rng() - 0.5 ) * 12, ( rng() - 0.5 ) * 10, ( rng() - 0.5 ) * 30 );
		m.rotation.set( rng() * 3, rng() * 3, rng() * 3 );
		m.castShadow = i % 3 !== 0; m.receiveShadow = i % 2 === 0;
		if ( i % 41 === 7 ) m.onBeforeShadow = () => { growNow( 'shadow' ); spawn( 20 ); };
		groups[ i % groups.length ].add( m );
		meshes.push( m );

	}

	// LOD whose update allocates (projectObject calls it inside the render list build)
	class GrowLOD extends T.LOD {

		// growth alone, no new object: the kernel is not called, so the cull organ carries on with its own verdicts
		update( cam ) { growNow( 'cull' ); return super.update( cam ); }

	}

	const lods = [];
	for ( let i = 0; i < 3; i ++ ) {

		const lod = new GrowLOD(); lod.name = 'lod' + i;
		for ( let l = 0; l < 3; l ++ ) { const m = new T.Mesh( geos[ l ], mats[ l ] ); m.name = `lod${i}.${l}`; lod.addLevel( m, l * 25 ); }
		lod.position.set( i * 6 - 6, - 8, 5 );
		scene.add( lod ); lods.push( lod );

	}

	const plainLod = new T.LOD(); plainLod.name = 'plainLod';
	for ( let l = 0; l < 3; l ++ ) { const m = new T.Mesh( geos[ l ], mats[ l ] ); m.name = `plainLod.${l}`; plainLod.addLevel( m, l * 25 ); }
	Object.defineProperty( plainLod.levels[ 1 ], 'distance', { get: () => { growNow( 'level' ); return 25; } } );
	plainLod.position.set( 2, 8, 5 ); scene.add( plainLod );

	// BatchedMesh and InstancedMesh (batched organ), drawn, shadowed, raycast, bounds computed lazily by the renderer
	const mkBatched = ( n, nm ) => {

		const bm = new T.BatchedMesh( n + 200, 20000, 40000, mats[ 0 ] );
		growAfterHook( bm );
		bm.name = nm; bm.userData.n = n; bm.castShadow = true; bm.perObjectFrustumCulled = true; bm.sortObjects = true;
		const ids = geos.map( g => bm.addGeometry( g ) );
		const m = new T.Matrix4();
		for ( let k = 0; k < n; k ++ ) bm.setMatrixAt( bm.addInstance( ids[ k % ids.length ] ), m.makeTranslation( ( rng() - 0.5 ) * 40, ( rng() - 0.5 ) * 30, ( rng() - 0.5 ) * 20 ) );
		return bm;

	};

	const batchedList = [ mkBatched( 300, 'bm0' ) ];
	scene.add( batchedList[ 0 ] );
	// stock's own body runs for these two, on the organ's arrays, with user code in the middle of it
	const bmSort = mkBatched( 150, 'bmSort' );
	bmSort.customSort = function ( list ) { growNow( 'customSort' ); spawn( 5 ); list.sort( ( a, b ) => a.z - b.z ); };
	const bmOver = mkBatched( 150, 'bmOver' ); bmOver.sortObjects = false;
	bmOver.getMatrixAt = function ( i, m ) { if ( i === 7 ) growNow( 'override' ); return T.BatchedMesh.prototype.getMatrixAt.call( this, i, m ); };
	scene.add( bmSort, bmOver );
	const im = new T.InstancedMesh( geos[ 1 ], mats[ 2 ], 400 ); im.name = 'im'; im.castShadow = true;
	{ const m = new T.Matrix4(); for ( let k = 0; k < 400; k ++ ) im.setMatrixAt( k, m.makeTranslation( ( rng() - 0.5 ) * 40, ( rng() - 0.5 ) * 30, - 10 - rng() * 10 ) ); }
	scene.add( im );

	// animation: TRS tracks on 40 objects, and a custom property whose setter allocates (bound by PropertyBinding)
	const animRoot = new T.Group(); animRoot.name = 'animRoot'; scene.add( animRoot );
	const animObjs = [];
	for ( let i = 0; i < 40; i ++ ) { const o = new T.Mesh( geos[ i % 4 ], mats[ 1 ] ); o.name = 'a' + i; o.position.set( i - 20, 14, 0 ); animRoot.add( o ); animObjs.push( o ); }
	const setterLog = [];
	for ( const o of animObjs.slice( 0, 3 ) ) {

		let v = 0;
		Object.defineProperty( o, 'wobble', { get: () => v, set: x => { v = x; setterLog.push( x ); growNow( 'anim' ); spawn( 10 ); } } );

	}

	// a bound property whose getter allocates: an action that starts later saves its original state through it
	let glow = 7.5;
	Object.defineProperty( animObjs[ 5 ], 'glow', { get: () => { growNow( 'getter' ); spawn( 5 ); return glow; }, set: x => { glow = x; } } );
	const glowClip = new T.AnimationClip( 'glow', 2, [ new T.NumberKeyframeTrack( 'a5.glow', [ 0, 2 ], [ 1, 3 ] ) ] );

	const tracks = [];
	for ( const o of animObjs ) {

		tracks.push( new T.VectorKeyframeTrack( o.name + '.position', [ 0, 1, 2 ], [ 0, 0, 0, rng(), rng() * 2, 0, 0, 1, rng() ] ) );
		tracks.push( new T.QuaternionKeyframeTrack( o.name + '.quaternion', [ 0, 2 ], [ 0, 0, 0, 1, 0, 0.6, 0, 0.8 ] ) );
		tracks.push( new T.VectorKeyframeTrack( o.name + '.scale', [ 0, 2 ], [ 1, 1, 1, 1 + rng(), 1, 1 ] ) );

	}

	for ( const o of animObjs.slice( 0, 3 ) ) tracks.push( new T.NumberKeyframeTrack( o.name + '.wobble', [ 0, 1, 2 ], [ 0, 3, 1 ] ) );
	const mixer = new T.AnimationMixer( animRoot );
	mixer.clipAction( new T.AnimationClip( 'all', 2, tracks ) ).play();
	mixer.clipAction( new T.AnimationClip( 'half', 2, tracks.slice( 0, 30 ) ) ).setEffectiveWeight( 0.5 ).play();

	// a skinned mesh, its bones animated
	const bones = [];
	for ( let i = 0; i < 5; i ++ ) { const b = new T.Bone(); b.name = 'bone' + i; b.position.y = i ? 1 : 0; if ( i ) bones[ i - 1 ].add( b ); bones.push( b ); }
	const sg = new T.CylinderGeometry( 0.4, 0.4, 5, 6, 10 );
	{ const p = sg.attributes.position, si = [], sw = []; for ( let k = 0; k < p.count; k ++ ) { const y = p.getY( k ) + 2.5, b = Math.min( 4, Math.floor( y ) ); si.push( b, Math.min( 4, b + 1 ), 0, 0 ); sw.push( 1 - ( y - b ), y - b, 0, 0 ); }
		sg.setAttribute( 'skinIndex', new T.Uint16BufferAttribute( si, 4 ) ); sg.setAttribute( 'skinWeight', new T.Float32BufferAttribute( sw, 4 ) ); }
	const skinned = new T.SkinnedMesh( sg, mats[ 0 ] ); skinned.name = 'skinned'; skinned.add( bones[ 0 ] ); skinned.bind( new T.Skeleton( bones ) ); skinned.position.set( 10, - 6, 4 ); skinned.castShadow = true;
	scene.add( skinned );
	const boneMixer = new T.AnimationMixer( skinned );
	boneMixer.clipAction( new T.AnimationClip( 'bend', 2, bones.map( b => new T.QuaternionKeyframeTrack( b.name + '.quaternion', [ 0, 1, 2 ], [ 0, 0, 0, 1, 0.2, 0, 0, 0.98, 0, 0, 0, 1 ] ) ) ) ).play();

	// raycast targets: dense meshes (BVH) and one object whose raycast allocates between them
	const rayGroup = new T.Group(); rayGroup.name = 'rayGroup'; scene.add( rayGroup );
	const rayMeshes = [];
	for ( let i = 0; i < 4; i ++ ) {

		const m = new T.Mesh( new T.SphereGeometry( 2, 40 + i * 4, 30 ), new T.MeshBasicMaterial( { side: T.DoubleSide } ) );
		m.name = 'ray' + i; m.position.set( i * 5 - 7.5, 0, 20 ); rayGroup.add( m ); rayMeshes.push( m );
		if ( i === 1 ) {

			const hog = new T.Object3D(); hog.name = 'hog';
			hog.raycast = () => { growNow( 'raycast' ); spawn( 50 ); };
			rayGroup.add( hog );

		}

	}

	const raycaster = new T.Raycaster();
	const shape = new T.Shape();
	for ( let i = 0; i <= 90; i ++ ) { const a = i / 90 * Math.PI * 2, r = 2 + 0.4 * ( i & 1 ); i ? shape.lineTo( Math.cos( a ) * r, Math.sin( a ) * r ) : shape.moveTo( r, 0 ); }
	const hole = new T.Path(); hole.absarc( 0, 0, 0.7, 0, Math.PI * 2, true ); shape.holes.push( hole );

	const sample = [ ...meshes.filter( ( m, i ) => i % 23 === 0 ), ...animObjs.filter( ( o, i ) => i % 5 === 0 ), ...bones, ...lods, im, batchedList[ 0 ] ];

	// ---- frames
	const FRAMES = 10;
	for ( let f = 0; f < FRAMES; f ++ ) {

		// between frames
		growNow( 'between' ); spawn( 1500 );
		if ( f === 1 ) for ( const lod of lods ) lod.autoUpdate = false; // with their update() three makes the lists, not the kernel

		// move things
		for ( let i = f % 3; i < meshes.length; i += 3 ) { const m = meshes[ i ]; m.position.x += ( rng() - 0.5 ) * 0.4; m.rotation.y += 0.05; }
		for ( const gr of groups ) gr.rotation.z += 0.01;
		camera.position.x = Math.sin( f * 0.4 ) * 10; camera.lookAt( 0, 0, 0 );
		for ( const bm of batchedList ) { const m = new T.Matrix4(); for ( let k = f % 4; k < bm.userData.n; k += 9 ) bm.setMatrixAt( k, m.makeTranslation( ( rng() - 0.5 ) * 40, ( rng() - 0.5 ) * 30, ( rng() - 0.5 ) * 20 ) ); }

		// batched re-adopts with the memory at the brim
		if ( f % 3 === 0 ) { // frame 0 first: before other organs leave large free blocks the re-adopt could be cut from

			const bm = batchedList[ 0 ];
			const probe = brim( 'readopt' );
			bm.setInstanceCount( bm.maxInstanceCount * 2 );
			bm.computeBoundingBox(); // the organ's next entry moves the mesh into a new block (adopt): that allocation grows the memory
			probe();
			record( 'batched readopt', [ bm.maxInstanceCount, bm.instanceCount ] );

		}

		if ( f === 4 ) { const bm = mkBatched( 120, 'bm1' ); batchedList.push( bm ); scene.add( bm ); }

		// lazily computed bounds inside the render list build, with the memory at the brim
		im.boundingSphere = null; batchedList[ 0 ].boundingSphere = null;
		if ( f % 2 === 0 ) brim( 'bounds' ); // not attributed: the render's own allocations may come first

		// animation
		if ( f === 3 ) mixer.clipAction( glowClip ).play(); // saveOriginalState reads the getter
		mixer.update( 0.13 ); boneMixer.update( 0.11 );
		if ( f >= 3 ) record( 'glow', glow );
		if ( f === 6 ) { mixer.clipAction( glowClip ).stop(); record( 'glow restored', glow ); } // restoreOriginalState: the value saved at f 3
		record( 'setter', setterLog.splice( 0 ) );

		// render (cull, mv, shadow, batched, the skinned mesh's bone texture)
		renderer.render( scene, camera );
		record( 'draws', draws ); draws = 0;

		// world matrices, animated values, bounds, as three's public API answers them
		for ( const o of sample ) record( 'world ' + o.name, o.matrixWorld.elements );
		for ( const o of animObjs ) record( 'anim ' + o.name, [ o.position.toArray(), o.quaternion.toArray(), o.scale.toArray() ] );
		record( 'boneMatrices', skinned.skeleton.boneMatrices );
		record( 'im sphere', [ ...im.boundingSphere.center.toArray(), im.boundingSphere.radius ] );
		for ( const bm of batchedList ) { bm.computeBoundingBox(); record( 'bm box ' + bm.name, [ ...bm.boundingBox.min.toArray(), ...bm.boundingBox.max.toArray() ] ); }

		// raycasts: one intersectObjects across BVH meshes with the hog in the middle; a BVH rebuilt at the brim
		if ( f % 2 === 1 ) {

			const g = rayMeshes[ f % 4 ].geometry, p = g.attributes.position;
			p.array[ 3 * ( f * 7 ) + 1 ] += 0.05; p.needsUpdate = true;
			const probe = brim( 'bvh' );
			raycaster.set( new T.Vector3( rayMeshes[ f % 4 ].position.x + 0.1, 0.3, 40 ), new T.Vector3( 0, 0, - 1 ) );
			raycaster.intersectObject( rayMeshes[ f % 4 ] );
			probe();

		}

		for ( let r = 0; r < 6; r ++ ) {

			raycaster.set( new T.Vector3( ( rng() - 0.5 ) * 24, ( rng() - 0.5 ) * 4, 40 ), new T.Vector3( ( rng() - 0.5 ) * 0.2, ( rng() - 0.5 ) * 0.1, - 1 ).normalize() );
			const hits = raycaster.intersectObjects( [ rayGroup, im, batchedList[ 0 ] ], true );
			record( 'hit objects', hits.map( h => h.object.name ).join( ',' ) );
			record( 'hits', hits.map( h => [ h.distance, h.faceIndex === undefined ? - 1 : h.faceIndex, h.instanceId === undefined ? - 1 : h.instanceId, h.batchId === undefined ? - 1 : h.batchId, h.point.x, h.point.y, h.point.z ] ) );

		}

		// geometry operations started at the brim
		{

			const probe = brim( 'geom' );
			const g = new T.TorusKnotGeometry( 1, 0.3, 300 + f * 150, 24 ); // big enough for blocks of their own, of a size class not used before
			g.deleteAttribute( 'normal' ); g.computeVertexNormals(); g.computeBoundingBox(); g.computeBoundingSphere();
			g.applyMatrix4( new T.Matrix4().makeRotationY( f * 0.3 ) ); g.computeTangents && g.attributes.uv && g.computeTangents();
			probe();
			record( 'geom normal', g.attributes.normal.array ); record( 'geom position', g.attributes.position.array );
			record( 'geom bounds', [ ...g.boundingBox.min.toArray(), ...g.boundingBox.max.toArray(), ...g.boundingSphere.center.toArray(), g.boundingSphere.radius ] );
			if ( g.attributes.tangent ) record( 'geom tangent', g.attributes.tangent.array );
			g.dispose();

		}

		// shape operations started at the brim
		{

			const probe = brim( 'shape' );
			const ex = new T.ExtrudeGeometry( shape, { depth: 1 + f * 0.1, steps: 2, bevelEnabled: true, bevelSegments: 2, curveSegments: 6 } );
			const sh = new T.ShapeGeometry( shape, 6 );
			const curve = new T.CatmullRomCurve3( [ 0, 1, 2, 3, 4, 5 ].map( k => new T.Vector3( k, Math.sin( k + f ), Math.cos( k * 0.5 ) ) ) );
			const tube = new T.TubeGeometry( curve, 40, 0.2, 6, false );
			const pts = curve.getSpacedPoints( 200 );
			probe();
			record( 'extrude', [ ex.attributes.position.array, ex.attributes.uv.array ] );
			record( 'shapegeo', [ sh.attributes.position.array, sh.index ? sh.index.array : null ] );
			record( 'tube', [ tube.attributes.position.array, tube.attributes.normal.array ] );
			record( 'spaced', pts.map( p => p.toArray() ) );
			ex.dispose(); sh.dispose(); tube.dispose();

		}

	}

	// ---- self-checks (side B only: stock records an empty string)
	const fails = [];
	if ( side === 'B' ) {

		if ( forcing === false ) fails.push( `growth was not forced (growth mode ${S && S.growth})` );
		else for ( const k of REQUIRED ) if ( ! ( grows[ k ] > 0 ) ) fails.push( `no growth happened in ${k} (${ budget[ k ] || 0 } tries, ${ ( S.buffer.byteLength / 1048576 ).toFixed( 0 ) } MB)` );
		for ( const bm of batchedList ) {

			const arrays = [ bm._multiDrawStarts, bm._multiDrawCounts, bm._indirectTexture.image.data, bm._matricesTexture.image.data ];
			if ( arrays.some( a => a.length === 0 || a.byteLength === 0 ) ) fails.push( `${bm.name}: an array it holds is detached` );

		}

		for ( const b of mixer._bindings ) if ( ArrayBuffer.isView( b.buffer ) && b.buffer.byteLength === 0 ) { fails.push( 'a PropertyMixer buffer is detached' ); break; }

	}

	if ( side === 'B' ) { const w = work(); for ( const k of Object.keys( w ) ) if ( ! ( w[ k ] > work0[ k ] ) ) fails.push( `organ ${k} did no wasm work` ); }
	record( 'self-checks', fails.join( ' | ' ) );
	if ( side === 'B' && typeof console !== 'undefined' ) console.log( '[growth-stress] grows ' + JSON.stringify( grows ) + ' memory ' + ( S ? ( S.buffer.byteLength / 1048576 ).toFixed( 1 ) : '-' ) + ' MB, junk ' + junk.length + ' cull ' + JSON.stringify( org.cull.cullStats ) + ' submit ' + JSON.stringify( org.submit.coverage ) );

	mixer.stopAllAction(); boneMixer.stopAllAction();
	renderer.dispose(); renderer.forceContextLoss();

}
