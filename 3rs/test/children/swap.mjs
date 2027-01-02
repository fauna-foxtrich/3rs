// An object whose `children` is replaced by another array and put back, as an app does it that draws a short list of its scene for an
// effect and then the whole again (slab.js kidsReplaced keeps the order of the array that went). Random programs of swaps mixed
// with everything that can change a tree meanwhile, on pristine stock three and on this tree over the fake WebGL of ../first-touch:
// same GL calls, hits, matrices and errors. Then what the results do not show: how often orders are made, and what is let go of.
//   node 3rs/test/children/swap.mjs [--tree DIR] [--cases 3000] [--seed 1] [--one SEED] [--steps N]
import path from 'node:path';
import v8 from 'node:v8';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { makeGL } from '../first-touch/gl.mjs';
import { STOCK_REVISION, pristine } from '../../stock.mjs';

v8.setFlagsFromString( '--expose-gc' );
const gc = ( await import( 'node:vm' ) ).runInNewContext( 'gc' );
const args = process.argv.slice( 2 ), opt = ( k, d ) => { const i = args.indexOf( '--' + k ); return i < 0 ? d : args[ i + 1 ]; };
const subject = path.resolve( opt( 'tree', path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '../../..' ) ) );
const one = opt( 'one', null ), cases = one !== null ? 1 : Number( opt( 'cases', 3000 ) ), seed0 = Number( one ?? opt( 'seed', 1 ) ), upTo = Number( opt( 'steps', Infinity ) );

globalThis.__3RS = { alwaysWasm: true };
const A = await import( pathToFileURL( path.join( pristine(), 'src/Three.js' ) ).href );
const B = await import( pathToFileURL( path.join( subject, 'src/Three.js' ) ).href );
if ( A === B || A.REVISION !== STOCK_REVISION ) throw new Error( 'pristine stock three did not load' );
const { slab, asideStats } = await import( pathToFileURL( path.join( subject, 'src/wasm/slab.js' ) ).href );
for ( const T of [ A, B ] ) T.setConsoleFunction?.( () => {} );

const rng = s => () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul( s ^ s >>> 15, 1 | s ); t = t + Math.imul( t ^ t >>> 7, 61 | t ) ^ t; return ( ( t ^ t >>> 14 ) >>> 0 ) / 4294967296; };

// ---- programs: [ op, numbers ]. Object 0 is the scene, 1 to 7 groups, then meshes; x goes below y only if y < x, so no tree is a ring.
const N = 26, GROUPS = 8, LISTS = 4;
const OPS = { swap: 20, back: 24, fresh: 6, swapGroup: 5, edit: 5, add: 5, remove: 4, attach: 2, clear: 1, parent: 2, hold: 3, editHeld: 3, world: 3, writeWorld: 2, local: 1, move: 8, flag: 2, auto: 1, visible: 2, matrix: 1, pivot: 1, own: 2, before: 1, geometry: 2, render: 22, update: 4, worldOne: 2, ray: 3, other: 2, tick: 4, dispose: 1 };
const BAG = Object.entries( OPS ).flatMap( ( [ k, n ] ) => Array( n ).fill( k ) );

function program( seed ) {

	const r = rng( seed ), int = n => Math.floor( r() * n ), pair = () => { const x = 1 + int( N - 1 ); return [ int( Math.min( x, r() < .8 ? GROUPS : x ) ), x ]; };
	const op = depth => {

		const k = BAG[ int( BAG.length ) ], [ y, x ] = pair();
		const o = [ k, x, y, int( LISTS ), int( 1000 ), r() ];
		if ( ( k === 'own' || k === 'before' ) && depth === 0 ) o.push( Array.from( { length: 1 + int( 3 ) }, () => op( 1 ) ) );
		return o;

	};
	return { parents: Array.from( { length: N }, ( _, i ) => i === 0 ? - 1 : r() < .5 ? 0 : int( Math.min( i, GROUPS ) ) ), lists: Array.from( { length: LISTS }, () => Array.from( { length: int( 7 ) }, () => 1 + int( N - 1 ) ) ),
		groupLists: Array.from( { length: LISTS }, () => Array.from( { length: int( 4 ) }, () => GROUPS + int( N - GROUPS ) ) ), steps: Array.from( { length: 20 + int( 40 ) }, () => op( 0 ) ) };

}

const bits = a => { let h = 7; for ( const v of a ) h = ( Math.imul( h, 31 ) + Math.round( Math.fround( v ) * 65536 ) ) | 0; return h; };

