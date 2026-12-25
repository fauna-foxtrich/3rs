// 3rs organ "submit" (RENDER-SEAM.md §6, §7, stage S5): the per-draw loop of WebGLRenderer.renderObjects for the
// main passes. Kernel: 3rs/kernel/src/submit/ (plan.rs decides, gl.rs encodes). Entry: submitList, called by the
// `renderObjects` wrapper in WebGLRenderer.js (three's loop is `renderObjectsStock`, body unchanged).
//
// A render list is a segment of its DrawItem table's PERM (render.js: opaque 0, transmissive 1, transparent 2). One
// kernel call plans up to FAST_CAP continuation draws of it into a command stream; this loop replays it:
//   STOCK  three's renderObject for the item (layers test, hooks, program, uniforms, state, draw), exactly stock's
//   FAST   a draw that continues the previous draw's run (same material, same program facts, no user code in
//          between): only what stock would emit for it, in stock's order: receiveShadow (if it changed), the
//          modelView / normal / model matrix uploads whose value differs (straight from the kernel's f32 payload),
//          frontFace (through state.setFlipSided), three's bindingStates.setup if the geometry changed, the draw,
//          renderer.info. The object's modelViewMatrix / normalMatrix are published as stock writes them.
//   HEAD   (S8; a FAST word with B_HEAD) a draw that starts a run, its geometry side proved by the plan: three's setProgram
//          (without its three matrix uploads) and state.setMaterial, the rest as FAST. Leaves the caches current.
//   A group of a material array is an item of its own: its draw range (DrawItems GS, GC) goes with each such draw.
//   SYNC   the last FAST draw's 41 values go into the three matrix uniforms' caches, before three code runs again
// Why the GL stream is stock's: RENDER-SEAM §6 (order = PERM = the list; caches coherent at every boundary; the
// continuation lemma).
//
// User code. The plan reads only memory, so it ends where user code can run: after every STOCK the user epoch is
// compared and, if it moved, the rest of the list is planned again (re-synced facts, current camera, current world
// matrices), at most MAX_REPLANS times per list, then the rest is three's loop. Object hooks are not in memory yet
// (SCAFFOLD until S6's hook bits): the replay reads onBeforeRender / onAfterRender of each item it draws (it holds
// the RenderItem anyway); a hooked item is drawn by three, then the facts are read again and the rest is replanned.
// World matrices user code holds (F1, 3rs/reports/held-matrix.md): the plan takes one from the slab where it was found
// equal to the Matrix4 (CF_STALE clear: cull's compare, the rechecks after a sort function of the user's and in the shadow
// pass). Wherever the plan is made again after user code (the epochs moved, a hook ran, a render inside a render) the
// rest of the list's held matrices are compared first (cullHeldRows); a HEAD draw's own after its setProgram (heldMoved).
// Not covered, as for the facts the plan reads: a getter three reads that writes another object's held matrix.
//
// Declining to stock (RENDER-SEAM §6): first a bound with no kernel call (the share of draws whose material is the
// previous draw's caps the FAST share; under DECLINE_SHARE the list is not planned, and is checked again after
// PROBE_EVERY renders). Then per list, a plan whose FAST share stays under DECLINE_SHARE (every draw
// starts a run: `unique`) costs more than it saves; the list then goes to three's loop for PROBE_EVERY renders,
// then is planned once more (one plan; each probe that stays low doubles the wait, to PROBE_MAX). Cull syncs this
// organ's facts (DrawItems.facts) only for a render in which some list of the table will be planned: a declined
// list, an empty one (three does not call renderObjects for it) or one not taken asks for none, so a declined
// table pays what trunk pays (render seam S5 decline report, 3rs/reports/s5-decline.md). Whole lists also go to three's loop when: the organ is off (__3RS.off: true or [ 'submit' ]),
// the kernel is not there yet, the table is not complete for this render (cull did not take it, ArrayCamera / XR),
// the list was edited after the sort (length guard), clipping planes, an override material, a WebGLNodesHandler,
// a replaced renderer.renderBufferDirect, or fewer than MIN_ITEMS items.
//
// Memory (slab.malloc on first use, never moves): a 544-byte parameter block (submit/mod.rs Params), the command
// words (CMD_CAP u32), the f32 payload (41 per FAST) and the f64 values (41 per FAST), for FAST_CAP draws per call:
// about 1 MB. Nothing per object, nothing on import.

import { slab, organOff, worldOfDraw, kF, kSlot, HANDED_WORLD, MEM_U8, MEM_U32, MEM_F64, MEM_F32 } from './slab.js';
import { wholeNumber, drawItemsOf, frameStamp, userEpoch, beforeUserCode, shadowEpoch, G, M, materialFlags, geometryFacts, stockMaterialHook, FL_ESC } from './render.js';
import { stockBeforeRender, stockAfterRender, mvColumn, mvPublishFast, MV_CURRENT, mvSync, kNM } from './mv.js';
import { kReceiveShadow } from './shadow.js';
import { cullHeldRows } from './cull.js';

