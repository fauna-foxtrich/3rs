// Is the kinds differential (3rs/bench/cull/diff-kinds.mjs) sensitive? Each mutation breaks one rule of
// src/wasm/cullkinds.js, cull.js or cull.rs in a copy of this tree; the differential must then report a difference
// (or, for a mutant it misses, the grow test). The kernel's mutants need wasm-opt 133 on the PATH.
//   node 3rs/test/cull/mutate-kinds.mjs [--only <part of a name>]     env: OUT (a scratch directory), TRUNK, PORT
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';

const top = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '../../..' );
const out = process.env.OUT || fs.mkdtempSync( path.join( os.tmpdir(), '3rs-mutate-' ) );
const K = 'src/wasm/cullkinds.js', C = 'src/wasm/cull.js', R = '3rs/kernel/src/cull.rs';

const M = [
	[ 'materialVariant not in the opaque sort', R, 'l == 0 && !by_mid && vmask != 0', 'false && vmask != 0' ],
	[ 'objects.update once per geometry for skinned / instanced too', R, 'if fl & X_EACH != 0 {', 'if false {' ],
	[ 'a null sphere of the object taken as known', R, 'ok = fl & X_SPHERE != 0; //', 'ok = true; //' ],
	[ 'a hand-written world matrix not left to stock', R, 'fl & X_OK != 0 && cf & CF_STALE == 0', 'fl & X_OK != 0' ],
	[ 'frustumCulled = false ignored', R, 'let culled = cf & CF_FRUSTUM != 0;\n    let fl', 'let culled = true;\n    let fl' ],
	[ 'groups of one object in reverse', R, 'c.groups.add(pair.at as usize + j)', 'c.groups.add(pair.at as usize + (m - 1 - j))' ],
	[ 'a NaN key does not stop the kernel sort', R, 'if zv != zv || ro != ro || go != go {\n        if m > 0', 'if false {\n        if m > 0' ],
	[ 'material.id of items stock built not in the sort', R, '*em.add(e)\n            };', '0\n            };' ],
	[ 'no objects.update when no material is visible', R, 'if up != 0 {\n            row(', 'if false {\n            row(' ],
	[ 'reversed depth: z not negated', R, 'let z = if c.reversed { -zv } else { zv };\n    let kind', 'let z = zv;\n    let kind' ],
	[ 'room checked for one group only', R, 'if n + m.max(1) > c.cap {', 'if n + 1 > c.cap {' ],
	[ 'upload callbacks not treated as user code (fill)', C, 'if ( user || writes !== w0 || slab.crossings !== x0 || U8[ bANY ] !== a0 || userEpoch !== ep0 )', 'if ( user || writes !== w0 || slab.crossings !== x0 || U8[ bANY ] !== a0 )', 2 ],
	[ 'a Sprite class with its own intersectsFrustum taken', C, "o.intersectsFrustum[ kStock ] === true && hasOwn.call( o, 'intersectsFrustum' ) === false && plain( o, 'center' )", "plain( o, 'center' )" ],
	[ 'a replaced matrixWorld (seen later) keeps its record', C, 'U8[ c.rec[ k ] + R_CF2 ] &= ~ CF2_REC;', '' ],
	[ 'custom sort functions not called', C, 'sortObjects === true && customSort === false', 'sortObjects === true', 2 ],
	[ 'a NaN key among stock-built items does not stop the kernel sort', C, 'if ( it.z !== it.z || it.renderOrder !== it.renderOrder || it.groupOrder !== it.groupOrder || id >>> 0 !== id ) return false;', '' ],
	[ 'LOD: hysteresis ignored', C, 'levelDistance -= levelDistance * level.hysteresis;', ';' ],
	[ 'LOD: camera.zoom ignored', C, '+ dz * dz ) / camera.zoom', '+ dz * dz )' ],
	[ 'LOD: a visible that is not a boolean taken for one', C, 'if ( ( U8[ recs[ at + i ] + R_CF2 ] & CF2_ODDVIS ) !== 0 ) own = false;', '' ],
	[ 'LOD: one object given as two levels', C, 'if ( q !== i && levels[ q ].object === o ) own = false;', ';' ],
	[ 'LOD: updated below something invisible', C, 'if ( ( U8[ rec[ k ] + R_CF ] & CF_VISIBLE ) === 0 ) continue next;', '' ],
	[ 'LOD: getCurrentLevel() not kept', C, 'if ( lod._currentLevel !== i - 1 ) { _lodLog.push( lodPos[ j ], lod, lod._currentLevel, true ); lod._currentLevel = i - 1; }', '' ],
	[ 'LOD: position from the slab though user code holds the matrix', C, 'l <= LOD_LEVELS && ( U8[ f + 1 ] & HANDED_WORLD ) === 0 && lod.transition', 'l <= LOD_LEVELS && lod.transition' ],
	[ 'LOD: more levels than the cache has', C, '&& l <= LOD_LEVELS', '' ],
	[ 'Sprite radius without its center', K, '0.7071067811865476 + Math.sqrt( dx * dx + dy * dy )', '0.7071067811865476' ],
	[ 'Sprite material as first seen', K, 'if ( m !== mats[ j ] ) {', 'if ( mats[ j ] === null ) {' ],
	[ 'Sprite material visibility ignored', K, 'if ( m.visible ) { n = 1; list |= listOf( m ); }\n\t\t\t\titems = slots[ j ];\n\t\t\t\tfl |= X_OK | X_SPHERE;', '{ n = 1; list |= listOf( m ); }\n\t\t\t\titems = slots[ j ];\n\t\t\t\tfl |= X_OK | X_SPHERE;' ],
	[ 'a group\'s material slot kept though its material changed', K, 'if ( cm[ k ] !== m ) {', 'if ( cs[ k ] === undefined ) {' ],
	[ 'groups read once, not at every render', K, 'if ( x.pgeom.length > 0 && syncGroups', 'if ( x.pgeom.length > 0 && x.done !== x.pgeom[ 0 ] && ( x.done = x.pgeom[ 0 ] ) && syncGroups' ],
	[ 'invisible materials of an array make items', K, 'if ( m && m.visible ) {', 'if ( m ) {' ],
	[ 'transmission ignored in the list choice', K, 'return m.transmission > 0.0 ? 1 : ( m.transparent', 'return ( m.transparent' ],
	[ 'object sphere: the geometry\'s used instead', K, '( own ? X_OWN : 0 )', '0' ],
	[ 'materialVariant 0 for all', K, 'x.vari.push( inst + skin )', 'x.vari.push( 0 )' ],
	[ 'an in-place change of the sphere missed', K, 'const s = objs[ j ].boundingSphere;', 'const s = objs[ j ].boundingSphere === null ? null : ( x.first = x.first || new Map(), x.first.has( objs[ j ].boundingSphere ) || x.first.set( objs[ j ].boundingSphere, objs[ j ].boundingSphere.clone() ), x.first.get( objs[ j ].boundingSphere ) );' ]
];

