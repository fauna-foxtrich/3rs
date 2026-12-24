// gate entry for direct edits of children and parent, reactive proxies and a restored context (3rs/test/children/run.mjs),
// and the first-touch programs with such edits (3rs/test/first-touch/kids.mjs): this tree against pristine r187, in plain
// Node with a fake WebGL, so the gate's page is not used. About 30 s. By hand: run.mjs --high 2304 puts every block of the
// slab above 2 GiB (takes 2.5 GB of memory; its static half, no signed shift in the glue, always runs).
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const name = 'children';
const play = ( file, ...args ) => new Promise( done => {

	let out = '';
	const p = spawn( process.execPath, [ fileURLToPath( new URL( file, import.meta.url ) ), ...args ] );
	p.stdout.on( 'data', d => out += d ); p.stderr.on( 'data', d => out += d );
	p.on( 'close', code => done( { code, out } ) );

} );

export async function run() {

	const T = '../test/first-touch/run.mjs';
	const rs = [ await play( '../test/children/run.mjs' ), await play( T, '--kids', '--nocases', '--cases', '400', '--seed', '1' ), await play( T, '--kids', '--nocases', '--cases', '300', '--seed', '900000001', '--default' ) ];
	let cases = 0, mismatches = 0; const notes = [];
	for ( const { code, out } of rs ) {

		const m = out.match( /children: (\d+) cases.*?, (\d+) different/ ) || out.match( /seeds [\d.]+, (\d+) cases, .*?, (\d+) different/ );
		cases += m ? Number( m[ 1 ] ) : 0; mismatches += m ? Number( m[ 2 ] ) : 1;
		if ( code !== 0 || m === null ) { mismatches = Math.max( mismatches, 1 ); notes.push( out.slice( - 1500 ) ); }

	}
	return { cases, mismatches, maxAbsDiff: 0, kernelChecked: true, notes: notes.join( '\n' ) || `${cases} cases, all as r187` };

}