/** Escape-hatch coverage (3rs/gate/README.md). Unit: one draw item of a main-pass render list. handled: drawn as a
 * FAST continuation or a HEAD draw (decided in the kernel); declined: drawn by three's code (a run start, an item the plan cannot
 * prove, a hooked item, every item of a list not taken). */
export const coverage = { handled: 0, declined: 0 };

export const submitStats = { lists: 0, planned: 0, declinedLists: 0, skipped: 0, probes: 0, crossings: 0, fast: 0, stock: 0, syncs: 0, replans: 0, resyncs: 0, capped: 0, bounded: 0, heads: 0, held: 0, heldLive: 0, heldStale: 0 };

const OP_END = 0, OP_STOCK = 1, OP_FAST = 2, OP_SYNC = 3;
const B_MV = 1, B_NM = 2, B_MM = 4, B_FLIPCHG = 8, B_FLIP = 16, B_GEO = 32, B_DRAW = 64, B_RUN0 = 128, B_PUB = 256, B_HEAD = 1024;
const W = 41;

const MIN_ITEMS = 4;
const MAX_REPLANS = 4;
// Measured (3rs/reports/render-s5.md, "Declining"; runs-L scenes, 10k items, hearth): planning a list costs about
// 80 ns per item; a FAST draw saves about 1.1 us. Planned / declined: x1.03 at FAST share 0, x1.01 at 0.10, x0.97
// at 0.20 (break-even about 0.13). Below this share the list goes to three's loop (margin on the stock side).
const DECLINE_SHARE = 0.15;
// A HEAD draw (S8) saves less than a FAST one: a list without runs is planned if at least this share of it are HEAD draws.
const HEAD_SHARE = 0.6;
const PROBE_EVERY = 60, PROBE_MAX = 480;

let FAST_CAP = 2048, CMD_CAP = 4 * 2048 + 16;
let bP = 0, P = 0, Q = 0, bCMD = 0, CMD = 0, PAY = 0, PUB = 0, ex = null;

const kCtx = Symbol( '3rs_submitProgram' );
let OBR = null, OAR = null, MBR = null;

// three's bindingStates.setup, called so that it is never inlined into the caller. setup inlines needsUpdate, whose
// for-in over program.getAttributes() deoptimizes ("wrong map") about 25 times per render in pristine r187 too (one
// attributes object per program, each its own map). Inlined into a long loop, every such deopt threw the whole loop's
// code away: the loop ran unoptimized until a background recompile, many times a render (Mac multi 10k: renderer
// CPU 40 ms per frame against 20 for three's loop; 3rs/reports/wasm-uploads.md). The call site below has seen two
// function literals (primed with a no-op on first use, enough calls for V8 to have given setupCall its feedback
// vector first), so its feedback is megamorphic and TurboFan keeps it a call.
function setupCall( fn, a, b, c, d, e ) { return fn( a, b, c, d, e ); }
function setupCallNoop() {}
function setupCallPrime() { for ( let i = 0; i < 512; i ++ ) setupCall( setupCallNoop ); }

function init() {

	beforeUserCode( flushOpen );
	setupCallPrime(); // the call site's second function literal (see setupCall)
	const cfg = globalThis.__3RS;
	if ( cfg !== undefined && cfg !== null && ( cfg.submitChunk | 0 ) > 0 ) { FAST_CAP = Math.min( 1 << 16, cfg.submitChunk | 0 ); CMD_CAP = 4 * FAST_CAP + 16; }
	if ( cfg !== undefined && cfg !== null ) cfg.submitStats = submitStats; // bench / test hook: only when the page set __3RS up

	const bytes = 544 + CMD_CAP * 4 + FAST_CAP * W * 4 + FAST_CAP * W * 8 + 16;
	const b = slab.tryMalloc( bytes );
	if ( b === 0 ) return false;
	bP = ( ( b + 7 ) & ~ 7 ) >>> 0; // (above 2 GiB & gives a negative number)
	bCMD = bP + 544;
	const bPAY = bCMD + CMD_CAP * 4, bPUB = ( ( bPAY + FAST_CAP * W * 4 + 7 ) & ~ 7 ) >>> 0;
	P = bP >>> 3; Q = ( bP + 456 ) >>> 2; CMD = bCMD >>> 2; PAY = bPAY >>> 2; PUB = bPUB >>> 3;
	const U32 = MEM_U32;
	U32[ Q + 7 ] = bCMD; U32[ Q + 8 ] = CMD_CAP; U32[ Q + 9 ] = bPAY; U32[ Q + 10 ] = bPUB; U32[ Q + 11 ] = FAST_CAP;
	ex = slab.kernel;
	mvColumn(); // the plan writes the `mv` column (may grow the memory: nothing above holds an array)
	OBR = stockBeforeRender; OAR = stockAfterRender; MBR = stockMaterialHook();
	return true;

}

