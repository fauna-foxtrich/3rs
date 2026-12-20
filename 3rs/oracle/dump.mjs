#!/usr/bin/env node
// Deterministic fixture generator: node dump.mjs  ->  fixtures/<area>/<Class>.json + fixtures/manifest.json
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { modules, ops } from './ops/index.mjs';
import { wire, writeCases, stringify } from './lib/codec.mjs';
import { MASTER_SEED } from './lib/prng.mjs';

const root = path.dirname( fileURLToPath( import.meta.url ) );
const out = path.join( root, 'fixtures' );
const pinned = fs.readFileSync( path.join( root, 'THREE_VERSION' ), 'utf8' ).trim();
const installed = JSON.parse( fs.readFileSync( path.join( root, 'node_modules/three/package.json' ), 'utf8' ) ).version;
if ( installed !== pinned || `0.${THREE.REVISION}.0` !== pinned.replace( /\.\d+$/, '.0' ) ) throw new Error( `three ${installed} (r${THREE.REVISION}) installed, THREE_VERSION pins ${pinned}` );

// three warns on some degenerate-but-defined inputs; collect instead of spamming.
const warnings = new Map();
for ( const k of [ 'warn', 'error' ] ) console[ k ] = ( ...a ) => { const m = a.join( ' ' ); warnings.set( m, ( warnings.get( m ) || 0 ) + 1 ); };

fs.rmSync( out, { recursive: true, force: true } );
const manifest = { three: pinned, masterSeed: MASTER_SEED, encoding: { negativeZero: '-0.0', NaN: '"NaN"', Infinity: '"Infinity"', negativeInfinity: '"-Infinity"' }, files: [], ops: {} };
const ids = new Set(); const used = new Set(); let total = 0, bytes = 0;
const areas = {};

for ( const mod of modules ) for ( const { area, file, cases } of mod.generate() ) {

	const counter = {};
	const done = cases.map( c => {

		if ( ! ops[ c.op ] ) throw new Error( 'unknown op ' + c.op );
		const short = c.op.replace( /^[^.]+\./, '' );
		const n = counter[ c.op ] = ( counter[ c.op ] || 0 ) + 1;
		const id = `${area}/${file}/${short}#${String( n ).padStart( 3, '0' )}`;
		if ( ids.has( id ) ) throw new Error( 'duplicate id ' + id ); ids.add( id ); used.add( c.op );
		const inputs = wire( c.inputs );
		let expected;
		try { expected = wire( ops[ c.op ].run( inputs ) ); } catch ( e ) { e.message = `${id}: ${e.message}`; throw e; }
		return { id, op: c.op, inputs, expected, tags: c.tags };

	} );
	const text = writeCases( done );
	fs.mkdirSync( path.join( out, area ), { recursive: true } );
	fs.writeFileSync( path.join( out, area, file + '.json' ), text );
	manifest.files.push( { path: `${area}/${file}.json`, area, cases: done.length, bytes: Buffer.byteLength( text ) } );
	const a = areas[ area ] ||= { files: 0, cases: 0, bytes: 0 }; a.files ++; a.cases += done.length; a.bytes += Buffer.byteLength( text );
	total += done.length; bytes += Buffer.byteLength( text );

}

for ( const name of Object.keys( ops ) ) {

	if ( ! used.has( name ) ) throw new Error( 'op has no cases: ' + name );
	manifest.ops[ name ] = { tol: ops[ name ].tol, ...ops[ name ].sig };

}

manifest.totals = { files: manifest.files.length, cases: total, bytes, areas };
const head = Object.entries( manifest ).filter( ( [ k ] ) => k !== 'files' && k !== 'ops' ).map( ( [ k, v ] ) => `${JSON.stringify( k )}:${stringify( v )}` );
fs.writeFileSync( path.join( out, 'manifest.json' ), '{\n' + head.join( ',\n' ) + ',\n"files":[\n' + manifest.files.map( stringify ).join( ',\n' ) + '\n],\n"ops":{\n'
	+ Object.entries( manifest.ops ).map( ( [ k, v ] ) => `${JSON.stringify( k )}:${stringify( v )}` ).join( ',\n' ) + '\n}\n}\n' );

// keep the README table truthful
const readme = path.join( root, 'README.md' );
if ( fs.existsSync( readme ) ) {

	const kib = b => ( b / 1024 ).toFixed( 0 );
	const rows = [ '| file | cases | KiB |', '|---|---:|---:|' ];
	for ( const [ a, v ] of Object.entries( areas ) ) {

		rows.push( `| **${a}/** (${v.files} files) | **${v.cases}** | **${kib( v.bytes )}** |` );
		for ( const f of manifest.files.filter( f => f.area === a ) ) rows.push( `| ${f.path} | ${f.cases} | ${kib( f.bytes )} |` );

	}

	rows.push( `| **total** (${manifest.files.length} files, ${Object.keys( ops ).length} ops) | **${total}** | **${kib( bytes )}** |` );
	const text = fs.readFileSync( readme, 'utf8' );
	const next = text.replace( /(<!-- counts:begin -->)[\s\S]*(<!-- counts:end -->)/, `$1\n${rows.join( '\n' )}\n$2` );
	if ( next !== text ) fs.writeFileSync( readme, next );

}

process.stdout.write( `three ${pinned} (r${THREE.REVISION}), node ${process.version}\n` );
for ( const [ a, v ] of Object.entries( areas ) ) process.stdout.write( `${a.padEnd( 12 )} ${String( v.files ).padStart( 3 )} files ${String( v.cases ).padStart( 6 )} cases ${( v.bytes / 1024 ).toFixed( 0 ).padStart( 7 )} KiB\n` );
process.stdout.write( `${'total'.padEnd( 12 )} ${String( manifest.files.length ).padStart( 3 )} files ${String( total ).padStart( 6 )} cases ${( bytes / 1024 ).toFixed( 0 ).padStart( 7 )} KiB, ${Object.keys( ops ).length} ops\n` );
if ( warnings.size ) { process.stdout.write( `three.js console output during generation (${warnings.size} distinct):\n` ); for ( const [ m, n ] of warnings ) process.stdout.write( `  ${n}x ${m.slice( 0, 160 )}\n` ); }
