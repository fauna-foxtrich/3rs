// Fixed cases for direct edits of children and parent, objects held in a deep reactive Proxy (as Vue does), a lost and
// restored WebGL context, and (--high N) a slab whose blocks lie above 2 GiB: this tree against pristine stock three, in one Node
// process over the fake WebGL of ../first-touch. The random programs are 3rs/test/first-touch/run.mjs --kids.
//   node 3rs/test/children/run.mjs [--tree DIR] [--only TEXT] [--high MIB] [--verbose]
// Pristine stock three (3rs/stock.mjs) is taken as in first-touch/run.mjs, or from STOCK_TREE. --high 2304 takes about 2.5 GB of memory.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { makeGL } from '../first-touch/gl.mjs';
import { STOCK_REF, STOCK_REVISION } from '../../stock.mjs'; // the stock release compared against (3rs/UPSTREAM.md)

const here = path.dirname( fileURLToPath( import.meta.url ) ), tree = path.resolve( here, '../../..' ), args = process.argv.slice( 2 );
const opt = ( k, d ) => { const i = args.indexOf( '--' + k ); return i < 0 ? d : args[ i + 1 ]; }, verbose = args.includes( '--verbose' );
const subject = path.resolve( opt( 'tree', tree ) ), only = opt( 'only', '' ), high = Number( opt( 'high', 0 ) );

function pristine() {

	if ( process.env.STOCK_TREE ) return process.env.STOCK_TREE;
	const dir = path.join( os.tmpdir(), '3rs-pristine-' + STOCK_REF + '-' + os.userInfo().uid );
	if ( fs.existsSync( path.join( dir, 'src/Three.js' ) ) ) return dir;
	const tmp = fs.mkdtempSync( dir + '-' );
	fs.writeFileSync( path.join( tmp, 'a.tar' ), execFileSync( 'git', [ '-C', tree, 'archive', STOCK_REF, 'src', 'package.json' ], { maxBuffer: 1 << 30 } ) );
	execFileSync( 'tar', [ 'xf', 'a.tar' ], { cwd: tmp } );
	try { fs.renameSync( tmp, dir ); } catch ( e ) { fs.rmSync( tmp, { recursive: true } ); if ( ! fs.existsSync( path.join( dir, 'src/Three.js' ) ) ) throw e; }
	return dir;

}

globalThis.__3RS = process.env.SHIPPED ? { smallScenes: true } : { alwaysWasm: true }; // played again at the end with SHIPPED=1: sizes as in a release, but for TINY ( cull.js ), under which most scenes here would go to stock's own code
await import( '../../gate/pages/kernel-calls.js' ); // before three: counts the calls into wasm
const A = await import( pathToFileURL( path.join( pristine(), 'src/Three.js' ) ).href );
const B = await import( pathToFileURL( path.join( subject, 'src/Three.js' ) ).href );
await ( await import( '../../gate/pages/organs.js' ) ).organsHere( pathToFileURL( path.resolve( subject ) ).href + '/' ); // fetched organs: bulk geometry goes to the kernel from the first case on
if ( A === B || A.REVISION !== STOCK_REVISION ) throw new Error( 'pristine stock three did not load' );
const { slab } = await import( pathToFileURL( path.join( subject, 'src/wasm/slab.js' ) ).href );

function renderer( T, shadows ) {

	const listeners = {}, log = [];
	const canvas = { width: 320, height: 200, clientWidth: 320, clientHeight: 200, style: {}, getContext() { return null; },
		addEventListener( t, f ) { ( listeners[ t ] ||= [] ).push( f ); }, removeEventListener( t, f ) { listeners[ t ] = ( listeners[ t ] || [] ).filter( g => g !== f ); },
		fire( t ) { for ( const f of listeners[ t ] || [] ) f( { type: t, preventDefault() {}, statusMessage: '' } ); } };
	const gl = makeGL( log, canvas ), r = new T.WebGLRenderer( { canvas, context: gl } );
	r.shadowMap.enabled = shadows === true;
	return { r, log, canvas, gl };

}

const fx = v => typeof v === 'number' ? Number( v.toFixed( 9 ) ) : v;
const sum = a => { let h = 0; for ( const v of a ) h = ( h * 31 + Math.fround( v ) ) % 1e9; return h; };
const CASES = [];
const test = ( name, f ) => CASES.push( [ name, f ] );

// what a frame draws: the draw calls and a digest of every matrix sent
function scene( T, { n = 80, nested = false, shadows = false, barrier = false } = {} ) {

	const { r, log } = renderer( T, shadows ), s = new T.Scene(), c = new T.PerspectiveCamera( 60, 1.6, .1, 100 ); c.position.z = 20;
	const outer = new T.Group(), gr = new T.Group(), g = new T.BoxGeometry(), m = new T.MeshLambertMaterial();
	outer.position.y = .5; s.add( nested ? outer.add( gr ) : gr );
	if ( shadows ) { const l = new T.DirectionalLight(); l.position.set( 1, 5, 3 ); l.castShadow = true; s.add( l ); }
	const mk = i => { const o = new T.Mesh( g, m ); o.position.set( i % 10 - 5, i / 10 - 4, 0 ); o.castShadow = true; o.name = String( i ); return o; };
	const os = []; for ( let i = 0; i < n; i ++ ) { os.push( mk( i ) ); gr.add( os[ i ] ); }
	if ( barrier ) for ( const i of [ 3, 40 ] ) { const own = os[ i ].updateMatrixWorld; os[ i ].updateMatrixWorld = function ( f ) { if ( this.edit ) this.edit(); own.call( this, f ); }; }
	const frame = () => { const k = log.length; r.render( s, c ); const q = log.slice( k ); return [ q.filter( e => /^draw/.test( e[ 0 ] ) ).length, sum( q.filter( e => /Matrix\dfv/.test( e[ 0 ] ) ).flatMap( e => e.filter( Number.isFinite ) ) ) ]; };
	return { T, r, s, c, gr, outer, g, m, mk, os, frame };

}

// ---- the arrays, after two frames, then three more (nobody but the edit has touched them)
const EDITS = {
	'length = 0': w => { w.gr.children.length = 0; },
	'= []': w => { w.gr.children = []; },
	'scene.children = []': w => { w.s.children = []; },
	'= filter': w => { w.gr.children = w.gr.children.filter( ( o, i ) => i % 2 ); },
	'splice': w => { w.gr.children.splice( 0, 10 ); },
	'push': w => { for ( let i = 0; i < 10; i ++ ) w.gr.children.push( w.mk( i ) ); },
	'push with parent': w => { for ( let i = 0; i < 10; i ++ ) { const o = w.mk( i ); o.parent = w.gr; w.gr.children.push( o ); } },
	'pop and push': w => { w.gr.children.pop(); w.gr.children.push( w.mk( 3 ) ); },
	'[ 5 ] = other': w => { const o = w.mk( 2 ); o.position.z = 1; o.parent = w.gr; w.gr.children[ 5 ] = o; },
	'[ 5 ] = invisible': w => { const o = w.mk( 2 ); o.visible = false; w.gr.children[ 5 ] = o; },
	'swap two': w => { const l = w.gr.children, x = l[ 5 ]; l[ 5 ] = l[ 6 ]; l[ 6 ] = x; },
	'the same object twice': w => { w.gr.children.push( w.gr.children[ 0 ] ); },
	'first child of a leaf': w => { const o = w.mk( 7 ); o.parent = w.os[ 1 ]; w.os[ 1 ].children.push( o ); },
	'null': w => { w.gr.children[ 5 ] = null; },
	'undefined': w => { w.gr.children.push( undefined ); },
	'null, then taken out': w => { w.gr.children[ 5 ] = null; try { w.frame(); } catch ( e ) {} w.gr.children = w.gr.children.filter( Boolean ); },
	'an array kept from before': w => { const l = w.gr.children; w.frame(); l.splice( 3, 3 ); },
	'an array no longer used': w => { const l = w.gr.children; w.gr.children = l.slice( 0, 9 ); w.frame(); l.length = 0; },
	'one array for two': w => { const o = new w.T.Group(); w.s.add( o ); o.children = w.gr.children; w.frame(); o.children.splice( 0, 9 ); },
	'moved to another scene': w => { const s2 = new w.T.Scene(); for ( const o of w.gr.children.splice( 0, 9 ) ) { o.parent = s2; s2.children.push( o ); } w.r.render( s2, w.c ); },
	'control: clear()': w => { w.gr.clear(); }
};
for ( const [ name, f ] of Object.entries( EDITS ) ) for ( const cfg of [ {}, { n: 10 }, { nested: true, shadows: true }, { barrier: true } ] ) test( `children ${name} ${JSON.stringify( cfg )}`, T => {

	const w = scene( T, cfg ), out = [ w.frame(), w.frame() ];
	f( w );
	for ( let i = 0; i < 3; i ++ ) { try { out.push( w.frame() ); } catch ( e ) { out.push( e.message ); } if ( i === 1 ) for ( const o of w.os ) o.position.x += .5; }
	const hits = []; try { new T.Raycaster( new T.Vector3( - 4.8, - 3.8, 9 ), new T.Vector3( 0, 0, - 1 ) ).intersectObject( w.s ).forEach( h => hits.push( h.object.name, fx( h.distance ) ) ); } catch ( e ) { hits.push( e.message ); }
	return [ ...out, hits, w.os.map( o => fx( o.getWorldPosition( new T.Vector3() ).x ) ) ];

} );

