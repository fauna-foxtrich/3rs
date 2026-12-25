// Mutation check for material arrays in the submit organ and the shadow walk (cull.rs special, cullkinds.js, plan.rs, submit.js, shadow.js contGroups):
// each mutant drops one rule, and scenes-arrays.js (both modes of run.mjs, against pristine stock) must come out DIFFERENT, or below its counters.
// Files are patched in place and restored in `finally`; a kernel mutant rebuilds the kernel (3rs/build.sh).
//   node 3rs/test/render/submit/mutants-arrays.mjs [part of a name]       env: PORT (default 8569), STOCK_TREE (as run.mjs)
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { control, judge, verdict } from './verdict.mjs';

const here = import.meta.dirname, tree = path.resolve( here, '../../../..' );
const file = f => path.join( tree, f );
const S = file( 'src/wasm/submit.js' ), R = file( 'src/wasm/render.js' ), K = file( 'src/wasm/cullkinds.js' ), C = file( 'src/wasm/cull.js' ), W = file( 'src/wasm/shadow.js' );
const PLAN = file( '3rs/kernel/src/submit/plan.rs' ), CULL = file( '3rs/kernel/src/cull.rs' ), SHADOW = file( '3rs/kernel/src/shadow.rs' );
const MUTANTS = [
	[ 'the group not in the draw range', PLAN, 'if let Some((gs, gc)) = group {', 'if let (Some((gs, gc)), false) = (group, true) {' ],
	[ 'the start of the group not in it', PLAN, 'start = js_max(start, gs as f64);', '' ],
	[ 'a range that is not whole taken', PLAN, 'if gs >= GROUP_ODD || gc == GROUP_ODD {', 'if false {' ],
	[ 'an open group taken as a number', PLAN, 'if gc == GROUP_END { f64::INFINITY }', 'if gc == GROUP_END { 0.0 }' ],
	[ 'a group draws the range before it', PLAN, 'if grouped || state & PS_GROUP != 0 {', 'if false {' ],
	[ 'the draw after a group takes its range', PLAN, 'if grouped || state & PS_GROUP != 0 {', 'if grouped {' ],
	// (not a mutant: GEO given to the groups of skinned and other special meshes. The plan looks at the kind too)
	[ 'arrays not planned', CULL, 'if grouped && (*o).kind == K_FAST { g as u32 }', 'if false { g as u32 }' ],
	[ 'ranges not read again', S, 'if ( group !== null && gs !== 0 ) {', 'if ( false ) {' ],
	[ 'after user code: the group forgotten', S, 'if ( group !== null ) { start = Math.max( start, group.start * f );', 'if ( false ) { start = Math.max( start, group.start * f );' ],
	// (not a mutant: Infinity as a number that is not whole. Three draws the group then: slower, not different)
	[ 'a fraction whole', R, 'Math.floor( x ) === x ? x', 'true ? x' ],
	[ 'negative whole', R, '( x >= 0 && x < 0xfffffffe', '( x < 0xfffffffe' ],
	// (the new columns not kept when a table grows: drawitems.mjs has that, 3rs/test/render)
	[ 'no facts of the materials in arrays', C, 'if ( c.kinds.ng > 0 ) kindsFacts( c.kinds, stamp );', '' ],
	[ 'the facts of another material', K, 'const f = materialFlags( x.gmats[ i ] );', 'const f = materialFlags( x.gmats[ 0 ] );' ],
	// the shadow walk
	[ 'shadow: arrays not flagged', SHADOW, 'if g != 0 && kind == K_FAST', 'if g != 0 && o.mat != 0 && kind == K_FAST' ],
	[ 'shadow: another depth material not seen', W, 'if ( epoch !== mvEpoch || d !== rDm || d.side !== rSide ||', 'if ( epoch !== mvEpoch || d.side !== rSide ||' ],
	[ 'shadow: another side not seen', W, 'if ( epoch !== mvEpoch || d !== rDm || d.side !== rSide ||', 'if ( epoch !== mvEpoch || d !== rDm ||' ],
	[ 'shadow: wireframe not seen', W, 'd.version !== rVer || d.wireframe !== false || d.clippingPlanes !== rCP || d.clipShadows !== rCS || d.clipIntersection !== rCI ) return', 'd.version !== rVer || d.clippingPlanes !== rCP || d.clipShadows !== rCS || d.clipIntersection !== rCI ) return' ],
	[ 'shadow: user code in getDepthMaterial not seen', W, 'if ( epoch !== mvEpoch || d !== rDm || d.side', 'if ( d !== rDm || d.side' ],
	[ 'shadow: the caches not current for user code', W, ' beforeUserCode( flush );', '' ],
	[ 'shadow: a group that draws nothing taken', W, 'if ( count < 0 || count === Infinity || ( drawn', 'if ( ( drawn' ],
	[ 'shadow: a matrix with a NaN uploaded once a mesh (contGroups)', W, ' || ( drawn === 1 && hasNaN( b ) )', '' ],
	[ 'shadow: the same (the walk)', W, ' && hasNaN( b ) === false;', ';' ],
	[ 'shadow: the matrix not uploaded', W, 'if ( j < 16 ) { for ( let i = 0; i < 16; i ++ ) T16[ i ] = F[ b + i ]; gl.uniformMatrix4fv( rCtx.loc, false, T16 ); }', '' ],
	[ 'shadow: the world matrix not uploaded', W, 'if ( j < 34 ) {', 'if ( false ) {' ],
	[ 'shadow: the front face not set', W, 'if ( cw !== rCw ) {', 'if ( false ) {' ],
	[ 'shadow: the geometry not bound', W, 'if ( geometry !== rGeo ) {', 'if ( false ) {' ],
	[ 'shadow: user code in setup not seen', W, 'if ( epoch !== mvEpoch ) { // an upload callback in setup', 'if ( false ) {' ],
	[ 'shadow: a group drawn twice after a hand-over', W, 'return handOver( g + 1, n, groups', 'return handOver( g, n, groups' ],
	[ 'shadow: the mesh begun again after a hand-over', W, 'for ( let g = from >= 0 ? from : 0; g < gl; g ++ ) {', 'for ( let g = 0; g < gl; g ++ ) {' ],
	[ 'shadow: getDepthMaterial asked twice', W, 'groups, geometry, material, d );\n\t\t\trSrc = m;', 'groups, geometry, material, null );\n\t\t\trSrc = m;' ],
	[ 'shadow: the hooks looked at again after a hand-over', W, 'if ( from < 0 && ( object.onBeforeShadow', 'if ( ( object.onBeforeShadow' ],
	[ 'shadow: no run after an array', W, 'if ( gd !== null && ( lf & FL_SFAST ) !== 0 && epoch', 'if ( false && epoch' ],
	[ 'shadow: a run after a custom depth material', W, '=== undefined ) startRun( gd,', '!== null ) startRun( gd,' ]
];

