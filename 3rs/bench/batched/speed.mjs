// 3rs organ "batched": CPU time of BatchedMesh.onBeforeRender (and of bounds / raycast), stock against wasm.
// JIT warm, medians. Runs in a page (page.html?run=speed).

import { mulberry32 } from './diff.mjs';

function use( impl ) {

	globalThis.__3RS.off = impl.off ? [ 'batched' ] : false;

}

// median ms per call; each sample repeats the call until it lasts long enough for the page clock
function timeIt( fn, warm, samples ) {

	for ( let i = 0; i < warm; i ++ ) fn();
	let reps = 1;

	for ( ;; ) {

		const t = performance.now();
		for ( let i = 0; i < reps; i ++ ) fn();
		if ( performance.now() - t >= 8 || reps >= 4096 ) break;
		reps *= 2;

	}

	const out = [];

	for ( let s = 0; s < samples; s ++ ) {

		const t = performance.now();
		for ( let i = 0; i < reps; i ++ ) fn();
		out.push( ( performance.now() - t ) / reps );

	}

	out.sort( ( a, b ) => a - b );
	return out[ out.length >> 1 ];

}

// n instances, `frac` of them inside the camera frustum, the rest spread over the six outside regions
function build( impl, n, frac, sort, seed ) {

	use( impl );
	const T = impl.T, rnd = mulberry32( seed );
	const geos = [ new T.BoxGeometry( 1, 1, 1 ), new T.SphereGeometry( 0.6, 8, 6 ), new T.ConeGeometry( 0.5, 1, 8 ), new T.TorusGeometry( 0.5, 0.2, 6, 8 ) ];
	let vc = 0, ic = 0;
	for ( const g of geos ) { vc += g.attributes.position.count; ic += g.index.count; }
	const material = new T.MeshBasicMaterial();
	const t0 = performance.now();
	const mesh = new T.BatchedMesh( n, vc, ic, material );
	mesh.sortObjects = sort; mesh.perObjectFrustumCulled = true;
	const gids = geos.map( g => mesh.addGeometry( g ) );
	const m = new T.Matrix4(), p = new T.Vector3(), q = new T.Quaternion(), s = new T.Vector3();
	const inside = Math.round( n * frac );
	// a shuffled choice of which ids are inside, so that drawn instances are spread over the id range
	const order = new Uint32Array( n );
	for ( let i = 0; i < n; i ++ ) order[ i ] = i;
	for ( let i = n - 1; i > 0; i -- ) { const j = Math.floor( rnd() * ( i + 1 ) ); const t = order[ i ]; order[ i ] = order[ j ]; order[ j ] = t; }
	const isIn = new Uint8Array( n );
	for ( let i = 0; i < inside; i ++ ) isIn[ order[ i ] ] = 1;

	for ( let i = 0; i < n; i ++ ) {

		const id = mesh.addInstance( gids[ i & 3 ] );

		if ( isIn[ i ] ) {

			p.set( ( rnd() - 0.5 ) * 60, ( rnd() - 0.5 ) * 60, - 100 - rnd() * 300 );

		} else {

			const side = Math.floor( rnd() * 6 ), d = 600 + rnd() * 400;
			if ( side === 0 ) p.set( d, ( rnd() - 0.5 ) * 60, - 150 );
			else if ( side === 1 ) p.set( - d, ( rnd() - 0.5 ) * 60, - 150 );
			else if ( side === 2 ) p.set( ( rnd() - 0.5 ) * 60, d, - 150 );
			else if ( side === 3 ) p.set( ( rnd() - 0.5 ) * 60, - d, - 150 );
			else if ( side === 4 ) p.set( ( rnd() - 0.5 ) * 60, ( rnd() - 0.5 ) * 60, 50 + d );
			else p.set( ( rnd() - 0.5 ) * 60, ( rnd() - 0.5 ) * 60, - 2000 - d );

		}

		q.set( rnd() - 0.5, rnd() - 0.5, rnd() - 0.5, rnd() - 0.5 ).normalize();
		s.setScalar( 0.5 + rnd() );
		mesh.setMatrixAt( id, m.compose( p, q, s ) );

	}

	const buildMs = performance.now() - t0;
	mesh.updateMatrixWorld( true );
	const camera = new T.PerspectiveCamera( 60, 1.6, 1, 1000 );
	camera.updateMatrixWorld( true );
	return { mesh, camera, material, buildMs };

}

