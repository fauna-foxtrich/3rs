// Has run.mjs teeth? Each mutant is this tree with one thing broken in the quiet reads or in the memos beside them; some case must notice.
//   node 3rs/test/webgpu-reads/mutants.mjs [--pool | --record | --pipestate [--quick] | --kinds [--short] | --nodes [--short] | --values | --batches]  [--match TEXT]      Exit 1 if one survives. --pool: only those of the uniform pool; --record: of the draw records.
import { pipeCases } from './pipestate.mjs';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { kindCases } from './kinds.mjs';
import { wrapCases } from './wraps.mjs';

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
	[ 'a slot is reused while commands may read it', P, 'if ( this.open.size > 0 ) return;', '', 'if ( this.open.size > 0 ) {', 'if ( false ) {' ],
	[ 'a throw leaves the pool open for good', P, 'this.open.clear(); this.submitted( null );', '' ],
	[ 'a range is one word short', P, 'l = start + count; k < l', 'l = start + count - 1; k < l' ],
	[ 'values go through floats', P, "binding._getBufferForType( 'uint' )", "Uint32Array.from( binding.buffer )" ],
	[ 'the last dirty chunk is not written', P, 'l = Math.ceil( to / CHUNK )', 'l = Math.max( Math.floor( from / CHUNK ) + 1, Math.ceil( to / CHUNK ) - 1 )' ],
	[ 'chunks behind a gap are lost', P, 'for ( let i = 0; i < l; i ++ ) {\n\n				if ( dirty', 'for ( let i = 0, one = 0; i < l && one < 1; i ++ ) {\n\n				if ( dirty[ i ] === 1 ) one ++;\n				if ( dirty' ],
	[ 'a run ends one chunk early', P, 'end = k + 1;', 'end = k;' ],
	[ 'the submit does not wait for the writes', B, 'bundlesSettle( renderContext, this ); this.uniformPool.flush();', 'bundlesSettle( renderContext, this );' ],
	[ 'a buffer somebody asked for starts empty', P, 'backend.device.queue.writeBuffer( block.own', 'if ( false ) backend.device.queue.writeBuffer( block.own' ],
	[ 'what users write to it is not seen', P, 'if ( this.detached.size > 0 ) this.copy();', '' ],
	[ 'three does not write to it any more', 'src/renderers/webgpu/utils/WebGPUBindingUtils.js', 'if ( data.own === null ) return;', 'return;' ],
	[ 'a disposed block is still copied', P, 'this.detached.delete( block );', '' ],
	[ 'what users wrote to it is lost with it', P, 'this.leaving.push( block );', 'this.leaving.push( block ); this.detached.delete( block );' ],
	[ 'a page in use is destroyed', P, 'if ( page.used > 0 ||', 'if ( page.used > 9 ||' ],
	[ 'the block of a kernel that is made ahead is in a page', P, 'if ( this.kernels ) return null;', '' ],
	[ 'the pages of targets that are gone stay', P, ' && page.group.stays ) )', ' ) )' ],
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
	[ 'record: the normal matrix is always written', R, 'const parts = moved ? MEM_U32[ at + R_PARTS ] : 0;', 'const parts = moved ? ( r.normal ? 3 : MEM_U32[ at + R_PARTS ] ) : 0;' ],
	[ 'record: the halves do not swap', R, 'if ( moved ) MEM_U32[ at + R_FLAGS ] ^= K_HALF;', '' ],
	[ 'record: values stay behind', R, '\tbinding._ahead = r;', '' ],
	[ 'record: three compares with an old matrix', R, 'for ( let i = 0; i < 16; i ++ ) e[ i ] = F64[ from + i ];', '' ],
	[ 'record: the face is the old one', R, 'return ( MEM_U32[ r.at + R_FLAGS ] & K_CW ) !== 0 ? 1 : 0;', 'return 0;' ],
	// Not here, since no case can tell: recordTextures() ( whatever changes an environment's texture or a disposed one is also seen by the notes ), the notes of a
	// geometry ( the attributes are looked at in firstOfGeometry, the rest at the draw ), and syncedEpoch ( three writes what a render shares once per render, whatever user code does after ). They stay as a second lock.
	[ 'record: unknown node updates are quiet', R, 'if ( facts === null || nodeFrame.ran !== ran ) userRan();', '' ],
	[ 'record: the first of a render does not refresh what is shared', O, 'recordSynced( this, renderObject, renderId )', 'true' ],
	[ 'record: the environment does not matter', O, 'return record.environment === scene.environment &&', 'return true ||' ],
	[ 'record: nobody looks at the attributes', O, 'if ( note.call === call && note.observer === this && note.wireframe === wireframe ) return false;', 'return false;' ],
	[ 'record: learned after user code', O, 'if ( epoch !== before || this.hasAnimation ) return;', 'if ( this.hasAnimation ) return;' ],
	[ 'record: a shared node is three\'s for ever', R, 'stillKnown( facts ) === false ) facts = observer', 'false ) facts = observer' ],
	[ 'record: onBeforeRender is quiet', W, 'if ( onBeforeRender !== stockBeforeRender ) userRan();', '' ],
	[ 'record: onAfterRender is quiet', W, 'if ( onAfterRender !== stockAfterRender ) userRan();', '' ],
	[ 'record: a list drawn by user code', W, '( this._currentRenderObjectFunction === this.renderObject || isShadowFunction( this._currentRenderObjectFunction ) ) && this.renderObject === Renderer.prototype.renderObject );', 'true );' ],
];
// the states of pipelines ( src/wasm/pipestate.js )
const PS = 'src/wasm/pipestate.js', PB = 'src/renderers/webgpu/WebGPUBackend.js';
const pipe = [
	[ 'pipestate: a row is read once', PS, 'if ( row.epoch !== epoch ) {', 'if ( row.epoch !== row.epoch ) {' ],
	[ 'pipestate: the context is read once', PS, 'if ( c.epoch !== epoch ) {', 'if ( c.epoch !== c.epoch ) {' ],
	[ 'pipestate: the context does not matter', PB, 'data.pipeFormats === formats && ', '' ],
	[ 'pipestate: the front face does not matter', PB, 'data.pipeFormats === formats && data.frontFaceCW === frontFaceCW', 'data.pipeFormats === formats' ],
	[ 'pipestate: the geometry does not matter', PB, 'data.geometryVersion === renderObject.geometryVersion &&\n\t\t\tdata.clip', 'data.clip' ],
	// Not here, since no case can tell: the key of the clipping planes ( another one makes another render object: RenderObjects.get )
	[ 'pipestate: strips do not matter', PB, ' && data.stripIndexFormat === utils.getStripIndexFormat( object, geometry ) ) )', ' ) )' ],
	[ 'pipestate: what three writes itself is not seen', PS, 'if ( row !== undefined ) row.epoch = NaN;', '' ],
	[ 'pipestate: other kinds are numbers', PS, "else return 0;", "" ],
	[ 'pipestate: kinds are not told apart', PS, 'MEM_U32[ at + S_KINDS ] = low; MEM_U32[ at + S_KINDS + 1 ] = high;', '' ],
	// ( nor value 0, the version: with another one RenderObjects.get has already seen to it )
	...Array.from( { length: 26 }, ( _, i ) => i + 1 ).map( i => [ 'pipestate: value ' + i + ' is not read', PS, 'const { at } = row, F64', `v[ ${i} ] = 0; const { at } = row, F64` ] )
];
// the observer's own notes of materials, which stand in where their values are not in wasm memory
const notes = [
	[ 'record: a note is taken once', O, 'if ( note.epoch !== epoch ) {', 'if ( false ) {' ],
	[ 'record: a note is three\'s own', O, 'data: notes === _materialNotes ? this.createMaterialData( of )', 'data: notes === _materialNotes ? this.getMaterialData( of )' ],
	[ 'record: the material does not matter', O, 'if ( r.row === null && this.getNote( _materialNotes, material ).version !== record.materialVersion ) return false;', '' ],
	[ 'record: what of a texture\'s transform counts', O, 'if ( value.auto !== auto ) same = false;', '' ],
	[ 'record: texture.matrix is not brought up to date', R, 'if ( t && t.matrixAutoUpdate === true ) t.updateMatrix();', '' ],
];
// the values of materials ( src/wasm/recordValues.js )
const V = 'src/wasm/recordValues.js';
const values = [
	[ 'values: a row is read once', V, 'if ( row.epoch !== epoch ) read( row );\n	return row.good', 'return row.good', 'if ( rows[ i ].epoch !== epoch ) read', 'if ( false ) read' ],
	[ 'values: the kernel is not asked again', V, 'if ( MEM_U32[ r.mem.values + V_SEEN ] !== row.number ) {', 'if ( false ) {' ],
	[ 'values: textures and the like do not matter', V, 'return row.good && row.structure === structure;', 'return row.good;' ],
	[ 'values: whatever it is, it is a number', V, 'row.good = good;', 'row.good = true;' ],
	[ 'values: NaN is a number', V, "typeof v !== 'number' || v !== v", "typeof v !== 'number'" ],
	[ 'values: a -0 is a 0', V, 'Object.is( MEM_F64[ i ], v ) === false', 'MEM_F64[ i ] !== v' ],
	[ 'values: given up half way and not said', V, 'if ( fresh ) MEM_U32', 'if ( fresh && good ) MEM_U32' ],
	[ 'values: texture.matrix is not brought up to date', V, 'for ( const t of late ) t.updateMatrix();', '' ],
	[ 'values: an updateMatrix() of the user\'s', V, ' || t.updateMatrix !== Texture.prototype.updateMatrix', '' ],
	[ 'values: a matrix the user writes', V, 'if ( t.matrixAutoUpdate === true ) {', 'if ( true ) {' ],
	[ 'values: the halves do not swap', V, 'U32[ v + V_HALF ] ^= 1;', '' ],
	[ 'values: what was written differs for ever', V, 'U32[ v + V_CHANGED ] = U32[ v + V_CHANGED + 1 ] = 0;', '' ],
	[ 'values: binding.values stay behind', V, 'U32[ v + V_BEHIND ] |= a; U32[ v + V_BEHIND + 1 ] |= b;', '' ],
	[ 'values: all of them are behind', V, 'U32[ v + V_BEHIND ] |= a; U32[ v + V_BEHIND + 1 ] |= b;', 'U32[ v + V_BEHIND ] = U32[ v + V_BEHIND + 1 ] = - 1;' ],
	[ 'values: no range', V, 'if ( ranges ) r.binding.addUniformUpdateRange( u );', '' ],
	[ 'values: ranges out of order', R, 'valuesSwap( r, false ); binding.updateRanges.sort( ( x, y ) => x.start - y.start );', 'valuesSwap( r, false );' ],
	[ 'values: what an override material was lent', V, '_lent.add( material ); lastLent = material;', '' ],
	[ 'values: the environment\'s are not looked at', V, 'if ( env !== null ) {', 'if ( false ) {' ],
	[ 'values: three does not refresh, and the kernel does', O, 'if ( this.equals( renderObject, lightsData, renderId, turn === SAME ) === false ) {', 'if ( this.equals( renderObject, lightsData, renderId, turn === SAME ) === false || ( turn === SAME && renderObject._record.row !== null ) ) {' ],
	[ 'values: a changed value of a still object is not written', R, '} else if ( valued === false ) return;', '} else return;' ],
	[ 'values: a changed value of a moved object is not written', R, 'valued = r.row !== null && valuesChanged( r );', 'valued = moved === false && r.row !== null && valuesChanged( r );' ],
	[ 'values: never', V, 'if ( row === null || row.good === false ) return null;', 'return null;' ],
];
const valuesPool = [
	[ 'values: shown and never put', V, 'U32[ v + V_DUE ] |= a; U32[ v + V_DUE + 1 ] |= b;', '' ],
	[ 'values: learned again while they are still to be put', R, 'if ( valuesDue( r ) ) recordSettle();', '' ],
];
const { valueCases } = await import( './values.mjs' ), valuesHow = [ '--only', Object.keys( valueCases ).join(), '--values', '--random', '40' ];
const recordPool = [
	[ 'record: learned again while its numbers are still to be put', R, 'if ( ( MEM_U32[ r.at + R_FLAGS ] & K_DUE ) !== 0 ) recordSettle();', '' ],
	[ 'record: published and never put', R, 'kernel.record_put( _due.at * 4, _due.count );', '' ],
	[ 'record: a page is read before it is put', P, 'recordSettle();', '' ],
	[ 'record: the page is not marked', R, 'block.page.mark( block.offset, block.offset + block.size );', '' ],
];