// ---- the same from inside an update method in the middle of the pass, before and behind the place it is at
for ( const [ name, f ] of Object.entries( EDITS ) ) for ( const at of [ 3, 40 ] ) test( `in updateMatrixWorld of ${at}: ${name}`, T => {

	const w = scene( T, { barrier: true, nested: at === 40 } ), out = [ w.frame() ], u = w.os[ at ], fr = w.frame;
	w.frame = () => 0; // (no render inside)
	for ( const o of w.os ) o.position.x += .25;
	u.edit = () => { delete u.edit; f( w ); };
	for ( let i = 0; i < 3; i ++ ) try { out.push( fr() ); } catch ( e ) { out.push( e.message ); }
	return [ ...out, w.os.map( o => fx( o.matrixWorld.elements[ 12 ] ) ) ];

} );

// ---- parent set by hand (a child that is still in its parent's array): this froze the page once
for ( const to of [ 'null', 'group', 'a later sibling', 'not in a tree, moving', 'undefined', 'plain object', 'own', 'below' ] ) for ( const then of [ 'nothing', 'update', 'world', 'splice', 'filter' ] ) test( `parent = ${to}, then ${then}`, T => {

	const w = scene( T, { n: 20 } ), o = w.os[ 5 ], out = [ w.frame(), w.frame() ], v = new T.Vector3(), h = new T.Group();
	h.position.x = 1; o.add( h );
	const free = new T.Group(); free.position.x = 2; free.updateMatrixWorld();
	o.parent = { 'null': null, 'group': free, 'a later sibling': w.os[ 9 ], 'not in a tree, moving': free, 'undefined': undefined, 'plain object': { matrixWorld: new T.Matrix4().makeTranslation( 4, 0, 0 ) }, 'own': o, 'below': h }[ to ];
	const t = f => { try { const r = f(); if ( typeof r === 'number' ) out.push( fx( r ) ); } catch ( e ) { out.push( e.constructor.name ); } }; // (undefined: the text names another property)
	if ( then === 'splice' ) w.gr.children.splice( 5, 1 );
	if ( then === 'filter' ) w.gr.children = w.gr.children.filter( q => q !== o );
	if ( then === 'update' || then === 'splice' ) t( () => o.updateMatrixWorld() );
	if ( then === 'world' || then === 'filter' ) t( () => o.getWorldPosition( v ).x );
	w.os[ 0 ].position.x = 3;
	for ( let i = 0; i < 3; i ++ ) { if ( to.endsWith( 'moving' ) ) { free.position.x ++; if ( i !== 1 ) free.updateMatrixWorld(); } if ( to === 'a later sibling' ) w.os[ 9 ].position.y += .5; t( () => { out.push( w.frame() ); } ); }
	out.push( fx( o.matrixWorld.elements[ 12 ] ), fx( h.matrixWorld.elements[ 12 ] ) );
	o.parent = w.gr; if ( ! w.gr.children.includes( o ) ) w.gr.children.push( o ); // and back
	for ( let i = 0; i < 2; i ++ ) { o.position.y += .1; t( () => { out.push( w.frame() ); } ); }
	return out;

} );
// ---- an object that comes into a tree through the array: whether three computes its world matrix again is for its new parent to say
for ( const kid of [ false, true ] ) for ( const auto of [ false, true ] ) for ( const above of [ true, false ] ) for ( const how of [ 'array', 'array and parent', 'push', 'push and parent', 'popped and pushed back', 'moved', 'moved with parent', 'behind an own update method' ] ) test( `enters by ${how}${kid ? ', with a child' : ''}, matrixAutoUpdate ${auto}, above it ${above}`, T => {

	const s = new T.Scene(), a = new T.Group(), b = new T.Group(), x = new T.Mesh(), y = new T.Mesh(), o = new T.Mesh(), k = new T.Group(), out = [];
	const hand = () => o.matrixWorld.makeTranslation( .85, - .97, 2.1 ), frame = () => { s.updateMatrixWorld(); for ( const q of [ o, k, y ] ) out.push( ...q.matrixWorld.elements.slice( 12, 15 ).map( fx ) ); };
	if ( kid ) o.add( k );
	a.position.x = 1; b.position.x = 10; s.add( a, b ); a.add( x ); b.add( y );
	for ( const q of [ s, a, b ] ) q.matrixAutoUpdate = above;
	o.matrixAutoUpdate = auto; y.matrixAutoUpdate = true;
	if ( how.startsWith( 'moved' ) ) a.add( o );
	if ( how.startsWith( 'popped' ) ) b.add( o );
	if ( how.startsWith( 'behind' ) ) { const own = y.updateMatrixWorld; y.updateMatrixWorld = function ( f ) { own.call( this, f ); }; }
	frame(); frame(); hand();
	if ( how === 'array' ) b.children = [ y, o ];
	else if ( how === 'array and parent' ) { b.children = [ y, o ]; o.parent = b; }
	else if ( how === 'push' || how.startsWith( 'behind' ) ) b.children.push( o );
	else if ( how === 'push and parent' ) { o.parent = b; b.children.push( o ); }
	else if ( how.startsWith( 'popped' ) ) { b.children.pop(); frame(); hand(); b.children.push( o ); }
	else { a.children.pop(); b.children.push( o ); if ( how.endsWith( 'parent' ) ) o.parent = b; }
	frame(); frame(); hand(); frame();
	b.matrixWorldNeedsUpdate = true; hand(); frame(); b.position.x = 20; b.updateMatrix(); frame(); s.updateMatrixWorld( true ); frame();
	return out;

} );
// (the first pass takes the object's old matrix for the parent's, and gives it a new one: the next pass has to go on from that)
for ( const times of [ 1, 2 ] ) for ( const own of [ false, true ] ) test( `scene.parent = an object of another tree, then pushed into it ${times} times${own ? ', an own update method in the scene' : ''}`, T => {

	const s = new T.Scene(), a = new T.Group(), b = new T.Group(), o = new T.Group(), out = [];
	s.add( a, b ); s.position.x = .5; o.position.x = 2; s.parent = o;
	if ( own ) { const f = a.updateMatrixWorld; a.updateMatrixWorld = function ( force ) { f.call( this, force ); }; }
	const frame = () => { s.updateMatrixWorld(); out.push( ...[ s, a, o ].map( q => q.matrixWorld.elements[ 12 ] ) ); };
	frame();
	for ( let i = 0; i < times; i ++ ) s.children.push( o );
	for ( let i = 0; i < 4; i ++ ) frame();
	o.position.x = 3; for ( let i = 0; i < 3; i ++ ) frame();
	return out;

} );
test( 'parent = null, no renderer', T => { const root = new T.Group(), a = new T.Object3D(), b = new T.Object3D(); b.position.x = 2; root.position.x = 1; root.add( a, b ); root.updateMatrixWorld(); b.parent = null; b.updateMatrixWorld(); root.updateMatrixWorld(); return [ a, b ].map( o => o.matrixWorld.elements[ 12 ] ); } );
test( 'children behind a getter of a subclass', T => { class F extends T.Group { get children() { return this._k ??= []; } set children( v ) { this._k = v; } } const s = new T.Scene(), f = new F(), o = new T.Group(), out = []; s.add( f ); f.add( o ); const step = () => { f.position.x ++; s.updateMatrixWorld(); out.push( o.matrixWorld.elements[ 12 ], f.matrixWorld.elements[ 12 ] ); }; step(); f._k = []; step(); step(); f._k = [ new T.Group(), o ]; f._k[ 0 ].parent = f; step(); f._k.pop(); step(); return out; } );
test( 'parent behind a getter of a subclass', T => { class F extends T.Group { get parent() { return this._p === undefined ? null : this._p; } set parent( v ) { this._p = v; } } const s = new T.Scene(), f = new F(), free = new T.Group(), out = []; free.position.x = 9; free.updateMatrixWorld(); s.add( f ); s.position.x = 1; f.position.x = 2; for ( const p of [ s, free, null, s ] ) { f._p = p; s.updateMatrixWorld(); out.push( f.matrixWorld.elements[ 12 ] ); } return out; } );
for ( const both of [ false, true ] ) test( `children as a class field${both ? ', and parent' : ''}`, T => {

	const own = ( o, k, value ) => Object.defineProperty( o, k, { value, writable: true, enumerable: true, configurable: true } );
	class F extends T.Group { constructor() { super(); own( this, 'children', [] ); if ( both ) own( this, 'parent', null ); } }
	const s = new T.Scene(), f = new F(), os = [ 0, 1, 2 ].map( () => new T.Group() ), out = [];
	s.add( f ); f.add( os[ 0 ], os[ 1 ] );
	const step = () => { f.position.x ++; s.updateMatrixWorld(); out.push( ...os.map( o => o.matrixWorld.elements[ 12 ] ), f.children.length ); };
	step(); step();
	os[ 2 ].parent = f; f.children = [ os[ 2 ] ]; step();
	f.children = [ os[ 1 ], os[ 2 ] ]; step();
	f.children = []; step(); step();
	f.children = [ os[ 0 ] ]; step();
	f.children.push( os[ 1 ] ); step();
	return [ out, f.parent === s, os[ 0 ].parent === f ];

} );