const tick = () => new Promise( r => setTimeout( r, 0 ) );

export async function runSpeed( impls, log, stats, q ) {

	const sizes = ( q.get( 'sizes' ) || '10000,100000,200000' ).split( ',' ).map( Number );
	const fracs = [ 0.1, 0.5, 1 ];
	const rows = [], extra = [];
	log( 'onBeforeRender, ms per call (median), perObjectFrustumCulled on' );

	for ( const n of sizes ) for ( const sort of [ true, false ] ) for ( const frac of fracs ) {

		const row = { n, sort, frac, ms: {}, drawn: {}, buildMs: {} };
		let ref = null;

		for ( const impl of impls ) {

			const b = build( impl, n, frac, sort, 12345 + n );
			use( impl );
			const renderer = {};
			const fn = () => b.mesh.onBeforeRender( renderer, null, b.camera, b.mesh.geometry, b.material );
			const heavy = n * frac >= 50000 && sort && impl.name !== 'wasm';
			const c0 = stats.crossings;
			row.ms[ impl.name ] = timeIt( fn, heavy ? 15 : 60, heavy ? 15 : 31 );
			row.drawn[ impl.name ] = b.mesh._multiDrawCount;
			row.buildMs[ impl.name ] = b.buildMs;
			if ( impl.name === 'wasm' ) { const before = stats.crossings; fn(); row.crossingsPerCall = stats.crossings - before; }
			// same output as the first implementation?
			const sig = [ b.mesh._multiDrawCount, ...b.mesh._multiDrawStarts.subarray( 0, 64 ), ...b.mesh._indirectTexture.image.data.subarray( 0, 64 ) ].join();
			if ( ref === null ) ref = sig; else if ( ref !== sig ) row.mismatch = true;
			await tick();

		}

		rows.push( row );
		log( `n=${n} sort=${sort ? 'on ' : 'off'} in-frustum=${frac * 100}% drawn=${row.drawn.wasm} ` + impls.map( i => `${i.name} ${row.ms[ i.name ].toFixed( 4 )}` ).join( '  ' ) + ( row.mismatch ? '  MISMATCH' : '' ) );

	}

	// the organ's other phases, one size
	const n = Number( q.get( 'extraN' ) || 100000 );
	log( `other phases at n=${n}, ms per call (median)` );
	const phases = {};

	for ( const impl of impls ) {

		use( impl );
		const T = impl.T;
		const b = build( impl, n, 0.5, true, 999 );
		const im = new T.InstancedMesh( new T.SphereGeometry( 0.6, 8, 6 ), new T.MeshBasicMaterial(), n );
		const m = new T.Matrix4();
		for ( let i = 0; i < n; i ++ ) { b.mesh.getMatrixAt( i, m ); im.setMatrixAt( i, m ); }
		im.updateMatrixWorld( true );
		const rc = new T.Raycaster( new T.Vector3( 0, 0, 0 ), new T.Vector3( 0.01, 0.02, - 1 ).normalize() );
		const hits = [];
		const set = ( k, fn, warm = 20, samples = 15 ) => { ( phases[ k ] || ( phases[ k ] = {} ) )[ impl.name ] = timeIt( fn, warm, samples ); };
		set( 'BatchedMesh.computeBoundingBox', () => b.mesh.computeBoundingBox() );
		set( 'BatchedMesh.computeBoundingSphere', () => b.mesh.computeBoundingSphere() );
		set( 'BatchedMesh.raycast (1 ray)', () => { hits.length = 0; b.mesh.raycast( rc, hits ); } );
		phases[ 'BatchedMesh.raycast (1 ray)' ][ impl.name + ' hits' ] = hits.length;
		set( 'InstancedMesh.computeBoundingBox', () => im.computeBoundingBox() );
		set( 'InstancedMesh.computeBoundingSphere', () => im.computeBoundingSphere() );
		set( 'InstancedMesh.raycast (1 ray)', () => { hits.length = 0; im.raycast( rc, hits ); } );
		phases[ 'InstancedMesh.raycast (1 ray)' ][ impl.name + ' hits' ] = hits.length;
		const t0 = performance.now();
		for ( let i = 0; i < n; i ++ ) b.mesh.setVisibleAt( i, ( i & 1 ) === 0 );
		for ( let i = 0; i < n; i ++ ) b.mesh.setVisibleAt( i, true );
		( phases[ `setVisibleAt x${2 * n}` ] || ( phases[ `setVisibleAt x${2 * n}` ] = {} ) )[ impl.name ] = performance.now() - t0;
		await tick();

	}

	for ( const k in phases ) log( `${k}: ` + Object.entries( phases[ k ] ).map( ( [ a, v ] ) => `${a} ${typeof v === 'number' ? v.toFixed( 4 ) : v}` ).join( '  ' ) );
	return { rows, phases, extraN: n };

}

