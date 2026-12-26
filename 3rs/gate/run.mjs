#!/usr/bin/env node
// THE GATE. One command decides whether a change may merge.
//
//   node 3rs/gate/run.mjs [--quick|--full] [--base <git-ref>]
//
// Writes 3rs/gate/out/scoreboard.json and scoreboard.md. Exit code: 0 may merge (as far as this mode can tell),
// 1 must not merge, 2 incomplete (the change needs the --full run on a real GPU to be decided). See README.md.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GATE_DIR, git, gitOk, cleanupSync, dropBaseTree, chromeVersion, probeRenderer, portAt } from './lib/common.mjs';
import { declarations } from './lib/declare.mjs';
import { deviations } from './lib/deviations.mjs';
import { unit } from './lib/unit.mjs';
import { oracle } from './lib/oracle.mjs';
import { differential } from './lib/diff.mjs';
import { trace } from './lib/trace.mjs';
import { STOCK_REF, STOCK_REVISION } from '../stock.mjs';
import { size } from './lib/size.mjs';
import { pixels } from './lib/pixels.mjs';
import { speed } from './lib/speed.mjs';
import { bundle } from './lib/bundle.mjs';
import { coverage } from './lib/coverage.mjs';
import { churn } from './lib/churn.mjs';
import { footprint } from './lib/footprint.mjs';
import { animStock } from './lib/anim-stock.mjs';
import { markdown } from './lib/scoreboard.mjs';

const argv = process.argv.slice( 2 );
const flag = name => argv.includes( '--' + name );
const opt = ( name, fallback = null ) => { const i = argv.indexOf( '--' + name ); return i >= 0 && argv[ i + 1 ] !== undefined ? argv[ i + 1 ] : fallback; };
const list = name => { const v = opt( name ); return v === null ? null : v.split( ',' ).map( s => s.trim() ).filter( Boolean ); };

if ( flag( 'help' ) || flag( 'h' ) ) {

	process.stdout.write( `node 3rs/gate/run.mjs [--quick|--full] [--base <git-ref>]

  --quick                 unit, oracle, differential, animation against stock, GL trace, deviations, size, bundle, coverage, footprint, churn (default; needs no GPU)
  --full                  --quick plus pixel A/B and speed, on the real GPU (the authoritative run)
  --base <ref>            what to compare against (default: merge-base of HEAD and trunk)
  --organ-base <ref>      what bundle and coverage compare against (default: merge-base of HEAD and trunk, else --base)
  --bundle-grows          the change declares bundle growth (or add a line to 3rs/BUNDLE-CHANGES.md)
  --tree <dir>            grade another checkout with this copy of the gate (default: the checkout the gate is in)
  --only a,b              run only these components: unit oracle diff anim-stock trace deviations size bundle coverage footprint churn pixels speed
  --changes-draw-stream   the change declares that it alters the GL call stream (or add a line to 3rs/DRAW-STREAM-CHANGES.md)
  --examples a,b          pixel A/B on these examples only        --trace-examples a,b|none   examples to trace
  --speed-scenes k:n,...  speed on these scenes only              --speed-rounds N
  --stock <ref>           the pristine stock build speed is measured against (default STOCK_REF in 3rs/stock.mjs)
  --allow-software        run pixels/speed without a GPU (advisory, never authoritative)
  --no-cache  --keep-base  --verbose
  env: GATE_PORT (first of 10 ports, default 8310) or GATE_PORTS (ten, comma-separated), GATE_CHROME, GATE_VK_ICD
` );
	process.exit( 0 );

}

const mode = flag( 'full' ) ? 'full' : 'quick';
const tree = path.resolve( opt( 'tree', path.resolve( GATE_DIR, '../..' ) ) );
const out = path.join( GATE_DIR, 'out' );
const t0 = Date.now();
const log = s => process.stderr.write( `[gate ${( ( Date.now() - t0 ) / 1000 ).toFixed( 0 ).padStart( 4 )}s] ${s}\n` );

const baseRef = opt( 'base' ) || ( gitOk( tree, 'merge-base', 'HEAD', 'trunk' ) || gitOk( tree, 'merge-base', 'HEAD', 'origin/trunk' ) || '' ).trim();
if ( ! baseRef ) { process.stderr.write( 'gate: no --base given and no trunk branch to take a merge-base with\n' ); process.exit( 1 ); }
let baseSha;
try { baseSha = git( tree, 'rev-parse', '--verify', baseRef + '^{commit}' ).trim(); } catch ( e ) { process.stderr.write( `gate: base ref "${baseRef}" is not a commit in ${tree}\n` ); process.exit( 1 ); }

// The organ reference: 3rs compared with 3rs. With --base 7e89746 (stock r187, no organs) bundle sizes and organ
// coverage have nothing to be compared with, so they use the change's merge-base with trunk instead. In CI, where
// --base is already the pull request's base on trunk, the two agree.
const organRef = opt( 'organ-base' ) || ( gitOk( tree, 'merge-base', 'HEAD', 'trunk' ) || gitOk( tree, 'merge-base', 'HEAD', 'origin/trunk' ) || '' ).trim() || baseSha;
let organSha;
try { organSha = git( tree, 'rev-parse', '--verify', organRef + '^{commit}' ).trim(); } catch ( e ) { process.stderr.write( `gate: organ base "${organRef}" is not a commit in ${tree}\n` ); process.exit( 1 ); }

