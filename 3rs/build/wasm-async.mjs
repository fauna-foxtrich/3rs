// Rollup / Vite plugin: build three with its wasm modules fetched rather than embedded.
//
// src/ imports each module's embedded form, src/wasm/<stem>.wasm.js (hex: instantiated synchronously, what
// the gate, the oracle, the unit tests and Node use). This plugin resolves those imports to src/wasm/<stem>.wasm.url.js
// instead, whose export is a function returning `new URL( './<stem>.wasm', import.meta.url )`, and emits
// <stem>.wasm next to the output chunks under that same name, so the URL stays right in the built files and the
// standard `new URL( './x.wasm', import.meta.url )` asset pattern is what downstream bundlers (Vite, webpack 5,
// Parcel, Rollup with an asset plugin) see when they bundle the built three. slab.js then creates the memory
// synchronously, runs three's stock code paths over the slab, and installs the kernel when it arrives
// (src/wasm/slab.js, "loading the kernel"). Built by 3rs/build.sh; see 3rs/reports/async.md.
//
//   import wasmAsync from './3rs/build/wasm-async.mjs';   plugins: [ wasmAsync() ]
//
// wasmAsync( { embed: [ 'kernel' ] } ) keeps the named modules embedded: they run at once and wherever the bundle runs, also
// where nothing copies the .wasm files next to it (plain Rollup, esbuild); embed: true keeps all that have the form.
//
// wasmAsync( { home: 'three/build' } ), for the published package: Vite up to 7 bundles the packages of a project in development into
// node_modules/.vite/deps/ and leaves the .wasm files behind; from there they are looked for in node_modules/ + home.
// An app that imported three/inline-wasm has them already: globalThis.__3RS.wasm( name ) gives an address (3rs/package/build.mjs).
//
// geom and solids have only the fetched form, in src/ too; for them this plugin just emits the file.
// Addon organs (examples/jsm/wasm/*.wasm.js, parse) have no fetched form and stay embedded.
import fs from 'node:fs';
import path from 'node:path';

export default function wasmAsync( { embed = [], home = null } = {} ) {

	return {

		name: '3rs-wasm-async',

		async resolveId( source, importer, options ) {

			if ( importer === undefined || ! source.endsWith( '.wasm.js' ) || embed === true || embed.includes( path.basename( source, '.wasm.js' ) ) ) return null;
			const r = await this.resolve( source, importer, { ...options, skipSelf: true } );
			if ( r === null || r.external ) return r;
			const url = r.id.replace( /\.wasm\.js$/, '.wasm.url.js' );
			return fs.existsSync( url ) ? url : r;

		},

		load( id ) {

			if ( ! id.endsWith( '.wasm.url.js' ) ) return null;
			const wasm = id.replace( /\.url\.js$/, '' );
			this.emitFile( { type: 'asset', fileName: path.basename( wasm ), source: fs.readFileSync( wasm ) } );
			if ( home === null ) return null; // the module itself as it is on disk
			return fs.readFileSync( id, 'utf8' ).replace( /\{ return (new URL\( '\.\/(\w+)\.wasm', import\.meta\.url \)); \}/, ( m, url, name ) => `{ const c = globalThis.__3RS; if ( c && c.wasm ) return c.wasm( '${ name }' ); const u = ${ url }; return u.href.includes( '/.vite/deps/' ) ? new URL( '../../${ home }/' + '${ name }.wasm', u ) : u; }` );

		}

	};

}
