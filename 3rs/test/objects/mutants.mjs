// Teeth of run.mjs: each mutant takes one of the fixes out of a copy of src/; the cases must then differ from r187.
//   node 3rs/test/objects/mutants.mjs [part of a name]        Exit 0 when the unchanged copy passes and every mutant is caught.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname( fileURLToPath( import.meta.url ) ), tree = path.resolve( here, '../../..' ), only = process.argv[ 2 ] || '';
const S = 'src/wasm/slab.js', C = 'src/wasm/cull.js', M = 'src/wasm/submit.js', H = 'src/wasm/shadow.js', A = 'src/wasm/anim.js', V = 'src/wasm/mv.js', B = 'src/wasm/bind.js', O = 'src/core/Object3D.js';

const MUTANTS = [ // what is broken, file, from, to (from and to: one text or several), the cases that see it
	[ 'second copy: its model-view matrix in the draw', V, '// one load from the object (a draw loop sees many classes); the rest from the handle\n\tif ( h === undefined ) return o[ kMV ] || o.modelViewMatrix;', '\n\tif ( h === undefined ) return o[ kMV ] || newMV( o );', 'copy: mesh' ],
	[ 'second copy: its model-view matrix in the upload', V, 'const h = o[ kSlot ];\n\tif ( h === undefined ) return o[ kMV ] || o.modelViewMatrix;', 'const h = o[ kSlot ];\n\tif ( h === undefined ) return o[ kMV ] || newMV( o );', 'copy: mesh' ],
	[ 'second copy: its normal matrix', V, 'return o[ kNM ] || o.normalMatrix;', 'return o[ kNM ];', 'copy: mesh' ],
	[ 'second copy: two geometries with one id share a binding state', B, 'if ( state.b !== null ) clear( state.b );\n\tif ( quiet === false ) return;', 'if ( quiet === false ) { if ( state.b !== null ) clear( state.b ); return; }', 'copy: ' ],
	...[ 'matrixAutoUpdate', 'matrixWorldAutoUpdate', 'pivot', 'matrix', 'matrixWorld' ].map( f => [ 'class field ' + f, S, `( hasOwn.call( o, '${f}' ) &&`, '( false &&', 'field: ' + f ] ),
	[ 'class field matrixWorldNeedsUpdate', S, '( hasOwn.call( o, \'matrixWorldNeedsUpdate\' ) &&', '( false &&', 'field: an object on' ],
	[ 'class fields: an object new in an order is not looked at', S, '( attached === true || t !== null ) && ownFields', 't !== null && ownFields', 'field: fields after' ],
	[ 'class fields: updateMatrix() does not see a pivot', S, 'if ( o[ kPivot ] !== null ) return false; // a class field', '// a class field', 'field: pivot, first updateMatrix' ],
	[ 'class fields: an accessor in between is not noticed', S, 'if ( key === undefined ? p !== _base3D : q.get.call( o ) !== o[ key ] ) return false;', '', 'field: matrixAutoUpdate over' ],
	[ 'class fields: a read-only one is taken for one of ours', S, 'if ( d === undefined || d.writable !== true || d.configurable !== true ) return false;', 'if ( d === undefined ) return false;', 'field: defineProperty' ],
	[ 'class fields: value given to the accessor is lost', S, 'if ( Reflect.deleteProperty( o, name ) === false ) return false;\n\to[ name ] = d.value;', 'if ( Reflect.deleteProperty( o, name ) === false ) return false;', 'field: visible' ],
	[ 'class fields: a class that answers the name itself', S, '( ok === undefined ? checkClass( proto ) : ok ) === false ||', '', 'field: matrix flags' ],
	[ 'one matrixWorld: the owner in a tree', S, 'if ( _shared !== null ) checkShared( child );\n\n\t\tif ( isBarrier', '\n\t\tif ( isBarrier', 'one matrixWorld' ],
	[ 'one matrixWorld: the owner is the root', S, 'if ( _shared !== null ) checkShared( root );', '', 'one matrixWorld' ],
	[ 'one matrixWorld: the tree is not ordered again', S, '( _shared || ( _shared = new WeakSet() ) ).add( v );\n\ttreeChanged( o );', '( _shared || ( _shared = new WeakSet() ) ).add( v );', 'one matrixWorld' ],
	[ 'one matrixWorld: Object.create', S, '\tshareWorld( source, source.matrixWorld );\n', '', 'one matrixWorld' ],
	[ 'a matrix that is the matrixWorld of another: in a tree', S, 'if ( _given !== null && child[ kI ] !== undefined ) checkGiven( child );', '', 'a matrix that is' ],
	[ 'a matrix that is the matrixWorld of another: below a JS-driven child', S, 'if ( _given !== null ) checkGiven( child ); walkListed', 'walkListed', 'a matrix that is' ],
	[ 'a matrix that is the matrixWorld of another: the owner came first', S, 'if ( _again === true ) return buildInto( root, c, true );', '', 'a matrix that is' ],
	[ 'a matrix that is the matrixWorld of another: the flag set later', O, 'if ( v && this[ kForeign ] === true && ( FLAG_BYTES[ this[ kF ] ] & F_AUTO ) === 0 ) treeChanged( this ); ', '', 'a matrix that is' ],
	[ 'class field matrixWorld: a ray before any update', S, "if ( h.wv === - 1 && hasOwn.call( o, 'matrixWorld' ) && ownFields( o ) === false ) return o.matrixWorld; // read before any update\n\t\t\tout16( m.elements, h.x + XF_WORLD ); h.wv = v;\n\n\t\t}\n\n\t}\n\n\treturn m;\n\n}\n\n/**\n * worldOf for", "out16( m.elements, h.x + XF_WORLD ); h.wv = v;\n\n\t\t}\n\n\t}\n\n\treturn m;\n\n}\n\n/**\n * worldOf for", 'class field matrixWorld' ],
	[ 'class field matrixWorld: another matrix given first', S, 'treeChanged( o );\n\townFields( o );', 'treeChanged( o );', 'class field matrixWorld' ],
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
	[ 'a computeBoundingSphere of the user\'s', C, 'const bounds = ownBounds( o );', 'const bounds = false;', 'computeBoundingSphere' ],
	[ 'a computeBoundingSphere of the user\'s, in a class', C, 'own = n !== 1;', 'own = false;', 'computeBoundingSphere' ],
	[ 'a getter of a hidden mesh throws', C, 'renderUnsync( depth ); t.drop(); cullStats.stock ++; coverage.declined ++; return 0;\n\n\t}\n', 'throw e;\n\n\t}\n', 'a hidden mesh' ],
];

