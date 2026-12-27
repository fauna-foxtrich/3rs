// The stock three.js release 3rs follows, named in one place (3rs/UPSTREAM.md). Every harness that compares against
// pristine three takes it from here; STOCK_TREE (an unpacked copy) still overrides the tree.
//   STOCK_REF       our commit of the release's tree (its parent is the previous release's), as `git archive` takes it
//   STOCK_REVISION  three's REVISION of it
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const STOCK_REVISION = '188';
export const STOCK_REF = 'ec2c9f81c033'; // three.js r188 (upstream tag r188's tree), on top of 7e89746 (r187)

const repo = fileURLToPath( new URL( '..', import.meta.url ) );

// The parts of the release a harness reads. `full`: also build/ and examples/jsm, and node_modules linked from this tree
// (or trunk's), for harnesses that bundle or launch a browser from the stock tree.
const LEAN = [ 'src', 'package.json' ], FULL = [ 'src', 'package.json', 'build', 'examples/jsm', 'utils' ];

export function pristine( { full = false, ref = STOCK_REF } = {} ) {

	if ( process.env.STOCK_TREE ) return process.env.STOCK_TREE;
	// not in the temporary folder: a cleaner there takes single old files out of the tree and leaves the rest
	const cache = path.join( process.env.XDG_CACHE_HOME || path.join( os.homedir(), '.cache' ), '3rs' ); fs.mkdirSync( cache, { recursive: true } );
	const dir = path.join( cache, 'pristine-' + ref + ( full ? '-full' : '' ) );
	if ( fs.existsSync( path.join( dir, 'src/Three.js' ) ) ) return dir;
	const tmp = fs.mkdtempSync( dir + '-' );
	fs.writeFileSync( path.join( tmp, 'a.tar' ), execFileSync( 'git', [ '-C', repo, 'archive', ref, ...( full ? FULL : LEAN ) ], { maxBuffer: 1 << 30 } ) );
	execFileSync( 'tar', [ 'xf', 'a.tar' ], { cwd: tmp } );
	fs.rmSync( path.join( tmp, 'a.tar' ) );
	if ( full ) {

		const nm = [ path.join( repo, 'node_modules' ), '/home/giblfiz/hearth/3rs-trunk/node_modules' ].find( p => fs.existsSync( p ) );
		if ( nm ) fs.symlinkSync( fs.realpathSync( nm ), path.join( tmp, 'node_modules' ) );

	}
	try { fs.renameSync( tmp, dir ); } catch ( e ) { fs.rmSync( tmp, { recursive: true } ); if ( ! fs.existsSync( path.join( dir, 'src/Three.js' ) ) ) throw e; } // another run was first
	return dir;

}
