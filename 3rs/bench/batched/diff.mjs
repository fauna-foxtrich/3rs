// 3rs organ "batched": differential test, stock three against the wasm path, seeded.
// Runs in node (node-diff.mjs) and in a page (diff.html). `impls` is a list of
// { name, T, off } where T is a Three.Core namespace and `off` says whether __3RS.off must be
// set while that implementation is driven (the trunk tree with the organ switched off).

export function mulberry32( a ) {

	return function () {

		a |= 0; a = a + 0x6D2B79F5 | 0;
		let t = Math.imul( a ^ a >>> 15, 1 | a );
		t = t + Math.imul( t ^ t >>> 7, 61 | t ) ^ t;
		return ( ( t ^ t >>> 14 ) >>> 0 ) / 4294967296;

	};

}

// Single-implementation mode, for harnesses that run the whole thing once per side and compare
// themselves (3rs/diff/scenarios/batched.js): give ONE impl with `off: null` (the switch is then left
// alone) and a tap; everything the comparisons below would look at goes to the tap instead.
let TAP = null;
export function setTap( fn ) { TAP = fn; }
const DRAW_KEYS = [ 'multiDrawCount', 'mergedDrawCount', 'bytes', 'visibilityChanged', 'indirectVersion', 'starts', 'counts', 'gstarts', 'gcounts', 'ginst', 'indirect', 'matrices' ];
function tapDraw( tag, d ) { for ( const k of DRAW_KEYS ) TAP( tag + ' ' + k, d[ k ] ); }

function use( impl ) {

	if ( impl.off === null ) return;
	const c = globalThis.__3RS || ( globalThis.__3RS = {} );
	c.off = impl.off ? [ 'batched' ] : false;

}

const same = ( a, b ) => Object.is( a, b ) || ( a !== a && b !== b );

function cmpArray( what, a, b, fails ) {

	if ( a.length !== b.length ) { fails.push( `${what}: length ${a.length} vs ${b.length}` ); return; }
	for ( let i = 0; i < a.length; i ++ ) if ( ! same( a[ i ], b[ i ] ) ) { fails.push( `${what}[${i}]: ${a[ i ]} vs ${b[ i ]}` ); return; }

}

// ---- scene recipes: every random draw comes from `rnd`, so each implementation builds the same thing

function makeGeometries( T, rnd, k ) {

	const out = [];

	for ( let i = 0; i < k; i ++ ) {

		const kind = Math.floor( rnd() * 5 );
		let g;
		if ( kind === 0 ) g = new T.BoxGeometry( 0.5 + rnd(), 0.5 + rnd(), 0.5 + rnd() );
		else if ( kind === 1 ) g = new T.SphereGeometry( 0.3 + rnd(), 5 + Math.floor( rnd() * 4 ), 4 + Math.floor( rnd() * 3 ) );
		else if ( kind === 2 ) g = new T.ConeGeometry( 0.3 + rnd(), 0.5 + rnd(), 5 + Math.floor( rnd() * 4 ) );
		else if ( kind === 3 ) g = new T.TorusGeometry( 0.5 + rnd(), 0.1 + rnd() * 0.2, 4, 6 );
		else g = new T.PlaneGeometry( 0.5 + rnd(), 0.5 + rnd(), 1 + Math.floor( rnd() * 2 ), 1 );
		// off-centre so that bounding sphere centres are not the origin
		g.translate( rnd() - 0.5, rnd() - 0.5, rnd() - 0.5 );
		const b = rnd();
		if ( b < 0.3 ) { g.computeBoundingBox(); g.computeBoundingSphere(); } else if ( b < 0.45 ) g.computeBoundingSphere(); else if ( b < 0.6 ) g.computeBoundingBox();
		out.push( g );

	}

	return out;

}

function randomMatrix( T, rnd, m, spread, cluster ) {

	const r = rnd();
	const p = new T.Vector3(), q = new T.Quaternion(), s = new T.Vector3();

	if ( r < 0.08 && cluster.length > 0 ) {

		// exact duplicate of an earlier transform: equal depth, tests the sort's tie order
		return m.copy( cluster[ Math.floor( rnd() * cluster.length ) ] );

	}

	p.set( ( rnd() - 0.5 ) * spread, ( rnd() - 0.5 ) * spread, ( rnd() - 0.5 ) * spread );
	if ( r < 0.12 ) p.z = 0; // many instances on one plane: equal or +0 / -0 depths for axis-aligned cameras
	q.set( rnd() - 0.5, rnd() - 0.5, rnd() - 0.5, rnd() - 0.5 ).normalize();
	if ( r > 0.9 ) q.identity();
	const u = rnd();
	if ( u < 0.6 ) s.setScalar( 0.2 + rnd() * 3 ); else s.set( 0.2 + rnd() * 3, 0.2 + rnd() * 3, 0.2 + rnd() * 3 );
	if ( u > 0.995 ) s.set( 0, 0, 0 ); // degenerate
	m.compose( p, q, s );
	if ( r > 0.97 && r < 0.985 ) { m.elements[ 3 ] = ( rnd() - 0.5 ) * 0.01; m.elements[ 15 ] = 0.5 + rnd(); } // projective row
	if ( cluster.length < 64 ) cluster.push( m.clone() );
	return m;

}

function buildBatched( impl, seed, o ) {

	use( impl );
	const T = impl.T, rnd = mulberry32( seed );
	const geos = makeGeometries( T, rnd, o.geometries );
	let vc = 0, ic = 0;
	for ( const g of geos ) { vc += g.attributes.position.count; ic += g.index.count; }
	const material = new T.MeshBasicMaterial( { transparent: o.transparent, wireframe: o.wireframe } );
	const mesh = new T.BatchedMesh( o.max, vc * 2 + 64, ic * 2 + 64, material );
	mesh.sortObjects = o.sort; mesh.perObjectFrustumCulled = o.cull;
	const gids = geos.map( g => mesh.addGeometry( g, rnd() < 0.3 ? g.attributes.position.count + 8 : - 1, rnd() < 0.3 ? g.index.count + 12 : - 1 ) );
	const m = new T.Matrix4(), cluster = [];
	const ids = [];

	for ( let i = 0; i < o.instances; i ++ ) {

		const id = mesh.addInstance( gids[ Math.floor( rnd() * gids.length ) ] );
		mesh.setMatrixAt( id, randomMatrix( T, rnd, m, o.spread, cluster ) );
		ids.push( id );

	}

	// the mesh itself is transformed too
	mesh.position.set( rnd() * 4 - 2, rnd() * 4 - 2, rnd() * 4 - 2 );
	mesh.quaternion.set( rnd() - 0.5, rnd() - 0.5, rnd() - 0.5, rnd() - 0.5 ).normalize();
	mesh.scale.setScalar( 0.5 + rnd() );
	if ( o.identityWorld ) { mesh.position.set( 0, 0, 0 ); mesh.quaternion.identity(); mesh.scale.set( 1, 1, 1 ); }
	mesh.updateMatrixWorld( true );

	return { impl, mesh, geos, gids, material, rnd, live: new Set( ids ), m, cluster, o };

}

