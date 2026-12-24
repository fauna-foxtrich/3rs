// node bundle-worker.mjs <tree>
// What a bundler keeps of three for a few small apps (the gate's own copy of 3rs/shake-report.mjs, so that a
// change cannot grade itself by editing that script). rollup with tree-shaking on, the tree's own rollup and
// terser, entries importing from <tree>/src. Prints JSON: { entry: { bytes, min, gzip, wasm: [ NAME, ... ] } }.
// Nothing is written into the tree: the entry is a virtual module.
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import path from 'node:path';
import { ENTRIES } from './bundle-entries.mjs';

const tree = path.resolve( process.argv[ 2 ] );
const req = createRequire( path.join( tree, 'package.json' ) );
const { rollup } = await import( pathToFileURL( req.resolve( 'rollup' ) ).href );
const terser = await import( pathToFileURL( req.resolve( 'terser' ) ).href );
const minify = terser.minify || ( terser.default && terser.default.minify );

const out = {};
for ( const [ name, code ] of Object.entries( ENTRIES ) ) {

	const src = code.replace( /SRC\//g, pathToFileURL( path.join( tree, 'src' ) ).pathname + '/' );
	const entry = {
		name: 'gate-entry',
		resolveId: id => id === '\0gate-entry' ? id : null,
		load: id => id === '\0gate-entry' ? src : null
	};
	try {

		const b = await rollup( { input: '\0gate-entry', plugins: [ entry ], onwarn: () => {} } );
		const js = ( await b.generate( { format: 'esm' } ) ).output[ 0 ].code;
		await b.close();
		const min = ( await minify( js, { module: true, compress: true, mangle: true } ) ).code;
		const wasm = [ ...new Set( [ ...js.matchAll( /\b([A-Z][A-Z0-9_]*)_WASM_(?:BASE64|HEX)\s*=\s*["'`]/g ) ].map( m => m[ 1 ] ) ) ].sort();
		out[ name ] = { bytes: js.length, min: min.length, gzip: zlib.gzipSync( min, { level: 9 } ).length, wasm };

	} catch ( e ) {

		out[ name ] = { error: String( e && e.message || e ).split( '\n' )[ 0 ].slice( 0, 300 ) };

	}

}

process.stdout.write( JSON.stringify( out ) );