// ---- a copy that shares the source's fields, put into the array by hand
// ( Object.assign( Object.create( Mesh.prototype ), mesh ) lacks modelViewMatrix: r187 throws when it draws one )
for ( const from of [ 'the same group', 'the scene', 'nowhere' ] ) for ( const drawn of [ true, false ] ) for ( const barrier of [ false, true ] ) test( `Object.create( mesh from ${from} ) pushed${drawn ? '' : ' before the first frame'}${barrier ? ', own update methods beside it' : ''}`, T => {

	const w = scene( T, { n: 50, nested: true, barrier } ), src = w.mk( 7 ), out = [];
	src.position.set( 2, 1, 3 );
	if ( from === 'the same group' ) w.gr.add( src ); else if ( from === 'the scene' ) w.s.add( src );
	if ( drawn ) out.push( w.frame(), w.frame() );
	const c = Object.create( src );
	w.gr.children.push( c );
	const step = f => { f(); try { out.push( w.frame() ); } catch ( e ) { out.push( e.constructor.name ); } out.push( ...src.matrixWorld.elements.slice( 12, 15 ).map( fx ), ...c.matrixWorld.elements.slice( 12, 15 ).map( fx ), src.visible, c.visible ); };
	step( () => {} ); step( () => { src.position.x ++; } ); step( () => { w.gr.position.y = 2; } ); step( () => { w.gr.children.splice( 3, 1 ); } ); step( () => { w.gr.children = w.gr.children.filter( q => q !== c ); } ); step( () => { src.position.x ++; } );
	return out;

} );

for ( const kind of [ 'mesh', 'mesh with a child', 'group', 'instanced', 'skinned', 'lod' ] ) for ( const where of [ 'beside it', 'other group', 'other scene', 'source taken out', 'source never in' ] ) for ( const hand of [ false, true ] ) test( `Object.create( ${kind} ), ${where}${hand ? ', matrices by hand' : ''}`, T => {

	const w = scene( T, { n: 30, nested: true, shadows: true } ), out = [], g2 = new T.Group(), s2 = new T.Scene(), seen = [];
	g2.position.x = 3; w.s.add( g2 ); s2.position.y = 4;
	const src = kind === 'group' ? new T.Group() : kind === 'instanced' ? new T.InstancedMesh( w.g, w.m, 3 ) : kind === 'skinned' ? new T.SkinnedMesh( new T.BoxGeometry(), w.m ) : kind === 'lod' ? new T.LOD() : w.mk( 7 );
	if ( kind === 'skinned' ) { const n = src.geometry.attributes.position.count; src.geometry.setAttribute( 'skinIndex', new T.Uint16BufferAttribute( new Uint16Array( 4 * n ), 4 ) ); src.geometry.setAttribute( 'skinWeight', new T.Float32BufferAttribute( new Float32Array( 4 * n ).fill( .25 ), 4 ) ); const b = new T.Bone(); src.add( b ); src.bind( new T.Skeleton( [ b ] ) ); }
	if ( kind === 'lod' ) for ( const d of [ 0, 5, 18, 30 ] ) src.addLevel( w.mk( d ), d );
	if ( kind === 'mesh with a child' || kind === 'group' ) src.add( w.mk( 3 ) );
	src.position.set( 2, 1, 3 ); src.castShadow = true;
	if ( where !== 'source never in' ) w.gr.add( src );
	out.push( w.frame(), w.frame() );
	if ( hand ) { src.matrixAutoUpdate = false; src.matrix.makeTranslation( 1, 1, 1 ); src.matrixWorld.makeTranslation( 5, 5, 5 ); }
	const c = Object.create( src ), tag = o => o === src ? 'src' : o === c ? 'copy' : 'other';
	src.onBeforeRender = function ( a, b, d, e, f, k ) { seen.push( tag( this ) ); };
	if ( where === 'source taken out' ) w.gr.remove( src );
	const to = where === 'other group' ? g2 : where === 'other scene' ? s2 : w.gr;
	to.children.push( c );
	const step = f => { f(); try { out.push( w.frame() ); if ( to === s2 ) { w.r.render( s2, w.c ); out.push( w.frame() ); } } catch ( e ) { out.push( e.constructor.name ); } let n = 0; w.s.traverse( () => n ++ ); out.push( n, seen.splice( 0 ).join(), ...[ src, c ].flatMap( o => o.matrixWorld.elements.slice( 12, 15 ).map( fx ) ) ); };
	step( () => {} ); step( () => { src.position.x ++; } ); step( () => { to.position.y ++; } ); step( () => { src.visible = false; } ); step( () => { src.visible = true; w.c.position.z = 12; } ); step( () => { to.position.x ++; w.gr.position.z ++; } );
	out.push( new T.Raycaster( new T.Vector3( 5.1, 5.1, 30 ), new T.Vector3( 0, 0, - 1 ) ).intersectObject( w.s ).map( h => tag( h.object ) + fx( h.distance ) ) );
	step( () => { to.children.pop(); } ); step( () => { src.position.x ++; } );
	return out;

} );

