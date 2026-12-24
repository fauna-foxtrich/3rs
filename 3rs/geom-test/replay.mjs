// node 3rs/geom-test/replay.mjs [area...]
// Replays 3rs/oracle fixtures (ground truth dumped from stock three r187) through this tree's
// src/, with the geom organ forced on at every size, and requires bit-identical results.
// Default area: geometry (94 cases, all 21 core geometry classes).
import fs from 'node:fs';
import path from 'node:path';
import { register } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname( fileURLToPath( import.meta.url ) );
const three = pathToFileURL( path.join( here, '../../src/Three.js' ) ).href;

// the oracle's builders import 'three': point that at this tree
register( 'data:text/javascript,' + encodeURIComponent(
	`export async function resolve( s, c, n ) { if ( s === 'three' ) return { url: ${JSON.stringify( three )}, shortCircuit: true }; return n( s, c ); }` ) );

globalThis.__3RS = { alwaysWasm: true };
if ( process.env.GEOM_OFF ) globalThis.__3RS.off = [ 'geom' ];
if ( process.env.GEOM_ARENA_MB ) Object.assign( globalThis.__3RS, { geomArena: true, growth: 'fixed', organHeapMB: Number( process.env.GEOM_ARENA_MB ) } );

const { ops } = await import( '../oracle/ops/index.mjs' );
const { parse, wire, firstDiff } = await import( '../oracle/lib/codec.mjs' );
await ( await import( '../gate/pages/organs.js' ) ).organsHere( new URL( '../../', import.meta.url ).href );
const organ = ( await import( three ) ).BufferAttribute.prototype[ Symbol.for( '3rs.geom' ) ];

for ( const k of [ 'warn', 'error' ] ) console[ k ] = () => {};

const dir = path.join( here, '../oracle/fixtures' );
const manifest = parse( fs.readFileSync( path.join( dir, 'manifest.json' ), 'utf8' ) );
const areas = process.argv.length > 2 ? process.argv.slice( 2 ) : [ 'geometry' ];
let total = 0, failed = 0;

for ( const f of manifest.files ) {

	if ( ! areas.includes( f.area ) && ! areas.includes( 'all' ) ) continue;
	const cases = parse( fs.readFileSync( path.join( dir, f.path ), 'utf8' ) );
	const before = organ.stats.crossings;
	let bad = 0;

	for ( const c of cases ) {

		total ++;
		let d;
		try { d = firstDiff( wire( ops[ c.op ].run( c.inputs ) ), c.expected ); } catch ( e ) { d = 'threw ' + e.message; }
		if ( d ) { bad ++; failed ++; if ( failed <= 20 ) console.log( `MISMATCH ${c.id}: ${d}` ); }

	}

	console.log( `${bad === 0 ? 'ok  ' : 'FAIL'} ${f.path}: ${cases.length} cases, ${organ.stats.crossings - before} kernel calls` );

}

console.log( `${total} cases, ${failed} mismatches, organ ${organ.on() ? 'on' : 'off'}` );
process.exit( failed ? 1 : 0 );
