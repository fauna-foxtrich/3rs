// Pristine three.js r187, taken from git (7e89746) into the temp directory, as first-touch's run.mjs does; STOCK_TREE: another copy.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function pristine() {

	if ( process.env.STOCK_TREE ) return process.env.STOCK_TREE;
	const R187 = '7e89746a687b', dir = path.join( os.tmpdir(), '3rs-pristine-' + R187 + '-' + os.userInfo().uid );
	if ( fs.existsSync( path.join( dir, 'src/Three.js' ) ) ) return dir;
	const tmp = fs.mkdtempSync( dir + '-' );
	fs.writeFileSync( path.join( tmp, 'a.tar' ), execFileSync( 'git', [ '-C', fileURLToPath( new URL( '../../..', import.meta.url ) ), 'archive', R187, 'src', 'package.json' ], { maxBuffer: 1 << 30 } ) );
	execFileSync( 'tar', [ 'xf', 'a.tar' ], { cwd: tmp } );
	try { fs.renameSync( tmp, dir ); } catch ( e ) { fs.rmSync( tmp, { recursive: true } ); if ( ! fs.existsSync( path.join( dir, 'src/Three.js' ) ) ) throw e; } // another run was first
	return dir;

}
