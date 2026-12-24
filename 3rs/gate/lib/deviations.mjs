// Component 5: the grader may not be edited silently.
//   (a) any file under test/ that differs from base needs a line added to 3rs/TEST-DEVIATIONS.md, in the same
//       change, that names the file by its path.
//   (b) the gate, the oracle and the contract are maintainer-only once they exist on base: a change to them
//       cannot be approved by the gate it changes.
// On a release step (run.mjs, ctx.graderBase) (a) is against the head's stock release, (b) against the base as always.
import fs from 'node:fs';
import path from 'node:path';
import { gitOk } from './common.mjs';

const LEDGER = '3rs/TEST-DEVIATIONS.md';
const GRADER = [ '3rs/gate/', '3rs/oracle/', '3rs/SEAM.md', '.github/workflows/3rs-gate.yml' ];

// tracked files that differ between base and the working tree, plus untracked ones, under the given paths
function changed( ctx, paths, sha = ctx.base.sha ) {

	const out = [];
	for ( const line of ( gitOk( ctx.tree, 'diff', '--name-status', '--no-renames', sha, '--', ...paths ) || '' ).split( '\n' ) ) {

		const m = /^([A-Z])\t(.+)$/.exec( line );
		if ( m ) out.push( { status: m[ 1 ], file: m[ 2 ] } );

	}

	for ( const file of ( gitOk( ctx.tree, 'ls-files', '--others', '--exclude-standard', '--', ...paths ) || '' ).split( '\n' ) ) if ( file ) out.push( { status: 'A', file } );
	return out;

}

export function deviations( ctx ) {

	const tests = changed( ctx, [ 'test' ] );
	// lines of the ledger that are new relative to base
	const now = fs.existsSync( path.join( ctx.tree, LEDGER ) ) ? fs.readFileSync( path.join( ctx.tree, LEDGER ), 'utf8' ).split( '\n' ) : [];
	const before = new Set( ( gitOk( ctx.tree, 'show', `${ctx.base.sha}:${LEDGER}` ) || '' ).split( '\n' ).map( l => l.trim() ) );
	const added = now.filter( l => l.trim() && ! before.has( l.trim() ) );
	const files = tests.map( t => ( { ...t, entry: added.find( l => l.includes( t.file ) ) || null } ) );
	const unlisted = files.filter( f => ! f.entry );

	const gb = ( ctx.graderBase || ctx.base ).sha;
	const grader = changed( ctx, GRADER, gb ).filter( g => g.status !== 'A' || gitOk( ctx.tree, 'cat-file', '-e', `${gb}:${g.file}` ) !== null );
	const graderOnBase = GRADER.some( p => gitOk( ctx.tree, 'cat-file', '-e', `${gb}:${p.replace( /\/$/, '' )}` ) !== null );
	// new files inside a grader directory that already exists on base count too
	const graderNew = graderOnBase ? changed( ctx, GRADER, gb ).filter( g => g.status === 'A' && ! grader.includes( g ) && GRADER.some( p => p.endsWith( '/' ) && g.file.startsWith( p ) && gitOk( ctx.tree, 'cat-file', '-e', `${gb}:${p.replace( /\/$/, '' )}` ) !== null ) ) : [];
	const graderChanged = [ ...grader, ...graderNew ];

	const res = { status: unlisted.length || graderChanged.length ? 'fail' : 'pass', testFilesChanged: files, unlisted: unlisted.map( f => f.file ), ledgerLinesAdded: added.length, graderChanged };
	const from = ctx.graderBase ? `stock ${ctx.base.ref}` : 'base';
	res.summary = files.length === 0 ? `no file under test/ differs from ${from}` : `${files.length} files under test/ differ from ${from}, ${unlisted.length} without a new entry in ${LEDGER}`;
	if ( graderChanged.length ) res.summary += `; ${graderChanged.length} grader files changed (maintainer-only)`;
	return res;

}
