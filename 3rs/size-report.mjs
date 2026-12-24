// node 3rs/size-report.mjs [tree ...]   bytes of three.core.js and three.module.js: raw, gzip, minified, minified + gzip,
// and of every embedded wasm module (src/wasm/*.wasm.js). Builds in memory with the tree's own rollup configuration
// (through the gate's build worker); nothing in build/ is touched. Minified = terser --module --compress --mangle.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import zlib from 'node:zlib';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname( fileURLToPath( import.meta.url ) );
const worker = path.join( here, 'gate/lib/build-worker.mjs' );
const { minify } = createRequire( path.join( here, '../package.json' ) )( 'terser' );
const gz = b => zlib.gzipSync( b, { level: 9 } ).length;
const trees = process.argv.slice( 2 ).filter( a => ! a.startsWith( '--' ) );
if ( trees.length === 0 ) trees.push( path.join( here, '..' ) );
const out = {};

for ( const tree of trees ) {

	const dir = fs.mkdtempSync( path.join( os.tmpdir(), '3rs-size-' ) );
	const row = out[ tree ] = {};

	try {

		execFileSync( process.execPath, [ worker, path.resolve( tree ), '--write', dir ], { maxBuffer: 1 << 26 } );

		for ( const name of [ 'three.core.js', 'three.module.js' ] ) {

			const code = fs.readFileSync( path.join( dir, name ), 'utf8' );
			const min = ( await minify( code, { module: true, compress: true, mangle: true } ) ).code;
			row[ name ] = { raw: Buffer.byteLength( code ), gzip: gz( code ), min: Buffer.byteLength( min ), minGzip: gz( min ) };

		}

	} finally {

		fs.rmSync( dir, { recursive: true, force: true } );

	}

	const wdir = path.join( tree, 'src/wasm' );

	if ( fs.existsSync( wdir ) ) for ( const f of fs.readdirSync( wdir ).filter( f => f.endsWith( '.wasm.js' ) ).sort() ) {

		const text = fs.readFileSync( path.join( wdir, f ), 'utf8' ), m = /_WASM_(BASE64|HEX)\s*=\s*"([A-Za-z0-9+/=]*)"/.exec( text );
		if ( m ) { const b = Buffer.from( m[ 2 ], m[ 1 ].toLowerCase() ); row[ f ] = { wasm: b.length, wasmGzip: gz( b ), embedded: Buffer.byteLength( text ), embeddedGzip: gz( text ) }; }

	}

}

if ( process.argv.includes( '--json' ) ) console.log( JSON.stringify( out ) );
else for ( const [ tree, row ] of Object.entries( out ) ) { console.log( tree ); console.table( row ); }
