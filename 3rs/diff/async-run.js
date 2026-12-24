// In-page half of 3rs/diff/async.scenario.mjs: runs one differential scenario module (3rs/diff/scenarios/*.js)
// once in this document's own module graph, recording as 3rs/diff/lib.js does. With `fetched`, an import map first
// points every src/wasm/<stem>.wasm.js at <stem>.wasm.url.js, so three loads its wasm the way an async bundle does
// (fetch, compile in the background, stock code paths meanwhile, then takeOver); with __3RS.deferKernel the compiled modules are
// held back and arrive (slab.arrive) at given record counts. An arrival
// happens only at a record made outside WebGLRenderer.render, i.e. between two calls into three's draw: the
// same kind of moment at which a fetched module is installed (between two tasks).
//
// runOne( { base, scenario, entry, seed, fetched, arrivals: [ [ atRecord, names | null ], ... ], dump } )
//   -> { items: [ label, kind, hash | string, count ], dumped: the values of item `dump`, arrived: [ record count, ... ], ready, loaded,
//        organWorkBefore / organWorkAfter: wasm calls the organs made before / after the first arrival,
//        organAfter: the same per organ, after the first arrival }

function mulberry32( seed ) {

	return () => {

		seed |= 0; seed = seed + 0x6D2B79F5 | 0;
		let t = Math.imul( seed ^ seed >>> 15, 1 | seed );
		t = t + Math.imul( t ^ t >>> 7, 61 | t ) ^ t;
		return ( ( t ^ t >>> 14 ) >>> 0 ) / 4294967296;

	};

}

class Recording {

	constructor() { this.nums = new Float64Array( 1 << 16 ); this.n = 0; this.items = []; }

	push( v ) { if ( this.n === this.nums.length ) { const b = new Float64Array( this.n * 2 ); b.set( this.nums ); this.nums = b; } this.nums[ this.n ++ ] = v; }

	flat( v ) {

		if ( typeof v === 'number' ) this.push( v );
		else if ( typeof v === 'boolean' ) this.push( v ? 1 : 0 );
		else if ( v === null || v === undefined ) this.push( v === null ? - 7777771 : - 7777772 );
		else if ( ArrayBuffer.isView( v ) ) for ( let i = 0; i < v.length; i ++ ) this.push( v[ i ] );
		else if ( Array.isArray( v ) ) for ( let i = 0; i < v.length; i ++ ) this.flat( v[ i ] );
		else if ( v.elements !== undefined ) this.flat( v.elements );
		else if ( typeof v.toArray === 'function' ) this.flat( v.toArray() );
		else throw new Error( '3rs async diff: cannot record ' + Object.prototype.toString.call( v ) );

	}

	record( label, v ) {

		if ( typeof v === 'string' ) { this.items.push( [ label, 's', v, 0 ] ); return; }
		const start = this.n;
		this.flat( v );
		this.items.push( [ label, 'n', start, this.n - start ] );

	}

}

// Records are compared as hashes (a full recording can be larger than one string can hold): per numeric item a
// 64-bit FNV-1a over the bits of its values, every NaN counted as one value (Object.is equality, as in lib.js).
const _h = new Float64Array( 1 ), _hu = new Uint32Array( _h.buffer );
function hashItem( nums, start, count ) {

	let a = 0x811c9dc5 | 0, b = 0x01000193 ^ count;
	for ( let i = start; i < start + count; i ++ ) {

		const v = nums[ i ];
		_h[ 0 ] = v !== v ? NaN : v;
		a = Math.imul( a ^ _hu[ 0 ], 0x01000193 ); b = Math.imul( b ^ _hu[ 1 ], 0x01000193 );
		a = Math.imul( a ^ ( b >>> 7 ), 0x01000193 );

	}

	return ( a >>> 0 ).toString( 36 ) + '.' + ( b >>> 0 ).toString( 36 );

}

const STEMS = { kernel: 'KERNEL', anim: 'ANIM', batched: 'BATCHED', geom: 'GEOM', raycast: 'RAYCAST', shape: 'SHAPE', solids: 'SOLIDS', data: 'DATA' };

