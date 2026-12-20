// What a change declares about itself. One declaration exists: `changes-draw-stream`.
//
// A change that deliberately alters the sequence of GL calls (batching, reordering, fewer state changes) cannot
// pass trace equality, and says so in one of two ways:
//   - it adds a line to 3rs/DRAW-STREAM-CHANGES.md (what changes in the stream, and why), or
//   - the gate is run with --changes-draw-stream (the workflow passes it when the PR carries that label).
// For such a change the trace difference is shown instead of failed, and the pixel A/B on a real GPU becomes
// the rendering gate, with the tolerance stated in lib/pixels.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { gitOk } from './common.mjs';

export const LEDGER = '3rs/DRAW-STREAM-CHANGES.md';

export function declarations( ctx, flag ) {

	const file = path.join( ctx.tree, LEDGER );
	const now = fs.existsSync( file ) ? fs.readFileSync( file, 'utf8' ).split( '\n' ).map( l => l.trim() ).filter( l => l && ! l.startsWith( '#' ) ) : [];
	const before = new Set( ( gitOk( ctx.tree, 'show', `${ctx.base.sha}:${LEDGER}` ) || '' ).split( '\n' ).map( l => l.trim() ) );
	const added = now.filter( l => ! before.has( l ) );
	return { changesDrawStream: flag || added.length > 0, by: flag ? '--changes-draw-stream' : added.length ? LEDGER : null, entries: added };

}