// ---- uncacheRoot while an action of that root, whose clip has a second one, goes on: three takes active bindings out of the list
for ( const how of [ 'uncacheRoot', 'uncacheClip' ] ) for ( let k = 0; k < 6; k ++ ) test( `mixer.${ how } under a running action, ${ k }`, T => {

	const g = new T.Group(), out = []; for ( const n of 'abc' ) { const o = new T.Object3D(); o.name = n; g.add( o ); }
	const m = new T.AnimationMixer( g ), clip = i => new T.AnimationClip( 'c' + i, 1, [ ...'abc' ].flatMap( ( n, j ) => [ new T.VectorKeyframeTrack( n + '.position', [ 0, 1 ], [ i, j, 0, 5, i, j ] ), new T.VectorKeyframeTrack( n + '.scale', [ 0, 1 ], [ 1, 1, 1, i + 2, j + 2, 3 ] ) ] ).slice( i, i + 4 ) );
	const clips = [ clip( 0 ), clip( 1 ) ], acts = [ m.clipAction( clips[ 0 ] ), m.clipAction( clips[ 0 ], undefined, T.AdditiveAnimationBlendMode ), m.clipAction( clips[ 1 ] ) ];
	for ( const i of [ [ 0 ], [ 1 ], [ 0, 1 ], [ 0, 2 ], [ 1, 2 ], [ 0, 1, 2 ] ][ k ] ) acts[ i ].play();
	const frame = () => { try { m.update( .1 ); } catch ( e ) { out.push( e.constructor.name ); } for ( const o of g.children ) out.push( ...o.position.toArray().map( fx ), ...o.scale.toArray().map( fx ) ); };
	frame(); frame();
	if ( how === 'uncacheRoot' ) m.uncacheRoot( g ); else m.uncacheClip( clips[ 0 ] );
	frame(); frame();
	try { m.clipAction( clips[ 1 ] ).play(); } catch ( e ) { out.push( e.constructor.name ); }
	frame(); frame();
	return out;

} );

// ---- an action that was uncached is played again: it is bound to what another action on the same tracks has brought since (nothing of it may be read here)
for ( const how of [ 'uncacheAction', 'uncacheClip', 'uncacheRoot' ] ) for ( let k = 0; k < 8; k ++ ) test( `mixer.${ how }, another action, the first one again, ${ k }`, T => {

	const g = new T.Group(), o = new T.Object3D(), out = []; o.name = 'a'; g.add( o );
	const m = new T.AnimationMixer( g ), clip = i => new T.AnimationClip( 'c' + i, 1, [ new T.VectorKeyframeTrack( 'a.position', [ 0, 1 ], [ i, 1, 0, 5, i, 2 ] ), new T.VectorKeyframeTrack( 'a.scale', [ 0, .5, 1 ], [ 1, 1, 1, i + 2, 2, 3, 1, 2, i ], T.InterpolateSmooth ) ].slice( 0, 1 + ( k & 1 ) ) );
	const c = clip( 0 ), first = m.clipAction( c ).play(); if ( how === 'uncacheClip' ) m.clipAction( c, undefined, T.AdditiveAnimationBlendMode ); // (of a sole action uncacheClip leaves `_cacheIndex`, three does not bind it again)
	const frame = () => { m.update( .1 ); out.push( ...o.position.toArray().map( fx ), ...o.scale.toArray().map( fx ) ); };
	frame(); frame();
	m[ how ]( how === 'uncacheRoot' ? g : c );
	const other = k & 2 ? m.clipAction( clip( 1 ) ) : m.clipAction( c, undefined, T.AdditiveAnimationBlendMode ); other.play();
	if ( k & 4 ) frame();
	first.stop().play(); frame(); frame();
	other.stop(); frame();
	return out;

} );

// ---- a deep reactive Proxy, as Vue 3 makes them ( data(), ref(), reactive() ): get wraps what it returns, set stores the raw value
const map = new WeakMap(), RAW = Symbol( 'raw' ), builtin = new Set( Object.getOwnPropertyNames( Symbol ).map( k => Symbol[ k ] ).filter( s => typeof s === 'symbol' ) );
const toRaw = o => { const r = o && o[ RAW ]; return r ? toRaw( r ) : o; };
function reactive( t ) {

	if ( t[ RAW ] ) return t;
	const k = Object.prototype.toString.call( t ).slice( 8, - 1 );
	if ( ! ( k === 'Object' || k === 'Array' ) || ! Object.isExtensible( t ) ) return t;
	let p = map.get( t );
	if ( p === undefined ) map.set( t, p = new Proxy( t, {
		get( o, key, rc ) { if ( key === RAW ) return o; const v = Reflect.get( o, key, rc ); return typeof key === 'symbol' && builtin.has( key ) || key === '__proto__' || v === null || typeof v !== 'object' ? v : reactive( v ); },
		set( o, key, v, rc ) { return Reflect.set( o, key, toRaw( v ), rc ); }
	} ) );
	return p;

}

