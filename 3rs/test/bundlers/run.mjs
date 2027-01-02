// A project that builds with stock three must build with ours unchanged, and draw the same. One small app, built with every
// common tool and opened in Chrome: does it build, do the kernel and the fetched modules (geom, data) run, is the result right.
//   node 3rs/test/bundlers/run.mjs --tools DIR [--three src|DIR] [--need kernel] [--only 'vite build,esbuild iife']
//   --tools DIR   where these are installed (nothing of three's needs them):
//                 npm i vite@8.4.5 vite6@npm:vite@6.4.6 vite7@npm:vite@7 webpack@5.114.2 esbuild@0.28.2 rollup @rollup/plugin-node-resolve parcel@2.16.4 @lezer/lr@1.4.2 @lezer/common@1.2.3
//                 (parcel 2.16.4 fails on every project with a newer @lezer/lr)
//   --three       src (default): this tree's src/; or a directory of built files (three.module.js and what it needs)
//                 From src/ the switch to WebGPU never comes, and that is right: an import() there would forbid one output file, as Rollup makes for an iife. Ask for it with a built one.
//   ARGS          flags for Chrome in place of the software renderer's
//   --need kernel the kernel must have run in every build, also where nothing copies the .wasm files (else it is only listed)
// Exits 1 if a build fails, a result is wrong, a page throws, geom, data, three.auto.js ( the switch to WebGPU ) or its webgpu.wasm does not come where the tool copies assets, or --need is not met.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const root = path.resolve( import.meta.dirname, '../../..' );
const opt = ( name, fallback = null ) => { const i = process.argv.indexOf( '--' + name ); return i > 0 ? process.argv[ i + 1 ] : fallback; };
const tools = path.resolve( opt( 'tools' ) || '.' ), three = opt( 'three', 'src' ), only = opt( 'only' ), port = Number( process.env.GATE_PORT || 8779 );
const load = async name => { const m = createRequire( path.join( tools, 'x.js' ) ); let f; try { f = m.resolve( name ); } catch ( e ) { throw new Error( `${ name } is not installed in ${ tools } (--tools, see the top of this file)` ); } return import( pathToFileURL( f ).href ); };
const rollup = ( await load( 'rollup' ) ).rollup, resolve = ( await load( '@rollup/plugin-node-resolve' ) ).default, esbuild = await load( 'esbuild' ), webpack = ( await load( 'webpack' ) ).default;
const viteOf = name => import( pathToFileURL( path.join( tools, 'node_modules', name, 'dist/node/index.js' ) ).href ), vite = await viteOf( 'vite' );

