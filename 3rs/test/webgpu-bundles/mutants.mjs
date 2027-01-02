// Has run.mjs teeth? Each mutant is this tree with one guard of the bundles ( or one field in the notes of materials ) taken out; some case must notice.
//   node 3rs/test/webgpu-bundles/mutants.mjs [--oracle DIR] [--fields | --guards] [--match REGEXP] [--texts] [--not-known]      Exit 1 if one survives that is not named in `known`
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname( fileURLToPath( import.meta.url ) ), root = path.resolve( here, '../../..' ), args = process.argv, opt = k => args.includes( '--' + k ) ? args[ args.indexOf( '--' + k ) + 1 ] : null;
const B = 'src/wasm/bundles.js', N = 'src/wasm/bundleNotes.js', R = 'src/renderers/common/Renderer.js', G = 'src/renderers/webgpu/WebGPUBackend.js', U = 'src/renderers/webgpu/utils/WebGPUBindingUtils.js', P = 'src/renderers/webgpu/utils/WebGPUUniformPool.js', C = 'src/wasm/record.js';

const guards = [
	// the turn: the object
	[ 'callbacks are not looked for', B, "if ( object.onBeforeRender !== stockBeforeRender || object.onAfterRender !== stockAfterRender ) why = 'loud';", 'if ( false ) ;' ],
	[ 'another material', B, 'e.material !== item.material || e.geometry', 'e.geometry' ],
	[ 'another geometry', B, 'e.geometry !== item.geometry ||', '' ],
	[ 'another group', B, 'group !== item.group ||', '' ],
	[ 'another slot', B, 'e.handle !== h || record.known', 'record.known' ],
	[ 'the record is gone', B, 'record.known === false ||\n', '\n' ],
	[ 'another clipping context', B, 'e.clip !== item.clippingContext || ', '' ],
	[ 'the clipping planes', B, 'e.clipKey !== e.clip.cacheKey ||', '' ],
	[ 'receiveShadow', B, 'e.receive !== object.receiveShadow ||', '' ],
	[ 'static', B, 'object.static === true || e.copies', 'e.copies' ],
	[ 'count', B, 'e.copies !== object.count ||', '' ],
	[ 'start of a group', B, 'group.start !== e.start ||', '' ],
	[ 'count of a group', B, '|| group.count !== e.count', '' ],
	[ 'a matrix in user hands', B, '|| worldIsSlabs( object, h ) === false ) why', ') why' ],
	[ 'the scene', B, "if ( e.scene !== plan.version ) why = 'scene';\n				else if", 'if' ],
	[ 'the material', B, 'm.version !== e.materialVersion', 'false' ],
	[ 'the material is looked at once', B, 'if ( m.epoch !== epoch ) m.look();', 'if ( m.epoch !== m.epoch ) m.look();' ],
	[ 'the geometry', B, 'g.version !== e.geometryVersion || g.odd', 'g.odd' ],
	[ 'the geometry is looked at once', B, 'if ( g.epoch !== epoch ) g.look();', 'if ( g.epoch !== g.epoch ) g.look();' ],
	[ 'a geometry that cannot be told', B, '|| g.odd ) why', ') why' ],
	[ 'the shared blocks of the render', B, 'observer.renderId !== renderId || ', '' ],
	[ 'textures and numbers of the block', B, '( e.looks !== null && ( ( e.looks.epoch !== epoch || e.looks.turn !== slowTurns ) ? e.looks.look() : e.looks.same ) === false ) ||', '' ],
	[ 'they are looked at once', B, '( e.looks.epoch !== epoch || e.looks.turn !== slowTurns )', 'e.looks.turn === 0' ],
	[ 'another object may have left another', B, '|| e.looks.turn !== slowTurns )', ')' ],
	[ 'a moved object before its state is refreshed', B, '|| ( ( observer.syncedRender !== renderId || observer.syncedEpoch !== epoch ) && MEM_U32[ record.at + R_VERSION ] !== MEM_U32[ ( h.f - 8 ) >>> 2 ] ) ) why', ') why' ],
	[ 'the scene is looked at once a render', B, 'if ( plan.epoch !== epoch ) lookAtScene( r );\n				if ( m.', 'if ( plan.version === 0 ) lookAtScene( r );\n				if ( m.' ],
	[ 'an entry stays good while three draws', R, 'if ( renderObject._entry !== null && renderObject._entry.good ) bundlesSpoil( renderObject._entry ); // 3rs: three\'s from here ( src/wasm/bundles.js )', '' ],
	[ 'good at once', B, '{ bundleShy.values ++; return; }', '{ bundleShy.values ++; }' ],
	[ 'good whatever three knows', B, '{ bundleShy.asked ++; return; }', '{ bundleShy.asked ++; }' ],
	[ 'good though the notes cannot be kept', B, '{ bundleShy.notes ++; return; }', '{ bundleShy.notes ++; }' ],
	[ 'good though user nodes are in it', B, 'observer.hasNode || data === undefined', 'data === undefined' ],
	[ 'instances are good', B, 'object.isInstancedMesh === true || object.static === true )', 'object.static === true )' ],
	[ 'the lights are asked for too early', B, 'observer.lightsAsked( r.lightsNode, renderId )', 'observer.getLights( r.lightsNode, renderId )' ],
	// what the block of a still object shows
	[ 'still: nobody finds out', B, '		renderObject.getMonitor().learn( renderObject, epoch, true );\n', '' ],
	[ 'still: the values', C, 'if ( late && ( row === null || ', 'if ( late && ( ' ],
	[ 'still: the environment', C, '( facts.environment && showsEnvironment( r.binding, material, scene ) === false ) ||', '' ],
	[ 'still: disposed textures', C, '|| texturesAre( r.maps, renderObject.renderer._textures ) === false ) ) return false;', ') ) return false;' ],
	[ 'still: another texture, of an unknown version', C, '&& c.generation === b.texture.version )', ')' ],
	[ 'still: the texture of the last object', C, '( late ? valueFor( b.textureNode, facts, material ) : b.textureNode.value )', 'b.textureNode.value' ],
	// of the scene
	...[ 'context.width', 'context.height', 'renderer._nodes.getCacheKey( scene, lightsNode )', 'disposedTextures', 'scene.environmentIntensity', 'rotation.y' ].map( x => [ 'the scene: ' + x, B, ...( x === 'disposedTextures' ? [ 'lightsNode ), disposedTextures,', 'lightsNode ), 0,' ] : [ ' ' + x + ',', ' 0,' ] ) ] ),
	[ 'the scene: the formats', B, 'now.push( contextState( context, renderer.backend.utils ),', 'now.push( 0,' ],
	[ 'the scene: the target', B, 'target !== null ? target : (', '0 && (' ],
	[ 'the scene: the version of the environment', B, 'now.push( e.version, e.pmremVersion,', 'now.push( 0, 0,' ],
	[ 'the scene: lights with maps', B, 'now.push( l.map, l.cacheVersion, l.shadowMapWidth, l.shadowMapHeight )', 'now.push( 0 )' ],
	// the kernel's answers
	[ 'the kernel refuses in vain', B, 'if ( refused === 0 ) return 0;', 'return 0;' ],
	[ 'refused ones lose their place', B, 'three( r, f, list[ end - n + k ] );', 'three( r, f, list[ end - n + k + 1 ] ?? list[ end - n + k ] );' ],
	[ 'what they showed is not told', B, 'if ( moved > 0 ) recordShows( queue[ first + last ].renderObject );', '' ],
	[ 'the front face', B, '( backend.get( renderObject ).frontFaceCW === true ? 1 : 0 )', '2' ],
	// the chunks
	[ 'any keys are the same', B, 'if ( keys[ i ] !== k ) { keys[ i ] = k; same = false; }', 'keys[ i ] = k;' ],
	[ 'the length of a chunk', B, 'let same = c.length === l;', 'let same = true;' ],
	[ 'a shared bind group that was replaced', B, 'if ( c.data[ i ].group !== c.were[ i ] )', 'if ( false )' ],
	[ 'the object\'s bind group that was replaced', B, 'backend.get( bindings[ i ] ).group === e.group && e.block.own === null', 'true' ],
	[ 'the textures of the object\'s group', B, "rest += idOf( t.texture ) + ( b.store === true ? 's' + b.mipLevel : '' ) + ',';", '' ],
	[ 'the positions\' groups are kept', B, '|| c.rests[ i ] !== key.rest ) {', ') {' ],
	[ 'the key forgets the counts', B, 'idOf( pipeline ), count, first, instances,', 'idOf( pipeline ),', 'k.count === count && k.first === first && k.instances === instances &&', '' ],
	[ 'the key forgets the vertex buffers', B, '...vertex.map( v => idOf( v ) + \':\' + idOf( backend.get( v ).buffer ) ),', '' ],
	[ 'the key forgets the index', B, 'index === null ? 0 : idOf( index ), index === null ? 0 : idOf( indexBuffer ),', '' ],
	[ 'the key forgets the pipeline', B, '[ idOf( pipeline ), count', '[ count', 'k.pipeline === pipeline &&', '' ],
	[ 'one entry, one key', B, 'const k = kinds[ start + i ];', 'const k = queue[ start + i ].key;' ],
	[ 'drawn twice, with another block', B, '&& e.serial === serial ) flush( r );', '&& false ) flush( r );' ],
	[ 'the pass keeps what it had before a bundle', B, 'sets.pipeline = null; sets.index = null; sets.attributes = {}; sets.bindingGroups = [];', '' ],
	[ 'bundles out of order', B, '	execute( contextData );\n	const { render } = renderer.info,', '	const { render } = renderer.info,' ],
	[ 'a hole among the pages', B, 'if ( page !== undefined ) page.write', 'page.write' ],
	[ 'larger blocks in the old places', B, 'while ( c.keys[ i ].size > stride ) stride *= 2;', ';' ],
	// draws that are three's
	[ 'objects with callbacks do not wait', B, '		flush( r );\n		f.call(', '		f.call(' ],
	[ 'the blend constant', B, 'material.blending === CustomBlending ||', '' ],
	[ 'the stencil reference', B, '|| ( context.stencil === true && material.stencilWrite === true )', '' ],
	[ 'batches', B, 'object.isBatchedMesh === true || ( geometry', '( geometry' ],
	[ 'a copy of the picture does not wait', G, 'bundlesFlush( renderContext );', '' ],
	[ 'a list inside a list takes the outer one\'s draws', R, 'const was = bundlesPause()', 'const was = taking' ],
	[ 'another pass', B, 'passId !== null || renderer._currentRenderBundle', 'renderer._currentRenderBundle' ],
	[ 'inside a BundleGroup', B, 'renderer._currentRenderBundle !== null ||', '' ],
	[ 'occlusion queries', B, 'context.occlusionQueryCount > 0 ||', '' ],
	// the blocks
	[ 'positions are not written', B, 'if ( page !== undefined ) page.write( device.queue );', ';' ],
	[ 'what is due is not settled', B, '			recordSettle();\n\n			for ( const c', '			for ( const c' ],
	[ 'a run of positions is one short', B, '( end - i ) * stride );\n			i = end;', '( end - i - ( end - i > 1 ? 1 : 0 ) ) * stride );\n			i = end;' ],
	[ 'positions stay dirty', B, '		U8.fill( 0, dirty, dirty + l );\n', '', 'this.isDirty = false;\n		const', 'const' ],
	[ 'singles read a page that was not written', B, 'if ( e.block !== null ) backend.uniformPool.want( e.block.page );', '' ],
	[ 'three\'s draws read a page that was not written', G, 'if ( renderObject._entry !== null && renderObject._entry.unseen ) bundlesRead( renderObject._entry );', '' ],
	[ 'a wanted page is not looked at', P, 'this.wanted[ i ].see();', '' ],
	[ 'a page is wanted once', P, 'for ( let i = 0; i < this.wanted.length; i ++ ) this.wanted[ i ].wanted = false;', '' ],
	[ 'a buffer in user hands is not copied', B, 'if ( pool.detached.size > 0 ) copyDetached( lane, device, pool );', '' ],
	[ 'a block in user hands stays good', P, '.good = false', '.good = true' ],
	[ 'values lack what the kernel did', C, 'parts = r.parts | MEM_U32[ at + R_BEHIND ];', 'parts = r.parts;' ],
	[ 'only the first read is brought up to date', C, 'if ( r.auto ) binding._ahead = r;', '' ],
	[ 'a handle of a disposed object', B, '	e.good = false;\n	leave( e );\n\n}\n\n// ---- the draw', '	leave( e );\n\n}\n\n// ---- the draw' ],
	// notes
	[ 'notes: a texture', N, 'if ( t.version !== this.versions[ i ] ) { this.versions[ i ] = t.version; same = false; }', '' ],
	[ 'notes: a texture\'s matrix', N, 'if ( w[ 9 + i ] !== e[ i ] ) { w[ 9 + i ] = e[ i ]; same = false; }', '' ],
	...[ 't.version', 't.matrixAutoUpdate', 't.rotation', 'o.x', 'o.y', 'r.x', 'r.y', 'c.x', 'c.y' ].map( ( x, i ) => [ 'notes: a texture\'s ' + x, N, `w[ ${i} ] === ${x}`, 'true' ] ),
	[ 'notes: the geometry', N, 'if ( this.noted !== version ) { this.noted = version; this.version ++; }', '' ],
	[ 'notes: a disposed attribute', N, 'if ( gone ) this.version ++;', '' ],
	[ 'notes: dynamic attributes', N, 'if ( b.usage === DynamicDrawUsage ) odd = true;', '' ],
	[ 'notes: a dynamic index', N, '|| ( index !== null && index.usage === DynamicDrawUsage )', '' ],
	[ 'notes: video textures', N, 't.isTexture !== true || t.isVideoTexture === true ||', '' ],
];