const proxy = ( name, f ) => test( 'proxy: ' + name, f );
proxy( 'camera', T => { const d = reactive( { camera: null } ); d.camera = new T.PerspectiveCamera( 60, 1, .1, 100 ); d.camera.position.set( 1, 2, 9 ); d.camera.lookAt( 0, 0, 0 ); d.camera.updateProjectionMatrix(); d.camera.updateMatrixWorld(); return [ ...toRaw( d.camera ).quaternion.toArray(), ...toRaw( d.camera ).matrixWorldInverse.elements ].map( fx ); } );
proxy( 'group', T => { const d = reactive( { g: new T.Group() } ); d.g.position.x = 3; d.g.updateMatrixWorld(); d.g.rotation.y = 1; d.g.rotateX( .5 ); d.g.quaternion.multiply( new T.Quaternion( 0, 0, 1, 0 ) ); d.g.updateMatrix(); return [ d.g.matrixWorld.elements[ 12 ], ...d.g.quaternion.toArray(), d.g.rotation.x, ...toRaw( d.g ).matrix.elements ].map( fx ); } );
proxy( 'add, getWorldPosition, remove', T => { const d = reactive( { g: new T.Group(), m: new T.Mesh( new T.BoxGeometry(), new T.MeshBasicMaterial() ) } ), v = new T.Vector3(), out = []; d.g.add( d.m ); d.g.position.x = 3; d.m.position.x = 1; out.push( d.m.getWorldPosition( v ).x, d.g.children.length, toRaw( d.m ).parent === toRaw( d.g ) ); d.g.remove( d.m ); out.push( d.m.getWorldPosition( v ).x, d.g.children.length, d.m.parent ); return out; } );
proxy( 'Box3', T => { const d = reactive( { m: new T.Mesh( new T.BoxGeometry(), new T.MeshBasicMaterial() ) } ); d.m.position.y = 2; const b = new T.Box3().setFromObject( d.m ); return [ b.min.toArray(), b.max.toArray() ]; } );
proxy( 'raycast list', T => { const d = reactive( { list: [] } ); for ( let i = 0; i < 3; i ++ ) d.list.push( new T.Mesh( new T.SphereGeometry( 1, 20, 20 ), new T.MeshBasicMaterial() ) ); d.list.push( new T.InstancedMesh( new T.SphereGeometry( 1, 20, 20 ), new T.MeshBasicMaterial(), 3 ) ); for ( let i = 0; i < 3; i ++ ) d.list[ 3 ].setMatrixAt( i, new T.Matrix4().makeTranslation( 0, 0, - i ) ); d.list[ 1 ].position.z = 3; d.list.forEach( o => o.updateMatrixWorld() ); const ray = new T.Raycaster( new T.Vector3( .1, .1, 9 ), new T.Vector3( 0, 0, - 1 ) ); return [ 0, 1 ].map( () => ray.intersectObjects( d.list ).map( h => [ fx( h.distance ), h.faceIndex, h.instanceId ] ) ); } );
proxy( 'mixer', T => { const d = reactive( { g: new T.Group(), mx: null, act: null } ), out = []; d.g.add( new T.Group() ); d.g.children[ 0 ].name = 'kid'; d.mx = new T.AnimationMixer( d.g ); d.act = d.mx.clipAction( new T.AnimationClip( 'a', 1, [ new T.VectorKeyframeTrack( '.position', [ 0, 1 ], [ 0, 0, 0, 4, 0, 0 ] ), new T.QuaternionKeyframeTrack( 'kid.quaternion', [ 0, 1 ], [ 0, 0, 0, 1, 0, 1, 0, 0 ] ) ] ) ); d.act.play(); for ( let i = 0; i < 6; i ++ ) { d.mx.update( .15 ); out.push( fx( toRaw( d.g ).position.x ), fx( d.g.children[ 0 ].quaternion.y ) ); if ( i === 2 ) d.act.setEffectiveWeight( .5 ); if ( i === 4 ) d.mx.stopAllAction(); } return out; } );
// the memory grows between two frames (blocks are taken until it does): every typed array over it is another one afterwards
function grow( T ) { if ( T === A ) return; const g = slab.generation, blocks = []; while ( slab.generation === g ) blocks.push( slab.malloc( 1 << 20 ) ); for ( const b of blocks ) slab.free( b ); }
for ( const at of [ 0, 2 ] ) for ( const held of [ 'mixer', 'mixer and object' ] ) proxy( `mixer, the memory grows before update ${at}, ${held} in the state`, T => {

	const g = new T.Group(), kid = new T.Mesh( new T.BoxGeometry(), new T.MeshBasicMaterial() ), d = reactive( { g, mx: null } ), out = []; kid.name = 'kid'; g.add( kid );
	d.mx = new T.AnimationMixer( held === 'mixer' ? g : d.g );
	const a = d.mx.clipAction( new T.AnimationClip( 'a', 1, [ new T.VectorKeyframeTrack( '.position', [ 0, 1 ], [ 1, 0, 0, 5, 0, 0 ] ), new T.QuaternionKeyframeTrack( 'kid.quaternion', [ 0, 1 ], [ 0, 0, 0, 1, 0, 1, 0, 0 ] ), new T.NumberKeyframeTrack( 'kid.material.opacity', [ 0, 1 ], [ 0, 1 ] ) ] ) ); a.play();
	for ( let i = 0; i < 6; i ++ ) { if ( i === at ) grow( T ); if ( i === 4 ) { a.stop(); a.play(); } d.mx.update( .15 ); out.push( fx( g.position.x ), fx( kid.quaternion.y ), fx( kid.material.opacity ) ); }
	return out;

} );
// what an action holds is read by the user (its interpolants, its bindings), through the state or not, before the first update or after
// two, with the memory grown before that, after it, or not (each growth stays: few of them); `own`: and then an interpolant is his
for ( const at of [ 0, 2 ] ) for ( const [ field, own ] of [ [ '_interpolants', false ], [ '_interpolants', true ], [ '_propertyBindings', false ] ] ) for ( const when of [ 'grown before', 'grown after', 'not grown' ] ) for ( const by of [ 'state', 'raw', 'both' ] ) for ( const held of [ 'mixer', 'mixer and object' ] )
	if ( when === 'not grown' || held === 'mixer' && ( ( at === 0 || by === 'state' ) && by !== 'both' && ( when === 'grown before' || own ) || args.includes( '--all' ) ) )
	proxy( `mixer in the state, ${ field } read before update ${ at }, ${ when }, ${ held }, by ${ by }${ own ? ', and patched' : '' }`, T => {

		const g = new T.Group(), kid = new T.Mesh( new T.BoxGeometry(), new T.MeshBasicMaterial() ), d = reactive( { g, mx: null } ), out = []; kid.name = 'kid'; g.add( kid );
		d.mx = new T.AnimationMixer( held === 'mixer' ? g : d.g );
		const clip = n => new T.AnimationClip( 'a' + n, 1, [ new T.VectorKeyframeTrack( '.position', [ 0, 1 ], [ 1, 0, 0, 5, n, 0 ] ), new T.QuaternionKeyframeTrack( 'kid.quaternion', [ 0, 1 ], [ 0, 0, 0, 1, 0, 1, 0, 0 ] ), new T.VectorKeyframeTrack( 'kid.scale', [ 0, .5, 1 ], [ 1, 1, 1, 2, n, 2, 3, 1, 3 ], T.InterpolateSmooth ), new T.NumberKeyframeTrack( 'kid.material.opacity', [ 0, 1 ], [ 0, 1 ] ) ] );
		const a = d.mx.clipAction( clip( 1 ) ).play(), b = d.mx.clipAction( clip( 2 ) ).play(); b.weight = .5; // two on the same bindings

		for ( let i = 0; i < 6; i ++ ) {

			if ( i === at ) {

				if ( when === 'grown before' ) grow( T );
				const from = by === 'raw' ? toRaw( a ) : a, had = from[ field ]; if ( by === 'both' ) out.push( toRaw( a )[ field ].length );
				if ( own ) { const f = had[ 0 ].evaluate; had[ 0 ].evaluate = function ( t ) { const r = f.call( this, t ); r[ 1 ] += 1; return r; }; }
				if ( when === 'grown after' ) grow( T );

			}

			if ( i === 4 ) { a.stop(); a.play(); }
			( by === 'both' && i & 1 ? toRaw( d.mx ) : d.mx ).update( .15 );
			out.push( fx( g.position.x ), fx( g.position.y ), fx( kid.quaternion.y ), ...kid.scale.toArray().map( fx ), fx( kid.material.opacity ) );

		}

		return out;

	} );
