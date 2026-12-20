// node 3rs/tools/churn-repeat.mjs N out.jsonl [tree]
// Runs the gate's churn component N times on a tree (default: this checkout) and appends one JSON line per run
// with the verdict, the problems and the numbers the verdict is made from (for a distribution of the margins).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname( fileURLToPath( import.meta.url ) );
const N = Number( process.argv[ 2 ] || 30 ), out = process.argv[ 3 ] || 'churn-runs.jsonl';
const tree = path.resolve( process.argv[ 4 ] || path.join( here, '../..' ) );
const { churn } = await import( path.join( tree, '3rs/gate/lib/churn.mjs' ) );
const ctx = { tree, port: Number( ( process.env.GATE_PORTS || '8510' ).split( ',' )[ 0 ] ), verbose: false };
for ( let i = 0; i < N; i ++ ) {

	const t0 = Date.now();
	const r = await churn( ctx );
	const w = r.cycles ? r.cycles[ 2 ] : null;
	const line = { i, status: r.status, settle: r.info && r.info.settleRounds, ms: Date.now() - t0, problems: r.problems, summary: r.summary,
		warm: w && { memory: w.memory, slots: w.slots, free: w.free, arena: w.arena, heap: w.heapUsed }, final: r.final, limits: r.limits,
		forced: r.cycles && r.cycles.slice( 2, 8 ).map( c => ( { slots: c.slots, free: c.free, arena: c.arena, memory: c.memory, heap: c.heapUsed } ) ) };
	fs.appendFileSync( out, JSON.stringify( line ) + '\n' );
	console.log( `${i} ${r.status} ${line.ms} ms ${r.status !== 'pass' ? ( r.problems || [] ).join( '; ' ).slice( 0, 300 ) : ''}` );

}
process.exit( 0 );
