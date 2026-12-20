// Speed: three's JS (`__3RS.off = true`) against the kernel path, same page, same inputs, JIT warm,
// medians. Every organ number includes its copies in and out and the seam's malloc / free of the
// scratch blocks. See page.html for the modes.

const organ = () => globalThis.__geomTest;
const cfg = () => globalThis.__3RS;
const tick = () => new Promise( r => setTimeout( r, 0 ) );

function median( a ) {

	const s = a.slice().sort( ( x, y ) => x - y );
	return s.length % 2 ? s[ ( s.length - 1 ) / 2 ] : ( s[ s.length / 2 - 1 ] + s[ s.length / 2 ] ) / 2;

}

// ---- inputs: a displaced grid, the shape of real meshes (local indices) ----------------------

function gridArrays( n, seed ) {

	const w = Math.max( 2, Math.round( Math.sqrt( n ) ) ), h = Math.max( 2, Math.round( n / w ) );
	const count = w * h;
	const position = new Float32Array( count * 3 ), normal = new Float32Array( count * 3 ), uv = new Float32Array( count * 2 );
	let s = seed >>> 0;
	const rnd = () => { s = ( s * 1664525 + 1013904223 ) >>> 0; return s / 4294967296; };

	for ( let y = 0, i = 0; y < h; y ++ ) {

		for ( let x = 0; x < w; x ++, i ++ ) {

			position[ i * 3 ] = x / w * 20 - 10 + rnd() * 0.01;
			position[ i * 3 + 1 ] = y / h * 20 - 10 + rnd() * 0.01;
			position[ i * 3 + 2 ] = Math.sin( x * 0.05 ) * Math.cos( y * 0.07 ) + rnd() * 0.05;
			normal[ i * 3 ] = rnd() - 0.5; normal[ i * 3 + 1 ] = rnd() - 0.5; normal[ i * 3 + 2 ] = 1;
			uv[ i * 2 ] = x / w; uv[ i * 2 + 1 ] = y / h;

		}

	}

	const index = new ( count > 65535 ? Uint32Array : Uint16Array )( ( w - 1 ) * ( h - 1 ) * 6 );

	for ( let y = 0, k = 0; y < h - 1; y ++ ) {

		for ( let x = 0; x < w - 1; x ++ ) {

			const a = y * w + x, b = a + 1, c = a + w, d = c + 1;
			index[ k ++ ] = a; index[ k ++ ] = c; index[ k ++ ] = b;
			index[ k ++ ] = b; index[ k ++ ] = c; index[ k ++ ] = d;

		}

	}

	return { position, normal, uv, index, count };

}

// `born`: how three would have created the arrays. In arena mode 'three' puts them in the arena
// (as BoxGeometry, loaders using Float32BufferAttribute etc. do); 'user' leaves them in JS memory.
function geometry( THREE, a, o = {} ) {

	const g = new THREE.BufferGeometry();
	const born = o.born || 'three';

	if ( o.indexed === false ) {

		// a triangle soup: whole triangles only
		const m = a.count - a.count % 3;
		a = { position: a.position.subarray( 0, m * 3 ), normal: a.normal.subarray( 0, m * 3 ), uv: a.uv.subarray( 0, m * 2 ), index: a.index, count: m };

	}

	const F = ( arr, size ) => born === 'three' ? new THREE.Float32BufferAttribute( arr, size ) : new THREE.BufferAttribute( arr.slice(), size );
	g.setAttribute( 'position', F( a.position, 3 ) );
	if ( o.normal !== false ) g.setAttribute( 'normal', F( a.normal, 3 ) );
	if ( o.uv !== false ) g.setAttribute( 'uv', F( a.uv, 2 ) );

	if ( o.indexed !== false ) {

		const I = a.index instanceof Uint32Array ? THREE.Uint32BufferAttribute : THREE.Uint16BufferAttribute;
		g.setIndex( born === 'three' ? new I( a.index, 1 ) : new THREE.BufferAttribute( a.index.slice(), 1 ) );

	}

	return g;

}

// rotation (orthonormal): repeated application keeps values bounded
const ROT = [ 0.36, 0.48, - 0.8, 0, - 0.8, 0.6, 0, 0, 0.48, 0.64, 0.6, 0, 0, 0, 0, 1 ];