const ctx = {
	tree, out, mode, gateDir: GATE_DIR, cacheDir: path.join( GATE_DIR, '.cache' ), tmp: [],
	base: { ref: baseRef, sha: baseSha, tree: null },
	organBase: { ref: organRef, sha: organSha, label: organSha === baseSha ? 'base' : `${organRef === organSha ? organSha.slice( 0, 9 ) : organRef + ' (' + organSha.slice( 0, 9 ) + ')'}` }, bundleGrows: flag( 'bundle-grows' ),
	port: Number( process.env.GATE_PORT || 8310 ),
	noCache: flag( 'no-cache' ), keepBase: flag( 'keep-base' ), verbose: flag( 'verbose' ), allowSoftware: flag( 'allow-software' ),
	examples: list( 'examples' ) || [], traceExamples: opt( 'trace-examples' ) === 'none' ? [] : list( 'trace-examples' ),
	speedScenes: list( 'speed-scenes' ) ? list( 'speed-scenes' ).map( s => { const [ k, n ] = s.split( ':' ); return [ k, Number( n ) ]; } ) : null, speedRounds: opt( 'speed-rounds' ) ? Number( opt( 'speed-rounds' ) ) : null, stockRef: opt( 'stock' ),
};
// A release step (3rs/UPSTREAM.md): the stock release the base follows is not the one the head follows. Upstream's tests, its own
// GL calls and its new or removed unit tests are then not this change's: the grader's test files, the unit tests and the call
// streams are compared with the head's stock release itself (deviations' maintainer-only check still looks at the base).
// A base without 3rs/stock.mjs follows r187, the stock release before there was one.
const stockOf = sha => { const m = /STOCK_REF\s*=\s*'([0-9a-f]+)'/.exec( gitOk( tree, 'show', `${sha}:3rs/stock.mjs` ) || '' ); return m ? m[ 1 ] : '7e89746'; };
const baseStock = stockOf( baseSha ), stockSha = ( gitOk( tree, 'rev-parse', '--verify', STOCK_REF + '^{commit}' ) || '' ).trim();
if ( stockSha && stockSha !== baseSha && stockSha !== ( gitOk( tree, 'rev-parse', '--verify', baseStock + '^{commit}' ) || '' ).trim() ) {

	ctx.release = { from: baseStock, to: STOCK_REF, revision: STOCK_REVISION, base: { ref: STOCK_REF, sha: stockSha, tree: null } };

}
// a view of ctx made when the component starts (so that it sees what was put in ctx after this point), sharing the base object
const againstStock = c => c.release ? { ...c, base: c.release.base, graderBase: c.base } : c;
fs.mkdirSync( out, { recursive: true } );
fs.mkdirSync( ctx.cacheDir, { recursive: true } );

const head = { sha: git( tree, 'rev-parse', 'HEAD' ).trim(), branch: ( gitOk( tree, 'rev-parse', '--abbrev-ref', 'HEAD' ) || '' ).trim(),
	dirty: ( gitOk( tree, 'status', '--porcelain' ) || '' ).split( '\n' ).filter( l => l && ! l.includes( '3rs/gate/out' ) && ! l.includes( '3rs/gate/.cache' ) ).length };
const chrome = await chromeVersion( ctx );
ctx.chromeVersion = chrome.version;
ctx.declared = declarations( ctx, flag( 'changes-draw-stream' ) );

const QUICK = [ 'deviations', 'unit', 'oracle', 'size', 'bundle', 'diff', 'anim-stock', 'trace', 'coverage', 'footprint', 'churn' ], FULL = [ ...QUICK, 'pixels', 'speed' ];
const only = list( 'only' );
const wanted = ( mode === 'full' ? FULL : QUICK ).filter( c => ! only || only.includes( c ) );
const components = {}, timings = {};
const run = async ( name, fn ) => {

	if ( ! wanted.includes( name ) ) return;
	const t = Date.now();
	log( `${name} …` );
	try { components[ name ] = await fn( ctx ); } catch ( e ) { components[ name ] = { status: 'error', summary: 'the gate itself failed here: ' + String( e && e.stack || e ).split( '\n' ).slice( 0, 4 ).join( ' / ' ) }; }
	timings[ name ] = ( Date.now() - t ) / 1000;
	log( `${name}: ${components[ name ].status.toUpperCase()}  ${components[ name ].summary || ''}  (${timings[ name ].toFixed( 1 )} s)` );

};

