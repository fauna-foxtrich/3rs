// Has run.mjs teeth? Each mutant is this tree with one thing broken in the quiet reads or in the memos beside them; some case must notice.
//   node 3rs/test/webgpu-reads/mutants.mjs [--pool | --record | --nodes]      Exit 1 if one survives. --pool: only those of the uniform pool; --record: of the draw records; --nodes: of those for node materials; --only TEXT: only mutants with it in their name.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname( fileURLToPath( import.meta.url ) ), root = path.resolve( here, '../../..' );
const S = 'src/wasm/slab.js', C = 'src/renderers/common/', B = 'src/renderers/webgpu/WebGPUBackend.js', O = 'src/materials/nodes/manager/NodeMaterialObserver.js';
const mutants = [
	[ 'liveWorld never looks again', S, 'if ( h.mw === m && ( U8[ h.f + 1 ] & X_W ) === 0 ) {', 'if ( false ) {' ],
	[ 'a proxy\'s own answer is not handed out', S, 'void o.matrixWorld;', '' ],
	[ 'a held matrix has a stamp', S, 'h !== undefined && h.mw === m && ( U8[ h.f + 1 ] & X_W ) === 0 ? h.wv : - 1', 'h !== undefined ? h.wv : - 1' ],
	[ 'a foreign matrix has a stamp', S, 'h !== undefined && h.mw === m && ( U8', 'h !== undefined && ( U8' ],
	[ 'the quiet read does not refresh', S, ': worldOfDraw( o ); }', ': o[ kMatrixWorld ]; }' ],
	[ 'the read goes past the public name', S, 'const m = o.matrixWorld; // if', 'const m = o[ kSlot ] !== undefined ? worldOfDraw( o ) : o.matrixWorld; // if' ],
	[ 'every read stays quiet', S, 'export function readQuietly( o ) { READING = null;', 'export function readQuietly( o ) {', 'READING = null;\n\treturn m;', 'return m;' ],
	[ 'reads hand the matrix out', S, 'READING = o;', '' ],
	[ 'NaN is taken for unchanged', O, 'renderObjectData.worldStamp = - 1;', 'renderObjectData.worldStamp = stamp;' ],
	[ 'the front face is not computed again', B, 'if ( stamp !== - 1 && stamp === data.worldStamp )', 'if ( data.worldStamp !== undefined )' ],
	[ 'the environment key is kept for good', C + 'RenderObject.js', 'data.callId === this.renderer.info.calls', 'true' ],
	[ 'the key forgets receiveShadow', C + 'RenderObject.js', 'v[ 2 ] !== receiveShadow', 'false' ],
	[ 'the key forgets the context version', C + 'RenderObject.js', 'v[ 4 ] !== version', 'false' ],
	[ 'the group memo ignores the version', C + 'nodes/NodeManager.js', 'groupData.version !== groupNode.version', 'groupData.version === undefined' ],
	[ 'a range is never pushed again', C + 'UniformsGroup.js', 'this._cycle ++;', '' ],
	[ 'the uniform keeps one element less', C + 'UniformsGroup.js', 'l = e.length; i < l; i ++ ) b[', 'l = e.length - 2; i < l; i ++ ) b[' ],
	[ 'the guess forgets the material', C + 'RenderObjects.js', 'renderObject.material !== material', 'false' ],
	[ 'the guess forgets the render context', C + 'RenderObjects.js', 'renderObject.context !== renderContext', 'false' ],
	[ 'the guess forgets the source material', C + 'RenderObjects.js', 'renderObject._sourceMaterial !== sourceMaterial', 'false' ],
	[ 'the guess forgets the pass', C + 'RenderObjects.js', 'renderObject._chainMap !== chainMap', 'false' ],
	[ 'a disposed render object is still found', C + 'RenderObjects.js', 'this._forget( renderObject );', '' ],
	[ 'a material value is not kept', O, 'values[ i ] = mtlValue;\n\n				changed', 'changed' ],
];

