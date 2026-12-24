// Gate scenario for the raycast organ. Three parts, all stock against Rust in one page:
//  1. scenarios/raycast-rays.js through the shared harness (meshes born on opposite paths, every field recorded);
//  2. the organ's own twelve ray classes (3rs/bench/raycast/diff.js) at a quarter of their full size: same objects,
//     each ray cast with the organ off and on, full intersection arrays compared with Object.is.
//  3. scenarios/raycast-waits.js: rays answered now without the BVH and now with it, as a user's are.
// A mismatch is any differing bit, with one documented exception in part 2: hits that stock reports with a
// barycentric coordinate more than 1e-6 outside [0,1] (rounding noise for rays lying in a triangle's plane, the
// accepted deviation in 3rs/TEST-DEVIATIONS.md) may be missing on the Rust side. They are counted in the notes.
import { gateRun } from './gate.mjs';

export const name = 'raycast';

export async function run( page, env ) {

	const a = await gateRun( page, env, { scenarios: [ 'raycast-rays.js' ], seeds: 6, cfg: { raycastMinTriangles: 0 } } );

	const w = await gateRun( page, env, { scenarios: [ 'raycast-waits.js' ], seeds: 6, cfg: { raycastMinTriangles: 0 } } );

	const b = await page.evaluate( async base => {

		globalThis.__3RS = { raycastMinTriangles: 0 };
		const THREE = await import( base + 'src/Three.js' );
		const organ = await import( base + 'src/wasm/raycast.js' );
		const { runDiff } = await import( base + '3rs/bench/raycast/diff.js' );
		organ.raycastConfig( { minTriangles: 0 } );
		const rep = runDiff( THREE, organ, { scale: 0.25 } );
		const known = rep.classes.filter( c => c.known );
		return { rays: rep.rays, hits: rep.hits, bad: rep.badRays, maxAbsDiff: rep.maxAbsDiff, noise: rep.noiseRays, knownNoise: known.reduce( ( s, c ) => s + c.noiseRays, 0 ), first: rep.firstDiffs.slice( 0, 2 ), queries: organ.raycastStats().queries };

	}, env.rust );

	if ( b.queries === 0 ) throw new Error( 'the raycast organ answered no ray' );

	return {
		cases: a.cases + w.cases + b.rays,
		mismatches: a.mismatches + w.mismatches + b.bad,
		maxAbsDiff: Math.max( a.maxAbsDiff, w.maxAbsDiff, b.maxAbsDiff ),
		notes: `harness: ${a.notes}; ${w.notes}; classes: ${b.rays} rays, ${b.hits} hits, ${b.bad} bad, ${b.noise} rays with stock-only noise hits (+${b.knownNoise} in the class built to provoke them)` + ( b.first.length ? ' ' + JSON.stringify( b.first ).slice( 0, 300 ) : '' )
	};

}
