// Component (--full): pixel A/B on this machine. Does the tree draw what the base draws, here?
//
// three's shipped reference screenshots were made on another renderer; unmodified three fails a fifth of them on
// some GPUs, so they answer a cross-machine question, not ours. The gate makes its own references instead:
//
//   A   the base commit renders every example three screenshots        (three's test/e2e/puppeteer.js --make)
//   A2  the base commit renders them again: the A/A control. An example whose two base renders differ is not
//       deterministic on this machine and judges nothing (listed, not gated).
//   B   the tree under test renders them, same browser, same flags, same GPU.
//
// A and B are compared with three's own comparator (test/e2e/image.js) at a tight threshold:
export const PIXEL_THRESHOLD = 0.02;       // per-pixel RGB distance, 0..1. three's own test uses 0.1
export const MAX_DIFFERENT = 0;            // pixels allowed to exceed it, ordinary change (trace-equal: must be none)
export const MAX_DIFFERENT_DECLARED = 1e-4; // fraction of pixels allowed, for a declared changes-draw-stream change (three: 1e-3)
// Advisory only: head and base against three's shipped references at three's thresholds (0.1, 0.1%).
//
// three's script runs from a temporary copy with mechanical substitutions (port, absolute import specifiers,
// output directory); the file under test/ is not edited. It reads build/*.js, so the tree is built into build/
// for the run and the original files are put back afterwards.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { GATE_DIR, sh, gpuEnv, baseTree, cacheGet, cacheSet, slug, onCleanup, portAt } from './common.mjs';
import { ensureBuild } from './size.mjs';

