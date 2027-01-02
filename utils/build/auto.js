import path from 'node:path';
import fs from 'node:fs';
import { rollup } from 'rollup';
import { parseAst } from 'rollup/parseAst';

// 3rs: three.auto.js, what a WebGLRenderer fetches when it is to draw through WebGPU ( src/renderers/auto ).
//
// It is a file beside the .wasm files, got by its address, and no chunk: a bundler sees no import() and has nothing to split. It brings no
// core of its own. Whatever module a WebGLRenderer app has in any case ( Object3D, the math, the slab ... ) is there once, and its ids, caches
// and counters with it: src/renderers/auto/lazy.js hands those values over, in a table whose order is made here, and the file is a function of
// that table. A value that its module writes again later ( `export let` ) is handed over as a function that reads it.

const SRC = path.resolve( import.meta.dirname, '../../src' ), ENTRY = path.join( SRC, 'renderers/auto/gpu.js' ), LAZY = path.join( SRC, 'renderers/auto/lazy.js' );
const APP = `import { WebGLRenderer, Scene, PerspectiveCamera } from '${ path.join( SRC, 'Three.js' ).replace( /\\/g, '/' ) }'; new WebGLRenderer().render( new Scene(), new PerspectiveCamera() );`;
const COPIED = /(^|[\\/])(constants|Three\.Core|Three)\.js$|\.glsl\.js$|\.wasm(\.url)?\.js$/; // without a state, or never asked for: no need to hand them over

const WASM = path.join( SRC, 'wasm/webgpu.wasm.url.js' ), MATH = path.join( SRC, 'math/MathUtils.js' );
const MAKES = /[\\/]src[\\/]((objects|lights|cameras|materials|textures|geometries|scenes|audio|helpers)[\\/]|core[\\/](Object3D|(Instanced)?BufferGeometry|(Instanced)?InterleavedBuffer|RenderTarget\w*)\.js|renderers[\\/]WebGL\w*RenderTarget\.js)/; // whose classes take a uuid, or make something that does

// Before the table is used: each of those classes takes the numbers for its uuids from a source of ours while the file makes one ( `instanceof`, `extends` and static members go through to the class itself )
const APART = `const own = HAND.pop(), taken = f => function () { own( true ); try { return Reflect.apply( f, this, arguments ); } finally { own( false ); } };
const made = { construct( C, a, N ) { own( true ); try { return Reflect.construct( C, a, N ); } finally { own( false ); } } };
`;

const ENTRIES = /[\\/]Three(\.\w+)?\.js$/; // they tell the page that three is there, and warn of a second one

const quiet = { onwarn() {} }, text = ( id, code ) => ( { name: 'text', resolveId: i => i === id ? i : null, load: i => i === id ? code : null } );

/** The modules a plain WebGLRenderer app keeps of three. */
async function appModules() {

	const b = await rollup( { input: 'app', ...quiet, plugins: [ text( 'app', APP ), { name: 'no-lazy', resolveDynamicImport: () => ( { id: 'lazy', external: true } ) } ] } );
	const { output: [ c ] } = await b.generate( { format: 'esm' } );
	return new Set( Object.entries( c.modules ).filter( ( [ id, m ] ) => id.startsWith( SRC ) && m.renderedLength > 0 && COPIED.test( id ) === false ).map( ( [ id ] ) => id ) );

}

/** What a module exports: name -> may it write it again after it has run? */
function exported( file ) {

	const lets = new Set(), locals = new Map();
	for ( const n of parseAst( fs.readFileSync( file, 'utf8' ) ).body ) {

		if ( n.type === 'ExportDefaultDeclaration' ) locals.set( 'default', null );
		if ( n.type === 'ExportAllDeclaration' || n.type === 'ExportNamedDeclaration' && n.source !== null ) throw new Error( `three.auto.js: ${ file } hands on what another exports` );
		const d = n.type === 'ExportNamedDeclaration' && n.declaration ? n.declaration : n;
		if ( d.type === 'VariableDeclaration' ) for ( const { id } of d.declarations ) { if ( d.kind !== 'const' ) lets.add( id.name ); if ( d !== n ) locals.set( id.name, id.name ); } else if ( d !== n ) locals.set( d.id.name, d.id.name );
		if ( n.type === 'ExportNamedDeclaration' ) for ( const x of n.specifiers ) locals.set( x.exported.name, x.local.name );

	}

	return new Map( [ ...locals ].map( ( [ name, local ] ) => [ name, lets.has( local ) ] ) );

}