const run = mode => spawnSync( process.execPath, [ path.join( here, 'run.mjs' ), '--only', 'arrays:600,arrays:300,arrays:40,shadowgroupedge:300,shadownested:400', ...mode ], { env: { ...process.env, PORT: process.env.PORT || '8569' }, encoding: 'utf8', timeout: 300000 } );
const scenes = () => { const r = run( [] ); return verdict( r ).pass ? run( [ '--nodecline' ] ) : r; };
const built = [ ...fs.readdirSync( file( 'src/wasm' ) ).filter( f => /\.wasm/.test( f ) ).map( f => file( 'src/wasm/' + f ) ), file( 'examples/jsm/wasm/parse.wasm.js' ) ];
const orig = new Map( [ ...new Set( MUTANTS.map( m => m[ 1 ] ) ), ...built ].map( f => [ f, fs.readFileSync( f ) ] ) );
const restore = () => { for ( const [ f, s ] of orig ) fs.writeFileSync( f, s ); };
let ok = true;
try {

	control( scenes() );
	for ( const [ name, f, from, to ] of MUTANTS ) {

		if ( process.argv[ 2 ] !== undefined && name.includes( process.argv[ 2 ] ) === false ) continue;
		const src = orig.get( f ).toString();
		if ( src.split( from ).length !== 2 ) { console.log( `${ name }: the text to mutate is not there once` ); ok = false; continue; }
		fs.writeFileSync( f, src.replace( from, () => to ) );
		if ( f.endsWith( '.rs' ) && spawnSync( 'bash', [ file( '3rs/build.sh' ) ], { encoding: 'utf8' } ).status !== 0 ) { console.log( `${ name }: does not build` ); ok = false; restore(); continue; }
		const r = scenes();
		restore();
		if ( judge( name, r ) === false ) ok = false;

	}

} finally { restore(); }

console.log( ok ? 'ALL KILLED' : 'NOT ALL KILLED' );
process.exit( ok ? 0 : 1 );
