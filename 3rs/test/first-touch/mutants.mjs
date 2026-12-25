// Teeth of the first-touch differential: each mutant takes out one thing that makes 3rs notice WHEN user code acts.
// The mutant goes into a copy of src/; the fixed cases, or else the random programs, must then differ from r187. Exit 0
// when the unchanged copy passes and every mutant is caught, but for those marked `missed` with the reason.
//   node 3rs/test/first-touch/mutants.mjs [--jobs 1] [--cases 1500] [--seed 1] [--only text]
//        --nocases: the random programs alone, to see that they catch a mutant without the fixed cases; --news: the mutants of mutants-news.mjs only
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { PORT_MUTANTS } from './mutants-ports.mjs';
import { NEWS_MUTANTS } from './mutants-news.mjs';
const here = path.dirname( fileURLToPath( import.meta.url ) ), tree = path.resolve( here, '../../..' );
const opt = ( k, d ) => { const i = process.argv.indexOf( '--' + k ); return i < 0 ? d : process.argv[ i + 1 ]; };
const W = 'src/wasm/', S = W + 'slab.js', C = W + 'cull.js', M = W + 'submit.js', H = W + 'shadow.js', A = W + 'anim.js', R = W + 'raycast.js', B = W + 'batched.js', V = W + 'mv.js', N = W + 'render.js', D = W + 'bind.js';

