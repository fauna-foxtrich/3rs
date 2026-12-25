// 3rs: where the raycast organ and the rays of the picking organ hang. The classes that can be hit import only this
// file; the first Raycaster fills it in (src/wasm/pickrays.js), so a bundle without a Raycaster holds neither organ.
// Until then stock's own loops do the work.

export const pick = { rays: null };

/** three's own raycast functions ( raywalk.js: which kind of test comes first in it ), handed over by the first object of each class. */
export const stockRays = /*@__PURE__*/ new WeakMap();
export const RAY_MESH = 1, RAY_LINE = 2, RAY_POINTS = 3, RAY_OTHER = 4;

// The organ, if `geometry` has at least as many indices (or vertices) as rays.min says for `kind`; else null: stock.
// The hooks ask this before they call: V8 would otherwise inline the glue into three's functions and run out of budget
// for their own loops, which made small inputs up to twice as slow (3rs/reports/picking.md).
export function raysFor( geometry, kind ) {

	const rays = pick.rays;
	if ( rays === null ) return null;
	const a = geometry.index || geometry.attributes.position;
	return a !== undefined && a.count >= rays.min[ kind ] ? rays : null;

}