// Params (submit/mod.rs), u32 fields from Q: 0 items, 1 seg, 2 base, 3 n, 4 from, 5 stamp, 6 cam_mask, 7 cmd,
// 8 cmd_cap, 9 pay, 10 pubm, 11 fast_cap, 12 state, 13 prev_mat, 14 prev_geo, 15 prev_pb, 16 words, 17 nfast,
// 18 nstock, 19 nsync, 20 heads. f64 from P: 0 view[ 16 ], 16 prev[ 41 ].

const SHADOW_MAPS = [ 'sunShadowMap', 'directionalShadowMap', 'spotShadowMap', 'pointShadowMap' ];

// three's three matrix uniforms of a program (SingleUniform: .addr, .cache), looked up once per program
function makeCtx( program ) {

	const u = program.getUniforms(), map = u.map;
	const mv = map.modelViewMatrix, nm = map.normalMatrix, mm = map.modelMatrix;
	let units = 0; // the texture units setProgram gives out at every draw: the shadow maps', arrays one per light
	for ( const name of SHADOW_MAPS ) { const x = map[ name ]; if ( x !== undefined ) units += x.size !== undefined ? x.size : 1; }
	return program[ kCtx ] = {
		u, units,
		mvU: mv !== undefined ? mv : null, nmU: nm !== undefined ? nm : null, mmU: mm !== undefined ? mm : null,
		mv: mv !== undefined ? mv.addr : null, nm: nm !== undefined ? nm.addr : null, mm: mm !== undefined ? mm.addr : null
	};

}

// the caches hold FAST draw k's values (what stock's arraysEqual / copyArray would have left there)
function syncCaches( ctx, k ) {

	const F64 = MEM_F64, b = PUB + k * W;
	let c;
	runCtx = null;
	if ( ctx.mvU !== null ) { c = ctx.mvU.cache; for ( let j = 0; j < 16; j ++ ) c[ j ] = F64[ b + j ]; }
	if ( ctx.nmU !== null ) { c = ctx.nmU.cache; for ( let j = 0; j < 9; j ++ ) c[ j ] = F64[ b + 16 + j ]; }
	if ( ctx.mmU !== null ) { c = ctx.mmU.cache; for ( let j = 0; j < 16; j ++ ) c[ j ] = F64[ b + 25 + j ]; }
	submitStats.syncs ++;

}

// F1. A HEAD draw of an object whose world Matrix4 user code holds: setProgram may have run code the epoch does not
// count (a getter of the material's) that wrote it; stock reads it there for modelMatrix. Compared with the values the
// plan used ( F64 at `b`; !== as cull compares ). One HEAD in a run: cheap, unlike a compare at every draw
// (3rs/reports/held-matrix.md, "Cost").
function heldMoved( o, b ) {

	const m = o[ kSlot ].mw;
	if ( m === null ) return true;
	const e = m.elements, F64 = MEM_F64;
	for ( let j = 0; j < 16; j ++ ) if ( e[ j ] !== F64[ b + j ] ) return true;
	return false;

}

// A matrix uniform of a HEAD draw: WebGLUniforms' setValueM4 / setValueM3 ( arraysEqual, upload, copyArray ) with the kernel's
// values: f64 at `b` for the compare and the cache, f32 at `p` for the upload.
function headMatrix( gl, u, n, b, p ) {

	const c = u.cache, F64 = MEM_F64;
	let j = c.length === n ? 0 : n + 1;
	while ( j < n && c[ j ] === F64[ b + j ] ) j ++;
	if ( j === n ) return;
	if ( n === 16 ) gl.uniformMatrix4fv( u.addr, false, MEM_F32, p, 16 ); else gl.uniformMatrix3fv( u.addr, false, MEM_F32, p, 9 );
	for ( j = 0; j < n; j ++ ) c[ j ] = F64[ b + j ];

}

// The rest of a HEAD draw whose setProgram ran user code (onBeforeCompile, texture.onUpdate, ...): that code may have changed
// anything the plan read, so the matrices are the objects' own and the draw is renderBufferDirect's for a Mesh, read
// live. `cw` is what stock took before setProgram.
function headLive( R, ctx, o, geometry, group, material, program, cw ) {

	const gl = R.gl, state = R.state;
	const mv = mvSync( o, true );
	if ( ctx.mvU !== null ) ctx.mvU.setValue( gl, mv );
	if ( ctx.nmU !== null ) ctx.nmU.setValue( gl, o[ kNM ] );
	if ( ctx.mmU !== null ) ctx.mmU.setValue( gl, worldOfDraw( o ) );
	state.setMaterial( material, cw );

	const wire = material.wireframe === true, f = wire ? 2 : 1;
	let index = geometry.index;
	if ( wire ) { index = R.geometries.getWireframeAttribute( geometry ); if ( index === undefined ) return; }
	const range = geometry.drawRange, position = geometry.attributes.position;
	let start = range.start * f, end = ( range.start + range.count ) * f;
	if ( group !== null ) { start = Math.max( start, group.start * f ); end = Math.min( end, ( group.start + group.count ) * f ); }
	if ( index !== null ) { start = Math.max( start, 0 ); end = Math.min( end, index.count ); }
	else if ( position !== undefined && position !== null ) { start = Math.max( start, 0 ); end = Math.min( end, position.count ); }
	const count = end - start;
	if ( count < 0 || count === Infinity ) return;
	R.bindingStates.setup( o, material, program, geometry, index );
	drawLive( R, material, index, start, count );

}