// node materials ( 3rs/WEBGPU-SEAM.md )
const M = 'src/wasm/recordNodes.js';
const SB = 'src/nodes/lighting/ShadowBaseNode.js';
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
	[ 'nodes: quick before the render\'s own updates have run', M, 'sync.render === nodeFrame.renderId && ( sync.epoch === epoch || ( between && sync.renders === renders && stillSo( facts ) ) ) &&', '' ],
	[ 'nodes: callbacks per object are quick', M, 'if ( facts.loud ) facts.quick = false;', '' , 'if ( quiet( n ) === false ) facts.loud = true;', '' ],
	[ 'nodes: a node is as it was built, for ever', M, 'stillSo( facts ) === false', 'false' ],
	[ 'nodes: callbacks per object do not concern the others', M, 'if ( facts.loud || nodeFrame.ran !== ran ) userRan();', 'if ( nodeFrame.ran !== ran ) userRan();', 'return f !== undefined ? f.loud :', 'return f !== undefined ? false :' ],
	[ 'nodes: learned although the matrices do not belong together', M, 'if ( a[ normal.offset + ( i / 3 | 0 ) * 4 + i % 3 ] !== e[ i ] ) return;', ';' ],
	[ 'nodes: buffers and arrays are not written', M, 'for ( const g of r.groups ) bindings._update( g, r.bindings );', '' ],
	[ 'nodes: the halves do not swap', M, 'U32[ at + R_FLAGS ] ^= K_HALF;', '' ],
	[ 'nodes: nobody is told what the shared nodes show', R, 'if ( _worldOf === null ) return;', 'return;' ],
	[ 'nodes: onBeforeShadow finds what the shared nodes showed before', SB, 'if ( onBeforeShadow !== stockBeforeShadow ) recordShown();', '' ],
	[ 'nodes: a still object in a shadow map is not in the shared nodes', O, 'recordSame( renderObject );\n			recordShows( renderObject );', 'recordSame( renderObject );' ],
	// Nor: forgetting the record when a uniform's getter throws ( after a throw every object is drawn by three first ).
	[ 'nodes: a render inside a once-a-render callback changes nothing', M, 'facts.quick && nested === false', 'facts.quick' ],
	[ 'nodes: never', M, 'if ( whole && ( r === null || r.known === false ) ) learn( renderObject, facts );', '' ],
];
const { nodeCases } = await import( './nodes.mjs' ), nodesHow = [ '--only', [ ...Object.keys( nodeCases ), 'recLoud' ].join( ',' ), '--random', '30' ];
// the parts beside plain meshes in plain passes ( kinds.mjs )
const kinds = [
	[ 'kinds: a number lent to the shadow material is not looked at', R, 'if ( material[ scalars[ i ] ] !== scalars[ i + 1 ] ) return false;', ';' ],
	[ 'kinds: a value of the user\'s in a shadow block is not seen', R, 'if ( r.maps.length > 0 || r.numbers.length > 0 ) return false;', '', 'const p = facts.propertyOf.get( u.nodeUniform.node )', 'if ( facts.propertyOf.has( u.nodeUniform.node ) === false ) continue;\n			const p = facts.propertyOf.get( u.nodeUniform.node )' ],
	[ 'kinds: numbers lent to an override material', R, 'const lendable = material !== null && facts.properties.some( p => LENT.includes( p ) );', 'const lendable = false;' ],
	[ 'kinds: onBeforeShadow is quiet', SB, 'if ( onBeforeShadow !== stockBeforeShadow ) userRan();', '' ],
	[ 'kinds: onAfterShadow is quiet', SB, 'if ( onAfterShadow !== stockAfterShadow ) userRan();', '' ],
	[ 'kinds: the attributes of a still object in a shadow map', O, 'this.lookAtAttributes( renderObject );\n			recordSame', 'recordSame' ],
	[ 'kinds: the geometry does not matter in a shadow map', O, 'this.getNote( _geometryNotes, geometry ).version === record.geometryVersion && this.sameInstances', 'this.sameInstances', 'record.geometry === geometry &&', '' ],
	[ 'kinds: the first of a shadow map does not refresh what is shared', O, 'recordSynced( this, renderObject, nodeFrame.renderId ) && record.geometry', 'record.geometry' ],
	// Not here: sameInstances() for an InstancedMesh. Its data are vertex attributes, and those are looked at at every turn: a second lock.
	[ 'kinds: instance data are looked at with the geometry', O, 'first || renderObject.object.isInstancedMesh === true', 'first' ],
	[ 'kinds: a center does not matter', O, 'return record.centerX === object.center.x && record.centerY === object.center.y;', 'return true;' ],
	[ 'kinds: assist: moved is not seen', R, 'if ( MEM_U32[ r.at + R_RESULT ] === SAME ) return 0;', 'return 0;' ],
	[ 'kinds: assist: the normal matrix of before', R, 'from = nextHalf( r ) + 16', 'from = ( r.at + R_HALF >>> 1 ) + ( MEM_U32[ r.at + R_FLAGS ] & K_HALF ) * 25 + 16' ],
	[ 'kinds: assist: the halves do not swap', R, 'MEM_U32[ r.at + R_FLAGS ] ^= K_HALF;\n			MEM_U32[ r.at + R_RESULT ] = SAME;\n			r.cw', 'MEM_U32[ r.at + R_RESULT ] = SAME;\n			r.cw' ],
	[ 'kinds: assist: a result for an older matrix is good', R, 'const isCurrent = r => MEM_U32[ r.at + R_RVERSION ] === MEM_U32[ ( r.handle.f - 8 ) >>> 2 ] &&', 'const isCurrent = r =>' ],
	[ 'kinds: assist: it moved while three refreshed it', R, 'if ( MEM_U32[ ( h.f - 8 ) >>> 2 ] !== beganAt ) return false;', '' ],
	[ 'kinds: assist: a normal matrix of the user\'s is taken over', R, 'if ( r.normal !== null && known( r.normal.nodeUniform.node ) === false ) return false;', '' ],
	[ 'kinds: assist: the range is not written', 'src/renderers/common/UniformsGroup.js', 'if ( known === 1 ) { this.addUniformUpdateRange( uniform ); return true; }', 'if ( known === 1 ) return true;' ],
];