async function play( T, P ) {

	const out = [], log = [], canvas = { width: 320, height: 200, style: {}, addEventListener() {}, removeEventListener() {}, getContext() { return null; } };
	const renderer = new T.WebGLRenderer( { canvas, context: makeGL( log, canvas ) } ), camera = new T.PerspectiveCamera( 60, 1.6, .1, 100 ); camera.position.z = 12;
	const geos = [ new T.BoxGeometry(), new T.BoxGeometry( 2, 1, 1 ) ], mats = [ new T.MeshBasicMaterial(), new T.MeshLambertMaterial() ];
	const os = Array.from( { length: N }, ( _, i ) => { const o = i === 0 ? new T.Scene() : i < GROUPS ? new T.Group() : new T.Mesh( geos[ i % 2 ], mats[ i >> 1 & 1 ] ); o.name = String( i ); if ( i > 0 ) o.position.set( i % 5 - 2, i % 7 - 3, i % 3 ); return o; } );
	os.forEach( ( o, i ) => { if ( i > 0 ) os[ P.parents[ i ] ].add( o ); } );
	const other = new T.Scene(), scene = os[ 0 ], held = [], worlds = [];
	other.position.set( 1, 2, 3 ); other.updateMatrixWorld();
	let all = null, lists = P.lists.map( l => l.map( i => os[ i ] ) ), depth = 0;
	const groupLists = P.groupLists.map( l => l.map( i => os[ i ] ) ), groupAll = new Map(), caster = new T.Raycaster();

	const run = ( [ k, x, y, l, n, f, body ] ) => {

		const X = os[ x ], Y = os[ y ], mine = body !== undefined ? () => { if ( depth > 1 ) return; depth ++; try { body.forEach( run ); } finally { depth --; } } : null;

		switch ( k ) {

			case 'swap': if ( all === null ) all = scene.children; scene.children = lists[ l ]; break;
			case 'back': if ( all !== null ) scene.children = all; break;
			case 'fresh': if ( all === null ) all = scene.children; scene.children = all.filter( ( _, i ) => ( n >> i % 9 & 1 ) === 1 ); break;
			case 'swapGroup': { const g = 1 + n % ( GROUPS - 1 ), G = os[ g ]; if ( groupAll.has( g ) ) { G.children = groupAll.get( g ); groupAll.delete( g ); } else { groupAll.set( g, G.children ); G.children = groupLists[ l ]; } break; }
			case 'edit': { const a = f < .4 && all !== null ? all : lists[ l ]; if ( n % 3 === 0 ) a.push( X ); else if ( n % 3 === 1 ) a.splice( n % ( a.length + 1 ), 1 ); else a.reverse(); break; }
			case 'add': Y.add( X ); break;
			case 'attach': Y.attach( X ); break;
			case 'remove': if ( n % 2 ) X.removeFromParent(); else scene.remove( X ); break;
			case 'clear': Y.clear(); break;
			case 'parent': X.parent = n % 4 === 0 ? null : n % 4 === 1 ? other : Y; break;
			case 'hold': held.push( [ y, Y.children ] ); break;
			case 'editHeld': if ( held.length > 0 ) { const [ i, a ] = held[ n % held.length ]; if ( x > i && f < .5 ) a.push( X ); else a.splice( n % ( a.length + 1 ), 1 ); } break;
			case 'world': worlds.push( X.matrixWorld ); out.push( bits( X.matrixWorld.elements ) ); break;
			case 'writeWorld': if ( worlds.length > 0 ) worlds[ n % worlds.length ].elements[ 12 ] += f; break;
			case 'local': X.matrix.elements[ 13 ] += f; break;
			case 'move': X.position.x += f - .5; X.rotation.z += f; break;
			case 'flag': Y.matrixWorldNeedsUpdate = true; break;
			case 'auto': X.matrixAutoUpdate = n % 2 === 0; break;
			case 'visible': X.visible = n % 3 !== 0; break;
			case 'matrix': X.matrix = new T.Matrix4().makeTranslation( f, 1, 0 ); break;
			case 'pivot': X.pivot = n % 2 ? new T.Vector3( f, 0, 1 ) : null; break;
			case 'own': { const was = T.Object3D.prototype.updateMatrixWorld; X.updateMatrixWorld = function ( force ) { if ( f < .5 ) mine(); was.call( this, force ); if ( f >= .5 ) mine(); }; break; }
			case 'before': X.onBeforeRender = mine; break;
			case 'geometry': if ( X.isMesh ) { X.geometry = geos[ n & 1 ]; X.material = mats[ n >> 1 & 1 ]; } break;
			case 'render': { const at = log.length; renderer.render( scene, camera ); out.push( log.length - at ); break; }
			case 'update': scene.updateMatrixWorld( n % 4 === 0 ); break;
			case 'worldOne': X.updateWorldMatrix( n % 2 === 0, n % 3 === 0 ); break;
			case 'ray': caster.set( new T.Vector3( f * 6 - 3, n % 7 - 3, 9 ), new T.Vector3( 0, 0, - 1 ) ); out.push( caster.intersectObject( scene, true ).map( h => h.object.name + h.distance.toFixed( 6 ) ).join() ); break;
			case 'other': if ( n % 2 ) other.add( X ); renderer.render( other, camera ); break;
			case 'dispose': if ( n % 2 ) geos[ n >> 1 & 1 ].dispose(); else mats[ n >> 1 & 1 ].dispose(); break;

		}

	};

	for ( const s of P.steps.slice( 0, upTo ) ) {

		if ( s[ 0 ] === 'tick' ) await null; // the code that swapped has returned
		const at = log.length;
		try { run( s ); } catch ( e ) { out.push( e.message ); }
		out.push( s[ 0 ], log.length - at, ...log.slice( at ).filter( e => /^(draw|uniform)/.test( e[ 0 ] ) ).map( e => e.map( v => v !== null && typeof v === 'object' && v.length > 0 ? bits( v ) : typeof v === 'object' ? '' : v ).join() ) );

	}

	out.push( 'end', ...os.map( o => bits( o.matrixWorld.elements ) + ':' + o.children.map( c => c && c.name ) ) );
	renderer.dispose();
	return out;

}