proxy( 'mixer, a callback given to the quaternion it animates', T => {

	const out = [];
	for ( const [ mixer, object ] of [ [ true, false ], [ false, true ], [ true, true ] ] ) {

		const g = new T.Group(), root = object ? reactive( { g } ).g : g, m = new T.AnimationMixer( root ), mx = mixer ? reactive( { m } ).m : m; let n = 0;
		mx.clipAction( new T.AnimationClip( 'q', 1, [ new T.QuaternionKeyframeTrack( '.quaternion', [ 0, 1 ], [ 0, 0, 0, 1, 0, 1, 0, 0 ] ) ] ) ).play(); mx.update( .1 );
		g.quaternion._onChange( () => { n ++; } ); mx.update( .1 ); mx.update( .1 ); out.push( n, fx( g.quaternion.y ) );

	}

	return out;

} );
// a table that outgrows its block: a finalizer not withdrawn would free the block again later, when somebody else has it
proxy( 'mixer and skeleton, the old block of a grown table is withdrawn', T => {

	const F = FinalizationRegistry.prototype, was = F.unregister, d = reactive( { mx: null, sk: null } ), bones = n => Array.from( { length: n }, () => new T.Bone() ), g = new T.Group(); let missed = 0;
	for ( let i = 0; i < 40; i ++ ) { const o = new T.Group(); o.name = 'o' + i; g.add( o ); }
	const clip = ( a, b ) => new T.AnimationClip( 'c' + a, 1, Array.from( { length: b - a }, ( _, i ) => new T.VectorKeyframeTrack( 'o' + ( a + i ) + '.position', [ 0, 1 ], [ 0, 0, 0, 1, 1, 1 ] ) ) );
	F.unregister = function ( t ) { const r = was.call( this, t ); if ( r === false ) missed ++; return r; };
	try {

		d.mx = new T.AnimationMixer( g ); d.mx.clipAction( clip( 0, 5 ) ).play(); d.mx.update( .1 ); d.mx.clipAction( clip( 5, 40 ) ).play(); d.mx.update( .1 );
		d.sk = new T.Skeleton( bones( 3 ) ); d.sk.update(); d.sk.bones = bones( 30 ); d.sk.boneInverses = []; d.sk.calculateInverses(); d.sk.boneMatrices = new Float32Array( 480 ); d.sk.update();

	} finally { F.unregister = was; }

	return [ missed, fx( g.children[ 39 ].position.x ) ];

} );
proxy( 'mixer, raw action and mixer', T => { const g = new T.Group(), d = reactive( { g } ), mx = new T.AnimationMixer( d.g ), out = []; mx.clipAction( new T.AnimationClip( 'a', 1, [ new T.VectorKeyframeTrack( '.position', [ 0, 1 ], [ 0, 0, 0, 4, 0, 0 ] ) ] ) ).play(); for ( let i = 0; i < 4; i ++ ) { mx.update( .15 ); g.updateMatrixWorld(); out.push( fx( g.matrixWorld.elements[ 12 ] ) ); } return out; } );
proxy( 'skeleton', T => { const d = reactive( { b: null, sk: null } ), root = new T.Bone(), tip = new T.Bone(); root.add( tip ); tip.position.y = 1; root.updateMatrixWorld(); d.b = root; d.sk = new T.Skeleton( [ root, tip ] ); d.b.rotation.z = 1; d.b.children[ 0 ].position.x = 2; d.b.updateMatrixWorld(); d.sk.update(); return Array.from( toRaw( d.sk ).boneMatrices ).map( fx ); } );
proxy( 'LOD (r187 throws too: its levels are read-only)', T => { const l = new T.LOD(), c = new T.PerspectiveCamera(); for ( let i = 0; i < 3; i ++ ) l.addLevel( new T.Mesh(), i * 5 ); const d = reactive( { l } ), out = []; for ( const z of [ 1, 7, 20 ] ) { c.position.z = z; c.updateMatrixWorld(); try { d.l.update( c ); } catch ( e ) { out.push( e.constructor.name ); } l.update( c ); out.push( l.levels.map( x => x.object.visible ) ); } return out; } );
proxy( 'clone, traverse, search', T => { const d = reactive( { g: new T.Group() } ), n = []; for ( let i = 0; i < 4; i ++ ) { const o = new T.Mesh( new T.BoxGeometry(), new T.MeshBasicMaterial() ); o.name = 'n' + i; o.position.x = i; d.g.add( o ); } d.g.traverse( o => n.push( o.name ) ); const k = d.g.clone(); k.updateMatrixWorld(); return [ n, k.children.map( o => o.matrixWorld.elements[ 12 ] ), d.g.getObjectByName( 'n2' ).position.x ]; } );
for ( const n of [ 3, 80 ] ) proxy( 'raw scene drawn, edited through the state, ' + n, T => {

	const w = scene( T, { n } ), d = reactive( { s: w.s, gr: w.gr, box: null } ), out = [];
	d.box = w.os[ 1 ];
	const step = f => { f(); out.push( w.frame(), fx( w.os[ 1 ].matrixWorld.elements[ 12 ] ), w.gr.children.length ); };
	for ( let i = 0; i < 3; i ++ ) step( () => { d.box.position.x += 1; d.box.rotation.y += .1; } );
	step( () => { d.gr.children.splice( 0, 1 ); } );
	step( () => { d.gr.children.pop(); } );
	step( () => { const o = w.mk( 4 ); o.parent = w.gr; d.gr.children.push( o ); } );
	step( () => { d.gr.children[ 0 ] = w.mk( 9 ); } );
	step( () => { w.gr.children = w.gr.children.filter( o => o !== w.os[ 1 ] ); } );
	step( () => { d.gr.add( d.box ); } );
	step( () => { d.gr.children = []; } );
	step( () => { d.s.add( w.mk( 3 ) ); d.s.updateMatrixWorld(); } );
	return out;

} );

// ---- a lost context: afterwards nothing of the old one may be used
for ( const shadows of [ false, true ] ) for ( const mats of [ 1, 5 ] ) test( `context lost and restored, ${mats} materials${shadows ? ', shadows' : ''}`, T => {

	const { r, log, canvas, gl } = renderer( T, shadows ); let gen = 0, old = 0; const gens = new WeakMap();
	for ( const k of [ 'createBuffer', 'createVertexArray', 'createProgram', 'createTexture', 'createFramebuffer' ] ) { const f = gl[ k ]; gl[ k ] = ( ...a ) => { const v = f.apply( gl, a ); gens.set( v, gen ); return v; }; }
	for ( const [ k, i ] of [ [ 'bindBuffer', 1 ], [ 'bindVertexArray', 0 ], [ 'useProgram', 0 ], [ 'bindTexture', 1 ], [ 'bindFramebuffer', 1 ] ] ) { const f = gl[ k ]; gl[ k ] = ( ...a ) => { if ( a[ i ] && gens.has( a[ i ] ) && gens.get( a[ i ] ) !== gen ) old ++; return f.apply( gl, a ); }; }
	const s = new T.Scene(), c = new T.PerspectiveCamera( 60, 1.6, .1, 100 ), g = new T.BoxGeometry(), ms = Array.from( { length: mats }, () => new T.MeshLambertMaterial() ); c.position.z = 10;
	if ( shadows ) { const l = new T.DirectionalLight(); l.castShadow = true; l.position.set( 1, 5, 3 ); s.add( l ); }
	for ( let i = 0; i < 80; i ++ ) { const o = new T.Mesh( g, ms[ i % mats ] ); o.castShadow = o.receiveShadow = true; o.position.x = ( i % 8 - 4 ) * .2; s.add( o ); }
	s.add( new T.InstancedMesh( g, ms[ 0 ], 3 ), new T.Points( g, new T.PointsMaterial() ), new T.Sprite() );
	const out = [];
	for ( let turn = 0; turn < 2; turn ++ ) {

		for ( let i = 0; i < 3; i ++ ) { const k = log.length; s.children[ 5 ].position.y += .1; r.render( s, c ); out.push( log.slice( k ).filter( e => /^draw/.test( e[ 0 ] ) ).length, r.info.render.calls, r.info.render.triangles, r.info.memory.geometries, old ); }
		gen ++; const q = console.log; console.log = () => {}; canvas.fire( 'webglcontextlost' ); canvas.fire( 'webglcontextrestored' ); console.log = q;

	}

	r.render( s, c ); out.push( r.info.render.calls, old );
	return out;

} );

// ---- user code in several shadow draws of one map, casters with children between them: each time the walk goes on where it was
for ( const edit of [ 'nothing', 'takes itself out', 'takes the next one out', 'new array' ] ) test( `shadow walk interrupted often, the hook: ${edit}`, T => {

	const w = scene( T, { n: 120, nested: true, shadows: true } ), out = [];
	w.gr.children.push( w.mk( 5 ) ); // its parent is not the owner of the array: the order is partial, three's queue draws the shadows (WebGLShadowMap.js)
	w.os.forEach( ( o, i ) => {

		if ( i % 5 === 3 ) { w.gr.remove( o ); w.os[ i - 1 ].add( o ); }
		if ( i % 9 === 4 ) { o.customDepthMaterial = new T.MeshDepthMaterial(); o.customDepthMaterial.onBeforeCompile = () => {

			const l = w.gr.children, k = l.indexOf( o ); w.os[ ( i + 2 ) % 120 ].visible = ! w.os[ ( i + 2 ) % 120 ].visible;
			if ( edit === 'takes itself out' && k >= 0 ) { l.splice( k, 1 ); l.push( w.mk( i ) ); } else if ( edit === 'takes the next one out' ) { l.splice( k + 1, 1 ); l.push( w.mk( i ) ); } else if ( edit === 'new array' ) w.gr.children = l.slice( 0, 40 );

		}; }

	} );
	for ( let i = 0; i < 4; i ++ ) { out.push( w.frame() ); for ( const o of w.os ) if ( o.customDepthMaterial ) { o.customDepthMaterial.defines = { F: i + '_' + o.name }; o.customDepthMaterial.needsUpdate = true; } }
	return out;

} );

