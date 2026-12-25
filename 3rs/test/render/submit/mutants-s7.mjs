// Mutation check for the render seam S7 / S7b (shadow continuation draws, src/wasm/shadow.js; S7b's geometry facts for
// the shadow walk, src/wasm/cull.js): each mutant removes one thing the continuation must check or do, and the
// differential run of the S7, S7b and S7c scenes (run.mjs --only shadowruns, shadowvsm, shadowpoint, shadowclip,
// shadowunique, shadowgroups, shadowgroupedge, shadowbatched, shadownested; GL stream against pristine r187) must come out DIFFERENT. The file is patched in place and restored in
// `finally`. Exit 0 when the scenes are IDENTICAL unmutated and every mutant is killed.
// A mutant is [ name, ...text pairs ] on shadow.js, or [ name, { file, page, scenes }, ...pairs ]: on another file of src/wasm
// (page: true, on this folder's page.html; also: [ file, text, text ], on a second one),
// and / or run on those scenes only (S7c's mutants run on the S7c scenes; the unmutated run covers all eight).
//   node 3rs/test/render/submit/mutants-s7.mjs        env: PORT (default 8566), STOCK_TREE (as run.mjs), ONLY (a regular
//   expression on the mutants' names: those only), PART=1/2 (every second one, from the first), TEXTS=1 (no browser: only looks whether each text to mutate is there once)
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { control, judge } from './verdict.mjs';