// the project
const work = fs.mkdtempSync( path.join( os.tmpdir(), '3rs-bundlers-' ) ), app = path.join( work, 'app' ), pkg = path.join( app, 'node_modules/three' );
const entry = three === 'src' ? './src/Three.js' : './build/three.module.js';
fs.mkdirSync( pkg, { recursive: true } );
fs.cpSync( three === 'src' ? path.join( root, 'src' ) : path.resolve( three ), path.join( pkg, three === 'src' ? 'src' : 'build' ), { recursive: true } );
fs.writeFileSync( path.join( pkg, 'package.json' ), JSON.stringify( { name: 'three', version: '0.187.0', type: 'module', main: entry, module: entry, exports: { '.': { import: entry } }, sideEffects: [ './src/nodes/**/*' ] } ) );
fs.writeFileSync( path.join( app, 'package.json' ), '{"name":"app","private":true,"type":"module"}' );
const page = ( script, module, head = '' ) => `<!DOCTYPE html><meta charset="utf-8"><link rel="icon" href="data:,">${ head }<body><script${ module ? ' type="module"' : '' } src="./${ script }"></script></body>`;
fs.writeFileSync( path.join( app, 'index.html' ), page( 'app.js', true ) );
fs.writeFileSync( path.join( app, 'app.js' ), `import { BufferAttribute, Matrix4, WebGLRenderer, Scene, Mesh, BoxGeometry, SphereGeometry, MeshBasicMaterial, PerspectiveCamera } from 'three';
async function main() {
	const renderer = new WebGLRenderer(), scene = new Scene(), camera = new PerspectiveCamera(); renderer.setSize( 64, 64 ); camera.position.z = 5;
	scene.add( new Mesh( new BoxGeometry(), new MeshBasicMaterial() ) ); renderer.render( scene, camera );
	const bytes = () => { const a = new Int16Array( 15000 ); for ( let i = 0; i < a.length; i ++ ) a[ i ] = i * 7919 % 32768; let sum = 0; for ( const x of new BufferAttribute( a, 3, true ).applyMatrix4( new Matrix4().makeRotationX( 0.3 ) ).array ) sum = ( sum * 31 + x ) % 1000003; return sum; };
	const before = bytes(); // sends for the data module, and is three's own loop
	await new Promise( r => setTimeout( r, 1200 ) ); // the modules have come, or will not
	const g = new SphereGeometry( 1, 100, 100 ); g.computeBoundingSphere(); scene.add( new Mesh( g, new MeshBasicMaterial() ) );
	renderer.render( scene, camera ); renderer.render( scene, camera );
	const after = bytes();
	globalThis.__3RS = { ...globalThis.__3RS, auto: { always: true, any: true, ...globalThis.AUTO } }; // the switch to WebGPU ( src/renderers/auto ): does its file come, and if not, does WebGL go on?
	const other = new WebGLRenderer(), gate = other._auto; other.setSize( 64, 64 ); other.render( scene, camera );
	for ( let i = 0; i < 50 && gate && ! gate.log.some( l => /^(ready|stays|no WebGPU)/.test( l ) ); i ++ ) await new Promise( r => setTimeout( r, 100 ) );
	other.render( scene, camera ); window.auto = gate ? gate.log.slice( 2 ).join( " | " ) || gate.log.at( - 1 ) : 'none'; delete globalThis.__3RS.auto;
	window.result = renderer.info.render.triangles + ' ' + g.boundingSphere.radius + ' ' + before + ' ' + after;
}
main().catch( e => { window.result = String( e ); } );` );
const RIGHT = '19812 1.0000000330356165 240575 240575'; // stock r187

const bundle = format => async out => { const b = await rollup( { input: path.join( app, 'app.js' ), plugins: [ resolve() ], onwarn() {} } ); await b.write( { file: path.join( out, 'app.js' ), format, name: 'App' } ); fs.writeFileSync( path.join( out, 'index.html' ), page( 'app.js', format === 'es' ) ); };
const esb = format => async out => { await esbuild.build( { entryPoints: [ path.join( app, 'app.js' ) ], bundle: true, format, outfile: path.join( out, 'app.js' ), logLevel: 'silent' } ); fs.writeFileSync( path.join( out, 'index.html' ), page( 'app.js', format === 'esm' ) ); };

// Vite's development server. Up to 7 it bundles three into <cacheDir>/deps/ and leaves the .wasm files where they are (slab.js, fetched()).
// how: 'own' as a project has it (node_modules/.vite), 'apart' with a cacheDir elsewhere, 'above' a workspace whose packages,
// Vite among them, are in the node_modules/ above the project, 'base' with a base path
const dev = ( name, how = 'own' ) => async out => {

	let dir = app, from = path.join( tools, 'node_modules', name );
	const config = { logLevel: 'silent', server: { port: port - 1, strictPort: true } };
	if ( how === 'apart' ) config.cacheDir = path.join( out, 'cache' );
	if ( how === 'base' ) config.base = '/some/base/';
	if ( how === 'above' ) {

		dir = path.join( out, 'packages/web' );
		fs.mkdirSync( dir, { recursive: true } );
		fs.cpSync( path.join( app, 'node_modules' ), path.join( out, 'node_modules' ), { recursive: true, filter: f => ! f.includes( '.vite' ) } );
		for ( const f of [ 'index.html', 'app.js', 'package.json' ] ) fs.copyFileSync( path.join( app, f ), path.join( dir, f ) );
		fs.writeFileSync( path.join( out, 'package.json' ), '{"private":true,"workspaces":["packages/*"]}' );
		await promisify( execFile )( 'sh', [ '-c', 'for d in "$1"/* "$1"/@*; do [ "${d##*/}" = three ] || cp -al "$d" "$2"/ 2>/dev/null || cp -a "$d" "$2"/; done', 'sh', path.join( tools, 'node_modules' ), path.join( out, 'node_modules' ) ] ); // links where the disk allows
		from = path.join( out, 'node_modules', name );

	} else fs.rmSync( path.join( app, 'node_modules/.vite' ), { recursive: true, force: true } );

	const { createServer } = await import( pathToFileURL( path.join( from, 'dist/node/index.js' ) ).href );
	const s = await createServer( { root: dir, configFile: false, ...config } );
	await s.listen();
	s.path = how === 'base' ? '/some/base/' : '/';
	return s;

};

