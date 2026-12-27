// The pristine tree run.mjs compares with: STOCK_TREE, else taken from git ( 3rs/stock.mjs ) into the temp directory, the one webgpu-reads uses.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STOCK_REF } from '../../stock.mjs';

export function stockTree() {

	if ( process.env.STOCK_TREE ) return process.env.STOCK_TREE;
	const here = fileURLToPath( new URL( '../../..', import.meta.url ) ), dir = path.join( os.tmpdir(), `3rs-webgpu-${STOCK_REF}-${os.userInfo().username}` );
	if ( ! fs.existsSync( dir + '/ok' ) ) { fs.mkdirSync( dir, { recursive: true } ); execFileSync( 'tar', [ '-x', '-C', dir ], { input: execFileSync( 'git', [ '-C', here, 'archive', STOCK_REF, 'src', 'package.json' ], { maxBuffer: 1 << 30 } ) } ); fs.writeFileSync( dir + '/ok', '' ); }
	return dir;

}
