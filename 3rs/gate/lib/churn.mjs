// Component: churn. Burst creation and release of tens of thousands of objects, with and without forced
// collections, every organ exercised in between (pages/churn.js). Wasm memory never shrinks, and slots and arena
// blocks are reclaimed only by FinalizationRegistry callbacks, so this is where a leak, a double free or a late
// finalizer that writes into a recycled slot shows. Graded on the working tree alone (absolute properties):
//
//   - no problem reported by the page (survivors' results unchanged, tags intact, no shared slot, fresh objects
//     clean, no detached view, arena canaries intact)
//   - forced collections (each collected until nothing more comes back, see settle() in the page): after WARMUP
//     cycles the slots ever handed out do not grow by more than FORCED_SLACK of one burst's slots, and the heap's
//     high water stays within what those slots and the layout can need (heapBound below). The memory itself is
//     not graded: it grows in steps of a quarter whenever the heap passes it, so whether a step happens depends on
//     where warm-up happened to leave the heap under the last step (S1 failed churn on 175 KB of new resource-space
//     blocks with no leak at all). It is reported.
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
export const LIVE_SLACK = { slots: 256, arena: 256 << 10 };
// LIVE_SLACK.arena: measured with settled collections, the burst scoped to its own function and the final state
// taken as the forced cycles are (renderer alive, a frame without the burst), 32 runs at fix/robust on trunk dcc5e35:
// live arena 2,282,304 B after warm-up and 2,255,936 B at the end in 32 of 32, live slots 40 in 32 of 32, heap
// high water forced = after warm-up (13.2 MB, bound 13.5 MB). On 939eac4 the old check (one gc(), 1 MB slack) failed
// 1 of 32: finalizers still pending. 256 KB is a leak of 4.6 KB per burst over 56 bursts; a batched block per burst
// that is never freed (10 KB) leaves 0.55 MB and fails.

// The heap's high water after warm-up may grow by: the object slot blocks that the slots FORCED_SLACK allows
// would add, one block of each resource space (a space's live count at a burst's peak depends on finalizer
// order, and its blocks are 1,024 slots of every column of the space), and LIVE_SLACK.arena of arena rounding
// and fragmentation (the same bytes the leak check tolerates). Each term is read from the slab (slabStats), so
// a layout change (wider rows, a new space) moves the bound with it and a leak still does not fit.
export function heapBound( w, burstSlots ) {

	const objectBlocks = Math.max( 0, Math.ceil( ( w.slots + FORCED_SLACK * burstSlots ) / w.slotsPerBlock ) - w.blocks );
	const spaceBlocks = ( w.spaces || [] ).reduce( ( a, sp ) => a + sp.blockBytes, 0 );
	return { limit: w.heapHigh + objectBlocks * w.blockBytes + spaceBlocks + LIVE_SLACK.arena, objectBlocks, objectBlockBytes: w.blockBytes, spaceBlockBytes: spaceBlocks, arena: LIVE_SLACK.arena };

}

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
	// slots one burst takes when none come back: the first burst's, from the survivors-only start (a tree whose page
	// predates `start`: the second burst's, which before the burst was scoped to its own function took fresh slots)
	const burstSlots = r.start ? cy[ 0 ].slots - ( r.start.slots - r.start.free ) : cy[ 1 ].slots - cy[ 0 ].slots;
	const forced = cy.slice( WARMUP, FORCED ), natural = cy.slice( FORCED );
	const hi = ( list, k ) => list.length ? Math.max( ...list.map( c => c[ k ] ) ) : 0;
	const hasHeap = typeof w.heapHigh === 'number' && typeof w.blockBytes === 'number'; // a tree whose slabStats predates heapHigh: the old memory check
	const bound = hasHeap ? heapBound( w, burstSlots ) : null;
	const limits = { forcedSlots: w.slots + FORCED_SLACK * burstSlots, forcedHeap: bound && bound.limit, heapBound: bound, forcedMemory: hasHeap ? null : w.memory * 1.1,
		naturalSlots: w.slots + NATURAL_CAP * natural.length * burstSlots, liveSlots: ( w.slots - w.free ) + LIVE_SLACK.slots, liveArena: w.arena + LIVE_SLACK.arena };
	if ( hi( forced, 'slots' ) > limits.forcedSlots ) problems.push( `with forced collections, slots ever handed out grew from ${num( w.slots )} after warm-up to ${num( hi( forced, 'slots' ) )}` );
	if ( hasHeap && hi( forced, 'heapHigh' ) > limits.forcedHeap ) problems.push( `with forced collections, the heap's high water grew from ${mb( w.heapHigh )} after warm-up to ${mb( hi( forced, 'heapHigh' ) )}, more than ${mb( limits.forcedHeap )} (${bound.objectBlocks} object blocks of ${num( bound.objectBlockBytes )} B, a block of each space ${num( bound.spaceBlockBytes )} B, arena ${num( bound.arena )} B)` );
	if ( ! hasHeap && hi( forced, 'memory' ) > limits.forcedMemory ) problems.push( `with forced collections, the slab memory grew from ${mb( w.memory )} after warm-up to ${mb( hi( forced, 'memory' ) )}` );
	const notes = [];
	if ( hi( natural, 'slots' ) > limits.naturalSlots ) notes.push( `with V8 collecting on its own, slots ever handed out reached ${num( hi( natural, 'slots' ) )} (more than ${NATURAL_CAP} of never reclaiming; reported, not graded)` );
	const live = r.final.slots - r.final.free;
	if ( live > limits.liveSlots ) problems.push( `after the last collection ${num( live )} slots are still live, ${num( w.slots - w.free )} were after warm-up: ${num( live - ( w.slots - w.free ) )} never came back` );
	if ( r.final.arena > limits.liveArena ) problems.push( `after the last collection ${mb( r.final.arena )} of arena is still live, ${mb( w.arena )} was after warm-up` );

	const objects = CYCLES * ( BURST.meshes + BURST.groups + BURST.geometries + BURST.materials );
	const summary = `${num( objects )} objects in ${CYCLES} bursts (${FORCED} with forced gc): slab memory ${mb( w.memory )} after warm-up, ${mb( hi( forced, 'memory' ) )} forced, ${mb( r.final.memory )} high water; `
		+ ( hasHeap ? `heap ${mb( w.heapHigh )} after warm-up, ${mb( hi( forced, 'heapHigh' ) )} forced (bound ${mb( limits.forcedHeap )}); ` : '' )
		+ `slots ${num( w.slots )} → ${num( hi( natural, 'slots' ) )} (${( ( hi( natural, 'slots' ) - w.slots ) / Math.max( 1, natural.length * burstSlots ) ).toFixed( 2 )} of never reclaiming), ${num( live )} live at the end`
		+ ( problems.length ? `; ${problems.length} problem${problems.length > 1 ? 's' : ''}: ${problems.slice( 0, 3 ).join( '; ' )}` : '; survivors, tags, fresh slots, views and canaries intact' );
	return { status: problems.length ? 'fail' : 'pass', summary, problems, notes, cycles: cy, final: r.final, info: r.info, limits };

}
