// Checks of the slab's organ interface that have no stock counterpart: growth, columns, the shared arena.
// run( THREE, slabModule ) -> { checks, failures: [ string ], info }. Used by slab-selftest.mjs (Node and Chrome).
export async function run( THREE, S ) {

	const slab = S.slab, failures = [];
	let checks = 0;
	const ok = ( cond, what ) => { checks ++; if ( ! cond ) failures.push( what ); };
	const info = { growth: slab.growth, before: S.slabStats() };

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

	info.after = S.slabStats();
	return { checks, failures, info };

}