const MUTANTS = [ // organ, what is broken, file, from, to
	// The bug of override-first-touch.md. Since refreshLate() either half of its fix is enough by itself, so both are taken out;
	// the next one, half of it, has to pass.
	[ 'matrix', 'the old override bug: a world matrix first read inside an override is thrown away', S,
		[ 'if ( isBarrier( a, a.parent ) ) return;', 'refreshLate( c, j > 0 ? bend[ j - 1 ] : 0, at );' ], [ '', 'refreshList( late, 0, late.m.length );' ] ],
	[ 'matrix', 'half of it: listExposed does not stop at an object driven from JS', S, 'if ( isBarrier( a, a.parent ) ) return;', '', 'refreshLate() leaves these alone, nothing can differ' ],
	[ 'matrix', 'a world matrix of an object the pass has gone by is refreshed (B8)', S, 'refreshLate( c, j > 0 ? bend[ j - 1 ] : 0, at );', 'refreshList( late, 0, late.m.length );' ],
	[ 'matrix', 'a matrix handed out after the order was built is not listed', S, '{ listMirror( c.late, o, h, world, - 1 ); if ( doubt ) c.late.doubt = true; }', '{}' ],
	[ 'matrix', 'matrixAutoUpdate / matrixWorldAutoUpdate changed after a quiet frame', S, 'U8[ f ] = n; U8[ ANY ] = 1;', 'U8[ f ] = n;' ],
	[ 'matrix', 'matrix or matrixWorld replaced after the order was built', S, 'h.t.lm = o[ kMatrix ];\n\to[ kForeign ] = true;\n\ttreeChanged( o );', 'h.t.lm = o[ kMatrix ];\n\to[ kForeign ] = true;' ],
	[ 'matrix', 'a write into a handed-out local matrix after a quiet frame', S, 'U8[ f ] = fl | D_LX; U8[ ANY ] = 1;', 'U8[ f ] = fl | D_LX;' ],
	[ 'matrix', 'an override that changes the tree: the pass goes on by its order', S, 'if ( c.version !== allOrders || root[ kOrder ].stamp !== stamp || c.odd === true ||', 'if ( c.odd === true ||' ],
	[ 'matrix', 'an object used by hand before it is in a scene: its transform is not marked when it comes back to the slab', S, '\tt.p[ kO ] = x; t.q[ kO ] = x + XF_QUAT; t.s[ kO ] = x + XF_SCALE;\n\tU8[ h.f ] |= D_TRS;', '\tt.p[ kO ] = x; t.q[ kO ] = x + XF_QUAT; t.s[ kO ] = x + XF_SCALE;', 'the bit is set at birth, and nothing clears it before a pass or an organ settles the object' ],
	[ 'matrix', 'the same: its scale stays behind', S, 'F64[ x + 7 ] = t.sx; F64[ x + 8 ] = t.sy; F64[ x + 9 ] = t.sz;', '' ],
	[ 'matrix', 'the same: a matrix handed out earlier is forgotten', S, 'if ( ( U8[ h.f + 1 ] & X_L ) !== 0 ) t.lm = o[ kMatrix ];', '' ],
	[ 'matrix', 'an override called again by the update that found its matrix shared (B31)', S, 'else _baseUMW.call( root, force );', 'else root.updateMatrixWorld( force );' ],
	[ 'matrix', 'class fields matrix / matrixWorld are not looked at by copy() (B33)', 'src/core/Object3D.js', 'matrixFields( this ); // 3rs: class fields, before', '// before' ],
	[ 'matrix', 'an override writes the world matrix of an object above it (B10)', S, 'absorbWorld( above[ i ], above[ i ][ kSlot ] );', ';' ],
	[ 'matrix', 'the same, its parent only', S, 'if ( q === 0 ) return held;', 'return held;' ],
	[ 'matrix', 'the same, one handed out during the pass', S, 'q !== aboveOf || late.m.length !== aboveLate || c.version !== allOrders', 'q !== aboveOf' ],
	[ 'matrix', 'three\'s own update methods taken by class, not by function', S, '( a === _baseUMW || a[ kThrees ] === true )', '( a === _baseUMW || o.isSkinnedMesh === true || a[ kThrees ] === true )' ],
	[ 'matrix', 'an override below a camera or a SkinnedMesh', S, 'threesOwn( b ) === false ) _ran ++;', 'false ) _ran ++;' ],
	[ 'matrix', 'the same, called by three\'s own loop', 'src/core/Object3D.js', '\t\tif ( children.length > 0 ) mayRunUser(); // 3rs\n\n\t\tfor', '\t\tfor' ],
	[ 'matrix', 'a bindMatrixInverse with methods of the user\'s', S, '!== _M.compose ) _ran ++;', '!== _M.compose ) {}' ],
	[ 'matrix', 'nor by clone(), those of the source (B33)', 'src/core/Object3D.js', 'matrixFields( source );', '' ],
	[ 'matrix', 'nor those of a parent that was never updated itself (B34)', 'src/core/Object3D.js', 'if ( parent !== null ) parentFields( parent );', '' ],
	[ 'programs', 'a material\'s programs looked up before customProgramCacheKey is called', 'src/renderers/WebGLRenderer.js',
		[ 'const memo = materialProperties.programs === undefined', 'let programs = materialProperties.programs; // (' ], [ 'const early = materialProperties.programs, memo = early === undefined', 'let programs = early; // (' ] ],
	[ 'cull', 'a property changed by an upload callback during culling', C, 'writes !== w0 || slab.crossings !== x0 || U8[ bANY ] !== a0 || userEpoch !== ep0 ) {\n\n\t\t\t\t\t// what', 'false ) {\n\n\t\t\t\t\t// what' ],
	[ 'cull', 'a LOD with an update() of the user\'s: the kernel takes the scene', C, 'if ( c.lods !== null && userLod( c.lods ) ) {', 'if ( false ) {' ],
	[ 'cull', 'the skeleton of a mesh never bound is asked for', C, 'return s !== undefined && s !== null && s.update !== undefined && s.update[ kStock ] !== true;', 'return s.update[ kStock ] !== true;' ],
	[ 'cull', 'layers null, then a Layers again', C, 'if ( old !== null && old !== undefined && old[ kP ]', 'if ( old[ kP ]' ],
	[ 'cull', 'a LOD three has not got to when a render throws', C, 'catch ( e ) { undoLods( _fillAt ); throw e; }', 'catch ( e ) { throw e; }' ],
	[ 'cull', 'a LOD three has not got to when its own walk goes on', C, 'undoLods( k ); // three', '_lodLog.length = 0; // three' ],
	[ 'cull', 'a LOD further on is seen updated by a frustum test or bounds of the user\'s', C, 'if ( bounds ) undoLods( k );', '' ],
	[ 'cull', 'the same by code that userCode() announces', C, 'beforeUserCode( () => undoLods( _fillAt ) );', '' ],
	[ 'cull', 'the LODs a render inside the walk has done count as done in the walk around it', C, 'ord.busy --; _lodDone = null; }', 'ord.busy --; }' ],
	[ 'cull', 'a LOD whose matrix the user holds, the same', C, 'updateLogged( lodPos[ j ], lod, camera ); continue;', 'lod.update( camera ); continue;' ],
	[ 'raycast', 'a mesh moved by a computeBoundingSphere of the user\'s', 'src/objects/Mesh.js', 'worldOf( this ); // 3rs: a method', '// a method' ],
	[ 'raycast', 'a line moved by it', 'src/objects/Line.js', 'worldOf( this ); // 3rs: a method', '// a method' ],
	[ 'raycast', 'points moved by it', 'src/objects/Points.js', 'worldOf( this ); // 3rs: a method', '// a method' ],
	[ 'raycast', 'instances moved by it', 'src/objects/InstancedMesh.js', 'worldOf( this ); // 3rs: a method', '// a method' ],
	[ 'raycast', 'a skinned mesh moved by it', 'src/objects/SkinnedMesh.js', 'worldOf( this ); // 3rs: a method', '// a method' ],
	[ 'matrix', 'a parent set by hand that does not list the object', 'src/core/Object3D.js', 'if ( v !== null && v !== undefined ) holdKids( v );', '' ],
	[ 'cull', 'layers replaced after the first render', C, 'U8[ p + R_CF ] |= CF_LAYERS;\n\ttreeChanged( o );', '' ],
	[ 'cull', 'renderOrder written after the first render reaches the kernel once only', C, '\tif ( typeof v === \'number\' ) {\n\n\t\tMEM_F64[ p >>> 3 ] = v;', '\tif ( typeof v === \'number\' ) {\n\n\t\tif ( MEM_F64[ p >>> 3 ] === 0 ) MEM_F64[ p >>> 3 ] = v;' ],
	[ 'submit', 'a render inside a draw hook leaves its parameters behind (F8)', M, 'U32[ Q ] = t.h; U32[ Q + 1 ] = l; U32[ Q + 2 ] = base; U32[ Q + 3 ] = n; U32[ Q + 5 ] = t.stamp;', 'if ( from === 0 ) { U32[ Q ] = t.h; U32[ Q + 1 ] = l; U32[ Q + 2 ] = base; U32[ Q + 3 ] = n; U32[ Q + 5 ] = t.stamp; }' ],
	[ 'submit', 'facts not read again after a draw hook', M, 'if ( hooked || planSeq !== seq ) factsStale( t );', 'if ( planSeq !== seq ) factsStale( t );' ],
	[ 'uniforms', 'a material changed by a hook inside a run of draws', M, 'if ( hooked || userEpoch !== epoch0 || planSeq !== seq ) {', 'if ( false ) {' ],
	[ 'uniforms', 'three\'s own write of a modelViewMatrix is hidden by the kernel\'s older one', V, 'if ( ( s & S_CMV ) !== 0 ) MEM_U8[ f + 3 ] = s & ~ S_CMV;\n\treturn o[ kMV ] || newMV( o );', 'return o[ kMV ] || newMV( o );' ],
	[ 'uploads', 'an onUploadCallback is not counted as user code', N, 'if ( f !== _stock.AUC && f !== _stock.IUC ) userCode();', '' ],
	[ 'cull', 'the context restored in the visibility pass: the rest is uploaded to the lost one', C, 'while ( objects.next !== null ) objects = objects.next;', '' ],
	[ 'renderer', 'the vertex arrays of a lost context are found again', 'src/renderers/WebGLRenderer.js', 'bindingStates.lost();', '' ],
	[ 'shadow', 'the shadow walk goes on with the attributes of a lost context', 'src/renderers/WebGLRenderer.js', 'shadowRegisterRenderer( this, () => _parts || ( _parts = parts() ) );', 'shadowRegisterRenderer( this, () => parts() );' ],
	[ 'submit', 'the context restored in a draw hook: the rest of the list is planned with the lost one\'s state', M, ' || R.state !== state', '' ],
	[ 'shadow', 'a geometry disposed by a sort function is not registered again in the shadow pass', N, 'MEM_U32[ G.SEEN.at( h.slot ) ] = 0;', ';' ],
	[ 'shadow', 'user code in a shadow hook does not end the facts of the render', H, '\tuserCode();\n\n\tconst renderObject = ctx.renderObject;', '\tconst renderObject = ctx.renderObject;' ],
	[ 'shadow', 'a render inside a shadow hook: the outer one goes on with what that one read', 'src/renderers/WebGLRenderer.js', 'userCode(); // 3rs: the user\'s code that made this render goes on', '// goes on', 'after a sort function that rendered, cullSorted has all of it read again; in a shadow hook the walk declines for the render begun inside it' ],
	[ 'shadow', 'the same where the inner render threw', H, ' || ok !== now ||', ' ||' ],
	[ 'shadow', 'geometry changed in three\'s own walk of an earlier light', H, 'cullGeometryRecheck( ord, stamp ) === false || ', '' ],
	[ 'submit', 'matrixWorld replaced by a draw hook in the middle of a planned list', C, 'if ( o[ kForeign ] !== false ) { U8[ r + R_CF ] |= CF_STALE; _stale.push( r ); m ++; continue; } // another', 'if ( o[ kForeign ] !== false ) continue; // another' ],
	[ 'cull', 'a sort function changes what culling read', C, 'if ( custom === true ) shadowCode();', '' ],
	[ 'cull', 'a sort function whose render throws, then changes what culling read', C, 'if ( custom === true ) shadowCode();', 'if ( custom === true && _pending === true ) shadowCode();' ],
	[ 'shadow', 'renderBufferDirect patched after the first render', H, 'ord.partial === true || ( mvPatched( renderer ) && renderer.renderBufferDirect.__3rsObserver !== true ) ? - 1 :', 'ord.partial === true ? - 1 :' ],
	[ 'shadow', 'castShadow turned off after it was on', H, 'else MEM_U8[ p + R_SF ] &= ~ SF_CAST;', '' ],
	[ 'animation', 'an action started or stopped between two updates', A, 'const ms = mixer[ kMS ];\n\tms.applyDirty = true;', 'const ms = mixer[ kMS ];' ],
	[ 'animation', 'rotation read after the mixer wrote the quaternion', A, '\tU8[ e[ kEStale ] ] = 0;\n\te.setFromQuaternion( e[ kEQuat ], undefined, false );', '\tU8[ e[ kEStale ] ] = 0;' ],
	[ 'animation', 'setFromEuler( e, false ) while the angles are stale', S, 'if ( update !== true ) settleEuler( this );', '' ],
	[ 'animation', 'an onChange callback set while the angles are stale', S, 'settleEuler( this );\n\t\t\tif ( _rebindHook', 'if ( _rebindHook' ],
	[ 'animation', 'rotation.order set while the angles are stale', A, 'if ( U8[ this[ kEStale ] ] !== 0 ) syncEuler( this ); // stale angles belong to the old order', '' ],
	[ 'shadow', 'user code run while a light places its camera (B17)', 'src/renderers/webgl/WebGLShadowMap.js', '_O.updateWorldMatrix !== _uw || _O.updateMatrixWorld !== _um ) userCode();', '_O.updateWorldMatrix !== _uw || _O.updateMatrixWorld !== _um ) return;' ],
	[ 'raycast', 'positions or indices written after the first ray', R, 'fresh = identical( c );', 'fresh = true;' ],
	[ 'raycast', 'drawRange changed after the first ray', R, 'if ( c.drStart !== dr.start || c.drCount !== dr.count ) return false;', '' ],
	[ 'batched', 'a geometry changed after the first render', B, 'st.geoSynced === false || mesh._visibilityChanged || ', 'st.geoSynced === false || ' ],
	[ 'binding', 'position replaced after the record was made', D, 'r.p !== a.position || ', '' ],
	[ 'binding', 'uv replaced after the record was made', D, 'r.u !== a.uv || ', '' ],
	[ 'binding', 'index replaced after the record was made', D, 'r.index !== index || ', '' ],
	[ 'binding', 'index written after the record was made', D, 'if ( index !== null && r.ib.version < index.version ) return false;', '' ],
	[ 'binding', 'the buffer under an interleaved attribute replaced', D, 'return r.il === null || holdsData( r.il, a );', 'return true;' ],
	[ 'binding', 'geometry or material disposed: the record stays', D, 'if ( i !== - 1 ) r.list.splice( i, 1 );', '' ],
	[ 'binding', 'the index disposed with another geometry that shares it', 'src/renderers/webgl/WebGLAttributes.js', 'data.version = - 1;', '' ],
	[ 'binding', 'a geometry changed by an upload callback inside the setup', D, 'if ( quiet === false ) return;', '' ],
	[ 'binding', 'an attribute only a custom shader reads', D, 'keep = plain === undefined ? plainProgram( program ) : plain;', 'if ( plain === undefined ) plainProgram( program );' ],
	[ 'renderer', 'the context lost and restored (B20)', 'src/renderers/WebGLRenderer.js', 'if ( _parts !== null ) Object.assign( _parts, parts() );', '' ],
	[ 'submit', 'a listed mesh given another geometry (B21)', M, 'if ( gs !== 0 && list[ i ].object.geometry !== list[ i ].geometry ) {', 'if ( false ) {' ],
	[ 'submit', 'user code inside setProgram of a planned first draw', M, 'if ( userEpoch !== epoch0 || planSeq !== seq || ( hw === true', 'if ( ( hw === true' ],
	[ 'submit', 'a camera\'s new layers in a list planned too often (B23)', 'src/wasm/submit.js', 'if ( o.layers.test( camera.layers ) ) { renderObject(', 'if ( o.layers.test( cl ) ) { renderObject(' ],
	[ 'binding', 'the record of another geometry of the same id (B24)', 'src/wasm/bind.js', 'if ( state.b !== null ) clear( state.b );\n\tif ( quiet === false ) return;', 'if ( quiet === false ) { if ( state.b !== null ) clear( state.b ); return; }' ],
	[ 'submit', 'an onAfterRender given to the object in its own draw', M, 'o.onAfterRender( R.renderer, scene, camera, it.geometry, material, it.group ); // that', '// that' ],
	[ 'shadow', 'an onAfterShadow given to the caster in its own draw', H, 'if ( epoch !== mvEpoch ) object.onAfterShadow( renderer, object, camera, shadowCamera, geometry, depthMaterial, null );', '' ],
	[ 'cull', 'a sort function is the first to read a world matrix, and writes it', C, '( c.held === 0 && c.handed === worldsHanded )', 'c.held === 0' ],
	[ 'shadow', 'the index read again after an upload callback replaced it', H, 'if ( idx === true ) { const a = I.attributes.get( index ); ty', 'if ( idx === true ) { const a = I.attributes.get( geometry.index ); ty' ],
	[ 'shadow', 'skeleton.update of the user\'s in the shadow walk (B26)', 'src/renderers/webgl/WebGLObjects.js', 'if ( skeleton.update[ kStock ] !== true ) userCode();', 'if ( false ) userCode();' ],
	[ 'submit', 'wireframe switched on while the index is uploaded (B28)', 'src/wasm/submit.js', 'if ( ( bits & B_GEO ) !== 0 && userEpoch !== epoch0 ) drawLive(', 'if ( false ) drawLive(' ],
	[ 'animation', 'an uncached action played again writes where its old bindings were', A, '\t\tif ( at.live ) writeBack( action, at );\n\t\taction[ kAGen ] = undefined;', '\t\taction[ kAGen ] = undefined;' ],
	[ 'animation', 'the original value of a track without a node (B29)', 'src/wasm/anim.js', 'tmp[ o + k ] = before[ o + k ];', '' ],
	[ 'batched', 'instances added by the geometry\'s own computeBoundingSphere (B30)', 'src/wasm/batched.js', 'const array = geo ? instanceMatrices( mesh, count ) : null;', 'count = mesh.count;\n\tconst array = geo ? instanceMatrices( mesh, count ) : null;' ]
];