// the uniform pool, by run.mjs --pool
const P = 'src/renderers/webgpu/utils/WebGPUUniformPool.js';
const pool = [
	[ 'a reused slot keeps its old bytes', P, 'page.words.fill( 0, offset / 4, ( offset + stride ) / 4 );', '' ],
	[ 'zeroing a slot is not written', P, 'page.mark( offset, offset + stride );', '' ],
	[ 'a slot is reused while commands may read it', P, 'if ( this.open.size > 0 || this.leaving.length === 0 ) return;', 'if ( this.leaving.length === 0 ) return;', 'if ( this.open.size > 0 ) {', 'if ( false ) {' ],
	[ 'a throw leaves the pool open for good', P, 'this.open.clear(); this.submitted( null );', '' ],
	[ 'a range is one word short', P, 'l = start + count; k < l', 'l = start + count - 1; k < l' ],
	[ 'values go through floats', P, "binding._getBufferForType( 'uint' )", "Uint32Array.from( binding.buffer )" ],
	[ 'the last dirty chunk is not written', P, 'l = Math.ceil( to / CHUNK )', 'l = Math.max( Math.floor( from / CHUNK ) + 1, Math.ceil( to / CHUNK ) - 1 )' ],
	[ 'chunks behind a gap are lost', P, 'for ( let i = 0; i < l; i ++ ) {\n\n				if ( dirty', 'for ( let i = 0, one = 0; i < l && one < 1; i ++ ) {\n\n				if ( dirty[ i ] === 1 ) one ++;\n				if ( dirty' ],
	[ 'a run ends one chunk early', P, 'end = k + 1;', 'end = k;' ],
	[ 'the submit does not wait for the writes', B, 'if ( this.uniformPool !== null ) this.uniformPool.flush();\n\n		submit( this.device, renderContextData', 'submit( this.device, renderContextData' ],
	[ 'nor does the one of compute', B, 'if ( this.uniformPool !== null ) this.uniformPool.flush();\n\n		submit( this.device, groupData', 'submit( this.device, groupData' ],
	[ 'a buffer somebody asked for starts empty', P, 'backend.device.queue.writeBuffer( block.own', 'if ( false ) backend.device.queue.writeBuffer( block.own' ],
	[ 'what users write to it is not seen', P, 'if ( this.detached.size > 0 ) this.copy();', '' ],
	[ 'three does not write to it any more', 'src/renderers/webgpu/utils/WebGPUBindingUtils.js', 'if ( data.own === null ) return;', 'return;' ],
	[ 'a disposed block is still copied', P, 'this.detached.delete( block );', '' ],
	[ 'a page in use is destroyed', P, 'if ( page.used > 0 ) continue;', 'if ( page.used > 9 ) continue;' ],
	[ 'free slots of a page that is gone', P, 'free.filter( slot => slot.page !== page )', 'free' ],
	[ 'slots overlap', P, 'page.top += stride;', 'page.top += this.align;' ],
	[ 'off the grid', P, 'Math.ceil( size / this.align ) * this.align', 'size' ],
	[ 'the pool takes nothing', P, 'binding.isNodeUniformsGroup !== true', 'true' ],
];

