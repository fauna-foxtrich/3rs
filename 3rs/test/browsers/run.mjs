// The tests in any browser: this tree against stock three (3rs/stock.mjs) in the same page, or in two pages of the same browser. The gate runs
// in Chrome; this is for Firefox and Safari. A page (host.html) asks for one job after another and posts the results, so nothing drives the
// browser from outside: Safari needs no "allow remote automation", only the address opened in it.
//   node 3rs/test/browsers/run.mjs --browser '/path/to/firefox'    Firefox, headless, with a profile of its own (or chrome)
//   node 3rs/test/browsers/run.mjs --open "open -a Safari"         runs that command with the address behind it; --open - prints the address and waits
//        [--parts app,first-touch,node,scenarios,examples,speed]   [--only TEXT,TEXT2]   [--programs 4000]   [--rounds 5]   [--scenes static:10000,...]   [--also off=submit,off=cull+submit]   [--log FILE: everything, one JSON a line]
//        [--bursts N: length of the churn job]   [--long N: that many frames more in the speed page, for a profiler]
//        [--app DIR,DIR2]   DIR: an app (main.js, which sets window.result); DIR2: a built package, unpacked. Bundled with the esbuild of ECO_LIBS (3rs/test/ecosystem)
//   GATE_PORT (8770). From another machine: ssh -R 8770:localhost:8770, so that the page is on localhost there too.
// first-touch  random programs (3rs/test/first-touch); node: the other command-line tests, played by node-shim.js; scenarios: 3rs/diff/*.scenario.mjs.
// "Same" counts only with the kernel at work: every job says what it called, and fails when that is nothing. Exit 1 on a failure.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { pristine, STOCK_REVISION } from '../../stock.mjs';

const here = import.meta.dirname, tree = path.resolve( here, '../../..' ), stock = pristine( { full: true } );
const opt = ( k, d ) => { const i = process.argv.indexOf( '--' + k ); return i < 0 ? d : process.argv[ i + 1 ]; };
const port = Number( process.env.GATE_PORT || 8770 ), parts = opt( 'parts', 'app,first-touch,node,scenarios,examples,speed' ).split( ',' ), only = opt( 'only', '' ), programs = Number( opt( 'programs', 4000 ) ), rounds = Number( opt( 'rounds', 5 ) );
const log = opt( 'log' ), T = '/@t/3rs/test/', jobs = [], tmp = fs.mkdtempSync( path.join( os.tmpdir(), '3rs-browsers-' ) );
const ran = r => r && Object.values( r ).some( n => n > 0 );

// ---- what is run: [ name, job, judge( result ) -> [ ok, text ] ]
const add = ( part, name, job, judge ) => { if ( parts.includes( part ) && only.split( ',' ).some( o => name.includes( o ) ) ) jobs.push( { id: jobs.length, name, ...job, judge } ); };
const last = r => r.out.trimEnd().split( '\n' ).filter( l => l !== '' );
const node = ( part, name, file, argv = [], show = r => last( r ).pop() ) => add( part, name, { kind: 'node', file: T + file, argv }, r => [ r.code === 0 || r.code === undefined && ! r.error, ( r.code === 0 ? show( r ) : ( r.out || '' ).slice( - 3000 ) + ( r.error || '' ) ) ] );

