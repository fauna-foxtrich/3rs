// Checks of the slab's organ interface that have no stock counterpart: growth, columns, the shared arena.
// run( THREE, slabModule ) -> { checks, failures: [ string ], info }. Used by slab-selftest.mjs (Node and Chrome).
export async function run( THREE, S, options = {} ) {

	const slab = S.slab, failures = [];
	let checks = 0;
	const ok = ( cond, what ) => { checks ++; if ( ! cond ) failures.push( what ); };
	const info = { growth: slab.growth, before: S.slabStats() };

	// off-frame organs are separate wasm modules, compiled only when first used
	if ( typeof slab.loadOrgan === 'function' && options.lazy !== false ) {

		const at0 = slab.loaded;
		const sc = new THREE.Scene(), g = new THREE.BufferGeometry(), m = new THREE.Mesh( g, new THREE.MeshBasicMaterial() );
		g.setAttribute( 'position', new THREE.BufferAttribute( new Float32Array( [ 0, 0, 0, 1, 0, 0, 0, 1, 0 ] ), 3 ) );
		sc.add( m ); m.position.z = - 5; sc.updateMatrixWorld();
		const cam = new THREE.PerspectiveCamera(); cam.updateMatrixWorld(); new THREE.Frustum().setFromProjectionMatrix( cam.projectionMatrix );
		ok( at0.length === 0 && slab.loaded.length === 0, 'building and updating a scene instantiates no organ module (loaded: ' + slab.loaded + ')' );
		const rc = new THREE.Raycaster( new THREE.Vector3( 0.2, 0.2, 5 ), new THREE.Vector3( 0, 0, - 1 ) );
		const hits = rc.intersectObject( m );
		ok( hits.length === 1 && hits[ 0 ].distance === 10, 'a raycast still hits' );
		info.loadedAfterRaycast = slab.loaded;
		new THREE.BoxGeometry( 1, 2, 3 ).computeBoundingSphere();
		info.loadedAfterGeometry = slab.loaded;
		ok( slab.loaded.every( n => [ 'anim', 'batched', 'geom', 'raycast' ].includes( n ) ) && new Set( slab.loaded ).size === slab.loaded.length, 'each organ module is instantiated at most once' );
		ok( S.slabStats().heapUsed >= 0x270000 && slab.kernel.seam_heap_base() === 0x270000, 'the heap starts above the module windows' );

	}

	// a column registered before most objects exist, one registered after
	const early = slab.addColumn( 'selftest_early', Float32Array, 3 );
	ok( slab.addColumn( 'selftest_early', Float32Array, 3 ) === early, 'addColumn twice returns the same column' );

	// objects across many blocks; keep views and matrices of the first ones and check them after growth
	const first = new THREE.Object3D();
	first.position.set( 1, 2, 3 );
	const heldPosition = first.position, heldWorld = first.matrixWorld, heldElements = first.matrixWorld.elements;
	const gen0 = slab.generation, bytes0 = slab.memory.buffer.byteLength;
	const N = 40000, objs = [];
	const root = new THREE.Object3D();

	for ( let i = 0; i < N; i ++ ) {

		const o = new THREE.Object3D();
		o.position.set( i, - i, 0.5 * i );
		early.array[ early.at( o[ S.kI ] ) + 1 ] = i + 0.25;
		root.add( o );
		objs.push( o );

	}

	const late = slab.addColumn( 'selftest_late', Uint16Array, 2 );
	for ( let i = 0; i < N; i += 7 ) late.array[ late.at( objs[ i ][ S.kI ] ) ] = i & 0xffff;

	// the arena: many blocks of many sizes, written through views fetched when used
	const blocks = [];
	let seed = 12345;
	const rnd = () => ( seed = ( Math.imul( seed, 1103515245 ) + 12345 ) >>> 0 ) / 4294967296;

	for ( let i = 0; i < 3000; i ++ ) {

		const bytes = 8 + Math.floor( rnd() * rnd() * 200000 );
		const ptr = slab.malloc( bytes );
		ok( ( ptr & 7 ) === 0, 'malloc alignment' );
		const U8 = slab.U8;
		let zero = true;
		for ( let k = 0; k < bytes; k += 997 ) if ( U8[ ptr + k ] !== 0 ) zero = false;
		if ( U8[ ptr + bytes - 1 ] !== 0 ) zero = false;
		ok( zero, 'malloc returns zeroed memory (block ' + i + ')' );
		U8[ ptr ] = i & 255; U8[ ptr + bytes - 1 ] = ( i * 7 ) & 255;
		blocks.push( { ptr, bytes, i } );
		if ( i % 3 === 2 ) { const b = blocks.splice( Math.floor( rnd() * blocks.length ), 1 )[ 0 ]; slab.free( b.ptr ); slab.free( b.ptr ); } // double free is harmless

	}

	const big = slab.malloc( 96 << 20 ); // one large block: forces growth by a lot
	slab.F32[ ( big >> 2 ) + ( 24 << 20 ) - 1 ] = 7.5;
	info.grewBytes = slab.memory.buffer.byteLength - bytes0;
	info.generations = slab.generation - gen0;
	if ( slab.growable ) ok( slab.memory.buffer.byteLength > bytes0 + ( 96 << 20 ), 'memory grew' );
	if ( slab.growth === 'grow' ) ok( slab.generation > gen0, 'generation counts growth' );

	{

		const U8 = slab.U8;
		let good = true, overlap = false;
		blocks.sort( ( a, b ) => a.ptr - b.ptr );
		for ( let k = 0; k < blocks.length; k ++ ) {

			const b = blocks[ k ];
			if ( b.bytes === 1 ? U8[ b.ptr ] !== ( ( b.i * 7 ) & 255 ) : ( U8[ b.ptr ] !== ( b.i & 255 ) || U8[ b.ptr + b.bytes - 1 ] !== ( ( b.i * 7 ) & 255 ) ) ) good = false;
			if ( k > 0 && blocks[ k - 1 ].ptr + blocks[ k - 1 ].bytes > b.ptr ) overlap = true;

		}

		ok( good, 'arena blocks keep their contents across growth' );
		ok( ! overlap, 'arena blocks do not overlap' );
		ok( slab.F32[ ( big >> 2 ) + ( 24 << 20 ) - 1 ] === 7.5, 'large block readable' );

	}

	// freed memory is reused for the same size
	const live0 = S.slabStats().heapUsed;
	for ( let i = 0; i < 1000; i ++ ) slab.free( slab.malloc( 100000 ) );
	ok( S.slabStats().heapUsed - live0 < 300000, 'malloc reuses freed blocks' );
	slab.free( big );
	ok( slab.malloc( 96 << 20 ) === big, 'a freed large block is handed out again' );

	// everything about the objects survived
	root.updateMatrixWorld();
	let cols = true, worlds = true;
	for ( let i = 0; i < N; i += 1 ) {

		const o = objs[ i ];
		if ( early.array[ early.at( o[ S.kI ] ) + 1 ] !== i + 0.25 ) cols = false;
		if ( i % 7 === 0 && late.array[ late.at( o[ S.kI ] ) ] !== ( i & 0xffff ) ) cols = false;
		if ( o.position.x !== i || S.worldOf( o ).elements[ 13 ] !== - i ) worlds = false;

	}

	ok( cols, 'column contents survive growth and later columns' );
	ok( worlds, 'positions and world matrices survive growth' );
	ok( heldPosition.x === 1 && heldPosition.z === 3, 'a position view held across growth still reads' );
	heldPosition.x = 10; first.updateMatrixWorld();
	ok( heldElements[ 12 ] === 10 && heldWorld === first.matrixWorld && Array.isArray( heldElements ), 'a matrixWorld held across growth is still live' );

	// Rust reads columns by id: the kernel's own view of slot addresses agrees with ours
	const xf = slab.column( 'xf' ), o = objs[ N - 1 ];
	ok( slab.F64[ xf.at( o[ S.kI ] ) + S.XF_WORLD + 12 ] === N - 1, 'column( "xf" ).at() addresses the world matrix the kernel wrote' );

	// crossings: one per subtree update, none when nothing moved
	let c0 = slab.crossings;
	root.updateMatrixWorld();
	ok( slab.crossings === c0, 'no crossing when nothing moved' );
	objs[ 5 ].position.x += 1; c0 = slab.crossings;
	root.updateMatrixWorld();
	ok( slab.crossings === c0 + 1, 'one crossing for a subtree update' );

	// mallocFor: freed when the owner is collected (only checked where gc() is exposed)
	if ( typeof globalThis.gc === 'function' ) {

		const liveBefore = S.slabStats().arenaLive;
		( () => { for ( let i = 0; i < 50; i ++ ) slab.mallocFor( {}, 1 << 20 ); } )();
		for ( let i = 0; i < 10 && S.slabStats().arenaLive > liveBefore; i ++ ) { globalThis.gc(); await new Promise( r => setTimeout( r, 50 ) ); }
		ok( S.slabStats().arenaLive === liveBefore, 'mallocFor blocks are freed when their owner is collected' );
		info.gcChecked = true;

	}

	// a block freed early must not be freed again, under its next holder, when its first owner is collected
	// (the mallocFor bug raycast found: the finalizer was never cancelled)
	if ( typeof globalThis.gc === 'function' ) {

		let second;
		const keepAlive = {};
		( () => {

			const firstOwner = {};
			const p = slab.mallocFor( firstOwner, 3000 );
			slab.free( p ); // early, as dispose() does
			second = slab.mallocFor( keepAlive, 3000 );
			ok( second === p, 'the freed address is handed to the next owner (test premise)' );
			slab.U8[ second ] = 99;

		} )();
		for ( let i = 0; i < 8; i ++ ) { globalThis.gc(); await new Promise( r => setTimeout( r, 30 ) ); }
		const third = slab.malloc( 3000 );
		ok( third !== second, 'collecting the first owner does not free the block of the second owner' );
		ok( slab.U8[ second ] === 99, 'the second owner still has its bytes' );
		slab.free( third ); slab.free( second );
		info.ownerReuseChecked = true;

	}

	// exhaustion is a typed error, or 0 from tryMalloc, and changes nothing
	{

		const before = S.slabStats();
		let err = null;
		try { slab.malloc( 5 * 2 ** 30 ); } catch ( e ) { err = e; }
		ok( err instanceof slab.OutOfMemory && err.code === '3RS_OOM' && err instanceof RangeError, 'malloc beyond the limit throws slab.OutOfMemory' );
		ok( slab.tryMalloc( 5 * 2 ** 30 ) === 0, 'tryMalloc beyond the limit returns 0' );
		const after = S.slabStats();
		ok( after.heapUsed === before.heapUsed && after.arenaLive === before.arenaLive, 'a failed malloc changes nothing' );
		const t = slab.tryMalloc( 100 );
		ok( t !== 0, 'tryMalloc returns an address otherwise' );
		slab.free( t );

	}

	// shrink gives the tail of a block back, the head keeps its address and contents
	{

		const p = slab.malloc( 1 << 20 ), U8 = slab.U8;
		for ( let k = 0; k < 5000; k ++ ) U8[ p + k ] = k & 255;
		const live0 = S.slabStats().arenaLive, used0 = S.slabStats().heapUsed;
		const given = slab.shrink( p, 5000 );
		ok( given > ( 1 << 20 ) - 6400 && S.slabStats().arenaLive === live0 - given, 'shrink gives back the tail (' + given + ' bytes of ' + ( 1 << 20 ) + ')' );
		ok( slab.shrink( p, 5000 ) === 0, 'shrinking to the same size frees nothing' );
		const got = [];
		let inside = 0, overlap = false;
		for ( const size of [ 400000, 200000, 100000, 50000, 20000, 9000, 4000 ] ) {

			const q = slab.malloc( size );
			got.push( q );
			if ( q > p && q < p + ( 1 << 20 ) ) inside ++;
			if ( q < p + 5000 && q + size > p ) overlap = true;
			slab.U8.fill( 255, q, q + size );

		}

		ok( inside >= 3, 'the freed tail is reused (' + inside + ' of 7 blocks landed in it)' );
		ok( ! overlap, 'nothing lands on the kept head' );
		ok( S.slabStats().heapUsed - used0 < 300000, 'reuse of the tail did not grow the heap' );
		let intact = true;
		for ( let k = 0; k < 5000; k ++ ) if ( slab.U8[ p + k ] !== ( k & 255 ) ) intact = false;
		ok( intact, 'the kept head still has its bytes' );
		for ( const q of got ) slab.free( q );
		slab.free( p );

	}

	// mallocRaw skips the zero fill; a block freed off the top of the heap serves any later size, zeroed
	{

		const p = slab.malloc( 70000 );
		slab.U8.fill( 7, p, p + 70000 );
		slab.free( p );
		const q = slab.mallocRaw( 70000 );
		ok( q === p ? slab.U8[ q + 69999 ] === 7 : true, 'mallocRaw leaves a reused block as it was' );
		slab.free( q );
		const z = slab.malloc( 70000 );
		ok( slab.U8[ z ] === 0 && slab.U8[ z + 69999 ] === 0, 'malloc zeroes a reused block' );
		slab.free( z );

		const used = S.slabStats().heapUsed;
		const top = slab.malloc( 123456 );
		if ( top === used ) { // it came off the top of the heap

			slab.U8.fill( 9, top, top + 123456 );
			slab.free( top );
			ok( S.slabStats().heapUsed === used, 'a block freed at the top of the heap lowers the top' );
			const a = slab.alloc( 4096 );
			let zero = true;
			for ( let k = 0; k < 4096; k ++ ) if ( slab.U8[ a + k ] !== 0 ) zero = false;
			ok( a === used && zero, 'memory taken again from the top is zero' );

		}

	}

	// every host math import links, is provided, and is the host's own function; same for the exact helpers
	{

		const host = [ Math.sin, Math.cos, Math.tan, Math.asin, Math.acos, Math.atan, Math.atan2, Math.pow, Math.exp, Math.log, Math.log2, Math.log10, Math.sinh, Math.cosh, Math.tanh, Math.cbrt, Math.hypot, Math.expm1, Math.log1p ];
		const xs = [ 0.3, - 0.7, 1e-9, 0.999999, 2.5, 1234.5678, - 0, NaN ];
		let bad = [];

		for ( let w = 0; w < host.length; w ++ ) for ( const x of xs ) for ( const y of [ 0.5, - 3 ] ) {

			const two = host[ w ].length === 2;
			const want = two ? host[ w ]( x, y ) : host[ w ]( x ), got = slab.kernel.seam_host_call( w, x, y );
			if ( ! Object.is( want, got ) && ! bad.includes( host[ w ].name ) ) bad.push( host[ w ].name );

		}

		ok( bad.length === 0, 'host imports callable and equal to Math.* (' + ( bad.join( ', ' ) || 'all 19' ) + ')' );
		ok( Number.isNaN( slab.kernel.seam_host_call( 19, 1, 1 ) ), 'no twentieth host import' );
		const exact = [ Math.sqrt, x => Math.fround( Math.sqrt( Math.fround( x ) ) ), Math.floor, Math.ceil, Math.trunc, Math.abs ];
		bad = [];
		for ( let w = 0; w < exact.length; w ++ ) for ( const x of [ 2, 0.1, 1e300, 5e-324, - 2.5, 2.5, - 0, 0.49999999999999994, 4503599627370497, NaN, Infinity ] ) if ( ! Object.is( exact[ w ]( x ), slab.kernel.seam_exact_call( w, x ) ) ) bad.push( w + ':' + x );
		ok( bad.length === 0, 'crate::exact equals Math.sqrt / fround(sqrt) / floor / ceil / trunc / abs (' + ( bad.join( ' ' ) || 'all' ) + ')' );

	}

	// what organs ask of a node: handed out? / needs a world update; and reads that do not hand out
	{

		const root = new THREE.Object3D(), kid = new THREE.Object3D(); root.add( kid );
		ok( S.isHandedOut( kid ) === 0, 'a fresh node is not handed out' );
		kid.position.set( 1, 2, 3 ); root.updateMatrixWorld();
		const box = new THREE.Box3().setFromObject( kid ); const sp = new THREE.Sprite(); root.add( sp ); new THREE.Frustum().intersectsSprite( sp ); kid.toJSON(); new THREE.LOD().update( root.add( new THREE.PerspectiveCamera() ).children[ 2 ] );
		ok( S.worldOf( kid ).elements[ 13 ] === 2 && S.localOf( kid ).elements[ 14 ] === 3 && box.isEmpty(), 'worldOf / localOf read the slab' );
		ok( S.isHandedOut( kid ) === 0 && S.isHandedOut( root ) === 0 && S.isHandedOut( sp ) === 0 && S.isHandedOut( root.children[ 2 ] ) === 0, 'worldOf, Box3.setFromObject, Frustum, toJSON, LOD.update do not hand out' );
		kid.matrixWorld;
		ok( S.isHandedOut( kid ) === S.HANDED_WORLD, 'matrixWorld hands out the world matrix' );
		kid.matrix;
		ok( S.isHandedOut( kid ) === ( S.HANDED_WORLD | S.HANDED_LOCAL ), 'matrix hands out the local matrix' );
		kid.matrixWorldAutoUpdate = false; root.updateMatrixWorld();
		ok( kid.matrixWorldNeedsUpdate === false, 'flag is clear after a pass' );
		S.needsWorldUpdate( kid );
		ok( kid.matrixWorldNeedsUpdate === true, 'needsWorldUpdate sets matrixWorldNeedsUpdate' );
		ok( S.MEM_F64 === slab.F64 && S.MEM_U8 === slab.U8 && S.MEM_U32 === slab.U32 && S.MEM_F32 === slab.F32 && S.MEM_I32 === slab.I32 && S.MEM_U16 === slab.U16 && S.MEM_I16 === slab.I16 && S.MEM_I8 === slab.I8, 'MEM_* are the current typed arrays' );
		const before = S.MEM_F64, big = slab.malloc( 3e7 );
		ok( S.MEM_F64 === slab.F64 && S.MEM_F64.length >= before.length, 'MEM_* follow a growth' );
		slab.free( big );

	}

	// the shared order: what Object3D.traverse() visits, per-root invalidation
	{

		let seed = 12345;
		const rnd = () => ( seed = ( seed * 1103515245 + 12345 ) & 0x7fffffff ) / 0x7fffffff;
		const make = ( n ) => {

			const all = [ new THREE.Scene() ];

			for ( let i = 1; i < n; i ++ ) {

				const r = rnd();
				const o = r < 0.1 ? new THREE.PerspectiveCamera() : r < 0.2 ? new THREE.Mesh() : new THREE.Object3D();
				if ( r > 0.9 ) o.pivot = new THREE.Vector3( 1, 2, 3 );
				if ( r > 0.8 && r < 0.85 ) o.matrix = new THREE.Matrix4();
				o.position.set( rnd(), rnd(), rnd() ); o.rotation.set( rnd(), rnd(), rnd() ); o.scale.set( 0.5 + rnd(), 0.5 + rnd(), 0.5 + rnd() );
				all[ Math.floor( rnd() * all.length ) ].add( o );
				all.push( o );

			}

			return all;

		};
		const matches = ( root ) => {

			const c = S.orderOf( root ), U32 = slab.U32, exp = [], pos = new Map();
			const visit = ( o, pp ) => { const k = exp.length; pos.set( o, k ); exp.push( [ o, pp, 0 ] ); for ( const ch of o.children ) visit( ch, k ); exp[ k ][ 2 ] = exp.length; };
			visit( root, 0 );
			if ( c.count !== exp.length || c.objs.length !== exp.length || c.partial !== false ) return false;
			for ( let k = 0; k < exp.length; k ++ ) if ( c.objs[ k ] !== exp[ k ][ 0 ] || U32[ c.ptr / 4 + 3 * k ] !== exp[ k ][ 0 ][ S.kI ] || U32[ c.ptr / 4 + 3 * k + 1 ] !== exp[ k ][ 2 ] || U32[ c.ptr / 4 + 3 * k + 2 ] !== exp[ k ][ 1 ] ) return false;
			return true;

		};

		const A = make( 400 ), B = make( 300 );
		A[ 0 ].updateMatrixWorld(); B[ 0 ].updateMatrixWorld();
		ok( matches( A[ 0 ] ) && matches( B[ 0 ] ), 'orderOf is the traversal order, JS-driven subtrees included' );
		const sa = S.orderOf( A[ 0 ] ).stamp, sb = S.orderOf( B[ 0 ] ).stamp, sub = A[ 0 ].children[ 0 ], ss = S.orderOf( sub ).stamp;
		ok( S.orderOf( A[ 0 ] ).stamp === sa && S.orderOf( A[ 0 ] ) === A[ 0 ][ S.kOrder ], 'orderOf is cached, and is the block the matrix update uses' );
		const other = A[ 0 ].children[ A[ 0 ].children.length - 1 ], extra = new THREE.Object3D();
		other.add( extra );
		ok( S.orderOf( B[ 0 ] ).stamp === sb, 'adding to one tree leaves the order of another alone' );
		ok( other === sub || S.orderOf( sub ).stamp === ss, 'and the order of a subtree it is not in' );
		ok( S.orderOf( A[ 0 ] ).stamp !== sa && matches( A[ 0 ] ), 'and rebuilds the order of its own root' );
		const sa2 = S.orderOf( A[ 0 ] ).stamp;
		other.remove( extra );
		ok( S.orderOf( A[ 0 ] ).stamp !== sa2 && matches( A[ 0 ] ) && S.orderOf( B[ 0 ] ).stamp === sb, 'remove: same' );
		const sa3 = S.orderOf( A[ 0 ] ).stamp;
		A[ 399 ].pivot = A[ 399 ].pivot === null ? new THREE.Vector3() : null;
		ok( S.orderOf( A[ 0 ] ).stamp !== sa3 && S.orderOf( B[ 0 ] ).stamp === sb, 'pivot: same' );
		B[ 299 ].matrixWorld = new THREE.Matrix4();
		ok( S.orderOf( B[ 0 ] ).stamp !== sb && matches( B[ 0 ] ), 'replaced matrix: its root is rebuilt' );

		// moving a subtree between roots, then updating both: worlds as stock computes them
		B[ 0 ].add( sub ); extra.position.set( 5, 6, 7 ); sub.add( extra );
		A[ 0 ].updateMatrixWorld(); B[ 0 ].updateMatrixWorld();
		const ref = new THREE.Matrix4().multiplyMatrices( S.worldOf( sub ), new THREE.Matrix4().compose( extra.position, extra.quaternion, extra.scale ) );
		ok( matches( A[ 0 ] ) && matches( B[ 0 ] ) && sub.pivot === null && sub.isCamera !== true && ref.equals( S.worldOf( extra ) ) || sub.pivot !== null || sub.isCamera === true, 'reparenting between roots' );

		// deeper than the walk-up looks: everything is rebuilt instead
		let tip = new THREE.Object3D(); const deep = tip;
		for ( let i = 0; i < 100; i ++ ) { const n = new THREE.Object3D(); tip.add( n ); tip = n; }
		deep.updateMatrixWorld(); const sd = S.orderOf( deep ).stamp, leaf = new THREE.Object3D(); leaf.position.x = 3;
		tip.add( leaf ); deep.position.x = 1; deep.updateMatrixWorld();
		ok( S.orderOf( deep ).stamp !== sd && S.orderOf( deep ).count === 102 && S.worldOf( leaf ).elements[ 12 ] === 4, 'a change 100 levels down reaches its root' );

		// an object born with the organ off is not in the order
		const saved = globalThis.__3RS; globalThis.__3RS = { off: true };
		const stockObj = new THREE.Object3D(); globalThis.__3RS = saved;
		if ( stockObj[ S.kI ] === undefined ) {

			const r2 = new THREE.Object3D(), k2 = new THREE.Object3D(); r2.add( k2 ); r2.add( stockObj ); stockObj.add( new THREE.Object3D() );
			ok( S.orderOf( r2 ).partial === true && S.orderOf( r2 ).count === 2 && S.orderOf( stockObj ) === null, 'a stock object makes the order partial' );

		}

		// Raycaster.setFromCamera reads the camera without handing its matrix out
		{

			const pc = new THREE.PerspectiveCamera(), oc = new THREE.OrthographicCamera(), rc = new THREE.Raycaster();
			pc.position.set( 1, 2, 3 ); pc.rotation.y = 0.4; oc.position.set( - 1, 0, 2 ); pc.updateMatrixWorld(); oc.updateMatrixWorld();
			rc.setFromCamera( new THREE.Vector2( 0.3, - 0.2 ), pc );
			const d = new THREE.Vector3( 0.3, - 0.2, 0.5 ).unproject( pc ).sub( new THREE.Vector3().setFromMatrixPosition( S.worldOf( pc ) ) ).normalize();
			const before = S.isHandedOut( pc ) | S.isHandedOut( oc ) << 2; // unproject above handed pc's out: only oc counts below
			ok( Object.is( rc.ray.direction.x, d.x ) && Object.is( rc.ray.direction.y, d.y ) && Object.is( rc.ray.direction.z, d.z ), 'setFromCamera (perspective) equals unproject' );
			rc.setFromCamera( new THREE.Vector2( 0.3, - 0.2 ), oc );
			ok( S.isHandedOut( oc ) === 0 && ( before >> 2 ) === 0, 'setFromCamera does not hand out the camera matrix' );
			const o2 = new THREE.Vector3( 0.3, - 0.2, oc.projectionMatrix.elements[ 14 ] ).unproject( oc );
			ok( Object.is( rc.ray.origin.x, o2.x ) && Object.is( rc.ray.origin.y, o2.y ) && Object.is( rc.ray.origin.z, o2.z ), 'setFromCamera (orthographic) equals unproject' );
			const pc2 = new THREE.PerspectiveCamera(); pc2.updateMatrixWorld(); rc.setFromCamera( new THREE.Vector2(), pc2 );
			ok( S.isHandedOut( pc2 ) === 0, 'nor the perspective camera' );

		}

		// world-space bounding spheres
		A[ 0 ].add( sub ); // back under A, so that one update reaches all of A
		const sph = new THREE.Sphere(), F = () => slab.F64;
		let good = true, same = true;
		ok( S.worldSphereOf( A[ 5 ] ) === - 1 || slab.column( 'sphere' ) !== undefined, 'no sphere before one is set' );

		for ( let i = 1; i < 400; i ++ ) S.setLocalSphere( A[ i ], rnd() - 0.5, rnd(), rnd() * 3, rnd() * 10 );
		A[ 0 ].updateMatrixWorld();
		const check = () => {

			for ( let i = 1; i < 400; i ++ ) {

				const o = A[ i ], q = slab.column( 'sphere' ).at( o[ S.kI ] ), p = S.worldSphereOf( o );
				sph.center.set( F()[ q ], F()[ q + 1 ], F()[ q + 2 ] ); sph.radius = F()[ q + 3 ];
				sph.applyMatrix4( S.worldOf( o ) );
				if ( o[ S.kForeign ] !== false ) { if ( p !== - 1 ) good = false; continue; }
				if ( p !== q + 4 || ! Object.is( F()[ p ], sph.center.x ) || ! Object.is( F()[ p + 1 ], sph.center.y ) || ! Object.is( F()[ p + 2 ], sph.center.z ) || ! Object.is( F()[ p + 3 ], sph.radius ) ) good = false;

			}

		};
		check();
		ok( good, 'world spheres equal Sphere.applyMatrix4( matrixWorld ) bit for bit' );
		const U = () => slab.U32, st = ( o ) => U()[ 2 * slab.column( 'sphere' ).at( o[ S.kI ] ) + 16 ];
		const stamps = A.slice( 1 ).map( st );
		A[ 0 ].updateMatrixWorld(); check();
		for ( let i = 1; i < 400; i ++ ) if ( st( A[ i ] ) !== stamps[ i - 1 ] ) same = false;
		ok( good && same, 'nothing moved: no sphere is recomputed' );
		const mover = A[ 0 ].children[ 0 ]; mover.position.x += 2; mover.scale.y *= 3;
		for ( let i = 1; i < 400; i += 7 ) { A[ i ].rotation.x += 0.3; if ( i % 14 === 1 ) A[ i ].matrixWorldAutoUpdate = false; A[ i ].matrixWorld.elements[ 3 ] = 0.01 * ( i % 3 ); } // a hand write: kept (projective) where the world matrix is not auto-updated
		A[ 0 ].updateMatrixWorld(); check();
		let moved = 0; for ( let i = 1; i < 400; i ++ ) if ( st( A[ i ] ) !== stamps[ i - 1 ] ) moved ++;
		ok( good && moved > 50 && moved < 399, 'moved objects get new spheres, the others keep theirs (' + moved + ' of 399)' );
		S.setLocalSphere( A[ 9 ], 1, 2, 3, 4 ); check();
		ok( good, 'a new local sphere is picked up' );
		S.clearLocalSphere( A[ 9 ] );
		ok( S.worldSphereOf( A[ 9 ] ) === - 1 && S.worldSphereOf( new THREE.Object3D() ) === - 1, 'cleared / never set: none' );

	}

	// scratch: one reusable workspace
	{

		const a = slab.scratch( 1000 ), b = slab.scratch( 500 );
		ok( a !== 0 && a === b, 'scratch reuses its block' );
		const c = slab.scratch( 5e6 ), d = slab.scratch( 100 ), used = S.slabStats().heapUsed;
		ok( c === d, 'scratch keeps the larger block' );
		slab.scratch( 4e6 ); slab.scratch( 5e6 );
		ok( S.slabStats().heapUsed === used, 'scratch does not allocate again for smaller requests' );

	}

	// addresses above 2^31: slots, columns, arena blocks and the traversal order all live up there
	if ( options.high === true && slab.growable ) {

		const pad = 2 ** 31 + 2 ** 26 - S.slabStats().heapUsed;
		if ( pad > 0 ) { let left = pad; while ( left > 0 ) { const n = Math.min( left, 2 ** 30 ); slab.alloc( n ); left -= n; } } // untouched pages: address space only
		const base = S.slabStats().heapUsed;
		ok( base > 2 ** 31, 'heap is past 2 GiB (' + ( base / 2 ** 30 ).toFixed( 2 ) + ' GiB)' );
		const hi = new THREE.Object3D(), kids = [];
		const colHigh = slab.addColumn( 'selftest_high', Float64Array, 2 );
		for ( let i = 0; i < 9000; i ++ ) { const o = new THREE.Object3D(); o.position.set( i, 2 * i, 3 ); hi.add( o ); kids.push( o ); }
		const last = kids[ kids.length - 1 ];
		ok( last[ S.kF ] > 2 ** 31 && colHigh.ptr( last[ S.kI ] ) > 2 ** 31, 'new slots and columns are above 2 GiB' );
		hi.position.set( 100, 0, 0 );
		hi.updateMatrixWorld();
		let good = true;
		for ( let i = 0; i < kids.length; i ++ ) { const e = kids[ i ].matrixWorld.elements; if ( e[ 12 ] !== 100 + i || e[ 13 ] !== 2 * i ) good = false; }
		ok( good, 'update of a tree whose slots are above 2 GiB' );
		kids[ 7 ].position.x = - 5; kids[ 7 ].matrixWorld.elements[ 13 ] = 12345; // a hand-write that stock would overwrite
		hi.updateMatrixWorld();
		ok( kids[ 7 ].matrixWorld.elements[ 12 ] === 95 && kids[ 7 ].matrixWorld.elements[ 13 ] === 14, 'dirty tracking and mirrors above 2 GiB' );
		kids[ 9 ].matrixAutoUpdate = false; kids[ 9 ].matrix.elements[ 12 ] = 77; kids[ 9 ].matrixWorldNeedsUpdate = true; kids[ 9 ].updateWorldMatrix( true, false );
		ok( kids[ 9 ].matrixWorld.elements[ 12 ] === 177, 'single-node update above 2 GiB' );
		colHigh.array[ colHigh.at( last[ S.kI ] ) + 1 ] = 2.5;
		ok( slab.F64[ colHigh.ptr( last[ S.kI ] ) / 8 + 1 ] === 2.5, 'column index and address agree above 2 GiB' );
		const low = [];
		let q = slab.malloc( 100000 );
		while ( q < 2 ** 31 && low.length < 100000 ) { low.push( q ); q = slab.malloc( 100000 ); } // use up what is free lower down
		for ( const b of low ) slab.free( b );
		const r = slab.mallocFor( {}, 64 ), above = slab.malloc( 3e6 ); // so that q is not the top of the heap
		ok( q > 2 ** 31, 'arena block above 2 GiB' );
		slab.U32[ q / 4 + 3 ] = 0xdeadbeef;
		ok( slab.U32[ q / 4 + 3 ] === 0xdeadbeef && slab.shrink( q, 100 ) > 0, 'read, write and shrink above 2 GiB' );
		slab.free( q ); slab.free( r );
		ok( slab.malloc( 100 ) === q, 'free and reuse above 2 GiB' );
		const top = S.slabStats().heapUsed, big = slab.malloc( 2 ** 28 ); slab.U8.fill( 7, big, big + 5000 );
		ok( slab.shrink( big, 1000 ) > 2 ** 27 && S.slabStats().heapUsed - top < 2000, 'the tail of the last block goes back to the heap' );
		const after = slab.malloc( 2 ** 27 );
		ok( after - top < 2000 && slab.U8.subarray( after, after + 5000 ).every( x => x === 0 ), 'and serves another size, zeroed' );
		slab.free( after ); slab.free( big ); slab.free( above );
		info.high = ( S.slabStats().heapUsed / 2 ** 30 ).toFixed( 2 ) + ' GiB';

	}

	info.after = S.slabStats();
	return { checks, failures, info };

}
