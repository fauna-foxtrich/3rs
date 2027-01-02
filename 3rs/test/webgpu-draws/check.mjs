// Is the draw oracle right? What is the same must pass, every deliberate break must be found, and for the reason it was made for.
//   node 3rs/test/webgpu-draws/check.mjs [--log]      Exit 1 if not. Seconds, no GPU. ( gpu.mjs: the same on a real device )
import { makeStub } from '../../bench-webgpu/stub.js';
import { makeExpander } from './expand.mjs';
import { compare } from './compare.mjs';
import { mini, MINI_BREAKS, MANY, DECLARATION } from './mini.mjs';
import { fastPath, BREAKS } from './fastpath.mjs';
import { scenes } from './scenes.mjs';
import { load, play } from '../webgpu-reads/world.mjs';
import { pristine } from '../../stock.mjs';

let n = 0, bad = 0;
// wanted: null, they are equal; else what the answer has to say
const expect = ( name, answer, wanted ) => { n ++; const ok = wanted === null ? answer === null : answer !== null && wanted.test( answer ); if ( ! ok ) bad ++; if ( ! ok || process.argv.includes( '--log' ) ) console.log( ok ? 'ok  ' : 'BAD ', name, '|', answer === null ? 'equal' : answer.replace( /\s*\n\s*/g, ' / ' ).slice( 0, 420 ) ); };

// ---- 1. the batch written by hand, against the same objects drawn singly

const drawn = async ( how, texts = null, declaration = DECLARATION ) => {

	const log = []; let told = null; const stub = makeStub( 'draws', ( ...a ) => told.seen( ...a ) ); told = makeExpander( log );
	if ( texts ) { const make = stub.device.createShaderModule; let k = 0; stub.device.createShaderModule = d => { const s = [ 'vertex', 'fragment' ][ k ++ ]; return make.call( stub.device, { code: texts[ s ] ?? d.code } ); }; }
	const view = ( format, usage ) => stub.device.createTexture( { size: [ 128, 128 ], format, usage } ).createView();
	await mini( stub.device, { ...how, target: view( 'rgba8unorm', 16 ), depth: view( 'depth24plus', 16 ), declare: ( p ) => declaration && told.declare( p, declaration ), after: f => log.push( 'frame ' + f ) } );
	return Object.assign( log, { stats: told.stats } );

};

const single = await drawn( {} ), batch = await drawn( { many: true } );
expect( 'by hand', compare( single, batch ), null );
if ( batch.stats.calls !== 8 || batch.stats.draws !== 14 || batch.stats.bundled !== 14 ) { bad ++; console.log( 'the batch is none', batch.stats ); }
const found = { index: /object\.world/, missing: /missing/, twice: /too many/, staleMatrix: /object\.world/, staleValue: /object\.color/, swapTransparent: /order is another/, winding: /state: .*frontFace/, staleBundle: /geometry/ };
for ( const order of [ 'exact', 'free' ] ) for ( const broken of MINI_BREAKS ) expect( `by hand, ${broken}, ${order}`, compare( single, await drawn( { many: true, broken } ), { order } ), order === 'exact' && broken === 'missing' ? /geometry|missing/ : order === 'exact' && broken === 'index' ? /object\./ : found[ broken ] );

// ---- 2. the description is wrong, or the shader does something else than it says