if ( opt( 'app' ) ) {

	const [ app, pack ] = opt( 'app' ).split( ',' ).map( d => path.resolve( d ) ), libs = createRequire( path.join( process.env.ECO_LIBS, 'package.json' ) ), esbuild = libs( 'esbuild' );
	const FORMS = { stock: [ stock, 'esm', 'main.js' ], esm: [ pack, 'esm', 'main.js' ], 'iife, inline': [ pack, 'iife', 'inline' ] };
	for ( const [ name, [ three, format, entry ] ] of Object.entries( FORMS ) ) {

		const out = path.join( tmp, 'app', name.replace( ', ', '-' ) );
		fs.mkdirSync( out, { recursive: true } );
		const at = p => p === 'three' ? 'build/three.module.js' : p.replace( /^three\/addons/, 'examples/jsm' ).replace( 'three/inline-wasm', 'build/three.inline-wasm.js' );
		await esbuild.build( { stdin: { contents: ( entry === 'inline' ? 'import "three/inline-wasm";' : '' ) + 'import "./main.js";', resolveDir: app }, bundle: true, minify: true, format, outfile: path.join( out, 'app.js' ), logLevel: 'error', plugins: [ { name: 'three', setup( b ) {

			b.onResolve( { filter: /^three($|\/)/ }, a => ( { path: path.join( three, at( a.path ) ), sideEffects: true } ) );
			b.onResolve( { filter: /^\.\/main\.js$/ }, () => ( { path: path.join( app, 'main.js' ), sideEffects: true } ) ); // it lies in three's tree, whose package.json says it has none
			b.onResolve( { filter: /^three-mesh-bvh$/ }, () => ( { path: path.join( process.env.ECO_LIBS, 'node_modules/three-mesh-bvh/src/index.js' ) } ) );

		} } ] } );
		if ( three === pack && format === 'esm' ) for ( const f of fs.readdirSync( path.join( pack, 'build' ) ) ) if ( f.endsWith( '.wasm' ) ) fs.copyFileSync( path.join( pack, 'build', f ), path.join( out, f ) );
		fs.writeFileSync( path.join( out, 'index.html' ), `<!DOCTYPE html><meta charset="utf-8"><body><canvas></canvas><script>window.said = []; addEventListener( 'error', e => said.push( e.message ) ); addEventListener( 'unhandledrejection', e => said.push( String( e.reason ) ) ); for ( const k of [ 'warn', 'error' ] ) console[ k ] = ( ...a ) => said.push( k + ' ' + a.join( ' ' ) );</script><script src="/@gate/kernel-calls.js"></script><script src="/@gate/gl-recorder.js"></script><script type="module">Object.defineProperty( window, 'result', { configurable: true, set( v ) { const t = window.__glTrace, c = t.contexts[ 0 ]; Object.defineProperty( window, 'result', { value: { result: v, calls: c.hashes.length, hash: t.summary( c ).hash, ran: window.__kernelCalls.take(), said } } ); } } );</script><script ${ format === 'esm' ? 'type="module"' : 'defer' } src="app.js"></script>` );

	}

	let want = null;
	const NEED = [ 'seam', 'cull', 'submit', 'shadow', 'geom', 'data', 'solids', 'shape', 'anim', 'batched', 'raycast', 'parse' ];
	for ( const name in FORMS ) add( 'app', 'app ' + name, { kind: 'open', url: `/@tmp/app/${ name.replace( ', ', '-' ) }/` }, r => {

		if ( r.error ) return [ false, r.error ];
		if ( name === 'stock' ) { want = r; return [ r.calls > 30000 && ! ran( r.ran ), `${ r.calls } GL calls ${ r.said.join( '; ' ) }` ]; }
		const idle = NEED.filter( k => ! r.ran[ k ] ), same = r.hash === want.hash && r.calls === want.calls && JSON.stringify( r.result ) === JSON.stringify( want.result );
		return [ same && idle.length === 0, `${ r.calls } GL calls, ${ same ? 'as stock' : 'DIFFERENT: ' + r.hash + ' / ' + want.hash + ' ' + ( r.result.find( ( x, i ) => x !== want.result[ i ] ) || '' ) }; kernels: ${ idle.length ? 'NOT ' + idle : 'all' } ${ r.said.join( '; ' ) }` ];

	} );

}

