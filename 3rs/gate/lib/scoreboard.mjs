// scoreboard.json -> scoreboard.md. The first lines are written for a stranger: verdict, then two numbers.
import { STOCK_REVISION } from '../../stock.mjs';
const ICON = { pass: 'PASS', fail: 'FAIL', error: 'ERROR', skip: 'skip', declared: 'DIFFERS (declared)', inconclusive: 'INCONCLUSIVE' };
const n = x => x === null || x === undefined ? 'n/a' : x.toLocaleString( 'en-US' );
const ms = x => x === null || x === undefined || Number.isNaN( x ) ? 'n/a' : x.toFixed( x < 10 ? 3 : 2 );
const cell = s => String( s ).replace( /\|/g, '\\|' ).replace( /\n/g, ' ' );

export function markdown( b ) {

	const c = b.components, L = [];
	L.push( `# 3rs gate: ${b.verdict.status.toUpperCase()}`, '' );
	L.push( `**${b.verdict.note}.**`, '' );
	L.push( `- **tests: ${b.headline.tests}**` + ( c.unit && c.unit.plus ? ` (${c.unit.fixed.length} fixed, ${c.unit.added.length} new)` : '' ) );
	L.push( `- **speed: ${b.headline.speed}**` );
	L.push( `- **render gate: ${b.renderGate.by}** → ${b.renderGate.result} (${b.renderGate.why})`, '' );
	L.push( `\`${b.mode}\` run, ${b.date}, ${b.seconds.toFixed( 0 )} s. Head \`${b.head.sha.slice( 0, 9 )}\`${b.head.branch ? ' (' + b.head.branch + ')' : ''}${b.head.dirty ? `, **${b.head.dirty} uncommitted changes**` : ''}, base \`${b.base.sha.slice( 0, 9 )}\` (${b.base.ref}).` );
	L.push( `Renderer: **${b.env.renderer}**${b.env.softwareRenderer ? ' — SOFTWARE RENDERER, this is not a GPU run' : ''}. ${b.env.chrome}, node ${b.env.node}, ${b.env.cpu}.`, '' );

	L.push( '| component | result | summary | s |', '|---|---|---|---:|' );
	const order = [ [ 'unit', 'unit tests' ], [ 'oracle', 'oracle' ], [ 'diff', 'differential' ], [ 'anim-stock', 'animation against stock' ], [ 'trace', 'GL call trace' ], [ 'pixels', 'pixel A/B' ], [ 'deviations', 'deviations' ], [ 'speed', 'speed' ], [ 'size', 'size' ], [ 'bundle', 'bundle' ], [ 'coverage', 'escape-hatch coverage' ], [ 'footprint', 'small-scene footprint' ], [ 'churn', 'burst churn' ] ];
	for ( const [ key, label ] of order ) {

		if ( c[ key ] ) L.push( `| ${label} | ${ICON[ c[ key ].status ] || c[ key ].status} | ${cell( c[ key ].summary || '' )} | ${( b.timings[ key ] || 0 ).toFixed( 1 )} |` );
		else L.push( `| ${label} | not run | ${[ 'pixels', 'speed' ].includes( key ) && b.mode === 'quick' ? '`--full` only' : ''} | |` );

	}

	L.push( '' );

	if ( c.unit && c.unit.suites ) {

		const u = c.unit;
		L.push( '## Unit tests', '', '| suite | base pass / fail / todo | head pass / fail / todo |', '|---|---|---|' );
		for ( const [ s, v ] of Object.entries( u.suites ) ) { const f = x => x ? `${x.passed} / ${x.failed} / ${x.todo}` : 'n/a'; L.push( `| ${s} | ${f( v.base )} | ${f( v.head )} |` ); }
		L.push( '' );
		if ( u.regressions.length ) { L.push( `**Passed on base, do not pass now (${u.regressions.length}):**`, '' ); for ( const r of u.regressions.slice( 0, 100 ) ) L.push( `- \`${r.test}\` (${r.suite}): ${r.head}${r.message ? ' — ' + cell( r.message ).slice( 0, 240 ) : ''}` ); L.push( '' ); }
		if ( u.flaky.length ) { L.push( `Failed once, passed on rerun (flaky, not counted): ${u.flaky.map( r => '`' + r.test + '`' ).join( ', ' )}`, '' ); }
		if ( u.fixed.length ) { L.push( `**Did not pass on base, pass now (${u.fixed.length}):** ${u.fixed.slice( 0, 60 ).map( r => '`' + r.test + '`' ).join( ', ' )}`, '' ); }
		if ( u.added.length ) L.push( `New passing tests: ${u.added.length}` + ( u.added.length <= 20 ? ' (' + u.added.map( r => '`' + r.test + '`' ).join( ', ' ) + ')' : '' ), '' );
		if ( u.newFailing.length ) L.push( `New tests that fail (not counted against the change): ${u.newFailing.slice( 0, 30 ).map( r => '`' + r.test + '`' ).join( ', ' )}`, '' );
		if ( u.removed.length ) L.push( `Tests on base that no longer exist and were not passing there: ${u.removed.length}`, '' );

	}

	if ( c.oracle && c.oracle.configs ) {

		L.push( '## Oracle', '', '| configuration | cases | bit-exact | within tolerance | wrong | max abs diff | ms |', '|---|---:|---:|---:|---:|---:|---:|' );
		for ( const [ name, o ] of Object.entries( c.oracle.configs ) ) L.push( o.crashed ? `| ${name} | crashed | | | | | |` : `| ${name} | ${n( o.cases )} | ${n( o.bitExact )} | ${n( o.driftCount )} | ${n( o.failedCount )} | ${o.maxAbsDiff} | ${o.ms} |` );
		L.push( '' );
		for ( const [ name, o ] of Object.entries( c.oracle.configs ) ) {

			if ( o.crashed ) L.push( `\`${name}\` crashed:`, '', '```', o.error, '```', '' );
			if ( o.failed && o.failed.length ) { L.push( `Wrong under \`${name}\` (first ${o.failed.length} of ${o.failedCount}):`, '' ); for ( const f of o.failed ) L.push( `- \`${f.id}\` [${f.tol}] ${cell( f.where )}` ); L.push( '' ); }
			if ( o.drift && o.drift.length ) L.push( `Not bit-exact but within the class tolerance under \`${name}\` (${o.driftCount}): ${o.drift.slice( 0, 20 ).map( d => `\`${d.id}\` [${d.tol}, ${d.maxAbs.toExponential( 1 )}]` ).join( ', ' )}`, '' );
			if ( o.problems && o.problems.length ) L.push( `Fixture problems under \`${name}\`: ${o.problems.join( '; ' )}`, '' );

		}

	}

	if ( c.diff && c.diff.scenarios && c.diff.scenarios.length ) {

		L.push( '## Differential scenarios', '', '| scenario | cases | mismatches | max abs diff | note |', '|---|---:|---:|---:|---|' );
		for ( const s of c.diff.scenarios ) L.push( `| ${cell( s.name )} | ${n( s.cases )} | ${n( s.mismatches )} | ${s.maxAbsDiff} | ${cell( s.error ? 'ERROR: ' + s.error : s.notes || '' )} |` );
		L.push( '' );

	}

	if ( c.trace && c.trace.scenes ) {

		const t = c.trace, eq = d => d === null ? 'identical' : d === undefined ? 'n/a' : `differs at call ${d.index}`;
		L.push( '## GL call trace', '', 'Every WebGL call (method, arguments, buffer contents by hash), in order, against the base commit. Identical stream = identical pixels on any GPU.', '',
			'| scene or example | GL calls | base again (control) | stock switch | Rust path |', '|---|---:|---|---|---|' );
		for ( const s of t.scenes ) L.push( `| scene ${s.scene}:${s.n}, ${s.frames} frames | ${n( ( s.variants.base || {} ).calls )} | ${eq( s.differences.base2 )} | ${eq( s.differences.stock )} | ${eq( s.differences.rust )} |` );
		for ( const e of t.examples ) L.push( e.missing ? `| ${e.example} | missing | | | |` : `| ${e.example} | ${n( e.variants.base.calls )} | ${eq( e.differences.base2 )}${e.stable ? '' : ' (not judged)'} | ${eq( e.differences.stock )} | ${eq( e.differences.rust )} |` );
		L.push( '' );
		const show = ( title, list ) => { if ( ! list.length ) return; L.push( title, '' ); for ( const d of list.slice( 0, 20 ) ) L.push( `- ${d.where}, call ${d.index}${d.frame !== undefined ? ', frame ' + d.frame : ''} (${n( d.callsA )} calls on base, ${n( d.callsB )} here)`, `  - base: \`${cell( d.a )}\``, `  - here: \`${cell( d.b )}\``, ...( d.before && d.before.length ? [ `  - after: \`${cell( d.before[ d.before.length - 1 ] )}\`` ] : [] ) ); L.push( '' ); };
		show( t.declared ? '**The Rust path issues a different call stream (declared `changes-draw-stream`, so pixels decide):**' : '**The Rust path issues a different call stream than base:**', t.differing );
		show( '**The stock switch issues a different call stream than base (the stock path must stay stock):**', t.stockDiffering );
		if ( t.idle && t.idle.length ) L.push( '**The kernel did not run as expected, so an identical stream proves nothing about it:**', '', ...t.idle.map( i => `- ${i.where}: ${cell( i.problem )}` ), '' );
		if ( t.errors.length ) L.push( 'Errors:', '', ...t.errors.map( e => '- ' + cell( e ) ), '' );

	}

	if ( c.pixels && c.pixels.rendered !== undefined ) {

		const p = c.pixels;
		L.push( '## Pixel A/B', '', `Base and head each rendered ${p.rendered} examples on **${p.renderer}**; compared with three's comparator at threshold ${p.pixelThreshold}, ${p.declared ? p.maxDifferent * 100 + '% of pixels' : p.maxDifferent + ' pixels'} allowed to differ.`, '',
			`- same as base: ${p.compared - p.regressions.length} of ${p.compared} (${p.identical} with zero differing pixels)`, `- different from base: ${p.regressions.length}${p.regressions.length ? ' — ' + p.regressions.join( ', ' ) : ''}`,
			`- not deterministic on base (two base renders differ), not judged: ${p.unstable.length}${p.unstable.length && p.unstable.length <= 40 ? ' — ' + p.unstable.join( ', ' ) : ''}`,
			`- advisory, against three's shipped reference screenshots (made on another renderer): head ${p.shipped.head}/${p.shipped.total}, base ${p.shipped.base}/${p.shipped.total}`, '' );
		if ( p.kernelIdle && p.kernelIdle.length ) L.push( `Drawn without a kernel call: ${p.kernelIdle.join( ', ' )}`, '' );
		if ( p.diffImages ) L.push( `Diff images: \`${p.diffImages}/\``, '' );

	}

	if ( c.speed && c.speed.scenes ) {

		const s = c.speed, pct = x => `${( ( x - 1 ) * 100 ).toFixed( 1 )}%`;
		L.push( '## Speed', '', `One browser per build (${s.base && s.base.sha ? 'pristine stock, stock again, base, Rust' : 'pristine stock, stock again, Rust'}), one frame of each per tick in rotating order, best of ${s.rounds} rounds of ${s.frames} frames after ${s.warmup} warm-up frames, on **${s.renderer}**. ms per frame, CPU side.`,
			`Stock is pristine three r${ STOCK_REVISION } (\`${s.stock.ref}\`), never the tree's own stock switch. Base: ${s.base && s.base.sha ? '`' + s.base.sha.slice( 0, 9 ) + '` (' + s.base.why + ')' : 'none (' + ( s.base ? s.base.why : '' ) + ')'}.`,
			`×stock and ×base are medians of per-tick ratios (each pair of frames ran back to back); frames are the best round's median. Fails when Rust is more than ${( s.margin * 100 ).toFixed( 0 )}% (and ${s.floorMs} ms) slower than base (than stock when there is no base); slower than stock while base is too is shown, not judged. Decides nothing (INCONCLUSIVE) when the A/A control (stock against stock) is more than ${( s.margin * 100 ).toFixed( 0 )}% apart on any scene. Control worst in this run: ${( s.controlWorst * 100 ).toFixed( 1 )}%. Load average at start: ${s.load.toFixed( 2 )}. Renderers: ${s.pinned || 'not pinned'}.`, '',
			'| scene | objects | stock frame | base frame | Rust frame | ×stock | ×base | control | Rust: mutate | updateMatrixWorld | shadow | render | crossings/frame |', '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|' );
		for ( const r of s.scenes ) L.push( `| ${r.scene} | ${n( r.objects )} | ${ms( r.stock.frame )} | ${r.base ? ms( r.base.frame ) : '–'} | ${ms( r.rust.frame )} | ${r.slowerThanStock ? '**' : ''}×${r.vsStock.toFixed( 2 )}${r.slowerThanStock ? ' SLOWER**' : ''} | ${r.vsBase === null ? '–' : ( r.slowerThanBase ? '**' : '' ) + '×' + r.vsBase.toFixed( 2 ) + ( r.slowerThanBase ? ' SLOWER**' : '' )} | ${pct( r.controlRatio )}${r.noisy ? ' noisy' : ''} | ${ms( r.rust.mutate )} | ${ms( r.rust.updateMatrixWorld )} (stock ${ms( r.stock.updateMatrixWorld )}) | ${ms( r.rust.shadow )} (stock ${ms( r.stock.shadow )}) | ${ms( r.rust.render )} | ${r.crossingsPerFrame === null ? 'not counted' : r.crossingsPerFrame.toFixed( 1 )} |` );
		L.push( '', `Geometric mean: **×${s.geomeanVsStock.toFixed( 3 )}** versus pristine stock${s.geomeanVsBase ? `, ×${s.geomeanVsBase.toFixed( 3 )} versus base` : ''}.`, '' );

	}

	if ( c.deviations ) {

		const d = c.deviations;
		L.push( '## Deviations', '' );
		if ( ! d.testFilesChanged.length ) L.push( 'No file under `test/` differs from base.', '' );
		for ( const f of d.testFilesChanged ) L.push( `- \`${f.file}\` (${f.status}): ${f.entry ? 'listed — ' + cell( f.entry ).slice( 0, 200 ) : '**no new entry in 3rs/TEST-DEVIATIONS.md**'}` );
		if ( d.graderChanged.length ) L.push( '', `**Grader files changed (the gate cannot approve a change to itself; maintainer only):** ${d.graderChanged.map( g => '`' + g.file + '`' ).join( ', ' )}` );
		L.push( '' );

	}

	if ( c.size && c.size.rows ) {

		L.push( '## Size', '', '| file | base bytes | head bytes | Δ | head gzip |', '|---|---:|---:|---:|---:|' );
		for ( const r of c.size.rows ) L.push( `| ${r.file} | ${r.base ? n( r.base.bytes ) : '—'} | ${r.head ? n( r.head.bytes ) : '—'} | ${r.delta === null ? ( r.head && ! r.base ? 'new' : 'n/a' ) : ( r.delta >= 0 ? '+' : '−' ) + n( Math.abs( r.delta ) )} | ${r.head ? n( r.head.gzip ) : '—'} |` );
		L.push( '' );

	}

	if ( c.bundle && c.bundle.rows ) {

		const bd = c.bundle;
		L.push( '## Bundle', '', `What a bundler keeps for a few small apps (rollup, tree-shaking, terser, gzip), against the organ reference \`${bd.ref.sha.slice( 0, 9 )}\` (${bd.ref.label}). Budget ${bd.budget.toLocaleString( 'en-US' )} B min+gzip per entry and no new wasm module, unless declared in 3rs/BUNDLE-CHANGES.md.`, '',
			'| entry | reference min+gzip | head min+gzip | Δ | wasm modules | problem |', '|---|---:|---:|---:|---|---|' );
		for ( const r of bd.rows ) L.push( `| ${cell( r.entry )} | ${r.ref && ! r.ref.error ? n( r.ref.gzip ) : 'n/a'} | ${r.head && ! r.head.error ? n( r.head.gzip ) : 'n/a'} | ${r.delta === null ? 'n/a' : ( r.delta >= 0 ? '+' : '−' ) + n( Math.abs( r.delta ) )} | ${r.head && r.head.wasm ? r.head.wasm.join( ' ' ) || 'none' : ''}${r.newWasm.length ? ' (new: ' + r.newWasm.join( ' ' ) + ')' : ''} | ${cell( [ ...r.problems, ...r.declared.map( d => 'declared ' + d ) ].join( '; ' ) )} |` );
		L.push( '' );

	}

	if ( c.coverage && c.coverage.rows ) {

		const cv = c.coverage, pct = x => x === null ? 'n/a' : ( x * 100 ).toFixed( 1 ) + '%';
		L.push( '## Escape-hatch coverage', '', `Share of the gate's workload each organ did in wasm (handled / (handled + declined)), against the organ reference \`${cv.ref.sha.slice( 0, 9 )}\` (${cv.ref.label}). Fails on a drop of more than ${( cv.tolerance * 100 ).toFixed( 0 )} points.`, '',
			'| organ | reference handled / declined | head handled / declined | reference share | head share | problem |', '|---|---:|---:|---:|---:|---|' );
		for ( const r of cv.rows ) L.push( `| ${r.organ} | ${r.ref ? n( r.ref.handled ) + ' / ' + n( r.ref.declined ) : 'no counter'} | ${r.head ? n( r.head.handled ) + ' / ' + n( r.head.declined ) : 'no counter'} | ${pct( r.refShare )} | ${pct( r.headShare )} | ${cell( r.problem || '' )} |` );
		if ( cv.errors.length ) L.push( '', 'The workload threw: ' + cv.errors.map( e => '`' + cell( e ) + '`' ).join( ', ' ) );
		L.push( '' );

	}

	if ( c.churn && c.churn.cycles ) {

		const ch = c.churn, mb = b => ( b / 1048576 ).toFixed( 1 );
		L.push( '## Burst churn', '', `Bursts of ${n( ch.info.burst.meshes )} meshes, ${n( ch.info.burst.groups )} groups, ${n( ch.info.burst.geometries )} geometries and ${n( ch.info.burst.materials )} materials, every organ exercised, then dropped. Slab growth mode \`${ch.info.growth}\`.`, '' );
		if ( ch.problems.length ) { L.push( '**Problems:**', '' ); for ( const p of ch.problems ) L.push( '- ' + cell( p ) ); L.push( '' ); }
		if ( ch.notes && ch.notes.length ) { L.push( 'Not graded: ' + ch.notes.map( cell ).join( '; ' ), '' ); }
		L.push( '| cycle | collection | slab MB | slots ever used | free slots | arena live MB | ms |', '|---:|---|---:|---:|---:|---:|---:|' );
		ch.cycles.forEach( ( x, i ) => { if ( i < 10 || i % 8 === 0 || i === ch.cycles.length - 1 ) L.push( `| ${i} | ${x.phase} | ${mb( x.memory )} | ${n( x.slots )} | ${n( x.free )} | ${mb( x.arena )} | ${x.ms} |` ); } );
		L.push( `| end | forced | ${mb( ch.final.memory )} | ${n( ch.final.slots )} | ${n( ch.final.free )} | ${mb( ch.final.arena )} | |`, '' );

	}

	return L.join( '\n' ) + '\n';

}