// a round of edits between frames; identical on every implementation because it only draws from s.rnd
function mutate( s, heavy ) {

	use( s.impl );
	const { mesh, rnd, live, gids, m, cluster, o } = s, T = s.impl.T;
	const arr = () => Array.from( live );
	let a = arr();
	const pick = () => a[ Math.floor( rnd() * a.length ) ];
	const nDel = Math.floor( a.length * ( heavy ? 0.07 : 0.01 ) );
	for ( let k = 0; k < nDel; k ++ ) { const id = pick(); if ( live.has( id ) ) { mesh.deleteInstance( id ); live.delete( id ); } }
	a = arr();
	const nHide = Math.floor( a.length * ( heavy ? 0.12 : 0.02 ) );
	for ( let k = 0; k < nHide; k ++ ) mesh.setVisibleAt( pick(), rnd() < 0.7 ? false : true );
	const nMove = Math.floor( a.length * 0.05 );
	for ( let k = 0; k < nMove; k ++ ) mesh.setMatrixAt( pick(), randomMatrix( T, rnd, m, o.spread, cluster ) );
	const nGeo = Math.floor( a.length * 0.02 );
	for ( let k = 0; k < nGeo; k ++ ) mesh.setGeometryIdAt( pick(), gids[ Math.floor( rnd() * gids.length ) ] );
	const nAdd = Math.floor( nDel * rnd() * 1.2 );

	for ( let k = 0; k < nAdd && mesh.instanceCount < mesh.maxInstanceCount; k ++ ) {

		const id = mesh.addInstance( gids[ Math.floor( rnd() * gids.length ) ] );
		mesh.setMatrixAt( id, randomMatrix( T, rnd, m, o.spread, cluster ) );
		live.add( id );

	}

}

function makeCamera( T, rnd, spread, k ) {

	let cam;
	if ( k % 4 === 3 ) cam = new T.OrthographicCamera( - spread * 0.2, spread * 0.2, spread * 0.15, - spread * 0.15, 0.1, spread * ( 0.3 + rnd() ) );
	else cam = new T.PerspectiveCamera( 20 + rnd() * 70, 1 + rnd(), 0.1 + rnd(), spread * ( 0.2 + rnd() * 2 ) );
	cam.position.set( ( rnd() - 0.5 ) * spread, ( rnd() - 0.5 ) * spread, ( rnd() - 0.5 ) * spread );
	if ( k % 5 === 1 ) { cam.position.set( 0, 0, spread ); cam.quaternion.identity(); } // axis aligned: ties and signed zeros
	else if ( k % 5 === 2 ) { cam.position.set( 0, 0, 0 ); cam.lookAt( 0, 0, - 1 ); }
	else cam.lookAt( ( rnd() - 0.5 ) * spread * 0.3, ( rnd() - 0.5 ) * spread * 0.3, ( rnd() - 0.5 ) * spread * 0.3 );
	if ( k % 7 === 5 ) cam.coordinateSystem = T.WebGPUCoordinateSystem;
	if ( k % 9 === 8 ) cam._reversedDepth = true;
	cam.updateProjectionMatrix();
	cam.updateMatrixWorld( true );
	return cam;

}

function snapshotDraw( s ) {

	const mesh = s.mesh;
	return {
		multiDrawCount: mesh._multiDrawCount, mergedDrawCount: mesh._mergedDrawCount, bytes: mesh._multiDrawBytesPerElement,
		visibilityChanged: mesh._visibilityChanged, indirectVersion: mesh._indirectTexture.version,
		starts: mesh._multiDrawStarts, counts: mesh._multiDrawCounts,
		gstarts: mesh._mergedDrawStarts, gcounts: mesh._mergedDrawCounts, ginst: mesh._mergedDrawInstanceCounts,
		indirect: mesh._indirectTexture.image.data, matrices: mesh._matricesTexture.image.data
	};

}

function cmpDraw( tag, a, b, fails ) {

	for ( const k of [ 'multiDrawCount', 'mergedDrawCount', 'bytes', 'visibilityChanged', 'indirectVersion' ] ) if ( ! same( a[ k ], b[ k ] ) ) fails.push( `${tag} ${k}: ${a[ k ]} vs ${b[ k ]}` );
	for ( const k of [ 'starts', 'counts', 'gstarts', 'gcounts', 'ginst', 'indirect', 'matrices' ] ) cmpArray( `${tag} ${k}`, a[ k ], b[ k ], fails );

}

function boundsOf( s ) {

	use( s.impl );
	const mesh = s.mesh;
	mesh.computeBoundingBox(); mesh.computeBoundingSphere();
	const b = mesh.boundingBox, sp = mesh.boundingSphere;
	return [ b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z, sp.center.x, sp.center.y, sp.center.z, sp.radius ];

}

function flattenHits( hits, idKey ) {

	const out = [];

	for ( const h of hits ) {

		out.push( h.distance, h.point.x, h.point.y, h.point.z, h[ idKey ], h.faceIndex, h.face.a, h.face.b, h.face.c, h.face.normal.x, h.face.normal.y, h.face.normal.z );
		if ( h.uv ) out.push( h.uv.x, h.uv.y );

	}

	return out;

}

function rays( T, rnd, spread, n, target ) {

	const out = [];

	for ( let k = 0; k < n; k ++ ) {

		const rc = new T.Raycaster();
		const o = new T.Vector3( ( rnd() - 0.5 ) * spread, ( rnd() - 0.5 ) * spread, ( rnd() - 0.5 ) * spread );
		const d = new T.Vector3( ( rnd() - 0.5 ) * spread * 0.6, ( rnd() - 0.5 ) * spread * 0.6, ( rnd() - 0.5 ) * spread * 0.6 ).sub( o ).normalize();
		if ( k % 4 === 0 && target ) { o.copy( target ); d.set( rnd() - 0.5, rnd() - 0.5, rnd() - 0.5 ).normalize(); } // starts inside the cloud
		rc.set( o, d );
		if ( k % 3 === 1 ) { rc.near = rnd() * spread * 0.2; rc.far = rc.near + rnd() * spread; }
		out.push( rc );

	}

	return out;

}

// ---- cases ----------------------------------------------------------------------------------------

