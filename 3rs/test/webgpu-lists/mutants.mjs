// Has run.mjs teeth? Each mutant is this tree with one thing broken in the walk and the sort for WebGPURenderer.
//   PATH=...cargo, binaryen... node 3rs/test/webgpu-lists/mutants.mjs [--only text | kernel]      Exit 1 if one survives. Works in a copy, under os.tmpdir().
// A mutant of the kernel is built (3rs/build.sh), hence the PATH; without a compiler those are reported as not run.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname( fileURLToPath( import.meta.url ) ), root = path.resolve( here, '../../..' );
const P = 'src/wasm/project.js', C = 'src/wasm/cull.js', X = 'src/wasm/cullkinds.js', L = 'src/renderers/common/RenderList.js', K = '3rs/kernel/src/cull.rs', S = 'src/wasm/slab.js';
const mutants = [
	// the glue
	[ 'transmission is not transparent', P, "if ( m.transparent !== true && transmissive === false ) {", 'if ( m.transparent !== true ) {' ],
	[ 'transmissionNode is forgotten', P, '|| !! ( tn && tn.isNode )', '' ],
	[ 'backdropNode is forgotten', P, 'if ( ! ( bn && bn.isNode ) ) return 0;', 'return 0;' ],
	[ 'forceSinglePass is forgotten', P, ' && m.forceSinglePass === false', '' ],
	[ 'any side is double', P, ' && m.side === DoubleSide', '' ],
	// clipping groups
	[ 'a clipping group off all the same', P, 'g.layers.test( this.mask ) && g.enabled ?', 'g.layers.test( this.mask ) ?' ],
	[ 'a clipping group in another layer', P, 'g.layers.test( this.mask ) && g.enabled ?', 'g.enabled ?' ],
	[ 'a clipping group knows no outer one', P, 'outer.getGroupContext( g )', 'this.base.getGroupContext( g )' ],
	[ 'a clipping group does not end', P, '		while ( end.length > 0 && end[ end.length - 1 ] <= k ) { end.pop(); pos.pop(); ctx.pop(); }', '' ],
	[ 'three walks on without the clipping groups', P, 'clips === null ? visit : clips.visit( k )', 'visit' ],
	[ 'three walks on in the innermost one', P, 'i < pos.length && pos[ i ] <= at', 'i < pos.length' ],
	[ "three's positions without their clipping group", P, '		if ( clips !== null ) context = clips.of( k );\n', '' ],
	// objects lent to the root, orders kept for the next array, the faces of a cube ( not here, no difference in these lists: an object listed twice, and below
	// another that is listed; the names of a kept order: its arrays are compared once more before it is used )
	[ 'whatever is lent is listed', S, 'if ( p === root ) return true;', 'return true;' ],
	[ 'a kept order hears of no change', S, 'if ( _kept === true && a[ kKept ] !== undefined ) dropKept( a );', '' ],
	[ 'a kept order hears of no array held', S, 'if ( r.c !== a[ kOrder ] && r.c.version === allOrders ) listKids', 'if ( false ) listKids' ],
	[ 'a kept order goes by the old array', S, 'r.c.kids.arr[ e ] = now;', '' ],
	[ 'hooks between shadow maps are not counted', P, ' || hooks !== _hooks', '' ],
	// bundles
	[ 'a bundle begun again does not count its occlusion test', P, 'list._lastOcclusionObject = null; pipeline', 'pipeline' ],
	[ 'a bundle is culled', P, 'cullInside( c, ord, k, end, groupOrder, list, R_NOCULL )', 'cullInside( c, ord, k, end, groupOrder, list, 0 )' ],
	[ "three's positions in a bundle are culled", P, 'runs0 = cullRuns;\n	let own = 0;\n	pipeline._bundleDepth ++;', 'runs0 = cullRuns;\n	let own = 0;', '} finally { pipeline._bundleDepth --; }', '} finally {}' ],
	[ 'a bundle has no group order', P, '		groupOrder = object.renderOrder;\n		if ( object.isClippingGroup', '		if ( object.isClippingGroup' ],
	[ 'LODs in a bundle are not updated', P, '		lod.update( camera );', '' ],
	[ 'LODs in a bundle are updated in the shadow pass', P, 'b.lods !== null && shadow === false', 'b.lods !== null' ],
	[ 'hidden LODs in a bundle are updated', P, 'if ( objs[ q ].visible === false || ', 'if ( ' ],
	[ 'a bundle is recorded after the user has changed it', P, 'if ( pending !== null ) { for ( const b of pending ) recordStock( b, camera, pipeline ); pending = null; }', '' ],
	[ 'a bundle is recorded every time', P, 'if ( renderer._bundleNeedsUpdate( object, renderBundleData ) === false ) return null;', '' ],
	// array cameras, compileAsync, LineLoops, transitions
	[ 'an array camera culls with its own frustum', P, '( array ? R_ARRAY : 0 )', '0' ],
	[ 'an array camera sees through its first alone', P, 'U32[ cullParams + 23 ] = n;', 'U32[ cullParams + 23 ] = Math.min( n, 1 );' ],
	[ 'sprites and arrays by its own frustum', K, 'frusta: if frusta.is_null() { &pr.planes } else { frusta },', 'frusta: &pr.planes,', 'nfrusta: if frusta.is_null() { 1 } else { pr.nfrusta as usize },', 'nfrusta: 1,' ],
	[ 'compiled lists are sorted', P, 'compile || ownSort', 'ownSort' ],
	[ 'a LineLoop says nothing', P, "error( 'Renderer: Objects of type THREE.LineLoop", "( () => {} )( 'Renderer: Objects of type THREE.LineLoop" ],
	[ 'the next level does not fade in', C, 'if ( lod.transition === true && i < l && levels[ i ].hysteresis > 0 ) {', 'if ( false ) {' ],
	[ 'hysteresis in a transition', C, 'if ( lod.transition === false && ( U8', 'if ( ( U8' ],
	[ 'the band is not bounded', C, 'Math.min( levels[ i ].hysteresis, 1 )', 'levels[ i ].hysteresis' ],
	[ 'a pipeline of the user is taken', P, 'pipeline[ kOwn ] !== true || ', '' ],
	[ 'a subclass is taken', P, 'pipeline[ kOwn ] !== true || Object.getPrototypeOf( pipeline ) !== StandardDrawingPipeline.prototype || ', '' ],
	[ 'a replaced hook is not noticed', P, 'if ( pipeline[ METHODS[ i ] ] !== _stock[ i ] ) return false;', '' ],
	[ 'LODs are updated in the shadow pass', P, 'shadow ? HOW_SHADOW : HOW', 'HOW' ],
	[ 'user code in a test goes unnoticed', P, 'return ownTest( o ) || ', 'return ' ],
	[ 'nor in bounds', P, 'return ownTest( o ) || ownBounds( o, o.geometry ) || ownBounds( o );', 'return ownTest( o );' ],
	[ 'nor in a bundle', P, 'if ( ownCode( ord.objs[ p ] ) ) return true;', '' ],
	[ 'LODs ahead are not taken back', P, 'if ( user ) { undoLods( k ); if', 'if ( user ) { if' ],
	[ 'writes in the walk go unnoticed', P, 'if ( user || cullWrites !== w0 || slab.crossings !== x0 || slab.U8[ cullAny ] !== a0 || userEpoch !== ep0 ) {', 'if ( false ) {' ],
	[ 'a subtree is walked twice', P, 'clips.visit( k ), sub === false );', 'clips.visit( k ), true );' ],
	[ 'accessors put in late', P, 'last = k;\n\t\tconst o = objs[ k ];\n\n\t\tif ( o.visible === false || o.layers', 'last = k;\n\t\tconst o = objs[ k ];\n\n\t\tif ( false || o.layers', '( lf & FL_SPRITE ) === 0 && ( o.geometry !== c.geos[ k ] || ', '( lf & FL_SPRITE ) === 0 && ( ' ],
	[ "three's items get no rows", P, 'for ( let i = b0; i < opaque.length && ok; i ++ ) ok = row( t, opaque[ i ], 0, k, false );', '' ],
	[ 'nor their double pass', P, 'if ( two ) slab.U8[ t.LF + t.n - 1 ] |= FL_TWO_PASS;', '' ],
	[ 'the double pass list stays unsorted', P, 'if ( twice.length > 1 ) {', 'if ( false ) {' ],
	[ 'sorted lists are not arranged', P, 'arrange( transparent, t.PERM + l0, l2, t );', '' ],
	[ 'items are marked', 'src/wasm/render.js', 'if ( mark === true ) item', 'item' ],
	[ 'z of the sphere of its own', C, 'if ( how !== null && sortObjects === true ) kindsGeometry( c.kinds, stamp );', '' , K, 'let own_z = c.common', 'let own_z = false && c.common' ],
	[ 'LODs below a bundle are updated', C, '( strict === true && whole( rec[ k ], run ) )', 'false' ],
	[ 'LineLoops are lines', C, ' || o.isLineLoop', '' ],
	[ 'clipping groups are groups', C, ' || o.isClippingGroup', '' ],
	[ 'bundles are groups', C, 'o.isBundleGroup === true || ', '' ],
	[ 'array materials by the rules of WebGL', X, 'how === null ? listOfWebGL : how.listOf', 'listOfWebGL' ],
	[ 'the occlusion count takes groups for objects', L, '		if ( object.occlusionTest === true && this._lastOcclusionObject !== object ) {\n\n			this.occlusionQueryCount ++;\n			this._lastOcclusionObject = object;\n\n		}\n\n		if ( transparent === true )', '		if ( object.occlusionTest === true ) this.occlusionQueryCount ++;\n\n		if ( transparent === true )' ],
	// the kernel
	[ 'material.id decides', K, 'let mid = if l != 0 || common {', 'let mid = if l != 0 {', 'let mut midasc = !common;', 'let mut midasc = true;' ],
	[ 'the variant decides', K, 'let variants = !common && ', 'let variants = ' ],
	[ 'reversed depth is forgotten', K, '*rw.z.add(n) = if reversed { -zv } else { zv };', '*rw.z.add(n) = zv;' ],
	[ 'a bundle by its layers', K, '(*o).cf2 & CF2_MESH == 0 || pr.flags & R_CLIP == 0', '((*o).cf2 & CF2_MESH == 0 && (*o).layers & cam_mask != 0) || pr.flags & R_CLIP == 0' ],
	[ 'a LineLoop is drawn', K, '} else if special_node {', '} else if false {' ],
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