// Survivors that are meant: a second lock, or nothing that a picture shows
export const known = {
	'another slot': 'an object gets another slot only after it was disposed, and then its render objects are made anew; the kernel refuses a record that is not known',
	'the record is gone': 'three forgets a record only where it draws the object itself, which ends the entry; the kernel refuses a record that is not known',
	'the clipping planes': 'a context with other planes has other programs, and each program an observer, whose first object is three\'s in every render: the rest follow it',
	'textures and numbers of the block': 'a net: the stamp of the scene and the notes of materials have all that is known to us',
	'they are looked at once': 'of the same net', 'another object may have left another': 'of the same net',
	'good though the notes cannot be kept': 'the geometry is asked again at every turn, and an object with a moving picture has no record',
	'a moved object before its state is refreshed': 'what is shared is refreshed once in a render, by the first object of an observer, which is three\'s',
	'good whatever three knows': 'three has drawn it just now and nothing ran since: movedOnly can only agree',
	'good though user nodes are in it': 'such an object has no record',
	'notes: video textures': 'an object with a moving picture has no record',
	'positions stay dirty': 'the same bytes are written again: only time',
	"notes: a texture's t.version": 'the material\'s own list of versions sees it too',
	'the lights are asked for too early': 'no case here shows it: webgpu-reads does, when its draws are compared',
	...Object.fromEntries( [ 'the environment', 'disposed textures', 'another texture, of an unknown version' ].map( x => [ 'still: ' + x, 'a net: where it matters three refreshes the object itself, in all cases known to us' ] ) ),
	'the scene: context.width': 'the size is in the block of the render, in none of an object', 'the scene: context.height': 'as the width',
	'the scene: renderer._nodes.getCacheKey( scene, lightsNode )': 'other lights or fog are other programs: as the clipping planes', 'the scene: the formats': 'other formats are another context, with entries of its own',
	'the scene: the target': 'a net: nothing that an entry shows is known to hang on it',
	'the scene: the version of the environment': 'a net: a new picture goes into the texture that the objects have',
	'the scene: lights with maps': 'another map is in the key of the lights as well',
	'a shared bind group that was replaced': 'a net: no case here has one replaced',
	'drawn twice, with another block': 'only a callback could move a block between two draws of a list, and it has them drawn first',
	'a handle of a disposed object': 'its entry has left the table as well',
	// fields
	...Object.fromEntries( [ 'anisotropy', 'anisotropyRotation', 'anisotropyMap', 'attenuationDistance', 'dispersion', 'thickness', 'attenuationColor', 'thicknessMap', 'transmission', 'transmissionMap' ].map( x => [ 'field: ' + x, 'objects with anisotropy or transmission are three\'s in every frame, and without them it is not in the shader' ] ) ),
	'field: iridescenceMap': 'three watches it, no node of the WebGPU renderer reads it',
	'field: steps': 'only the volume material has it, and a node reads it at every object: three\'s in every frame ( case volumeSteps )',
	'field: envMapIntensity': 'only for a standard material with an envMap of its own, which is three\'s in every frame',
	'field: ior': 'reflectivity is computed from it, and compared',
	'field: refractionRatio': 'its number is among those of the block',
	'field: linewidth': 'only Line2 reads it, whose geometry is instanced: three\'s', 'field: size': 'only sprites read it', 'field: rotation': 'only sprites read it',
};