let bad = 0, at = 0;

for ( let seed = seed0; seed < seed0 + cases && bad < 5; seed ++ ) {

	if ( seed % 100 === 0 ) await new Promise( f => setTimeout( f ) ); // what is collected is taken off the books between tasks
	const P = program( seed ), a = await play( A, P ), b = await play( B, P );
	at = a.findIndex( ( v, i ) => v !== b[ i ] );
	if ( at === - 1 && a.length === b.length ) continue;
	bad ++;
	console.log( `seed ${seed}: different at ${at} (after ${a.slice( 0, at ).filter( v => v in OPS ).slice( - 6 ).join( ' ' )}): ${a[ at ]} | ${b[ at ]}` );
	if ( one !== null ) console.log( P.steps.map( s => JSON.stringify( s ) ).join( '\n' ) );

}

console.log( `swap: ${cases} programs, ${bad} different; ${asideStats.kept} orders set aside, ${asideStats.back} taken back, ${asideStats.evicted} given up for another` );

// ---- what the results do not show. made( f ): how many orders f has made, of any tree (each has the next number)
if ( one === null ) {

	const T = B, probe = new T.Object3D(); probe.add( new T.Object3D() );
	const stamp = () => { probe.children[ 0 ].position.x ++; slab.treeChanged( probe ); return slab.orderOf( probe ).stamp; };
	const made = f => { const s = stamp(); f(); return stamp() - s - 1; };
	const expect = ( what, got, want ) => { const ok = got === want; if ( ! ok ) bad ++; console.log( `${ok ? 'ok  ' : 'BAD '} ${what}: ${got}${ok ? '' : ', expected ' + want}` ); };
	const world = ( n = 100 ) => { const s = new T.Scene(), g = new T.Group(); s.add( g ); for ( let i = 0; i < n; i ++ ) ( i % 2 ? g : s ).add( new T.Object3D() ); s.updateMatrixWorld(); const all = s.children; s.updateMatrixWorld(); return { s, g, all, some: all.slice( 1, 5 ), up: () => s.updateMatrixWorld() }; };
	const swap = ( w, list, mid = () => {} ) => { w.s.children = list; w.up(); mid(); w.s.children = w.all; w.up(); };
	await null;

	{ const w = world(); expect( 'a list and back, five times: the list once, the scene not at all', made( () => { for ( let i = 0; i < 5; i ++ ) swap( w, w.some ); } ), 1 ); }
	{ const w = world(); expect( 'five lists in turn: each once', made( () => { for ( let i = 0; i < 5; i ++ ) swap( w, w.all.slice( i, i + 3 ) ); } ), 5 ); }
	{ const w = world(); expect( 'six lists without going back: the largest order is the one kept', made( () => { for ( let i = 0; i < 6; i ++ ) { w.s.children = w.all.slice( i, i + 3 ); w.up(); } w.s.children = w.all; w.up(); } ), 6 ); }
	{ const w = world(), v = world(); expect( 'another tree changes meanwhile', made( () => swap( w, w.some, () => v.g.add( new T.Object3D() ) ) ), 1 ); }
	{ const w = world(); expect( 'the same tree changes meanwhile', made( () => swap( w, w.some, () => w.g.add( new T.Object3D() ) ) ), 2 ); }
	{ const w = world(); w.up(); const top = new T.Group(); top.add( w.s ); top.updateMatrixWorld(); expect( 'an order further up is made again each time', made( () => { w.s.children = w.some; top.updateMatrixWorld(); w.s.children = w.all; top.updateMatrixWorld(); } ), 2 ); }
	{ const w = world(); globalThis.__3RS.off = [ 'asides' ]; expect( 'switched off', made( () => swap( w, w.some ) ), 2 ); globalThis.__3RS.off = undefined; }
	{ const w = world(); w.s.children = w.some; w.up(); await null; expect( 'put back only after the code has returned', made( () => { w.s.children = w.all; w.up(); } ), 1 ); }
	{ const w = world(), r = new T.WebGLRenderer( { canvas: { width: 9, height: 9, style: {}, addEventListener() {}, removeEventListener() {} }, context: makeGL( [], {} ) } ), c = new T.PerspectiveCamera(), { cullStats } = await import( pathToFileURL( path.join( subject, 'src/wasm/cull.js' ) ).href );
		const m = new T.Mesh( new T.BoxGeometry(), new T.MeshBasicMaterial() ); for ( let i = 0; i < 60; i ++ ) w.s.add( m.clone() ); r.render( w.s, c ); await null;
		const some = w.all.slice( - 30 ), b = cullStats.builds; for ( let i = 0; i < 5; i ++ ) { w.s.children = some; r.render( w.s, c ); w.s.children = w.all; r.render( w.s, c ); } expect( 'what the visibility organ made of an order is kept with it', cullStats.builds - b, 1 ); }

	// taken by another tree while the array of the moment does not name it: the old array still does, but it moves with its new parent
	for ( const how of [ 'add', 'attach' ] ) { const [ a, b ] = [ A, B ].map( T => { const s = new T.Scene(), other = new T.Scene(), x = new T.Object3D(); other.position.x = 5; s.add( x, new T.Object3D(), new T.Object3D() ); s.updateMatrixWorld();
		const all = s.children; s.updateMatrixWorld(); s.children = all.slice( 1 ); s.updateMatrixWorld(); other[ how ]( x ); s.children = all; x.position.x = 1; s.position.y = 2; s.updateMatrixWorld(); return x.matrixWorld.elements.join(); } );
		expect( `${how}() to another tree meanwhile: as in stock`, b, a ); }

	// through a deep Proxy (Vue's reactive state), on an object made with Object.create, and the matrices another root's pass moved
	{ const deep = o => o === null || typeof o !== 'object' || ArrayBuffer.isView( o ) ? o : new Proxy( o, { get: ( t, k ) => { const v = Reflect.get( t, k, t ), d = Object.getOwnPropertyDescriptor( t, k ); return d !== undefined && d.configurable === false && d.writable === false ? v : deep( v ); } } );
		const w = world(), p = deep( w.s ), kOrder = Object.getOwnPropertySymbols( w.s ).find( k => k.description === '3rs_order' ), c = w.s[ kOrder ]; p.children = w.some; w.up(); p.children = w.all; w.up();
		expect( 'through a deep Proxy: the record stays the plain one', w.s[ kOrder ] === c, true ); }
	{ const w = world(), x = Object.create( w.s ), n = made( () => { x.children = w.some; w.up(); } ); expect( 'an object made from the scene has its own list, and the scene its order', n <= 1 && w.s.children === w.all && slab.orderOf( w.s ).count === 102, true ); }

	// the memory of orders: what is set aside and not taken back is given back at once
	{ const w = world( 3000 ), list = () => w.all.slice( 0, 1200 ); w.s.children = list(); w.up(); await null; const p0 = slab.alloc( 4096 ), m = slab.memory.buffer.byteLength; slab.free( p0 );
		for ( let i = 0; i < 4000; i ++ ) { w.s.children = list(); w.up(); if ( i % 50 === 0 ) await null; } const grew = ( slab.memory.buffer.byteLength - m ) / 1048576; expect( `4000 lists that do not come back: the slab grew by a step at most ( kept, they are about 50 MiB ), ${grew} MiB`, grew < 12, true ); }

	// a list that stays: the old tree can go, and the memory of its order
	const held = ( w, f ) => { const l = [ new WeakRef( w.all[ 2 ] ), new WeakRef( w.g ) ]; f( w ); return l; };
	const keep = world();
	const refs = held( keep, w => { w.s.children = [ new T.Object3D() ]; w.up(); w.all = w.some = w.g = null; } );
	const keep2 = world(), refs2 = held( keep2, w => { w.s.children = []; w.all = w.some = w.g = null; } );
	for ( let i = 0; i < 4; i ++ ) { await new Promise( f => setTimeout( f, 5 ) ); gc(); }
	expect( 'a list that stays: of the old objects still there', refs.filter( r => r.deref() !== undefined ).length, 0 );
	expect( 'an empty one, nothing done since', refs2.filter( r => r.deref() !== undefined ).length, 0 );

}

process.exit( bad > 0 ? 1 : 0 );
