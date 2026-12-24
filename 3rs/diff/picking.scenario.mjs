// gate entry for the picking organ (rays and bounding volumes stock's loops still computed): scenarios/picking.js, with no
// minimum sizes
import { gateRun } from './gate.mjs';
export const name = 'picking';
export async function run( page, env ) {

	const a = await gateRun( page, env, { scenarios: [ 'picking.js' ], seeds: 8, cfg: { alwaysWasm: true } } );
	const handled = await page.evaluate( async base => ( await import( base + 'src/wasm/pickrays.js' ) ).coverage.handled, env.rust );
	if ( handled < 1000 ) throw new Error( `the picking organ handled ${ handled } calls` );
	a.notes += `; ${ handled } calls handled`;
	return a;

}