const V = ( a, b ) => { if ( ! MANY.vertex.includes( a ) ) throw new Error( a ); return { vertex: MANY.vertex.replaceAll( a, b ) }; }, F = ( a, b ) => { if ( ! MANY.fragment.includes( a ) ) throw new Error( a ); return { fragment: MANY.fragment.replaceAll( a, b ) }; };
const R = ( stage, k, v ) => ( { ...DECLARATION, reads: { ...DECLARATION.reads, [ stage ]: { ...DECLARATION.reads[ stage ], [ k ]: v } } } );
const N = a => ( { ...DECLARATION, reads: { ...DECLARATION.reads, ...a } } );
const IN = 'out.material = items[ item ].material;';
for ( const [ name, texts, declaration, wanted ] of [
	[ 'nothing is declared', null, null, /shader, line/ ],
	[ 'the shader takes the next object', V( 'list[ instance ]', 'list[ instance + 1u ]' ), undefined, /none of stock's/ ],
	[ 'the shader takes the object itself, not the list\'s', V( 'list[ instance ]', 'instance' ), undefined, null ], // ( here the list is 0, 1, 2 … : the same )
	[ 'an index past the end', V( 'list[ instance ]', 'list[ instance + 7u ]' ), undefined, /reads element/ ],
	[ 'the normal matrix of another object', V( 'items[ item ].normal', 'items[ item ^ 1u ].normal' ), undefined, /vertex shader is another one/ ],
	[ 'the same, and declared', V( 'items[ item ].normal', 'items[ item ^ 1u ].normal' ), R( 'vertex', 'object.normal', 'items[ item ^ 1u ].normal' ), /object\.normal|reads element/ ],
	[ 'the fragment shader takes another material', V( IN, 'out.material = items[ 0 ].material;' ), undefined, /object\.color/ ],
	[ 'the material in a loop', V( IN, 'for ( var i = 0; i < 2; i ++ ) { out.material = items[ item ].material; }' ), undefined, /not set exactly once/ ],
	[ 'the material set twice', V( IN, IN + ' out.material = 0u;' ), undefined, /not set exactly once/ ],
	[ 'the material changed in place', V( IN, IN + ' out.material += 1u;' ), undefined, /changed in place/ ],
	[ 'the index is used for more', V( '( position, 1.0 )', '( position * f32( item ), 1.0 )' ), undefined, /is another one.*item/ ],
	[ 'the index in the place of a name', { vertex: MANY.vertex.replace( 'position, 1.0 )', 'vec3<f32>( f32( item ) ), 1.0 )' ) }, { ...DECLARATION, vertex: DECLARATION.vertex.replace( 'position, 1.0 )', 'vec3<f32>( f32( position.x ) ), 1.0 )' ) }, /used for something else/ ],
	[ 'the index is interpolated', F( '@interpolate( flat, either ) ', '' ), undefined, /interpolated/ ],
	[ 'another light', F( '0.2', '0.25' ), undefined, /fragment shader is another one/ ],
	[ 'another swizzle', F( '.color.rgb', '.color.bgr' ), undefined, /fragment shader is another one/ ],
	[ 'another name for a variable', F( 'shade', 'brightness' ), undefined, null ],
	[ 'colour and glow exchanged in the table', F( 'color : vec4<f32>, glow : f32', 'glow : f32, color : vec4<f32>' ), undefined, /object\.color|reads byte/ ],
	[ 'columns exchanged in both', V( 'vec4<f32>( items[ item ].x, 0.0 ), vec4<f32>( items[ item ].y, 0.0 )', 'vec4<f32>( items[ item ].y, 0.0 ), vec4<f32>( items[ item ].x, 0.0 )' ), R( 'vertex', 'object.world', DECLARATION.reads.vertex[ 'object.world' ].replace( '.x', '.q' ).replace( '.y', '.x' ).replace( '.q', '.y' ) ), /object\.world/ ],
	[ 'a uniform is left out', null, N( { fragment: { 'object.color': 'materials[ material ].color' } } ), /fragment shader is another one/ ],
	[ 'values under each other\'s name', null, N( { fragment: { 'object.color': 'materials[ material ].glow', 'object.glow': 'materials[ material ].color' } } ), /is another one/ ],
	[ 'an expression that is not in the text', null, R( 'fragment', 'object.glow', 'materials[ 0 ].glow' ), /is another one/ ],
	[ 'an expression without brackets', null, R( 'fragment', 'object.glow', 'materials[ material ].glow + 1' ), /brackets/ ],
	[ 'it stands for another shader', null, { ...DECLARATION, fragment: DECLARATION.fragment.replace( '0.2', '0.3' ) }, /is another one/ ],
	[ 'both are another shader than stock\'s', F( '0.2', '0.3' ), { ...DECLARATION, fragment: DECLARATION.fragment.replace( '0.2', '0.3' ) }, /shader, line/ ],
	[ 'a table that the shader may write', V( 'var<storage, read> items', 'var<storage, read_write> items' ), undefined, /can be written/ ],
	[ 'a second name for the same', V( 'var out : Out;', 'var out : Out; { let item = 0u; }' ), undefined, /declared more than once/ ]
] ) expect( 'description: ' + name, compare( single, await drawn( { many: true }, texts, declaration === undefined ? DECLARATION : declaration ), { order: 'free' } ), wanted );

// ---- 3. three's own scenes, and the toy fast path between three and the device

( globalThis.__3RS ??= {} ).smallScenes = true;
const S = await load( pristine() ), run = ( name, how = null ) => { const did = {}; return play( S, scenes[ name ], { mode: 'draws', wrap: how && ( ( device, declare ) => fastPath( device, { declare, did, ...how } ) ) } ).then( l => Object.assign( l, { did } ) ); };
const plainly = {}; for ( const k in scenes ) plainly[ k ] = await run( k );
for ( const k of [ 'solid', 'glass', 'shadows', 'group', 'bundleGroup' ] ) for ( const what of [ [ 'batch' ], [ 'gather' ], [ 'indirect' ], [ 'bundle' ], [ 'gather', 'bundle' ] ] ) { const l = await run( k, { do: what } ); expect( `${k}, ${what}`, compare( plainly[ k ], l, { order: what.includes( 'gather' ) ? 'free' : 'exact' } ), null ); if ( ! ( l.did.batches > 0 || l.did.bundles > 0 ) ) { bad ++; console.log( k, what, 'did nothing' ); } }
const caught = { index: /object\.nodeUniform\d+/, indexInFragment: /differ for instance|object\.nodeUniform|reads element/, missing: /missing/, twice: /too many|twice/, staleMatrix: /mat4x4/, staleValue: /\( vec3<f32> \)/, swapTransparent: /order is another/, winding: /frontFace/, staleBundle: /geometry/ };
for ( const broken of BREAKS ) expect( `${broken} in three's scene`, compare( plainly[ broken === 'swapTransparent' ? 'glass' : 'solid' ], await run( broken === 'swapTransparent' ? 'glass' : 'solid', { do: broken === 'staleBundle' ? [ 'bundle' ] : [ 'batch' ], broken } ), { order: 'free' } ), caught[ broken ] );

// ---- 4. order: what may change places and what may not

for ( const [ a, b, order, wanted ] of [
	[ 'group', 'bundleGroup', 'free', null ], // the same scene with a BundleGroup in place of a Group: three draws bundles last
	[ 'group', 'bundleGroup', 'exact', /order is another/ ],
	[ 'twins', 'twinsSwapped', 'free', /lie exactly on each other/ ],
	[ 'between', 'betweenSwapped', 'free', /./ ], // a solid draw on the other side of one that does not test depth
	[ 'equalDepth', 'equalDepthSwapped', 'free', /order is another/ ],
	[ 'solid', 'solidSwapped', 'free', null ],
	[ 'solid', 'solidSwapped', 'exact', /order is another/ ]
] ) { const tally = {}, x = plainly[ a ] ?? await run( a ), y = plainly[ b ] ?? await run( b ); expect( `${a} and ${b}, order ${order}`, compare( x, y, { order, tally } ), wanted ); if ( wanted === null && ! ( tally.moved > 0 ) ) { bad ++; console.log( 'no draw was moved' ); } }

console.log( `${n} checks, ${bad} bad` );
process.exit( bad ? 1 : 0 );