export function batchedCase( impls, seed, o, log ) {

	const fails = [];
	const S = impls.map( impl => buildBatched( impl, seed, o ) );
	const T0 = impls[ 0 ].T;
	const crnd = mulberry32( seed ^ 0x9e3779b9 );
	let frames = 0, maxCount = 0;

	const frame = ( tag, format ) => {

		const k = frames ++;
		const camSeed = Math.floor( crnd() * 1e9 );
		const snaps = S.map( s => {

			use( s.impl );
			const cam = makeCamera( s.impl.T, mulberry32( camSeed ), o.spread, k );
			if ( format === 'merged' ) s.mesh._updateDrawParameters( cam, s.mesh.geometry, s.material, 'merged' );
			else if ( k % 6 === 4 ) s.mesh.onBeforeShadow( {}, s.mesh, null, cam, s.mesh.geometry, s.material );
			else s.mesh.onBeforeRender( {}, null, cam, s.mesh.geometry, s.material );
			return snapshotDraw( s );

		} );
		maxCount = Math.max( maxCount, snaps[ 0 ].multiDrawCount );
		if ( TAP ) tapDraw( `${tag} frame ${k}`, snaps[ 0 ] );
		for ( let i = 1; i < S.length; i ++ ) cmpDraw( `${tag} frame ${k} ${impls[ 0 ].name}/${impls[ i ].name}`, snaps[ 0 ], snaps[ i ], fails );

	};

	const bounds = ( tag ) => {

		const b = S.map( boundsOf );
		if ( TAP ) TAP( `${tag} bounds`, b[ 0 ] );
		for ( let i = 1; i < S.length; i ++ ) cmpArray( `${tag} bounds ${impls[ 0 ].name}/${impls[ i ].name}`, b[ 0 ], b[ i ], fails );

	};

	let nHits = 0;

	const raycast = ( tag ) => {

		const rseed = Math.floor( crnd() * 1e9 );
		const res = S.map( s => {

			use( s.impl );
			const rnd = mulberry32( rseed ), T = s.impl.T;
			const out = [];
			for ( const rc of rays( T, rnd, o.spread, o.rays, s.mesh.position ) ) { const hits = []; s.mesh.raycast( rc, hits ); out.push( hits.length, ...flattenHits( hits, 'batchId' ) ); nHits += hits.length; }
			return out;

		} );
		if ( TAP ) TAP( `${tag} raycast`, res[ 0 ] );
		for ( let i = 1; i < S.length; i ++ ) cmpArray( `${tag} raycast ${impls[ 0 ].name}/${impls[ i ].name}`, res[ 0 ], res[ i ], fails );

	};

	for ( let k = 0; k < o.frames; k ++ ) frame( 'initial' );
	bounds( 'initial' ); raycast( 'initial' );

	S.forEach( s => mutate( s, true ) );
	for ( let k = 0; k < o.frames; k ++ ) frame( 'mutated' );
	frame( 'merged', 'merged' ); frame( 'after merged' );
	bounds( 'mutated' );

	// delete a whole geometry (takes its instances), repack, add a new one, flip the switches
	S.forEach( s => {

		use( s.impl );
		const T = s.impl.T, mesh = s.mesh, rnd = s.rnd;
		const victim = s.gids[ Math.floor( rnd() * s.gids.length ) ];
		for ( const id of Array.from( s.live ) ) if ( mesh.getGeometryIdAt( id ) === victim ) s.live.delete( id );
		mesh.deleteGeometry( victim );
		s.gids = s.gids.filter( g => g !== victim );
		mesh.optimize();
		const g = new T.BoxGeometry( 1, 2, 3 );
		s.gids.push( mesh.addGeometry( g ) );
		mesh.sortObjects = ! mesh.sortObjects;
		mutate( s, false );
		s.material.wireframe = ! s.material.wireframe;

	} );
	frame( 'optimized' );
	S.forEach( s => { use( s.impl ); s.mesh.perObjectFrustumCulled = ! s.mesh.perObjectFrustumCulled; s.material.transparent = ! s.material.transparent; s.mesh.sortObjects = ! s.mesh.sortObjects; } );
	frame( 'flipped' ); frame( 'flipped' );
	bounds( 'optimized' ); raycast( 'optimized' );

	// no cull, no sort: the list is only rebuilt when visibility changed
	S.forEach( s => { use( s.impl ); s.mesh.perObjectFrustumCulled = false; s.mesh.sortObjects = false; } );
	frame( 'static' ); frame( 'static (skipped)' );
	S.forEach( s => mutate( s, false ) );
	frame( 'static after edit' );

	log( `  batched seed ${seed} n=${o.instances}/${o.max} geos=${o.geometries} sort=${o.sort} cull=${o.cull} transparent=${o.transparent} wireframe=${o.wireframe}: ${frames} frames, max drawn ${maxCount}, ${nHits} ray hits, ${fails.length === 0 ? 'identical' : 'DIFFERENT'}` );
	return fails;

}

export function instancedCase( impls, seed, o, log ) {

	const fails = [];
	let nHits = 0;

	const res = impls.map( impl => {

		use( impl );
		const T = impl.T, rnd = mulberry32( seed );
		const geo = makeGeometries( T, rnd, 1 )[ 0 ];
		const mesh = new T.InstancedMesh( geo, new T.MeshBasicMaterial(), o.instances );
		const m = new T.Matrix4(), cluster = [];
		for ( let i = 0; i < o.instances; i ++ ) mesh.setMatrixAt( i, randomMatrix( T, rnd, m, o.spread, cluster ) );
		mesh.position.set( rnd() * 4 - 2, rnd() * 4 - 2, rnd() * 4 - 2 );
		mesh.quaternion.set( rnd() - 0.5, rnd() - 0.5, rnd() - 0.5, rnd() - 0.5 ).normalize();
		mesh.scale.setScalar( 0.5 + rnd() );
		mesh.updateMatrixWorld( true );
		const out = [];

		const pass = () => {

			mesh.computeBoundingBox(); mesh.computeBoundingSphere();
			const b = mesh.boundingBox, sp = mesh.boundingSphere;
			out.push( b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z, sp.center.x, sp.center.y, sp.center.z, sp.radius );
			for ( const rc of rays( T, rnd, o.spread, o.rays, mesh.position ) ) { const hits = []; mesh.raycast( rc, hits ); out.push( hits.length, ...flattenHits( hits, 'instanceId' ) ); nHits += hits.length; }

		};

		pass();
		mesh.count = Math.floor( o.instances * 0.6 ); // fewer drawn than allocated
		pass();
		mesh.boundingSphere = null; geo.boundingSphere = null; geo.boundingBox = null; // lazy paths inside raycast
		pass();
		return out;

	} );

	if ( TAP ) TAP( 'instanced', res[ 0 ] );
	for ( let i = 1; i < impls.length; i ++ ) cmpArray( `instanced ${impls[ 0 ].name}/${impls[ i ].name}`, res[ 0 ], res[ i ], fails );
	log( `  instanced seed ${seed} n=${o.instances}: ${res[ 0 ].length} values, ${nHits / impls.length} ray hits, ${fails.length === 0 ? 'identical' : 'DIFFERENT'}` );
	return fails;

}

