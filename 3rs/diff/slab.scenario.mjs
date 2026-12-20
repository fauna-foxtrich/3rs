// gate entry for the slab's organ interface: growth, columns, the shared arena, host imports, addresses above
// 2 GiB (3rs/diff/slab-selftest.js). Not a comparison with stock: a case is a check, a mismatch is a failed check.
// The two garbage-collection checks need gc() and only run from `node --expose-gc 3rs/diff/slab-selftest.mjs`.
export const name = 'slab';

export async function run( page, env ) {

	const out = await page.evaluate( async base => {

		globalThis.__3RS_GATE.use( 'rust' );
		const THREE = await import( base + 'src/Three.Core.js' ), S = await import( base + 'src/wasm/slab.js' );
		return ( await import( base + '3rs/diff/slab-selftest.js' ) ).run( THREE, S, { high: true } );

	}, env.rust );

	return { cases: out.checks, mismatches: out.failures.length, maxAbsDiff: 0, notes: out.failures.length > 0 ? out.failures.slice( 0, 5 ).join( '; ' ) : `heap reached ${out.info.high || 'n/a'}, growth ${out.info.growth}` };

}