const text = fs.readFileSync( path.join( root, N ), 'utf8' ), fields = [];
for ( const [ whole, a ] of new Set( [ ...text.matchAll( /n\.(\w+) === m\.\1(?=\W)/g ) ] ) ) fields.push( [ 'field: ' + a, N, null, a ] );
for ( const [ whole, a ] of text.matchAll( /same[CVE]\( n\.(\w+), m\.\1 \)/g ) ) fields.push( [ 'field: ' + a, N, null, a ] );
const seen = new Set(), only = fields.filter( x => ! seen.has( x[ 0 ] ) && seen.add( x[ 0 ] ) );
const { fieldCases } = await import( './fields.mjs' ), { cases } = await import( './cases.mjs' ), names = Object.keys( fieldCases );

const match = new RegExp( opt( 'match' ) ?? '' ), list = [ ...( args.includes( '--fields' ) ? [] : guards ), ...( args.includes( '--guards' ) ? [] : only ) ].filter( m => match.test( m[ 0 ] ) && ! ( args.includes( '--not-known' ) && known[ m[ 0 ] ] ) );
if ( list.length === 0 ) { console.log( 'no mutant of that name' ); process.exit( 2 ); }

const tmp = fs.mkdtempSync( path.join( opt( 'tmp' ) ?? os.tmpdir(), '3rs-bundle-mutants-' ) );
fs.cpSync( path.join( root, 'src' ), path.join( tmp, 'src' ), { recursive: true } ); fs.copyFileSync( path.join( root, 'package.json' ), path.join( tmp, 'package.json' ) );
const play = ( ...how ) => { const r = spawnSync( process.execPath, [ path.join( here, 'run.mjs' ), '--tree', tmp, '--stop', ...( opt( 'oracle' ) ? [ '--oracle', opt( 'oracle' ) ] : [] ), ...how ], { encoding: 'utf8' } ); return { ...r, ran: /^[1-9]\d* cases, \d+ bad/m.test( r.stdout ) }; };
const first = [ '--only', Object.keys( cases ).join() ], second = [ '--only', 'none', '--random', '60' ], third = [ '--only', names.join() ];
const turns = m => m[ 2 ] === null ? [ third, first ] : [ first, second, third ];
let alive = 0, meant = 0;

