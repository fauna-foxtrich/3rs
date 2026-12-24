// Other people's libraries, bundled twice (import 'three' = pristine r187, or this tree) and run side by side in headless Chrome.
//   sh 3rs/test/ecosystem/install.sh DIR            installs the pinned libraries outside the repository
//   ECO_LIBS=DIR node 3rs/test/ecosystem/run.mjs [case ...] [--variants stock,stock2,default,forced,off] [--show N] [--keep]
// Variants: stock and stock2 are the same bundle (they must agree, or the comparison means nothing); default is 3rs as shipped;
// forced is 3rs with every size threshold off; fetched is the form a built bundle has: the kernels are fetched, and arrive before frame 7; off is 3rs with __3RS.off = true.
// package: the published form. ECO_PACKAGE=DIR, a folder with the packed package installed as node_modules/three (3rs/package/test/run.mjs --work
//   leaves one: DIR3/ours); 'three' and 'three/...' then resolve through its own export map, and for stock to the published three in ECO_STOCK (a folder likewise: DIR3/stock). --variants stock,stock2,package
// --counters: no comparison and no recording; prints what each kernel handled and declined per frame (with --query 'n=3000&...', scale/).
// Compared: every GL call with its arguments per frame, console and errors, world matrices, raycast hits, renderer.info per frame,
// the last picture, GL objects alive after disposal, and scene objects, geometries and materials that outlive it.
import { createRequire } from 'node:module';
import http from 'node:http'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pristine } from '../../stock.mjs'; // the stock release compared against (3rs/UPSTREAM.md)

const here = fileURLToPath( new URL( '.', import.meta.url ) ), tree = process.env.ECO_TREE || path.resolve( here, '../../..' ); // ECO_TREE: another 3rs tree to test
const STOCK = pristine( { full: true } ), LIBS = process.env.ECO_LIBS;
if ( ! LIBS ) throw new Error( 'set ECO_LIBS to the folder install.sh made' );
const OUT = process.env.ECO_OUT || fs.mkdtempSync( path.join( os.tmpdir(), 'eco-' ) );
const libs = createRequire( path.join( LIBS, 'package.json' ) );
const puppeteer = createRequire( path.join( process.env.PUPPETEER_TREE || STOCK, 'package.json' ) )( 'puppeteer' );
const esbuild = libs( 'esbuild' );
const argv = process.argv.slice( 2 ), opt = ( k, d ) => { const i = argv.indexOf( '--' + k ); return i < 0 ? d : argv.splice( i, 2 )[ 1 ]; };
const variants = opt( 'variants', 'stock,stock2,default,forced,fetched' ).split( ',' ), show = + opt( 'show', 6 ), PORT = + ( process.env.PORT || 8790 );
const query = opt( 'query', '' ), counters = argv.includes( '--counters' ) && argv.splice( argv.indexOf( '--counters' ), 1 ).length > 0;
const scenes = path.join( here, 'scenes' ), repro = path.join( here, 'repro' ), scale = path.join( here, 'scale' );
const all = [ scenes, repro, scale ].flatMap( d => fs.readdirSync( d ).filter( f => /\.jsx?$/.test( f ) && ! f.startsWith( '_' ) ).map( f => path.join( d, f ) ) );
const picked = argv.length ? all.filter( f => argv.some( a => path.basename( f ).startsWith( a ) ) ) : all.filter( f => f.startsWith( scenes ) );

