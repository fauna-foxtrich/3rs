// Chrome bench + differential for the raycast organ. Driven by bench-run.mjs through window.run*.
// Stock and organ run on the same page, same objects, same rays: `__3RS.off` is read per call.
// Opt-in `?three=<prefix>`: load another tree's src/Three.js (e.g. pristine r187) and no organ; both "paths" are then that tree.
import { runDiff } from './diff.js';
const threePrefix = new URLSearchParams( location.search ).get( 'three' );
const THREE = threePrefix ? await import( threePrefix + '/src/Three.js' ) : await import( '../../../src/Three.js' );
const noStats = () => ( { buildMs: 0, crossings: 0, builds: 0, memoryBytes: 0, liveBytes: 0, geometries: 0 } );
const organ = threePrefix ? { raycastStats: noStats, raycastInfo: () => null, raycastRelease() {}, raycastConfig() {} } : await import( '../../../src/wasm/raycast.js' );
window.threeTree = threePrefix || 'self';

const G = globalThis.__3RS = globalThis.__3RS || {};
const median = a => { const s = a.slice().sort( ( x, y ) => x - y ); return s[ s.length >> 1 ]; };

function rng( seed ) {

	let a = seed >>> 0;
	return () => { a = ( a + 0x6D2B79F5 ) | 0; let t = Math.imul( a ^ ( a >>> 15 ), 1 | a ); t = ( t + Math.imul( t ^ ( t >>> 7 ), 61 | t ) ) ^ t; return ( ( t ^ ( t >>> 14 ) ) >>> 0 ) / 4294967296; };

}

function unit( r ) { for ( ;; ) { const x = 2 * r() - 1, y = 2 * r() - 1, z = 2 * r() - 1, l = x * x + y * y + z * z; if ( l > 1e-4 && l <= 1 ) return new THREE.Vector3( x, y, z ).normalize(); } }

function makeRays( r, sphere, n ) {

	const rays = [];

	for ( let i = 0; i < n; i ++ ) {

		const target = sphere.center.clone().addScaledVector( unit( r ), sphere.radius * r() );
		const origin = target.clone().addScaledVector( unit( r ), sphere.radius * ( 2 + 3 * r() ) );
		rays.push( new THREE.Ray( origin, target.sub( origin ).normalize() ) );

	}

	return rays;

}

const rc = new THREE.Raycaster();
let sink = 0;

function castAll( target, rays, recursive ) {

	let hits = 0;

	for ( let i = 0; i < rays.length; i ++ ) {

		rc.ray.copy( rays[ i ] );
		const res = Array.isArray( target ) ? rc.intersectObjects( target, recursive ) : rc.intersectObject( target, recursive );
		hits += res.length;
		if ( res.length > 0 ) sink += res[ 0 ].distance;

	}

	return hits;

}

function time( fn ) { const t = performance.now(); fn(); return performance.now() - t; }

