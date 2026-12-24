// gate entry for the retention test (3rs/test/retain/run.mjs, 3rs/reports/retain.md): nothing 3rs holds may keep a user's
// object alive longer than pristine r187 does. Plain Node with a fake WebGL, so the gate's page is not used; about 10 s.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const name = 'retain';

export async function run() {

	let out = '';
	const code = await new Promise( done => {

		const p = spawn( process.execPath, [ fileURLToPath( new URL( '../test/retain/run.mjs', import.meta.url ) ) ] );
		p.stdout.on( 'data', d => out += d ); p.stderr.on( 'data', d => out += d );
		p.on( 'close', done );

	} );
	const m = [ ...out.matchAll( /retain: (\d+) cases, .*; (\d+) cases keep more/g ) ].pop() || null; // the last look decides
	const mismatches = code === 0 && m !== null ? 0 : Math.max( m === null ? 1 : Number( m[ 2 ] ), 1 );
	return { cases: m === null ? 0 : Number( m[ 1 ] ), mismatches, maxAbsDiff: 0, notes: out.slice( mismatches === 0 ? 0 : - 1500 ).trim() };

}