export async function runOne( { base, scenario, entry, seed, fetched = false, arrivals, dump = - 1 } ) {

	if ( fetched ) {

		const imports = {};
		for ( const stem of Object.keys( STEMS ) ) imports[ new URL( base + 'src/wasm/' + stem + '.wasm.js', location.href ).href ] = new URL( base + 'src/wasm/' + stem + '.wasm.url.js', location.href ).href;
		const map = document.createElement( 'script' );
		map.type = 'importmap';
		map.textContent = JSON.stringify( { imports } );
		document.head.appendChild( map );

	}

	const THREE = await import( base + entry );
	const S = await import( base + 'src/wasm/slab.js' );

	if ( fetched ) { // every organ module asked for now, so that all are compiled before the (synchronous) run starts

		for ( const [ stem, NAME ] of Object.entries( STEMS ) ) if ( stem !== 'kernel' ) S.slab.organReady( stem, ( await import( base + 'src/wasm/' + stem + '.wasm.js' ) )[ NAME + '_WASM' ] );
		await S.slab._compiled();
		if ( S.slab.ready ) throw new Error( 'the kernel was installed before any arrival' );

	}

	const mod = await import( base + '3rs/diff/scenarios/' + scenario );

	// work the organs did in wasm (their own crossing counters; a count is only made once a module is there)
	const G = {};
	for ( const f of [ 'cull', 'mv', 'anim', 'shape', 'geom', 'raycast', 'batched', 'shadow', 'solids', 'clips', 'data' ] ) G[ f ] = await import( base + 'src/wasm/' + f + '.js' );
	const byOrgan = () => ( { cull: G.cull.cullStats.crossings, mv: G.mv.mvStats.crossings, anim: G.anim.stats.crossings, shape: G.shape.shapeStats.crossings,
		geom: G.geom.geomStats.crossings, raycast: G.raycast.raycastStats().queries, batched: G.batched.batchedStats.crossings, shadow: G.shadow.shadowStats.crossings, solids: G.solids.coverage.handled, clips: G.clips.coverage.handled, data: G.data.coverage.handled } );
	const organWork = () => Object.values( byOrgan() ).reduce( ( a, b ) => a + b, 0 );
	let byAt = null;

	// render depth: no arrival inside a draw
	let depth = 0;
	let T = THREE;

	if ( THREE.WebGLRenderer !== undefined ) {

		class Renderer extends THREE.WebGLRenderer {

			constructor( ...a ) {

				super( ...a );
				const render = this.render;
				this.render = function ( ...b ) { depth ++; try { return render.apply( this, b ); } finally { depth --; } };

			}

		}

		T = { ...THREE, WebGLRenderer: Renderer };

	}

	const rec = new Recording(), rng = mulberry32( seed ), arrived = [];
	const plan = arrivals.slice().sort( ( a, b ) => a[ 0 ] - b[ 0 ] );
	let count = 0, workAt = - 1;

	const record = ( label, v ) => {

		rec.record( label, v );
		count ++;

		while ( plan.length > 0 && count >= plan[ 0 ][ 0 ] && depth === 0 ) {

			const [ , names ] = plan.shift();
			S.slab.arrive( names === null ? undefined : names );
			arrived.push( count );
			if ( workAt < 0 ) { workAt = organWork(); byAt = byOrgan(); }

		}

	};

	await mod.run( {
		THREE: T, rng, seed, slab: S, side: 'C', // neither A (stock) nor B (Rust from the start): the scenarios' own "did the kernel run" checks do not apply
		record, int: n => Math.floor( rng() * n ), pick: arr => arr[ Math.floor( rng() * arr.length ) ]
	} );

	return {
		items: rec.items.map( x => x[ 1 ] === 's' ? x : [ x[ 0 ], 'n', hashItem( rec.nums, x[ 2 ], x[ 3 ] ), x[ 3 ] ] ), n: rec.n, records: count, arrived,
		dumped: dump >= 0 && dump < rec.items.length && rec.items[ dump ][ 1 ] === 'n' ? Array.from( rec.nums.subarray( rec.items[ dump ][ 2 ], rec.items[ dump ][ 2 ] + rec.items[ dump ][ 3 ] ) ) : null,
		ready: S.slab ? S.slab.ready : null, loaded: S.slab ? S.slab.loaded : [],
		organWorkAfter: workAt < 0 ? 0 : organWork() - workAt, organWorkBefore: workAt < 0 ? organWork() : workAt,
		organAfter: byAt === null ? {} : Object.fromEntries( Object.entries( byOrgan() ).map( ( [ k, v ] ) => [ k, v - byAt[ k ] ] ) )
	};

}