// one mesh of ~tris triangles; stock gets nStock rays per run, organ nOrgan
window.runMesh = function ( tris, nStock, nOrgan, runs ) {

	const [ tub, rad ] = tris === 1000 ? [ 50, 10 ] : tris === 100000 ? [ 500, 100 ] : tris === 1000000 ? [ 2000, 250 ] : [ Math.round( Math.sqrt( tris / 2 ) * 2 ), Math.round( Math.sqrt( tris / 2 ) / 2 ) ];
	const geometry = new THREE.TorusKnotGeometry( 1, 0.3, tub, rad );
	const mesh = new THREE.Mesh( geometry, new THREE.MeshBasicMaterial() );
	mesh.rotation.set( 0.3, 0.5, 0.7 ); mesh.position.set( 1, 2, 3 ); mesh.updateMatrixWorld( true );
	geometry.computeBoundingSphere(); geometry.computeBoundingBox();
	const sphere = geometry.boundingSphere.clone().applyMatrix4( mesh.matrixWorld );
	const r = rng( tris );
	const raysO = makeRays( r, sphere, nOrgan ), raysS = raysO.slice( 0, nStock );
	const out = { triangles: geometry.index.count / 3, vertices: geometry.attributes.position.count, nStock, nOrgan, trust: String( rc.params.Mesh.trustVersion ) };

	// first raycast on the organ path = copy + BVH build + one query
	G.off = undefined;
	const s0 = organ.raycastStats();
	const through = raysO.find( ray => { G.off = true; rc.ray.copy( ray ); return rc.intersectObject( mesh ).length > 0; } ); // a ray that reaches the triangle stage
	G.off = undefined;
	out.firstRayMs = time( () => castAll( mesh, [ through ] ) );
	const s1 = organ.raycastStats();
	out.buildMs = s1.buildMs - s0.buildMs;
	out.info = organ.raycastInfo( geometry );
	out.wasmMemoryBytes = s1.memoryBytes;

	// rebuild timings (free + build), to get a median for the build alone
	const builds = [];
	for ( let i = 0; i < ( tris >= 1000000 ? 3 : 7 ); i ++ ) { organ.raycastRelease( geometry ); const a = organ.raycastStats().buildMs; castAll( mesh, [ through ] ); builds.push( organ.raycastStats().buildMs - a ); }
	out.buildMsMedian = median( builds );

	// warm both paths
	for ( let i = 0; i < 3; i ++ ) { G.off = [ 'raycast' ]; castAll( mesh, raysS ); G.off = undefined; castAll( mesh, raysO ); }

	const ts = [], to = [];
	let hs = 0, ho = 0, hso = 0;

	for ( let i = 0; i < runs; i ++ ) {

		G.off = [ 'raycast' ]; ts.push( time( () => { hs = castAll( mesh, raysS ); } ) );
		G.off = undefined; to.push( time( () => { ho = castAll( mesh, raysO ); } ) );

	}

	// floor: the same rays with an empty draw range, so only Raycaster + Mesh.raycast's sphere/box/matrix work remains
	geometry.setDrawRange( 0, 0 ); G.off = true;
	const tf = [];
	for ( let i = 0; i < 3; i ++ ) castAll( mesh, raysO );
	for ( let i = 0; i < runs; i ++ ) tf.push( time( () => castAll( mesh, raysO ) ) );
	out.floorUsPerRay = median( tf ) / nOrgan * 1000;
	geometry.setDrawRange( 0, Infinity );

	G.off = undefined; hso = castAll( mesh, raysS );
	const q0 = organ.raycastStats(); castAll( mesh, raysO ); const q1 = organ.raycastStats();
	out.crossingsPerRay = ( q1.crossings - q0.crossings ) / nOrgan;
	out.stockUsPerRay = median( ts ) / nStock * 1000;
	out.organUsPerRay = median( to ) / nOrgan * 1000;
	out.stockBatchMs = median( ts ); out.organBatchMs = median( to );
	out.hitsPerRay = ho / nOrgan;
	out.sameHitCountOnStockRays = hs === hso;
	out.speedup = out.stockUsPerRay / out.organUsPerRay;
	out.breakEvenRays = out.buildMsMedian * 1000 / ( out.stockUsPerRay - out.organUsPerRay );
	organ.raycastRelease( geometry );
	return out;

};

// crossover: where does the organ start to win? tiny meshes, organ forced on
window.runSmall = function ( sizes, runs ) {

	const res = [];
	const mt0 = organ.raycastStats().minTriangles; organ.raycastConfig( { minTriangles: 0 } );

	for ( const [ tub, rad ] of sizes ) {

		const geometry = new THREE.TorusKnotGeometry( 1, 0.3, tub, rad );
		const mesh = new THREE.Mesh( geometry, new THREE.MeshBasicMaterial() );
		mesh.updateMatrixWorld( true ); geometry.computeBoundingSphere(); geometry.computeBoundingBox();
		const rays = makeRays( rng( tub * 100 + rad ), geometry.boundingSphere, 5000 );
		for ( let i = 0; i < 4; i ++ ) { G.off = [ 'raycast' ]; castAll( mesh, rays ); G.off = undefined; castAll( mesh, rays ); }
		const ts = [], to = [];
		for ( let i = 0; i < runs; i ++ ) { G.off = [ 'raycast' ]; ts.push( time( () => castAll( mesh, rays ) ) ); G.off = undefined; to.push( time( () => castAll( mesh, rays ) ) ); }
		res.push( { triangles: geometry.index.count / 3, stockUsPerRay: median( ts ) / 5, organUsPerRay: median( to ) / 5 } );

	}

	organ.raycastConfig( { minTriangles: mt0 } );
	G.off = undefined;
	return res;

};