// Things the fast path hands back to stock, and lifecycle paths (resize, clone, JSON round trip).
export function edgeCases( impls, log ) {

	const fails = [];
	const o = { max: 600, instances: 500, geometries: 4, spread: 60, sort: true, cull: true, transparent: false, wireframe: false, frames: 1, rays: 6 };

	const run = ( name, fn ) => {

		const res = impls.map( impl => {

			const s = buildBatched( impl, 4242, o );
			use( impl );
			const out = [];
			const draw = ( k = 0 ) => {

				use( impl );
				const cam = makeCamera( impl.T, mulberry32( 77 + k ), o.spread, k );
				s.mesh.onBeforeRender( {}, null, cam, s.mesh.geometry, s.material );
				const d = snapshotDraw( s );
				out.push( d.multiDrawCount, d.mergedDrawCount, d.bytes, ...d.starts, ...d.counts, ...d.indirect );

			};

			let threw = null;
			try { fn( s, draw, out, impl.T ); } catch ( e ) { threw = String( e && e.message ); }
			out.push( threw );
			return out;

		} );
		let ok = true;
		if ( TAP ) TAP( `edge "${name}"`, res[ 0 ] );
		for ( let i = 1; i < impls.length; i ++ ) { const f = []; cmpArray( `edge "${name}" ${impls[ 0 ].name}/${impls[ i ].name}`, res[ 0 ], res[ i ], f ); if ( f.length ) { ok = false; fails.push( ...f ); } }
		log( `  edge: ${name}: ${res[ 0 ].length} values${ res[ 0 ][ res[ 0 ].length - 1 ] !== null ? ' (throws: ' + res[ 0 ][ res[ 0 ].length - 1 ] + ')' : '' }, ${ok ? 'identical' : 'DIFFERENT'}` );

	};

	const info = ( s ) => JSON.stringify( s.mesh._instanceInfo.map( i => [ i.visible, i.active, i.geometryIndex ] ) );

	run( 'custom sort callback', ( s, draw ) => { s.mesh.setCustomSort( ( list ) => list.sort( ( a, b ) => ( a.index % 7 ) - ( b.index % 7 ) || b.z - a.z ) ); draw(); draw( 1 ); } );
	run( 'NaN in a matrix (depth NaN)', ( s, draw, out, T ) => { const m = new T.Matrix4(); m.elements[ 12 ] = NaN; s.mesh.setMatrixAt( 17, m ); s.mesh.setMatrixAt( 311, m ); draw(); draw( 2 ); } );
	run( 'Infinity in a matrix', ( s, draw, out, T ) => { const m = new T.Matrix4(); m.elements[ 14 ] = Infinity; s.mesh.setMatrixAt( 5, m ); m.elements[ 14 ] = - Infinity; s.mesh.setMatrixAt( 6, m ); s.mesh.setMatrixAt( 7, m ); draw(); s.mesh.perObjectFrustumCulled = false; draw( 1 ); draw( 2 ); } );
	run( 'non-boolean visibility', ( s, draw, out ) => { s.mesh.setVisibleAt( 3, 0 ); s.mesh.setVisibleAt( 4, 'yes' ); s.mesh.setVisibleAt( 9, null ); draw(); out.push( s.mesh.getVisibleAt( 3 ), s.mesh.getVisibleAt( 4 ), s.mesh.getVisibleAt( 9 ) ); s.mesh.setVisibleAt( 3, true ); s.mesh.setVisibleAt( 4, false ); s.mesh.setVisibleAt( 9, true ); draw( 1 ); out.push( info( s ) ); } );
	run( 'setInstanceCount grow, shrink, refill', ( s, draw, out, T ) => {

		const mesh = s.mesh;
		draw(); mesh.setInstanceCount( 900 ); draw( 1 );
		const m = new T.Matrix4();
		for ( let i = 0; i < 380; i ++ ) mesh.setMatrixAt( mesh.addInstance( s.gids[ i % s.gids.length ] ), m.makeTranslation( i % 13, i % 7, - i ) );
		draw( 2 );
		for ( let i = 879; i >= 520; i -- ) mesh.deleteInstance( i );
		mesh.setInstanceCount( 520 ); draw( 3 );
		out.push( mesh.instanceCount, mesh.maxInstanceCount, info( s ), ...boundsOf( s ) );
		try { mesh.setInstanceCount( 100 ); } catch ( e ) { out.push( e.message ); }
		try { mesh.addInstance( s.gids[ 0 ] ); mesh.addInstance( s.gids[ 0 ] ); } catch ( e ) { out.push( e.message ); }
		draw( 4 );

	} );
	run( 'setGeometrySize, setGeometryAt, many geometries', ( s, draw, out, T ) => {

		const mesh = s.mesh;
		mesh.setGeometrySize( 40000, 80000 ); draw();
		for ( let k = 0; k < 150; k ++ ) { const g = mesh.addGeometry( new T.BoxGeometry( 1 + k % 3, 1, 1 ) ); mesh.setGeometryIdAt( k * 3, g ); }
		draw( 1 );
		mesh.setGeometryAt( s.gids[ 0 ], new T.BoxGeometry( 0.1, 0.1, 0.1 ) ); draw( 2 );
		out.push( ...boundsOf( s ) );

	} );
	run( 'clone and copy', ( s, draw, out, T ) => {

		const mesh = s.mesh;
		draw();
		const c = mesh.clone();
		const cam = makeCamera( T, mulberry32( 5 ), o.spread, 0 );
		const m = new T.Matrix4().makeTranslation( 1, 2, 3 );
		mesh.setMatrixAt( 10, m ); // stock: a clone shares its matrices with the source
		c.setVisibleAt( 11, false );
		c.onBeforeRender( {}, null, cam, c.geometry, c.material );
		out.push( c._multiDrawCount, ...c._multiDrawStarts, ...c._indirectTexture.image.data, ...c._matricesTexture.image.data.subarray( 160, 176 ) );
		draw( 1 );
		c.onBeforeRender( {}, null, cam, c.geometry, c.material );
		c.computeBoundingBox(); c.computeBoundingSphere();
		out.push( c._multiDrawCount, ...c._multiDrawStarts, c.boundingBox.min.x, c.boundingBox.max.z, c.boundingSphere.radius, c.getVisibleAt( 11 ), mesh.getVisibleAt( 11 ) );
		out.push( JSON.stringify( c._instanceInfo.map( i => [ i.visible, i.active, i.geometryIndex ] ) ) );

	} );
	run( 'toJSON and ObjectLoader round trip', ( s, draw, out, T ) => {

		const mesh = s.mesh;
		mesh.deleteInstance( 20 ); mesh.setVisibleAt( 21, false );
		draw();
		mesh.computeBoundingSphere();
		const json = mesh.toJSON();
		out.push( JSON.stringify( json.object.instanceInfo ), JSON.stringify( json.object.geometryInfo ), json.object.maxInstanceCount );
		const loaded = new T.ObjectLoader().parse( JSON.parse( JSON.stringify( json ) ) );
		loaded.updateMatrixWorld( true );
		const cam = makeCamera( T, mulberry32( 6 ), o.spread, 0 );
		loaded.onBeforeRender( {}, null, cam, loaded.geometry, loaded.material );
		loaded.computeBoundingBox();
		out.push( loaded._multiDrawCount, ...loaded._multiDrawStarts, ...loaded._multiDrawCounts, ...loaded._indirectTexture.image.data, loaded.boundingBox.min.x, loaded.boundingBox.max.y );
		const id = loaded.addInstance( 0 ); loaded.setVisibleAt( 0, false );
		loaded.onBeforeRender( {}, null, cam, loaded.geometry, loaded.material );
		out.push( id, loaded._multiDrawCount, ...loaded._indirectTexture.image.data );

	} );
	run( 'subclass overriding getBoundingSphereAt', ( s, draw ) => { s.mesh.getBoundingSphereAt = function ( id, target ) { return Object.getPrototypeOf( this ).getBoundingSphereAt.call( this, id, target ).set( target.center, target.radius * 0.01 ); }; draw(); draw( 1 ); } );
	run( 'empty mesh and single instance', ( s, draw, out, T ) => {

		const e = new T.BatchedMesh( 10, 100, 100, s.material );
		const cam = makeCamera( T, mulberry32( 8 ), 10, 1 );
		e.onBeforeRender( {}, null, cam, e.geometry, s.material ); e.computeBoundingBox(); e.computeBoundingSphere();
		out.push( e._multiDrawCount, e.boundingBox.min.x, e.boundingBox.max.x, e.boundingSphere.radius );
		const g = e.addGeometry( new T.BoxGeometry( 1, 1, 1 ) ); const id = e.addInstance( g );
		e.onBeforeRender( {}, null, cam, e.geometry, s.material ); e.computeBoundingBox(); e.computeBoundingSphere();
		out.push( id, e._multiDrawCount, e._multiDrawStarts[ 0 ], e._multiDrawCounts[ 0 ], e.boundingBox.min.x, e.boundingSphere.radius );
		const hits = []; const rc = new T.Raycaster( new T.Vector3( 0, 0, 5 ), new T.Vector3( 0, 0, - 1 ) ); e.raycast( rc, hits ); out.push( hits.length, hits[ 0 ].distance, hits[ 0 ].batchId );
		e.dispose();
		e.onBeforeRender( {}, null, cam, e.geometry, s.material ); // stock throws on a disposed mesh

	} );
	run( 'lazy bounds caching (which geometries get bounds, and when)', ( s, draw, out, T ) => {

		const material = s.material;
		const mk = ( sort, cull ) => {

			const mesh = new T.BatchedMesh( 20, 400, 800, material );
			mesh.sortObjects = sort; mesh.perObjectFrustumCulled = cull;
			const g = [];
			for ( let k = 0; k < 6; k ++ ) g.push( mesh.addGeometry( new T.BoxGeometry( 1 + k, 1, 1 ) ) ); // none has bounds yet
			const m = new T.Matrix4();
			const add = ( gid, x ) => { const id = mesh.addInstance( gid ); mesh.setMatrixAt( id, m.makeTranslation( x, 0, - 20 ) ); return id; };
			add( g[ 0 ], 0 ); // visible, in view
			mesh.setVisibleAt( add( g[ 1 ], 1 ), false ); // only a hidden instance
			mesh.deleteInstance( add( g[ 3 ], 2 ) ); // only a deleted instance; g[ 2 ] is never used
			add( g[ 4 ], 5000 ); // only an instance outside the frustum
			add( g[ 0 ], 3 );
			mesh.updateMatrixWorld( true );
			return mesh;

		};

		const state = ( mesh ) => mesh._geometryInfo.map( i => ( i.boundingBox !== null ? 1 : 0 ) + ( i.boundingSphere !== null ? 2 : 0 ) ).join( '' );
		const cam = new T.PerspectiveCamera( 50, 1, 0.1, 1000 ); cam.updateMatrixWorld( true );

		for ( const [ sort, cull ] of [ [ false, false ], [ false, true ], [ true, false ], [ true, true ] ] ) {

			let mesh = mk( sort, cull );
			mesh.onBeforeRender( {}, null, cam, mesh.geometry, material ); out.push( state( mesh ), mesh._multiDrawCount );
			mesh.setVisibleAt( 1, true ); mesh.onBeforeRender( {}, null, cam, mesh.geometry, material ); out.push( state( mesh ), mesh._multiDrawCount );
			mesh = mk( sort, cull ); mesh.computeBoundingBox(); out.push( state( mesh ) ); mesh.computeBoundingSphere(); out.push( state( mesh ) );
			mesh = mk( sort, cull ); mesh.computeBoundingSphere(); out.push( state( mesh ) );
			mesh = mk( sort, cull ); const hits = []; mesh.raycast( new T.Raycaster( new T.Vector3( 0, 0, 0 ), new T.Vector3( 0, 0, - 1 ) ), hits ); out.push( state( mesh ), hits.length );
			out.push( JSON.stringify( mesh.toJSON().object.geometryInfo ) );

		}

	} );
	run( 'validateInstanceId errors', ( s, draw, out ) => { const mesh = s.mesh; mesh.deleteInstance( 3 ); for ( const f of [ () => mesh.setVisibleAt( 3, true ), () => mesh.getMatrixAt( 9999, null ), () => mesh.deleteInstance( - 1 ), () => mesh.setGeometryIdAt( 4, 99 ) ] ) { try { f(); out.push( 'no throw' ); } catch ( e ) { out.push( e.message ); } } draw(); } );

	return fails;

}