// Each bench: setup( n ) -> state, run( state ) is the timed call.
export function benches( THREE, BGU, born ) {

	const m4 = new THREE.Matrix4().fromArray( ROT ), m3 = new THREE.Matrix3().setFromMatrix4( m4 );
	const G = ( n, o ) => geometry( THREE, gridArrays( n, 7 ), Object.assign( { born }, o ) );

	return {
		computeBoundingBox: { setup: n => G( n, { normal: false, uv: false } ), run: g => g.computeBoundingBox() },
		computeBoundingSphere: { setup: n => G( n, { normal: false, uv: false } ), run: g => g.computeBoundingSphere() },
		'computeVertexNormals (indexed)': { setup: n => G( n, { normal: false, uv: false } ), run: g => { g.deleteAttribute( 'normal' ); g.computeVertexNormals(); } },
		'computeVertexNormals (non-indexed)': { setup: n => G( n, { normal: false, uv: false, indexed: false } ), run: g => { g.deleteAttribute( 'normal' ); g.computeVertexNormals(); } },
		normalizeNormals: { setup: n => G( n, { uv: false } ), run: g => g.normalizeNormals() },
		'attribute.applyMatrix4': { setup: n => G( n, { normal: false, uv: false } ), run: g => g.attributes.position.applyMatrix4( m4 ) },
		'attribute.applyNormalMatrix': { setup: n => G( n, { uv: false } ), run: g => g.attributes.normal.applyNormalMatrix( m3 ) },
		'attribute.transformDirection': { setup: n => G( n, { uv: false } ), run: g => g.attributes.normal.transformDirection( m4 ) },
		'geometry.applyMatrix4 (position+normal, with bounds)': { setup: n => { const g = G( n, { uv: false } ); g.computeBoundingBox(); g.computeBoundingSphere(); return g; }, run: g => g.applyMatrix4( m4 ) },
		computeTangents: { setup: n => G( n ), run: g => { g.deleteAttribute( 'tangent' ); g.computeTangents(); } },
		toNonIndexed: { setup: n => G( Math.round( n / 6 ) ), run: g => g.toNonIndexed(), note: 'n = output vertices' },
		mergeVertices: { setup: n => { cfg().off = true; const g = G( Math.round( n / 6 ) ).toNonIndexed(); cfg().off = undefined; return g; }, run: g => BGU.mergeVertices( g ), note: 'n = input vertices, position+normal+uv', slow: true },
		mergeGeometries: { setup: n => [ 0, 1, 2, 3 ].map( () => G( Math.round( n / 4 ) ) ), run: gs => BGU.mergeGeometries( gs ), note: '4 indexed geometries of n/4' },
		'toTrianglesDrawMode (strip)': { setup: n => G( n, { normal: false, uv: false, indexed: false } ), run: g => { g.setIndex( null ); BGU.toTrianglesDrawMode( g, THREE.TriangleStripDrawMode ); } },
		'new PlaneGeometry': { setup: n => Math.max( 1, Math.round( Math.sqrt( n ) ) - 1 ), run: k => new THREE.PlaneGeometry( 10, 10, k, k ), note: 'n = vertices' },
		'new BoxGeometry': { setup: n => Math.max( 1, Math.round( Math.sqrt( n / 6 ) ) - 1 ), run: k => new THREE.BoxGeometry( 1, 2, 3, k, k, k ), note: 'n = vertices' },
		'new SphereGeometry': { setup: n => Math.max( 2, Math.round( Math.sqrt( n / 2 ) ) - 1 ), run: k => new THREE.SphereGeometry( 3, k * 2, k ), note: 'n = vertices' }
	};

}

// median ms per call. Batches calls so each sample is long enough for the clock.
async function time( fn, opts = {} ) {

	const budget = opts.budget || 1500, maxSamples = opts.maxSamples || 25;
	let t0 = performance.now();
	fn();
	let once = performance.now() - t0;
	let batch = 1;
	const minSamples = once > 2000 ? 3 : ( opts.minSamples || 5 );

	if ( once < 20 ) {

		// warm, then size the batch for >= 10 ms per sample
		for ( let i = 0; i < 3; i ++ ) fn();
		t0 = performance.now();
		let k = 0;
		do { fn(); k ++; } while ( performance.now() - t0 < 30 );
		once = ( performance.now() - t0 ) / k;
		batch = Math.max( 1, Math.ceil( 10 / once ) );

	}

	const samples = [];
	const start = performance.now();

	while ( samples.length < minSamples || ( samples.length < maxSamples && performance.now() - start < budget ) ) {

		const t = performance.now();
		for ( let i = 0; i < batch; i ++ ) fn();
		samples.push( ( performance.now() - t ) / batch );
		if ( samples.length % 4 === 0 ) await tick();

	}

	return { ms: median( samples ), min: Math.min( ...samples ), samples: samples.length, batch };

}