let gpu = null;
try {

	log( `${mode} gate on ${head.branch || head.sha.slice( 0, 9 )}${head.dirty ? ' (+' + head.dirty + ' uncommitted)' : ''} against ${baseRef} (${baseSha.slice( 0, 9 )}); ${chrome.version}` );
	if ( organSha !== baseSha ) log( `bundle and coverage against ${ctx.organBase.label} (the organ reference)` );
	if ( ctx.release ) log( `release step: base follows stock ${ctx.release.from}, head r${ctx.release.revision} (${ctx.release.to}); deviations, unit and trace compare with ${ctx.release.to}` );
	await run( 'deviations', async c => deviations( againstStock( c ) ) );
	// CPU-only components that do not disturb each other run together
	await Promise.all( [ run( 'unit', c => unit( againstStock( c ) ) ), run( 'oracle', oracle ), run( 'size', size ), run( 'bundle', bundle ) ] );
	await run( 'diff', differential );
	await run( 'anim-stock', animStock );
	await run( 'trace', c => trace( againstStock( c ) ) );
	await run( 'coverage', coverage );
	await run( 'footprint', footprint );
	await run( 'churn', churn ); // alone: it measures memory
	if ( mode === 'full' && ( wanted.includes( 'pixels' ) || wanted.includes( 'speed' ) ) ) {

		gpu = ctx.gpu = await probeRenderer( ctx, 'gpu', portAt( ctx, 8 ) );
		log( `renderer: ${gpu.webgl}${gpu.software ? '   <-- SOFTWARE, not a GPU' : ''}` );
		await run( 'pixels', pixels );
		await run( 'speed', speed ); // alone, last: nothing else of the gate is running while it times

	}

} finally {

	dropBaseTree( ctx );
	if ( ctx.release ) dropBaseTree( againstStock( ctx ) );
	for ( const d of ctx.tmp ) fs.rmSync( d, { recursive: true, force: true } );
	cleanupSync();

}

// ---- verdict
const bad = Object.entries( components ).filter( ( [ , c ] ) => [ 'fail', 'error', 'inconclusive' ].includes( c.status ) ).map( ( [ n ] ) => n );
const authoritative = mode === 'full' && ! only && gpu !== null && ! gpu.software;
const declared = ctx.declared.changesDrawStream;
const pixelsDecided = components.pixels && components.pixels.status === 'pass' && components.pixels.authoritative;
let status = bad.length ? 'fail' : 'pass';
if ( status === 'pass' && declared && ! pixelsDecided ) status = 'incomplete';
const renderGate = declared
	? { by: 'pixel A/B on a real GPU', why: `declared changes-draw-stream (${ctx.declared.by})`, result: components.pixels ? components.pixels.status : 'not run in this mode' }
	: { by: 'GL call trace equality', why: 'no declared draw-stream change: the call stream must be identical to base', result: components.trace ? components.trace.status : 'not run' };

const u = components.unit, sp = components.speed;
const board = {
	gate: 1, mode, date: new Date().toISOString(), seconds: ( Date.now() - t0 ) / 1000,
	verdict: { status, mayMerge: status === 'pass' && authoritative, authoritative, failing: bad,
		note: status === 'fail' ? 'must not merge' : status === 'incomplete' ? 'declares a draw-stream change: only a --full run on a real GPU can decide it'
			: authoritative ? 'may merge' : mode === 'full' ? 'passes, but this run is not authoritative (no real GPU, or --only): it cannot approve a merge' : 'passes the quick gate; the maintainer\'s --full run on a real GPU decides pixels and speed' },
	headline: {
		tests: u ? `+${u.plus} −${u.minus}` : 'not run',
		speed: sp && sp.geomean ? `geometric mean ×${sp.geomean.toFixed( 2 )} over ${sp.scenes.length} scenes vs pristine stock r${ STOCK_REVISION }${sp.geomeanVsBase ? `, ×${sp.geomeanVsBase.toFixed( 2 )} vs base` : ''}${sp.status === 'inconclusive' ? ' (INCONCLUSIVE: noisy control)' : ''}` : mode === 'full' ? 'not measured' : 'not measured (--quick)',
		render: `${renderGate.by}: ${renderGate.result}`
	},
	renderGate, declared: ctx.declared,
	head, base: { ref: baseRef, sha: baseSha }, organBase: ctx.organBase,
	env: { node: process.version, chrome: chrome.version, platform: `${os.platform()} ${os.release()}`, cpu: os.cpus()[ 0 ].model, cores: os.cpus().length, host: os.hostname(),
		renderer: gpu ? gpu.webgl : 'not probed (--quick uses software rendering, like hosted CI)', webgpuAdapter: gpu ? gpu.webgpu : null, softwareRenderer: gpu ? gpu.software : null },
	timings, components
};
fs.writeFileSync( path.join( out, 'scoreboard.json' ), JSON.stringify( board, null, '\t' ) + '\n' );
fs.writeFileSync( path.join( out, 'scoreboard.md' ), markdown( board ) );

process.stdout.write( `\n${status.toUpperCase()}: ${board.verdict.note}\n  tests: ${board.headline.tests}\n  speed: ${board.headline.speed}\n  render: ${board.headline.render}\n`
	+ ( bad.length ? `  failing: ${bad.join( ', ' )}\n` : '' ) + `  ${path.relative( process.cwd(), path.join( out, 'scoreboard.md' ) )}\n` );
process.exit( status === 'pass' ? 0 : status === 'incomplete' ? 2 : 1 );