// Directed cases where the result hangs on the last bit: depths that are equal in exact arithmetic
// (order decided by rounding, or by the tie rule, or by the sign of zero), spheres that touch a
// frustum plane exactly, a ray tangent to a bounding sphere. A kernel that rounds differently
// anywhere in the chain reorders or re-culls these.
export function precisionCases( impls, log ) {

	const fails = [];

	const run = ( name, fn ) => {

		const res = impls.map( impl => { use( impl ); const out = []; fn( impl.T, out, impl ); return out; } );
		let ok = true;
		if ( TAP ) TAP( `precision "${name}"`, res[ 0 ] );
		for ( let i = 1; i < impls.length; i ++ ) { const f = []; cmpArray( `precision "${name}" ${impls[ 0 ].name}/${impls[ i ].name}`, res[ 0 ], res[ i ], f ); if ( f.length ) { ok = false; fails.push( ...f ); } }
		log( `  precision: ${name}: ${res[ 0 ].length} values, ${ok ? 'identical' : 'DIFFERENT'}` );

	};

	const draw = ( mesh, cam, out, material ) => {

		mesh.onBeforeRender( {}, null, cam, mesh.geometry, material );
		out.push( mesh._multiDrawCount, ...mesh._indirectTexture.image.data.subarray( 0, mesh._multiDrawCount ), ...mesh._multiDrawStarts.subarray( 0, mesh._multiDrawCount ) );

	};

	// a lattice seen along its diagonals: whole anti-diagonals have the same exact depth
	for ( const [ dir, scale, off, rot ] of [ [ [ 1, 1, 0 ], 1, 0, 0 ], [ [ 1, 1, 1 ], 0.3, 0.1, 0 ], [ [ 1, - 2, 1 ], 1.7, 0, 0 ], [ [ 0, 0, - 1 ], 1, 0, 0 ], [ [ 3, 1, 2 ], 1, 0.37, 0 ], [ [ 1, 1, 0 ], 1, 0.21, 0.7 ], [ [ 1, 1, 1 ], 0.3, 0.33, 1.9 ], [ [ 2, - 1, 3 ], 0.9, 0.11, 2.6 ] ] ) {

		run( `lattice along ${dir} scale ${scale} offset ${off} rotation ${rot}`, ( T, out ) => {

			const g = new T.BoxGeometry( 1, 1, 1 ); if ( off ) g.translate( off, - off, off * 2 );
			const n = 24;
			const m = new T.Matrix4();

			for ( const transparent of [ false, true ] ) {

				const material = new T.MeshBasicMaterial( { transparent } );
				const mesh = new T.BatchedMesh( n * n * n, 100, 100, material );
				const gid = mesh.addGeometry( g );
				for ( let i = 0; i < n; i ++ ) for ( let j = 0; j < n; j ++ ) for ( let k = 0; k < n; k ++ ) {

					if ( rot ) m.makeRotationFromEuler( new T.Euler( rot, rot * 0.7, - rot * 1.3 ) ).scale( new T.Vector3( 1.3, 0.7, 1.1 ) ); else m.identity();
					mesh.setMatrixAt( mesh.addInstance( gid ), m.setPosition( ( i - 11 ) * scale, ( j - 12 ) * scale, ( k - 9 ) * scale ) );

				}

				mesh.updateMatrixWorld( true );
				const cam = new T.PerspectiveCamera( 50, 1, 0.1, 1000 );
				cam.position.set( 0, 0, 0 ); cam.lookAt( dir[ 0 ], dir[ 1 ], dir[ 2 ] ); cam.updateMatrixWorld( true );
				mesh.perObjectFrustumCulled = false;
				draw( mesh, cam, out, material );
				cam.position.set( - dir[ 0 ] * 7, - dir[ 1 ] * 7, - dir[ 2 ] * 7 ); cam.updateMatrixWorld( true );
				mesh.perObjectFrustumCulled = true;
				draw( mesh, cam, out, material );
				mesh.scale.setScalar( 1 / 3 ); mesh.rotation.set( 0.3, 0.2, 0.1 ); mesh.updateMatrixWorld( true );
				draw( mesh, cam, out, material );

			}

		} );

	}

	run( 'signed zero and equal depths', ( T, out ) => {

		const g = new T.BoxGeometry( 1, 1, 1 );
		const m = new T.Matrix4();

		for ( const transparent of [ false, true ] ) {

			const material = new T.MeshBasicMaterial( { transparent } );
			const mesh = new T.BatchedMesh( 4000, 100, 100, material );
			const gid = mesh.addGeometry( g );
			const rnd = mulberry32( 31 );
			// z = 0 with every sign pattern of x and y gives depths +0 and -0; a few exact repeats elsewhere
			for ( let i = 0; i < 3000; i ++ ) mesh.setMatrixAt( mesh.addInstance( gid ), m.makeTranslation( ( i % 5 - 2 ) * ( 1 + ( i % 3 ) ), ( i % 7 - 3 ) * 0.5, i % 4 === 0 ? - Math.floor( rnd() * 3 ) : 0 ) );
			mesh.updateMatrixWorld( true );
			mesh.perObjectFrustumCulled = false;
			const cam = new T.PerspectiveCamera( 50, 1, 0.1, 1000 ); cam.updateMatrixWorld( true );
			draw( mesh, cam, out, material );
			cam.rotation.set( 0, Math.PI, 0 ); cam.updateMatrixWorld( true ); // looking down +z
			draw( mesh, cam, out, material );
			cam.rotation.set( 0, Math.PI / 2, 0 ); cam.updateMatrixWorld( true ); // sideways: forward has tiny or zero components
			draw( mesh, cam, out, material );

		}

	} );

	run( 'spheres touching the frustum planes', ( T, out ) => {

		const rnd = mulberry32( 99 );
		const material = new T.MeshBasicMaterial();
		const mesh = new T.BatchedMesh( 6000, 200, 200, material );
		const gids = [];

		for ( const r of [ 1, 2, 0.5, 0.75 ] ) {

			const g = new T.BoxGeometry( 0.2, 0.2, 0.2 );
			g.boundingSphere = new T.Sphere( new T.Vector3( 0, 0, 0 ), r ); // user-supplied bounds, exact radius
			gids.push( [ mesh.addGeometry( g ), r ] );

		}

		const m = new T.Matrix4(), f = Math.fround;

		for ( let i = 0; i < 6000; i ++ ) {

			const [ gid, r ] = gids[ i % 4 ];
			const s = i % 3 === 0 ? 1 : [ 0.5, 2, 0.25, 1.5, 0.3, 1.1 ][ i % 6 ];
			// centre placed so the scaled sphere touches a plane of the box x,y in [-8,8], z in [-1,-41] to within a few f32 steps
			const side = i % 6, jitter = ( Math.floor( rnd() * 5 ) - 2 );
			let x = ( rnd() - 0.5 ) * 10, y = ( rnd() - 0.5 ) * 10, z = - 5 - rnd() * 30;
			const nudge = ( v ) => { let u = f( v ); for ( let k = 0; k < Math.abs( jitter ); k ++ ) u = jitter > 0 ? f( u + Math.abs( u ) * 6e-8 + 1e-45 ) : f( u - Math.abs( u ) * 6e-8 - 1e-45 ); return u; };
			if ( side === 0 ) x = nudge( 8 + r * s ); else if ( side === 1 ) x = nudge( - 8 - r * s );
			else if ( side === 2 ) y = nudge( 8 + r * s ); else if ( side === 3 ) y = nudge( - 8 - r * s );
			else if ( side === 4 ) z = nudge( - 1 + r * s ); else z = nudge( - 41 - r * s );
			m.makeScale( s, s, s ).setPosition( x, y, z );
			mesh.setMatrixAt( mesh.addInstance( gid ), m );

		}

		mesh.updateMatrixWorld( true );
		const cam = new T.OrthographicCamera( - 8, 8, 8, - 8, 1, 41 ); cam.updateMatrixWorld( true );
		for ( const sort of [ false, true ] ) { mesh.sortObjects = sort; draw( mesh, cam, out, material ); }
		const pc = new T.PerspectiveCamera( 90, 1, 1, 41 ); pc.updateMatrixWorld( true );
		draw( mesh, pc, out, material );

	} );

	run( 'ray tangent to bounding spheres', ( T, out ) => {

		// one triangle whose edge x = 1 lies on the unit bounding sphere's tangent line
		const g = new T.BufferGeometry();
		g.setAttribute( 'position', new T.BufferAttribute( new Float32Array( [ 1, - 1, 0, 1, 1, 0, 0, 0, 0 ] ), 3 ) );
		g.setIndex( [ 0, 1, 2 ] );
		g.boundingSphere = new T.Sphere( new T.Vector3( 0, 0, 0 ), 1 );
		const material = new T.MeshBasicMaterial( { side: T.DoubleSide } );
		const bm = new T.BatchedMesh( 512, 16, 16, material );
		const gid = bm.addGeometry( g );
		const im = new T.InstancedMesh( g, material, 512 );
		const m = new T.Matrix4();

		for ( let i = 0; i < 512; i ++ ) {

			const s = [ 1, 2, 0.5, 4 ][ i % 4 ];
			m.makeScale( s, s, s ).setPosition( - s + ( i % 16 === 5 ? 1e-7 : 0 ), 0, - i * 8 ); // the edge x = s lands on world x = 0
			bm.setMatrixAt( bm.addInstance( gid ), m ); im.setMatrixAt( i, m );

		}

		bm.updateMatrixWorld( true ); im.updateMatrixWorld( true );

		for ( const [ o, far ] of [ [ [ 0, 0, 10 ], Infinity ], [ [ 0, 0.25, 10 ], 1000 ], [ [ 0, 0, 10 ], 10 + 8 * 100 ], [ [ 1e-7, 0, 10 ], Infinity ] ] ) {

			const rc = new T.Raycaster( new T.Vector3( ...o ), new T.Vector3( 0, 0, - 1 ), 0, far );
			let hits = []; bm.raycast( rc, hits ); out.push( hits.length, ...flattenHits( hits, 'batchId' ) );
			hits = []; im.raycast( rc, hits ); out.push( hits.length, ...flattenHits( hits, 'instanceId' ) );

		}

	} );

	// Twins: instance B is instance A with matrix columns 0 and 1 swapped and its sphere centre's x and y
	// swapped. Every sum in the centre transform then has the same terms in a commuted order, so in
	// three's evaluation order A and B get bit-identical centres and depths (an exact tie, kept in id
	// order); any other association or a fused multiply-add breaks about half of the ties.
	run( 'commutation twins', ( T, out ) => {

		const rnd = mulberry32( 2024 );
		const pairs = 3000;
		const material = new T.MeshBasicMaterial();
		const mesh = new T.BatchedMesh( pairs * 2, 24 * 64, 36 * 64, material );
		const gA = [], gB = [];

		for ( let k = 0; k < 32; k ++ ) {

			const x = rnd() * 2 - 1, y = rnd() * 2 - 1, z = rnd() * 2 - 1, r = 0.2 + rnd();
			const a = new T.BoxGeometry( 0.1, 0.1, 0.1 ); a.boundingSphere = new T.Sphere( new T.Vector3( x, y, z ), r );
			const b = new T.BoxGeometry( 0.1, 0.1, 0.1 ); b.boundingSphere = new T.Sphere( new T.Vector3( y, x, z ), r );
			gA.push( mesh.addGeometry( a ) ); gB.push( mesh.addGeometry( b ) );

		}

		const m = new T.Matrix4(), p = new T.Vector3(), q = new T.Quaternion(), sc = new T.Vector3();

		for ( let i = 0; i < pairs; i ++ ) {

			p.set( ( rnd() - 0.5 ) * 40, ( rnd() - 0.5 ) * 40, ( rnd() - 0.5 ) * 40 );
			q.set( rnd() - 0.5, rnd() - 0.5, rnd() - 0.5, rnd() - 0.5 ).normalize();
			sc.set( 0.3 + rnd() * 2, 0.3 + rnd() * 2, 0.3 + rnd() * 2 );
			m.compose( p, q, sc );
			const e = m.elements;
			if ( i % 5 === 0 ) { e[ 3 ] = ( rnd() - 0.5 ) * 0.02; e[ 7 ] = ( rnd() - 0.5 ) * 0.02; e[ 11 ] = ( rnd() - 0.5 ) * 0.02; e[ 15 ] = 0.8 + rnd() * 0.4; }
			const g = i % 32;
			const first = i % 2 === 0; // which twin gets the lower id
			const idA = first ? mesh.addInstance( gA[ g ] ) : - 1;
			const idB = mesh.addInstance( gB[ g ] );
			const idA2 = first ? idA : mesh.addInstance( gA[ g ] );
			mesh.setMatrixAt( idA2, m );
			for ( let c = 0; c < 4; c ++ ) { const t = e[ c ]; e[ c ] = e[ 4 + c ]; e[ 4 + c ] = t; }
			mesh.setMatrixAt( idB, m );

		}

		mesh.position.set( 1, 2, 3 ); mesh.rotation.set( 0.4, 0.5, 0.6 ); mesh.updateMatrixWorld( true );

		for ( let k = 0; k < 6; k ++ ) {

			const cam = makeCamera( T, mulberry32( 500 + k ), 60, k * 5 ); // k * 5: always the free-look branch
			material.transparent = k % 2 === 1; mesh.perObjectFrustumCulled = k < 4;
			draw( mesh, cam, out, material );

		}

	} );

	// Every instance has its own geometry whose bounding sphere radius is tuned, in the last bit, so
	// that the culling comparison `distance < -radius` sits on the boundary for one frustum plane:
	// exactly equal, or one step to either side. One bit of difference anywhere in the centre
	// transform, the scale, the radius or the plane distance flips a third of them.
	for ( const apex of [ false, true ] ) run( 'spheres within one step of a frustum plane' + ( apex ? ', untranslated instances around the frustum apex' : '' ), ( T, out ) => {

		const rnd = mulberry32( 808 );
		const n = 1500;
		const f64 = new Float64Array( 1 ), i64 = new BigInt64Array( f64.buffer );
		const step = ( v, d ) => { f64[ 0 ] = v; i64[ 0 ] += BigInt( v > 0 ? d : - d ); return f64[ 0 ]; };
		const material = new T.MeshBasicMaterial();
		const mesh = new T.BatchedMesh( n, 24 * n, 36 * n, material );
		mesh.position.set( - 2, 1, 0.5 ); mesh.rotation.set( 0.2, - 0.3, 0.1 ); mesh.scale.setScalar( 1.25 ); mesh.updateMatrixWorld( true );
		const cam = new T.PerspectiveCamera( 55, 1.4, 2, 300 );
		cam.position.set( 3, 4, 50 ); cam.lookAt( 1, 0, 0 );
		// apex: the four side planes pass through the mesh origin, where the untranslated instances sit
		// (a translation of tens of units would absorb most one-bit differences of the rotated centre)
		if ( apex ) { cam.position.copy( mesh.position ); cam.near = 0.01; cam.updateProjectionMatrix(); }
		cam.updateMatrixWorld( true );
		const frustum = new T.Frustum().setFromProjectionMatrix( new T.Matrix4().multiplyMatrices( cam.projectionMatrix, cam.matrixWorldInverse ).multiply( mesh.matrixWorld ), cam.coordinateSystem, cam.reversedDepth );
		const m = new T.Matrix4(), p = new T.Vector3(), q = new T.Quaternion(), sc = new T.Vector3(), sphere = new T.Sphere(), c = new T.Vector3();
		const toLocal = new T.Matrix4().copy( mesh.matrixWorld ).invert();
		let tuned = 0;

		for ( let i = 0; i < n; i ++ ) {

			const plane = frustum.planes[ apex ? i % 4 : i % 6 ];
			// a point inside the frustum (camera space, then mesh space), pushed out through one plane
			p.set( ( rnd() - 0.5 ) * 20, ( rnd() - 0.5 ) * 14, - 20 - rnd() * 200 ).applyMatrix4( cam.matrixWorld ).applyMatrix4( toLocal );
			p.addScaledVector( plane.normal, - plane.distanceToPoint( p ) - 0.3 - rnd() * 2 );
			q.set( rnd() - 0.5, rnd() - 0.5, rnd() - 0.5, rnd() - 0.5 ).normalize();
			sc.set( 0.3 + rnd() * 2, 0.3 + rnd() * 2, 0.3 + rnd() * 2 );
			if ( apex ) p.set( 0, 0, 0 );
			m.compose( p, q, sc );
			if ( i % 7 === 3 ) { const e = m.elements; e[ 3 ] = ( rnd() - 0.5 ) * 0.02; e[ 7 ] = ( rnd() - 0.5 ) * 0.02; e[ 11 ] = ( rnd() - 0.5 ) * 0.02; e[ 15 ] = 0.8 + rnd() * 0.4; } // projective row: w is not 1
			c.set( rnd() - 0.5, rnd() - 0.5, rnd() - 0.5 );
			if ( apex && plane.distanceToPoint( sphere.set( c, 1 ).applyMatrix4( new T.Matrix4().copy( m ).setPosition( 0, 0, 0 ) ).center ) > 0 ) c.negate();
			const g = new T.BoxGeometry( 0.1, 0.1, 0.1 );
			const id = mesh.addInstance( mesh.addGeometry( g ) ); // bounds are filled in below, through the cached geometry info
			mesh.setMatrixAt( id, m );
			mesh.getMatrixAt( id, m ); // as stored: float32
			const d = plane.distanceToPoint( sphere.set( c, 1 ).applyMatrix4( m ).center );
			const ms = m.getMaxScaleOnAxis();
			let r = - d / ms;
			for ( let k = 0; k < 8 && r * ms !== - d; k ++ ) r = step( r, r * ms < - d ? 1 : - 1 );
			if ( r * ms === - d ) tuned ++;
			r = step( r, i % 3 - 1 );
			g.boundingSphere = new T.Sphere( c.clone(), r );
			mesh.setGeometryAt( id, g );

		}

		out.push( tuned );
		for ( const sort of [ false, true ] ) { mesh.sortObjects = sort; draw( mesh, cam, out, material ); }

	} );

	return fails;

}