// three's draw call after a setup in which user code ran: it reads the material's wireframe again there
function drawLive( R, material, index, start, count ) {

	const gl = R.gl, info = R.info.render, wire = material.wireframe === true, mode = wire ? 1 : 4;
	if ( wire ) R.state.setLineWidth( material.wireframeLinewidth * R.getTargetPixelRatio() );
	if ( index !== null ) { const a = R.attributes.get( index ); gl.drawElements( mode, count, a.type, start * a.bytesPerElement ); } else gl.drawArrays( mode, start, count );
	info.calls ++;
	if ( wire ) info.lines += count / 2; else info.triangles += count / 3;

}

// resync's reads and writes, one pass
function resyncRows( t, list, base, from, n ) {

	const stamp = t.stamp, PERM = t.PERM + base, LF = t.LF, GEO = t.GEO, MAT = t.MAT, GS = t.GS, GC = t.GC;
	let pm = - 1, pg = - 1;

	for ( let i = from; i < n; i ++ ) {

		const U32 = MEM_U32, row = U32[ PERM + i ];
		if ( ( MEM_U8[ LF + row ] & FL_ESC ) !== 0 ) continue;
		const ms = U32[ MAT + row ], gs = U32[ GEO + row ];
		// the object has another geometry than the one the list draws: three builds a program from the object's and compares it
		// with the list's, so such a draw is three's and starts no run
		if ( gs !== 0 && list[ i ].object.geometry !== list[ i ].geometry ) { MEM_U32[ GEO + row ] = 0; continue; }
		const group = list[ i ].group;
		if ( group !== null && gs !== 0 ) { const s = wholeNumber( group.start ), c = wholeNumber( group.count ); MEM_U32[ GS + row ] = s; MEM_U32[ GC + row ] = c; }
		if ( ms !== pm && ms !== 0 ) { pm = ms; const f = materialFlags( list[ i ].material ); MEM_U32[ M.FLAGS.at( ms ) ] = f; MEM_U32[ M.STAMP.at( ms ) ] = stamp; }

		if ( gs !== pg && gs !== 0 ) {

			pg = gs;
			const g = list[ i ].geometry, f = geometryFacts( g, G.DRAW.at( gs ) );
			MEM_U32[ G.FLAGS.at( gs ) ] = f;
			const s = g.boundingSphere;
			if ( s !== null && s !== undefined ) {

				const c = s.center, x = + c.x, y = + c.y, z = + c.z, r = + s.radius, p = G.SPHERE.at( gs );
				MEM_F64[ p ] = x; MEM_F64[ p + 1 ] = y; MEM_F64[ p + 2 ] = z; MEM_F64[ p + 3 ] = r; MEM_U32[ G.STAMP.at( gs ) ] = stamp;

			}

		}

	}

}

// The facts of the rows at positions [ from, n ) again, for this render's stamp: user code ran since cull's sync
// (or cull did not sync them: the list was declined last render). Rows hold what stock fixed at push time, so the
// resources are the RenderItems' own.
function resync( t, l, list, base, from, n ) {

	// The facts are user-reachable properties: a getter may allocate and grow the memory, after which writes through
	// arrays fetched before it are lost. Values are read into locals before the (live) array they go to is named.
	resyncRows( t, list, base, from, n );

	// valid for this list's rows only (cull's whole-table sync is t.factsAt): another list of the table re-reads its own
	// and from this row on: a transmission pass and the main pass draw the same list, and the second starts at its top again
	t.fAt[ l ] = t.stamp; t.fEp[ l ] = userEpoch; t.fSh[ l ] = shadowEpoch; t.fRow[ l ] = from;
	submitStats.resyncs ++;

}

// list l's facts hold: synced at this render (by cull for the table, or re-read for the list) with no user code since
function factsValid( t, l, from ) {

	const st = t.stamp;
	return ( t.factsAt === st && t.factsEpoch === userEpoch && t.factsShadow === shadowEpoch ) ||
		( t.fAt[ l ] === st && t.fRow[ l ] <= from && t.fEp[ l ] === userEpoch && t.fSh[ l ] === shadowEpoch );

}

// user code the epoch does not count (an object or material hook) may have run: every list re-reads its facts
function factsStale( t ) {

	t.factsAt = 0; const a = t.fAt; a[ 0 ] = a[ 1 ] = a[ 2 ] = 0;

}

