// Seam robustness, second half: user code that allocates in the MIDDLE of an organ's operation. growth-stress.js
// makes the memory grow between and inside the organs' phases; this scenario aims each growth at one site where an
// organ had read a typed array over the memory into a local, then ran user code (a getter, a patched method) that
// can allocate, then kept using the local (3rs/reports/growth-hazards.md). In the default growth mode ('grow')
// memory.grow() detaches every such array: writes through it are dropped, reads give undefined.
//
// Each growth below is fired by user code at one site only (its caller is checked on the stack), once:
//   cullInputs    a material's `visible` getter, read by cull's per-render inputs (H4)
//   shadowInputs  a light camera's `matrixWorldInverse` getter, read by a shadow walk's inputs (H5)
//   shadowCont    a material's `displacementMap` getter, read by getDepthMaterial inside a shadow run (S7)
//   shadowRow     an object's `onBeforeShadow` getter, read by the shadow walk's draw loop (S7)
//   contRow       an object's `customDepthMaterial` getter, read by a shadow run's continuation (S7)
//   contSetup     an index's onUploadCallback, fired by bindingStates.setup inside a shadow run's continuation (S7c review:
//                 a callback inside three's own code, called from an organ loop, not a getter the organ reads)
//   resync        a geometry's `drawRange` getter, read when submit re-reads facts after an object hook (S5)
//   replayView    the camera's `matrixWorldInverse` getter, read by submit's view block (S5)
//   raySide       a group material's `side` getter, read by raycast's side modes (H6)
//   triRings      a contour point's `x` getter, read by ShapeUtils.triangulateShape's kernel path (H7)
//   extrudePath   a path point's `x` getter, read by ExtrudeGeometry's kernel path (H7)
//   area          a contour point's getter in the area kernel (bench hook; self-check against stock's area) (H7)
//   interp        a patched interpolant.evaluate inside the mixer's JS tracks (H3)
//   interpOff     the same, on an update with the mixer organ switched off (stock's loop over wasm buffers) (H3)
// and one re-entrancy:
//   reenter       a uv attribute's getX that raycasts again from inside a raycast's per-hit loop (H9). (It was the index's
//                 getX until fix/area4: a mesh with one of those is stock's now, area4.js, and never reaches that loop.)
//
// It runs in its own page (gate entry growth-hazards.scenario.mjs): every growth adds at least a quarter to the
// memory, and growth-stress already takes it to its cap. Growth is forced on side B only; the getters and patches
// are installed on both sides and do the same thing there. Recorded and compared bit for bit with stock: draw calls
// with their arguments, modelViewMatrix uploads, animated values, raycast hits, triangulations and extrusions.
export const name = 'growth-hazards';

const CAP = 160 * 1048576;