node( 'first-touch', 'first-touch, the fixed cases', 'first-touch/run.mjs', [ '--cases', '200' ], r => last( r ).filter( l => /^first-touch/.test( l ) ).join( '\n' ) );
for ( let at = 0; at < programs; at += 500 ) node( 'first-touch', `first-touch, seeds from ${ 5e8 + at }`, 'first-touch/run.mjs', [ '--mix', '--nocases', '--cases', '500', '--seed', String( 5e8 + at ), ...( at % 1000 ? [ '--default' ] : [] ) ] );
node( 'node', 'children', 'children/run.mjs' );
node( 'node', 'objects', 'objects/run.mjs' );
node( 'node', 'random-render', 'random-render/run.mjs', [ '--seeds', '1-20' ], r => last( r ).join( '\n' ) );
node( 'node', 'picking on stock', 'picking/stock.mjs', [ '--seeds', '10' ], r => last( r ).filter( l => ! l.startsWith( ' ' ) ).join( '\n' ) );
node( 'node', 'mixers on stock', 'anim/stock-diff.mjs', [], r => last( r ).join( '\n' ) );
node( 'node', 'geometry on stock', 'data/stock.mjs' );
node( 'node', 'webgpu-reads', 'webgpu-reads/run.mjs', [ '--random', '100' ] );
add( 'node', 'objects made and dropped', { kind: 'open', url: 'churn.html?' + opt( 'bursts', 40 ), wait: 300000 }, r => { if ( r.error ) return [ false, r.error ]; const burst = r.first.slots - ( r.start.slots - r.start.free ), share = r.last.slots / ( opt( 'bursts', 40 ) * burst ); return [ r.problems.length === 0 && ran( r.ran ) && share < 0.9, `${ r.problems.join( '; ' ) || 'every survivor right' }; ${ r.last.slots } slots for ${ opt( 'bursts', 40 ) } bursts of ${ burst }: ${ ( 100 - 100 * share ).toFixed( 0 ) } % came back while it ran; ${ ( r.last.memory / 1048576 ).toFixed( 0 ) } MB of slab` ]; } );
const NODE_ONLY = [ 'children', 'objects', 'retain', 'first-touch' ]; // played above; retain needs gc()
for ( const f of fs.readdirSync( path.join( tree, '3rs/diff' ) ).filter( f => f.endsWith( '.scenario.mjs' ) && ! NODE_ONLY.includes( f.split( '.' )[ 0 ] ) ) ) add( 'scenarios', 'scenario ' + f.split( '.' )[ 0 ], { kind: 'scenario', file: '/@t/3rs/diff/' + f }, r => [ ! r.error && r.cases > 0 && r.mismatches === 0 && ran( r.ran ), r.error || `${ r.cases } cases, ${ r.mismatches } mismatches; ${ Object.keys( r.ran ) } ${ r.mismatches ? r.notes : '' }` ] );

const EXAMPLES = [ 'webgl_animation_keyframes', 'webgl_animation_skinning_blending', 'webgl_animation_skinning_morph', 'webgl_clipping_advanced', 'webgl_geometry_extrude_shapes', 'webgl_geometry_text', 'webgl_instancing_performance', 'webgl_instancing_scatter', 'webgl_interactive_cubes', 'webgl_interactive_raycasting_points', 'webgl_lights_physical', 'webgl_loader_stl', 'webgl_lod', 'webgl_materials_car', 'webgl_mesh_batch', 'webgl_morphtargets_horse', 'webgl_multiple_elements_text', 'webgl_postprocessing_unreal_bloom', 'webgl_shadowmap_csm', 'webgl_shadowmap_pointlight', 'webgl_sprites' ];
for ( const name of EXAMPLES ) add( 'examples', 'example ' + name, { kind: 'example', example: name, trees: [ '@stock', '@stock', '@t' ] }, r => r.error ? [ false, r.error ] : [ r.different[ 1 ] === 0 && r.colours > 1 && ran( r.ran[ 2 ] ) && ! ran( r.ran[ 0 ] ) || r.different[ 0 ] !== 0 && null, `${ r.size }, ${ r.colours } colours; stock and stock differ in ${ r.different[ 0 ] } pixels, stock and 3rs in ${ r.different[ 1 ] }; kernels ${ Object.keys( r.ran[ 2 ] ) }${ JSON.stringify( r.said[ 0 ] ) === JSON.stringify( r.said[ 2 ] ) ? '' : ' CONSOLE ' + JSON.stringify( [ r.said[ 0 ], r.said[ 2 ] ] ).slice( 0, 600 ) }` ] );