// name: [ build( out ), does the tool copy new URL( './x.wasm', import.meta.url ) ]
const TOOLS = {
	'rollup esm': [ bundle( 'es' ), false ], 'rollup iife': [ bundle( 'iife' ), false ], 'rollup umd': [ bundle( 'umd' ), false ],
	'esbuild iife told': [ async out => { await esb( 'iife' )( out ); if ( three !== 'src' ) { fs.copyFileSync( path.join( pkg, 'build/three.auto.js' ), path.join( out, 'apart.js' ) ); fs.copyFileSync( path.join( pkg, 'build/webgpu.wasm' ), path.join( out, 'webgpu.wasm' ) ); } fs.writeFileSync( path.join( out, 'index.html' ), page( 'app.js', false, '<script>AUTO = { url: "./apart.js" }</script>' ) ); }, false, true, true ], // the app says where three.auto.js is; webgpu.wasm is beside it
	'esbuild esm': [ esb( 'esm' ), false ], 'esbuild iife': [ esb( 'iife' ), false ],
	'vite build': [ out => vite.build( { root: app, base: './', logLevel: 'silent', build: { outDir: out, emptyOutDir: true } } ), true ],
	'vite dev': [ dev( 'vite', 'apart' ), true ], 'vite dev above': [ dev( 'vite', 'above' ), true ],
	'vite 6 dev': [ dev( 'vite6' ), true ], 'vite 6 dev apart': [ dev( 'vite6', 'apart' ), true ], 'vite 6 dev above': [ dev( 'vite6', 'above' ), true ], 'vite 6 dev base': [ dev( 'vite6', 'base' ), true ],
	'vite 7 dev': [ dev( 'vite7' ), true ], 'vite 7 dev above': [ dev( 'vite7', 'above' ), true ],
	'webpack 5': [ async out => { const s = await promisify( webpack )( { mode: 'production', context: app, entry: './app.js', output: { path: out, filename: 'app.js' }, performance: false } ); if ( s.hasErrors() ) throw new Error( s.toJson().errors[ 0 ].message ); fs.writeFileSync( path.join( out, 'index.html' ), page( 'app.js', false ) ); }, true ],
	'parcel': [ out => promisify( execFile )( path.join( tools, 'node_modules/.bin/parcel' ), [ 'build', 'index.html', '--dist-dir', out, '--public-url', './', '--no-cache' ], { cwd: app, env: { ...process.env, CI: '1' } } ), true ],
	'import map': [ async out => { fs.cpSync( app, out, { recursive: true } ); fs.writeFileSync( path.join( out, 'index.html' ), page( 'app.js', true, `<script type="importmap">{"imports":{"three":"./node_modules/three/${ entry.slice( 2 ) }"}}</script>` ) ); }, true ]
};

let serving = null;
const type = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm' };
const server = http.createServer( ( q, r ) => { const f = path.join( serving, q.url === '/' ? 'index.html' : decodeURIComponent( q.url.split( '?' )[ 0 ] ) ); fs.readFile( f, ( e, d ) => { r.writeHead( e ? 404 : 200, { 'content-type': type[ path.extname( f ) ] || 'application/octet-stream' } ); r.end( e ? '' : d ); } ); } ).listen( port );
const puppeteer = createRequire( path.join( root, 'package.json' ) )( 'puppeteer' );
const browser = await puppeteer.launch( { executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || '/usr/bin/google-chrome', headless: true, args: [ '--no-sandbox', ...( process.env.ARGS || '--use-angle=swiftshader --enable-unsafe-swiftshader' ).split( ' ' ), '--enable-unsafe-webgpu', '--ignore-gpu-blocklist' ] } );
const GPU_WASM = three === 'src' ? null : fs.readFileSync( path.join( three, 'webgpu.wasm' ) );
const count = fs.readFileSync( path.join( root, '3rs/gate/pages/kernel-calls.js' ), 'utf8' );

