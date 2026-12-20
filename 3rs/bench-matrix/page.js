// runs inside Chrome; tree chosen by ?root=<key served by run.mjs> and config by ?cfg={json for globalThis.__3RS}
const qs = new URLSearchParams( location.search );
const task = qs.get( 'task' );
globalThis.__3RS = JSON.parse( qs.get( 'cfg' ) || '{}' );
const THREE = await import( '/' + qs.get( 'root' ) + '/src/Three.Core.js' );
const slab = await import( '/' + qs.get( 'root' ) + '/src/wasm/slab.js' ).catch( () => null ); // absent in stock
const { Object3D, PerspectiveCamera, Vector3, Matrix4, Quaternion } = THREE;

function rng( seed ) { // mulberry32

	return () => {

		seed |= 0; seed = seed + 0x6D2B79F5 | 0;
		let t = Math.imul( seed ^ seed >>> 15, 1 | seed );
		t = t + Math.imul( t ^ t >>> 7, 61 | t ) ^ t;
		return ( ( t ^ t >>> 14 ) >>> 0 ) / 4294967296;

	};

}

const sleep = ms => new Promise( r => setTimeout( r, ms ) );
const median = a => { const s = Float64Array.from( a ).sort(); return s[ s.length >> 1 ]; };
function b64( f64 ) { const u = new Uint8Array( f64.buffer ); let s = ''; for ( let i = 0; i < u.length; i += 0x8000 ) s += String.fromCharCode.apply( null, u.subarray( i, i + 0x8000 ) ); return btoa( s ); }

// ---------------------------------------------------------------------------------------------
// exactness: seeded random tree, 10k nodes, a mix of everything the interface allows

function snapshot( nodes ) {

	const out = new Float64Array( nodes.length * 32 );
	for ( let i = 0; i < nodes.length; i ++ ) { out.set( nodes[ i ].matrix.elements, i * 32 ); out.set( nodes[ i ].matrixWorld.elements, i * 32 + 16 ); }
	return b64( out );

}

function randomize( o, r ) {

	o.position.set( r() * 200 - 100, r() * 200 - 100, r() * 200 - 100 );
	o.rotation.set( r() * 7 - 3.5, r() * 7 - 3.5, r() * 7 - 3.5 );
	o.scale.set( 0.5 + r(), 0.5 + r(), r() < 0.05 ? - 1 - r() : 0.5 + r() );

}

function exactness( plain ) {

	const r = rng( 0x3A5 );
	const N = 10000;
	const nodes = [];
	const scene = new Object3D();
	nodes.push( scene );

	for ( let i = 1; i < N; i ++ ) {

		const o = ( ! plain && r() < 0.01 ) ? new PerspectiveCamera() : new Object3D(); // cameras override updateMatrixWorld
		randomize( o, r );
		const pick = r();
		// mostly shallow-ish random attachment, with some long chains
		const parent = pick < 0.3 ? nodes[ i - 1 ] : nodes[ Math.floor( r() * i ) ];
		parent.add( o );
		if ( ! plain ) {

			const k = r();
			if ( k < 0.02 ) { o.matrixAutoUpdate = false; o.matrix.makeRotationY( r() ).setPosition( r(), r(), r() ); }
			else if ( k < 0.03 ) { o.matrixWorldAutoUpdate = false; o.matrixWorld.makeTranslation( r(), r(), r() ); }
			else if ( k < 0.04 ) { o.pivot = new Vector3( r(), r(), r() ); }

		}

		nodes.push( o );

	}

	const snaps = [];
	scene.updateMatrixWorld();
	snaps.push( snapshot( nodes ) );

	for ( let frame = 0; frame < 5; frame ++ ) {

		for ( let i = 0; i < N; i ++ ) {

			if ( r() < 0.1 ) {

				const o = nodes[ i ];
				randomize( o, r );
				if ( ! plain && ! o.matrixAutoUpdate && r() < 0.5 ) { o.matrix.makeRotationX( r() ); if ( r() < 0.5 ) o.matrixWorldNeedsUpdate = true; }
				if ( ! plain && ! o.matrixWorldAutoUpdate ) o.matrixWorld.makeTranslation( r(), r(), r() );

			}

		}

		if ( ! plain && frame === 2 ) { // reparent a batch, toggle flags, detach a subtree

			for ( let j = 0; j < 200; j ++ ) {

				const a = nodes[ 1 + Math.floor( r() * ( N - 1 ) ) ], b = nodes[ Math.floor( r() * N ) ];
				let p = b, cyc = false; while ( p ) { if ( p === a ) { cyc = true; break; } p = p.parent; }
				if ( ! cyc ) b.add( a );

			}

			for ( let j = 0; j < 100; j ++ ) { const o = nodes[ Math.floor( r() * N ) ]; o.matrixAutoUpdate = ! o.matrixAutoUpdate; }

		}

		if ( ! plain && frame === 3 ) nodes[ 1 + Math.floor( r() * 50 ) ].updateMatrixWorld( true ); // mid-tree call
		scene.updateMatrixWorld( frame === 4 );
		snaps.push( snapshot( nodes ) );

	}

	return snaps;

}

