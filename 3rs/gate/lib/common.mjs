// Shared plumbing for the gate: git, cache, static server, browser launch (every browser is tracked and killed on exit).
import { spawn, execFile, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const GATE_DIR = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '..' );

export const git = ( tree, ...args ) => execFileSync( 'git', [ '-C', tree, ...args ], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: [ 'ignore', 'pipe', 'pipe' ] } );
export const gitOk = ( tree, ...args ) => { try { return git( tree, ...args ); } catch ( e ) { return null; } };
export const gitBytes = ( tree, ...args ) => { try { return execFileSync( 'git', [ '-C', tree, ...args ], { maxBuffer: 1 << 28, stdio: [ 'ignore', 'pipe', 'ignore' ] } ); } catch ( e ) { return null; } };

// Run a child process; resolves { code, stdout, stderr, ms }. Never rejects on a non-zero exit.
export function sh( cmd, args, opts = {} ) {

	return new Promise( resolve => {

		const t0 = Date.now();
		const child = spawn( cmd, args, { cwd: opts.cwd, env: opts.env || process.env, stdio: [ 'ignore', 'pipe', 'pipe' ], detached: true } );
		children.add( child );
		let stdout = '', stderr = '';
		child.stdout.on( 'data', d => { stdout += d; if ( opts.onLine ) String( d ).split( '\n' ).forEach( l => l && opts.onLine( l ) ); } );
		child.stderr.on( 'data', d => { stderr += d; } );
		const timer = opts.timeout ? setTimeout( () => { stderr += `\n[gate] killed after ${opts.timeout} ms`; killTree( child ); }, opts.timeout ) : null;
		child.on( 'close', code => { children.delete( child ); if ( timer ) clearTimeout( timer ); resolve( { code, stdout, stderr, ms: Date.now() - t0 } ); } );
		child.on( 'error', e => { children.delete( child ); if ( timer ) clearTimeout( timer ); resolve( { code: 127, stdout, stderr: stderr + e.message, ms: Date.now() - t0 } ); } );

	} );

}

const children = new Set();
const browsers = new Set();
const servers = new Set();
const tmpDirs = new Set();
const undo = new Set();
// Register something that must be put back even if the gate is interrupted (returns a function that does it now).
export function onCleanup( fn ) { const once = () => { if ( undo.delete( once ) ) fn(); }; undo.add( once ); return once; }
function killTree( child ) { try { process.kill( - child.pid, 'SIGKILL' ); } catch ( e ) { try { child.kill( 'SIGKILL' ); } catch ( e2 ) { /* gone */ } } }

// Kill everything the gate started. Safe to call twice.
export function cleanupSync() {

	for ( const b of browsers ) { const p = b.process(); if ( p && p.pid ) { try { process.kill( - p.pid, 'SIGKILL' ); } catch ( e ) { try { p.kill( 'SIGKILL' ); } catch ( e2 ) { /* gone */ } } } }
	browsers.clear();
	for ( const c of children ) killTree( c );
	children.clear();
	for ( const s of servers ) { try { s.close(); s.closeAllConnections && s.closeAllConnections(); } catch ( e ) { /* closed */ } }
	servers.clear();
	for ( const u of [ ...undo ] ) { try { u(); } catch ( e ) { process.stderr.write( '[gate] cleanup failed: ' + e.message + '\n' ); } }
	for ( const d of tmpDirs ) { try { fs.rmSync( d, { recursive: true, force: true } ); } catch ( e ) { /* busy */ } }
	tmpDirs.clear();

}

process.on( 'exit', cleanupSync );
for ( const sig of [ 'SIGINT', 'SIGTERM', 'SIGHUP' ] ) process.on( sig, () => { cleanupSync(); process.exit( 130 ); } );

// ---- cache: one JSON per (commit, key). Only clean commits are cached; a dirty tree never is.
export function cacheGet( ctx, sha, key ) {

	if ( ctx.noCache ) return null;
	try { return JSON.parse( fs.readFileSync( path.join( ctx.cacheDir, sha, key + '.json' ), 'utf8' ) ); } catch ( e ) { return null; }

}

export function cacheSet( ctx, sha, key, value ) {

	const dir = path.join( ctx.cacheDir, sha );
	fs.mkdirSync( dir, { recursive: true } );
	fs.writeFileSync( path.join( dir, key + '.json' ), JSON.stringify( value ) );

}

export const slug = s => String( s ).replace( /[^A-Za-z0-9._-]+/g, '_' ).slice( 0, 80 );