async function open( url ) {

	const p = await browser.newPage(), said = []; await p.setCacheEnabled( false ); // ( a 304 has no body )
	let threw = false;
	p.on( 'console', m => { if ( /^3rs/.test( m.text() ) ) said.push( m.text().slice( 0, 110 ) ); } );
	let wasm = 'not asked for'; p.on( 'response', async r => { if ( /\.wasm/.test( r.url() ) === false ) return; const d = r.ok() ? await r.buffer().catch( () => null ) : null; if ( d !== null && GPU_WASM !== null && GPU_WASM.equals( d ) ) wasm = 'yes'; else if ( /webgpu[^/]*\.wasm/.test( r.url() ) && wasm !== 'yes' ) wasm = 'no'; if ( process.env.SHOW ) console.log( '   ', r.status(), r.headers()[ 'content-type' ], r.url() ); } ); // by its bytes: webpack gives it another name
	p.on( 'pageerror', e => { threw = true; said.push( 'THROWN ' + String( e.message ).slice( 0, 110 ) ); } );
	await p.evaluateOnNewDocument( count );
	await p.goto( url );
	await p.waitForFunction( () => window.result, { timeout: 20000 } ).catch( () => {} );
	for ( let i = 0; i < 30 && GPU_WASM !== null && wasm !== 'yes'; i ++ ) { if ( await p.evaluate( () => /ready/.test( window.auto ) ) === false ) break; await new Promise( r => setTimeout( r, 100 ) ); }
	const { result, ran, auto } = await p.evaluate( () => ( { result: window.result, ran: window.__kernelCalls.take(), auto: String( window.auto ) } ) );
	await p.close();
	return { result, kernel: ran.cull > 0, geom: ran.geom > 0, data: ran.data > 0, auto: auto.slice( 0, 160 ), wasm, said, threw };

}

let bad = 0;
function report( name, r, copies, comes = copies, wasm = copies ) {

	const wrong = [ r.result === RIGHT ? '' : 'WRONG RESULT ' + r.result, r.threw ? 'THREW' : '', copies && r.geom === false ? 'GEOM DID NOT RUN' : '', copies && r.data === false ? 'DATA DID NOT RUN' : '', comes && three !== 'src' && /stays on WebGL.*(three\.auto|URL|import)|^none/.test( r.auto ) ? 'THE SWITCH DID NOT COME' : '', wasm && three !== 'src' && r.wasm !== 'yes' && /no WebGPU|no adapter/.test( r.auto ) === false ? 'WEBGPU.WASM DID NOT COME' : '', /^undefined/.test( r.auto ) ? 'THE SWITCH SAYS NOTHING' : '', opt( 'need' ) === 'kernel' && r.kernel === false ? 'KERNEL DID NOT RUN' : '' ].filter( Boolean );
	if ( wrong.length > 0 ) bad ++;
	console.log( `${ wrong.length > 0 ? 'FAIL' : 'ok  ' } ${ name.padEnd( 20 ) } kernel ${ r.kernel ? 'yes' : 'no ' }  geom ${ r.geom ? 'yes' : 'no ' }  data ${ r.data ? 'yes' : 'no ' }  webgpu.wasm ${ r.wasm }  switch: ${ r.auto }  ${ [ ...wrong, ...r.said ].join( '; ' ) }` );

}

for ( const [ name, [ build, copies, comes = copies, wasm = copies ] ] of Object.entries( TOOLS ) ) {

	if ( only !== null && only.split( ',' ).includes( name ) === false ) continue;
	const out = path.join( work, name.replaceAll( ' ', '-' ) );
	fs.mkdirSync( out );
	let s;
	try { s = await build( out ); } catch ( e ) { bad ++; console.log( `FAIL ${ name.padEnd( 20 ) } DOES NOT BUILD: ${ String( e.stderr || e.message ).slice( 0, 300 ) }` ); continue; }
	serving = out;
	if ( /^vite.* dev/.test( name ) ) { report( name, await open( `http://localhost:${ port - 1 }${ s.path }` ), copies, comes, wasm ); await s.close(); } else report( name, await open( `http://localhost:${ port }/` ), copies, comes, wasm );
	if ( name === 'rollup iife' ) report( name + ' file://', await open( pathToFileURL( path.join( out, 'index.html' ) ).href ), false );

}

await browser.close(); server.close();
fs.rmSync( work, { recursive: true } );
console.log( `bundlers: ${ bad } failed` );
process.exit( bad > 0 ? 1 : 0 );