// ---------------------------------------------------------------------------------------------
// speed

function buildFlat( n ) {

	const r = rng( 7 ); const rootO = new Object3D(); const nodes = [];
	for ( let i = 0; i < n; i ++ ) { const o = new Object3D(); randomize( o, r ); rootO.add( o ); nodes.push( o ); }
	return { root: rootO, nodes };

}

function buildDeep( n, depth ) {

	const r = rng( 7 ); const rootO = new Object3D(); const nodes = [];
	for ( let i = 0; i < n; i += depth ) {

		let p = rootO;
		for ( let d = 0; d < depth && i + d < n; d ++ ) { const o = new Object3D(); randomize( o, r ); p.add( o ); nodes.push( o ); p = o; }

	}

	return { root: rootO, nodes };

}

// exposed: every node's matrixWorld is read through the public getter each frame, as the stock renderer does
function timeUpdate( tree, movedPct, warm, samples, exposed = false ) {

	const { root: rootO, nodes } = tree;
	const step = movedPct === 0 ? 0 : Math.round( 100 / movedPct );
	const times = [];
	let sink = 0;
	for ( let f = 0; f < warm + samples; f ++ ) {

		if ( step > 0 ) for ( let i = f % step; i < nodes.length; i += step ) nodes[ i ].position.x += 0.01;
		if ( exposed ) for ( let i = 0; i < nodes.length; i ++ ) sink += nodes[ i ].matrixWorld.elements[ 12 ];
		const t0 = performance.now();
		rootO.updateMatrixWorld();
		const t1 = performance.now();
		if ( f >= warm ) times.push( t1 - t0 );

	}

	return median( times );

}

