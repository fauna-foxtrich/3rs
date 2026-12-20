// node 3rs/test/async/twin.mjs [rounds] [--nan]
// The seam's JS twin (src/wasm/twin.js) against the kernel's seam_* exports, on identical
// memory: every round fuzzes the state of a small tree (flags, dirty bits, versions, TRS, matrices, spheres),
// snapshots it, runs one seam call on the kernel, snapshots the result, restores, runs the same call on the twin,
// and compares the return value and every byte the seam owns (XF, META, the sphere column, organ columns, Globals).
// Any difference is a twin bug: the kernel would then find, at takeover, a slab it would not have left itself.
const rounds = Number( process.argv.find( a => /^[0-9]+$/.test( a ) ) || 3000 );
globalThis.__3RS = {};
const root = new URL( '../../../src/', import.meta.url ).href;
const THREE = await import( root + 'Three.Core.js' );
const S = await import( root + 'wasm/slab.js' );
const { TWIN: T } = await import( root + 'wasm/twin.js' );
const { slab } = S;
const K = slab.kernel;
if ( K === null ) throw new Error( 'no kernel' );

let seed = 0x5eed; const rnd = () => { seed = ( Math.imul( seed, 1103515245 ) + 12345 ) >>> 0; return seed / 4294967296; };
const int = n => Math.floor( rnd() * n );

// a tree of N objects, a sphere on some, one organ column with data
const N = 600;
const scene = new THREE.Scene(), all = [ scene ];
for ( let i = 0; i < N; i ++ ) { const o = new THREE.Object3D(); all[ int( all.length ) ].add( o ); all.push( o ); }
for ( let i = 0; i < all.length; i += 3 ) S.setLocalSphere( all[ i ], rnd(), rnd(), rnd(), rnd() );
const extra = slab.addColumn( 'twin_test', Uint32Array, 3 );
scene.updateMatrixWorld();
const order = slab.orderOf( scene );

const cols = [ 'xf', 'meta', 'sphere', 'twin_test', 'cull' ].map( n => slab.column( n ) ).filter( Boolean );
const G = 0x020000 + 4 * 64 * 1024 + 4 * 64;
function regions() { const r = [ [ G, G + 12 ] ]; for ( const c of cols ) { const p = c.ptr( 0 ); r.push( [ p, p + 4096 * c.bytesPerSlot ] ); } return r; }
function snap() { const U8 = slab.U8; return regions().map( ( [ a, b ] ) => U8.slice( a, b ) ); }
function restore( s ) { const U8 = slab.U8; regions().forEach( ( [ a ], k ) => U8.set( s[ k ], a ) ); }
// Bytes must match, with one exception: two NaNs in a Float64 region (XF, spheres) count as equal whatever their sign
// and payload bits, which wasm leaves to the engine (the spec makes NaN bits nondeterministic) and which therefore
// differ between the kernel and any JS (stock three included). Object.is, the differential harness's rule, agrees.
const F64_REGION = [ false, true, false, true, false, false ]; // G, xf, meta, sphere, twin_test, cull
function same( x, y ) {

	for ( let k = 0; k < x.length; k ++ ) {

		const a = x[ k ], b = y[ k ];
		if ( F64_REGION[ k ] ) {

			const fa = new Float64Array( a.buffer, a.byteOffset, a.length >> 3 ), fb = new Float64Array( b.buffer, b.byteOffset, b.length >> 3 );
			const ua = new Uint32Array( a.buffer, a.byteOffset, a.length >> 2 ), ub = new Uint32Array( b.buffer, b.byteOffset, b.length >> 2 );
			for ( let j = 0; j < fa.length; j ++ ) if ( ( ua[ 2 * j ] !== ub[ 2 * j ] || ua[ 2 * j + 1 ] !== ub[ 2 * j + 1 ] ) && ! ( fa[ j ] !== fa[ j ] && fb[ j ] !== fb[ j ] ) ) return `region ${k} f64 ${j}: ${fa[ j ]} vs ${fb[ j ]}`;

		} else for ( let j = 0; j < a.length; j ++ ) if ( a[ j ] !== b[ j ] ) return `region ${k} byte ${j}: ${a[ j ]} vs ${b[ j ]}`;

	}

	return null;

}