// objects that are drawn together ( batches.mjs ). Those of the kernel's side, 3rs/kernel/src/batch.rs, have to be built: 3rs/test/webgpu-reads/batch-kernel-mutants.mjs
// Not here, because another guard stands behind each: callbacks for all ( the objects are not plain() either ); the group of the open run ( the entries say it too ); a render object function of the user's ( record.js knows no list then ); `static` in plain() ( project.js looks at it ); a record learned again ( R_AHEAD ); a group's stamp at the draw ( the second scan asks again );
// the epoch at the draw ( beforeUser() and `made` ); another target's entries ( the group's pipeline and notes ); beforeUser()'s flush and the last flush ( the pass's end flushes ); override materials and callbacks in refuse() ( no record, or no entry, for them ).
const plans = 'src/wasm/batch.js', batcher = 'src/renderers/webgpu/utils/WebGPUBatcher.js';
const batches = [
	[ 'nothing is reported', 'src/wasm/touch.js', 'if ( h !== undefined ) MEM_U32', 'if ( false ) MEM_U32' ],
	[ 'another geometry is not reported', 'src/wasm/cull.js', 'if ( touchColumn !== null && was !== g ) touched( o );', '' ],
	[ 'another material is not reported', 'src/wasm/cull.js', 'if ( touchColumn !== null && o[ kMaterial ] !== m ) touched( o );', '' ],
	[ 'receiveShadow is not reported', 'src/wasm/shadow.js', 'if ( touchColumn !== null && o[ kReceiveShadow ] !== v ) touched( o );', '' ],
	[ 'callbacks are not reported', plans, 'value( v ) ); touched( this ); planStats', 'value( v ) ); planStats' ],
	[ 'count is not reported', 'src/wasm/touch.js', 'this[ kCount ] = v; touched( this );', 'this[ kCount ] = v;' ],
	[ 'count is not looked at after code of the user\'s', plans, 'if ( plan.watched ) for', 'if ( false ) for' ],
	[ 'callbacks given while nobody listened are not noticed', plans, 'if ( back ) heard ++;', '' ],
	[ 'a material may change its structure', plans, '|| cell.structure !== row.structure ) {', ') {' ],
	[ 'a material may change its state', plans, 'number === 0 || cell.number !== number ||', '' ],
	[ 'what the kernel showed is not noted', O, 'recordShowed( renderObject._record ) ) renderObjectData.materialVersion = - 1;', 'false ) ;' ],
	[ 'neither the witness nor the notes of a group tell', plans, 'if ( batcher.quick === false ) { plan.setGroup( g ); break; }', '', 'known = g.notes !== null && same( g.notes, notes );', 'known = g.notes !== null;' ],
	[ 'a list made again inside itself is not noticed', plans, '{ plan.made ++; plan.keep = plan.scan + KEEP; }', '' ],
	[ 'no member is looked at', plans, 'export function batchLook( list, f ) {', 'export function batchLook( list, f ) { return true;' ],
	[ 'one winding for all', plans, 'return MEM_U32[ r.at + R_FLAGS ] & K_CW;', 'return 0;' ],
	[ 'the pages are not said to have changed', plans, 'if ( moved + valued > 0 ) batcher.pool.changed();', '' ],
	[ 'the order of objects with polygon offset may change', plans, '&& material.polygonOffset !== true', '' ], [ 'the order of objects that write no colour may change', plans, '&& material.colorWrite === true', '' ],
	[ 'any depth function may change places', plans, '&& ( material.depthFunc === LessEqualDepth || material.depthFunc === LessDepth )', '' ],
	[ 'depth is not asked for', batcher, "return 'depth';", 'void 0;' ], [ 'blending is not asked for', batcher, "return 'blending';", 'void 0;' ], [ 'kinds are not asked for', batcher, "return 'kind';", 'void 0;' ],
	[ 'other vertices will do', batcher, 'if ( vertexBuffers[ i ] !== run.vertexBuffers[ i ] ) return false;', '' ], [ 'other textures will do', batcher, 'if ( isSame( backend, a[ k ], b[ k ] ) === false ) return false;\n\n				} else', '\n				} else' ], [ 'another count will do', batcher, 'run.count === parameters.vertexCount && ', '' ],
	[ 'another pipeline will do', batcher, 'run.pipeline === pipelineData.pipeline && ', '' ],
	[ 'whatever is transparent may join', batcher, '( material.transparent !== undefined || renderObject._sourceMaterial === null )', 'false' ],
	[ 'the override material is not looked at', plans, 'if ( over.epoch !== epoch ) over.look( override );', '' ],
	[ 'what the object lends is not looked at', plans, 'm = lentNothing( source ) && ', 'm = ' ],
	[ 'its numbers are not looked at', plans, 'if ( override[ scalars[ i ] ] !== scalars[ i + 1 ] ) good = false;', '' ],
	[ 'the side in the shadow is not looked at', plans, ' || cell.side !== source.shadowSide', '' ],
	[ 'callbacks of a shadow map are not asked for', plans, 'plainShadow( object, renderObject.renderer ) === false', 'false' ],
	[ 'callbacks of a shadow map are not reported', plans, ", [ 'onBeforeShadow', getBeforeShadow ], [ 'onAfterShadow', getAfterShadow ]", '' ],
	[ 'castShadow is not reported', 'src/wasm/shadow.js', 'if ( touchColumn !== null && o[ kCastShadow ] !== v ) touched( o );', '' ],
	[ 'one plan for all override materials', plans, 'plans[ i ].context === context && plans[ i ].override === override', 'plans[ i ].context === context' ],
	[ 'one plan for all targets', plans, 'plans[ i ].context === context && plans[ i ].override === override', 'plans[ i ].override === override' ]
];

