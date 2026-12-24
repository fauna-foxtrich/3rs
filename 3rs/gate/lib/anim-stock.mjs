// Component: the animation organs against the stock release itself, in Node (3rs/test/anim/stock-diff.mjs: this gate's copy, on the
// graded tree). The differential scenarios compare the kernel with the tree's own JS; this one also sees a change to that JS, and it
// fails when the kernel does clearly less of the work than it did, which no comparison of results shows.
import path from 'node:path';
import { GATE_DIR, sh } from './common.mjs';

export async function animStock( ctx ) {

	const r = await sh( process.execPath, [ path.join( GATE_DIR, '../test/anim/stock-diff.mjs' ), '--tree', ctx.tree, ...( ctx.stockRef ? [ '--stock', ctx.stockRef ] : [] ) ], { cwd: ctx.tree, timeout: 5 * 60000 } );
	const lines = r.stdout.split( '\n' ).filter( Boolean ), parts = lines.filter( l => /^(ok {2}|FAIL) /.test( l ) ), failed = lines.filter( ( l, i ) => l.startsWith( 'FAIL ' ) || ( l.startsWith( ' ' ) && i > 0 && lines[ i - 1 ].startsWith( 'FAIL ' ) ) );
	const verdict = lines[ lines.length - 1 ] || '';
	if ( parts.length === 0 || ( r.code === 0 ) !== verdict.startsWith( 'all as ' ) ) return { status: 'error', summary: 'stock-diff did not finish: ' + ( r.stderr.trim() || verdict ).split( '\n' ).slice( - 4 ).join( ' / ' ).slice( 0, 400 ) };
	const values = parts.reduce( ( n, l ) => n + Number( /: (\d+) values/.exec( l )[ 1 ] ), 0 ), shares = parts.flatMap( l => ( /kernel's share ([\d.]+) %/.exec( l ) || [] ).slice( 1 ) );
	return { status: r.code === 0 ? 'pass' : 'fail', lines, summary: `${ verdict }; ${ values.toLocaleString( 'en-US' ) } values in ${ parts.length } parts; the kernel's share of four kinds of mixers ${ shares.join( ', ' ) } %` + ( failed.length ? '; ' + failed.map( l => l.trim().slice( 0, 200 ) ).join( ' / ' ) : '' ) };

}
