// Have grid.mjs and run.mjs teeth? Each mutant is this tree with one guard of the organ "lights" broken; the named check must notice.
//   node 3rs/test/webgpu-lights/mutants.mjs [--match TEXT] [--texts] [--real]      Exit 1 if one survives. --texts: only whether each still finds its text
import { spawnSync } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const here = path.dirname( fileURLToPath( import.meta.url ) ), root = path.resolve( here, '../../..' ), args = process.argv.slice( 2 );
const G = 'src/wasm/lightgrid.js', L = 'src/wasm/lights.js', R = 'src/renderers/common/Renderer.js', GRID = null;
const mutants = [ // name, check ( GRID or cases of run.mjs ), file, text, other text
	[ 'the largest circle of the sphere is taken too small', GRID, G, 'Math.sqrt( Math.max( R * R - off * off, 0 ) )', 'Math.sqrt( Math.max( R * R - off * off, 0 ) ) * .9' ],
	[ 'only the near side of a slice counts', GRID, G, 'x0 = Math.min( x0 * near1, x0 * far1 ) + ox', 'x0 = x0 * near1 + ox' ],
	[ 'a mirrored projection', GRID, G, 'let x0 = px > 0 ? cx - rs : cx + rs, x1 = px > 0 ? cx + rs : cx - rs', 'let x0 = cx - rs, x1 = cx + rs' ],
	[ 'nearer than the grid there is no light', GRID, G, 'lowest = begin; low = ALL;', 'lowest = begin;' ],
	[ 'lights behind the camera are forgotten', GRID, G, 'behind = true; continue;', 'continue;' ],
	[ 'a light without a range has radius 0', GRID, G, 'd > 0 && r < 1e15', 'd >= 0 && r < 1e15' ],
	[ 'NaN is a place', GRID, G, 'd > 0 && r < 1e15 ? r : - 1', 'd > 0 ? ( r || 1 ) : - 1' ],
	[ 'a narrow cone is bounded as a wide one', GRID, G, 'const wide = angle > Math.PI / 4,', 'const wide = true,' ],
	[ 'so is one of more than 90 degrees', GRID, G, 'angle < Math.PI / 2 && penumbra', 'angle < Math.PI && penumbra' ],
	[ 'a penumbra wider than the cone', GRID, G, 'penumbra >= 0 && penumbra <= 1', 'true' ],
	[ 'what does not fit is dropped', GRID, G, 'every[ i ] = 1; nr = first; cells = 0;', 'nr = first; cells = 0;' ],
	[ 'no wide cells: lists longer than the buffer', GRID, G, 'if ( cells > PER_LIGHT ) {', 'if ( false ) {' ],
	[ 'of the slices in a wide cell only the first counts', GRID, G, 'c = Math.max( c, rects[ q + 3 ] );', 'c = c || rects[ q + 3 ];' ],
	[ 'without a light in any cell the cells are not written', GRID, G, 'if ( everywhere === n ) {', 'if ( listed === 0 ) {' ],
	[ 'places in front of the slices are looked up in cells that were not written', GRID, G, 'F[ 6 ] = F[ 7 ] = F[ 8 ] = 0;', 'F[ 8 ] = 0;' ],
	[ 'a light is looked for where it was before the order changed', GRID, G, 'i = places[ rects[ r ] ]', 'i = rects[ r ]' ],
	[ 'the wide cell is not read', 'wideLights', L, 'wide = list( around )', 'wide = list( int( EMPTY ) )' ],
	[ 'at most 64 lights in a cell', 'crowd', L, 'b.add( int( own.y ) ).toVar()', 'b.add( int( own.y.min( 64 ) ) ).toVar()' ],
	[ 'lights everywhere are not read', 'mixedRange', L, 'int( select( cell.equal( ALL ), grid.w, grid.z ) )', 'int( select( cell.equal( ALL ), grid.w, 0 ) )' ],
	[ 'outside the grid nothing shines', 'vertexNodeAway', L, 'const cell = int( ALL ).toVar()', 'const cell = int( EMPTY ).toVar()' ],
	[ 'the buffer waits for an object to be refreshed', 'stillObjects', L, 'renderer._attributes.update( attribute, AttributeType.STORAGE );', '' ],
	[ 'a nested render writes into the same buffer', 'nested', L, 'depth = renderer._callDepth;', 'depth = 0;' ],
	[ 'after a nested render its node goes on', 'nested', R, 'lightsNode._clustered = clusteredBefore;', '' ],
	[ 'color and range at every render', 'twice', L, 'if ( v.frame !== frameId )', 'if ( true )' ],
	[ 'a shadow is no reason', 'shadows', L, 'if ( light.castShadow === true || light.colorNode )', 'if ( light.colorNode )' ],
	[ 'nor a color node', 'lightColorNode', L, 'if ( light.castShadow === true || light.colorNode )', 'if ( light.castShadow === true )' ],
	[ 'nor a projected map', 'lightMap', L, 'SpotLightNode && ! light.map', 'SpotLightNode' ],
	[ 'nor a light node of another class', 'ies', L, 'light._lightNode === SpotLightNode && ! light.map', 'light.isSpotLight && ! light.map' ],
	[ 'every lit material suits', 'ownModel,toon', L, 'return from != null && _models.has( from.setupLightingModel );', 'return true;' ],
	[ 'a list of lights of the material\'s own is not asked for', 'ownLightsNode', L, 'if ( material.isNodeMaterial === true && ( material.lights !== true || material.lightsNode ) ) return false;', '' ],
	[ 'a subclass of Lighting is overruled', 'ownLighting', L, 'lighting.constructor !== Lighting || ', '' ],
	[ 'a patched Lighting too', 'ownCreateNode', L, ' || _stock.some( ( [ name, f ] ) => lighting[ name ] !== f )', '' ],
	[ 'array cameras', 'arrayCamera', L, 'if ( camera.isArrayCamera === true ) return', 'if ( false ) return' ],
	[ 'any projection', 'skewed', L, 'if ( projectionKind( camera.projectionMatrix.elements ) === 0 ) return', 'if ( false ) return' ],
	[ 'bundles', 'bundleLater', R, 'lightsNode._clustered && this._currentRenderBundle === null', 'lightsNode._clustered' ],
	[ 'compileAsync makes three\'s pipelines', 'compiled', R, 'choose( this, sceneRef, camera, renderList.lightsNode ); // 3rs\n\n			//', '//' ],
	[ 'no second threshold', 'threshold', L, '3 * ( node?.on === true ? until : from )', '3 * from' ],
	[ 'lights without a range count in full', 'far23', L, 'light.distance > 0 && light.distance < half ? 3 : 2', '! ( light.distance > half ) ? 3 : 2' ],
	[ 'a range as large as the scene is as good as a small one', 'farRanged23', L, 'light.distance > 0 && light.distance < half ? 3 : 2', 'light.distance > 0 ? 3 : 2' ],
	[ 'lights that reach everywhere do not count', 'farMixed18', L, 'light.distance < half ? 3 : 2', 'light.distance < half ? 3 : 0' ],
	[ 'lights that come together switch it off', 'together', L, 'node?.on === true ? until : from )', 'node?.on === true ? 12 : from )' ],
	[ 'it never ends', 'threshold', L, 'if ( node !== undefined ) node.on = false;\n		return before;', 'return before;' ],
	[ 'the buffer does not grow', 'grows', L, 'this.plain.length > this.capacity', 'this.capacity === 0' ],
	// Not here: the capacity in customCacheKey(); the buffer is a child node, whose key counts too. Nor a wrong ox / oy: grid and shader read the same numbers, it only costs time.
	[ 'the normal is made in the loop', 'bump,flatMaps', L, 'normalView.toStack();', '' ],
	[ 'the specular map too', 'specularMap', L, 'if ( lightingModel.specular === true ) materialSpecularStrength.toStack();', '' ],
	[ 'shadow maps are given a node too', 'shadows', L, 'if ( scene.overrideMaterial && ', 'if ( false && ' ],
	[ 'two places for storage buffers stay free', 'storage6', L, 'n <= Math.min( most, here )', 'n + 1 < Math.min( most, here )' ],
	[ 'one place stays free', 'storage7', L, 'n <= Math.min( most, here )', 'n < Math.min( most, here )' ],
	[ 'one buffer too many is no matter', 'storage8', L, 'n <= Math.min( most, here )', 'n <= Math.min( most, here ) + 1' ],
	[ 'every device has room for 8', 'storageMore', L, 'n <= Math.min( most, here )', 'n <= 8' ],
	[ 'those of the vertex stage count too', 'storageVertex', L, ' && ( binding.visibility & GPUShaderStage.FRAGMENT ) !== 0', '' ],
	[ 'a full material is tried again at each draw', 'storage8', L, ' && ours.full.get( material ) !== material.version', '' ],
	[ 'a full material stays full', 'storageChanges', L, 'ours.full.get( material ) !== material.version', '! ours.full.has( material )' ],
	[ 'compileAsync does not look for room', 'storage8compiled', R, 'item.lightsNode.isClusteredLights === true && ', 'false && ' ],
	[ 'the small buffer is kept when it grows', 'grows', L, 'this.attribute.dispose(); coverage.grown', 'coverage.grown' ],
	[ 'another node after each pause', 'crossings,crossingsUneven', L, 'if ( node === undefined ) {', 'if ( node?.on !== true ) {' ],
	[ 'the switch', 'switchedOff', L, " || organOff( 'lights' )", '' ],
];
const match = args.includes( '--match' ) ? args[ args.indexOf( '--match' ) + 1 ] : '', list = mutants.filter( m => match.split( '|' ).some( t => m[ 0 ].includes( t ) ) );
const tmp = fs.mkdtempSync( path.join( process.env.MUTANTS_DIR || os.tmpdir(), '3rs-lights-mutants-' ) ); let alive = 0;
fs.cpSync( path.join( root, 'src' ), path.join( tmp, 'src' ), { recursive: true } ); fs.copyFileSync( path.join( root, 'package.json' ), path.join( tmp, 'package.json' ) );
const once = check => { const r = spawnSync( process.execPath, check === GRID ? [ path.join( here, 'grid.mjs' ), '--tree', tmp, '--scenes', '400' ] : [ path.join( here, 'run.mjs' ), '--tree', tmp, '--only', check, ...( args.includes( '--real' ) ? [ '--real' ] : [] ) ], { encoding: 'utf8' } ); return { ...r, ran: /; \d+ bad\.$/m.test( r.stdout ) && ( / FAILED /.test( r.stdout ) === false || /^BAD /m.test( r.stdout ) ) }; }; // a page that did not answer has noticed nothing
const play = check => { const r = once( check ); return r.ran ? r : once( check ); };
try {

	if ( ! args.includes( '--texts' ) ) for ( const check of [ GRID, [ ...new Set( list.filter( m => m[ 1 ] ).flatMap( m => m[ 1 ].split( ',' ) ) ) ].join() ].filter( c => c !== '' ) ) { const r = play( check ); console.log( 'unchanged:', r.stdout.trim().split( '\n' ).pop() ); if ( r.status !== 0 || ! r.ran ) { console.log( r.stdout.slice( 0, 2000 ), r.stderr.slice( 0, 500 ), 'FAILS: no mutant was tried' ); process.exitCode = 2; } }
	if ( ! process.exitCode ) for ( const [ name, check, file, from, to ] of list ) {

		const at = path.join( tmp, file ), was = fs.readFileSync( at, 'utf8' );
		if ( was.split( from ).length !== 2 ) { alive ++; console.log( 'NO SUCH TEXT', name ); continue; }
		if ( args.includes( '--texts' ) ) continue;
		fs.writeFileSync( at, was.replace( from, () => to ) ); const r = play( check ); fs.writeFileSync( at, was );
		if ( r.status === 0 || ! r.ran ) alive ++;
		console.log( ! r.ran ? 'NO RESULT ' + ( r.stderr + r.stdout ).slice( 0, 300 ) : r.status === 0 ? 'ALIVE ' : 'killed', name, '|', check ?? 'grid', r.status ? ( r.stdout.match( /^(BAD.*?,|scene \d+: light \d+ is missing|a light twice|the buffer is too small).*/m )?.[ 0 ] ?? '' ).slice( 0, 130 ) : '' );

	}
	if ( ! process.exitCode ) { console.log( `${list.length - alive} of ${list.length} ${args.includes( '--texts' ) ? 'find their text, none was tried' : 'killed'}` ); process.exitCode = alive ? 1 : 0; }

} finally { fs.rmSync( tmp, { recursive: true } ); }