async function warm( THREE, BGU, list, born, log, side = 'both' ) {

	// both paths, mid-size inputs, enough calls for the optimising tier
	const B = benches( THREE, BGU, born );

	for ( const name of list ) {

		for ( const n of [ 3000, 60000 ] ) {

			for ( const off of side === 'stock' ? [ true ] : side === 'organ' ? [ undefined ] : [ true, undefined ] ) {

				const state = B[ name ].setup( n );
				cfg().off = off;
				const reps = B[ name ].slow ? 6 : ( n < 10000 ? 60 : 12 );
				for ( let i = 0; i < reps; i ++ ) B[ name ].run( state );
				cfg().off = undefined;

			}

		}

		await tick();

	}

	log( 'warm' );

}

export async function speed( THREE, BGU, sizes, only, log, side = 'both' ) { // side: 'stock' | 'organ' | 'both'

	const arena = organ().arena;
	const rows = [];
	const borns = arena ? [ 'three', 'user' ] : [ 'user' ];

	for ( const born of borns ) {

		const B = benches( THREE, BGU, born );
		const list = Object.keys( B ).filter( ( k, i ) => only.length === 0 || only.includes( String( i ) ) || only.some( o => k.startsWith( o ) ) );
		await warm( THREE, BGU, list, born, log, side );

		for ( const n of sizes ) {

			for ( const name of list ) {

				const b = B[ name ];
				const state = b.setup( n );
				const before = Object.assign( {}, organ().stats );
				const o = { budget: n >= 1000000 ? 2500 : 1200, minSamples: 5 };

				const none = { ms: NaN, min: NaN, samples: 0, batch: 0 };
				cfg().off = true;
				const stock = side === 'organ' ? none : await time( () => b.run( state ), o );
				cfg().off = undefined;
				const c0 = organ().stats.crossings;
				if ( side !== 'stock' ) b.run( state );
				const crossings = organ().stats.crossings - c0;
				const mine = side === 'stock' ? none : await time( () => b.run( state ), o );

				const row = { op: name, n, born, stock: stock.ms, organ: mine.ms, stockMin: stock.min, organMin: mine.min, ratio: stock.ms / mine.ms, crossings, samples: [ stock.samples * stock.batch, mine.samples * mine.batch ] };
				rows.push( row );
				log( `${name} | n=${n} | ${born} | stock ${stock.ms.toFixed( 3 )} ms | organ ${mine.ms.toFixed( 3 )} ms | x${row.ratio.toFixed( 2 )} | ${crossings} crossings` );
				await tick();

			}

		}

	}

	return { rows };

}

// Per-call time across small sizes, to find where the kernel path starts to win.
export async function crossover( THREE, BGU, only, log ) {

	const arena = organ().arena;
	const born = arena ? 'three' : 'user';
	const B = benches( THREE, BGU, born );
	const list = Object.keys( B ).filter( ( k, i ) => only.length === 0 || only.includes( String( i ) ) || only.some( o => k.startsWith( o ) ) );
	await warm( THREE, BGU, list, born, log );
	const sizes = [ 12, 24, 48, 96, 192, 384, 768, 1536, 3072, 6144, 12288 ];
	const rows = [];

	for ( const name of list ) {

		const b = B[ name ];
		const row = { op: name, born, sizes: [], stock: [], organ: [] };

		for ( const n of sizes ) {

			const state = b.setup( n );
			const o = { budget: 300, minSamples: 7, maxSamples: 15 };
			cfg().off = true;
			const s = await time( () => b.run( state ), o );
			cfg().off = undefined;
			const m = await time( () => b.run( state ), o );
			row.sizes.push( n ); row.stock.push( s.ms * 1000 ); row.organ.push( m.ms * 1000 );

		}

		// first size from which the organ is never slower again
		let cross = null;
		for ( let i = sizes.length - 1; i >= 0; i -- ) { if ( row.organ[ i ] <= row.stock[ i ] ) cross = sizes[ i ]; else break; }
		row.crossover = cross;
		rows.push( row );
		log( `${name} | crossover ${cross} | us stock/organ: ${sizes.map( ( n, i ) => `${n}: ${row.stock[ i ].toFixed( 2 )}/${row.organ[ i ].toFixed( 2 )}` ).join( '  ' )}` );
		await tick();

	}

	return { rows };

}

