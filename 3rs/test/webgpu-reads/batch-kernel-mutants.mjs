// Mutants of 3rs/kernel/src/batch.rs, each built and run against batches.mjs with the draw oracle, and against batch-order.mjs where only that can see it.
//   PATH=<binaryen 133>/bin:$PATH node 3rs/test/webgpu-reads/batch-kernel-mutants.mjs [--match TEXT] [--texts]     Exit 1 if one survives. Works on a copy ( TMPDIR ), some 40 s for each.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
const here = import.meta.dirname, root = path.resolve( here, '../../..' ), args = process.argv.slice( 2 ), match = args.includes( '--match' ) ? args[ args.indexOf( '--match' ) + 1 ] : '';
// Not here: `id` and `serial` of an entry. Either holds when the other is gone, and a slot is given to another object only after a garbage collection, which no case can order.
const K = '3rs/kernel/src/batch.rs';
const mutants = [
	[ 'what was touched still holds', ' || e.touch != *(crate::col(p.column as usize, s as usize) as *const u32)', '' ],
	[ 'a material that has changed still holds', ' && m.stamp == e.stamp', '' ],
	[ 'a group that has changed still holds', ' && g.stamp == e.since', '', 'src/wasm/batch.js', '|| b.since !== g.stamp ) return 0;', ') return 0;' ], // ( two locks )
	[ 'one winding for all', ' && r.flags & K_CW == g.cw', '' ],
	[ 'values are not compared', '                compare(r);\n', '' ],
	[ 'a matrix in the application\'s hands is as it was', ' || crate::handed_out(r.slot as usize) & crate::record::X_W != 0', '' ],
	[ 'pages are not marked', '*(e.dirty as usize as *mut u8) = 1;', '' ],
	[ 'what was shown is not noted', 'r.shown = v.seen;', '' ],
	[ 'every other change has been noted', 'r.looks += (v.changed[0] | v.changed[1] | r.owed == 0) as u32;', 'r.looks = 9;' ],
	[ 'no other change has been noted', 'r.looks += (v.changed[0] | v.changed[1] | r.owed == 0) as u32;', '' ],
	[ 'a material that changed while the object moved has been noted', 'r.owed |= (c[0] | c[1] != 0) as u32;', '' ],
	[ 'what the kernel drew is not noted', '(*(e.material as usize as *mut Cell)).taken = p.drawn;', '' ],
	[ 'the places of a run are those of the row before', '*p.items.add(j) = next.1;', '*p.items.add(j) = if j > from { *p.items.add(j - 1) } else { next.1 };' ],
	[ 'every object may change places', 'e.free == 0 || ', '' ],
	[ 'an old sphere will do', ' || (*sphere).stamp != moved', '' ],
	[ 'nothing touches', 'x * x + y * y + z * z <= r * r * 1.00001', 'false' ],
	[ 'the camera does not matter to what was saved', 'for v in o.camera {\n        mix(v.to_bits());\n    }', '' ],
	[ 'movement does not matter to what was saved', '        mix(moved);\n', '' ],
	[ 'mixed clusters are of their first group', 'if *c == NONE || *c == g { g } else { MIXED }', 'if *c == NONE { g } else { *c }' ],
	[ 'large ones are not compared', 'for &i in &big[..bigs] {', 'for &i in &big[..0] {' ],
	[ 'only the own cell is searched', 'for dx in -1..=1 {', 'for dx in 0..=0 {' ],
	[ 'the depth buffer is exact', ' + o.square * d * d + o.flat', '' ],
].filter( m => m[ 0 ].includes( match ) );
const source = fs.readFileSync( path.join( root, K ), 'utf8' ), lost = mutants.filter( m => source.split( m[ 1 ] ).length !== 2 );
for ( const m of lost ) console.log( 'NO SUCH TEXT, or more than one', m[ 0 ] );
if ( lost.length > 0 || args.includes( '--texts' ) ) process.exit( lost.length > 0 ? 1 : 0 );

const tmp = fs.mkdtempSync( path.join( os.tmpdir(), '3rs-batch-mutants-' ) );
for ( const k of [ 'src', 'package.json', '3rs/kernel' ] ) fs.cpSync( path.join( root, k ), path.join( tmp, k ), { recursive: true } );
const script = fs.readFileSync( path.join( root, '3rs/build.sh' ), 'utf8' ).split( '\n' ).filter( l => ! /^module /.test( l ) || /^module webgpu /.test( l ) ).join( '\n' );
fs.writeFileSync( path.join( tmp, '3rs/build.sh' ), script );
const build = () => { const r = spawnSync( 'sh', [ path.join( tmp, '3rs/build.sh' ) ], { encoding: 'utf8' } ); return r.status === 0 ? null : r.stderr.slice( - 600 ); };
const run = ( file, ...how ) => { const r = spawnSync( process.execPath, [ path.join( here, file ), '--tree', tmp, ...how ], { encoding: 'utf8' } ), ran = /^\d+ (cases|programs), .*\d+ bad/m.test( r.stdout ); return { bad: r.status !== 0 && ran, ran, by: [ ...r.stdout.matchAll( /^(\w+) DIFFERENT/gm ) ].slice( 0, 5 ).map( m => m[ 1 ] ).join( ' ' ), text: r.stderr.slice( 0, 200 ) }; };
const all = [ [ 'run.mjs', '--draws', '--pool', '--batches', '--random', '40' ], [ 'run.mjs', '--draws', '--pool', '--batches', '--random', '40', '--seed', '100', '--order', 'free' ], [ 'batch-order.mjs', '--random', '120' ] ];

let alive = 0;
const first = build() ?? all.map( how => run( ...how ) ).filter( r => r.bad || ! r.ran ).map( r => r.by + r.text ).join();
console.log( 'unchanged:', first === '' ? 'passes' : 'FAILS, no mutant was tried: ' + first );
if ( first === '' ) for ( const [ name, was, now, file, a, b ] of mutants ) {

	const at = path.join( tmp, file ?? 'package.json' ), other = fs.readFileSync( at, 'utf8' );
	if ( file ) { if ( ! other.includes( a ) ) throw new Error( 'no such text: ' + a ); fs.writeFileSync( at, other.replace( a, () => b ) ); }
	fs.writeFileSync( path.join( tmp, K ), source.replace( was, () => now ) );
	const error = build(); let r = null;
	if ( error === null ) for ( const how of all ) { r = { ...run( ...how ), how: how[ 0 ] }; if ( r.bad || ! r.ran ) break; }
	fs.writeFileSync( at, other );
	if ( r === null || ! r.bad ) alive ++;
	console.log( error !== null ? 'NOT BUILT ' + error : ! r.ran ? 'NO RESULT' : r.bad ? 'killed' : 'ALIVE ', name, '|', r?.bad ? r.by || r.how : r?.text ?? '' );

}
fs.rmSync( tmp, { recursive: true } );
console.log( `${ mutants.length - alive } of ${ mutants.length } killed` );
process.exit( first !== '' || alive ? 1 : 0 );
