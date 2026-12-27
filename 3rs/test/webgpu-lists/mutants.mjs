// Has run.mjs teeth? Each mutant is this tree with one thing broken in the walk and the sort for WebGPURenderer.
//   PATH=...cargo, binaryen... node 3rs/test/webgpu-lists/mutants.mjs [--only text | kernel]      Exit 1 if one survives. Works in a copy, under os.tmpdir().
// A mutant of the kernel is built (3rs/build.sh), hence the PATH; without a compiler those are reported as not run.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname( fileURLToPath( import.meta.url ) ), root = path.resolve( here, '../../..' );
const P = 'src/wasm/project.js', C = 'src/wasm/cull.js', X = 'src/wasm/cullkinds.js', L = 'src/renderers/common/RenderList.js', K = '3rs/kernel/src/cull.rs';
const mutants = [
	// the glue
	[ 'transmission is not transparent', P, "if ( m.transparent !== true && transmissive === false ) {", 'if ( m.transparent !== true ) {' ],
	[ 'transmissionNode is forgotten', P, '|| !! ( tn && tn.isNode )', '' ],
	[ 'backdropNode is forgotten', P, 'if ( ! ( bn && bn.isNode ) ) return 0;', 'return 0;' ],
	[ 'forceSinglePass is forgotten', P, ' && m.forceSinglePass === false', '' ],
	[ 'any side is double', P, ' && m.side === DoubleSide', '' ],
	[ 'array cameras are taken', P, 'camera.isArrayCamera || ', '' ],
	[ 'a pipeline of the user is taken', P, 'pipeline[ kOwn ] !== true || ', '' ],
	[ 'a subclass is taken', P, 'pipeline[ kOwn ] !== true || Object.getPrototypeOf( pipeline ) !== StandardDrawingPipeline.prototype || ', '' ],
	[ 'a replaced hook is not noticed', P, 'if ( pipeline[ METHODS[ i ] ] !== _stock[ i ] ) return false;', '' ],
	[ 'LODs are updated in the shadow pass', P, 'shadow ? HOW_SHADOW : HOW', 'HOW' ],
	[ 'user code in a test goes unnoticed', P, 'return ownTest( o ) || ownBoundsOf( o.geometry )', 'return ownBoundsOf( o.geometry )' ],
	[ 'nor in bounds', P, "return ownTest( o ) || ownBoundsOf( o.geometry ) || ( o.boundingSphere !== undefined && ownBoundsOf( o ) );", 'return ownTest( o );' ],
	[ 'nor below a clipping group', P, 'if ( ownCode( ord.objs[ p ] ) ) return true;', '' ],
	[ 'LODs ahead are not taken back', P, 'if ( user ) undoLods( k );', '' ],
	[ 'writes in the walk go unnoticed', P, 'if ( user || cullWrites !== w0 || slab.crossings !== x0 || slab.U8[ cullAny ] !== a0 || userEpoch !== ep0 ) {', 'if ( false ) {' ],
	[ 'a subtree is walked twice', P, 'visit, sub === false );', 'visit, true );' ],
	[ 'accessors put in late', P, 'o.visible === false || o.layers', 'false || o.layers', "o.geometry !== c.geos[ k ] || ", '' ],
	[ "three's items get no rows", P, 'for ( let i = b0; i < opaque.length && ok; i ++ ) ok = row( t, opaque[ i ], 0, k, false );', '' ],
	[ 'nor their double pass', P, 'if ( two ) slab.U8[ t.LF + t.n - 1 ] |= FL_TWO_PASS;', '' ],
	[ 'the double pass list stays unsorted', P, 'if ( twice.length > 1 ) {', 'if ( false ) {' ],
	[ 'sorted lists are not arranged', P, 'arrange( transparent, t.PERM + l0, l2, t );', '' ],
	[ 'items are marked', 'src/wasm/render.js', '		side[ r ] = item;\n', '		side[ r ] = item; item[ kRow ] = r;\n' ],
	[ 'z of the sphere of its own', C, 'if ( how !== null && sortObjects === true ) kindsGeometry( c.kinds, stamp );', '' , K, 'let own_z = c.common', 'let own_z = false && c.common' ],
	[ 'LODs below a bundle are updated', C, '( strict === true && ( U8[ rec[ k ] + R_CF2 ] & CF2_SUB ) !== 0 )', 'false' ],
	[ 'transitions are done here', C, '&& lod.transition === false;', ';' ],
	[ 'LineLoops are lines', C, ' || o.isLineLoop', '' ],
	[ 'clipping groups are groups', C, ' || o.isClippingGroup', '' ],
	[ 'bundles are groups', C, 'o.isBundleGroup === true || ', '' ],
	[ 'array materials by the rules of WebGL', X, 'how === null ? listOfWebGL : how.listOf', 'listOfWebGL' ],
	[ 'the occlusion count takes groups for objects', L, '		if ( object.occlusionTest === true && this._lastOcclusionObject !== object ) {\n\n			this.occlusionQueryCount ++;\n			this._lastOcclusionObject = object;\n\n		}\n\n		if ( transparent === true )', '		if ( object.occlusionTest === true ) this.occlusionQueryCount ++;\n\n		if ( transparent === true )' ],
	// the kernel
	[ 'material.id decides', K, 'let mid = if l != 0 || common {', 'let mid = if l != 0 {', 'let mut midasc = !common;', 'let mut midasc = true;' ],
	[ 'the variant decides', K, 'let variants = !common && ', 'let variants = ' ],
	[ 'reversed depth is forgotten', K, '*rw.z.add(n) = if reversed { -zv } else { zv };', '*rw.z.add(n) = zv;' ],
	[ 'a bundle by its layers', K, 'if common && (*o).cf2 & CF2_SUB != 0 {', 'if common && (*o).cf2 & CF2_SUB != 0 && (*o).layers & cam_mask != 0 {' ],
	[ 'the kernel walks into a subtree of three', K, 'k = *ent.add(1) as usize;\n            continue;\n        }\n        let kind', 'k += 1;\n            continue;\n        }\n        let kind' ],
];