// Equivalent mutants: no scene can tell them apart, for the reason given; kept to be listed, not run. (Sorted 2026-12-24.)
const EQUIVALENT = [
	[ [ 'a user Skeleton.update not treated as user code', C, 'if ( ownSkeleton( o ) ) user = true;', 'if ( ownSkeleton( o ) ) user = false;' ], 'a Skeleton.update of the user\'s is user code before fill sees it: WebGLObjects.update calls userCode() first ( skeleton.update[ kStock ] !== true ), and userEpoch !== ep0 voids the rest' ],
	[ [ 'the same, of an object stock code decides', C, 'const user = bounds || ownSkeleton( o );', 'const user = bounds;' ], 'the same: projectStock\'s objects.update goes through WebGLObjects.update, which signals userCode() before the user\'s update; userEpoch !== ep0 follows' ],
	[ [ 'LOD: an update of the user\'s not called', C, 'lod.update[ kStock ] === true && ', '' ], 'a LOD with an update() of the user\'s sends the whole scene to stock before updateLods runs ( userLod in cullTaken ): the check in updateLods is never reached with one' ],
	[ [ 'LOD: a user update called again after user code', C, '( _lodDone === null || _lodDone.has( object ) === false )', 'true' ], 'a LOD in _lodDone had three\'s own update(): user updates go to stock ( userLod ), and three\'s update is idempotent ( its result is its own fixed point, transitions included: _transitionProgress is a function of the distance )' ]
];