// __3RS.submitDecline === false (tests, the threshold bench): never decline a list. Read when a plan comes out low.
function noDecline() { const c = globalThis.__3RS; return c !== undefined && c !== null && c.submitDecline === false; }

// rows of the segment that may be HEAD draws: the cull kernel wrote them, for a plain object ( GEO 0: sprites, skinned,
// instanced, batched; the plan leaves them to three )
function kernelRows( t, base, n ) {

	if ( organOff( 'submithead' ) ) return 0;
	let c = 0;
	for ( let i = t.PERM + base, e = i + n; i < e; i ++ ) { const row = MEM_U32[ i ]; if ( ( MEM_U8[ t.LF + row ] & FL_ESC ) === 0 && MEM_U32[ t.GEO + row ] !== 0 ) c ++; }
	return c;

}

function declineList( n, t ) {

	if ( t !== null ) factsStale( t ); // three's loop draws this list: its object / material hooks are not seen by the
	// epoch, so a list of this table planned after it re-reads its facts (resync)
	coverage.declined += n;
	submitStats.declinedLists ++;
	return false;

}

/**
 * 3RS-HOOK (WebGLRenderer.renderObjects, for a render the cull organ declined): what submitList does with a list when
 * its lists have no DrawItem table live, without entering it. The caller runs three's loop.
 */
export function submitDeclined( n ) {

	const cfg = globalThis.__3RS; // organOff( 'submit' ) where it can say yes: with no kernel, slab.kernel is null as well
	if ( slab.kernel === null || ( cfg !== undefined && cfg !== null && organOff( 'submit' ) ) ) return;
	submitStats.lists ++;
	coverage.declined += n;
	submitStats.declinedLists ++;

}

/**
 * 3RS-HOOK (WebGLRenderer.renderObjects wrapper): draws `list` (one of `lists`' three arrays) as three's loop would.
 * `R` holds the renderer's internals; `gated`: a whole-list reason to stay stock (clipping, override material,
 * nodes handler, patched renderBufferDirect). Returns false if not taken (the caller runs three's loop).
 */
export function submitList( R, list, lists, scene, camera, gated ) {

	const cfg = globalThis.__3RS; // as in submitDeclined
	if ( slab.kernel === null || ( cfg !== undefined && cfg !== null && organOff( 'submit' ) ) ) return false;
	submitStats.lists ++;

	const n = list.length;
	const t = drawItemsOf( lists );
	let l = - 1;
	if ( t !== null && t.perm === true ) l = list === lists.opaque ? 0 : ( list === lists.transmissive ? 1 : ( list === lists.transparent ? 2 : - 1 ) );
	if ( l < 0 || t.len[ l ] !== n || gated === true || n < MIN_ITEMS || t.stamp === 0 || frameStamp( t.depth ) !== t.stamp ) {

		// a list not taken wants no facts: cull's sync of them is for lists this organ plans (if it is planned
		// again, the replay re-reads its rows' facts itself: resync)
		if ( l >= 0 && t.facts === true ) { if ( t.sub === null ) t.facts = false; else { const w = t.sub.want; w[ l ] = false; t.facts = w[ 0 ] || w[ 1 ] || w[ 2 ]; } }
		return declineList( n, t );

	}

	// decline-to-stock, per list of this table. `want`: cull syncs this organ's facts at the next render (some list
	// is planned then). A list that is never planned (three skips empty lists) never asks for them.
	let sub = t.sub;
	if ( sub === null ) sub = t.sub = { skip: [ 0, 0, 0 ], low: [ 0, 0, 0 ], want: [ false, false, false ], wait: [ PROBE_EVERY, PROBE_EVERY, PROBE_EVERY ] };

	if ( sub.skip[ l ] > 0 ) {

		sub.skip[ l ] --; // at 0 the next render probes: the replay re-reads its rows' facts itself (resync)
		submitStats.skipped ++;
		return declineList( n, t );

	}

	const len = t.len, base = l === 0 ? 0 : ( l === 1 ? len[ 0 ] : len[ 0 ] + len[ 1 ] );

	// The cheap check before any planning: every draw whose material differs from the previous draw's starts a run
	// (a STOCK draw), so 1 - runs / n bounds the FAST share from above. Below DECLINE_SHARE the list is not planned:
	// no kernel call, no facts, nothing written to its resources or its objects (3rs/reports/s5-decline.md).
	// Only where the list is not already planning well (first render, a probe): a planned list's own share decides.
	if ( sub.want[ l ] === false && noDecline() === false ) {

		let runs = 0, prev = null;
		for ( let i = 0; i < n; i ++ ) { const m = list[ i ].material; if ( m !== prev ) { runs ++; prev = m; } }
		if ( 1 - runs / n < DECLINE_SHARE && kernelRows( t, base, n ) / n < HEAD_SHARE ) {

			sub.skip[ l ] = PROBE_EVERY; sub.low[ l ] = 0;
			submitStats.bounded ++;
			return declineList( n, t );

		}

	}

	if ( bP === 0 && init() === false ) return declineList( n, t );

	let fast;
	try { fast = replay( R, t, l, base, list, scene, camera, organOff( 'submithead' ) === false ); } catch ( e ) { flushThrown(); throw e; }
	coverage.handled += fast + lastHeads;
	coverage.declined += n - fast - lastHeads;
	submitStats.fast += fast; submitStats.heads += lastHeads; submitStats.stock += lastStock;

	// two low plans in a row (a table's first render is all stock-built rows, so one is no evidence); a probe after
	// a decline is one plan (its rows are the kernel's), and each probe that stays low doubles the wait (to
	// PROBE_MAX): a list whose materials are all distinct pays a plan about once every 8 s at 60 fps
	if ( fast / n < DECLINE_SHARE && ( fast + lastHeads ) / n < HEAD_SHARE && noDecline() === false ) {

		if ( ++ sub.low[ l ] >= 2 ) {

			const wt = sub.wait[ l ];
			sub.low[ l ] = 1; sub.skip[ l ] = wt; sub.wait[ l ] = Math.min( wt * 2, PROBE_MAX ); sub.want[ l ] = false;
			t.facts = sub.want[ 0 ] || sub.want[ 1 ] || sub.want[ 2 ];
			submitStats.probes ++;

		}

	} else {

		sub.low[ l ] = 0; sub.wait[ l ] = PROBE_EVERY;
		if ( sub.want[ l ] === false ) { sub.want[ l ] = true; t.facts = true; }

	}
	submitStats.planned ++;
	return true;

}