// patterns of applications ( wraps.mjs ). Not here: a page of uniforms for each render context ( writes between passes cost time, not pixels ),
// the submit of a compute group does not write the pages ( likewise time; with 'pool-contexts' off it has to ),
// userRan() for a render in there ( the note of what ran has the number of the render too ), CF_LOD taken from a LOD with an accessor of its own ( what the accessor says is in CF_VISIBLE by then, and the kernel's levels are three's ),
// the fields of an object taken into the slab again ( a plain one is taken in by adoptFields too ), worldWritten() in isCurrent() ( no code of the user's has been found that runs within such a refresh ), joinPlain() ( without it such an object is driven by three's code all the same )
const L = 'src/wasm/plain.js', K = 'src/wasm/cull.js', J = 'src/wasm/project.js';
const wraps = [
	[ 'wraps: what ran between two objects is not seen', W, 'if ( wrapped ) gapRan();', '' ],
	[ 'wraps: the function sees what an earlier object left', W, 'if ( wrapped ) recordShown(); // 3rs: and may run now', '' ],
	[ 'wraps: a compute in there is not seen', W, 'if ( between ) userRan(); // 3rs: updates', '// 3rs: updates' ],
	[ 'wraps: functions put into nodes meanwhile', M, 'sync.renders === renders && stillSo( facts )', 'sync.renders === renders' ],
	[ 'wraps: likewise, without nodes of the material', R, 'if ( n.update !== updates[ i * 2 ] || n.updateReference !== updates[ i * 2 + 1 ] ) return false;', '' ],
	[ 'wraps: a shared group is to be written again', R, 'if ( g === undefined || g.of !== b || g.version !== b.groupNode.version ) return false;', '' ],
	[ 'wraps: pipeline states are good for the whole list', PS, 'return listKnown() === false ? 0 :', 'return', 'row.epoch !== epoch', 'row.epoch !== epoch && ( epoch & 3 ) === 0' ],
	[ 'rest: accessors of the application\'s', L, 'if ( d !== undefined && d.get !== undefined ) return true;', '' ],
	[ 'rest: accessors of its classes', L, 'if ( hasOwn.call( p, name ) ) ok = false;', '' ],
	[ 'rest: the matrix is the one of before', L, 'if ( ( held & X_L ) === 0 )', 'if ( false )' ],
	[ 'rest: the world matrix is the one of before', L, 'if ( ( held & X_W ) === 0 )', 'if ( false )' ],
	[ 'rest: nor given', L, 'delete o[ name ]; o[ name ] = d.value;', 'delete o[ name ];' ],
	[ 'rest: never', L, 'plainTree( scene ); r.nodes', 'r.nodes' ],
	[ 'rest: for good', L, 'slabTree( scene ); r.handled', 'r.handled' ],
	[ 'rest: matrixWorldNeedsUpdate is forgotten', L, '( flags & F_NEEDS ) !== 0', 'false' ],
	[ 'rest: records are learned again at every draw', R, 'if ( r === null || r.vain < 4 ||', 'if ( r === null || r.vain < 1e9 ||' ],
	[ 'rest: records never again', R, 'if ( -- r.wait === 0 ) return false;', '' ],
	[ 'rest: pipeline states never again', PS, 'row.wait --; pipeCoverage', 'pipeCoverage' ],
	[ 'own: what is asked is taken for hidden', K, 'for ( let i = 0; i < c.own.length; i ++ ) U8[ c.own[ i ] + R_CF ] |= CF_VISIBLE;', '' ],
	[ 'own: and is not asked', K, 'c.own.forEach( setApart );', '' ],
	[ 'own: not tried any more', J, 'idle.wait --; coverage', 'coverage' ],
	[ 'held: a matrix that was written since is the slab\'s', S, 'return e[ 12 ] === F64[ b + 12 ]', 'return true || e[ 12 ] === F64[ b + 12 ]' ],
	[ 'held: three of its numbers will do', S, 'e[ 0 ] === F64[ b ] &&', 'true ||' ],
	[ 'methods: exchanged, and the order stays', S, 'c.version !== allOrders || c.methods !== methods || VERIFY', 'c.version !== allOrders || VERIFY', 'c.version !== allOrders || c.methods !== methods || VERIFY', 'c.version !== allOrders || VERIFY' ],
	[ 'methods: within the pass', S, 'c.version !== allOrders || c.methods !== methods || root[ kOrder ]', 'c.version !== allOrders || root[ kOrder ]' ],
];

