#!/usr/bin/env node
// Self-check: replay every fixture case from `op` + `inputs` alone against three.js and require the
// result to equal `expected` exactly (Object.is on every number: bit-exact, -0 != 0, NaN == NaN).
// Runs in a fresh process, shares nothing with dump.mjs but the op registry, and replays each file in
// reverse order, so a pass also shows that no case depends on generator state or on its neighbours.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { ops } from './ops/index.mjs';
import { parse, wire, firstDiff } from './lib/codec.mjs';

const root = path.dirname( fileURLToPath( import.meta.url ) );
const dir = path.join( root, 'fixtures' );
for ( const k of [ 'warn', 'error' ] ) console[ k ] = () => {};

const manifest = parse( fs.readFileSync( path.join( dir, 'manifest.json' ), 'utf8' ) );
const pinned = fs.readFileSync( path.join( root, 'THREE_VERSION' ), 'utf8' ).trim();
const problems = [];
const bad = m => { problems.push( m ); };
if ( manifest.three !== pinned ) bad( `manifest was generated with three ${manifest.three}, THREE_VERSION says ${pinned}` );
if ( `0.${THREE.REVISION}.0` !== pinned ) bad( `installed three is r${THREE.REVISION}, THREE_VERSION says ${pinned}` );

const onDisk = fs.readdirSync( dir, { recursive: true } ).filter( f => f.endsWith( '.json' ) && f !== 'manifest.json' ).map( f => f.split( path.sep ).join( '/' ) ).sort();
const listed = manifest.files.map( f => f.path ).sort();
if ( JSON.stringify( onDisk ) !== JSON.stringify( listed ) ) bad( 'fixture files on disk do not match manifest.files' );

const ids = new Set(), seenOps = new Set(); let total = 0, failed = 0;
for ( const f of manifest.files ) {

	const text = fs.readFileSync( path.join( dir, f.path ), 'utf8' );
	JSON.parse( text ); // must be plain valid JSON for non-JS consumers
	const cases = parse( text );
	const order = cases.slice().reverse(); // replay back-to-front: a case may not depend on the ones dumped before it
	if ( cases.length !== f.cases ) bad( `${f.path}: ${cases.length} cases, manifest says ${f.cases}` );
	for ( const c of order ) {

		total ++;
		for ( const k of [ 'id', 'op', 'inputs', 'expected' ] ) if ( ! ( k in c ) ) bad( `${f.path}: case missing "${k}"` );
		if ( ids.has( c.id ) ) bad( `duplicate id ${c.id}` ); ids.add( c.id );
		if ( ! c.id.startsWith( f.path.replace( /\.json$/, '/' ) ) ) bad( `${c.id}: id does not match file ${f.path}` );
		const op = ops[ c.op ];
		if ( ! op || ! manifest.ops[ c.op ] ) { bad( `${c.id}: unknown op ${c.op}` ); failed ++; continue; }
		seenOps.add( c.op );
		let actual;
		try { actual = wire( op.run( c.inputs ) ); } catch ( e ) { bad( `${c.id}: threw ${e.message}` ); failed ++; continue; }
		const d = firstDiff( actual, c.expected );
		if ( d ) { failed ++; if ( failed <= 20 ) bad( `${c.id}: mismatch at ${d}` ); }

	}

}

if ( total !== manifest.totals.cases ) bad( `replayed ${total} cases, manifest says ${manifest.totals.cases}` );
for ( const name of Object.keys( manifest.ops ) ) if ( ! seenOps.has( name ) ) bad( `op ${name} is in the manifest but has no cases` );

if ( problems.length ) {

	for ( const p of problems ) process.stderr.write( 'FAIL ' + p + '\n' );
	process.stderr.write( `verify: FAILED (${failed} of ${total} cases, ${problems.length} problems)\n` );
	process.exit( 1 );

}

process.stdout.write( `verify: OK  ${total} cases in ${manifest.files.length} files, ${seenOps.size} ops, replayed bit-exactly against three ${pinned} on node ${process.version}\n` );