// the draw records ( 3rs/WEBGPU-SEAM.md ): each stamp and each thing that declines
const R = 'src/wasm/record.js', W = 'src/renderers/common/Renderer.js';
const record = [
	[ 'record: a result for an older matrix is good', R, 'MEM_U32[ at + R_RVERSION ] !== MEM_U32[ ( h.f - 8 ) >>> 2 ]', 'false' ],
	[ 'record: a matrix in user hands is the seam\'s', R, 'object[ kSlot ] !== h || worldIsSlabs( object, h ) === false ) { coverage', 'object[ kSlot ] !== h ) { coverage' ],
	[ 'record: moved is not seen', R, 'recordRefuse )\n\treturn result;', 'recordRefuse )\n\treturn SAME;' ],
	[ 'record: the normal matrix is not written', R, 'if ( ( parts & P_NORMAL ) !== 0 ) for ( let c = 0', 'if ( false ) for ( let c = 0' ],
	[ 'record: the normal matrix is always written', R, 'const r = renderObject._record, { at, binding, block } = r, parts = MEM_U32[ at + R_PARTS ];', 'const r = renderObject._record, { at, binding, block } = r, parts = r.normal ? 3 : MEM_U32[ at + R_PARTS ];' ],
	[ 'record: the halves do not swap', R, 'MEM_U32[ at + R_FLAGS ] ^= K_HALF;', '' ],
	[ 'record: values stay behind', R, '\tbinding._ahead = r;', '' ],
	[ 'record: three compares with an old matrix', R, 'for ( let i = 0; i < 16; i ++ ) e[ i ] = F64[ from + i ];', '' ],
	[ 'record: the face is the old one', R, 'return ( MEM_U32[ r.at + R_FLAGS ] & K_CW ) !== 0 ? 1 : 0;', 'return 0;' ],
	// Not here, since no case can tell: recordTextures() ( whatever changes an environment's texture or a disposed one is also seen by the notes ), the notes of a
	// geometry ( the attributes are looked at in firstOfGeometry, the rest at the draw ), and syncedEpoch ( three writes what a render shares once per render, whatever user code does after ). They stay as a second lock.
	[ 'record: unknown node updates are quiet', R, 'if ( facts === null || nodeFrame.ran !== ran ) userRan();', '' ],
	[ 'record: the first of a render does not refresh what is shared', O, 'this.syncedRender === renderId && this.syncedEpoch === epoch', 'true' ],
	[ 'record: a note is taken once', O, 'if ( note.epoch !== epoch ) {', 'if ( false ) {' ],
	[ 'record: a note is three\'s own', O, 'data: notes === _materialNotes ? this.createMaterialData( of )', 'data: notes === _materialNotes ? this.getMaterialData( of )' ],
	[ 'record: the material does not matter', O, 'this.getNote( _materialNotes, material ).version !== record.materialVersion ||', '' ],
	[ 'record: the environment does not matter', O, 'return record.environment === scene.environment &&', 'return true ||' ],
	[ 'record: nobody looks at the attributes', O, 'if ( note.call === call && note.observer === this && note.wireframe === wireframe ) return false;', 'return false;' ],
	[ 'record: learned after user code', O, 'if ( this.hasNode || this.hasAnimation || epoch !== before ) return;', '' ],
	[ 'record: a shared node is three\'s for ever', R, 'facts.nodes.every( known ) === false', 'false' ],
	[ 'record: onBeforeRender is quiet', W, 'if ( onBeforeRender !== stockBeforeRender ) userRan();', '' ],
	[ 'record: onAfterRender is quiet', W, 'if ( onAfterRender !== stockAfterRender ) userRan();', '' ],
	[ 'record: a list drawn by user code', W, 'this._currentRenderObjectFunction === this.renderObject && this.renderObject === Renderer.prototype.renderObject );', 'true );' ],
];
const recordPool = [
	[ 'record: published and never put', R, 'slab.kernel.record_put( _due.at * 4, _due.count );', '' ],
	[ 'record: a page is read before it is put', P, 'recordSettle();', '' ],
	[ 'record: the page is not marked', R, 'block.page.mark( block.offset, block.offset + block.size );', '' ],
];


