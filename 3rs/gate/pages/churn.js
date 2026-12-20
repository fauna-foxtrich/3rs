// The gate's burst-churn test (lib/churn.mjs). Wasm memory never shrinks; slots and arena blocks come back only
// through FinalizationRegistry callbacks, some time after a collection. This page creates and drops tens of
// thousands of objects in bursts, renders and runs every organ in between, and checks after every burst:
//
//   high water   the heap's high water and the slots ever handed out stop growing after warm-up while collections
//                are forced (collected until nothing more comes back: settle()), and stay bounded when V8 collects
//                when it likes; after a last settled collection the slots and arena bytes still live are the
//                survivors' (nothing leaked)
//   survivors    objects made before the churn give the same results every cycle (matrices, raycasts, the
//                animation mixer, the skeleton, instanced bounds, arena canaries): a slot or block of theirs
//                freed by a late finalizer and handed to someone else shows up here as a wrong number
//   tags         every live object's slab-backed position equals the tag it was given, and no two live objects
//                share a slot (two owners of one slot is what a double free looks like)
//   fresh        an object born in a recycled slot starts as stock's does (identity, zero, no stale columns)
//   views        no typed array a survivor holds has been detached by a memory growth
//
// run( t, opts ) -> { cycles: [ { phase, memory, slots, arena, ms, problems } ], problems: [ ... ], info }