// The data question in isolation: what a copy in / out costs, and whether typed arrays backed by
// wasm memory are any slower for ordinary JS to read and write than arrays on the JS heap.
export async function micro( THREE, log ) {

	const rows = [];
	const o = organ();

	for ( const n of [ 10000, 1000000, 5000000 ] ) {

		const src = new Float32Array( n * 3 );
		for ( let i = 0; i < src.length; i ++ ) src[ i ] = i * 0.001;

		const mem = new WebAssembly.Memory( { initial: Math.ceil( n * 12 / 65536 ) + 1 } );
		const inWasm = new Float32Array( mem.buffer, 0, n * 3 );
		const bytes = new Uint8Array( mem.buffer );

		const copyIn = await time( () => bytes.set( new Uint8Array( src.buffer, 0, n * 12 ), 0 ) );
		const copyOut = await time( () => new Uint8Array( src.buffer, 0, n * 12 ).set( bytes.subarray( 0, n * 12 ) ) );
		const fresh = await time( () => { const m = new WebAssembly.Memory( { initial: Math.ceil( n * 12 / 65536 ) + 1 } ); new Uint8Array( m.buffer ).set( new Uint8Array( src.buffer, 0, n * 12 ), 0 ); } );
		const slice = await time( () => mem.buffer.slice( 0, n * 12 ) );

		// the same JS loop over a heap array and over a wasm-backed array
		const sum = a => { let s = 0; for ( let i = 0, l = a.length; i < l; i ++ ) s += a[ i ]; return s; };
		const scale = a => { for ( let i = 0, l = a.length; i < l; i ++ ) a[ i ] = a[ i ] * 1.0000001; };
		inWasm.set( src );
		for ( let i = 0; i < 20; i ++ ) { sum( src ); sum( inWasm ); scale( src ); scale( inWasm ); }
		const readHeap = await time( () => sum( src ) ), readWasm = await time( () => sum( inWasm ) );
		const writeHeap = await time( () => scale( src ) ), writeWasm = await time( () => scale( inWasm ) );

		// three's own accessor path (attribute.getX / setXYZ) over both
		const aHeap = new THREE.BufferAttribute( src, 3 ), aWasm = new THREE.BufferAttribute( inWasm, 3 );
		const v = new THREE.Vector3();
		const walk = a => { for ( let i = 0, l = a.count; i < l; i ++ ) { v.fromBufferAttribute( a, i ); a.setXYZ( i, v.y, v.z, v.x ); } };
		for ( let i = 0; i < 10; i ++ ) { walk( aHeap ); walk( aWasm ); }
		const accHeap = await time( () => walk( aHeap ) ), accWasm = await time( () => walk( aWasm ) );

		const row = { n, bytes: n * 12, copyIn: copyIn.ms, copyOut: copyOut.ms, copyInFreshMemory: fresh.ms, sliceOut: slice.ms,
			readHeap: readHeap.ms, readWasm: readWasm.ms, writeHeap: writeHeap.ms, writeWasm: writeWasm.ms, accessorHeap: accHeap.ms, accessorWasm: accWasm.ms };
		rows.push( row );
		log( JSON.stringify( row ) );
		await tick();

	}

	// resizable wasm memory (views survive growth): is it there, and what do its views cost JS?
	const probe = new WebAssembly.Memory( { initial: 1024, maximum: 4096 } );
	const resizable = typeof probe.toResizableBuffer === 'function';
	let rab = null;

	if ( resizable ) {

		const n = 1000000;
		const rbuf = probe.toResizableBuffer();
		const a = new Float32Array( rbuf, 0, n * 3 ), h = new Float32Array( n * 3 );
		for ( let i = 0; i < a.length; i ++ ) a[ i ] = h[ i ] = i * 0.001;
		probe.grow( 16 );
		const alive = a.length === n * 3 && a[ 5 ] === h[ 5 ];
		const sum = x => { let s = 0; for ( let i = 0, l = x.length; i < l; i ++ ) s += x[ i ]; return s; };
		for ( let i = 0; i < 30; i ++ ) { sum( a ); sum( h ); }
		rab = { viewsSurviveGrow: alive, readHeap: ( await time( () => sum( h ) ) ).ms, readResizable: ( await time( () => sum( a ) ) ).ms };

	}

	log( `toResizableBuffer: ${resizable} ${JSON.stringify( rab )}` );
	return { rows, resizable, rab };

}
