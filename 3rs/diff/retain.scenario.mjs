// gate entry for the retention test (3rs/test/retain/run.mjs, 3rs/reports/retain.md): nothing 3rs holds may keep a user's
// object alive longer than pristine r187 does. And for the identity test (3rs/test/identity/run.mjs, 3rs/reports/slot-identity.md):
// a copy made by hand with Object.assign or Object.create is its own object. Plain Node with a fake WebGL, so the gate's page is not used; about 10 s.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const name = 'retain';

export async function run() {

	const play = file => new Promise( done => {

		let out = '';
		const p = spawn( process.execPath, [ fileURLToPath( new URL( file, import.meta.url ) ) ] );
		p.stdout.on( 'data', d => out += d ); p.stderr.on( 'data', d => out += d );
		p.on( 'close', code => done( { code, out: out.trim() } ) );

	} );
	let cases = 0, mismatches = 0; const notes = [];

	for ( const { code, out } of [ await play( '../test/retain/run.mjs' ), await play( '../test/identity/run.mjs' ) ] ) {

		const m = [ ...out.matchAll( /(?:retain|identity): (\d+) cases, (?:.*; )?(\d+) (?:cases keep more|differ)/g ) ].pop() || null; // the last look decides
		cases += m === null ? 0 : Number( m[ 1 ] );
		const bad = code === 0 && m !== null ? 0 : Math.max( m === null ? 1 : Number( m[ 2 ] ), 1 );
		mismatches += bad;
		notes.push( bad === 0 ? out : out.slice( - 1500 ) );

	}

	return { cases, mismatches, maxAbsDiff: 0, kernelChecked: true, notes: notes.join( '\n' ) };

}