os.setPriority( Math.max( os.getPriority(), 15 ) );
const only = opt( 'only', '' ), cases = opt( 'cases', '1500' ), seed = opt( 'seed', '1' ), jobs = Number( opt( 'jobs', 1 ) );

// each worker changes a copy of src/ of its own
const copies = [];
function newCopy() {

	const copy = fs.mkdtempSync( path.join( os.tmpdir(), '3rs-first-touch-mutant-' ) );
	copies.push( copy );
	fs.cpSync( path.join( tree, 'src' ), path.join( copy, 'src' ), { recursive: true } );
	fs.copyFileSync( path.join( tree, 'package.json' ), path.join( copy, 'package.json' ) );
	return copy;

}

const play = ( copy, ...flags ) => new Promise( done => {

	let out = '';
	const c = spawn( process.execPath, [ path.join( here, 'run.mjs' ), '--tree', copy, '--noshrink', '--keep', '1', '--seed', seed, ...flags ], { stdio: [ 'ignore', 'pipe', 'pipe' ] } );
	c.stdout.on( 'data', d => out += d ); c.stderr.on( 'data', d => out += d );
	c.on( 'close', code => {

		const bySeed = out.match( /^seed \d+: .*$/m ) || out.match( /^first-touch: .*does not end$/m ), byCase = out.match( /^case [\w-]+: DIFFERENT/mg ), byShare = out.match( /LOW \w+ \d+%/ );
		const what = [ bySeed && bySeed[ 0 ], byCase && byCase.map( c => c.replace( ': DIFFERENT', '' ) ).join( ', ' ), byShare && 'the share of ' + byShare[ 0 ].slice( 4 ) ].filter( Boolean ).join( '; ' );
		done( { ok: code === 0, ran: code === 0 || what !== '', what: what || `exit ${code}: ${( out.match( /^.*Error.*$/m ) || [ out.trim().split( '\n' )[ 0 ] ] )[ 0 ]}` } ); // ran false: no program differed, the run itself failed

	} );

} );

