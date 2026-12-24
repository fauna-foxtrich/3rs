// Teeth of run.mjs: each mutant takes one of the fixes out of a copy of src/; the cases must then differ from r187.
//   node 3rs/test/objects/mutants.mjs [part of a name]        Exit 0 when the unchanged copy passes and every mutant is caught.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname( fileURLToPath( import.meta.url ) ), tree = path.resolve( here, '../../..' ), only = process.argv[ 2 ] || '';
const S = 'src/wasm/slab.js', C = 'src/wasm/cull.js', M = 'src/wasm/submit.js', H = 'src/wasm/shadow.js', A = 'src/wasm/anim.js', V = 'src/wasm/mv.js', B = 'src/wasm/bind.js', O = 'src/core/Object3D.js',
	W = 'src/renderers/webgl/WebGLShadowMap.js', R = 'src/wasm/render.js', G = 'src/wasm/geom.js', K = 'src/wasm/raycast.js', T = 'src/wasm/batched.js', P = 'src/objects/BatchedMesh.js';

// What a JS-driven child writes into a matrix above it is read again after its turn (heldAbove, slab.js), which covers most of
// what the two groups marked TWO protect: they lose both.
const TWO = [ 'if ( _ran !== ran && ( nex > 0 || late.m.length > 0 ) ) {', 'if ( false ) {' ];