const only = process.argv.includes( '--only' ) ? process.argv[ process.argv.indexOf( '--only' ) + 1 ] : null;
const tmp = fs.mkdtempSync( path.join( os.tmpdir(), '3rs-webgpu-lists-' ) );
for ( const d of [ 'src', 'package.json', '3rs/build.sh', '3rs/kernel', 'examples/jsm/wasm' ] ) fs.cpSync( path.join( root, d ), path.join( tmp, d ), { recursive: true, preserveTimestamps: true } );
const build = () => spawnSync( 'sh', [ path.join( tmp, '3rs/build.sh' ) ], { encoding: 'utf8' } ).status === 0;
const run = () => { const r = spawnSync( process.execPath, [ path.join( here, 'run.mjs' ), '--tree', tmp, '--random', '40' ], { encoding: 'utf8' } ); return { ...r, ran: /^[1-9]\d* cases, .* bad/m.test( r.stdout ) }; };
let alive = 0, n = 0;
const r0 = run();
console.log( `unchanged: ${r0.status === 0 && r0.ran ? 'passes' : 'FAILS, no mutant was tried ' + r0.stdout.slice( - 300 ) + r0.stderr.slice( 0, 300 )}` );

if ( r0.status === 0 && r0.ran ) for ( const [ name, first, ...rest ] of mutants ) {

	if ( only && ! name.includes( only ) && ! ( only === 'kernel' && [ first, ...rest ].includes( K ) ) ) continue;
	n ++;
	const edits = []; let file = first, missing = false;
	for ( let i = 0; i < rest.length; ) { if ( /\.(js|rs)$/.test( rest[ i ] ) ) { file = rest[ i ++ ]; continue; } edits.push( [ file, rest[ i ], rest[ i + 1 ] ] ); i += 2; }
	const was = new Map();
	for ( const [ f, a, b ] of edits ) { if ( a === b ) continue; const at = path.join( tmp, f ), s = fs.readFileSync( at, 'utf8' ); if ( ! was.has( at ) ) was.set( at, s ); if ( ! s.includes( a ) ) missing = true; fs.writeFileSync( at, s.replace( a, () => b ) ); }
	const kernel = edits.some( e => e[ 0 ] === K ), built = missing || kernel === false || build(), r = missing || ! built ? null : run();
	for ( const [ at, s ] of was ) fs.writeFileSync( at, s );
	if ( kernel ) for ( const f of fs.readdirSync( path.join( root, 'src/wasm' ) ).filter( f => /wasm/.test( f ) ) ) fs.copyFileSync( path.join( root, 'src/wasm', f ), path.join( tmp, 'src/wasm', f ) );
	const by = r === null ? [] : [ ...r.stdout.matchAll( /^(\w+)(?: DIFFERENT|: )/gm ) ].map( m => m[ 1 ] ), dead = r !== null && r.status !== 0 && ( r.ran || r.stderr !== '' ) && by.length > 0;
	if ( ! dead ) alive ++;
	console.log( missing ? 'NO SUCH TEXT' : ! built ? 'NOT BUILT' : dead ? 'killed' : r.ran ? 'ALIVE ' : 'NO RESULT', name, '|', by.slice( 0, 5 ).join( ' ' ), by.length > 5 ? `and ${by.length - 5} more` : '', r !== null && ! r.ran ? r.stderr.slice( 0, 300 ) : '' );

}

fs.rmSync( tmp, { recursive: true } );
console.log( `${n - alive} of ${n} killed` );
process.exit( alive || n === 0 ? 1 : 0 );