export const SIZES = [ 1000, 3000, 10000, 30000, 100000, 200000 ];

export function runAll( impls, log, opts = {} ) {

	const fails = [];
	const sizes = opts.sizes || SIZES;
	let cases = 0, seed = opts.seed || 1;

	for ( const n of sizes ) {

		for ( let v = 0; v < 8; v ++ ) {

			if ( n >= 100000 && opts.quick && v > 1 ) continue;
			const o = {
				max: Math.floor( n * 1.1 ) + 8, instances: n, geometries: 3 + ( v % 6 ), spread: 40 + n ** ( 1 / 3 ) * 4,
				sort: ( v & 1 ) === 0, cull: ( v & 2 ) === 0, transparent: ( v & 4 ) !== 0, wireframe: v === 5,
				identityWorld: v === 6, frames: n >= 100000 ? 2 : 4, rays: n >= 100000 ? 6 : 16
			};
			fails.push( ...batchedCase( impls, seed ++, o, log ) );
			cases ++;

		}

		fails.push( ...instancedCase( impls, seed ++, { instances: n, spread: 40 + n ** ( 1 / 3 ) * 4, rays: n >= 100000 ? 8 : 24 }, log ) );
		cases ++;

	}

	if ( opts.afterSeeded ) opts.afterSeeded();
	fails.push( ...precisionCases( impls, log ) );
	fails.push( ...edgeCases( impls, log ) );
	log( `${cases} seeded cases + edge cases; ${fails.length} differences` );
	for ( const f of fails.slice( 0, 40 ) ) log( '  FAIL ' + f );
	return fails;

}