const MUTANTS = [ // what is broken, file, from, to (from and to: one text or several), the cases that see it, why none does if that is known
	[ 'second copy: its model-view matrix in the draw', V, '// one load from the object (a draw loop sees many classes); the rest from the handle\n\tif ( h === undefined ) return o[ kMV ] || o.modelViewMatrix;', '\n\tif ( h === undefined ) return o[ kMV ] || newMV( o );', 'copy: mesh' ],
	[ 'second copy: its model-view matrix in the upload', V, 'const h = o[ kSlot ];\n\tif ( h === undefined ) return o[ kMV ] || o.modelViewMatrix;', 'const h = o[ kSlot ];\n\tif ( h === undefined ) return o[ kMV ] || newMV( o );', 'copy: mesh' ],
	[ 'second copy: its normal matrix', V, 'return o[ kNM ] || o.normalMatrix;', 'return o[ kNM ];', 'copy: mesh' ],
	[ 'second copy: two geometries with one id share a binding state', B, 'if ( state.b !== null ) clear( state.b );\n\tif ( quiet === false ) return;', 'if ( quiet === false ) { if ( state.b !== null ) clear( state.b ); return; }', 'copy: ' ],
	...[ 'matrixAutoUpdate', 'matrixWorldAutoUpdate', 'pivot', 'matrix', 'matrixWorld' ].map( f => [ 'class field ' + f, S, `( hasOwn.call( o, '${f}' ) &&`, '( false &&', 'field: ' + f ] ),
	[ 'class field matrixWorldNeedsUpdate', S, '( hasOwn.call( o, \'matrixWorldNeedsUpdate\' ) &&', '( false &&', 'field: an object on' ],
	[ 'class fields: an object new in an order is not looked at', S, '( attached === true || t !== null ) && ownFields', 't !== null && ownFields', 'field: fields after' ],
	[ 'class fields: updateMatrix() does not see a pivot', S, 'if ( o[ kPivot ] !== null ) return false; // a class field', '// a class field', 'field: pivot, first updateMatrix' ],
	[ 'class fields: an accessor in between is not noticed', S, 'if ( key === undefined ? p !== _base3D : q.get.call( o ) !== o[ key ] ) return false;', '', 'over an accessor of its own' ],
	[ 'class fields: a read-only one is taken for one of ours', S, 'if ( d === undefined || d.writable !== true || d.configurable !== true ) return false;', 'if ( d === undefined ) return false;', 'field: defineProperty' ],
	[ 'class fields: value given to the accessor is lost', S, 'if ( Reflect.deleteProperty( o, name ) === false ) return false;\n\to[ name ] = d.value;', 'if ( Reflect.deleteProperty( o, name ) === false ) return false;', 'field: visible' ],
	[ 'class fields: a class that answers the name itself', S, '( ok === undefined ? checkClass( proto ) : ok ) === false ||', '', 'field: matrix flags' ],
	[ 'one matrixWorld: the owner in a tree', S, [ 'if ( _shared !== null ) checkShared( child );', TWO[ 0 ] ], [ '', TWO[ 1 ] ], 'one matrixWorld' ],
	[ 'one matrixWorld: the owner is the root', S, [ 'if ( _shared !== null ) checkShared( root );', TWO[ 0 ] ], [ '', TWO[ 1 ] ], 'one matrixWorld' ],
	[ 'one matrixWorld: the tree is not ordered again', S, [ '( _shared || ( _shared = new WeakSet() ) ).add( v );\n\ttreeChanged( o );', TWO[ 0 ] ], [ '( _shared || ( _shared = new WeakSet() ) ).add( v );', TWO[ 1 ] ], 'one matrixWorld' ],
	[ 'one matrixWorld: Object.create', S, [ '\tshareWorld( source, source.matrixWorld );\n', TWO[ 0 ] ], [ '', TWO[ 1 ] ], 'one matrixWorld' ],
	[ 'a matrix that is the matrixWorld of another: in a tree', S, [ 'if ( _given !== null && child[ kI ] !== undefined ) checkGiven( child );', TWO[ 0 ] ], [ '', TWO[ 1 ] ], 'a matrix that is' ],
	[ 'a matrix that is the matrixWorld of another: below a JS-driven child', S, [ 'if ( _given !== null ) checkGiven( child ); walkListed', TWO[ 0 ] ], [ 'walkListed', TWO[ 1 ] ], 'a matrix that is' ],
	[ 'a matrix that is the matrixWorld of another: the owner came first', S, [ 'if ( _again === true ) return buildInto( root, c, true );', TWO[ 0 ] ], [ '', TWO[ 1 ] ], 'a matrix that is' ],
	[ 'a matrix that is the matrixWorld of another: the flag set later', O, 'if ( v && this[ kForeign ] === true && ( FLAG_BYTES[ this[ kF ] ] & F_AUTO ) === 0 ) treeChanged( this ); ', '', 'a matrix that is', 'heldAbove, as for TWO' ],
	[ 'class field matrixWorld: a ray before any update', S, "if ( h.wv === - 1 && hasOwn.call( o, 'matrixWorld' ) && ownFields( o ) === false ) return o.matrixWorld; // read before any update\n\t\t\tout16( m.elements, h.x + XF_WORLD ); h.wv = v;\n\n\t\t}\n\n\t}\n\n\treturn m;\n\n}\n\n/**\n * worldOf for", "out16( m.elements, h.x + XF_WORLD ); h.wv = v;\n\n\t\t}\n\n\t}\n\n\treturn m;\n\n}\n\n/**\n * worldOf for", 'class field matrixWorld' ],
	[ 'layers.test of the user\'s', C, 'if ( o[ kLayers ] && o[ kLayers ].test !== stockLayersTest ) cf |= CF_LAYERS;', '', 'field: layers.test' ],
	[ 'JSON of a rotation', A, 'toJSON: { value: function toJSON() { return { isEuler', 'toJSONx: { value: function toJSON() { return { isEuler', 'JSON' ],
	[ 'JSON of layers', C, 'toJSON: { value:', 'toJSONx: { value:', 'JSON' ],
	[ 'another elements array: the matrix pass', S, [ 'm: [], b: []', 'list.m.push( world ? o[ kMatrixWorld ] : o[ kMatrix ] );' ], [ 'm: [], b: []', 'list.m.push( { elements: ( world ? o[ kMatrixWorld ] : o[ kMatrix ] ).elements } );' ], 'another array' ],
	[ 'another elements array: culling', C, 'e = fastE[ j ] = o[ kMatrixWorld ];', 'e = fastE[ j ] = { elements: o[ kMatrixWorld ].elements };', 'another array' ],
	[ 'a frozen matrix: written although nothing changed, in a tree', S, 'const e = M[ j ].elements; if ( same16( e, B[ j ] ) === false ) out16( e, B[ j ] ); S[ j ] = v; } }\n\n\t\t} else', 'const e = M[ j ].elements; out16( e, B[ j ] ); S[ j ] = v; } }\n\n\t\t} else', 'frozen' ],
	[ 'a frozen matrix: on its own', S, 'if ( ( fl & 1 ) !== 0 || same16( e, b ) === false ) out16( e, b );', 'out16( e, b );', 'frozen' ],
	[ 'a position frozen after updateMatrix()', S, '( t === null || t.p === null || ( Object.isFrozen( t.p ) || Object.isFrozen( t.q ) || Object.isFrozen( t.s ) ) === false ) ) return true;', 'true ) return true;', 'frozen' ],
	[ 'a position frozen before updateMatrix()', S, 'Reflect.set( p, kO, x ); Reflect.set( q, kO, x + XF_QUAT ); Reflect.set( s, kO, x + XF_SCALE );\n\t\treturn h.t = null;', 'throw e;', 'frozen' ],
	[ 'rotation.setFromQuaternion replaced: called late', A, 'if ( U8[ e[ kEStale ] ] !== 0 ) syncEuler( e ); } );', '} );', 'rotation.setFromQuaternion' ],
	[ 'a build inside a build', S, [ '_n = n0; _barriers = b0; _bat = bat0; _bend = bend0; _bup = bup0; _ex = ex0; _objs = objs0; _partial = p0;' ], [ '_objs = null;' ], 'a getter' ],
	[ 'a build inside a build: the scratch', S, 'if ( objs0 !== null ) _scratch = s0;', '', 'a getter' ],
	[ 'a draw throws: the caches of the run (main pass)', M, 'flushThrown(); throw e;', 'throw e;', 'GL throws' ],
	[ 'an upload throws: what GL has is not known (main pass)', M, 'if ( upK !== runK ) for', 'if ( false ) for', 'GL throws' ],
	[ 'a draw throws: the caches of the run (shadow pass)', H, 'if ( r === undefined && pending === true )', 'if ( false )', 'GL throws' ],
	[ 'a computeBoundingSphere of the user\'s', C, 'const bounds = ownTest( o ) || ownBounds( o );', 'const bounds = ownTest( o );', 'computeBoundingSphere' ],
	[ 'a computeBoundingSphere of the user\'s, in a class', C, 'own = n !== 1;', 'own = false;', 'computeBoundingSphere' ],
	[ 'a getter of a hidden mesh throws', C, '} catch ( e ) { good = false; } finally', '} catch ( e ) { throw e; } finally', 'a hidden mesh' ],
	[ 'material.visible in the shadow walk', H, 'if ( ! material.visible ) {', 'if ( material.visible !== true ) {', 'flags: material' ],
	[ 'matrixWorldAutoUpdate: anything true', O, 'setFlag( this, F_WAUTO, v === true );', 'setFlag( this, F_WAUTO, v );', 'flags: matrixWorld' ],
	[ 'a method patched again', O, 'if ( this === o ) { v = w; _methodChanged( o ); }', 'if ( this === o ) v = w;', 'late: update' ],
	[ 'a method patched on the child of an object', O, 'if ( this === o ) { v = w; _methodChanged( o ); } else _ownMethod( this, name, w );', 'v = w; _methodChanged( o );', 'late: update' ],
	[ 'boundingSphere, intersectsFrustum given late', C, 'own( this, name, v ); reclassify( this );', 'own( this, name, v );', 'late: ' ],
	[ 'intersectsFrustum of a class given late', C, 'for ( let i = 0, n = slabStats().next; i < n; i ++ ) U8[ COL.ptr( i ) + R_CF ] &= ~ CF_KINDED;', '', 'late: intersectsFrustum of the class' ],
	[ 'boundingSphere taken back and given again', C, "if ( hasOwn.call( o, 'boundingSphere' ) || o.boundingSphere !== undefined ) {", 'if ( o.boundingSphere !== undefined ) {', 'late: boundingSphere' ],
	[ 'a frustum test that changes a material', C, 'const bounds = ownTest( o ) || ownBounds( o );', 'const bounds = ownBounds( o );', 'late: a frustum test' ],
	[ 'user code in the part of the walk that is three\'s own', C, 'if ( ownTest( object ) || ownBounds( object ) ||', 'if ( false && ownBounds( object ) ||', 'late: the user', 'what brings the walk here ( resume ) has said it already' ],
	[ 'matrix fields before a copy', O, [ 'matrixFields( this ); // 3rs: class fields, before', 'matrixFields( source );' ], [ '//', '' ], 'late: copy' ],
	[ 'more items than the table holds', R, 'if ( opaque.length + transmissive.length + transparent.length > this.cap ) { this.drop(); return false; }', '', 'memory: a sort function that puts' ],
	[ 'instance infos cut off', P, 'batchedLetGo( instanceInfo.pop() )', 'instanceInfo.pop()', 'memory: an instance info' ],
	[ 'the order during a LOD.update', C, [ 'try { updateLods( c, ord, camera ); } finally { ord.busy --; }', 'if ( _lodDone !== null && ( orderOf( scene ) !== ord || c.ordStamp !== ord.stamp || c.bindVersion !== bindVersion ) ) {' ], [ 'ord.busy --; updateLods( c, ord, camera );', 'if ( false ) {' ], 'memory: a LOD' ],
	[ 'the order after the getters', C, [ 'if ( ok === false || userEpoch !== ep || scene[ kOrder ] !== ord || c.ordStamp !== ord.stamp ) {', 'if ( good === false || userEpoch !== ep || scene[ kOrder ] !== ord || c.ordStamp !== ord.stamp || c.bindVersion !== bindVersion ) {' ], [ 'if ( ok === false ) {', 'if ( good === false ) {' ], 'memory: a material getter' ],
	[ 'two culled scenes at once', C, 'if ( _runs !== runs0 ) return false;', '', 'memory: a render inside' ],
	[ 'a fractional index.count', K, '! Number.isInteger( index.count ) || ', '', 'memory: a ray' ],
	[ 'valueOf: layers', C, 'const m = v | 0; MEM_I32[ this[ kP ] ] = m;', 'MEM_I32[ this[ kP ] ] = v;', 'memory: it moves inside a valueOf' ],
	[ 'the draw range', R, 'MEM_F64[ d ] = start; MEM_F64[ d + 1 ] = count;', 'MEM_F64[ d ] = dr.start; MEM_F64[ d + 1 ] = dr.count;', 'memory: it moves each' ],
	[ 'a BatchedMesh disposed of in its sort', T, 'mesh._indirectTexture !== null ? mesh._indirectTexture.image.data : null ]', 'mesh._indirectTexture.image.data ]', 'memory: a sort function that disposes' ],
	[ 'what follows the normals', G, 'unstage( normal.array, np, nv * 12 )', 'unstage( normal.array, np )', 'memory: computeVertexNormals' ],
	[ 'a light leaves the scene to three', C, 'return ( o.isMesh || o.isLine || o.isPoints || o.isSprite ) && !! o.frustumCulled', 'return !! o.frustumCulled', '' ]
];

