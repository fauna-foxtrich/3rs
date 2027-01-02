// Each guard of src/renderers/auto taken out in turn: the case named has to fail. BUILD is copied; its three.auto.js is changed, or the file named.
//   node 3rs/test/auto/mutants.mjs BUILD SCRATCH [number ...]    env as run.mjs
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
const [ build, scratch, ...only ] = process.argv.slice( 2 );
const M = [ // text, what it becomes, case
	[ 'if ( m.onBeforeCompile !== Material.prototype.onBeforeCompile )', 'if ( false )', 'onBeforeCompile' ],
	[ 'if ( this.gpu.library.getMaterialNodeClass( m.type ) === null )', 'if ( false )', 'ShaderMaterial' ],
	[ 'if ( m.transmission > 0 )', 'if ( false )', 'glass' ],
	[ 'if ( m.isPointsMaterial === true &&', 'if ( false &&', 'points' ],
	[ 'if ( this.R.localClippingEnabled === true &&', 'if ( false &&', 'clipping planes of a material' ],
	[ 't.isTexture === true && t.isRenderTargetTexture === true )', 'false )', 'a render target as map' ],
	[ 'if ( o.isLineLoop === true )', 'if ( false )', 'LineLoop' ],
	[ 'if ( o.customDepthMaterial !== undefined ||', 'if ( false &&', 'a depth material of its own' ],
	[ 'if ( this.gate.chunksEdited() )', 'if ( false )', 'an edited ShaderChunk' ],
	[ '( m.isMeshLambertMaterial || m.isMeshPhongMaterial ) && ! m.envMap )', 'false )', 'environment on Lambert and Phong' ],
	[ 'over[ 0 ] !== scene && usesDepth( scene )', 'false', 'drawn over, with the depth' ],
	[ "clears === false ? 'drawn over another picture'", "false ? ''", 'gizmo over a cleared depth' ],
	[ '_v4.w !== _v2.y || R.getScissorTest() ?', 'false && _v4.w ?', 'two views on one canvas', s => s.replace( '_v4.x !== 0 || _v4.y !== 0 || _v4.z !== _v2.x ||', '' ) ],
	[ 'R.clippingPlanes.length > 0 ?', 'false ?', 'clipping planes of the renderer' ],
	[ 't.depthTexture !== null ||', '', 'a target with a depth texture' ],
	[ 'if ( shadows && o.castShadow === true )', 'if ( false )', 'a ShaderMaterial that casts a shadow' ],
	[ 'if ( shadows && o.receiveShadow === true && ms.some( lit ) )', 'if ( false )', 'onBeforeCompile in the shadow' ],
	[ 'm.transparent === true || m.depthWrite', 'm.depthWrite', 'glass panes on both sides', s => s.replace( /\.transparent\.length > 0/, '.transparent.length > 99' ) ],
	[ '.transparent.length > 0', '.transparent.length > 99', 'one that fades later' ],
	[ 'gpu._animation.updateFrame();', '', 'a half float target' ],
	[ 'face < 2 ? 1 - face : face', 'face', 'environment without symmetry' ],
	[ 'mapped ? toneMapping : NoToneMapping', 'toneMapping', 'toneMapped false' ],
	[ "method === 'dFdy' && this.renderer.facade", 'false', 'flat shading, normal and bump maps', null, 'three.webgpu.js' ],
	[ 'renderObject.camera._app !== undefined && material.isLineMaterial !== true', 'false', 'mirrored and seen from inside', null, 'three.webgpu.js' ],
	[ '&& material.isLineMaterial !== true', '', 'fat lines', null, 'three.webgpu.js' ],
	[ 'this.renderer.facade ? screenUV : screenUV.flipY()', 'screenUV.flipY()', 'a picture as background', null, 'three.webgpu.js' ],
	[ "builder.context.lateFog( builder ) === false", 'true', 'fog', null, 'three.nodes.js' ],
	[ "'premultipliedAlpha in fog'", 'null', 'premultiplied alpha in fog' ],
	[ "builder.renderer.facade ? this.getTexture( 'alpha' ).g :", '', 'maps of every kind', null, 'three.nodes.js' ],
	[ 'this.gate.setOpaqueSort || asWebGL', 'null', 'wireframe, offsets, dashes, blendings' ],
	[ 'this.gate.setTransparentSort || null', 'null', 'sorted by the app' ],
];
let missed = 0;
M.forEach( ( [ from, to, name, more, of = 'three.auto.js' ], i ) => {

	if ( only.length && ! only.includes( String( i ) ) ) return;
	const dir = path.join( scratch, 'mutant' ), file = path.join( dir, 'build', of );
	fs.rmSync( dir, { recursive: true, force: true } ); fs.cpSync( path.join( build, 'build' ), path.join( dir, 'build' ), { recursive: true } ); fs.mkdirSync( path.join( dir, 'examples' ) ); fs.symlinkSync( fs.realpathSync( path.join( build, 'examples/jsm' ) ), path.join( dir, 'examples/jsm' ) );
	let text = fs.readFileSync( file, 'utf8' ); if ( ! text.includes( from ) ) { console.log( `${ i } NOT FOUND: ${ from }` ); missed ++; return; }
	text = text.replace( from, () => to ); if ( more ) text = more( text ); fs.writeFileSync( file, text );
	const r = spawnSync( process.execPath, [ path.join( import.meta.dirname, 'run.mjs' ), dir, name ], { encoding: 'utf8', env: process.env } ), line = r.stdout.split( '\n' ).find( l => l.includes( name ) ) || r.stderr.slice( 0, 200 ), caught = r.stdout.includes( 'BAD' );
	if ( ! caught ) missed ++; console.log( `${ i } ${ caught ? 'caught' : 'MISSED' }: ${ from.slice( 0, 60 ) } | ${ line.slice( 0, 170 ) }` );

} );
console.log( missed ? `${ missed } missed` : 'all caught' ); process.exit( missed ? 1 : 0 );
