// Component 3: differential scenarios, Rust against stock on the same inputs in one page.
//
// Convention (loose on purpose; the harness itself is owned by branch `seam`):
//   file     3rs/diff/<anything>.scenario.mjs, discovered by name, run in alphabetical order
//   exports  name: string
//            async run( page, env ) -> { cases: number, mismatches: number, maxAbsDiff: number, notes?: string }
//   page     a puppeteer Page on a blank same-origin document served from the tree under test. Two copies of the
//            tree are served, so one page can hold two independent module graphs:
//              env.rust  = '/@rust/'   e.g. import( env.rust + 'src/Three.js' )
//              env.stock = '/@stock/'  the same files under another URL
//            In the page, window.__3RS exists before any module loads, and window.__3RS_GATE.use( 'rust' | 'stock' )
//            flips the switch ( __3RS.off = false | true ). Call it before importing a graph and again before each
//            run on it: that is correct whether the organ reads the switch at load or at call time.
//   kernel   the page's calls into wasm are counted from outside (pages/kernel-calls.js). A scenario fails if there were
//            none, or, when it is named after an organ, none to that organ's exports: stock would have been compared with
//            stock. A scenario that runs in processes of its own counts there, fails there, and returns kernelChecked: true.
//   verdict  the scenario decides what a mismatch is (bit-exact unless it documents a tolerance). The gate fails
//            the component if mismatches > 0, if run() throws, or if the result is not of this shape.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { launch, serve, GATE_DIR, portAt } from './common.mjs';

const ORGANS = [ 'cull', 'submit', 'shadow', 'batched', 'geom', 'raycast', 'anim', 'shape', 'solids', 'clips', 'mv', 'parse' ];

export async function differential( ctx ) {

	const dir = path.join( ctx.tree, '3rs/diff' );
	const files = fs.existsSync( dir ) ? fs.readdirSync( dir ).filter( f => f.endsWith( '.scenario.mjs' ) ).sort() : [];
	if ( files.length === 0 ) return { status: 'skip', scenarios: [], summary: 'no 3rs/diff/*.scenario.mjs in this tree' };

	const srv = await serve( [ [ '/', ctx.tree ], [ '/@rust/', ctx.tree ], [ '/@stock/', ctx.tree ], [ '/@gate/', path.join( GATE_DIR, 'pages' ) ] ], portAt( ctx, 4 ), { isolate: true } );
	const browser = await launch( ctx, 'swiftshader' );
	const kernelCalls = fs.readFileSync( path.join( GATE_DIR, 'pages/kernel-calls.js' ), 'utf8' );
	const res = { status: 'pass', scenarios: [], cases: 0, mismatches: 0, maxAbsDiff: 0 };
	try {

		for ( const file of files ) {

			const t0 = Date.now();
			const entry = { file, name: file, cases: 0, mismatches: 0, maxAbsDiff: 0, error: null };
			const page = await browser.newPage();
			try {

				const mod = await import( pathToFileURL( path.join( dir, file ) ).href );
				if ( typeof mod.name !== 'string' || typeof mod.run !== 'function' ) throw new Error( 'module must export `name` (string) and `run` (async function)' );
				entry.name = mod.name;
				await page.evaluateOnNewDocument( kernelCalls );
				await page.evaluateOnNewDocument( () => {

					window.__3RS = window.__3RS || {};
					window.__3RS_GATE = { rust: '/@rust/', stock: '/@stock/', use: v => { window.__3RS.off = ( v === 'stock' ); } };

				} );
				await page.goto( srv.url + '/@gate/blank.html' );
				const timeout = ( mod.timeoutMs || 5 * 60000 );
				const r = await Promise.race( [ mod.run( page, { rust: '/@rust/', stock: '/@stock/', origin: srv.url, tree: ctx.tree } ),
					new Promise( ( _, reject ) => setTimeout( () => reject( new Error( `timed out after ${timeout} ms` ) ), timeout ).unref() ) ] );
				if ( ! r || ! Number.isFinite( r.cases ) || ! Number.isFinite( r.mismatches ) || typeof r.maxAbsDiff !== 'number' ) throw new Error( 'run() must resolve { cases, mismatches, maxAbsDiff }' );
				if ( r.cases === 0 ) throw new Error( 'scenario ran 0 cases' );
				const kernel = entry.kernel = await page.evaluate( () => window.__kernelCalls.take() );
				const organ = mod.name.split( '-' )[ 0 ];
				if ( r.kernelChecked !== true && Object.keys( kernel ).length === 0 ) throw new Error( 'the kernel did not run: no call into any wasm module' );
				if ( ORGANS.includes( organ ) && ! ( kernel[ organ ] > 0 ) ) throw new Error( `the kernel did not run: no call to ${organ}_*, only ${JSON.stringify( kernel )}` );
				Object.assign( entry, { cases: r.cases, mismatches: r.mismatches, maxAbsDiff: r.maxAbsDiff, notes: r.notes } );

			} catch ( e ) {

				entry.error = String( e && e.message || e ).slice( 0, 500 );

			} finally {

				await page.close().catch( () => {} );

			}

			entry.ms = Date.now() - t0;
			res.scenarios.push( entry );
			res.cases += entry.cases; res.mismatches += entry.mismatches;
			if ( entry.maxAbsDiff > res.maxAbsDiff || Number.isNaN( entry.maxAbsDiff ) ) res.maxAbsDiff = entry.maxAbsDiff;
			if ( entry.error || entry.mismatches > 0 ) res.status = 'fail';

		}

	} finally {

		await browser.close();
		srv.close();

	}

	res.summary = `${res.scenarios.length} scenarios, ${res.cases} cases, ${res.mismatches} mismatches, max abs diff ${res.maxAbsDiff}` + ( res.scenarios.some( s => s.error ) ? `, ${res.scenarios.filter( s => s.error ).length} errored` : '' );
	return res;

}
