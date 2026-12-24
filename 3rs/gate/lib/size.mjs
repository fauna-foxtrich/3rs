// Component 7: bytes. The kernel .wasm as embedded in src/wasm/kernel.wasm.js, and three's build outputs
// (the tree's own rollup config, built in memory; nothing in build/ is touched). Reported, never a failure.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { sh, gitOk, baseTree, cacheGet, cacheSet, GATE_DIR } from './common.mjs';

const KERNEL = 'src/wasm/kernel.wasm.js';

function kernelBytes( text ) {

	const m = text && /KERNEL_WASM_(BASE64|HEX)\s*=\s*"([A-Za-z0-9+/=]*)"/.exec( text );
	if ( ! m ) return null;
	const buf = Buffer.from( m[ 2 ], m[ 1 ].toLowerCase() );
	return { bytes: buf.length, gzip: zlib.gzipSync( buf, { level: 9 } ).length };

}

export async function buildSizes( ctx, tree, writeDir = null ) {

	const args = [ path.join( GATE_DIR, 'lib/build-worker.mjs' ), tree ];
	if ( writeDir ) args.push( '--write', writeDir );
	const r = await sh( process.execPath, args, { timeout: 10 * 60000 } );
	try { return JSON.parse( r.stdout ); } catch ( e ) { return { error: ( r.stderr || r.stdout ).trim().split( '\n' ).slice( - 5 ).join( '\n' ) }; }

}

// The built files of head or base, on disk, built once per run (base: once per commit, kept in the cache).
const builds = {};
export function ensureBuild( ctx, which ) {

	const key = which === 'head' ? which : ctx.base.sha; // in a release step the parts have two bases (run.mjs)
	return builds[ key ] = builds[ key ] || ( async () => {

		if ( which === 'head' ) { const dir = path.join( ctx.cacheDir, 'head-build-' + process.pid ); ctx.tmp.push( dir ); return { dir, ...( wrap( await buildSizes( ctx, ctx.tree, dir ) ) ) }; }
		const dir = path.join( ctx.cacheDir, ctx.base.sha, 'build' );
		const cached = cacheGet( ctx, ctx.base.sha, 'size-build' );
		if ( cached && ! cached.error && Object.keys( cached ).every( f => fs.existsSync( path.join( dir, f ) ) ) ) return { dir, sizes: cached };
		const sizes = await buildSizes( ctx, await baseTree( ctx ), dir );
		if ( ! sizes.error ) cacheSet( ctx, ctx.base.sha, 'size-build', sizes );
		return { dir, ...wrap( sizes ) };

	} )();

}

const wrap = sizes => sizes.error ? { error: sizes.error } : { sizes };

export async function size( ctx ) {

	const headKernel = fs.existsSync( path.join( ctx.tree, KERNEL ) ) ? kernelBytes( fs.readFileSync( path.join( ctx.tree, KERNEL ), 'utf8' ) ) : null;
	const baseKernel = kernelBytes( gitOk( ctx.tree, 'show', `${ctx.base.sha}:${KERNEL}` ) );
	const [ h, b ] = await Promise.all( [ ensureBuild( ctx, 'head' ), ensureBuild( ctx, 'base' ) ] );
	const head = h.error ? { error: h.error } : h.sizes, base = b.error ? { error: b.error } : b.sizes;

	const rows = [ { file: 'kernel.wasm', head: headKernel, base: baseKernel } ];
	if ( ! head.error ) for ( const name of Object.keys( head ).sort() ) rows.push( { file: 'build/' + name, head: head[ name ], base: base.error ? null : base[ name ] || null } );
	for ( const r of rows ) r.delta = r.head && r.base ? r.head.bytes - r.base.bytes : null;
	const mod = rows.find( r => r.file === 'build/three.module.js' ), core = rows.find( r => r.file === 'build/three.core.js' );
	const res = { status: head.error ? 'error' : 'pass', rows, error: head.error || base.error || null };
	const fmt = n => n === null ? 'n/a' : ( n >= 0 ? '+' : '−' ) + Math.abs( n ).toLocaleString( 'en-US' );
	res.summary = head.error ? 'build failed: ' + head.error.split( '\n' ).pop()
		: `kernel.wasm ${headKernel ? headKernel.bytes.toLocaleString( 'en-US' ) : 0} B (${baseKernel ? fmt( headKernel.bytes - baseKernel.bytes ) : 'new'}); three.core.js + three.module.js ${fmt( ( core && core.delta !== null ? core.delta : 0 ) + ( mod && mod.delta !== null ? mod.delta : 0 ) )} B`;
	return res;

}