const times = {};
const sides = [ '@stock', '@t', ...opt( 'also', '' ).split( ',' ).filter( x => x ).map( x => '@t ' + x ) ]; // '@t off=submit': with these in __3RS
for ( let r = 0; r < rounds; r ++ ) for ( const s of opt( 'scenes', 'static:10000,moving:10000,unique:10000' ).split( ',' ) ) for ( let i = 0; i < sides.length; i ++ ) {

	const side = sides[ ( i + r ) % sides.length ], [ t, cfg = '' ] = side.split( ' ' ), [ scene, n ] = s.split( ':' );
	add( 'speed', `speed ${ s } ${ side } ${ r }`, { kind: 'open', wait: 200000, url: `speed.html?long=${ opt( 'long', 0 ) }&tree=${ t }&scene=${ scene }&n=${ n }&${ cfg }` }, x => { if ( x.error ) return [ false, x.error ]; ( ( times[ s ] ||= {} )[ side ] ||= [] ).push( x ); return [ side !== '@t' || x.ran > 0, `cpu ${ x.cpu.toFixed( 2 ) } ms, with the picture ${ x.frame.toFixed( 2 ) } ms, ${ x.calls } draws` ]; } );

}

// ---- the server
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json', '.css': 'text/css' };
const MAP = ( () => { const shim = '/@t/3rs/test/browsers/node-shim.js', imports = {}, scopes = {}; for ( const m of [ 'path', 'fs', 'os', 'url', 'child_process', 'worker_threads', 'module', 'crypto' ] ) imports[ 'node:' + m ] = shim; for ( const t of [ '/@t/', '/@stock/', '/@rust/' ] ) scopes[ t ] = { three: t + 'src/Three.js' }; return JSON.stringify( { imports, scopes } ); } )();
const read = ( ...p ) => fs.readFileSync( path.join( tree, ...p ), 'utf8' );
const BLANK = `<!DOCTYPE html><meta charset="utf-8"><script>window.__3RS = window.__3RS || {}; window.__3RS_GATE = { rust: '/@rust/', stock: '/@stock/', use: v => { window.__3RS.off = v === 'stock'; } };</script><script src="/@gate/kernel-calls.js"></script><script src="/@t/3rs/test/browsers/message.js"></script><body></body>`;