// the fixed cases first: a mutant they catch needs no programs
const programs = ( copy, kind ) => play( copy, '--nocases', '--cases', cases, ...( kind ? [ kind ] : [] ) );
const attack = async ( copy, kind ) => { const r = process.argv.includes( '--nocases' ) ? { ok: true } : await play( copy, '--cases', '0' ); return r.ok ? programs( copy, kind ) : r; };

const list = [ ...MUTANTS.map( m => [ '', ...m ] ), ...PORT_MUTANTS.filter( m => fs.existsSync( path.join( tree, m[ 2 ] ) ) ).map( m => [ '--ports', ...m ] ), ...NEWS_MUTANTS.map( m => [ '--news', ...m ] ) ].filter( m => ( m[ 1 ] + ' ' + m[ 2 ] ).includes( only ) && ( ! process.argv.includes( '--news' ) || m[ 0 ] === '--news' ) );
let bad = 0, caught = 0, n = 0;

async function worker() {

	const copy = newCopy();

	for ( let m; ( m = list.shift() ) !== undefined; ) {

		const [ kind, organ, what, file, from, to, missed ] = m;
		const f = path.join( copy, file ), src = fs.readFileSync( path.join( tree, file ), 'utf8' ), froms = [ from ].flat(), tos = [ to ].flat();
		if ( froms.some( t => src.split( t ).length !== 2 ) ) { console.log( `${organ}: ${what}: the text to change is not there exactly once` ); bad ++; continue; }
		fs.writeFileSync( f, froms.reduce( ( t, x, i ) => t.replace( x, () => tos[ i ] ), src ) );
		const r = await attack( copy, kind );
		fs.writeFileSync( f, src );
		n ++;
		if ( ! r.ran ) bad ++; else if ( ! r.ok ) caught ++; else if ( missed === undefined ) bad ++;
		console.log( `${organ}: ${what}: ${! r.ran ? 'NO RESULT, ' + r.what : r.ok ? 'MISSED' + ( missed ? ' (known: ' + missed + ')' : '' ) : 'caught by ' + r.what}` );

	}

}

try {

	const copy = newCopy(), l = await Promise.all( [ attack( copy, '' ), programs( copy, '--ports' ), programs( copy, '--news' ) ] );
	for ( const r of l ) if ( ! r.ok ) { bad ++; console.log( 'unchanged: FAILS ' + r.what ); }
	if ( bad === 0 ) { console.log( 'unchanged: passes' ); await Promise.all( Array.from( { length: jobs }, worker ) ); } else console.log( 'no mutant was tried' ); // each would look caught

} finally { for ( const c of copies ) fs.rmSync( c, { recursive: true, force: true } ); }

console.log( `${caught} of ${n} mutants caught` );
process.exit( bad > 0 ? 1 : 0 );
