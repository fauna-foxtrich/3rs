// Runs the tree's own rollup configuration in memory and prints the size of each output file as JSON.
//   node build-worker.mjs <tree> [--write <dir>]     (--write also stores the files, for the pixel test)
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';

const tree = path.resolve( process.argv[ 2 ] );
const w = process.argv.indexOf( '--write' ), writeDir = w > 0 ? process.argv[ w + 1 ] : null;
process.chdir( tree ); // the config uses paths relative to the repository root
const req = createRequire( path.join( tree, 'package.json' ) );
const rollupMod = await import( pathToFileURL( req.resolve( 'rollup' ) ).href );
const rollup = rollupMod.rollup || rollupMod.default.rollup;
const config = ( await import( pathToFileURL( path.join( tree, 'utils/build/rollup.config.js' ) ).href ) ).default;

const files = {};
for ( const { output, ...input } of [].concat( config ) ) {

	const bundle = await rollup( { ...input, onwarn: () => {} } );
	for ( const o of [].concat( output ) ) for ( const chunk of ( await bundle.generate( o ) ).output ) files[ chunk.fileName ] = chunk.code !== undefined ? chunk.code : chunk.source;
	await bundle.close();

}

const sizes = {};
for ( const [ name, code ] of Object.entries( files ) ) {

	const buf = Buffer.from( code );
	sizes[ name ] = { bytes: buf.length, gzip: zlib.gzipSync( buf, { level: 9 } ).length };
	if ( writeDir ) { fs.mkdirSync( writeDir, { recursive: true } ); fs.writeFileSync( path.join( writeDir, name ), buf ); }

}

process.stdout.write( JSON.stringify( sizes ) );
