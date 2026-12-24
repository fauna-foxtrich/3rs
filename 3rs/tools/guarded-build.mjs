// A copy of this tree whose memory catches what the normal build lets pass. For a release, or after work on anything that
// holds an address or a typed array.
//   node 3rs/tools/guarded-build.mjs DIR [--move] [--asserts] [--all]
// DIR (made; must not exist) gets the tracked files as they are in the working copy (without reports, documentation and the
// examples' pages and models, unless --all: 600 MB instead of 100), and src/wasm/slab.js with:
//   guard bytes   each block has 16 bytes or more behind what was asked for, checked when it is freed or shrunk and at the end.
//                 Raw blocks start as 0xCD and freed ones are filled with 0xDB, so that a read of either gives nonsense.
//                 In Node a broken guard is printed with the stack that found it and the exit code is 1; globalThis.__guards()
//                 checks all blocks now and gives the number broken; in a browser a broken guard is an exception.
//   --move        at every third allocation of a block or slot the memory grows, so that all typed arrays are replaced: a
//                 stale one (length 0) gives wrong numbers. Slow, and it stops at 3.5 GB: short runs, many of them.
//   --asserts     the wasm modules built anew with Rust's debug assertions and overflow checks (needs what 3rs/build.sh needs):
//                 an address off its alignment, an index out of range or an overflow is a trap.
// Then run the tests on DIR as on any checkout, for instance:
//   node 3rs/test/objects/run.mjs --tree DIR        node DIR/3rs/test/first-touch/run.mjs --seeds 1-1500
// They have to pass, but for one check of the `slab` scenario of 3rs/diff, "mallocRaw leaves a reused block as it was", which
// the 0xCD fill breaks on purpose. Times mean nothing here.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice( 2 ), move = args.includes( '--move' ), asserts = args.includes( '--asserts' ), dir = args.find( a => a.startsWith( '--' ) === false );
if ( dir === undefined || args.some( a => a.startsWith( '--' ) && [ '--move', '--asserts', '--all' ].includes( a ) === false ) ) { console.error( 'usage: node 3rs/tools/guarded-build.mjs DIR [--move] [--asserts] [--all]' ); process.exit( 2 ); }
const tree = fileURLToPath( new URL( '../..', import.meta.url ) ), out = path.resolve( dir );
if ( fs.existsSync( out ) ) { console.error( out + ' exists' ); process.exit( 2 ); }

for ( const f of execFileSync( 'git', [ '-C', tree, 'ls-files', '-z', '--', ...( args.includes( '--all' ) ? [ '.' ] : [ 'package.json', 'src', 'test', 'utils', '3rs', 'examples/jsm', ':!3rs/reports' ] ) ], { maxBuffer: 1 << 28 } ).toString().split( '\0' ) ) {

	if ( f === '' || fs.lstatSync( path.join( tree, f ), { throwIfNoEntry: false } ) === undefined ) continue; // deleted in the working copy
	fs.mkdirSync( path.dirname( path.join( out, f ) ), { recursive: true } );
	fs.cpSync( path.join( tree, f ), path.join( out, f ), { verbatimSymlinks: true } );

}

const file = path.join( out, 'src/wasm/slab.js' );
let s = fs.readFileSync( file, 'utf8' );

// each text must be there once: if slab.js has changed, this has to be looked at again, not skipped
function put( from, to ) {

	if ( s.split( from ).length !== 2 ) { console.error( 'guarded-build: not found once in src/wasm/slab.js, adapt this script:\n' + from ); process.exit( 1 ); }
	s = s.replace( from, () => to );

}

put( 'function malloc( bytes, raw ) {\n', `const _MOVE = ${move}, _asked = new Map(); // ptr -> bytes asked for
let _broken = 0, _calls = 0, _moved = 0;
function _shake() {

	if ( _MOVE === false || growMode !== 'grow' || memBytes > 3500 * 1048576 || ++ _calls % 3 !== 0 ) return;
	memory.grow( 1 ); memBytes += PAGE; _moved ++; buf = memory.buffer; makeViews(); generation ++;
	for ( let i = 0; i < growListeners.length; i ++ ) growListeners[ i ]();

}
function _guard( ptr, when ) {

	const n = _asked.get( ptr ), end = _classBytes( _blockClass.get( ptr ) );
	for ( let i = n; i < end; i ++ ) if ( U8[ ptr + i ] !== 0xC5 ) {

		const text = 'GUARD broken, ' + when + ': block ' + ptr + ' of ' + n + ' bytes, byte ' + i + ' is ' + U8[ ptr + i ];
		if ( typeof process !== 'object' ) throw new Error( text );
		if ( _broken ++ < 5 ) console.log( text, new Error().stack.split( '\\n' ).slice( 2, 8 ).join( ' <' ) );
		return;

	}

}
globalThis.__guards = () => { for ( const p of _blockClass.keys() ) _guard( p, 'sweep' ); return _broken; };
if ( typeof process === 'object' && process.on ) process.on( 'exit', () => { const n = globalThis.__guards(); if ( n > 0 ) process.exitCode = 1; if ( n > 0 || process.env.GUARDS ) console.error( 'guards broken: ' + n + ', live blocks ' + _blockClass.size + ', memory moved ' + _moved + ' times' ); } );

function malloc( bytes, raw ) {

	_shake();
	const p = _malloc( bytes + 16, raw ), end = _classBytes( _blockClass.get( p ) );
	if ( raw === true ) U8.fill( 0xCD, p, p + bytes ); else for ( let i = 0; i < bytes; i ++ ) if ( U8[ p + i ] !== 0 ) throw new Error( 'GUARD: malloc gave a block that is not zero' );
	U8.fill( 0xC5, p + bytes, p + end ); _asked.set( p, bytes );
	return p;

}

function _malloc( bytes, raw ) {
` );
put( '	const size = _classBytes( cls );\n	_arenaLive -= size;\n', '	const size = _classBytes( cls );\n	U8.fill( 0xDB, ptr, ptr + size );\n	_arenaLive -= size;\n' );
put( '	if ( cls === undefined ) return; // not ours, or freed already\n', '	if ( cls === undefined ) return; // not ours, or freed already\n	_guard( ptr, \'free\' ); _asked.delete( ptr );\n' );
put( '	const keep = _classOf( bytes );\n', '	_guard( ptr, \'shrink\' );\n	const keep = _classOf( bytes + 16 );\n' );
put( '	_blockClass.set( ptr, keep );\n', '	_blockClass.set( ptr, keep ); _asked.set( ptr, bytes ); U8.fill( 0xC5, ptr + bytes, ptr + _classBytes( keep ) );\n' );
put( '_scratchBytes = _classBytes( _blockClass.get( ptr ) );', '_scratchBytes = bytes;' );
put( 'export function allocSlot( flags ) {\n', 'export function allocSlot( flags ) {\n\n	_shake();\n' );
fs.writeFileSync( file, s );

if ( asserts ) execFileSync( 'sh', [ path.join( out, '3rs/build.sh' ) ], { stdio: 'inherit', env: { ...process.env, CARGO_PROFILE_RELEASE_DEBUG_ASSERTIONS: 'true', CARGO_PROFILE_RELEASE_OVERFLOW_CHECKS: 'true' } } );
console.log( `${out}: guard bytes${move ? ', moving memory' : ''}${asserts ? ', debug assertions' : ''}` );