// ---- base tree: a detached worktree of the base commit, created on first use, removed at the end.
export async function baseTree( ctx ) {

	if ( ctx.base.tree ) return ctx.base.tree;
	const dir = path.join( ctx.cacheDir, 'wt-' + ctx.base.sha.slice( 0, 12 ) );
	if ( ! fs.existsSync( path.join( dir, 'package.json' ) ) ) {

		gitOk( ctx.tree, 'worktree', 'prune' );
		fs.rmSync( dir, { recursive: true, force: true } );
		fs.mkdirSync( path.dirname( dir ), { recursive: true } );
		git( ctx.tree, 'worktree', 'add', '--detach', dir, ctx.base.sha );

	}

	// the base is graded with the same dependencies as the head
	const nm = path.join( dir, 'node_modules' );
	if ( ! fs.existsSync( nm ) && fs.existsSync( path.join( ctx.tree, 'node_modules' ) ) ) fs.symlinkSync( fs.realpathSync( path.join( ctx.tree, 'node_modules' ) ), nm );
	ctx.base.tree = dir;
	return dir;

}

// ---- any other commit on disk (the organ reference, see run.mjs --organ-base): same scheme as the base tree
const refTrees = new Map();
export async function refTree( ctx, sha ) {

	if ( sha === ctx.base.sha ) return baseTree( ctx );
	if ( refTrees.has( sha ) ) return refTrees.get( sha );
	const dir = path.join( ctx.cacheDir, 'wt-' + sha.slice( 0, 12 ) );
	if ( ! fs.existsSync( path.join( dir, 'package.json' ) ) ) {

		gitOk( ctx.tree, 'worktree', 'prune' );
		fs.rmSync( dir, { recursive: true, force: true } );
		git( ctx.tree, 'worktree', 'add', '--detach', dir, sha );

	}

	const nm = path.join( dir, 'node_modules' );
	if ( ! fs.existsSync( nm ) && fs.existsSync( path.join( ctx.tree, 'node_modules' ) ) ) fs.symlinkSync( fs.realpathSync( path.join( ctx.tree, 'node_modules' ) ), nm );
	refTrees.set( sha, dir );
	onCleanup( () => { if ( ctx.keepBase ) return; try { fs.rmSync( nm, { force: true } ); } catch ( e ) { /* not a link */ } gitOk( ctx.tree, 'worktree', 'remove', '--force', dir ); fs.rmSync( dir, { recursive: true, force: true } ); gitOk( ctx.tree, 'worktree', 'prune' ); refTrees.delete( sha ); } );
	return dir;

}

// Port number k (0..9) of the gate's ten: GATE_PORT + k, or the k-th entry of GATE_PORTS (a comma-separated list,
// for a machine where the ten in a row are not free; an entry may repeat for stages that never run together).
export function portAt( ctx, k ) {

	const list = ( process.env.GATE_PORTS || '' ).split( ',' ).map( s => Number( s.trim() ) ).filter( n => n > 0 );
	return list.length > k ? list[ k ] : ctx.port + k;

}

export function dropBaseTree( ctx ) {

	if ( ! ctx.base.tree || ctx.keepBase ) return;
	try { fs.rmSync( path.join( ctx.base.tree, 'node_modules' ), { force: true } ); } catch ( e ) { /* not a link */ }
	gitOk( ctx.tree, 'worktree', 'remove', '--force', ctx.base.tree );
	fs.rmSync( ctx.base.tree, { recursive: true, force: true } );
	gitOk( ctx.tree, 'worktree', 'prune' );
	ctx.base.tree = null;

}