const copy = fs.mkdtempSync( path.join( os.tmpdir(), '3rs-objects-mutant-' ) );
fs.cpSync( path.join( tree, 'src' ), path.join( copy, 'src' ), { recursive: true } );
fs.copyFileSync( path.join( tree, 'package.json' ), path.join( copy, 'package.json' ) );
const play = part => { const r = spawnSync( process.execPath, [ path.join( here, 'run.mjs' ), ...( part ? [ part ] : [] ), '--tree', copy ], { encoding: 'utf8', maxBuffer: 1 << 28 } ); return { ok: r.status === 0, what: ( r.stdout.match( /^FAIL .*?(?=: line|: the|$)/m ) || [ r.stderr.slice( 0, 200 ) ] )[ 0 ], n: Number( ( r.stdout.match( /objects: (\d+) cases/ ) || [] )[ 1 ] || 0 ) }; };
let bad = 0, caught = 0, n = 0;

try {

	const r0 = play( '' );
	console.log( `unchanged: ${r0.ok ? 'passes' : 'FAILS ' + r0.what}` );
	if ( ! r0.ok || r0.n === 0 ) { bad ++; MUTANTS.length = 0; console.log( 'no mutant was tried' ); } // each would look caught

	for ( const [ what, file, from, to, part, known ] of MUTANTS ) {

		if ( ! what.includes( only ) ) continue;
		const src = fs.readFileSync( path.join( tree, file ), 'utf8' ), froms = [ from ].flat(), tos = [ to ].flat();
		n ++;
		if ( froms.some( t => src.split( t ).length !== 2 ) ) { console.log( `${what}: the text to change is not there exactly once` ); bad ++; continue; }
		fs.writeFileSync( path.join( copy, file ), froms.reduce( ( t, x, i ) => t.replace( x, () => tos[ i ] ), src ) );
		const r = play( part );
		fs.writeFileSync( path.join( copy, file ), src );
		if ( ! r.ok && r.n > 0 ) caught ++; else if ( r.n === 0 || known === undefined ) bad ++;
		console.log( `${what}: ${r.n === 0 ? 'NO RESULT (no case ran, or the run did not reach its end) ' + r.what : r.ok ? 'MISSED' + ( known ? ` (known: ${known})` : '' ) : 'caught by ' + r.what}` );

	}

} finally { fs.rmSync( copy, { recursive: true, force: true } ); }

console.log( `${caught} of ${n} mutants caught` );
process.exit( bad > 0 ? 1 : 0 );