const COUNTERS = `
import * as slab from './src/wasm/slab.js'; import * as cull from './src/wasm/cull.js'; import * as submit from './src/wasm/submit.js'; import * as shadow from './src/wasm/shadow.js';
import * as anim from './src/wasm/anim.js'; import * as raycast from './src/wasm/raycast.js'; import * as geom from './src/wasm/geom.js'; import * as shape from './src/wasm/shape.js'; import * as batched from './src/wasm/batched.js';
export const arrive = async () => { if ( slab.slab._compiled ) { await slab.slab._compiled(); slab.slab.arrive(); } };
export const held = scene => { let n = 0, h = 0; scene.traverse( o => { if ( o.isMesh || o.isLine || o.isPoints || o.isSprite ) { n ++; if ( slab.isHandedOut( o ) & 2 ) h ++; } } ); return h + ' of ' + n; };
export const read = () => Object.fromEntries( Object.entries( { matrix: slab, cull, submit, shadow, anim, raycast, geom, shape, batched } ).map( ( [ k, m ] ) => [ k, [ m.coverage.handled, m.coverage.declined ] ] ) );`;

const OURS = [ 'seam', 'cull', 'render', 'submit', 'shadow', 'mv', 'anim', 'batched', 'raycast', 'pick', 'geom', 'data', 'solids', 'shape', 'parse' ]; // wasm exports are counted by prefix; other people's wasm is not ours
const PACKAGE = process.env.ECO_PACKAGE && path.resolve( process.env.ECO_PACKAGE ), PUBLISHED = PACKAGE && path.resolve( process.env.ECO_STOCK );
function plugin( root, file, is3rs, fetched, packed ) {

	return { name: 'eco', setup( b ) {

		if ( packed ) b.onResolve( { filter: /^three($|\/)/ }, a => a.pluginData === 'packed' ? undefined : b.resolve( a.path, { resolveDir: packed, kind: 'import-statement', pluginData: 'packed' } ) );
		b.onResolve( { filter: /^three$/ }, a => a.pluginData === 'packed' ? undefined : ( { path: path.join( root, 'src/Three.js' ) } ) );
		b.onResolve( { filter: /^three\/(webgpu|tsl)$/ }, a => a.pluginData === 'packed' ? undefined : ( { path: path.join( root, a.path.endsWith( 'tsl' ) ? 'src/Three.TSL.js' : 'src/Three.WebGPU.js' ) } ) );
		b.onResolve( { filter: /^three\/(addons|examples\/jsm)\// }, a => { if ( a.pluginData === 'packed' ) return; let p = path.join( root, 'examples/jsm', a.path.replace( /^three\/(addons|examples\/jsm)\//, '' ) ); if ( ! p.endsWith( '.js' ) ) p += '.js'; return { path: p }; } );
		b.onResolve( { filter: /^three\/src\// }, a => a.pluginData === 'packed' ? undefined : ( { path: path.join( root, a.path.slice( 6 ) ) } ) );
		if ( fetched ) b.onResolve( { filter: /\.wasm\.js$/ }, a => { const p = path.resolve( a.resolveDir, a.path ).replace( /\.wasm\.js$/, '.wasm.url.js' ); return fs.existsSync( p ) ? { path: p } : undefined; } ); // as 3rs/build/wasm-async.mjs
		b.onResolve( { filter: /^eco:case$/ }, () => ( { path: file } ) );
		b.onResolve( { filter: /^eco:counters$/ }, () => ( { path: 'counters', namespace: 'eco' } ) );
		b.onLoad( { filter: /.*/, namespace: 'eco' }, () => ( { contents: is3rs ? COUNTERS : 'export const read = () => null, held = () => null, arrive = async () => {};', resolveDir: root } ) );
		b.onResolve( { filter: /^aframe\/src\// }, a => ( { path: path.join( LIBS, 'node_modules', a.path ) } ) ); // its exports map offers only the bundle with its own three inside
		b.onResolve( { filter: /^[^./]/ }, a => { // libraries named by our own files live in ECO_LIBS

			if ( a.pluginData !== undefined || ! a.importer.startsWith( here ) || a.path.startsWith( 'eco:' ) ) return;
			return b.resolve( a.path, { resolveDir: LIBS, kind: a.kind, pluginData: 'eco' } );

		} );
		b.onLoad( { filter: /\.svelte(\.js)?$/ }, async a => {

			const { compile, compileModule } = libs( 'svelte/compiler' ), src = fs.readFileSync( a.path, 'utf8' ), opts = { filename: a.path, generate: 'client', dev: false };
			return { contents: ( a.path.endsWith( '.js' ) ? compileModule( src, opts ) : compile( src, { ...opts, css: 'injected' } ) ).js.code, resolveDir: path.dirname( a.path ) };

		} );

	} };

}

const bundleOf = v => v.startsWith( 'stock' ) ? 'stock' : v.startsWith( 'fetched' ) ? 'fetched' : v === 'package' ? 'package' : '3rs';
async function bundle( file, which ) {

	const home = which === 'package' ? PACKAGE : PACKAGE && which === 'stock' ? PUBLISHED : null; // where three is installed; null: from a source tree
	const root = which === 'stock' ? STOCK : tree, outfile = path.join( OUT, path.basename( file ) + '.' + which + '.js' );
	const r = await esbuild.build( { entryPoints: [ path.join( here, 'main.js' ) ], bundle: true, format: 'esm', outfile, logLevel: 'error', inject: file.endsWith( 'aframe.js' ) ? [ path.join( here, 'buffer-global.js' ) ] : [], jsx: 'automatic', jsxImportSource: 'react', loader: { '.js': 'js', '.css': 'empty' }, metafile: true,
		define: { 'process.env.NODE_ENV': '"production"', __VUE_OPTIONS_API__: 'true', __VUE_PROD_DEVTOOLS__: 'false', __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false' }, conditions: [ 'svelte', 'browser', 'module', 'import' ], mainFields: file.endsWith( 'aframe.js' ) ? [ 'browser', 'module', 'main' ] : [ 'module', 'main' ], plugins: [ plugin( root, file, which !== 'stock' && which !== 'package', which === 'fetched', home ) ], external: [ 'node:*' ] } );
	const threes = Object.keys( r.metafile.inputs ).filter( p => /node_modules\/(three|super-three)\/|(^|\/)three\.module/.test( p ) && ! ( home && path.resolve( p ).startsWith( path.join( home, 'node_modules/three/' ) ) ) );
	if ( threes.length ) throw new Error( 'a second three got in: ' + threes.join( ' ' ) );
	return path.basename( outfile );

}

const absent = new Set(); // files a scene asked for and did not get: then both sides may agree on nothing
const server = http.createServer( ( req, res ) => {

	const name = path.basename( decodeURIComponent( req.url.split( '?' )[ 0 ] ) );
	if ( name === 'page.html' ) { res.writeHead( 200, { 'Content-Type': 'text/html' } ); return res.end( '<!DOCTYPE html><meta charset=utf-8><body style="margin:0"><script src="/kernel-calls.js"></script><script src="/shim.js"></script><script type="module" src="/' + new URL( req.url, 'http://x' ).searchParams.get( 'b' ) + '"></script>' ); }
	const url = decodeURIComponent( req.url.split( '?' )[ 0 ] );
	if ( url.startsWith( '/assets/' ) && ! url.includes( '..' ) ) { const f = path.join( tree, 'examples', url.slice( 8 ) ); /* models and fonts: three's own files, which the unpacked release leaves out */ if ( fs.existsSync( f ) ) { res.writeHead( 200 ); return fs.createReadStream( f ).pipe( res ); } absent.add( url ); }
	const p = name === 'shim.js' ? path.join( here, name ) : name === 'kernel-calls.js' ? path.join( here, '../../gate/pages', name ) : name.endsWith( '.wasm' ) ? path.join( ...( PACKAGE ? [ PACKAGE, 'node_modules/three/build' ] : [ tree, 'src/wasm' ] ), name ) : path.join( OUT, name );
	if ( ! fs.existsSync( p ) || ! fs.statSync( p ).isFile() ) { res.writeHead( 404 ); return res.end(); }
	res.writeHead( 200, { 'Content-Type': p.endsWith( '.js' ) ? 'application/javascript' : 'application/octet-stream', 'Cache-Control': 'no-store' } );
	fs.createReadStream( p ).pipe( res );

} );
await new Promise( r => server.listen( PORT, '127.0.0.1', r ) );
const TMP = fs.mkdtempSync( path.join( os.tmpdir(), 'eco-' ) ); // Chrome's socket path must be short
// the page reaches nothing but this server, and gets an empty environment
const browser = await puppeteer.launch( { executablePath: process.env.ECO_CHROME || '/opt/google/chrome/chrome', headless: 'new', protocolTimeout: 0, env: { PATH: '/usr/bin:/bin', HOME: TMP, TMPDIR: TMP },
	args: [ '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--js-flags=--expose-gc', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1', '--mute-audio', ...( process.env.ECO_NOSANDBOX ? [ '--no-sandbox' ] : [] ) ] } );

function compare( a, b ) {

	const d = [];
	const list = ( name, x = [], y = [] ) => { let n = 0, first = null; for ( let i = 0; i < Math.max( x.length, y.length ); i ++ ) if ( x[ i ] !== y[ i ] ) { n ++; if ( first === null ) first = i; } if ( n ) d.push( `${ name }: ${ n } of ${ x.length }/${ y.length } differ, first at ${ first }\n        - ${ String( x[ first ] ).slice( 0, 300 ) }\n        + ${ String( y[ first ] ).slice( 0, 300 ) }` ); };
	let frames = 0, ff = - 1;
	for ( let f = 0; f < Math.max( a.gl.length, b.gl.length ); f ++ ) if ( JSON.stringify( a.gl[ f ] ) !== JSON.stringify( b.gl[ f ] ) ) { frames ++; if ( ff < 0 ) ff = f; }
	if ( frames ) list( `GL (${ frames } of ${ a.gl.length } frames; frame ${ ff })`, a.gl[ ff ], b.gl[ ff ] );
	list( 'output', a.out, b.out ); list( 'world', a.world, b.world ); list( 'hits', a.hits, b.hits ); list( 'info', a.info, b.info ); list( 'notes', a.notes, b.notes );
	for ( const k of [ 'pixels', 'after', 'live', 'left' ] ) if ( JSON.stringify( a[ k ] ) !== JSON.stringify( b[ k ] ) ) d.push( `${ k }: ${ JSON.stringify( a[ k ] ) } / ${ JSON.stringify( b[ k ] ) }` );
	return d;

}

let bad = 0;
try {

	for ( const file of picked ) {

		const name = path.basename( file ).replace( /\.jsx?$/, '' ), res = {}, built = {};
		try {

			for ( const w of new Set( variants.map( bundleOf ) ) ) built[ w ] = await bundle( file, w );

		} catch ( e ) { console.log( `${ name }: DOES NOT BUILD ${ e.message.slice( 0, 1500 ) }` ); bad ++; continue; }
		for ( const v of variants ) {

			const page = await browser.newPage();
			await page.setViewport( { width: 640, height: 400 } );
			page.on( 'pageerror', e => { if ( process.env.ECO_DEBUG ) console.log( '   PAGEERROR', v, e.message ); } );
			if ( process.env.ECO_DEBUG ) page.on( 'console', m => console.log( '   ', v, m.type(), m.text().slice( 0, 300 ) ) );
			await page.goto( `http://127.0.0.1:${ PORT }/page.html?variant=${ v }${ query ? '&' + query : '' }${ counters ? '&norec=1' : '' }&b=${ built[ bundleOf( v ) ] }`, { waitUntil: 'load' } );
			const ok = await page.waitForFunction( () => window.ready === true || ( ECO.out.length > 0 && window.run === undefined ), { timeout: 60000, polling: 100 } ).then( () => page.evaluate( () => window.ready === true ) );
			res[ v ] = ok ? await Promise.race( [ page.evaluate( () => window.run() ), new Promise( r => setTimeout( () => r( { gl: [], out: [ 'HUNG after 240 s' ], stacks: [] } ), 240000 ) ) ] ) : await page.evaluate( () => ( { gl: [], out: ECO.out, stacks: ECO.stacks } ) );
			res[ v ].ran = await page.evaluate( () => window.__kernelCalls.take() );
			await page.close();
			fs.writeFileSync( path.join( OUT, name + '.' + v + '.json' ), JSON.stringify( res[ v ] ) );

		}
		if ( counters ) { // what each kernel did in each of the last frames, nothing compared
			for ( const v of variants ) { const p = res[ v ].per || []; console.log( `${ name } ${ query } [${ v }] ${ res[ v ].out.filter( l => ! /deprecated|PCFSoft|Context Lost/.test( l ) ).slice( 0, 3 ).join( ' ; ' ).slice( 0, 500 ) }${ res[ v ].ms ? ` median ${ res[ v ].ms } ms a frame` : '' } world matrix held by user code: ${ res[ v ].held }\n   ` + p.slice( - 3 ).join( '\n   ' ) ); }
			continue;
		}
		const a = res[ variants[ 0 ] ], records = a.gl.reduce( ( n, f ) => n + f.length, 0 );
		const line = [];
		for ( const v of variants.slice( 1 ) ) { const d = compare( a, res[ v ] ); if ( d.length ) { bad ++; line.push( `   ${ v } DIFFERS from ${ variants[ 0 ] }:\n` + d.slice( 0, show ).map( s => '      ' + s ).join( '\n' ) ); } else line.push( `   ${ v } same` ); }
		console.log( `${ name }: ${ records } GL calls, ${ a.draws } draws, ${ a.hits ? a.hits.length : 0 } rays with ${ a.picked } hits, ${ a.world ? a.world.length : 0 } objects at the end, ${ a.lit } lit samples, ${ a.leftTotal } of ${ a.tracked } outlive it, ${ a.out.length } lines of output${ a.out.length ? ' [' + [ ...new Set( a.out ) ].slice( 0, 3 ).join( ' ; ' ).slice( 0, 400 ) + ']' : '' }` );
		console.log( line.join( '\n' ) );
		for ( const w of [ ...a.out.filter( l => /CASE THREW|HUNG/.test( l ) ), ...absent ] ) { bad ++; console.log( '   STOCK DID NOT DRAW THE SCENE: ' + w ); }
		absent.clear();
		for ( const v of [ 'default', 'forced', 'fetched' ] ) if ( res[ v ] && res[ v ].counters ) console.log( `   ${ v } kernels (handled/declined): ` + Object.entries( res[ v ].counters ).filter( ( [ , [ h, d ] ] ) => h || d ).map( ( [ k, [ h, d ] ] ) => `${ k } ${ h }/${ d }` ).join( ', ' ) + ` submit FAST ${ res[ v ].subs.submitStats ? res[ v ].subs.submitStats.fast : 0 } shadow FAST ${ res[ v ].subs.shadowStats ? res[ v ].subs.shadowStats.fast : 0 }` );
		if ( res.package ) { console.log( '   package, calls to the kernels: ' + ( OURS.filter( k => res.package.ran[ k ] ).map( k => k + ' ' + res.package.ran[ k ] ).join( ', ' ) || 'none' ) ); if ( ! ( res.package.ran.seam > 0 && res.package.ran.cull > 0 ) ) { console.log( '   NOTHING RAN IN THE KERNEL' ); bad ++; } }
		if ( res.forced && ( ! res.forced.counters || res.forced.counters.matrix[ 0 ] === 0 ) ) { console.log( '   NOTHING RAN IN THE KERNEL' ); bad ++; }

	}

} finally { await browser.close(); server.close(); fs.rmSync( TMP, { recursive: true, force: true, maxRetries: 5 } ); if ( ! process.env.ECO_OUT ) fs.rmSync( OUT, { recursive: true, force: true } ); }
console.log( bad ? bad + ' to look at' : 'ALL SAME' );
process.exit( bad ? 1 : 0 );