// ---- static server. routes: [ [ urlPrefix, directory ], ... ]; the longest matching prefix wins.
const MIME = { '.html': 'text/html', '.js': 'application/javascript', '.mjs': 'application/javascript', '.json': 'application/json', '.css': 'text/css',
	'.png': 'image/png', '.jpg': 'image/jpeg', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.glb': 'model/gltf-binary',
	'.gltf': 'model/gltf+json', '.ico': 'image/x-icon', '.txt': 'text/plain', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4', '.woff2': 'font/woff2', '.ttf': 'font/ttf' };

export function serve( routes, port, { isolate = false, gitDir = null } = {} ) {

	// a directory is a path on disk, or "git:<sha>" to serve the files of a commit straight from the object store
	const table = routes.map( ( [ prefix, dir ] ) => [ prefix, dir.startsWith( 'git:' ) ? dir : path.resolve( dir ) ] ).sort( ( a, b ) => b[ 0 ].length - a[ 0 ].length );
	const server = http.createServer( ( req, res ) => {

		const url = decodeURIComponent( req.url.split( '?' )[ 0 ] );
		const hit = table.find( ( [ prefix ] ) => url.startsWith( prefix ) );
		const headers = { 'Content-Type': MIME[ path.extname( url ).toLowerCase() ] || 'application/octet-stream', 'Cache-Control': 'no-store' };
		if ( isolate ) Object.assign( headers, { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' } );
		if ( hit && hit[ 1 ].startsWith( 'git:' ) ) {

			const rel = path.posix.normalize( url.slice( hit[ 0 ].length ) );
			if ( rel.startsWith( '..' ) ) { res.writeHead( 404 ); return res.end(); }
			execFile( 'git', [ '-C', gitDir, 'cat-file', 'blob', `${hit[ 1 ].slice( 4 )}:${rel}` ], { encoding: 'buffer', maxBuffer: 1 << 28 }, ( err, out ) => {

				if ( err ) { res.writeHead( 404 ); return res.end(); }
				res.writeHead( 200, headers ); res.end( out );

			} );
			return;

		}

		const file = hit ? path.join( hit[ 1 ], url.slice( hit[ 0 ].length ) ) : null;
		if ( ! file || ! ( file === hit[ 1 ] || file.startsWith( hit[ 1 ] + path.sep ) ) || ! fs.existsSync( file ) || fs.statSync( file ).isDirectory() ) { res.writeHead( 404 ); return res.end(); }
		res.writeHead( 200, headers );
		fs.createReadStream( file ).pipe( res );

	} );
	servers.add( server );
	return new Promise( ( resolve, reject ) => {

		server.once( 'error', e => reject( new Error( `port ${port}: ${e.message} (set GATE_PORT to a free range of 10 ports)` ) ) );
		server.listen( port, '127.0.0.1', () => resolve( { port, url: `http://localhost:${port}`, close: () => { servers.delete( server ); server.closeAllConnections && server.closeAllConnections(); server.close(); } } ) );

	} );

}

// ---- browser
export function findChrome() {

	const candidates = [ process.env.GATE_CHROME, process.env.PUPPETEER_EXECUTABLE_PATH ].filter( Boolean );
	for ( const c of candidates ) if ( fs.existsSync( c ) && ! c.endsWith( 'chrome-gpu.sh' ) ) return c;
	return null; // let puppeteer use the browser it downloaded

}

async function systemChrome( puppeteer ) {

	const own = findChrome();
	if ( own ) return own;
	try { const p = puppeteer.executablePath(); if ( p && fs.existsSync( p ) ) return p; } catch ( e ) { /* none downloaded */ }
	for ( const c of [ '/opt/google/chrome/chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser' ] ) if ( fs.existsSync( c ) ) return c;
	throw new Error( 'no Chrome found: set GATE_CHROME to a Chrome/Chromium binary' );

}

export async function chromeVersion( ctx ) {

	const bin = await systemChrome( await loadPuppeteer( ctx.tree ) );
	const r = await sh( bin, [ '--version' ], { timeout: 20000 } );
	return { bin, version: r.stdout.trim() || 'unknown' };

}

export async function loadPuppeteer( tree ) {

	const req = createRequire( path.join( tree, 'package.json' ) );
	const mod = await import( pathToFileURL( req.resolve( 'puppeteer' ) ).href );
	return mod.default && mod.default.launch ? mod.default : mod;

}

// three's own launch flags (test/unit/puppeteer.unit.js and test/e2e/puppeteer.js agree on these)
export const THREE_FLAGS = [ '--hide-scrollbars', '--enable-unsafe-webgpu', '--enable-features=Vulkan', '--disable-vulkan-surface', '--ignore-gpu-blocklist',
	'--disable-gpu-driver-bug-workarounds', '--disable-gpu-watchdog', '--no-sandbox' ];
// the software Vulkan driver three's scripts point at (absent on many machines; then Chrome falls back to SwiftShader)
export const THREE_VK = '/usr/share/vulkan/icd.d/lvp_icd.x86_64.json';

// The Vulkan driver of the real GPU. With several ICDs installed and none forced, headless Chrome on Linux picks
// SwiftShader (measured on hearth, Chrome 156), so a real-GPU run has to name the driver.
export function findGpuIcd() {

	if ( process.env.GATE_VK_ICD ) return process.env.GATE_VK_ICD;
	for ( const dir of [ '/usr/share/vulkan/icd.d', '/etc/vulkan/icd.d' ] ) for ( const name of [ 'nvidia_icd.json', 'nvidia_icd.x86_64.json' ] ) {

		if ( fs.existsSync( path.join( dir, name ) ) ) return path.join( dir, name );

	}

	return ''; // other vendors: set GATE_VK_ICD. The renderer probe decides whether it worked, not this function.

}

// Environment that makes three's unmodified scripts (which hard-set VK_DRIVER_FILES) run on the real GPU.
export async function gpuEnv( ctx ) {

	const puppeteer = await loadPuppeteer( ctx.tree );
	return { ...process.env, PUPPETEER_EXECUTABLE_PATH: path.join( GATE_DIR, 'chrome-gpu.sh' ), GATE_CHROME: await systemChrome( puppeteer ), GATE_VK_ICD: findGpuIcd() };

}

// SwiftShader, Chrome's built-in CPU rasteriser: WebGL without any GPU or Vulkan driver, the same on every machine.
export const SWIFTSHADER_FLAGS = [ '--hide-scrollbars', '--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-gpu-watchdog' ];

// mode 'software': exactly what three's unit-test script does (on a machine without lavapipe that means no WebGL
// at all, and three's GPU-dependent unit tests skip themselves). mode 'swiftshader': WebGL guaranteed, on the CPU.
// mode 'gpu': three's flags through chrome-gpu.sh, on the real GPU.
export async function launch( ctx, mode = 'software', extra = {} ) {

	const puppeteer = await loadPuppeteer( ctx.tree );
	const userDataDir = fs.mkdtempSync( path.join( os.tmpdir(), '3rs-gate-chrome-' ) );
	tmpDirs.add( userDataDir );
	const env = mode === 'gpu' ? await gpuEnv( ctx ) : mode === 'swiftshader' ? { ...process.env } : { ...process.env, VK_DRIVER_FILES: THREE_VK };
	if ( mode === 'swiftshader' ) { delete env.VK_DRIVER_FILES; delete env.VK_ICD_FILENAMES; }
	const browser = await puppeteer.launch( {
		executablePath: mode === 'gpu' ? env.PUPPETEER_EXECUTABLE_PATH : await systemChrome( puppeteer ),
		headless: true, args: [ ...( mode === 'swiftshader' ? SWIFTSHADER_FLAGS : THREE_FLAGS ), ...( extra.args || [] ) ], env, defaultViewport: extra.viewport || null, protocolTimeout: 0, userDataDir, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false
	} );
	browsers.add( browser );
	const close = browser.close.bind( browser );
	browser.close = async () => {

		const proc = browser.process();
		try { await Promise.race( [ close(), new Promise( r => setTimeout( r, 5000 ) ) ] ); } catch ( e ) { /* already dead */ }
		if ( proc && proc.pid ) { try { process.kill( - proc.pid, 'SIGKILL' ); } catch ( e ) { try { proc.kill( 'SIGKILL' ); } catch ( e2 ) { /* gone */ } } }
		browsers.delete( browser );
		try { fs.rmSync( userDataDir, { recursive: true, force: true } ); tmpDirs.delete( userDataDir ); } catch ( e ) { /* cleanupSync retries */ }

	};

	return browser;

}

const SOFTWARE = /swiftshader|llvmpipe|lavapipe|softpipe|software|basic render|subzero/i;
export const isSoftwareRenderer = s => ! s || SOFTWARE.test( s );

// What does this launch mode actually render with? Never trust flags: ask the page.
export async function probeRenderer( ctx, mode, port ) {

	const srv = await serve( [ [ '/', path.join( GATE_DIR, 'pages' ) ] ], port, { isolate: true } );
	const browser = await launch( ctx, mode );
	try {

		const page = await browser.newPage();
		await page.goto( srv.url + '/blank.html' );
		const r = await page.evaluate( async () => {

			const out = { webgl: null, webgpu: null, isolated: self.crossOriginIsolated };
			const gl = document.createElement( 'canvas' ).getContext( 'webgl2' );
			if ( gl ) { const e = gl.getExtension( 'WEBGL_debug_renderer_info' ); out.webgl = e ? gl.getParameter( e.UNMASKED_RENDERER_WEBGL ) : gl.getParameter( gl.RENDERER ); }
			try { const a = navigator.gpu && await navigator.gpu.requestAdapter(); out.webgpu = a ? [ a.info.vendor, a.info.architecture, a.info.device, a.info.description ].filter( Boolean ).join( ' | ' ) : null; } catch ( e ) { out.webgpu = 'error: ' + e.message; }
			return out;

		} );
		return { ...r, chrome: await browser.version(), software: isSoftwareRenderer( r.webgl ) };

	} finally {

		await browser.close();
		srv.close();

	}

}

export const median = a => { const s = [ ...a ].sort( ( x, y ) => x - y ); return s.length ? ( s[ ( s.length - 1 ) >> 1 ] + s[ s.length >> 1 ] ) / 2 : NaN; };
export const geomean = a => a.length ? Math.exp( a.reduce( ( s, x ) => s + Math.log( x ), 0 ) / a.length ) : NaN;
