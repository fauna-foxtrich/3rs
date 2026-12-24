// The wasm modules arriving late (async loading, src/wasm/slab.js "loading the kernel"): the differential scenarios
// of the other organs, each run in a fresh document on the fetched form of the wasm modules (an import map points
// src/wasm/*.wasm.js at *.wasm.url.js, see async-run.js) with __3RS.deferKernel, the held-back modules installed part-way
// (slab.arrive) at several points, and everything recorded compared bit for bit (Object.is; as per-record hashes, see async-run.js) with a stock run
// (__3RS.off = true) of the same seed. Arrival plans, per scenario:
//   never        the kernel never comes: every Object3D stays pending (three's own code drives its matrices), every organ stays on its stock path
//   all@1/4      everything arrives a quarter of the way through the records, all@2/3 two thirds of the way
//                (these two not for the 'heavy' scenarios below)
//   core-first   the core kernel at 1/4, the off-frame organ modules at 2/3
//   organs-first the off-frame organ modules at 1/4, the core kernel at 2/3
// Arrivals happen only at a record made outside WebGLRenderer.render (3rs/diff/async-run.js). The kernel from
// frame 0 (the embedded, synchronous path) is what every other scenario in 3rs/diff already compares with stock.
// Also checked: after an arrival the kernel is installed, and organ scenarios did wasm work after it.
export const name = 'async';
export const timeoutMs = 15 * 60000;

const CORE = 'src/Three.Core.js', FULL = 'src/Three.js';
const SCENARIOS = [
	// scenario, entry, configuration, organ that must do wasm work after an arrival (null: the matrix organ only),
	// 'heavy': long runs, given only the three plans never / core-first / organs-first (the gate runs this file each time)
	[ 'matrix-tree.js', CORE, {}, null ],
	[ 'matrix-dirty.js', CORE, {}, null ],
	[ 'async-takeover.js', CORE, {}, null ], // made for this file: pending objects whose matrices were never handed out
	[ 'cull-lists.js', FULL, {}, 'cull' ],
	[ 'shadow-casters.js', FULL, {}, 'shadow' ],
	[ 'mv-draw.js', FULL, {}, null, 'heavy' ], // (size step 5: the mv organ's own batches are gone; its draws are submit's)
	[ 'anim-mixer.js', CORE, {}, 'anim' ],
	[ 'anim-skeleton.js', CORE, {}, 'anim' ],
	[ 'clips-async.js', CORE, {}, 'clips' ], // made for this file: rigs, clips and weights made before the arrival, used after it
	[ 'raycast-rays.js', CORE, { raycastMinTriangles: 0 }, 'raycast' ],
	[ 'picking.js', CORE, { alwaysWasm: true }, 'raycast', 'heavy' ],
	[ 'geom-ops.js', FULL, { alwaysWasm: true }, 'geom', 'heavy' ],
	[ 'shape-ops.js', FULL, { alwaysWasm: true }, 'shape', 'heavy' ],
	[ 'solids-ops.js', CORE, { alwaysWasm: true }, 'solids', 'heavy' ],
	[ 'batched.js', CORE, {}, 'batched', 'heavy' ]
];
const ORGANS = [ 'anim', 'batched', 'geom', 'raycast', 'shape', 'solids' ];
const SEED = Number( process.env.ASYNC_SEED || 0x3A5 );

let runs = 0;

async function runIn( page, env, scenario, entry, cfg, arrivals, dump = - 1 ) {

	// a fresh document is a fresh module graph; the configuration rides in the URL and is read before any module loads
	await page.goto( `${env.origin}/@gate/blank.html?async=${++ runs}#${encodeURIComponent( JSON.stringify( cfg ) )}` );
	return page.evaluate( async ( base, scenario, entry, seed, fetched, arrivals, dump ) => {

		const { runOne } = await import( base + '3rs/diff/async-run.js' );
		return runOne( { base, scenario, entry, seed, fetched, arrivals, dump } );

	}, env.rust, scenario, entry, SEED, cfg.deferKernel === true, arrivals, dump );

}

