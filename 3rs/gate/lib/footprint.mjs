// Component: footprint. How many functions one renderer.render() of a small scene enters, against a limit for each scene
// (3rs/test/footprint/run.mjs, this gate's copy, on the graded tree). At a page's pace these functions run cold, and the cost of a
// small scene follows their number, which no benchmark of large scenes shows. Counts, not times: any machine will do.
import fs from 'node:fs';
import path from 'node:path';
import { GATE_DIR, portAt, sh } from './common.mjs';

export async function footprint( ctx ) {

	if ( ! fs.existsSync( path.join( ctx.tree, 'src/wasm/render.js' ) ) ) return { status: 'skip', summary: 'no render organ in this tree' };
	const r = await sh( process.execPath, [ path.join( GATE_DIR, '../test/footprint/run.mjs' ) ], { cwd: ctx.tree, timeout: 5 * 60000, env: { ...process.env, TREE: ctx.tree, PORT: String( portAt( ctx, 9 ) ), ...( process.env.GATE_CHROME ? { SUBMIT_CHROME: process.env.GATE_CHROME } : {} ) } } );
	const lines = r.stdout.split( '\n' ).filter( Boolean ), verdict = lines[ lines.length - 1 ] || '', rows = lines.flatMap( l => { const m = /^(.+?) +(\d+) \/ (\d+) \((\d+)\)/.exec( l ); return m ? [ { scene: m[ 1 ], stock: + m[ 2 ], ours: + m[ 3 ], limit: + m[ 4 ] } ] : []; } );
	if ( rows.length === 0 || ! /^(PASS|FAIL)/.test( verdict ) || ( r.code === 0 ) !== ( verdict === 'PASS' ) ) return { status: 'error', summary: 'footprint did not finish: ' + ( r.stderr.trim() || verdict ).split( '\n' ).slice( - 4 ).join( ' / ' ).slice( 0, 400 ) };
	const over = rows.filter( x => x.ours > x.limit );
	return { status: r.code === 0 ? 'pass' : 'fail', rows, summary: 'functions a render, stock / ours: ' + rows.map( x => `${ x.scene } ${ x.stock } / ${ x.ours }` ).join( ', ' ) + ( over.length ? '; OVER the limit: ' + over.map( x => `${ x.scene } (${ x.limit })` ).join( ', ' ) : '' ) + ( r.code !== 0 && over.length === 0 ? '; ' + r.stderr.trim().slice( 0, 300 ) : '' ) };

}