const strip = s => s.replace( /\x1b\[[0-9;]*m/g, '' );

// Head's pages say when the kernel's part of a frame first runs (pages/kernel-calls.js): stock behind a dead kernel draws
// the same pictures. The line comes back through the script's own echo of the browser's console.
const RAN = '3rs kernel ran: ';
const kernelScript = () => fs.readFileSync( path.join( GATE_DIR, 'pages/kernel-calls.js' ), 'utf8' ) + `\nif ( self.__kernelCalls ) __kernelCalls.onFamily = f => { if ( f === 'cull' ) console.log( '${RAN}' + f ); };\n`;

function patchedScript( ctx, tree, port, outDir, count ) {

	const src = path.join( tree, 'test/e2e/puppeteer.js' );
	let text = fs.readFileSync( src, 'utf8' );
	const req = createRequire( src );
	text = text.replace( /(from\s+)(['"])([^'"]+)\2/g, ( all, from, q, spec ) => {

		if ( spec.startsWith( '.' ) ) return `${from}'${pathToFileURL( path.resolve( path.dirname( src ), spec ) ).href}'`;
		try { const r = req.resolve( spec ); return path.isAbsolute( r ) ? `${from}'${pathToFileURL( r ).href}'` : all; } catch ( e ) { return all; }

	} );
	const subs = { port: /const port = \d+;/, out: /examples\/screenshots\//g };
	const inject = /(const injection = )(await fs\.readFile\( 'test\/e2e\/deterministic-injection\.js', 'utf8' \));/;
	const applied = { inject: inject.test( text ), port: subs.port.test( text ), out: /examples\/screenshots\//.test( text ) };
	text = text.replace( subs.port, `const port = ${port};` ).replace( subs.out, outDir.split( path.sep ).join( '/' ) + '/' );
	if ( count ) text = text.replace( inject, ( all, a, b ) => `${a}${b} + ${JSON.stringify( '\n' + kernelScript() )};` );
	const file = path.join( ctx.cacheDir, `e2e-${process.pid}-${Date.now()}.mjs` );
	fs.mkdirSync( ctx.cacheDir, { recursive: true } );
	fs.writeFileSync( file, text );
	return { file, applied };

}

// three's e2e in --make mode: one screenshot per example into outDir. Returns { made: [...], failed: [...] }.
async function render( ctx, which, outDir, examples ) {

	const tree = which === 'head' ? ctx.tree : await baseTree( ctx );
	const build = await ensureBuild( ctx, which );
	if ( build.error ) return { error: 'build failed: ' + build.error };
	fs.rmSync( outDir, { recursive: true, force: true } ); fs.mkdirSync( outDir, { recursive: true } );
	const script = patchedScript( ctx, tree, portAt( ctx, 6 ), outDir, which === 'head' );
	if ( ! script.applied.inject ) { fs.rmSync( script.file, { force: true } ); return { error: 'three\'s e2e script no longer reads its injection as expected: the gate cannot count kernel calls' }; }
	if ( ! script.applied.out ) { fs.rmSync( script.file, { force: true } ); return { error: 'three\'s e2e script no longer writes to examples/screenshots/: the gate\'s substitution needs updating' }; }

	// put the fresh build where three's script and three's server look for it; restore the committed files afterwards
	const buildDir = path.join( tree, 'build' ), saved = path.join( ctx.cacheDir, `build-saved-${process.pid}-${which}` );
	fs.rmSync( saved, { recursive: true, force: true } ); fs.cpSync( buildDir, saved, { recursive: true } );
	const restore = onCleanup( () => { fs.rmSync( buildDir, { recursive: true, force: true } ); fs.cpSync( saved, buildDir, { recursive: true } ); fs.rmSync( saved, { recursive: true, force: true } ); fs.rmSync( script.file, { force: true } ); } );
	try {

		for ( const f of fs.readdirSync( build.dir ) ) fs.copyFileSync( path.join( build.dir, f ), path.join( buildDir, f ) );
		const env = await gpuEnv( ctx );
		delete env.CI; delete env.VISIBLE; // three's script changes behaviour on both
		const r = await sh( process.execPath, [ script.file, '--make', ...examples ], { cwd: tree, env, timeout: Math.max( 20, examples.length || 700 ) * 60000, onLine: l => { if ( ctx.verbose ) process.stderr.write( '    ' + strip( l ) + '\n' ); } } );
		const out = strip( r.stdout );
		if ( ! /screenshots (successfully generated|have not generated successfully)/.test( out ) ) return { error: 'three\'s e2e script did not finish: ' + ( strip( r.stderr ).trim().split( '\n' ).slice( - 3 ).join( ' / ' ) || out.trim().split( '\n' ).slice( - 3 ).join( ' / ' ) ), ms: r.ms };
		const failedLine = /List of failed screenshots: (.*)$/m.exec( out );
		return { made: fs.readdirSync( outDir ).filter( f => f.endsWith( '.jpg' ) ).map( f => f.slice( 0, - 4 ) ).sort(), failed: failedLine ? failedLine[ 1 ].trim().split( /\s+/ ).filter( Boolean ) : [], ran: new Set( [ ...out.matchAll( new RegExp( `(\\S+): (?:JSHandle:)?${RAN}`, 'g' ) ) ].map( m => m[ 1 ] ) ), ms: r.ms, portPatched: script.applied.port };

	} finally {

		restore();

	}

}

export async function pixels( ctx ) {

	const gpu = ctx.gpu, declared = ctx.declared.changesDrawStream;
	const res = { status: 'pass', renderer: gpu.webgl, webgpuAdapter: gpu.webgpu, software: gpu.software, authoritative: ! gpu.software, declared,
		pixelThreshold: PIXEL_THRESHOLD, maxDifferent: declared ? MAX_DIFFERENT_DECLARED : MAX_DIFFERENT, examples: ctx.examples.length ? ctx.examples : 'all that three screenshots' };
	if ( gpu.software && ! ctx.allowSoftware ) return { ...res, status: 'fail', summary: `not run: the renderer is "${gpu.webgl}", not a GPU (set GATE_VK_ICD to the GPU's Vulkan ICD, or pass --allow-software for an advisory run)` };
	if ( ! fs.existsSync( path.join( ctx.tree, 'test/e2e/puppeteer.js' ) ) ) return { ...res, status: 'skip', summary: 'no test/e2e/puppeteer.js in this tree' };
	const { Image } = await import( pathToFileURL( path.join( ctx.tree, 'test/e2e/image.js' ) ).href );

	// A and A2: cached per (base commit, renderer, browser, example list)
	const key = 'pixels-' + slug( gpu.webgl ).slice( 0, 40 ) + '-' + slug( ctx.chromeVersion ).slice( 0, 30 ) + '-' + crypto.createHash( 'sha1' ).update( ctx.examples.join( ' ' ) ).digest( 'hex' ).slice( 0, 10 );
	const dirA = path.join( ctx.cacheDir, ctx.base.sha, key, 'a' ), dirA2 = path.join( ctx.cacheDir, ctx.base.sha, key, 'a2' ), dirB = path.join( ctx.out, 'pixels/head' ), dirDiff = path.join( ctx.out, 'pixels/diff' );
	let base = cacheGet( ctx, ctx.base.sha, key );
	res.baseCached = !! base;
	const t0 = Date.now();
	if ( ! base ) {

		// three's script takes one port and one output directory, so the renders run one after the other
		const a = await render( ctx, 'base', dirA, ctx.examples );
		const a2 = a.error ? a : await render( ctx, 'base', dirA2, ctx.examples );
		if ( a.error || a2.error ) return { ...res, status: 'fail', summary: 'base: ' + ( a.error || a2.error ) };
		base = { a, a2 };
		cacheSet( ctx, ctx.base.sha, key, base );

	}

	res.msBase = Date.now() - t0;
	const head = await render( ctx, 'head', dirB, ctx.examples );
	if ( head.error ) return { ...res, status: 'fail', summary: 'head: ' + head.error };
	res.msHead = head.ms;

	fs.rmSync( dirDiff, { recursive: true, force: true } ); fs.mkdirSync( dirDiff, { recursive: true } );
	const read = async file => { try { return await Image.read( file ); } catch ( e ) { return null; } };
	const count = ( x, y, threshold, diffOut ) => { if ( ! x || ! y || x.width !== y.width || x.height !== y.height ) return null; return x.compare( y, diffOut || y.clone(), threshold ); };
	const rows = [], unstable = [], regressions = [];
	let shippedHead = 0, shippedBase = 0, shippedTotal = 0, compared = 0, identical = 0;
	for ( const name of base.a.made ) {

		const a = await read( path.join( dirA, name + '.jpg' ) ), a2 = await read( path.join( dirA2, name + '.jpg' ) ), b = await read( path.join( dirB, name + '.jpg' ) );
		const shipped = await read( path.join( ctx.tree, 'examples/screenshots', name + '.jpg' ) );
		const row = { example: name, aa: count( a, a2, PIXEL_THRESHOLD ), ab: null, verdict: '' };
		if ( shipped && a ) { shippedTotal ++; const sb = count( shipped, a, 0.1 ), sh_ = b ? count( shipped, b, 0.1 ) : null; const ok = n => n !== null && n / ( a.width * a.height ) * 100 < 0.1; if ( ok( sb ) ) shippedBase ++; if ( ok( sh_ ) ) shippedHead ++; row.shippedBase = ok( sb ); row.shippedHead = ok( sh_ ); }
		if ( row.aa !== 0 ) { row.verdict = 'unstable on base'; unstable.push( name ); rows.push( row ); continue; }
		compared ++;
		if ( ! b ) { row.verdict = 'head did not render it'; regressions.push( name ); rows.push( row ); continue; }
		const diff = b.clone();
		row.ab = count( a, b, PIXEL_THRESHOLD, diff );
		const allowed = declared ? Math.ceil( MAX_DIFFERENT_DECLARED * a.width * a.height ) : MAX_DIFFERENT;
		if ( row.ab === null || row.ab > allowed ) { row.verdict = row.ab === null ? 'different size' : `${row.ab} pixels differ (allowed ${allowed})`; regressions.push( name ); await diff.write( path.join( dirDiff, name + '.jpg' ) ); } else { if ( row.ab === 0 ) identical ++; row.verdict = 'same'; }
		rows.push( row );

	}

	Object.assign( res, { rendered: base.a.made.length, compared, identical, unstable, regressions, headOnlyFailures: head.failed.filter( e => ! base.a.failed.includes( e ) ), failedOnBoth: head.failed.filter( e => base.a.failed.includes( e ) ),
		shipped: { total: shippedTotal, head: shippedHead, base: shippedBase }, rows: rows.filter( r => r.verdict !== 'same' ).slice( 0, 200 ), diffImages: regressions.length ? path.relative( ctx.tree, dirDiff ) : null } );
	// some examples draw nothing the kernel handles; none at all means that it is dead
	const hasKernel = fs.existsSync( path.join( ctx.tree, 'src/wasm/kernel.wasm.js' ) ), made = head.made.filter( e => ! e.startsWith( 'webgpu_' ) );
	res.kernelIdle = hasKernel ? made.filter( e => ! head.ran.has( e ) ) : [];
	const dead = hasKernel && made.length > 0 && res.kernelIdle.length === made.length;
	if ( regressions.length || compared === 0 || dead ) res.status = 'fail';
	res.summary = `${compared - regressions.length}/${compared} examples drawn the same as base on ${gpu.webgl} (threshold ${PIXEL_THRESHOLD}, ${declared ? MAX_DIFFERENT_DECLARED * 100 + '% of pixels' : MAX_DIFFERENT + ' pixels'} allowed)`
		+ ( unstable.length ? `; ${unstable.length} not deterministic on base, not judged` : '' )
		+ ( dead ? '; THE KERNEL DID NOT RUN in any example: stock was compared with stock' : hasKernel ? `; the kernel ran in ${made.length - res.kernelIdle.length} of ${made.length} WebGL examples` : '' )
		+ `; advisory, three's shipped references: head ${shippedHead}/${shippedTotal}, base ${shippedBase}/${shippedTotal}`
		+ ( gpu.software ? ' [SOFTWARE RENDERER: advisory only]' : '' );
	return res;

}