// item by item; returns the index of the first differing numeric item (for a second look at its values) too
function compare( a, b ) {

	const out = { numbers: a.n, mismatches: 0, first: null, firstItem: - 1 };
	const note = ( s, k ) => { out.mismatches ++; if ( out.first === null ) { out.first = s; out.firstItem = k; } };
	if ( a.items.length !== b.items.length ) note( `record count ${a.items.length} vs ${b.items.length}`, - 1 );
	for ( let k = 0, l = Math.min( a.items.length, b.items.length ); k < l; k ++ ) {

		const x = a.items[ k ], y = b.items[ k ];
		if ( x[ 0 ] !== y[ 0 ] || x[ 1 ] !== y[ 1 ] ) note( `#${k} label "${x[ 0 ]}" vs "${y[ 0 ]}"`, - 1 );
		else if ( x[ 1 ] === 's' ) { if ( x[ 2 ] !== y[ 2 ] ) note( `#${k} ${x[ 0 ]}: "${x[ 2 ].slice( 0, 120 )}" vs "${y[ 2 ].slice( 0, 120 )}"`, - 1 ); }
		else if ( x[ 3 ] !== y[ 3 ] ) note( `#${k} ${x[ 0 ]}: length ${x[ 3 ]} vs ${y[ 3 ]}`, - 1 );
		else if ( x[ 2 ] !== y[ 2 ] ) note( `#${k} ${x[ 0 ]}: values differ`, k );

	}

	return out;

}

export async function run( page, env ) {

	await page.evaluateOnNewDocument( () => {

		const h = location.hash.slice( 1 );
		if ( h.length > 0 ) Object.assign( window.__3RS = window.__3RS || {}, JSON.parse( decodeURIComponent( h ) ) );

	} );

	let cases = 0, mismatches = 0, maxAbsDiff = 0, plansRun = 0;
	const notes = [], problems = [];

	for ( const [ scenario, entry, cfg, organ, heavy ] of SCENARIOS ) {

		if ( process.env.ASYNC_ONLY && ! process.env.ASYNC_ONLY.split( ',' ).includes( scenario ) ) continue; // by hand: a subset

		const t0 = Date.now();
		const ref = await runIn( page, env, scenario, entry, { ...cfg, off: true }, [] );
		const R = ref.records;
		const q = Math.max( 1, Math.round( R / 4 ) ), t = Math.max( 2, Math.round( R * 2 / 3 ) );
		const plans = {
			never: [],
			'all@1/4': [ [ q, null ] ],
			'all@2/3': [ [ t, null ] ],
			'core-first': [ [ q, [ 'kernel' ] ], [ t, null ] ],
			'organs-first': [ [ q, ORGANS ], [ t, null ] ]
		};
		if ( heavy ) { delete plans[ 'all@1/4' ]; delete plans[ 'all@2/3' ]; }

		for ( const [ plan, arrivals ] of Object.entries( plans ) ) {

			const r = await runIn( page, env, scenario, entry, { ...cfg, deferKernel: true }, arrivals );
			const c = compare( ref, r );
			plansRun ++;
			cases += c.numbers; mismatches += c.mismatches;

			if ( c.mismatches > 0 ) {

				let detail = '';
				if ( c.firstItem >= 0 ) { // run both again for the values of the first differing record

					const a = ( await runIn( page, env, scenario, entry, { ...cfg, off: true }, [], c.firstItem ) ).dumped;
					const b = ( await runIn( page, env, scenario, entry, { ...cfg, deferKernel: true }, arrivals, c.firstItem ) ).dumped;
					for ( let i = 0; a && b && i < a.length; i ++ ) if ( ! Object.is( a[ i ], b[ i ] ) ) {

						const d = Math.abs( a[ i ] - b[ i ] );
						maxAbsDiff = Math.max( maxAbsDiff, Number.isNaN( d ) ? Infinity : d );
						if ( detail === '' ) detail = ` [${i}] ${a[ i ]} vs ${b[ i ]}`;

					}

				}

				notes.push( `${scenario} ${plan}: ${c.mismatches} mismatched records, first ${c.first}${detail}` );

			}

			// the arrivals happened, and the kernel took over
			if ( r.arrived.length !== arrivals.length ) problems.push( `${scenario} ${plan}: ${r.arrived.length} of ${arrivals.length} arrivals happened` );
			if ( plan === 'never' && r.ready !== false ) problems.push( `${scenario} never: the kernel is installed` );
			if ( plan !== 'never' && r.ready !== true ) problems.push( `${scenario} ${plan}: the kernel is not installed at the end` );
			if ( plan !== 'never' && organ !== null && ! ( r.organAfter[ organ ] > 0 ) ) problems.push( `${scenario} ${plan}: no wasm work by ${organ} after the arrival` );
			if ( plan === 'never' && r.organWorkBefore !== 0 ) problems.push( `${scenario} never: organs made ${r.organWorkBefore} wasm calls without a module` );

		}

		if ( process.env.ASYNC_VERBOSE ) console.error( `async: ${scenario} ${Date.now() - t0} ms, ${R} records` );

	}

	mismatches += problems.length;
	return {
		cases, mismatches, maxAbsDiff,
		notes: [ ...problems, ...notes ].slice( 0, 6 ).join( '; ' ) || `${SCENARIOS.length} scenarios, ${plansRun} arrival plans on the fetched form, bit-exact with stock`
	};

}