// Many small BatchedMeshes alive at once: each one owns a WebAssembly.Memory and a kernel instance.
// How many can a page hold, what does construction cost, what does a frame over all of them cost?
export async function runMany( impls, log, stats, q ) {

	const count = Number( q.get( 'count' ) || 4000 ), per = Number( q.get( 'per' ) || 64 );
	const out = {};

	for ( const impl of impls ) {

		use( impl );
		const T = impl.T;
		const geo = new T.BoxGeometry( 1, 1, 1 ), material = new T.MeshBasicMaterial(), m = new T.Matrix4();
		const camera = new T.PerspectiveCamera( 60, 1.6, 1, 1000 ); camera.updateMatrixWorld( true );
		const keep = [];
		let error = null;
		const mem0 = performance.memory ? performance.memory.usedJSHeapSize : 0;
		const t0 = performance.now();

		try {

			for ( let k = 0; k < count; k ++ ) {

				const mesh = new T.BatchedMesh( per, 24, 36, material );
				const g = mesh.addGeometry( geo );
				for ( let i = 0; i < per; i ++ ) mesh.setMatrixAt( mesh.addInstance( g ), m.makeTranslation( i % 8 - 4, k % 9 - 4, - 20 - i ) );
				mesh.updateMatrixWorld( true );
				keep.push( mesh );

			}

		} catch ( e ) { error = String( e ); }

		const buildMs = performance.now() - t0;
		const renderer = {};
		const frame = () => { for ( let k = 0; k < keep.length; k ++ ) keep[ k ].onBeforeRender( renderer, null, camera, keep[ k ].geometry, material ); };
		for ( let k = 0; k < 20; k ++ ) frame();
		const ts = [];
		for ( let k = 0; k < 15; k ++ ) { const t = performance.now(); frame(); ts.push( performance.now() - t ); }
		ts.sort( ( a, b ) => a - b );
		out[ impl.name ] = { built: keep.length, error, buildMsPerMesh: buildMs / Math.max( 1, keep.length ), frameMs: ts[ 7 ], drawn: keep.reduce( ( a, x ) => a + x._multiDrawCount, 0 ), heapMB: performance.memory ? ( performance.memory.usedJSHeapSize - mem0 ) / 1e6 : null };
		log( `${count} meshes x ${per} instances, ${impl.name}: built ${keep.length}${error ? ' then ' + error : ''}, ${( buildMs / Math.max( 1, keep.length ) ).toFixed( 4 )} ms per mesh to build, ${ts[ 7 ].toFixed( 3 )} ms per frame over all, drawn ${out[ impl.name ].drawn}` );
		await tick();

	}

	return { many: out, count, per };

}