// ---- every organ: what --high is for (without it, the same at ordinary addresses)
test( 'organs: raycast', T => { const ray = ( g, x ) => { const m = new T.Mesh( g ); m.updateMatrixWorld(); return new T.Raycaster( new T.Vector3( x, .1, 9 ), new T.Vector3( 0, 0, - 1 ) ).intersectObject( m ).map( h => [ h.faceIndex, h.distance ] ); }, g = new T.SphereGeometry( 1, 40, 40 ), out = []; for ( let i = 0; i < 20; i ++ ) out.push( ray( g, i / 40 ) ); g.toNonIndexed(); for ( let i = 0; i < 9; i ++ ) out.push( ray( g.toNonIndexed(), .1 ) ); return out; } );
test( 'organs: geometry', T => { const g = new T.SphereGeometry( 1, 40, 40 ); g.computeVertexNormals(); g.computeTangents(); g.computeBoundingSphere(); g.computeBoundingBox(); const h = g.toNonIndexed(); h.applyMatrix4( new T.Matrix4().makeRotationX( 1 ) ); return [ sum( g.attributes.normal.array ), sum( g.attributes.tangent.array ), g.boundingSphere.radius, sum( h.attributes.position.array ) ]; } );
test( 'organs: shapes', T => { const s = new T.Shape(); for ( let i = 0; i < 200; i ++ ) s.lineTo( Math.cos( i / 32 ) * ( 5 + i % 3 ), Math.sin( i / 32 ) * 5 ); const g = new T.ShapeGeometry( s ), e = new T.ExtrudeGeometry( s, {} ), c = new T.CatmullRomCurve3( [ ...Array( 9 ) ].map( ( _, i ) => new T.Vector3( i, i % 2, 0 ) ) ); return [ g.index.count, sum( g.index.array ), sum( e.attributes.position.array ), c.getLength(), sum( new T.TubeGeometry( c, 60 ).attributes.position.array ) ]; } );
// hunt4: glass draws the opaque list twice in a frame. A hook in the first pass edits a mesh drawn before it: the second pass has to see that
for ( const from of [ 'the list', 'the back of the glass' ] ) for ( const edit of [ 'range', 'wireframe', 'index', 'matrix' ] ) test( `glass: a draw hook edits a mesh drawn earlier (${edit}, from ${from})`, T => {

	const { r, log } = renderer( T, false ), s = new T.Scene(), c = new T.PerspectiveCamera( 50, 1.6, .1, 100 ), out = [], os = []; c.position.z = 20;
	const g = new T.BoxGeometry(), m = new T.MeshBasicMaterial(), row = ( g, m, y ) => { for ( let i = 0; i < 30; i ++ ) { const o = new T.Mesh( g, m ); o.position.set( i % 10 - 5, ( i / 10 | 0 ) + y, 0 ); s.add( o ); os.push( o ); } };
	row( g, m, - 3 ); const hooked = new T.Mesh( new T.SphereGeometry(), new T.MeshBasicMaterial() ); s.add( hooked ); row( new T.BoxGeometry(), new T.MeshBasicMaterial(), 0 );
	const glass = new T.Mesh( new T.SphereGeometry(), new T.MeshPhysicalMaterial( { transmission: 1, side: from === 'the list' ? T.FrontSide : T.DoubleSide } ) ); s.add( glass );
	let f = 0, done = false;
	( from === 'the list' ? hooked : glass ).onBeforeRender = () => {

		if ( f !== 70 || done ) return; done = true;
		if ( edit === 'range' ) g.setDrawRange( 0, 6 ); else if ( edit === 'wireframe' ) m.wireframe = true; else if ( edit === 'index' ) g.setIndex( [ 0, 1, 2 ] ); else os[ 7 ].matrixWorld.makeTranslation( 3, 0, 0 );

	};
	for ( ; f < 72; f ++ ) { const k = log.length; r.render( s, c ); if ( f > 68 ) for ( const e of log.slice( k ) ) if ( /^(draw|uniformMatrix4)/.test( e[ 0 ] ) ) for ( const x of e.slice( 1 ) ) if ( typeof x === 'number' ) out.push( x ); else if ( ArrayBuffer.isView( x ) ) out.push( ...x ); }
	return out;

} );

for ( const way of [ 'sort', 'array camera' ] ) test( `batched: a geometry changed while three's own update runs (${way})`, T => { // hunt4: the kernel's table kept the old one

	const out = [], small = new T.SphereGeometry( 1, 8, 6 ), big = new T.SphereGeometry( 5, 16, 12 ), m = new T.BatchedMesh( 10, 5000, 10000, new T.MeshBasicMaterial() );
	const cam = new T.PerspectiveCamera(); cam.position.z = 50; cam.updateMatrixWorld();
	const xr = new T.ArrayCamera( [ cam.clone(), cam.clone() ] ); xr.position.z = 50; xr.updateMatrixWorld(); xr.cameras.forEach( c => { c.updateMatrixWorld(); c.viewport = new T.Vector4( 0, 0, 1, 1 ); } );
	const g = m.addGeometry( small, 500, 2000 ), id = m.addInstance( g ); m.updateMatrixWorld();
	const ray = new T.Raycaster( new T.Vector3( 3, 0, 50 ), new T.Vector3( 0, 0, - 1 ) );
	const see = c => {

		m.onBeforeRender( {}, null, c, m.geometry, m.material );
		const n = m._multiDrawCount; out.push( ...m._multiDrawStarts.slice( 0, n ), ...m._multiDrawCounts.slice( 0, n ) );
		m.boundingSphere = m.boundingBox = null; m.computeBoundingSphere(); m.computeBoundingBox();
		out.push( m.boundingSphere.radius, m.boundingBox.max.x, ...ray.intersectObject( m ).map( h => h.distance ) );

	};
	see( cam );
	if ( way === 'sort' ) m.setCustomSort( l => { l.sort( ( a, b ) => a.z - b.z ); if ( out.late ) { ray.intersectObject( m ); m.setGeometryAt( g, small ); } } );
	const c = way === 'sort' ? cam : xr;
	see( c ); m.setGeometryAt( g, big ); see( c ); out.late = true; see( c ); see( c );
	m.setCustomSort( null ); see( cam ); see( cam ); m.setVisibleAt( id, false ); see( cam );
	return [ ...out ];

} );