// A render started from user code inside a replay (a mirror's onBeforeRender, an upload callback) plans its own lists with the
// same parameter block, command words and payload. So nothing the outer replay reads from them may be read after user code ran:
// planSeq says that a plan was made since this replay's own; and while the matrix caches are behind (inside a run,
// where user code can still run in three's setup), ctx and draw number are here, for userCode() to bring them up to date first.
let planSeq = 0;

// The caches are behind: they belong to runCtx, whose draw runK is under way, and upK is the last draw whose matrices are all
// uploaded. null whenever they are current (syncCaches).
let runCtx = null, runK = 0, upK = 0;

function flushOpen() { if ( runCtx !== null ) syncCaches( runCtx, runK ); }

// Something threw in the middle of a replay (a GL wrapper that checks, a broken attribute): whoever goes on rendering must find
// in the caches what GL has. Done here, outside replay(), whose loop a try would cost.
function flushThrown() {

	const c = runCtx;
	if ( c === null ) return;
	syncCaches( c, runK );
	// one of the uploads themselves: what GL has is not known, so each matrix is uploaded again (an empty cache equals no value)
	if ( upK !== runK ) for ( const u of [ c.mvU, c.nmU, c.mmU ] ) if ( u !== null ) u.cache.length = 0;

}

// plans and replays the segment; returns the number of FAST draws ( lastHeads: of HEAD draws, lastStock: of three's )
let lastHeads = 0, lastStock = 0;