const copy = fs.mkdtempSync( path.join( os.tmpdir(), '3rs-objects-mutant-' ) );
fs.cpSync( path.join( tree, 'src' ), path.join( copy, 'src' ), { recursive: true } );
fs.copyFileSync( path.join( tree, 'package.json' ), path.join( copy, 'package.json' ) );
const play = part => { const r = spawnSync( process.execPath, [ path.join( here, 'run.mjs' ), ...( part ? [ part ] : [] ), '--tree', copy ], { encoding: 'utf8', maxBuffer: 1 << 28 } ); return { ok: r.status === 0, what: ( r.stdout.match( /^FAIL .*?(?=: line|: the|$)/m ) || [ r.stderr.slice( 0, 200 ) ] )[ 0 ], n: Number( ( r.stdout.match( /objects: (\d+) cases/ ) || [] )[ 1 ] || 0 ) }; };
let bad = 0, caught = 0, n = 0;

try {

	const r0 = play( '' );
	console.log( `unchanged: ${r0.ok ? 'passes' : 'FAILS ' + r0.what}` );
	if ( ! r0.ok ) bad ++;

	for ( const [ what, file, from, to, part ] of MUTANTS ) {

		if ( ! what.includes( only ) ) continue;
		const src = fs.readFileSync( path.join( tree, file ), 'utf8' ), froms = [ from ].flat(), tos = [ to ].flat();
		n ++;
		if ( froms.some( t => src.split( t ).length !== 2 ) ) { console.log( `${what}: the text to change is not there exactly once` ); bad ++; continue; }
		fs.writeFileSync( path.join( copy, file ), froms.reduce( ( t, x, i ) => t.replace( x, () => tos[ i ] ), src ) );
		const r = play( part );
		fs.writeFileSync( path.join( copy, file ), src );
		if ( ! r.ok ) caught ++; else bad ++;
		console.log( `${what}: ${r.ok ? 'MISSED' : 'caught by ' + r.what}${r.n === 0 ? ' (no case ran)' : ''}` );

	}

} finally { fs.rmSync( copy, { recursive: true, force: true } ); }

console.log( `${caught} of ${n} mutants caught` );
process.exit( bad > 0 ? 1 : 0 );