const here = fileURLToPath( new URL( '.', import.meta.url ) );
const tree = path.resolve( here, '../../../..' );
const file = path.join( tree, 'src/wasm/shadow.js' );
const S7C = 'shadowgroups:800,shadowgroupedge:300,shadowbatched:600,shadownested:400';
const MUTANTS = [
	// the test itself: the page's shadowMap.render counter unmarked (every walk then stock's): run.mjs's minimums must fail
	[ 'page: shadowMap.render counter unmarked', { page: true, scenes: 'shadowruns:3000' }, '\tsm.render.__3rsObserver = true;', '' ],
	[ 'no version check (alphaTest bump)', 'd.side !== side || d.version !== ver || d.wireframe', 'd.side !== side || d.wireframe' ],
	[ 'no side check', 'd !== dm || d.side !== side ||', 'd !== dm ||' ],
	[ 'no wireframe check on a material switch', ' || d.wireframe !== false || d.clippingPlanes !== cp', ' || d.clippingPlanes !== cp' ],
	[ 'no front-face flip', 'if ( cw !== cw0 ) {', 'if ( false ) {' ],
	[ 'no setup on a geometry change', 'if ( geometry !== geo0 ) {', 'if ( false ) {' ],
	[ 'upload without arraysEqual', 'if ( j < 16 ) { for ( let i = 0; i < 16; i ++ ) T16[ i ] = F[ b + i ]; gl.uniformMatrix4fv( loc', 'if ( true ) { for ( let i = 0; i < 16; i ++ ) T16[ i ] = F[ b + i ]; gl.uniformMatrix4fv( loc' ],
	[ 'no cache flush', 'for ( let j = 0; j < 16; j ++ ) c[ j ] = F[ prevB + j ];', '' ],
	[ 'customDepthMaterial ignored', ' || ( point ? object.customDistanceMaterial : object.customDepthMaterial ) !== undefined ) break;', ' ) break;' ],
	[ 'customDistanceMaterial ignored (point runs check customDepthMaterial)', '( point ? object.customDistanceMaterial : object.customDepthMaterial ) !== undefined ) break;', 'object.customDepthMaterial !== undefined ) break;' ],
	[ 'FL_SFAST ignored', '( lf & ( FL_SFAST | FL_STOCKPOS | FL_UPDATE ) ) !== FL_SFAST', '( lf & ( FL_STOCKPOS | FL_UPDATE ) ) !== 0' ],
	[ 'first users of a geometry continued (no objects.update)', '( lf & ( FL_SFAST | FL_STOCKPOS | FL_UPDATE ) ) !== FL_SFAST', '( lf & ( FL_SFAST | FL_STOCKPOS ) ) !== FL_SFAST' ],
	[ 'whole draw range', 'const ds = F[ b + 16 ], dc = F[ b + 17 ];', 'const ds = 0, dc = geometry.index !== null ? geometry.index.count : geometry.attributes.position.count;' ],
	[ 'no renderer.info', 'info.calls ++;\n\t\tinfo.triangles += dc / 3;', 'info.triangles += dc / 3;' ],
	[ 'invisible material drawn', 'if ( ! material.visible ) { mvPublishShadowAt( object, b ); continue; } // stock draws nothing for it', '' ],
	[ 'run survives an upload callback in setup', 'if ( setup === true && epoch !== mvEpoch ) {', 'if ( false ) {' ],
	// S7b
	[ 'point: no modelMatrix upload', 'if ( mmLoc !== null ) {', 'if ( false ) {' ],
	[ 'point: modelMatrix upload without arraysEqual', 'if ( q < 16 ) {', 'if ( true ) {' ],
	[ 'point: no modelMatrix cache flush', 'if ( mm !== null ) { const d = mm.cache;', 'if ( false ) { const d = mm.cache;' ],
	[ 'point: modelMatrix from the modelView slot', 'T16[ i ] = F[ b + 18 + i ]; gl.uniformMatrix4fv( mmLoc', 'T16[ i ] = F[ b + i ]; gl.uniformMatrix4fv( mmLoc' ],
	[ 'clip: no clipping-field check on a material switch', ' || d.clippingPlanes !== cp || d.clipShadows !== cs || d.clipIntersection !== ci ) break;', ' ) break;' ],
	[ 'clip: clipShadows not compared', ' || d.clipShadows !== cs ||', ' ||' ],
	[ 'clip: clipIntersection not compared', ' || d.clipIntersection !== ci ) break;', ' ) break;' ],
	[ 'facts: synced once, never refreshed', { file: 'cull.js' }, 'U32[ geomFl[ j ] ] = gfacts ? geometryFacts( g, geomDr[ j ] ) : 0;', 'if ( gfacts === false ) U32[ geomFl[ j ] ] = 0; else if ( ( U32[ geomFl[ j ] ] & 1 ) === 0 ) U32[ geomFl[ j ] ] = geometryFacts( g, geomDr[ j ] );' ],
	// S7c (on the S7c scenes only: { scenes: S7C })
	[ 'groups: depth material identity not compared', { scenes: S7C }, 'if ( depthMaterial === gd && depthMaterial.side === gSide', 'if ( gd !== null && depthMaterial.side === gSide' ],
	[ 'groups: side not compared', { scenes: S7C }, 'depthMaterial === gd && depthMaterial.side === gSide && ', 'depthMaterial === gd && ' ],
	[ 'groups: version not compared', { scenes: S7C }, ' && depthMaterial.version === gVer && depthMaterial.wireframe === false &&', ' && depthMaterial.wireframe === false &&' ],
	[ 'groups: a wireframe switch continued', { scenes: S7C }, ' && depthMaterial.version === gVer && depthMaterial.wireframe === false &&', ' && depthMaterial.version === gVer &&' ],
	[ 'groups: clipping fields not compared', { scenes: S7C }, 'depthMaterial.clippingPlanes === gCP && depthMaterial.clipShadows === gCS && depthMaterial.clipIntersection === gCI && epoch === mvEpoch ) {', 'epoch === mvEpoch ) {' ],
	[ 'groups: user code in a group draw not seen', { scenes: 'arrays:600' }, 'depthMaterial.clipIntersection === gCI && epoch === mvEpoch ) {', 'depthMaterial.clipIntersection === gCI ) {' ],
	[ 'groups: kept after an empty range (no setup)', { scenes: S7C }, '( c = groupRange( geometry, group ) ) >= 0 && c !== Infinity', 'true' ],
	// (not a mutant: 'morph meshes taken' is equivalent in the GL stream. Between groups of one mesh morphtargets.update
	// sends the same influences to the same program, every call cached; the walk keeps morph meshes on stock's path anyway)
	[ 'groups: draw range ignored', { scenes: S7C }, 'let drawStart = Math.max( drawRange.start, group.start );\n\tlet drawEnd = Math.min( drawRange.start + drawRange.count, group.start + group.count );', 'let drawStart = group.start;\n\tlet drawEnd = group.start + group.count;' ],
	[ 'groups: no renderer.info', { scenes: S7C }, '\tinfo.calls ++;\n\tinfo.triangles += drawCount / 3;', '\tinfo.triangles += drawCount / 3;' ],
	[ 'groups: non-indexed groups not drawn', { scenes: S7C }, ' else I.gl.drawArrays( 4, drawStart, drawCount );', '' ],
	[ 'batched: own hook not called', { scenes: S7C }, 'object.onBeforeShadow( renderer, object, camera, shadowCamera, geometry, depthMaterial, null );\n\n', '' ],
	[ 'batched: customSort taken', { scenes: S7C }, ' && ( ! object.sortObjects || object.customSort === null ) &&', ' &&' ],
	[ 'batched: a patched prototype hook taken', { scenes: S7C }, 'bmProto.onBeforeShadow === bmBefore && ', '' ],
	[ 'batched: an own hook taken', { scenes: S7C }, 'hasOwn.call( object, \'onBeforeShadow\' ) === false && ', '' ],
	[ 'batched: a subclass taken', { scenes: S7C }, 'Object.getPrototypeOf( object ) === bmProto', 'object instanceof bmProto.constructor' ],
	// (the renderer says it at the end of the inner render too, for what was read in it: either is enough here)
	[ 'nested: a render inside a render is not user code', { file: 'render.js', scenes: S7C, also: [ 'src/renderers/WebGLRenderer.js', '\t\t\t\tuserCode(); // 3rs: the user\'s code that made this render goes on', '\t\t\t\t//' ] }, '	if ( depth > 0 ) userCode();\n', '' ],
	[ 'nested: a render from a getter inside a run not seen', { scenes: S7C }, 'if ( epoch !== mvEpoch ) {\n\n\t\t\t\t// S7c: user code ran inside getDepthMaterial', 'if ( false ) {\n\n\t\t\t\t// S7c: user code ran inside getDepthMaterial' ],
	[ 'nested: walks inside a walk not declined', { scenes: S7C }, 'if ( walking === true ) {', 'if ( false ) {' ]
];