async function speed() {

	const res = { crossOriginIsolated, tree: {} };
	const configs = [ [ 'flat10k', () => buildFlat( 10000 ) ], [ 'flat100k', () => buildFlat( 100000 ) ], [ 'deep100k_d20', () => buildDeep( 100000, 20 ) ] ];

	for ( const [ name, make ] of configs ) {

		const t0 = performance.now();
		let tree = make();
		const tBuild = performance.now() - t0;
		const row = { build_ms: tBuild };
		const n = tree.nodes.length;
		const big = n > 20000;
		tree.root.updateMatrixWorld();
		const c0 = slab && slab.slab ? slab.slab.crossings : 0;
		for ( const pct of [ 100, 10, 0 ] ) row[ 'moved' + pct ] = timeUpdate( tree, pct, big ? 30 : 200, big ? 101 : 401 );
		if ( slab && slab.slab ) row.crossingsPerUpdate = ( slab.slab.crossings - c0 ) / ( 3 * ( big ? 131 : 601 ) );
		if ( big ) for ( const pct of [ 100, 10, 0 ] ) row[ 'exposed_moved' + pct ] = timeUpdate( tree, pct, 30, 101, true );

		// frame right after a topology change (order cache rebuild): add+remove one node, then update
		{

			const extra = new Object3D(); const times = [];
			for ( let f = 0; f < 31; f ++ ) {

				if ( f & 1 ) tree.root.remove( extra ); else tree.root.add( extra );
				const a = performance.now(); tree.root.updateMatrixWorld(); times.push( performance.now() - a );

			}

			row.afterTopologyChange = median( times );

		}

		res.tree[ name ] = row;
		tree = null;
		await sleep( 50 );

	}

	// ---- ordinary user code over 100k objects ----
	{

		const { root: rootO, nodes } = buildFlat( 100000 );
		rootO.updateMatrixWorld();
		const u = {};
		const run = ( fn, reps = 201, warm = 50 ) => { const t = []; for ( let i = 0; i < warm + reps; i ++ ) { const a = performance.now(); fn(); const b = performance.now(); if ( i >= warm ) t.push( b - a ); } return median( t ); };
		let sink = 0;
		u.positionXIncr = run( () => { for ( let i = 0; i < nodes.length; i ++ ) nodes[ i ].position.x += 1; } );
		u.matrixWorldRead12 = run( () => { let s = 0; for ( let i = 0; i < nodes.length; i ++ ) s += nodes[ i ].matrixWorld.elements[ 12 ]; sink += s; } );
		u.both = run( () => { let s = 0; for ( let i = 0; i < nodes.length; i ++ ) { const o = nodes[ i ]; o.position.x += 1; s += o.matrixWorld.elements[ 12 ]; } sink += s; } );
		const dir = new Vector3( 0.1, 0.2, 0.3 );
		u.positionAddScaledVector = run( () => { for ( let i = 0; i < nodes.length; i ++ ) nodes[ i ].position.addScaledVector( dir, 0.1 ); } );
		u.rotationYIncr = run( () => { for ( let i = 0; i < nodes.length; i ++ ) nodes[ i ].rotation.y += 0.01; }, 51, 10 );
		u.quaternionMultiply = run( () => { const q = new Quaternion( 0, 0.01, 0, 1 ).normalize(); for ( let i = 0; i < nodes.length; i ++ ) nodes[ i ].quaternion.multiply( q ); }, 51, 10 );
		const tmp = new Vector3();
		u.getWorldPosition = run( () => { for ( let i = 0; i < nodes.length; i += 10 ) nodes[ i ].getWorldPosition( tmp ); }, 51, 10 ); // 10k calls
		u.flagsReadWrite = run( () => { let c = 0; for ( let i = 0; i < nodes.length; i ++ ) { const o = nodes[ i ]; if ( o.matrixAutoUpdate ) c ++; o.matrixWorldNeedsUpdate = true; } sink += c; } );
		u.leafUpdateMatrixWorld = run( () => { for ( let i = 0; i < nodes.length; i += 10 ) nodes[ i ].updateMatrixWorld(); }, 51, 10 ); // 10k leaf calls
		// plain (non-Object3D) vector math, measured last: has the shared Vector3 code gone polymorphic?
		const pv = []; for ( let i = 0; i < 100000; i ++ ) pv.push( new Vector3( i, 1, 2 ) );
		u.plainVector3AddScaled = run( () => { for ( let i = 0; i < pv.length; i ++ ) pv[ i ].addScaledVector( dir, 0.1 ); } );
		const pm = []; for ( let i = 0; i < 20000; i ++ ) pm.push( new Matrix4().makeRotationY( i ) );
		const mt = new Matrix4();
		u.plainMatrix4Multiply = run( () => { for ( let i = 1; i < pm.length; i ++ ) mt.multiplyMatrices( pm[ i - 1 ], pm[ i ] ); } );
		u.newMatrix4 = run( () => { let s = 0; for ( let i = 0; i < 100000; i ++ ) s += new Matrix4().elements[ 0 ]; sink += s; } );
		u.matrix4Clone = run( () => { let s = 0; for ( let i = 0; i < 20000; i ++ ) s += pm[ i ].clone().elements[ 5 ]; sink += s; } );
		const pv2 = new Vector3();
		u.plainVec3ApplyMatrix4 = run( () => { for ( let i = 0; i < pm.length; i ++ ) pv2.set( 1, 2, 3 ).applyMatrix4( pm[ i ] ); sink += pv2.x; } );
		u.slabMatrixMultiply = run( () => { for ( let i = 1; i < 20000; i ++ ) mt.multiplyMatrices( nodes[ i - 1 ].matrixWorld, nodes[ i ].matrix ); } );
		u.sink = sink;
		res.user = u;

	}

	await sleep( 50 );

	// ---- construction ----
	{

		const t = [];
		for ( let rep = 0; rep < 7; rep ++ ) {

			const a = performance.now();
			const keep = new Array( 100000 );
			for ( let i = 0; i < 100000; i ++ ) keep[ i ] = new Object3D();
			t.push( performance.now() - a );
			await sleep( 30 );

		}

		res.construct100k = median( t );

	}

	res.resizableWasmBuffer = typeof WebAssembly.Memory.prototype.toResizableBuffer === 'function';
	if ( slab && slab.slabStats ) res.slabStats = slab.slabStats();
	return res;

}

try {

	window.__result = task === 'exact' ? exactness( false ) : task === 'exactplain' ? exactness( true ) : await speed();

} catch ( e ) {

	window.__result = { error: String( e && e.stack || e ) };

}
