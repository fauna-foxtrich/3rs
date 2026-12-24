// gate entry for the first-touch differential (3rs/test/first-touch/run.mjs, 3rs/reports/first-touch.md): user code that
// first reads, replaces, overrides or changes something at a random moment of a frame, this tree against pristine r187.
// Plain Node with a fake WebGL, so the gate's page is not used. One case per bug found so far, then a fixed block of seeds
// (about 25 s in all); half of them with the thresholds as shipped, and some full of Skeleton.pose. Longer: run.mjs --random --minutes 30 --jobs 4.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const name = 'first-touch';
const play = ( ...args ) => new Promise( done => {

	let out = '';
	const p = spawn( process.execPath, [ fileURLToPath( new URL( '../test/first-touch/run.mjs', import.meta.url ) ), ...args ] );
	p.stdout.on( 'data', d => out += d ); p.stderr.on( 'data', d => out += d );
	p.on( 'close', code => done( { code, out } ) );

} );

export async function run() {

	const rs = [ await play( '--cases', '400', '--seed', '1' ), await play( '--cases', '300', '--seed', '900000001', '--default', '--nocases' ), await play( '--cases', '200', '--seed', '800000001', '--pose', '--nocases' ) ];
	let cases = 0, mismatches = 0; const notes = [];
	for ( const { code, out } of rs ) {

		const m = out.match( /seeds [\d.]+, (\d+) cases, \d+ records compared, \d+ with a thrown error, (\d+) different/ );
		const f = out.match( /(\d+) fixed cases, \d+ of them known differences, (\d+) not as expected/ );
		cases += ( m ? Number( m[ 1 ] ) : 0 ) + ( f ? Number( f[ 1 ] ) : 0 );
		mismatches += m ? Number( m[ 2 ] ) + ( f ? Number( f[ 2 ] ) : 0 ) : 1;
		if ( code !== 0 || m === null ) { mismatches = Math.max( mismatches, 1 ); notes.push( out.slice( - 1500 ) ); }

	}
	return { cases, mismatches, maxAbsDiff: 0, kernelChecked: true, notes: notes.join( '\n' ) || `${cases} programs, all as r187 but the known differences` };

}