// node materials ( 3rs/WEBGPU-SEAM.md )
const M = 'src/wasm/recordNodes.js';
const nodes = [
	[ 'nodes: moved in a callback', M, 'r.known && r.turn === turn && object[ kSlot ] === h && MEM_U32[ r.at + R_RVERSION ] === MEM_U32[ ( h.f - 8 ) >>> 2 ] &&', 'r.known && r.turn === turn && object[ kSlot ] === h &&' ],
	[ 'nodes: taken in hand in a callback', M, 'MEM_U32[ ( h.f - 8 ) >>> 2 ] && worldIsSlabs( object, h );', 'MEM_U32[ ( h.f - 8 ) >>> 2 ];' ],
	[ 'nodes: a render inside leaves another object in the frame', M, 'frame.object === renderObject.object && holds', 'holds' ],
	[ 'nodes: the normal matrix is not shown', M, 'holds( renderObject, r, turn ) ) showNormal( r );\n		else frame', 'holds( renderObject, r, turn ) ) ;\n		else frame' ],
	[ 'nodes: what callbacks write into the normal matrix', M, 'if ( e[ i ] !== F64[ from + i ] ) return false;', '' ],
	[ 'nodes: what callbacks put in place of the world matrix', M, 'world.value === r.handle.mw && world[ kLive ] === r.handle &&', '' ],
	[ 'nodes: a uniform is not compared', M, 'else if ( binding.updateByType( u ) === true ) updated = true;', '' ],
	[ 'nodes: a uniform is not compared, quick', M, 'if ( binding.updateByType( others[ i ] ) === true ) updated = true;', ';' ],
	[ 'nodes: a changed uniform is not sent', M, '	backend.updateBinding( binding );\n	binding.clearUpdateRanges();\n	recordShows', '	binding.clearUpdateRanges();\n	recordShows' ],
	[ 'nodes: ranges out of order', M, 'binding.updateRanges.sort( ( x, y ) => x.start - y.start );', '' ],
	[ 'nodes: three\'s own updates are not made, quick', M, 'for ( const n of facts.asked ) frame.updateNode( n );', '' ],
	[ 'nodes: another texture', M, 'good = b.textureNode.value === t && t.version === b.version;', 'good = t.version === b.version;' ],
	[ 'nodes: a texture that is gone', M, 'r.disposed === disposedTextures', 'true', ' && t.version === b.version;', ';' ], // ( each is the other\'s second lock )
	[ 'nodes: synced for all states', M, 'if ( sync === undefined ) all.set( key,', 'sync = all.get( 0 ); if ( sync === undefined ) all.set( 0,' ],
	[ 'nodes: another shared group is written too', M, 'if ( g === undefined || g.of !== b || g.version !== b.groupNode.version ) return false;', '' ],
	[ 'nodes: nobody looks at the attributes', M, 'if ( g === undefined ) _geometries', 'return false; if ( g === undefined ) _geometries' ],
	// Not here: the epoch in nodesFirst() ( an attribute changed in between gives a new render object, which three draws first ). Both stay as a second lock.
	[ 'nodes: quick before the render\'s own updates have run', M, 'sync.render === nodeFrame.renderId && sync.epoch === epoch &&', '' ],
	[ 'nodes: callbacks per object are quick', M, 'if ( facts.loud ) facts.quick = false;', '' , 'if ( quiet( n ) === false ) facts.loud = true;', '' ],
	[ 'nodes: a node is as it was built, for ever', M, 'stillSo( facts ) === false', 'false' ],
	[ 'nodes: callbacks per object do not concern the others', M, 'if ( facts.loud || nodeFrame.ran !== ran ) userRan();', 'if ( nodeFrame.ran !== ran ) userRan();', 'return f !== undefined && f.loud;', 'return false;' ],
	[ 'nodes: learned although the matrices do not belong together', M, 'if ( a[ normal.offset + ( i / 3 | 0 ) * 4 + i % 3 ] !== e[ i ] ) return;', ';' ],
	[ 'nodes: buffers and arrays are not written', M, 'for ( const g of r.groups ) bindings._update( g, r.bindings );', '' ],
	[ 'nodes: the halves do not swap', M, 'U32[ at + R_FLAGS ] ^= K_HALF;', '' ],
	[ 'nodes: nobody is told what the shared nodes show', R, 'if ( _worldOf === null ) return;', 'return;' ],
	// Nor: forgetting the record when a uniform's getter throws ( after a throw every object is drawn by three first ).
	[ 'nodes: never', M, 'if ( whole && ( r === null || r.known === false ) ) learn( renderObject, facts );', '' ],
];
const { nodeCases } = await import( './nodes.mjs' ), nodesHow = [ '--only', [ ...Object.keys( nodeCases ), 'recLoud' ].join( ',' ), '--random', '30' ];