function replay( R, t, l, base, list, scene, camera, heads ) {

	const gl = R.gl, state = R.state, bindingStates = R.bindingStates, properties = R.properties, attributes = R.attributes;
	const renderObject = R.renderObject, info = R.info.render;
	const n = list.length;
	let cl = camera.layers;

	let U32 = MEM_U32;
	U32[ Q + 12 ] = 0;

	let from = 0, replans = 0, nFast = 0, nStock = 0, nHead = 0;
	// the run being replayed: what B_RUN0 / B_GEO / B_DRAW looked up
	let material = null, mp = null, program = null, ctx = null, geometry = null;
	let indexed = false, type = 0, bpe = 0, dStart = 0, dCount = 0;

	// One loop, not a plan loop around a command loop. V8 compiles a hot replay by OSR at the loop it is running, and
	// leaving an OSR'd inner loop for an outer one deoptimizes the function (Maglev: "exit from OSR'd inner loop"); a
	// 10k list is 5 plans, so that was a deopt and a background recompile of replay about every render
	// (3rs/reports/wasm-uploads.md).
	let plan = true, epoch0 = 0, seq = 0, w = 0, k = 0, pending = false, last = - 1;

	for ( ; ; ) {

		if ( plan === true ) {

			if ( from >= n ) break;

			if ( replans > MAX_REPLANS || list.length !== n || R.state !== state ) {

				// mv's cap: the rest is three's loop (also if user code changed the list's length, or had the context restored: R is new)
				submitStats.capped ++;
				for ( let i = from, il = list.length; i < il; i ++ ) {

					const it = list[ i ], o = it.object;
					if ( o.layers.test( camera.layers ) ) { renderObject( o, scene, camera, it.geometry, it.material, it.group ); nStock ++; }

				}

				break;

			}

			// facts are valid while no user code ran since they were synced (R3); re-read the rest of the list if it did
			const valid = factsValid( t, l, from );
			// F1: so are the held world matrices that cull (or the shadow pass) found equal to the slab
			// (whether or not cull saw any held: a draw hook may be the first to read a matrix, and write it)
			if ( valid === false || replans > 0 ) submitStats.heldStale += cullHeldRows( list, from, n );
			if ( valid === false ) resync( t, l, list, base, from, n );

			// the view block: stock reads camera.matrixWorldInverse at every draw, and a hook may move the camera
			// (the camera's properties first: a getter there may allocate and grow the memory)
			cl = camera.layers; // a hook may have given it another one
			const ce = camera.matrixWorldInverse.elements, mask = cl.mask | 0, F64 = MEM_F64;
			for ( let j = 0; j < 16; j ++ ) F64[ P + j ] = ce[ j ];
			U32 = MEM_U32;
			// all of them at every plan: a render inside a draw hook (a mirror) has planned its own lists with this block
			U32[ Q ] = t.h; U32[ Q + 1 ] = l; U32[ Q + 2 ] = base; U32[ Q + 3 ] = n; U32[ Q + 5 ] = t.stamp; U32[ Q + 20 ] = heads ? 1 : 0;
			U32[ Q + 4 ] = from; U32[ Q + 6 ] = mask;

			ex.submit_plan( bP );
			slab.crossings ++; submitStats.crossings ++;
			epoch0 = userEpoch; seq = ++ planSeq;
			w = CMD; k = 0; pending = false; last = - 1;
			plan = false;

		}

		const word = MEM_U32[ w ], op = word & 255;

		if ( op === OP_FAST ) {

			const pos = word >>> 8, bits = MEM_U32[ w + 1 ];
			w += 2;
			if ( ( bits & B_DRAW ) !== 0 ) { dStart = MEM_U32[ w ]; dCount = MEM_U32[ w + 1 ]; w += 2; }
			const it = list[ pos ], o = it.object;

			if ( o.onBeforeRender !== OBR || o.onAfterRender !== OAR ) {

				// SCAFFOLD (S6: hook bits by accessor): a hook the plan could not see. Three draws it; the rest is replanned.
				if ( pending ) syncCaches( ctx, last );
				renderObject( o, scene, camera, it.geometry, it.material, it.group );
				factsStale( t ); // the hook may have changed anything the facts say: read them again (not a global epoch bump:
				// trunk's loop runs object hooks without one, and shadowBegin would take the next shadow pass stock)
				nStock ++;
				from = pos + 1; replans ++; submitStats.replans ++; MEM_U32[ Q + 12 ] = 0;
				plan = true; continue;

			}

			// F1: a world matrix held by user code, drawn from the slab (found equal at the last compare: see the header)
			const hw = ( MEM_U8[ o[ kF ] + 1 ] & HANDED_WORLD ) !== 0;
			if ( hw === true ) submitStats.held ++;

			const head = ( bits & B_HEAD ) !== 0;

			if ( ( bits & B_RUN0 ) !== 0 ) {

				material = it.material;
				mp = properties.get( material );
				program = mp.currentProgram;
				ctx = program[ kCtx ];
				if ( ctx === undefined ) ctx = makeCtx( program );

			}

			// setProgram, as stock runs it for a continuation draw
			if ( head === false ) {

				if ( mp === null ) mp = properties.get( material ); // the first after a HEAD
				const rs = o[ kReceiveShadow ]; // the accessor's own field: the plan made objects with a shadowed accessor STOCK (SF_BLIND)
				if ( mp.receiveShadow !== rs ) { mp.receiveShadow = rs; ctx.u.setValue( gl, 'receiveShadow', rs ); }

			}

			// publication at the stock moment (RENDER-SEAM S4 mirrors): the kernel wrote the slot's `mv` column where
			// it was free (or found these exact bits there), so making the two matrices public is setting the C bits
			if ( ( bits & B_PUB ) === 0 ) { const f = o[ kF ] + 3, s = MEM_U8[ f ]; if ( ( s & MV_CURRENT ) !== MV_CURRENT ) MEM_U8[ f ] = s | MV_CURRENT; } else mvPublishFast( o, PUB + k * W );

			const pay = PAY + k * W;

			if ( head === true ) {

				// S8: three's program and material state; the matrices, front face, range are the plan's
				material = it.material; mp = null;
				program = R.setProgram( camera, scene, it.geometry, material, o, true );
				ctx = program[ kCtx ];
				if ( ctx === undefined ) ctx = makeCtx( program );

				// ( held: setProgram's user code may have written it; stock reads it there for modelMatrix, after modelViewMatrix )
				if ( userEpoch !== epoch0 || planSeq !== seq || ( hw === true && heldMoved( o, PUB + k * W + 25 ) && ++ submitStats.heldLive > 0 ) ) {

					if ( planSeq !== seq ) factsStale( t );
					headLive( R, ctx, o, it.geometry, it.group, material, program, ( bits & B_FLIP ) !== 0 );
					o.onAfterRender( R.renderer, scene, camera, it.geometry, material, it.group ); // that code may have given the object one
					nHead ++; from = pos + 1; replans ++; submitStats.replans ++; MEM_U32[ Q + 12 ] = 0;
					plan = true; continue;

				}

				const b = PUB + k * W;
				if ( ctx.mvU !== null ) headMatrix( gl, ctx.mvU, 16, b, pay );
				if ( ctx.nmU !== null ) headMatrix( gl, ctx.nmU, 9, b + 16, pay + 16 );
				if ( ctx.mmU !== null ) headMatrix( gl, ctx.mmU, 16, b + 25, pay + 25 );
				state.setMaterial( material, ( bits & B_FLIP ) !== 0 );

			}

			// ( units: stock's setProgram counts them from 0 at each draw. What the last draw of a frame leaves is where a render
			// inside the next frame, a PMREM made in setProgram among them, puts the counter back to )
			if ( head === false ) { if ( pending === false ) { runCtx = ctx; R.textures.setTextureUnits( ctx.units ); } runK = k; } // from here on the caches are behind

			if ( ( bits & B_MV ) !== 0 && ctx.mv !== null ) gl.uniformMatrix4fv( ctx.mv, false, MEM_F32, pay, 16 );
			if ( ( bits & B_NM ) !== 0 && ctx.nm !== null ) gl.uniformMatrix3fv( ctx.nm, false, MEM_F32, pay + 16, 9 );
			if ( ( bits & B_MM ) !== 0 && ctx.mm !== null ) gl.uniformMatrix4fv( ctx.mm, false, MEM_F32, pay + 25, 16 );
			upK = k;

			// setMaterial: only the front face can change within a run
			if ( ( bits & B_FLIPCHG ) !== 0 ) state.setFlipSided( ( bits & B_FLIP ) !== 0 );

			let bind = null, index = null; // S8 (bind.js): the state's record names the index's buffer
			if ( ( bits & B_GEO ) !== 0 ) {

				geometry = it.geometry; index = geometry.index; // three reads the index once, before setup
				// an upload callback in there finds the caches current ( flushOpen )
				bind = setupCall( bindingStates.setup, o, material, program, geometry, index ).b;

			}

			if ( ( bits & B_DRAW ) !== 0 ) {

				if ( ( bits & B_GEO ) === 0 ) { geometry = it.geometry; index = geometry.index; }
				indexed = index !== null;
				// ( bind.index: a render in an upload callback may leave another state bound )
				if ( indexed ) { const a = bind !== null && bind.index === index ? bind.ib : attributes.get( index ); type = a.type; bpe = a.bytesPerElement; }

			}

			if ( ( bits & B_GEO ) !== 0 && userEpoch !== epoch0 ) drawLive( R, material, index, dStart, dCount );
			else {

				if ( indexed ) gl.drawElements( 4, dCount, type, dStart * bpe ); else gl.drawArrays( 4, dStart, dCount );
				info.calls ++;
				info.triangles += dCount / 3;

			}


			if ( head === true ) { pending = false; nHead ++; } else { pending = true; nFast ++; }
			last = k; k ++;

			if ( ( bits & B_GEO ) !== 0 && ( userEpoch !== epoch0 || planSeq !== seq ) ) {

				o.onAfterRender( R.renderer, scene, camera, it.geometry, material, it.group ); // (as above)
				if ( planSeq !== seq ) factsStale( t );
				// an attribute's onUploadCallback ran inside setup ( flushOpen wrote the caches before it ): the rest is replanned
				from = pos + 1; replans ++; submitStats.replans ++; MEM_U32[ Q + 12 ] = 0;
				plan = true; continue;

			}

		} else if ( op === OP_STOCK ) {

			const pos = word >>> 8;
			w ++;
			const it = list[ pos ], o = it.object;

			if ( o.layers.test( cl ) ) {

				const m = it.material;
				const hooked = o.onBeforeRender !== OBR || o.onAfterRender !== OAR || m.onBeforeRender !== MBR; // user code runs in there
				renderObject( o, scene, camera, it.geometry, m, it.group );
				nStock ++;

				if ( hooked || userEpoch !== epoch0 || planSeq !== seq ) {

					if ( hooked || planSeq !== seq ) factsStale( t );

					from = pos + 1; replans ++; submitStats.replans ++; MEM_U32[ Q + 12 ] = 0;
					plan = true; continue;

				}

			}

		} else if ( op === OP_SYNC ) {

			syncCaches( ctx, word >>> 8 );
			pending = false;
			w ++;

		} else {

			// END: the plan stopped (payload full) or the list is done; its carry goes on in the next call
			from = MEM_U32[ Q + 4 ];
			plan = true;

		}

	}

	// the counts are added by the caller: code after the loop has no type feedback when V8 compiles the loop by OSR, so a
	// property access here is a deopt at the end of the list (88 in 450 renders of unique 10k)
	lastHeads = nHead; lastStock = nStock;
	return nFast;

}