export async function run( t, opts ) {

	const T = await import( t + 'src/Three.js' );
	const S = await import( t + 'src/wasm/slab.js' );
	const { slab, slabStats, kI } = S;
	const problems = [];
	const say = ( cycle, msg ) => { if ( problems.length < 60 ) problems.push( `cycle ${cycle}: ${msg}` ); };
	const gc = typeof globalThis.gc === 'function' ? globalThis.gc : null;
	const tick = () => new Promise( r => setTimeout( r, 0 ) );
	// Collect until nothing more comes back. A FinalizationRegistry callback runs in a task some time after the
	// collection that found its target, and a block freed by one finalizer can be what kept another owner alive
	// (a mesh state and the arrays handed out for it), so one gc() is not a fixed point: on trunk 939eac4 a single
	// gc() + 2 ticks left 0.4 to 1.3 MB of arena still waiting in 4 of 32 runs. Settled means two rounds in a row
	// with the same live arena bytes and free slot count; the rounds it took are reported.
	const settle = async () => {

		let prev = '', same = 0, rounds = 0;
		while ( rounds < 40 ) {

			gc(); await tick(); await tick(); rounds ++;
			const st = slabStats(), key = st.arenaLive + '/' + st.free + '/' + st.next;
			if ( key === prev ) { if ( ++ same >= 2 ) break; } else same = 0;
			prev = key;

		}

		return rounds;

	};
	let maxRounds = 0;
	let seed = 777;
	const rnd = () => ( ( seed = ( seed * 1103515245 + 12345 ) >>> 0 ) / 4294967296 );
	const BURST = opts.burst, CYCLES = opts.cycles;

	const canvas = document.createElement( 'canvas' ); canvas.width = canvas.height = 32;
	const renderer = new T.WebGLRenderer( { canvas } );
	const camera = new T.PerspectiveCamera( 60, 1, 0.1, 1000 ); camera.position.set( 0, 0, 60 );
	const scene = new T.Scene();

	// ---- survivors, and what they must keep answering
	const big = new T.SphereGeometry( 1, 48, 32 );
	const survivorMesh = new T.Mesh( big, new T.MeshBasicMaterial( { side: T.DoubleSide } ) );
	survivorMesh.position.set( 3, 1, - 2 ); scene.add( survivorMesh );
	const tree = new T.Group(); scene.add( tree );
	let leaf = tree;
	for ( let i = 0; i < 12; i ++ ) { const g = new T.Group(); g.position.set( 0.5, i, 0 ); g.rotation.z = 0.1 * i; leaf.add( g ); leaf = g; }
	const animRoot = new T.Group(); scene.add( animRoot );
	const animObjs = [];
	for ( let i = 0; i < 8; i ++ ) { const o = new T.Object3D(); o.name = 'a' + i; animRoot.add( o ); animObjs.push( o ); }
	const clip = new T.AnimationClip( 'c', 2, animObjs.flatMap( ( o, i ) => [
		new T.VectorKeyframeTrack( o.name + '.position', [ 0, 1, 2 ], [ 0, 0, 0, i, 1, 2, 0, i, 0 ] ),
		new T.QuaternionKeyframeTrack( o.name + '.quaternion', [ 0, 2 ], [ 0, 0, 0, 1, 0, 0.6, 0, 0.8 ] ) ] ) );
	const mixer = new T.AnimationMixer( animRoot ); mixer.clipAction( clip ).play();
	const bones = []; for ( let i = 0; i < 6; i ++ ) { const b = new T.Bone(); b.position.y = 1; b.rotation.x = 0.2 * i; if ( i ) bones[ i - 1 ].add( b ); bones.push( b ); }
	tree.add( bones[ 0 ] );
	const skeleton = new T.Skeleton( bones );
	const inst = new T.InstancedMesh( new T.BoxGeometry(), new T.MeshBasicMaterial(), 400 );
	{ const m = new T.Matrix4(); for ( let i = 0; i < 400; i ++ ) inst.setMatrixAt( i, m.makeTranslation( Math.sin( i ) * 9, Math.cos( i ) * 9, i * 0.01 ) ); }
	scene.add( inst );
	const canaries = [];
	const canaryOwners = [];
	for ( let i = 0; i < 64; i ++ ) { const owner = {}; const bytes = 64 + i * 24; const p = slab.mallocFor( owner, bytes ); const U8 = slab.U8; for ( let k = 0; k < bytes; k ++ ) U8[ p + k ] = ( i * 31 + k ) & 255; canaries.push( { p, bytes, i } ); canaryOwners.push( owner ); }

	const rays = []; for ( let i = 0; i < 24; i ++ ) rays.push( [ new T.Vector3( 3 + rnd() - 0.5, 1 + rnd() - 0.5, 10 ), new T.Vector3( 0, 0, - 1 ) ] );
	const raycaster = new T.Raycaster();
	const snapshot = () => {

		scene.updateMatrixWorld();
		const out = {};
		out.leaf = Array.from( leaf.matrixWorld.elements );
		out.rays = rays.map( ( [ o, d ] ) => { raycaster.set( o, d ); return raycaster.intersectObject( survivorMesh ).map( h => [ h.distance, h.faceIndex ] ); } );
		mixer.setTime( 1.3 ); scene.updateMatrixWorld();
		out.anim = animObjs.map( o => [ o.position.toArray(), o.quaternion.toArray(), Array.from( o.matrixWorld.elements ) ] );
		skeleton.update(); out.skel = Array.from( skeleton.boneMatrices );
		inst.boundingBox = null; inst.computeBoundingBox(); out.inst = [ inst.boundingBox.min.toArray(), inst.boundingBox.max.toArray() ];
		return JSON.stringify( out );

	};

	const expected = snapshot();
	const views = () => [ [ 'survivor position', big.attributes.position.array ], [ 'boneMatrices', skeleton.boneMatrices ], [ 'instanceMatrix', inst.instanceMatrix.array ],
		...mixer._bindings.map( ( b, i ) => [ 'mixer buffer ' + i, b.buffer ] ) ].filter( ( [ , a ] ) => ArrayBuffer.isView( a ) );

	// ---- the bursts
	const sharedGeo = [ new T.BoxGeometry(), new T.SphereGeometry( 0.5, 8, 6 ) ];
	const sharedMat = [ new T.MeshBasicMaterial(), new T.MeshLambertMaterial() ];
	const cycles = [];
	const live = new Set(); // objects of the current burst that carry a tag
	const shape = new T.Shape(); for ( let i = 0; i <= 120; i ++ ) { const a = i / 120 * Math.PI * 2, r = 1 + 0.2 * ( i & 1 ); i ? shape.lineTo( Math.cos( a ) * r, Math.sin( a ) * r ) : shape.moveTo( r, 0 ); }

	if ( gc ) await settle();
	const st0 = slabStats();
	const start = { memory: slab.memory.buffer.byteLength, slots: st0.next, free: st0.free, arena: st0.arenaLive, heapHigh: st0.heapHigh }; // survivors only

	for ( let c = 0; c < CYCLES; c ++ ) {

		const phase = c < opts.forced ? 'forced gc' : 'natural gc';
		const t0 = performance.now();
		// the burst lives in this function: once it returns nothing of the burst is reachable from the page, so what
		// the measurements below still find live is somebody else's (before, the loop's own block still held the whole
		// burst when a cycle was measured, and the live-slot baseline after warm-up hid a leak of 14,000 slots)
		( () => {

			const group = new T.Group(); scene.add( group );
			const geos = [], mats = [], groups = [];
			let tag = 0;
			for ( let g = 0; g < BURST.groups; g ++ ) { const gr = new T.Group(); gr.position.set( g % 50, Math.floor( g / 50 ), 0 ); group.add( gr ); groups.push( gr ); }
			for ( let i = 0; i < BURST.geometries; i ++ ) {

				const geo = new T.BufferGeometry();
				const n = 24 + ( i % 7 ) * 12, p = new Float32Array( n * 3 );
				for ( let k = 0; k < p.length; k ++ ) p[ k ] = rnd();
				geo.setAttribute( 'position', new T.BufferAttribute( p, 3 ) );
				if ( i % 50 === 0 ) { geo.computeVertexNormals(); geo.computeBoundingSphere(); }
				geos.push( geo );

			}

			for ( let i = 0; i < BURST.materials; i ++ ) mats.push( new T.MeshBasicMaterial( { color: i } ) );
			for ( let i = 0; i < BURST.meshes; i ++ ) {

				const m = new T.Mesh( i % 3 === 0 ? geos[ i % geos.length ] : sharedGeo[ i & 1 ], i % 5 === 0 ? mats[ i % mats.length ] : sharedMat[ i & 1 ] );
				m.position.set( i + 0.25, - i, c ); // the tag: read back through the slab below
				groups[ i % groups.length ].add( m );
				live.add( m ); tag ++;

			}

			// every organ, on burst objects
			const bigBurst = new T.Mesh( new T.SphereGeometry( 1, 24 + c % 5, 16 ), sharedMat[ 0 ] ); group.add( bigBurst );
			group.updateMatrixWorld();
			raycaster.set( new T.Vector3( 0, 0, 50 ), new T.Vector3( 0, 0, - 1 ) ); raycaster.intersectObject( bigBurst );
			bigBurst.geometry.attributes.position.array[ 0 ] += 0.01; bigBurst.geometry.attributes.position.needsUpdate = true; // the BVH is rebuilt: its old block freed by hand
			raycaster.intersectObject( bigBurst );
			bigBurst.geometry.computeVertexNormals(); bigBurst.geometry.computeTangents && bigBurst.geometry.index && bigBurst.geometry.computeTangents();
			const burstAnim = new T.AnimationMixer( groups[ 0 ] );
			const tracks = groups[ 0 ].children.slice( 0, 40 ).map( ( m, k ) => { m.name = 'm' + k; return new T.VectorKeyframeTrack( m.name + '.scale', [ 0, 1 ], [ 1, 1, 1, 2, 2, 2 ] ); } );
			burstAnim.clipAction( new T.AnimationClip( 'b' + c, 1, tracks ) ).play(); burstAnim.update( 0.5 );
			burstAnim.clipAction( new T.AnimationClip( 'b2' + c, 1, tracks.slice( 0, 10 ) ) ).play(); burstAnim.update( 0.1 ); // tables rebuilt
			const sk = new T.Skeleton( groups.slice( 0, 30 ).map( () => new T.Bone() ) ); sk.update(); sk.bones = sk.bones.slice( 0, 20 ); sk.update();
			new T.ExtrudeGeometry( shape, { depth: 1, steps: 2 } ); new T.ShapeGeometry( shape );
			new T.CatmullRomCurve3( [ 0, 1, 2, 3, 4 ].map( k => new T.Vector3( k, Math.sin( k + c ), 0 ) ) ).getPoints( 400 );
			const bm = new T.BatchedMesh( 64, 4000, 8000, sharedMat[ 0 ] );
			const gid = bm.addGeometry( sharedGeo[ 1 ] ); for ( let k = 0; k < 64; k ++ ) bm.setMatrixAt( bm.addInstance( gid ), new T.Matrix4().makeTranslation( k, c, 0 ) );
			bm.computeBoundingBox(); bm.computeBoundingSphere(); group.add( bm );
			const im = new T.InstancedMesh( sharedGeo[ 0 ], sharedMat[ 0 ], 256 ); im.computeBoundingSphere(); group.add( im );
			renderer.render( scene, camera );

			// tags of the live burst: the slab must still say what was written
			let k = 0;
			const slots = new Set();
			for ( const m of live ) {

				const s = m[ kI ];
				if ( s !== undefined ) { if ( slots.has( s ) ) { say( c, `two live objects share slot ${s}` ); break; } slots.add( s ); }
				if ( ( k ++ ) % 7 === 0 ) {

					const i = Math.round( m.position.x - 0.25 );
					if ( m.position.y !== - i || m.position.z !== c ) { say( c, `a live mesh lost its position (slot ${s}): ${m.position.toArray()} where ${[ i + 0.25, - i, c ]} was written` ); break; }

				}

			}

			for ( const o of [ survivorMesh, tree, leaf, animRoot, ...animObjs, inst, ...bones ] ) { const s = o[ kI ]; if ( s !== undefined && slots.has( s ) ) say( c, `a survivor shares slot ${s} with a burst object` ); }

			// drop the burst: half disposed by hand (organs free blocks then), half only forgotten
			scene.remove( group );
			for ( let i = 0; i < geos.length; i += 2 ) geos[ i ].dispose();
			bigBurst.geometry.dispose(); bm.dispose(); im.dispose();
			live.clear();
			groups.length = 0; geos.length = 0; mats.length = 0;
			if ( c % 3 === 1 ) { const o = canaryOwners.pop(); canaries.pop(); void o; } // a canary owner dies too: its block goes back

		} )();

		// the next frame, without the burst: until then three's render lists and cull's orders still hold the last
		// frame's objects
		if ( phase === 'forced gc' ) renderer.render( scene, camera );
		if ( phase === 'forced gc' && gc ) maxRounds = Math.max( maxRounds, await settle() );
		await tick(); await tick();

		// fresh objects, likely in recycled slots
		const fresh = [];
		for ( let i = 0; i < 64; i ++ ) fresh.push( new T.Mesh( sharedGeo[ 0 ], sharedMat[ 0 ] ) );
		for ( const f of fresh ) {

			f.updateMatrixWorld();
			if ( f.position.x !== 0 || f.position.y !== 0 || f.position.z !== 0 || f.scale.x !== 1 || f.quaternion.w !== 1 || f.matrixWorld.elements.some( ( v, j ) => v !== ( j % 5 === 0 ? 1 : 0 ) ) ) { say( c, `a new object starts with stale state (slot ${f[ kI ]})` ); break; }

		}

		raycaster.set( new T.Vector3( 0.1, 0.2, 5 ), new T.Vector3( 0, 0, - 1 ) ); // off the face's diagonal: one triangle, one hit
		const fh = raycaster.intersectObject( fresh[ 0 ] );
		if ( fh.length !== 1 || Math.abs( fh[ 0 ].distance - 4.5 ) > 1e-12 ) say( c, `a new mesh in a recycled slot raycasts wrong: ${fh.map( h => h.distance )}` );

		// survivors
		const now = snapshot();
		if ( now !== expected ) {

			const a = JSON.parse( expected ), b = JSON.parse( now );
			say( c, 'a survivor changed: ' + Object.keys( a ).filter( k => JSON.stringify( a[ k ] ) !== JSON.stringify( b[ k ] ) ).join( ', ' ) );

		}

		const U8 = slab.U8;
		for ( const k2 of canaries ) { for ( let j = 0; j < k2.bytes; j ++ ) if ( U8[ k2.p + j ] !== ( ( k2.i * 31 + j ) & 255 ) ) { say( c, `arena canary ${k2.i} at ${k2.p} was overwritten` ); break; } }
		for ( const [ name, a ] of views() ) if ( a.buffer.byteLength === 0 ) say( c, `a survivor's ${name} is a detached view` );

		const st = slabStats();
		cycles.push( { phase, memory: slab.memory.buffer.byteLength, slots: st.next, free: st.free, arena: st.arenaLive, heapUsed: st.heapUsed, heapHigh: st.heapHigh, blocks: st.blocks, slotsPerBlock: st.slotsPerBlock, blockBytes: st.blockBytes, spaces: st.spaces, ms: Math.round( performance.now() - t0 ) } );

	}

	// everything dropped and collected: what is still held is what nobody gave back
	// measured as the forced cycles were (a frame without the burst rendered, collections settled, the renderer alive):
	// the baseline after warm-up was taken that way, and the renderer's own caches hold arena that its dispose()
	// gives back (0.5 MB at trunk dcc5e35), which would otherwise hide a leak of that size
	renderer.render( scene, camera );
	const finalRounds = gc ? await settle() : 0;
	const st = slabStats();
	const final = { memory: slab.memory.buffer.byteLength, slots: st.next, free: st.free, arena: st.arenaLive, heapHigh: st.heapHigh, spaces: st.spaces };
	// and once more with the renderer disposed: what is left then is the survivors' (reported, and checked not to exceed the above)
	renderer.dispose();
	if ( gc ) await settle();
	const sd = slabStats();
	final.disposed = { slots: sd.next, free: sd.free, arena: sd.arenaLive };
	if ( sd.arenaLive > st.arenaLive || sd.next - sd.free > st.next - st.free ) say( 'end', `disposing the renderer left more live than before it (arena ${sd.arenaLive} vs ${st.arenaLive} B, slots ${sd.next - sd.free} vs ${st.next - st.free})` );
	if ( snapshot() !== expected ) say( 'end', 'a survivor changed after the last collection' );
	return { cycles, start, final, problems, info: { gc: gc !== null, burst: BURST, growth: slab.growth, settleRounds: { forced: maxRounds, final: finalRounds } } };

}
