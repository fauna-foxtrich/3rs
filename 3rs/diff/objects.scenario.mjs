// gate entry for the objects differential (3rs/test/objects/run.mjs, 3rs/reports/objects.md): a second copy of three.js,
// class fields over the accessors, exceptions in a draw and the outside review's rare cases, against pristine r187.
// Plain Node with a fake WebGL, so the gate's page is not used.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const name = 'objects';

export async function run() {

	let out = '';
	const code = await new Promise( done => {

		const p = spawn( process.execPath, [ fileURLToPath( new URL( '../test/objects/run.mjs', import.meta.url ) ) ] );
		p.stdout.on( 'data', d => out += d ); p.stderr.on( 'data', d => out += d );
		p.on( 'close', done );

	} );
	const m = out.match( /objects: (\d+) cases, \d+ lines compared; (\d+) differ/ );
	const mismatches = code === 0 && m !== null ? Number( m[ 2 ] ) : Math.max( m === null ? 1 : Number( m[ 2 ] ), 1 );
	return { cases: m === null ? 0 : Number( m[ 1 ] ), mismatches, maxAbsDiff: 0, kernelChecked: true, notes: out.slice( mismatches === 0 ? 0 : - 1500 ).trim() };

}
