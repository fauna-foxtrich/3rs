// node 3rs/bench/picking/trees.mjs <trunk tree> <branch tree> [case ...]   Microseconds per call, one tree against the
// other, both as a user gets them (default minimum sizes). A process per case and tree, alternating; the median of ROUNDS.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const [ trunk, branch, ...only ] = process.argv.slice( 2 ), ROUNDS = Number( process.env.ROUNDS || 5 );
const bench = fileURLToPath( new URL( './bench.mjs', import.meta.url ) ), seen = new Map();
const names = only.length ? only : execFileSync( process.execPath, [ bench, '--list' ], { encoding: 'utf8' } ).trim().split( ' ' );
for ( const name of names ) for ( let k = 0; k < ROUNDS; k ++ ) for ( const [ side, tree ] of k & 1 ? [ [ 1, branch ], [ 0, trunk ] ] : [ [ 0, trunk ], [ 1, branch ] ] ) {

	const line = execFileSync( process.execPath, [ bench, name ], { encoding: 'utf8', env: { ...process.env, ROOT: tree, ONE: '1' } } ).split( '\n' ).find( l => l.startsWith( name + ' ' ) );
	for ( const m of line.matchAll( /(\d+): ([\d.e+]+) µs/g ) ) {

		const key = name.padEnd( 18 ) + m[ 1 ].padStart( 7 );
		if ( seen.has( key ) === false ) seen.set( key, [ [], [] ] );
		seen.get( key )[ side ].push( Number( m[ 2 ] ) );

	}

}

const med = a => a.sort( ( x, y ) => x - y )[ a.length >> 1 ];
const ratios = [];
for ( const [ key, [ a, b ] ] of seen ) {

	const x = med( a ), y = med( b ); ratios.push( y / x );
	console.log( `${ key }  trunk ${ x.toPrecision( 4 ).padStart( 9 ) }  branch ${ y.toPrecision( 4 ).padStart( 9 ) }  ${ ( y / x ).toFixed( 3 ) }  (trunk ${ a[ 0 ].toPrecision( 3 ) }..${ a[ a.length - 1 ].toPrecision( 3 ) }, branch ${ b[ 0 ].toPrecision( 3 ) }..${ b[ b.length - 1 ].toPrecision( 3 ) })` );

}

console.log( `${ ratios.length } rows, worst ${ Math.max( ...ratios ).toFixed( 3 ) }` );