async function build( plugins, minify ) {

	const shared = new Set( [ ...await appModules(), WASM ] ), HAND = '\0hand:';

	const files = new Map( [ ...shared ].map( f => [ HAND + f, exported( f ) ] ) ), sources = new Map();
	const take = { name: 'take', async resolveId( source, from, options ) { if ( source === 'live' ) return { id: 'live', external: true }; if ( from === undefined ) return null; const r = await this.resolve( source, from, { ...options, skipSelf: true } ); return r === null ? r : shared.has( r.id ) ? HAND + r.id : ENTRIES.test( r.id ) ? { ...r, moduleSideEffects: false } : r; }, load: id => sources.has( id ) ? { code: sources.get( id ), moduleSideEffects: false } : null, resolveImportMeta: p => p === 'url' ? 'import.meta.url' : null }; // ( the file is a module, if a function inside it )
	const make = async () => ( await ( await rollup( { input: ENTRY, ...quiet, plugins: [ take, ...plugins ] } ) ).generate( { format: 'iife', name: 'out', globals: { live: 'LIVE' }, inlineDynamicImports: true, freeze: false, esModule: false } ) ).output[ 0 ];

	// first: which values of the shared modules does it use?

	for ( const [ id, names ] of files ) sources.set( id, [ ...names.keys() ].map( ( n, i ) => `const v${ i } = HAND( '${ n }' ); export { v${ i } as ${ n } };` ).join( '\n' ) );
	const { modules } = await make(), rows = [];
	for ( const [ id, names ] of files ) for ( const name of modules[ id ] ? modules[ id ].renderedExports : [] ) rows.push( { file: id.slice( HAND.length ), name, live: names.get( name ) } );

	const apart = rows.flatMap( ( r, i ) => r.live ? [] : r.file === MATH && r.name === 'generateUUID' ? `HAND[ ${ i } ] = taken( HAND[ ${ i } ] );` : MAKES.test( r.file ) ? i : [] );
	const apartCode = APART + apart.filter( x => typeof x === 'string' ).join( '\n' ) + `\nfor ( const i of ${ JSON.stringify( apart.filter( x => typeof x === 'number' ) ) } ) if ( typeof HAND[ i ] === 'function' ) HAND[ i ] = new Proxy( HAND[ i ], made );\n`;
	rows.push( { file: MATH, name: 'ownNumbers', live: false } );

	// then: the file, a function of the table

	for ( const [ id, names ] of files ) sources.set( id, [ ...names ].map( ( [ n, live ], i ) => {

		const at = rows.findIndex( r => r.name === n && HAND + r.file === id );
		return at === - 1 ? `const n${ i } = undefined; export { n${ i } as ${ n } };` : live ? `export { ${ n } } from 'live';` : `const v${ at } = HAND[ ${ at } ]; export { v${ at } as ${ n } };`;

	} ).join( '\n' ) );
	const { code: body } = await make();
	const names = new Set( rows.filter( r => r.live ).map( r => r.name ) ); if ( names.size !== rows.filter( r => r.live ).length ) throw new Error( 'three.auto.js: two live values of one name' );
	let code = `globalThis[ Symbol.for( '3rs.auto' ) ] = function ( HAND ) {\n${ apartCode }const LIVE = { ${ rows.map( ( r, i ) => r.live ? `get ${ r.name }() { return HAND[ ${ i } ](); }` : '' ).filter( Boolean ).join( ', ' ) } };\n${ body }\nreturn out;\n};\n`; // ( not an export: Parcel makes a script of every .js that is named by an address )
	if ( minify ) code = ( await ( await import( 'terser' ) ).minify( code, { module: true, compress: { passes: 2 }, mangle: true } ) ).code; // the app's bundler does not touch it

	return { rows, code };

}

/** In the place of src/renderers/auto/lazy.js, which is for the source tree. */
function table( rows, home ) {

	const files = new Map(); rows.forEach( ( r, i ) => { if ( r.file === WASM ) return; if ( files.has( r.file ) === false ) files.set( r.file, [] ); files.get( r.file ).push( `${ r.name } as v${ i }` ); } );
	const where = name => home === null ? 'return u.href;' : `return u.href.includes( '/.vite/deps/' ) ? new URL( '../../${ home }/' + '${ name }', u ).href : u.href;`; // see 3rs/build/wasm-async.mjs
	return [ ...files ].map( ( [ file, names ] ) => `import { ${ names.join( ', ' ) } } from ${ JSON.stringify( file ) };` ).join( '\n' ) + `
import { fetched } from ${ JSON.stringify( path.join( SRC, 'wasm/slab.js' ) ) }; // it knows where Vite leaves files behind
function address() { const u = new URL( './three.auto.js', import.meta.url ); ${ where( 'three.auto.js' ) } }
function wasm() { if ( said !== null ) return new URL( 'webgpu' + '.wasm', said ); const u = new URL( './webgpu.wasm', import.meta.url ); ${ where( 'webgpu.wasm' ).replace( 'return ', 'return new URL( ' ).replace( /;$/, ' );' ) } } // here, in the app's own code, its bundler sees it and copies it
const get = u => import( /* webpackIgnore: true */ /* @vite-ignore */ u );
const usual = () => new Promise( r => r( address() ) ).then( u => get( u ).catch( () => fetched( new URL( u ) ).then( r => get( r.url ) ) ) );
let said = null; // the app may say where the file is: some bundles have no import.meta.url. Then webgpu.wasm is beside it
const told = () => { const { url } = globalThis.__3RS.auto; return url === undefined ? usual() : new Promise( r => r( said = new URL( url, globalThis.document !== undefined ? document.baseURI : location.href ).href ) ).then( get ).catch( e => { console.warn( '3rs: __3RS.auto.url: ' + e ); said = null; return usual(); } ); };
let gpu = null; // one for all renderers of the page
export function fetchGPU() { return gpu = gpu || told().then( () => globalThis[ Symbol.for( '3rs.auto' ) ]( [ ${ rows.map( ( r, i ) => r.live ? `() => v${ i }` : r.file === WASM ? 'wasm' : `v${ i }` ).join( ', ' ) } ] ) ); }
`;

}

export default function auto( { plugins = [], minify = true, home = null } = {} ) {

	let made = null;
	return {

		name: '3rs-auto',
		async load( id ) {

			if ( id !== LAZY ) return null;
			const { rows, code } = await ( made = made || build( plugins, minify ) );
			this.emitFile( { type: 'asset', fileName: 'three.auto.js', source: code } );
			return { code: table( rows, home ), moduleSideEffects: false };

		}

	};

}