function file( url ) {

	const m = url.pathname.match( /^\/@(t|rust|stock|gate|tmp)\/(.*)$/ );
	if ( m === null ) return null;
	const [ , mount, rest ] = m, name = decodeURIComponent( rest ).replace( /(^|\/)$/, '$1index.html' );
	if ( name.includes( '..' ) ) return null;
	if ( mount === 'gate' && name === 'blank.html' ) return [ BLANK, '.html' ];
	const root = { t: tree, rust: tree, stock, gate: path.join( tree, '3rs/gate/pages' ), tmp }[ mount ];
	let p = path.join( root, name );
	if ( ! fs.existsSync( p ) && mount === 'stock' && /^examples\/(?!jsm)/.test( name ) ) p = path.join( tree, name ); // the examples' pages and models are the release's in both trees
	if ( ! fs.existsSync( p ) || ! fs.statSync( p ).isFile() ) return null;
	const ext = path.extname( p );
	let body = fs.readFileSync( p );
	if ( url.search === '?shot' ) {

		const map = JSON.stringify( { imports: { three: '../src/Three.js', 'three/webgpu': '../src/Three.WebGPU.js', 'three/tsl': '../src/Three.TSL.js', 'three/addons/': './jsm/' } } );
		body = body.toString().replace( /<script type="importmap">[^]*?<\/script>/, `<script type="importmap">${ map }</script>` ).replace( /<head>/, `<head><script src="/@t/test/e2e/deterministic-injection.js"></script><script src="/@gate/kernel-calls.js"></script><script src="/@t/3rs/test/browsers/example.js"></script>` );

	}
	if ( /^3rs\/(test|diff)\/.*\.m?js$/.test( rest ) && ! rest.startsWith( '3rs/test/browsers/' ) ) body = body.toString().replace( /\b([ex])\.message\b(?! =[^=])/g, '__message( $1 )' ).replace( /catch \( e \) \{([^\n]*?)String\( e \)/g, 'catch ( e ) {$1__message( e )' );
	if ( mount === 't' && rest.startsWith( '3rs/test/' ) ) body = body.toString().replace( '/*MAP*/', MAP ).replaceAll( "'file://'", 'location.origin' ).replaceAll( "startsWith( 'file:' )", "startsWith( 'http' )" );
	if ( url.search === '?copy=2' ) body = body.toString().replace( /((?:from|import)\s*['"]\.[^'"]+)(['"])/g, '$1?copy=2$2' ); // a second instance of the same files
	return [ body, ext ];

}

const bad = [], unclear = [];
let next = 0, given = null, agent = '', finish;
const over = new Promise( r => { finish = r; } );
function hand( id, r ) {

	const j = jobs[ id ]; if ( given === null || given.id !== id ) return;
	clearTimeout( given.timer ); given = null;
	let ok, text; try { [ ok, text ] = j.judge( r ); } catch ( e ) { ok = false; text = String( e.stack ) + JSON.stringify( r ).slice( 0, 600 ); }
	if ( ok === null ) unclear.push( j.name ); else if ( ! ok ) bad.push( j.name );
	console.log( `${ ok === null ? '?   ' : ok ? 'ok  ' : 'FAIL' } ${ j.name } (${ ( ( Date.now() - j.since ) / 1000 ).toFixed( 0 ) } s): ${ text }` );
	if ( log ) fs.appendFileSync( log, JSON.stringify( { agent, name: j.name, ok, r } ) + '\n' );

}

const server = http.createServer( ( q, s ) => {

	const url = new URL( q.url, 'http://x' );
	const send = ( code, body, type ) => { s.writeHead( code, { 'content-type': type || 'text/plain', 'cache-control': 'no-store', 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp' } ); s.end( body ); };
	if ( url.pathname === '/@job' ) {

		if ( agent === '' ) { agent = url.searchParams.get( 'agent' ); console.log( agent + ', stock r' + STOCK_REVISION ); }
		if ( next === jobs.length ) { send( 200, '{"done":true}' ); return finish(); }
		const j = jobs[ next ++ ]; j.since = Date.now();
		given = { id: j.id, timer: setTimeout( () => { hand( j.id, { error: 'no answer for 10 minutes' } ); finish(); }, 600000 ) };
		return send( 200, JSON.stringify( j ) );

	}

	if ( url.pathname === '/@open' ) { if ( child === null ) console.log( 'the browser did not let the page close its window: close it by hand' ); return send( 200, '' ); }
	if ( url.pathname === '/@done' ) { let b = ''; q.on( 'data', d => { b += d; } ); q.on( 'end', () => { hand( Number( url.searchParams.get( 'id' ) ), JSON.parse( b ) ); send( 200, '' ); } ); return; }
	const f = file( url );
	if ( f === null ) return send( 404, '' );
	send( 200, f[ 0 ], TYPES[ f[ 1 ] ] );

} );
await new Promise( ( f, x ) => server.on( 'error', x ).listen( port, '127.0.0.1', f ) );

// ---- the browser
const address = `http://localhost:${ port }/@t/3rs/test/browsers/host.html`, browser = opt( 'browser' );
let child = null;
if ( browser && /firefox/i.test( browser ) ) {

	const profile = path.join( tmp, 'profile' ); fs.mkdirSync( profile );
	fs.writeFileSync( path.join( profile, 'user.js' ), Object.entries( { 'dom.max_script_run_time': 0, 'browser.shell.checkDefaultBrowser': false, 'datareporting.policy.dataSubmissionEnabled': false, 'toolkit.telemetry.enabled': false, 'app.update.enabled': false, 'webgl.force-enabled': true, 'browser.startup.page': 0, 'dom.allow_scripts_to_close_windows': true, 'extensions.getAddons.cache.enabled': false, 'network.captive-portal-service.enabled': false, 'network.connectivity-service.enabled': false, 'app.normandy.enabled': false, 'browser.safebrowsing.update.enabled': false } ).map( ( [ k, v ] ) => `user_pref( ${ JSON.stringify( k ) }, ${ JSON.stringify( v ) } );` ).join( '\n' ) );
	// headless Firefox has no WebGL without a GPU driver it likes: a window on a display of its own, drawn in software. FIREFOX_GPU=1: as the machine is
	const soft = process.platform === 'linux' && ! process.env.FIREFOX_GPU, args = [ '--no-remote', '--profile', profile, '--width', '1300', '--height', '800', address ];
	child = soft ? spawn( 'xvfb-run', [ '-a', '-s', '-screen 0 1400x900x24', browser, ...args ], { stdio: 'ignore', detached: true, env: { ...process.env, LIBGL_ALWAYS_SOFTWARE: '1', __GLX_VENDOR_LIBRARY_NAME: 'mesa', __EGL_VENDOR_LIBRARY_FILENAMES: '/usr/share/glvnd/egl_vendor.d/50_mesa.json', MOZ_ENABLE_WAYLAND: '0' } } ) : spawn( browser, args, { stdio: 'ignore', detached: true } );

} else if ( browser ) child = spawn( browser, [ '--headless=new', '--use-angle=swiftshader', '--no-sandbox', '--mute-audio', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--window-size=1300,800', '--user-data-dir=' + path.join( tmp, 'profile' ), address ], { stdio: 'ignore', detached: true } );
else if ( opt( 'open', '-' ) === '-' ) console.log( 'open ' + address ); else spawn( 'sh', [ '-c', `${ opt( 'open' ) } '${ address }'` ], { stdio: 'inherit' } );
if ( child ) child.on( 'close', () => { if ( given ) hand( given.id, { error: 'the browser has ended' } ); finish(); } );

for ( const s of [ 'SIGTERM', 'SIGINT' ] ) process.on( s, () => { quit(); process.exit( 1 ); } );
await over;
if ( child ) child.removeAllListeners( 'close' );
await new Promise( r => setTimeout( r, child ? 300 : 1500 ) );
function quit() { if ( child !== null ) try { process.kill( - child.pid ); } catch ( e ) { /* gone */ } fs.rmSync( tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 } ); } // the browser with all its processes
quit();
server.closeAllConnections(); server.close();

const median = l => l.toSorted( ( a, b ) => a - b )[ l.length >> 1 ];
for ( const [ s, t ] of Object.entries( times ) ) for ( const side in t ) if ( side !== '@stock' && t[ '@stock' ] ) { const m = ( w, k ) => median( t[ w ].map( x => x[ k ] ) ), of = k => `${ m( side, k ).toFixed( 2 ) } against ${ m( '@stock', k ).toFixed( 2 ) } ms, ${ ( m( side, k ) / m( '@stock', k ) ).toFixed( 2 ) }`; console.log( `${ s } ${ side.slice( 3 ) }: main thread ${ of( 'cpu' ) }; with the picture ${ of( 'frame' ) }` ); }
if ( next < jobs.length ) { bad.push( `${ jobs.length - next } not run` ); }
console.log( `browsers: ${ next } of ${ jobs.length } jobs, ${ bad.length } failed${ bad.length ? ': ' + bad.join( ', ' ) : '' }${ unclear.length ? `; ${ unclear.length } judge nothing, stock differs from itself: ${ unclear.join( ', ' ) }` : '' }` );
process.exit( bad.length > 0 ? 1 : 0 );