// ---- growth of the kernel memory in the middle of a frame loop --------------------------------------
// The arrays a slab-backed BatchedMesh hands to three are typed arrays over the kernel memory, and the
// memory grows whenever anybody allocates. Each frame here allocates between the meshes' draws: new
// BatchedMeshes, thousands of Object3D, a setInstanceCount. Every frame of every mesh, old and new, is
// compared with stock. `slab` (the tree's src/wasm/slab.js namespace) is used to count the growths.
export function growthCase( impls, log, opts = {} ) {

	const fails = [];
	const slab = opts.slab ? opts.slab.slab : null;
	const frames = opts.frames || 36, perFrame = opts.objects || 2500;
	const gen0 = slab ? slab.generation : 0, bytes0 = slab ? slab.buffer.byteLength : 0;
	const base = { geometries: 4, spread: 60, transparent: false, wireframe: false, identityWorld: false };
	const recipe = k => ( { ...base, max: 2600 + k * 37, instances: 1500 + ( k * 211 ) % 900, sort: k % 3 !== 2, cull: k % 4 !== 3, transparent: k % 2 === 1 } );
	const S = impls.map( impl => ( { impl, meshes: [ 0, 1, 2, 3 ].map( k => buildBatched( impl, 900 + k, recipe( k ) ) ), junk: [], im: null } ) );
	const wasm = opts.wasm !== undefined ? ( opts.wasm ? S[ 0 ] : undefined ) : S.find( x => x.impl.off === false && x.impl.name !== 'pristine' );
	const first = wasm ? wasm.meshes[ 0 ].mesh : null;
	const heldBefore = first ? [ first._multiDrawStarts, first._matricesTexture.image.data, first._indirectTexture.image.data ] : null;
	const crnd = mulberry32( 0x51ab );
	let compared = 0, built = 4, detachedSeen = false, filled = 0;

	for ( const x of S ) {

		use( x.impl );
		const T = x.impl.T, rnd = mulberry32( 77 ), m = new T.Matrix4();
		x.im = new T.InstancedMesh( new T.BoxGeometry( 1, 1, 1 ), new T.MeshBasicMaterial(), 3000 );
		for ( let i = 0; i < 3000; i ++ ) x.im.setMatrixAt( i, randomMatrix( T, rnd, m, 60, [] ) );
		x.im.updateMatrixWorld( true );

	}

	for ( let f = 0; f < frames; f ++ ) {

		const camSeed = Math.floor( crnd() * 1e9 ), raySeed = Math.floor( crnd() * 1e9 );
		const snaps = S.map( x => {

			use( x.impl );
			const T = x.impl.T, out = [];
			const cam = makeCamera( T, mulberry32( camSeed ), 60, f );
			if ( f % 3 === 0 ) x.meshes.push( buildBatched( x.impl, 2000 + f, recipe( 4 + f ) ) ); // a new mesh: a new block

			for ( let k = 0; k < x.meshes.length; k ++ ) {

				const s = x.meshes[ k ];
				if ( ( k + f ) % 2 === 0 ) mutate( s, ( k + f ) % 5 === 0 );
				// allocate in the middle of the frame, between two meshes' draws
				if ( k === 1 ) for ( let j = 0; j < perFrame; j ++ ) { const o = new T.Object3D(); o.position.set( j, f, k ); x.junk.push( o ); }
				if ( k === 2 && f % 7 === 3 ) { s.mesh.setInstanceCount( s.mesh.maxInstanceCount + 500 ); s.o.max += 500; } // growth inside a re-adopt

				if ( k === ( f >> 2 ) % 4 && f % 4 === 2 && ! s.overflowed ) {

					// outgrow the geometry table: the mesh's OWN arrays move to a new block on its next draw.
					// With the memory filled to the brim first, that very allocation grows it.
					s.overflowed = true;
					for ( let j = 0; j < 10; j ++ ) { s.gids.push( s.mesh.addGeometry( new T.PlaneGeometry( 1 + j, 2 ) ) ); }
					if ( slab !== null && x === wasm && slab.growable ) { slab.alloc( slab.buffer.byteLength - slab.alloc( 0 ) - 64 ); filled ++; }

				}

				s.mesh.onBeforeRender( {}, null, cam, s.mesh.geometry, s.material );
				const d = snapshotDraw( s );
				for ( const key of [ 'starts', 'counts', 'gstarts', 'gcounts', 'ginst', 'indirect', 'matrices' ] ) d[ key ] = d[ key ].slice();
				out.push( d );

			}

			const extra = [];

			if ( f % 4 === 1 ) {

				const s = x.meshes[ f % x.meshes.length ];
				extra.push( ...boundsOf( s ) );
				for ( const rc of rays( T, mulberry32( raySeed ), 60, 6, s.mesh.position ) ) { const hits = []; s.mesh.raycast( rc, hits ); extra.push( hits.length, ...flattenHits( hits, 'batchId' ) ); }
				x.im.computeBoundingBox(); x.im.computeBoundingSphere();
				extra.push( ...x.im.boundingBox.min.toArray(), ...x.im.boundingBox.max.toArray(), ...x.im.boundingSphere.center.toArray(), x.im.boundingSphere.radius );
				for ( const rc of rays( T, mulberry32( raySeed ), 60, 6, x.im.position ) ) { const hits = []; x.im.raycast( rc, hits ); extra.push( hits.length, ...flattenHits( hits, 'instanceId' ) ); }

			}

			return { out, extra };

		} );

		if ( TAP ) { snaps[ 0 ].out.forEach( ( d, k ) => tapDraw( `growth frame ${f} mesh ${k}`, d ) ); TAP( `growth frame ${f} bounds and rays`, snaps[ 0 ].extra ); compared += snaps[ 0 ].out.length; }

		for ( let i = 1; i < S.length; i ++ ) {

			const tag = `growth frame ${f} ${impls[ 0 ].name}/${impls[ i ].name}`;
			if ( snaps[ 0 ].out.length !== snaps[ i ].out.length ) fails.push( `${tag}: mesh count` );
			for ( let k = 0; k < snaps[ 0 ].out.length; k ++ ) { cmpDraw( `${tag} mesh ${k}`, snaps[ 0 ].out[ k ], snaps[ i ].out[ k ], fails ); compared ++; }
			cmpArray( `${tag} bounds and rays`, snaps[ 0 ].extra, snaps[ i ].extra, fails );

		}

		built = S[ 0 ].meshes.length;
		if ( heldBefore !== null && heldBefore[ 0 ].length === 0 ) detachedSeen = true;

	}

	let note = '';

	if ( slab !== null && wasm ) {

		const grew = slab.generation - gen0, mode = slab.growth;
		note = `, memory ${( bytes0 / 1048576 ).toFixed( 1 )} -> ${( slab.buffer.byteLength / 1048576 ).toFixed( 1 )} MB, arrays replaced ${grew} times, ${filled} of them inside a mesh's own move (growth: ${mode})`;
		if ( slab.growable && filled < 3 ) fails.push( `growth: only ${filled} re-adopts were forced to grow the memory` );
		if ( mode === 'grow' && grew < 4 ) fails.push( `growth: the memory grew only ${grew} times, the test did not test` );
		if ( mode === 'grow' && detachedSeen === false ) fails.push( 'growth: an array held from before the growth is still attached (expected it detached)' );

		// what the mesh holds now must be live, whole, and over the current memory
		for ( const s of wasm.meshes ) {

			const mesh = s.mesh, cap = mesh.maxInstanceCount;
			const arrays = [ mesh._multiDrawStarts, mesh._multiDrawCounts, mesh._mergedDrawStarts, mesh._mergedDrawCounts, mesh._mergedDrawInstanceCounts, mesh._indirectTexture.image.data, mesh._matricesTexture.image.data ];
			for ( const a of arrays ) if ( a.length < cap || a.buffer !== slab.buffer ) { fails.push( `growth: a handed-out array is dead or not over the kernel memory (length ${a.length}, capacity ${cap})` ); break; }

		}

	}

	log( `  growth: ${frames} frames, ${built} meshes at the end, ${compared} mesh frames compared${note}: ${fails.length === 0 ? 'identical' : 'DIFFERENT'}` );
	for ( const f of fails.slice( 0, 10 ) ) log( '  FAIL ' + f );
	return fails;

}