const match = process.argv.includes( '--match' ) ? process.argv[ process.argv.indexOf( '--match' ) + 1 ] : ''; // only those with this in their name
for ( const list of [ mutants, pool, record, recordPool, notes, values, valuesPool, kinds, nodes, pipe, wraps, batches ] ) list.splice( 0, Infinity, ...list.filter( m => m[ 0 ].includes( match ) ) );

const tmp = fs.mkdtempSync( path.join( os.tmpdir(), '3rs-webgpu-mutants-' ) );
let alive = 0;
fs.cpSync( path.join( root, 'src' ), path.join( tmp, 'src' ), { recursive: true } ); fs.copyFileSync( path.join( root, 'package.json' ), path.join( tmp, 'package.json' ) );
const play = how => { const r = spawnSync( process.execPath, [ path.join( here, 'run.mjs' ), '--tree', tmp, ...how, ...( process.argv.includes( '--draws' ) ? [ '--draws' ] : [] ) ], { encoding: 'utf8' } ); return { ...r, ran: /^[1-9]\d* cases, \d+ bad/m.test( r.stdout ) }; };
const lists = process.argv.includes( '--pool' ) ? [ [ pool, [ '--pool' ] ] ] : process.argv.includes( '--record' ) ? [] : [ [ mutants, [] ], [ pool, [ '--pool' ] ] ];
if ( process.argv.includes( '--pipestate' ) ) lists.splice( 0, lists.length, [ pipe, [ '--only', Object.keys( pipeCases ).join(), ...( process.argv.includes( '--quick' ) ? [] : [ '--random', '10' ] ) ] ] );
else if ( process.argv.includes( '--batches' ) ) lists.splice( 0, lists.length, [ batches, [ '--draws', '--pool', '--batches', '--random', '40' ] ] );
else if ( process.argv.includes( '--kinds' ) ) lists.splice( 0, lists.length, [ kinds, process.argv.includes( '--short' ) ? [ '--only', Object.keys( kindCases ).join() ] : [ '--random', '30' ] ] );
else if ( process.argv.includes( '--wraps' ) ) lists.splice( 0, lists.length, [ wraps, [ '--wraps', '--only', Object.keys( wrapCases ).join(), '--random', process.argv.includes( '--short' ) ? '0' : '40' ] ] );
else if ( process.argv.includes( '--nodes' ) ) lists.splice( 0, lists.length, [ nodes, process.argv.includes( '--short' ) ? nodesHow.slice( 0, 2 ) : nodesHow ] );
else if ( process.argv.includes( '--values' ) ) lists.splice( 0, lists.length, [ values, valuesHow ], [ valuesPool, [ ...valuesHow, '--pool' ] ], [ notes, [ '--off', 'materials', '--random', '30' ] ] );
else if ( ! process.argv.includes( '--pool' ) ) lists.push( [ wraps, [ '--wraps', '--only', Object.keys( wrapCases ).join(), '--random', '40' ] ], [ values, valuesHow ], [ valuesPool, [ ...valuesHow, '--pool' ] ], [ notes, [ '--off', 'materials', '--random', '30' ] ], [ nodes, nodesHow ], [ kinds, [ '--random', '30' ] ], [ pipe, [ '--only', Object.keys( pipeCases ).join(), ...( process.argv.includes( '--quick' ) ? [] : [ '--random', '10' ] ) ] ], [ record, [ '--random', '30' ] ], [ recordPool, [ '--pool' ] ] );
for ( let i = lists.length - 1; i >= 0; i -- ) if ( lists[ i ][ 0 ].length === 0 ) lists.splice( i, 1 ); // ( --match )
if ( lists.length === 0 ) { console.log( 'no mutant of that name' ); process.exit( 2 ); }
for ( const [ list, how ] of lists ) { // the unchanged copy first: where it does not pass every mutant would look killed

	if ( process.argv.includes( '--texts' ) ) break; // only: does each mutant still find its text?
	const r = play( how );
	console.log( `unchanged ${ how.join( ' ' ) }: ${r.status === 0 && r.ran ? 'passes' : 'FAILS, no mutant was tried: ' + ( r.stdout.slice( - 300 ) + r.stderr.slice( 0, 300 ) )}` );
	if ( r.status !== 0 || ! r.ran ) { fs.rmSync( tmp, { recursive: true } ); process.exit( 2 ); }

}