test( 'organs: mixer', T => { const o = new T.Object3D(), k = [ ...Array( 40 ).keys() ], out = []; const c = new T.AnimationClip( 'a', - 1, [ new T.VectorKeyframeTrack( '.position', k, k.flatMap( i => [ i, i * i, 1 ] ) ), new T.QuaternionKeyframeTrack( '.quaternion', k, k.flatMap( i => new T.Quaternion().setFromEuler( new T.Euler( i, i / 2, 0 ) ).toArray() ) ) ] ); const mx = new T.AnimationMixer( o ); const a = mx.clipAction( c ).play(); for ( let i = 0; i < 9; i ++ ) { mx.update( .37 ); if ( i === 5 ) a.setEffectiveWeight( .5 ); out.push( ...o.position.toArray(), ...o.quaternion.toArray() ); } return out; } );
test( 'organs: skinning', T => { const bones = [], out = []; for ( let i = 0; i < 30; i ++ ) { const b = new T.Bone(); b.position.y = 1; if ( i > 0 ) bones[ i - 1 ].add( b ); bones.push( b ); } bones[ 0 ].updateMatrixWorld(); const g = new T.CylinderGeometry( 1, 1, 10, 9, 30 ), n = g.attributes.position.count; g.setAttribute( 'skinIndex', new T.Uint16BufferAttribute( Array.from( { length: n * 4 }, ( _, i ) => ( i * 7 ) % 30 ), 4 ) ); g.setAttribute( 'skinWeight', new T.Float32BufferAttribute( Array.from( { length: n * 4 }, ( _, i ) => ( i % 4 === 0 ? .7 : .1 ) ), 4 ) ); const m = new T.SkinnedMesh( g ), s = new T.Skeleton( bones ); m.add( bones[ 0 ] ); m.bind( s ); for ( let f = 0; f < 3; f ++ ) { bones[ 3 ].rotation.x += .3; m.updateMatrixWorld(); if ( f === 1 ) bones[ 5 ].matrixWorld.elements[ 12 ] = 9; s.update(); m.computeBoundingSphere(); out.push( sum( s.boneMatrices ), fx( m.boundingSphere.radius ) ); } return out; } );
test( 'organs: 5000 objects', T => { const s = new T.Scene(), os = []; for ( let i = 0; i < 5000; i ++ ) { const o = new T.Object3D(); o.position.set( i, 1, 2 ); o.rotation.x = i; ( i % 7 ? os[ i - 1 ] : s ).add( o ); os.push( o ); } s.updateMatrixWorld(); return sum( os.flatMap( o => o.matrixWorld.elements ) ); } );
test( 'organs: render, shadows', T => { const w = scene( T, { n: 300, shadows: true } ), out = []; for ( let i = 0; i < 4; i ++ ) { w.s.rotation.y += .1; out.push( w.frame() ); } return out; } );
test( 'organs: batched', T => { const { r, log } = renderer( T ), s = new T.Scene(), c = new T.PerspectiveCamera( 60, 1.6, .1, 100 ); c.position.z = 20; const o = new T.BatchedMesh( 300, 5000, 9000, new T.MeshBasicMaterial() ), id = o.addGeometry( new T.SphereGeometry( .4, 12, 8 ) ); for ( let i = 0; i < 300; i ++ ) o.setMatrixAt( o.addInstance( id ), new T.Matrix4().makeTranslation( i % 40 - 20, i / 40, 0 ) ); s.add( o ); r.render( s, c ); o.computeBoundingSphere(); return [ log.filter( e => /^multi/.test( e[ 0 ] ) ).map( e => [ e[ e.length - 1 ] ] ), fx( o.boundingSphere.radius ), new T.Raycaster( new T.Vector3( 0, 1, 9 ), new T.Vector3( 0, 0, - 1 ) ).intersectObject( o ).map( h => h.batchId ) ]; } );

if ( high > 0 ) { // the arenas' first blocks, then what is reserved here (untouched pages), then everything the cases allocate

	new B.Object3D().updateMatrixWorld();
	for ( let left = high; left > 0; left -= 256 ) slab.mallocRaw( Math.min( left, 256 ) * 1048576 );

}

let bad = 0, n = 0;

for ( const [ name, f ] of CASES ) {

	if ( ! name.includes( only ) ) continue;
	n ++;
	const [ a, b ] = [ A, B ].map( T => { const w = console.warn, e = console.error; console.warn = console.error = () => {}; try { return JSON.stringify( f( T ) ); } catch ( x ) { return 'THROWS ' + x.message; } finally { console.warn = w; console.error = e; } } );
	if ( verbose ) console.log( ( a === b ? 'same   ' : 'DIFFERS' ) + ' ' + name + ' ' + a.slice( 0, 160 ) );
	if ( a === b ) { if ( a.startsWith( 'THROWS' ) ) { bad ++; console.log( `${name}: throws in both, so it tests nothing: ${a}` ); } continue; }
	bad ++;
	let i = 0; while ( a[ i ] === b[ i ] ) i ++;
	console.log( `${name}: DIFFERS at ${i}\n  r187 ${a.slice( Math.max( 0, i - 40 ), i + 120 )}\n  3rs  ${b.slice( Math.max( 0, i - 40 ), i + 120 )}` );

}

// ---- only here: what the arrays cost, and addresses above 2 GiB
if ( only === '' ) {

	const say = m => { bad ++; console.log( m ); };
	const { kOrder } = await import( pathToFileURL( path.join( subject, 'src/wasm/slab.js' ) ).href );
	const w = scene( B, { nested: true, barrier: true } ), d = reactive( { gr: w.gr, box: w.os[ 1 ] } ), stamps = new Set();
	for ( let i = 0; i < 6; i ++ ) { d.gr.children.length; d.box.parent.children[ 3 ].position.x += 1; d.box.position.x += 1; w.frame(); if ( i > 1 ) stamps.add( w.s[ kOrder ].stamp ); }
	if ( stamps.size !== 1 || w.s[ kOrder ].kids.i.length === 0 ) say( 'an array read through a proxy: the order is made again every frame, or the array is not watched' );

	// tracks that three's JS evaluates for a reason of three's own (a smooth one with one key): the kernel applies them, and does the rest
	{

		const { coverage } = await import( pathToFileURL( path.join( subject, 'src/wasm/anim.js' ) ).href ), o = new B.Object3D(), m = new B.AnimationMixer( o );
		m.clipAction( new B.AnimationClip( 'c', 1, [ new B.VectorKeyframeTrack( '.position', [ 0 ], [ 1, 2, 3 ], B.InterpolateSmooth ), new B.VectorKeyframeTrack( '.scale', [ 0, 1 ], [ 1, 1, 1, 2, 2, 2 ] ) ] ) ).play();
		m.update( .1 );
		const handled = coverage.handled, declined = coverage.declined; m.update( .1 );
		if ( coverage.handled - handled !== 3 || coverage.declined - declined !== 1 ) say( `a smooth track with one key: the kernel did ${ coverage.handled - handled } of 3, JS ${ coverage.declined - declined } of 1` );

	}

	// an address above 2 GiB is negative after `>> n`, `& n` or `| 0`: shifts in the glue are unsigned, and what is rounded with `& ~` is made unsigned again
	for ( const f of fs.readdirSync( path.join( subject, 'src/wasm' ) ) ) if ( f.endsWith( '.js' ) && ! f.endsWith( '.wasm.js' ) ) fs.readFileSync( path.join( subject, 'src/wasm', f ), 'utf8' ).split( '\n' ).forEach( ( l, i ) => {

		const code = l.replace( /\/\/ .*$/, '' );
		if ( /[^>]>>=?[^>=]/.test( code ) ) say( `src/wasm/${f}:${i + 1}: signed shift: ${l.trim()}` );
		if ( /& ~ ?\d/.test( code.replace( /& ~ ?\d+ ?\) ?>>> ?\d/g, '' ) ) ) say( `src/wasm/${f}:${i + 1}: rounded to a signed number: ${l.trim()}` );

	} );

}

if ( only === '' ) { const idle = globalThis.__kernelCalls.idle( globalThis.__kernelCalls.take(), [ 'seam', 'cull', 'submit' ] ); if ( idle !== '' ) { bad ++; console.log( idle ); } }
console.log( `children${process.env.SHIPPED ? ', sizes as shipped' : ''}: ${n} cases${high > 0 ? `, blocks above ${high} MiB` : ''}, ${bad} different; ${( slab.memory.buffer.byteLength / 1048576 ).toFixed( 0 )} MiB of slab memory` );
if ( ! process.env.SHIPPED && high === 0 ) bad += await new Promise( done => {

	const p = spawn( process.execPath, [ fileURLToPath( import.meta.url ), ...args ], { env: { ...process.env, SHIPPED: '1' } } );
	p.stdout.on( 'data', d => process.stdout.write( String( d ) ) ); p.stderr.on( 'data', d => process.stdout.write( String( d ) ) );
	p.on( 'close', code => done( code === 0 ? 0 : 1 ) );

} );
process.exit( bad > 0 ? 1 : 0 );