// The small geometries applications raycast most (a ground plane, a cube, a disc, a low-poly sphere), whole
// pick path (intersectObject: sphere test, inverse, box test, triangles), organ forced on vs off.
// `scene` > 1: that many meshes of the geometry in a grid, one intersectObjects per ray (interactive_cubes).
window.runShapes = function ( runs, scene = 1 ) {

	const res = [];
	const mt0 = organ.raycastStats().minTriangles; organ.raycastConfig( { minTriangles: 0 } );
	const shapes = [ [ 'plane', new THREE.PlaneGeometry( 2, 2 ) ], [ 'circle8', new THREE.CircleGeometry( 1, 8 ) ], [ 'box', new THREE.BoxGeometry( 1, 1, 1 ) ],
		[ 'ico0', new THREE.IcosahedronGeometry( 1, 0 ) ], [ 'circle32', new THREE.CircleGeometry( 1, 32 ) ], [ 'sphere8x6', new THREE.SphereGeometry( 1, 8, 6 ) ] ];

	for ( const [ name, geometry ] of shapes ) {

		geometry.computeBoundingSphere(); geometry.computeBoundingBox();
		const material = new THREE.MeshBasicMaterial( { side: THREE.DoubleSide } );
		let target, rays;

		if ( scene > 1 ) {

			target = [];
			const k = Math.ceil( Math.cbrt( scene ) );
			for ( let i = 0; i < scene; i ++ ) { const m = new THREE.Mesh( geometry, material ); m.position.set( ( i % k ) * 1.5, ( ( i / k | 0 ) % k ) * 1.5, ( i / k / k | 0 ) * 1.5 ); m.rotation.set( i, i * 0.7, 0 ); m.updateMatrixWorld( true ); target.push( m ); }
			const s = new THREE.Sphere( new THREE.Vector3( k * 0.75, k * 0.75, k * 0.75 ), k );
			rays = makeRays( rng( 77 ), s, 200 );

		} else {

			target = new THREE.Mesh( geometry, material );
			target.rotation.set( 0.3, 0.5, 0.7 ); target.updateMatrixWorld( true );
			rays = makeRays( rng( 99 ), geometry.boundingSphere, 5000 );

		}

		for ( let i = 0; i < 6; i ++ ) { G.off = [ 'raycast' ]; castAll( target, rays ); G.off = undefined; castAll( target, rays ); }
		const ts = [], to = [];
		for ( let i = 0; i < runs; i ++ ) { G.off = [ 'raycast' ]; ts.push( time( () => castAll( target, rays ) ) ); G.off = undefined; to.push( time( () => castAll( target, rays ) ) ); }
		res.push( { shape: name, triangles: ( geometry.index ? geometry.index.count : geometry.attributes.position.count ) / 3, meshes: scene, stockUsPerRay: median( ts ) * 1000 / rays.length, organUsPerRay: median( to ) * 1000 / rays.length } );

	}

	organ.raycastConfig( { minTriangles: mt0 } );
	G.off = undefined;
	return res;

};