const at = process.argv.indexOf( '--only' ), only = at < 0 ? null : process.argv[ at + 1 ].split( ',' ); // parts of names
const sh = ( cmd, env = {} ) => spawnSync( 'sh', [ '-c', cmd ], { encoding: 'utf8', maxBuffer: 1 << 28, env: { ...process.env, ...env } } );
sh( `mkdir -p '${ out }/3rs' && cp -r '${ top }/src' '${ out }/' && cp -r '${ top }/3rs/kernel' '${ top }/3rs/build.sh' '${ out }/3rs/' && cp '${ top }/package.json' '${ out }/'` );
let missed = 0;

// one block of scenes; a mutant that survives the first meets two more (some rules need a rare meeting of events)
const test = ( block = 0 ) => {

	const r = sh( `node '${ top }/3rs/bench/cull/diff-kinds.mjs' 4 --quiet --seed ${ Number( process.env.SEED || 9000 ) + 1000 * block }`, { TREE: out } );
	return { fail: r.status !== 0 && /^FAIL /m.test( r.stdout ), crash: r.status !== 0 && /^FAIL /m.test( r.stdout ) === false, first: ( r.stdout.match( /^FAIL .*$/m ) || [ '' ] )[ 0 ].slice( 0, 260 ), text: r.stdout.slice( - 300 ) + r.stderr.slice( - 300 ) };

};

const base = test();
if ( base.fail || base.crash ) { console.log( 'the unmutated tree fails', base ); process.exit( 1 ); }

for ( const [ name, file, from, to, places = 1 ] of M ) {

	if ( only !== null && ! only.some( o => name.includes( o ) ) ) continue;
	const p = path.join( out, file ), text = fs.readFileSync( path.join( top, file ), 'utf8' ), parts = text.split( from );
	if ( parts.length !== places + 1 ) { console.log( `DID NOT APPLY (${ parts.length - 1 } places)  ${ name }` ); missed ++; continue; }
	fs.writeFileSync( p, parts.join( to ) );
	const rust = file === R;

	if ( rust ) {

		const b = sh( `cd '${ out }' && sed '/^module anim/,$d' 3rs/build.sh > 3rs/build-core.sh && sh 3rs/build-core.sh` );
		if ( b.status !== 0 ) { console.log( 'DID NOT BUILD  ' + name + '\n' + b.stderr.slice( - 800 ) ); missed ++; fs.writeFileSync( p, text ); continue; }

	}

	let r = test();
	for ( let b = 1; b < 3 && ! r.fail && ! r.crash; b ++ ) r = test( b );
	if ( ! r.fail && ! r.crash ) { // the grow test's fixed scenes (3rs/test/grow): a sprite's material swapped, a LOD level's visible that is not a boolean
		const g = sh( `node '${ top }/3rs/test/grow/run.mjs'`, { TREE: out } );
		if ( g.status !== 0 ) r = { fail: true, first: 'grow: ' + g.stdout.split( '\n' ).filter( l => /^grow .*(different|TOO FEW)/.test( l ) && ! / 0 different, [0-9]+ crossings into cull \(floor [0-9]+\)$/.test( l ) ).join( '; ' ) };
	}
	if ( ! r.fail ) missed ++;
	console.log( ( r.fail ? 'caught  ' : r.crash ? 'CRASHED ' : 'MISSED  ' ) + name + ( r.fail ? '\n          ' + r.first : r.crash ? r.text : '' ) );
	fs.writeFileSync( p, text );
	if ( rust ) for ( const f of [ 'kernel.wasm', 'kernel.wasm.js', 'kernel.wasm.url.js' ] ) fs.copyFileSync( path.join( top, 'src/wasm', f ), path.join( out, 'src/wasm', f ) );

}

for ( const [ [ name ], why ] of EQUIVALENT ) if ( only === null || only.some( o => name.includes( o ) ) ) console.log( `equivalent  ${ name }: ${ why }` );
if ( ! process.env.OUT ) fs.rmSync( out, { recursive: true } );
console.log( `${ missed } not caught` );
process.exit( missed ? 1 : 0 );