for ( const [ list, how ] of lists ) for ( const [ name, file, ...edits ] of list ) {

	const at = path.join( tmp, file ), was = fs.readFileSync( at, 'utf8' ); let now = was;
	for ( let i = 0; i < edits.length; i += 2 ) { if ( ! now.includes( edits[ i ] ) ) now = null; if ( now === null ) break; now = now.replace( edits[ i ], () => edits[ i + 1 ] ); }
	if ( now === null ) { alive ++; console.log( 'NO SUCH TEXT', name ); continue; }
	if ( process.argv.includes( '--texts' ) ) continue;
	fs.writeFileSync( at, now );
	let r = play( how ); if ( r.status === 0 && list === mutants ) r = play( [ ...how, '--no-record' ] ); // the draw records stand before some of the memos
	if ( r.status === 0 && list === batches ) r = play( [ ...how, '--order', 'free', '--seed', '100' ] );
	if ( r.status === 0 && list === batches ) { const o = spawnSync( process.execPath, [ path.join( here, 'batch-order.mjs' ), '--tree', tmp, '--random', '120' ], { encoding: 'utf8' } ); if ( o.status === 1 && /^\d+ programs/m.test( o.stdout ) ) { r = { ...o, ran: true, stdout: 'batchOrder DIFFERENT' }; } } // the oracle sees no ties between different shapes
	fs.writeFileSync( at, was );
	const by = [ ...r.stdout.matchAll( /^(\w+) (?:DIFFERENT|without|matrices|the case|of node)/gm ) ].map( m => m[ 1 ] );
	if ( r.status === 0 || ! r.ran ) alive ++; // a run that does not reach its last line says nothing
	console.log( ! r.ran ? 'NO RESULT' : r.status === 0 ? 'ALIVE ' : 'killed', name, '|', by.length ? by.slice( 0, 6 ).join( ' ' ) + ( by.length > 6 ? ` and ${by.length - 6} more` : '' ) : r.status === 0 ? '' : r.stderr.slice( 0, 200 ) );

}

fs.rmSync( tmp, { recursive: true } );
const n = lists.reduce( ( sum, [ list ] ) => sum + list.length, 0 );
console.log( process.argv.includes( '--texts' ) ? `${n - alive} of ${n} find their text, none was tried` : `${n - alive} of ${n} killed` );
process.exit( alive ? 1 : 0 );