// "mouse picking": nMesh meshes of ~2k triangles in front of a camera; one pick = setFromCamera + intersectObjects
window.runPicking = function ( nMesh, unique, picks, runs ) {

	const r = rng( 5000 + ( unique ? 1 : 0 ) );
	const base = new THREE.TorusKnotGeometry( 1, 0.3, 100, 10 ); // 2000 triangles
	const scene = new THREE.Scene();
	const material = new THREE.MeshBasicMaterial();
	const t0 = performance.now();

	for ( let i = 0; i < nMesh; i ++ ) {

		const mesh = new THREE.Mesh( unique ? base.clone() : base, material );
		mesh.position.set( ( r() - 0.5 ) * 120, ( r() - 0.5 ) * 70, - 20 - r() * 160 );
		mesh.rotation.set( r() * 6, r() * 6, r() * 6 );
		mesh.scale.setScalar( 0.6 + r() * 1.2 );
		scene.add( mesh );

	}

	const camera = new THREE.PerspectiveCamera( 50, 16 / 9, 0.1, 1000 );
	camera.updateMatrixWorld(); scene.updateMatrixWorld( true );
	for ( const m of scene.children ) { m.geometry.computeBoundingSphere(); m.geometry.computeBoundingBox(); }
	const out = { meshes: nMesh, unique, trianglesPerMesh: base.index.count / 3, setupMs: performance.now() - t0 };

	const coords = [];
	for ( let i = 0; i < picks; i ++ ) coords.push( new THREE.Vector2( 2 * r() - 1, 2 * r() - 1 ) );

	function sweep() {

		let hits = 0, first = 0;

		for ( let i = 0; i < picks; i ++ ) {

			rc.setFromCamera( coords[ i ], camera );
			const res = rc.intersectObjects( scene.children, false );
			hits += res.length; if ( res.length > 0 ) first ++;

		}

		return [ hits, first ];

	}

	// first organ sweep: includes every lazy build this set of picks triggers
	G.off = undefined;
	const s0 = organ.raycastStats();
	out.firstSweepMs = time( sweep );
	const s1 = organ.raycastStats();
	out.buildsInFirstSweep = s1.builds - s0.builds; out.buildMsInFirstSweep = s1.buildMs - s0.buildMs;

	for ( let i = 0; i < 3; i ++ ) { G.off = [ 'raycast' ]; sweep(); G.off = undefined; sweep(); }
	const ts = [], to = [];
	let a, b;
	for ( let i = 0; i < runs; i ++ ) { G.off = [ 'raycast' ]; ts.push( time( () => { a = sweep(); } ) ); G.off = undefined; to.push( time( () => { b = sweep(); } ) ); }

	// the part neither path touches: Raycaster's walk and the per-mesh sphere/box rejection
	const empty = new THREE.BufferGeometry(); empty.setAttribute( 'position', new THREE.BufferAttribute( new Float32Array( 0 ), 3 ) );
	const s2 = organ.raycastStats(); sweep(); const s3 = organ.raycastStats();
	out.crossingsPerPick = ( s3.crossings - s2.crossings ) / picks;
	out.stockMsPerPick = median( ts ) / picks; out.organMsPerPick = median( to ) / picks;
	out.speedup = out.stockMsPerPick / out.organMsPerPick;
	out.hitsPerPick = b[ 0 ] / picks; out.picksWithHit = b[ 1 ] / picks; out.sameHitCounts = a[ 0 ] === b[ 0 ] && a[ 1 ] === b[ 1 ];
	out.organLiveBytes = s3.liveBytes; out.wasmMemoryBytes = s3.memoryBytes; out.geometriesBuilt = s3.geometries;

	// same scene with every mesh's triangle stage removed (materials undefined => Mesh.raycast returns before anything): floor
	const saved = scene.children.map( m => m.material );
	const tf = [];
	// floor = traversal + bounding sphere + box tests only: give every mesh an empty draw range
	for ( const m of scene.children ) m.geometry.setDrawRange( 0, 0 );
	G.off = [ 'raycast' ];
	for ( let i = 0; i < 3; i ++ ) sweep();
	for ( let i = 0; i < runs; i ++ ) tf.push( time( sweep ) );
	out.floorMsPerPick = median( tf ) / picks;
	for ( const m of scene.children ) m.geometry.setDrawRange( 0, Infinity );
	G.off = undefined;

	for ( const m of scene.children ) organ.raycastRelease( m.geometry );
	return out;

};

// how far the organ trusts its copies: undefined (compare on every ray), 'task', true
window.setTrust = v => { rc.params.Mesh.trustVersion = v; return String( rc.params.Mesh.trustVersion ); };
window.runDiff = scale => { const rep = runDiff( THREE, organ, { scale } ); rep.stats = organ.raycastStats(); return rep; };
window.sink = () => sink;
window.ready = true;