export async function run( { THREE: T, record, rng, side, slab: slabNs } ) {

	const W = '../../../src/wasm/';
	const org = {};
	for ( const n of [ 'anim', 'raycast', 'shape', 'shadow', 'cull', 'submit' ] ) org[ n ] = await import( W + n + '.js' );
	const work = () => ( { anim: org.anim.coverage.handled, raycast: org.raycast.coverage.handled, shape: org.shape.coverage.handled,
		shadow: org.shadow.coverage.handled, cull: org.cull.coverage.handled, submit: org.submit.coverage.handled } );
	const work0 = work();

	const S = slabNs.slab;
	const forcing = side === 'B' && S !== null && S !== undefined && S.memory !== null && S.growth === 'grow' && S.growable;
	const SITES = [ 'cullInputs', 'shadowInputs', 'shadowCont', 'shadowRow', 'contRow', 'contSetup', 'resync', 'replayView', 'raySide', 'triRings', 'extrudePath', 'area', 'interp', 'interpOff' ];
	const grows = {}, done = {}, armed = {};

	// who called, innermost first, as Chrome writes it; Firefox and Safari write 'outer/name@address'
	const callers = () => {

		const l = new Error().stack.split( '\n' );
		return l[ 0 ].startsWith( 'Error' ) ? l.slice( 2 ) : l.slice( 1 ).map( s => 'at ' + s.replace( /@.*/, '' ).replace( /^.*\//, '' ) + ' ' );

	};

	// grow the memory now, once per site, if `site` is armed and the stack shows `re` (the caller to hit; with
	// `direct`, only as the getter's own caller)
	const growIn = ( site, re, direct ) => {

		if ( forcing === false || done[ site ] === true || armed[ site ] !== true ) return;
		if ( re !== null && re.test( direct === true ? callers()[ 2 ] : callers().join( '\n' ) ) === false ) return;
		done[ site ] = true;
		if ( S.buffer.byteLength > CAP ) return;
		const g = S.generation;
		S.alloc( S.buffer.byteLength - S.alloc( 0 ) + 8 );
		if ( S.generation !== g ) grows[ site ] = ( grows[ site ] || 0 ) + 1;

	};

	// an accessor in place of a plain property: same value, same writes, a growth at the site
	const growProp = ( obj, prop, site, re, direct ) => {

		let v = obj[ prop ];
		Object.defineProperty( obj, prop, { get() { growIn( site, re, direct ); return v; }, set( x ) { v = x; }, configurable: true, enumerable: true } );

	};

	const stackLimit = Error.stackTraceLimit;
	Error.stackTraceLimit = 24;

	// ---- renderer: draw calls (with their arguments) and modelViewMatrix uploads recorded
	const canvas = document.createElement( 'canvas' );
	canvas.width = canvas.height = 96;
	const renderer = new T.WebGLRenderer( { canvas, antialias: false } );
	renderer.setPixelRatio( 1 ); renderer.setSize( 96, 96 );
	renderer.shadowMap.enabled = true;
	const gl = renderer.getContext();
	const names = new WeakMap();
	const gul = gl.getUniformLocation, m4 = gl.uniformMatrix4fv;
	gl.getUniformLocation = function ( program, n ) { const loc = gul.call( gl, program, n ); if ( loc !== null ) names.set( loc, n ); return loc; };
	const sel = ( v, o, n ) => o === undefined ? v : v.subarray( o, n ? o + n : v.length );
	gl.uniformMatrix4fv = function ( loc, t, v, o, n ) { if ( names.get( loc ) === 'modelViewMatrix' ) record( 'mv', sel( v, o, n ) ); return m4.call( gl, loc, t, v, o, n ); };
	for ( const fn of [ 'drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced' ] ) {

		const orig = gl[ fn ];
		gl[ fn ] = function ( ...a ) { record( fn, a.slice( 1 ) ); return orig.apply( gl, a ); };

	}

	// ---- scene
	const scene = new T.Scene();
	const camera = new T.PerspectiveCamera( 55, 1, 0.5, 300 );
	camera.position.set( 2, 5, 50 ); camera.lookAt( 0, 0, 0 );
	scene.add( new T.AmbientLight( 0xffffff, 0.3 ) );
	const sun = new T.DirectionalLight( 0xffffff, 1 ); sun.position.set( 20, 30, 40 ); sun.castShadow = true; sun.shadow.mapSize.set( 64, 64 ); scene.add( sun );
	const spot = new T.SpotLight( 0xffffff, 1 ); spot.position.set( - 20, 20, 30 ); spot.castShadow = true; spot.shadow.mapSize.set( 64, 64 ); scene.add( spot );

	const box = new T.BoxGeometry( 1, 1, 1 ), ball = new T.SphereGeometry( 0.6, 8, 6 ), cone = new T.ConeGeometry( 0.5, 1, 8 );
	const mA = new T.MeshStandardMaterial( { color: 0x88aacc } ), mB = new T.MeshLambertMaterial( { color: 0xcc8844 } ), mC = new T.MeshBasicMaterial( { color: 0x44cc88 } );
	growProp( mB, 'visible', 'cullInputs', /at (syncInputs|cullProject) / );
	growProp( mB, 'displacementMap', 'shadowCont', /at cont / );
	growProp( spot.shadow.camera, 'matrixWorldInverse', 'shadowInputs', /at (walkInputs|walk) / );
	growProp( camera, 'matrixWorldInverse', 'replayView', /at replay / );
	// a geometry of one mesh only (a resync re-reads a geometry at each of its rows: a later row would heal the first)
	const cone1 = new T.ConeGeometry( 0.5, 1, 8 );
	let hookRan = false; // the drawRange getter grows only in a resync after the hook below changed it
	const coneRange = cone1.drawRange;
	Object.defineProperty( cone1, 'drawRange', { get() { if ( hookRan ) growIn( 'resync', /at resync / ); return coneRange; }, configurable: true } );

	const geos = [ box, ball, cone ], mats = [ mA, mB, mC ];
	const meshes = [];
	for ( let i = 0; i < 240; i ++ ) {

		const m = new T.Mesh( geos[ i % 3 ], mats[ Math.floor( rng() * 3 ) ] );
		m.name = 'm' + i;
		m.position.set( ( rng() - 0.5 ) * 40, ( rng() - 0.5 ) * 26, ( rng() - 0.5 ) * 20 );
		m.rotation.set( rng() * 3, rng() * 3, rng() * 3 );
		m.castShadow = i % 4 !== 0; m.receiveShadow = i % 2 === 0;
		scene.add( m ); meshes.push( m );

	}

	for ( let i = 5; i < meshes.length; i += 17 ) growProp( meshes[ i ], 'onBeforeShadow', 'shadowRow', /at walk /, true );
	for ( let i = 9; i < meshes.length; i += 13 ) growProp( meshes[ i ], 'customDepthMaterial', 'contRow', /at cont /, true );
	// one caster on a geometry of its own, amid the others: its index is re-uploaded every frame, and the upload callback
	// (user code inside bindingStates.setup, which a run's continuation calls at the geometry change) allocates
	const upGeo = new T.BoxGeometry( 1, 1, 1 );
	upGeo.index.onUploadCallback = () => growIn( 'contSetup', /at cont / );
	{ const m = meshes[ 121 ]; m.geometry = upGeo; m.castShadow = true; }

	// an object hook (opaque, the first material by id, far: after that material's fast draws) that changes a later mesh's draw range
	const hookMesh = new T.Mesh( box, mA ); hookMesh.name = 'hook'; hookMesh.position.set( 0, 0, - 9 ); // far: late among its material's draws
	let frame = 0;
	hookMesh.onBeforeRender = () => { cone1.setDrawRange( 0, [ 48, 30, 18 ][ frame % 3 ] ); hookRan = true; };
	const coneOne = new T.Mesh( cone1, mB ); coneOne.name = 'coneOne'; coneOne.position.set( 3, 2, 12 );
	scene.add( hookMesh, coneOne );

	// raycast: a box with a material per face (side modes), and a BVH mesh whose uv raycasts again from inside
	const faceMats = [];
	for ( let k = 0; k < 6; k ++ ) faceMats.push( new T.MeshBasicMaterial( { side: k === 0 ? T.FrontSide : T.BackSide } ) );
	growProp( faceMats[ 0 ], 'side', 'raySide', /at raycastMesh_ / );
	const rayBox = new T.Mesh( new T.BoxGeometry( 3, 3, 3 ), faceMats ); rayBox.name = 'rayBox'; rayBox.position.set( - 8, 0, 25 );
	const ball2 = new T.Mesh( new T.SphereGeometry( 2, 40, 30 ), new T.MeshBasicMaterial( { side: T.DoubleSide } ) ); ball2.name = 'ball2'; ball2.position.set( 6, 0, 25 );
	// same place, another geometry (out of the scene): an inner raycast leaves Mesh.js's temporaries as the outer had them
	const inner = new T.Mesh( new T.SphereGeometry( 2.3, 24, 14 ), new T.MeshBasicMaterial( { side: T.DoubleSide } ) ); inner.name = 'inner';
	inner.position.copy( ball2.position ); inner.updateMatrixWorld();
	const rayGroup = new T.Group(); rayGroup.add( rayBox, ball2 ); scene.add( rayGroup );
	const raycaster = new T.Raycaster(), innerRc = new T.Raycaster();
	let inInner = false;
	const uv = ball2.geometry.attributes.uv, getX0 = uv.getX;
	uv.getX = function ( i ) {

		if ( inInner === false ) {

			inInner = true;
			innerRc.ray.copy( raycaster.ray ); innerRc.near = raycaster.near; innerRc.far = raycaster.far;
			const hits = innerRc.intersectObject( inner );
			record( 'inner hits', hits.map( h => [ h.distance, h.faceIndex ] ) );

		}

		return getX0.call( this, i );

	};

	// animation: an action with JS tracks (patched interpolants); the first grows, the later ones write after it
	const animObjs = [];
	for ( let i = 0; i < 6; i ++ ) { const o = new T.Object3D(); o.name = 'a' + i; scene.add( o ); animObjs.push( o ); }
	const kernelObj = new T.Object3D(); kernelObj.name = 'k'; scene.add( kernelObj ); // and one the kernel plays, after them
	const tracks = animObjs.map( ( o, i ) => new T.VectorKeyframeTrack( o.name + '.position', [ 0, 1, 2 ], [ 0, 0, 0, i, rng() * 3, 1, 0, 2, rng() ] ) );
	const mixer = new T.AnimationMixer( scene );
	const action = mixer.clipAction( new T.AnimationClip( 'js', 2, tracks ) ).play();
	mixer.clipAction( new T.AnimationClip( 'k', 2, [ new T.VectorKeyframeTrack( 'k.position', [ 0, 1, 2 ], [ 0, 0, 0, 1, 2, 3, - 1, 0, 2 ] ) ] ) ).play();
	let animSite = 'interp';
	const ips = action._interpolants; // made by the action's constructor, patched before the first update
	for ( const j of [ 1, 3, 4 ] ) {

		const ip = ips[ j ], ev = ip.evaluate;
		ip.evaluate = j === 1 ? function ( t ) { growIn( animSite, null ); return ev.call( this, t ); } : function ( t ) { return ev.call( this, t ); };

	}

	mixer.update( 0 );

	// shapes
	const ring = ( n, r, cw ) => { const p = []; for ( let i = 0; i < n; i ++ ) { const a = ( cw ? - 1 : 1 ) * i / n * Math.PI * 2; p.push( new T.Vector2( Math.cos( a ) * r * ( 1 + 0.2 * ( i & 1 ) ), Math.sin( a ) * r ) ); } return p; };
	const shape = new T.Shape( ring( 24, 2, false ) ); shape.holes.push( new T.Path( ring( 8, 0.6, true ) ) );
	const path = new T.CatmullRomCurve3( [ 0, 1, 2, 3, 4 ].map( k => new T.Vector3( k * 2, Math.sin( k ), Math.cos( k * 0.7 ) ) ) );
	const spaced0 = path.getSpacedPoints;
	// the point's getter grows at its second read there (the first is a type check; a getter may allocate at any read)
	path.getSpacedPoints = function ( n ) {

		const pts = spaced0.call( this, n ), p = pts[ 2 ];
		let x = p.x, reads = 0;
		Object.defineProperty( p, 'x', { get() { if ( /at extrudeBuffers_ /.test( callers().join( '\n' ) ) && ++ reads === 2 ) growIn( 'extrudePath', null ); return x; }, set( v ) { x = v; }, configurable: true, enumerable: true } );
		return pts;

	};

	// ---- frames
	const FRAMES = 6;
	for ( let f = 0; f < FRAMES; f ++ ) {

		frame = f; hookRan = false;
		// armed from frame 2: frames 0 and 1 build the tables and caches (a row's first draws are three's own, and
		// writes lost then would equal what is there); shadowRow from frame 1 (later, its rows are drawn by runs)
		for ( const k of SITES ) armed[ k ] = f >= ( k === 'shadowRow' ? 1 : 2 );
		if ( f >= 2 ) upGeo.index.needsUpdate = true;

		camera.position.x = Math.sin( f * 0.5 ) * 8; camera.lookAt( 0, 0, 0 );
		spot.position.x = - 20 + f * 1.5;
		for ( let i = f % 3; i < meshes.length; i += 3 ) meshes[ i ].rotation.y += 0.07;
		for ( let k = 1; k < 6; k ++ ) faceMats[ k ].side = ( ( k + f ) & 1 ) ? T.BackSide : T.FrontSide;

		// animation (frame 3: the mixer organ off for this update; its buffers stay in wasm memory)
		const cfg = globalThis.__3RS;
		if ( f === 3 && side === 'B' && cfg ) { animSite = 'interpOff'; const off = cfg.off; cfg.off = [ 'mixer' ]; mixer.update( 0.17 ); cfg.off = off; } else mixer.update( 0.17 );
		animSite = 'interp';
		for ( const o of [ ...animObjs, kernelObj ] ) record( 'anim ' + o.name, o.position.toArray() );

		renderer.render( scene, camera );

		// raycasts
		for ( let r = 0; r < 4; r ++ ) {

			raycaster.set( new T.Vector3( - 8 + ( r - 1.5 ) * 0.6, 0.2 * r, 45 ), new T.Vector3( 0, 0, - 1 ) );
			record( 'box hits', raycaster.intersectObject( rayBox ).map( h => [ h.distance, h.faceIndex, h.face.materialIndex ] ) );
			raycaster.set( new T.Vector3( 6 + ( r - 1.5 ) * 0.5, 0.3 * r - 0.4, 45 ), new T.Vector3( 0.01 * r, 0, - 1 ).normalize() );
			inInner = false;
			const hits = raycaster.intersectObjects( [ rayGroup ], true );
			record( 'ball hit objects', hits.map( h => h.object.name ).join( ',' ) );
			record( 'ball hits', hits.map( h => [ h.distance, h.faceIndex ] ) );

		}

		// shapes: triangulation of user points, an extrusion along a path, the area kernel
		{

			const contour = ring( 20, 1.5 + f * 0.1, false ), holes = [ ring( 6, 0.4, true ) ];
			growProp( contour[ 5 ], 'x', 'triRings', /at triangulateRings_ / );
			record( 'triangulate', T.ShapeUtils.triangulateShape( contour, holes ) );
			const ex = new T.ExtrudeGeometry( shape, { steps: 10 + f, extrudePath: path, bevelEnabled: false, curveSegments: 4 } );
			record( 'extrude', [ ex.attributes.position.array, ex.attributes.uv.array ] );
			ex.dispose();

		}

	}

	// ---- self-checks (side B only: stock records an empty string)
	const fails = [];
	if ( side === 'B' ) {

		{ // the area kernel (a bench hook, not reachable from three's API): against stock's ShapeUtils.area
			const pts = ring( 30, 2, false );
			growProp( pts[ 4 ], 'y', 'area', /at _areaKernel_ / );
			const a = org.shape._areaKernel( pts ), b = T.ShapeUtils.area( pts );
			if ( a !== b ) fails.push( `area kernel ${a} vs stock ${b}` );

		}

		if ( forcing === false ) fails.push( `growth was not forced (growth mode ${S && S.growth})` );
		else for ( const k of SITES ) if ( ! ( grows[ k ] > 0 ) ) fails.push( `no growth happened in ${k}` );
		const w = work(); for ( const k of Object.keys( w ) ) if ( ! ( w[ k ] > work0[ k ] ) ) fails.push( `organ ${k} did no wasm work` );
		if ( ! ( org.raycast.raycastStats().reentered > 0 ) ) fails.push( 'no raycast re-entered' );

	}

	record( 'self-checks', fails.join( ' | ' ) );
	if ( side === 'B' && typeof console !== 'undefined' ) console.log( '[growth-hazards] grows ' + JSON.stringify( grows ) + ' memory ' + ( S ? ( S.buffer.byteLength / 1048576 ).toFixed( 1 ) : '-' ) + ' MB submit ' + JSON.stringify( org.submit.submitStats ) + ' shadow ' + JSON.stringify( org.shadow.shadowStats ) + ' cull regrows ' + org.cull.cullStats.regrows );

	Error.stackTraceLimit = stackLimit;
	mixer.stopAllAction();
	renderer.dispose(); renderer.forceContextLoss();

}