// NaN in the inputs (--nan): values still agree (Object.is), but NaN bits, and so the version counters that follow
// from a bitwise "did it change" test, may differ (see same()); that mode reports and does not fail. By default NaN
// is left out (infinities that make NaN inside the arithmetic stay in) and every byte must match.
const NO_NAN = ! process.argv.includes( "--nan" );
const nasty = NO_NAN ? [ 0, - 0, 1, - 1, 0.5, 1e-300, 1e300, Infinity, - Infinity ] : [ 0, - 0, 1, - 1, 0.5, 1e-300, 1e300, Infinity, - Infinity, NaN ];
function fuzz() {

	const U8 = slab.U8, F64 = slab.F64, U32 = slab.U32;
	for ( let n = int( 40 ); n > 0; n -- ) {

		const o = all[ int( all.length ) ], h = o[ S.kSlot ];
		switch ( int( 7 ) ) {

			case 0: U8[ h.f ] = int( 256 ); break; // flags and dirty bits
			case 1: F64[ h.x + int( 10 ) ] = rnd() < 0.1 ? nasty[ int( nasty.length ) ] : rnd() * 4 - 2; U8[ h.f ] |= 16; break; // TRS
			case 2: F64[ h.x + 10 + int( 32 ) ] = rnd() < 0.1 ? nasty[ int( nasty.length ) ] : rnd() * 4 - 2; break; // a matrix entry
			case 3: U32[ ( h.f - 8 ) >>> 2 ] = int( 4 ) === 0 ? 0xffffffff : int( 1e6 ); break; // world version (wraps)
			case 4: U32[ ( h.f - 4 ) >>> 2 ] = int( 1e6 ); break; // parent version
			case 5: U8[ h.f + 2 ] = int( 256 ); break; // local version
			case 6: if ( o[ S.kI ] % 3 === 0 ) { const p = slab.column( 'sphere' ).at( o[ S.kI ] ); U32[ 2 * p + 16 ] = int( 3 ); U32[ 2 * p + 17 ] = int( 3 ); } break;

		}

	}

}

const ops = [
	() => { const a = int( order.count ), b = a + int( order.count - a + 1 ); return [ 'seam_update', order.ptr, a === 0 ? 0 : a, b, int( 2 ), int( order.count + 1 ) ]; },
	() => [ 'seam_update', order.ptr, 0, order.count, int( 2 ), 0 ],
	() => [ 'seam_update_one', all[ int( all.length ) ][ S.kI ], int( 2 ) ],
	() => [ 'seam_reset', all[ 1 + int( N ) ][ S.kI ], int( 256 ) ],
	() => [ 'seam_world_sphere', all[ int( all.length ) ][ S.kI ] ],
	() => [ 'seam_init_block', 0, int( 256 ) ]
];

let checked = 0, bad = 0;
const counts = {};
for ( let r = 0; r < rounds; r ++ ) {

	fuzz();
	const call = ops[ r % 6 === 5 ? ( r % 60 === 5 ? 5 : 1 ) : int( 5 ) ]();
	const [ fn, ...args ] = call;
	const before = snap();
	const rk = K[ fn ]( ...args ) >>> 0;
	const afterK = snap();
	restore( before );
	const rt = T[ fn ]( ...args ) >>> 0;
	const afterT = snap();
	const d = rk !== rt ? `return ${rk} vs ${rt}` : same( afterK, afterT );
	counts[ fn ] = ( counts[ fn ] || 0 ) + 1;
	checked ++;
	if ( d !== null ) { bad ++; if ( bad <= 5 ) console.log( `MISMATCH round ${r} ${fn}( ${args.join( ', ' )} ): ${d}` ); }
	// carry on from the kernel's result, except after a reset: seam_reset / seam_init_block are only ever called on
	// slots that are in no tree (recycled, or fresh), and on a live one they leave a tree with a parentless inner node
	restore( fn === 'seam_reset' || fn === 'seam_init_block' ? before : afterK );

}

console.log( `twin vs kernel${NO_NAN ? '' : ' (NaN inputs, report only)'}: ${checked} calls ${JSON.stringify( counts )}, ${bad} mismatches` );
process.exit( bad === 0 || ! NO_NAN ? 0 : 1 );