const ALL = 'shadowruns:3000,shadowvsm:1500,shadowpoint:1500,shadowclip:1500,shadowunique:1200,' + S7C;
const scenes = ( only = ALL ) => spawnSync( process.execPath, [ path.join( here, 'run.mjs' ), '--only', only ],
	{ env: { ...process.env, PORT: process.env.PORT || '8566' }, encoding: 'utf8' } );

const files = [ file, path.join( tree, 'src/wasm/cull.js' ), path.join( tree, 'src/wasm/render.js' ), path.join( tree, 'src/renderers/WebGLRenderer.js' ), path.join( here, 'page.html' ) ];
const origs = files.map( f => fs.readFileSync( f, 'utf8' ) );
const restore = () => files.forEach( ( f, i ) => fs.writeFileSync( f, origs[ i ] ) );
let ok = true;
try {

	const only = process.env.ONLY ? new RegExp( process.env.ONLY ) : null;
	if ( ! process.env.TEXTS ) control( scenes() );
	const [ part, parts ] = ( process.env.PART || '1/1' ).split( '/' ).map( Number );
	for ( const [ i, [ name, ...rest ] ] of MUTANTS.entries() ) {

		if ( only !== null && only.test( name ) === false || i % parts !== part - 1 ) continue;

		const meta = typeof rest[ 0 ] === 'object' ? rest.shift() : {};
		const target = meta.page === true ? path.join( here, 'page.html' ) : meta.file !== undefined ? path.join( tree, 'src/wasm', meta.file ) : file;
		const pairs = rest, orig = origs[ files.indexOf( target ) ];
		let m = orig, there = true;
		for ( let j = 0; j < pairs.length; j += 2 ) { if ( m.split( pairs[ j ] ).length !== 2 ) there = false; else m = m.replace( pairs[ j ], pairs[ j + 1 ] ); }
		const also = meta.also && path.join( tree, meta.also[ 0 ] ), second = also && origs[ files.indexOf( also ) ];
		if ( also && second.split( meta.also[ 1 ] ).length !== 2 ) there = false;
		if ( there === false ) { console.log( `${ name }: the text to mutate is not there once` ); ok = false; continue; }
		if ( process.env.TEXTS ) continue;
		fs.writeFileSync( target, m );
		if ( also ) fs.writeFileSync( also, second.replace( meta.also[ 1 ], () => meta.also[ 2 ] ) );
		const r = scenes( meta.scenes );
		restore();
		if ( judge( name, r ) === false ) ok = false;

	}

} finally {

	restore();

}

console.log( ok ? 'MUTANTS OK' : 'MUTANTS FAILED' );
process.exit( ok ? 0 : 1 );
