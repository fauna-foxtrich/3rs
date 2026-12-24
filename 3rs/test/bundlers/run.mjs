// A project that builds with stock three must build with ours unchanged, and draw the same. One small app, built with every
// common tool and opened in Chrome: does it build, do the kernel and the fetched modules (geom, data) run, is the result right.
//   node 3rs/test/bundlers/run.mjs --tools DIR [--three src|DIR] [--need kernel] [--only 'vite build,esbuild iife']
//   --tools DIR   where these are installed (nothing of three's needs them):
//                 npm i vite@8.4.5 webpack@5.114.2 esbuild@0.28.2 rollup @rollup/plugin-node-resolve parcel@2.16.4 @lezer/lr@1.4.2 @lezer/common@1.2.3
//                 (parcel 2.16.4 fails on every project with a newer @lezer/lr)
//   --three       src (default): this tree's src/; or a directory of built files (three.module.js and what it needs)
//   --need kernel the kernel must have run in every build, also where nothing copies the .wasm files (else it is only listed)
// Exits 1 if a build fails, a result is wrong, a page throws, geom or data does not run where the tool copies assets, or --need is not met.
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
const vite = await import( pathToFileURL( path.join( tools, 'node_modules/vite/dist/node/index.js' ) ).href );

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
	window.result = renderer.info.render.triangles + ' ' + g.boundingSphere.radius + ' ' + before + ' ' + after;
}
main().catch( e => { window.result = String( e ); } );` );
const RIGHT = '19812 1.0000000330356165 240575 240575'; // stock r187

const bundle = format => async out => { const b = await rollup( { input: path.join( app, 'app.js' ), plugins: [ resolve() ], onwarn() {} } ); await b.write( { file: path.join( out, 'app.js' ), format, name: 'App' } ); fs.writeFileSync( path.join( out, 'index.html' ), page( 'app.js', format === 'es' ) ); };
const esb = format => async out => { await esbuild.build( { entryPoints: [ path.join( app, 'app.js' ) ], bundle: true, format, outfile: path.join( out, 'app.js' ), logLevel: 'silent' } ); fs.writeFileSync( path.join( out, 'index.html' ), page( 'app.js', format === 'esm' ) ); };

// name: [ build( out ), does the tool copy new URL( './x.wasm', import.meta.url ) ]
const TOOLS = {
	'rollup esm': [ bundle( 'es' ), false ], 'rollup iife': [ bundle( 'iife' ), false ], 'rollup umd': [ bundle( 'umd' ), false ],
	'esbuild esm': [ esb( 'esm' ), false ], 'esbuild iife': [ esb( 'iife' ), false ],
	'vite build': [ out => vite.build( { root: app, base: './', logLevel: 'silent', build: { outDir: out, emptyOutDir: true } } ), true ],
	'vite dev': [ async out => { const s = await vite.createServer( { root: app, logLevel: 'silent', cacheDir: path.join( out, 'cache' ), server: { port: port - 1, strictPort: true } } ); await s.listen(); return s; }, true ],
	'webpack 5': [ async out => { const s = await promisify( webpack )( { mode: 'production', context: app, entry: './app.js', output: { path: out, filename: 'app.js' }, performance: false } ); if ( s.hasErrors() ) throw new Error( s.toJson().errors[ 0 ].message ); fs.writeFileSync( path.join( out, 'index.html' ), page( 'app.js', false ) ); }, true ],
	'parcel': [ out => promisify( execFile )( path.join( tools, 'node_modules/.bin/parcel' ), [ 'build', 'index.html', '--dist-dir', out, '--public-url', './', '--no-cache' ], { cwd: app, env: { ...process.env, CI: '1' } } ), true ],
	'import map': [ async out => { fs.cpSync( app, out, { recursive: true } ); fs.writeFileSync( path.join( out, 'index.html' ), page( 'app.js', true, `<script type="importmap">{"imports":{"three":"./node_modules/three/${ entry.slice( 2 ) }"}}</script>` ) ); }, true ]
};

let serving = null;
const type = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm' };
const server = http.createServer( ( q, r ) => { const f = path.join( serving, q.url === '/' ? 'index.html' : decodeURIComponent( q.url.split( '?' )[ 0 ] ) ); fs.readFile( f, ( e, d ) => { r.writeHead( e ? 404 : 200, { 'content-type': type[ path.extname( f ) ] || 'application/octet-stream' } ); r.end( e ? '' : d ); } ); } ).listen( port );
const puppeteer = createRequire( path.join( root, 'package.json' ) )( 'puppeteer' );
const browser = await puppeteer.launch( { executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || '/usr/bin/google-chrome', headless: true, args: [ '--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist' ] } );
const count = fs.readFileSync( path.join( root, '3rs/gate/pages/kernel-calls.js' ), 'utf8' );

async function open( url ) {

	const p = await browser.newPage(), said = [];
	let threw = false;
	p.on( 'console', m => { if ( /^3rs/.test( m.text() ) ) said.push( m.text().slice( 0, 110 ) ); } );
	p.on( 'pageerror', e => { threw = true; said.push( 'THROWN ' + String( e.message ).slice( 0, 110 ) ); } );
	await p.evaluateOnNewDocument( count );
	await p.goto( url );
	await p.waitForFunction( () => window.result, { timeout: 20000 } ).catch( () => {} );
	const { result, ran } = await p.evaluate( () => ( { result: window.result, ran: window.__kernelCalls.take() } ) );
	await p.close();
	return { result, kernel: ran.cull > 0, geom: ran.geom > 0, data: ran.data > 0, said, threw };

}

let bad = 0;
function report( name, r, copies ) {

	const wrong = [ r.result === RIGHT ? '' : 'WRONG RESULT ' + r.result, r.threw ? 'THREW' : '', copies && r.geom === false ? 'GEOM DID NOT RUN' : '', copies && r.data === false ? 'DATA DID NOT RUN' : '', opt( 'need' ) === 'kernel' && r.kernel === false ? 'KERNEL DID NOT RUN' : '' ].filter( Boolean );
	if ( wrong.length > 0 ) bad ++;
	console.log( `${ wrong.length > 0 ? 'FAIL' : 'ok  ' } ${ name.padEnd( 20 ) } kernel ${ r.kernel ? 'yes' : 'no ' }  geom ${ r.geom ? 'yes' : 'no ' }  data ${ r.data ? 'yes' : 'no ' }  ${ [ ...wrong, ...r.said ].join( '; ' ) }` );

}

for ( const [ name, [ build, copies ] ] of Object.entries( TOOLS ) ) {

	if ( only !== null && only.split( ',' ).includes( name ) === false ) continue;
	const out = path.join( work, name.replace( ' ', '-' ) );
	fs.mkdirSync( out );
	let dev;
	try { dev = await build( out ); } catch ( e ) { bad ++; console.log( `FAIL ${ name.padEnd( 20 ) } DOES NOT BUILD: ${ String( e.stderr || e.message ).slice( 0, 300 ) }` ); continue; }
	serving = out;
	if ( name === 'vite dev' ) { report( name, await open( `http://localhost:${ port - 1 }/` ), copies ); await dev.close(); } else report( name, await open( `http://localhost:${ port }/` ), copies );
	if ( name === 'rollup iife' ) report( name + ' file://', await open( pathToFileURL( path.join( out, 'index.html' ) ).href ), false );

}

await browser.close(); server.close();
fs.rmSync( work, { recursive: true } );
console.log( `bundlers: ${ bad } failed` );
process.exit( bad > 0 ? 1 : 0 );
