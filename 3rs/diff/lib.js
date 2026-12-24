// 3rs differential harness (contract §3, §7), the part that runs in the page. Runs each scenario module twice in one page:
// side A with globalThis.__3RS.off = offA (default true: all stock), side B with off = offB (default: nothing off),
// from the same seed, and compares everything the scenario recorded, bit for bit.
//
// A scenario module exports:
//   export const name = 'my-organ-basics';
//   export function run( { THREE, rng, record, int, pick, side, slab } ) { ... }   // may be async
// rng() is a seeded uniform [0,1) (mulberry32); the scenario must draw from it identically on both sides.
// record( label, value ): value is a number, boolean, string, null/undefined, typed array, array (nested ok),
// or anything with .elements / .toArray(). Numbers are compared with Object.is (so -0 !== +0, NaN === NaN).
// The switch is flipped before run() and objects are born on the path that is live when they are constructed.

//
// runDifferential( { scenarios, seeds = 2, offA = true, offB = [], cfg = {}, entry = 'src/Three.Core.js', base = '/', selftest = false } )
//   scenarios: URL paths of scenario modules (bare names resolve in <base>3rs/diff/scenarios/)
//   base: URL prefix the tree under test is served at ('/' for 3rs/diff/run.mjs, '/@rust/' under the gate)
// resolves { offA, offB, selftest, results: [ { scenario, seed, records, numbers, mismatchedNumbers, mismatchedRecords, maxAbsDiff, first, msA, msB, crossingsB } ] }

function mulberry32( seed ) {

	return () => {

		seed |= 0; seed = seed + 0x6D2B79F5 | 0;
		let t = Math.imul( seed ^ seed >>> 15, 1 | seed );
		t = t + Math.imul( t ^ t >>> 7, 61 | t ) ^ t;
		return ( ( t ^ t >>> 14 ) >>> 0 ) / 4294967296;

	};

}

class Recording {

	constructor() { this.nums = new Float64Array( 1 << 16 ); this.n = 0; this.items = []; } // item: [ label, kind, start|string, count ]

	push( v ) { if ( this.n === this.nums.length ) { const b = new Float64Array( this.n * 2 ); b.set( this.nums ); this.nums = b; } this.nums[ this.n ++ ] = v; }

	flat( v ) {

		if ( typeof v === 'number' ) this.push( v );
		else if ( typeof v === 'boolean' ) this.push( v ? 1 : 0 );
		else if ( v === null || v === undefined ) this.push( v === null ? - 7777771 : - 7777772 );
		else if ( ArrayBuffer.isView( v ) ) for ( let i = 0; i < v.length; i ++ ) this.push( v[ i ] );
		else if ( Array.isArray( v ) ) for ( let i = 0; i < v.length; i ++ ) this.flat( v[ i ] );
		else if ( v.elements !== undefined ) this.flat( v.elements );
		else if ( typeof v.toArray === 'function' ) this.flat( v.toArray() );
		else throw new Error( '3rs diff: cannot record ' + Object.prototype.toString.call( v ) );

	}

	record( label, v ) {

		if ( typeof v === 'string' ) { this.items.push( [ label, 's', v, 0 ] ); return; }
		const start = this.n;
		this.flat( v );
		this.items.push( [ label, 'n', start, this.n - start ] );

	}

}

function compare( a, b ) {

	const out = { records: a.items.length, numbers: a.n, mismatchedRecords: 0, mismatchedNumbers: 0, maxAbsDiff: 0, first: null };
	if ( a.items.length !== b.items.length ) { out.mismatchedRecords ++; out.first = `record count ${a.items.length} vs ${b.items.length}`; }
	const l = Math.min( a.items.length, b.items.length );
	for ( let k = 0; k < l; k ++ ) {

		const x = a.items[ k ], y = b.items[ k ];
		let bad = 0, detail = '';
		if ( x[ 0 ] !== y[ 0 ] || x[ 1 ] !== y[ 1 ] ) { bad = 1; detail = `label/kind "${x[ 0 ]}" vs "${y[ 0 ]}"`; }
		else if ( x[ 1 ] === 's' ) { if ( x[ 2 ] !== y[ 2 ] ) { bad = 1; detail = `"${x[ 2 ].slice( 0, 160 )}" vs "${y[ 2 ].slice( 0, 160 )}"`; } }
		else if ( x[ 3 ] !== y[ 3 ] ) { bad = 1; detail = `length ${x[ 3 ]} vs ${y[ 3 ]}`; }
		else {

			for ( let i = 0; i < x[ 3 ]; i ++ ) {

				const p = a.nums[ x[ 2 ] + i ], q = b.nums[ y[ 2 ] + i ];
				if ( ! Object.is( p, q ) ) {

					if ( bad === 0 ) detail = `[${i}] ${p} vs ${q}`;
					bad ++;
					const d = Math.abs( p - q );
					if ( d > out.maxAbsDiff || Number.isNaN( d ) ) out.maxAbsDiff = Number.isNaN( d ) ? Infinity : d;

				}

			}

			out.mismatchedNumbers += bad;

		}

		if ( bad ) { out.mismatchedRecords ++; if ( out.first === null ) out.first = `#${k} ${x[ 0 ]}: ${detail}`; }

	}

	return out;

}

export async function runDifferential( { scenarios, seeds = 2, offA = true, offB = [], cfg = {}, entry = 'src/Three.Core.js', base = '/', selftest = false } ) {

	const baseCfg = cfg;
	globalThis.__3RS = { ...baseCfg, off: offA };
	const THREE = await import( base + entry.replace( /^\//, '' ) );
	const slabModule = await import( base + 'src/wasm/slab.js' );
	await ( await import( base + '3rs/gate/pages/organs.js' ) ).organsHere( new URL( base, location.href ).href ); // the scenarios count on the fetched organs from the start
	const results = [];

	for ( const path of scenarios ) {

		const mod = await import( path.startsWith( '/' ) ? path : base + '3rs/diff/scenarios/' + path );

		for ( let s = 0; s < seeds; s ++ ) {

			const seed = ( 0x3A5 + s * 0x9E3779B1 ) | 0;
			const recs = [];
			const times = [];

			for ( const [ side, off ] of [ [ 'A', offA ], [ 'B', offB ] ] ) {

				globalThis.__3RS = { ...baseCfg, off };
				const rec = new Recording();
				const rng = mulberry32( seed );
				const t0 = performance.now();
				const crossings0 = slabModule.slab ? slabModule.slab.crossings : 0;
				await mod.run( {
					THREE, rng, side, seed, slab: slabModule,
					record: ( label, v ) => rec.record( label, v ),
					int: n => Math.floor( rng() * n ),
					pick: arr => arr[ Math.floor( rng() * arr.length ) ]
				} );
				times.push( performance.now() - t0 );
				rec.crossings = slabModule.slab ? slabModule.slab.crossings - crossings0 : null;
				recs.push( rec );

			}

			if ( selftest && recs[ 1 ].n > 0 ) { // flip one bit: the comparison below must notice

				const u = new BigUint64Array( recs[ 1 ].nums.buffer, 0, recs[ 1 ].n );
				u[ recs[ 1 ].n >> 1 ] ^= 1n;

			}

			const r = compare( recs[ 0 ], recs[ 1 ] );
			results.push( { scenario: mod.name || path, seed, ...r, msA: times[ 0 ], msB: times[ 1 ], crossingsB: recs[ 1 ].crossings } );

		}

	}

	return { offA, offB, selftest, results };

}