const tmp = fs.mkdtempSync( path.join( os.tmpdir(), '3rs-webgpu-mutants-' ) );
let alive = 0;
fs.cpSync( path.join( root, 'src' ), path.join( tmp, 'src' ), { recursive: true } ); fs.copyFileSync( path.join( root, 'package.json' ), path.join( tmp, 'package.json' ) );
const play = how => { const r = spawnSync( process.execPath, [ path.join( here, 'run.mjs' ), '--tree', tmp, ...how ], { encoding: 'utf8' } ); return { ...r, ran: /^[1-9]\d* cases, \d+ bad/m.test( r.stdout ) }; };
const lists = process.argv.includes( '--pool' ) ? [ [ pool, [ '--pool' ] ] ] : process.argv.includes( '--record' ) || process.argv.includes( '--nodes' ) ? [] : [ [ mutants, [] ], [ pool, [ '--pool' ] ] ];
if ( process.argv.includes( '--nodes' ) ) lists.push( [ nodes, nodesHow ] );
else if ( ! process.argv.includes( '--pool' ) ) lists.push( [ nodes, nodesHow ], [ record, [ '--random', '30' ] ], [ recordPool, [ '--pool' ] ] );
for ( const [ , how ] of lists ) { // the unchanged copy first: where it does not pass every mutant would look killed

	const r = play( how );
	console.log( `unchanged ${ how.join( ' ' ) }: ${r.status === 0 && r.ran ? 'passes' : 'FAILS, no mutant was tried: ' + ( r.stdout.slice( - 300 ) + r.stderr.slice( 0, 300 ) )}` );
	if ( r.status !== 0 || ! r.ran ) { fs.rmSync( tmp, { recursive: true } ); process.exit( 2 ); }

}

const some = process.argv.indexOf( '--only' ); // --only TEXT: those with it in their name
if ( some >= 0 ) for ( const l of lists ) l[ 0 ] = l[ 0 ].filter( m => m[ 0 ].includes( process.argv[ some + 1 ] ) );

for ( const [ list, how ] of lists ) for ( const [ name, file, ...edits ] of list ) {

	const at = path.join( tmp, file ), was = fs.readFileSync( at, 'utf8' ); let now = was;
	for ( let i = 0; i < edits.length; i += 2 ) { if ( ! now.includes( edits[ i ] ) ) now = null; if ( now === null ) break; now = now.replace( edits[ i ], () => edits[ i + 1 ] ); }
	if ( now === null ) { alive ++; console.log( 'NO SUCH TEXT', name ); continue; }
	fs.writeFileSync( at, now );
	let r = play( how ); if ( r.status === 0 && list === mutants ) r = play( [ ...how, '--no-record' ] ); // the draw records stand before some of the memos
	fs.writeFileSync( at, was );
	const by = [ ...r.stdout.matchAll( /^(\w+) (?:DIFFERENT|matrices|the case|of node)/gm ) ].map( m => m[ 1 ] );
	if ( r.status === 0 || ! r.ran ) alive ++; // a run that does not reach its last line says nothing
	console.log( ! r.ran ? 'NO RESULT' : r.status === 0 ? 'ALIVE ' : 'killed', name, '|', by.length ? by.slice( 0, 6 ).join( ' ' ) + ( by.length > 6 ? ` and ${by.length - 6} more` : '' ) : r.status === 0 ? '' : r.stderr.slice( 0, 200 ) );

}

fs.rmSync( tmp, { recursive: true } );
const n = lists.reduce( ( sum, [ list ] ) => sum + list.length, 0 );
console.log( `${n - alive} of ${n} killed` );
process.exit( alive ? 1 : 0 );