if ( args.includes( '--texts' ) === false ) { const r = play(); console.log( `unchanged: ${r.status === 0 && r.ran ? 'passes' : 'FAILS, no mutant was tried: ' + r.stdout.slice( - 600 ) + r.stderr.slice( 0, 300 )}` ); if ( r.status !== 0 || ! r.ran ) { fs.rmSync( tmp, { recursive: true } ); process.exit( 2 ); } }

for ( const m of list ) {

	const [ name, file, ...edits ] = m, at = path.join( tmp, file ), was = fs.readFileSync( at, 'utf8' ); let now = was;
	if ( edits[ 0 ] === null ) now = was.replace( new RegExp( `n\\.${edits[ 1 ]} === m\\.${edits[ 1 ]}(?=\\W)`, 'g' ), 'true' ).replace( new RegExp( `same[CVE]\\( n\\.${edits[ 1 ]}, m\\.${edits[ 1 ]} \\)`, 'g' ), 'true' );
	else for ( let i = 0; i < edits.length && now !== null; i += 2 ) now = now.includes( edits[ i ] ) ? now.replace( edits[ i ], () => edits[ i + 1 ] ) : null;
	if ( now === null || now === was ) { alive ++; console.log( 'NO SUCH TEXT', name ); continue; }
	if ( args.includes( '--texts' ) ) continue;
	fs.writeFileSync( at, now );
	let r; for ( const how of turns( m ) ) { r = play( ...how ); if ( r.status !== 0 ) break; }
	fs.writeFileSync( at, was );
	const by = [ ...r.stdout.matchAll( /^(\w+)(?: DIFFERENT|: \d+ draws)/gm ) ].map( x => x[ 1 ] ), dead = r.status !== 0 && ( r.ran || by.length > 0 || /\w*Error/.test( r.stderr ) );
	if ( r.stderr.includes( 'SyntaxError' ) ) { alive ++; console.log( 'NO PROGRAM', name ); continue; }
	if ( dead === false ) { if ( known[ name ] ) meant ++; else alive ++; }
	console.log( dead ? 'killed' : known[ name ] ? 'known ' : 'ALIVE ', name, '|', by.length ? by.join( ' ' ) : dead ? r.stderr.match( /\w*Error[^\n]*/ )?.[ 0 ] : known[ name ] ?? '' );

}

fs.rmSync( tmp, { recursive: true } );
console.log( args.includes( '--texts' ) ? `${list.length - alive} of ${list.length} find their text, none was tried` : `${list.length - alive - meant} of ${list.length} killed, ${meant} known to live` );
process.exit( alive ? 1 : 0 );
