// Component: churn. Burst creation and release of tens of thousands of objects, with and without forced
// collections, every organ exercised in between (pages/churn.js). Wasm memory never shrinks, and slots and arena
// blocks are reclaimed only by FinalizationRegistry callbacks, so this is where a leak, a double free or a late
// finalizer that writes into a recycled slot shows. Graded on the working tree alone (absolute properties):
//
//   - no problem reported by the page (survivors' results unchanged, tags intact, no shared slot, fresh objects
//     clean, no detached view, arena canaries intact)
//   - forced collections: after WARMUP cycles neither the slab memory nor the slots ever handed out grow
//     (FORCED_SLACK of one burst's slots)
//   - V8 collecting when it likes: reported, not graded. The high water then follows V8's major-collection
//     interval, which the page cannot control (measured on hearth: 0.36 to 0.79 of what never reclaiming
//     anything would need, 115 to 282 MB of slab against 24 MB with forced collections). A leak is caught by
//     the next check instead, which does not depend on when V8 collects.
//   - after a last forced collection, the slots still live and the arena bytes still live are back to what they
//     were after warm-up (LIVE_SLACK): what is still held is a leak
import fs from 'node:fs';
import path from 'node:path';
import { launch, serve, GATE_DIR, portAt } from './common.mjs';

export const BURST = { meshes: 12000, groups: 2000, geometries: 2000, materials: 1000 };
export const CYCLES = Number( process.env.GATE_CHURN_CYCLES || 56 ), FORCED = Number( process.env.GATE_CHURN_FORCED || 8 ), WARMUP = 3;
export const FORCED_SLACK = 0.05; // of one burst's slots
export const NATURAL_CAP = 0.6; // of the slots that natural-gc cycles would use if nothing came back
export const LIVE_SLACK = { slots: 256, arena: 1 << 20 };

const mb = b => ( b / 1048576 ).toFixed( 1 ) + ' MB', num = n => Math.round( n ).toLocaleString( 'en-US' );

export async function churn( ctx ) {

	if ( ! fs.existsSync( path.join( ctx.tree, 'src/wasm/slab.js' ) ) ) return { status: 'skip', summary: 'no slab in this tree' };
	const srv = await serve( [ [ '/@gate/', path.join( GATE_DIR, 'pages' ) ], [ '/@head/', ctx.tree ] ], portAt( ctx, 9 ) );
	const browser = await launch( ctx, 'swiftshader', { args: [ '--js-flags=--expose-gc' ] } );
	let r;
	try {

		const page = await browser.newPage();
		await page.goto( `${srv.url}/@gate/organ.html?t=/@head/` );
		r = await page.evaluate( async opts => ( await import( '/@gate/churn.js' ) ).run( '/@head/', opts ), { burst: BURST, cycles: CYCLES, forced: FORCED } );

	} catch ( e ) {

		return { status: 'error', summary: 'the churn page failed: ' + String( e && e.message || e ).split( '\n' )[ 0 ].slice( 0, 300 ) };

	} finally {

		await browser.close();
		srv.close();

	}

	const problems = [ ...r.problems ];
	if ( ! r.info.gc ) problems.push( 'the page has no gc(): --expose-gc did not take' );
	const cy = r.cycles, w = cy[ WARMUP - 1 ];
	const burstSlots = cy[ 1 ].slots - cy[ 0 ].slots; // slots one burst takes when none come back
	const forced = cy.slice( WARMUP, FORCED ), natural = cy.slice( FORCED );
	const hi = ( list, k ) => list.length ? Math.max( ...list.map( c => c[ k ] ) ) : 0;
	const limits = { forcedSlots: w.slots + FORCED_SLACK * burstSlots, forcedMemory: w.memory * 1.1, naturalSlots: w.slots + NATURAL_CAP * natural.length * burstSlots,
		liveSlots: ( w.slots - w.free ) + LIVE_SLACK.slots, liveArena: w.arena + LIVE_SLACK.arena };
	if ( hi( forced, 'slots' ) > limits.forcedSlots ) problems.push( `with forced collections, slots ever handed out grew from ${num( w.slots )} after warm-up to ${num( hi( forced, 'slots' ) )}` );
	if ( hi( forced, 'memory' ) > limits.forcedMemory ) problems.push( `with forced collections, the slab memory grew from ${mb( w.memory )} after warm-up to ${mb( hi( forced, 'memory' ) )}` );
	const notes = [];
	if ( hi( natural, 'slots' ) > limits.naturalSlots ) notes.push( `with V8 collecting on its own, slots ever handed out reached ${num( hi( natural, 'slots' ) )} (limit ${num( limits.naturalSlots )}: ${NATURAL_CAP} of never reclaiming)` );
	const live = r.final.slots - r.final.free;
	if ( live > limits.liveSlots ) problems.push( `after the last collection ${num( live )} slots are still live, ${num( w.slots - w.free )} were after warm-up: ${num( live - ( w.slots - w.free ) )} never came back` );
	if ( r.final.arena > limits.liveArena ) problems.push( `after the last collection ${mb( r.final.arena )} of arena is still live, ${mb( w.arena )} was after warm-up` );

	const objects = CYCLES * ( BURST.meshes + BURST.groups + BURST.geometries + BURST.materials );
	const summary = `${num( objects )} objects in ${CYCLES} bursts (${FORCED} with forced gc): slab memory ${mb( w.memory )} after warm-up, ${mb( hi( forced, 'memory' ) )} forced, ${mb( r.final.memory )} high water; `
		+ `slots ${num( w.slots )} → ${num( hi( natural, 'slots' ) )} (${( ( hi( natural, 'slots' ) - w.slots ) / Math.max( 1, natural.length * burstSlots ) ).toFixed( 2 )} of never reclaiming), ${num( live )} live at the end`
		+ ( problems.length ? `; ${problems.length} problem${problems.length > 1 ? 's' : ''}: ${problems.slice( 0, 3 ).join( '; ' )}` : '; survivors, tags, fresh slots, views and canaries intact' );
	return { status: problems.length ? 'fail' : 'pass', summary, problems, notes, cycles: cy, final: r.final, info: r.info, limits };

}
