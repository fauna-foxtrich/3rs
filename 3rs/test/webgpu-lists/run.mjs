// WebGPURenderer's render lists, on pristine three and on this tree, item for item: opaque, transparent, double pass, bundles (and the
// lists inside them), lights, the occlusion count; every field of every item, z by its bits, the clipping context, the shape of the
// items and the order they were made in. Also what the walk leaves behind: bounding spheres, LOD levels, error messages.
//   node 3rs/test/webgpu-lists/run.mjs [--only name,name] [--random 300 [--seed 1]] [--webgl2] [--off project-clip,...] [--tree DIR] [--log]     Exit 1 on any difference.
//   --off: parts of the organ switched off ( project.js ); who made the lists is not judged then
// Each case also says who has to have made the lists: the kernel (src/wasm/project.js) or three.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { pristine } from '../../stock.mjs';
import { load } from '../webgpu-reads/world.mjs';
import { makeStub } from '../../bench-webgpu/stub.js';
import { makeGL } from '../first-touch/gl.mjs';
import { cases, program } from './programs.mjs';

const args = process.argv.slice( 2 ), opt = ( k, d ) => { const i = args.indexOf( '--' + k ); return i < 0 ? d : args[ i + 1 ]; };
const here = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '../../..' ), tree = path.resolve( opt( 'tree', here ) );
( globalThis.__3RS ??= {} ).smallScenes = true; // read at load: scenes of a dozen nodes go through the kernel's walk
if ( args.includes( '--off' ) ) __3RS.off = opt( 'off' ).split( ',' );
else __3RS.off = [ 'batch-list' ]; // here every row has an item of its own, to be compared with three's; lists with batches in them: webgpu-reads, --batches and batch-order.mjs
const S = await load( pristine() ), N = await load( tree );
const { coverage, projectStats: stats } = await import( pathToFileURL( path.join( tree, 'src/wasm/project.js' ) ).href );
const webgl2 = args.includes( '--webgl2' ), only = opt( 'only', null )?.split( ',' );

let rafs = []; globalThis.requestAnimationFrame = f => rafs.push( f ); // three's frame number moves with it, and with that the shadow maps
const f64 = new Float64Array( 1 ), u64 = new BigUint64Array( f64.buffer ), bits = x => { if ( typeof x !== 'number' ) return String( x ); f64[ 0 ] = x; return Number.isNaN( x ) ? 'NaN' : u64[ 0 ].toString( 16 ); };

async function play( T, make ) {

	rafs = [];
	const log = [], stub = makeStub( 'record' );
	const canvas = { width: 320, height: 180, style: {}, addEventListener() {}, removeEventListener() {}, setAttribute() {}, getContext: () => null };
	stub.context.canvas = canvas;
	const say = ( ...a ) => log.push( 'user ' + a.join( ' ' ) );
	const id0 = new T.Object3D().id, was = console.error;
	console.error = ( ...a ) => log.push( 'error ' + String( a[ 0 ] ).slice( 0, 80 ) );
	const P = make( T, { say } );
	const renderer = new T.WebGPURenderer( webgl2 ? { canvas, context: makeGL( { push() {} }, canvas ), forceWebGL: true, antialias: false, ...P.options } : { canvas, device: stub.device, context: stub.context, antialias: false, ...P.options } );
	renderer.setPixelRatio( 1 ); renderer.setSize( 320, 180, false ); renderer.shadowMap.enabled = true;
	renderer.onError = () => {}; // the stub's
	await renderer.init();
	P.start?.( renderer );

	const contexts = new Map(), ctx = c => { if ( ! contexts.has( c ) ) contexts.set( c, contexts.size ); return contexts.get( c ); };
	const show = ( list, pad ) => {

		const item = i => `${i.object.name || i.object.type}#${i.id - id0} ${i.geometry.name}/${i.material.name || i.material.type} go ${bits( i.groupOrder )} ro ${bits( i.renderOrder )} z ${P.noZ ? '-' : bits( i.z )} ${i.group === null ? '' : 'group ' + i.geometry.groups.indexOf( i.group )} c${ctx( i.clippingContext )} ${i.clippingContext.unionPlanes.length}/${i.clippingContext.intersectionPlanes.length} made ${list.renderItems.indexOf( i )}`;
		for ( const k of [ 'opaque', 'transparent', 'transparentDoublePass' ] ) for ( const i of list[ k ] ) log.push( `${pad}${k} ${item( i )}` );
		log.push( `${pad}lights ${list.lightsArray.map( l => l.type + '#' + ( l.id - id0 ) ).join( ' ' )} occlusion ${list.occlusionQueryCount} items ${list.renderItemsIndex} last ${list._lastOcclusionObject}` );
		for ( const i of list.renderItems ) if ( Reflect.ownKeys( i ).join() !== 'id,object,geometry,material,groupOrder,renderOrder,z,group,clippingContext' ) { log.push( `${pad}shape ${Reflect.ownKeys( i ).map( String ).join()}` ); break; }
		log.push( `${pad}rest ${list.renderItems.slice( list.renderItemsIndex ).filter( i => i.object !== null ).length}` );
		for ( const b of list.bundles ) { log.push( `${pad}bundle ${b.bundleGroup.name}#${b.bundleGroup.id - id0} ${Object.keys( b ).join()}` ); show( b.renderList, pad + '  ' ); }

	};

	const background = renderer._background, update = background.update;
	background.update = function ( scene, list, context ) { log.push( `lists of ${scene.type}, target ${context.width}` ); show( list, '  ' ); return update.apply( this, arguments ); };
	const geos = P.K.geos;

	for ( let f = 0; f < 6; f ++ ) {

		const q = rafs; rafs = []; for ( const r of q ) r( f * 16 );
		log.push( 'frame ' + f );
		try { P.frame?.( f ); P.middle?.( renderer, f ); renderer.render( P.scene, P.camera ); } catch ( e ) { log.push( 'THROWS ' + e.message ); if ( process.env.STACK ) console.log( e.stack ); }
		log.push( 'spheres ' + geos.map( g => g.boundingSphere === null ? '-' : bits( g.boundingSphere.radius ) ).join( ' ' ) );
		if ( P.lods ) log.push( 'lods ' + P.lods.map( l => `${l.getCurrentLevel()} ${bits( l._transitionProgress )} ${l.levels.map( v => v.object.visible ).join()}` ).join( ' | ' ) );

	}

	P.end?.( renderer );
	console.error = was;
	return log;

}

const all = Object.entries( cases ).map( ( [ k, [ p, who ] ] ) => [ k, p, who ] ), first = + opt( 'seed', 1 );
for ( let i = 0; i < + opt( 'random', 0 ); i ++ ) all.push( [ 'random' + ( first + i ), program( first + i ), null ] );
let bad = 0, n = 0, items = 0, threw = 0;
const count = () => ( { handled: coverage.handled, declined: coverage.declined - stats.small } );

for ( const [ name, make, who ] of all ) {

	if ( only && ! only.includes( name ) && ! name.startsWith( 'random' ) ) continue;
	const a = await play( S, make ), c0 = count(), b = await play( N, make ), c1 = count(), handled = c1.handled - c0.handled, declined = c1.declined - c0.declined;
	n ++; items += a.filter( l => / made \d/.test( l ) ).length;
	let i = 0; while ( i < Math.max( a.length, b.length ) && a[ i ] === b[ i ] ) i ++;
	if ( i < Math.max( a.length, b.length ) ) { bad ++; console.log( `${name} DIFFERENT at ${i} of ${a.length}, frame ${a.slice( 0, i ).filter( l => l.startsWith( 'frame ' ) ).length - 1}\n  three: ${a[ i ]}\n  here:  ${b[ i ]}` ); }
	const odd = a.find( l => l.startsWith( 'THROWS' ) );
	if ( odd && who === null ) threw ++; else if ( odd && odd !== 'THROWS mine' ) { bad ++; console.log( name, 'the case itself fails in three:', odd ); }
	if ( args.includes( '--off' ) ) continue;
	if ( who === 'kernel' && ( handled < 5 || declined > 0 ) ) { bad ++; console.log( `${name}: the kernel took ${handled} of its renders, three ${declined}` ); }
	if ( who === 'three' && ( handled > 0 || declined < 6 ) ) { bad ++; console.log( `${name}: should be three's, the kernel took ${handled}` ); }
	if ( args.includes( '--log' ) ) console.log( name, a.length, 'lines; kernel', handled, 'three', declined );

}

console.log( `kernel ${coverage.handled} projections ( ${stats.shadows} shadow maps ), three ${coverage.declined - stats.small} and ${stats.small} quads; items: ${stats.items} from kernel rows; ${stats.stock} positions three's, ${stats.subtrees} subtrees; ${stats.resumes} walks finished by three; ${stats.sorts} sorted; ${stats.clips} clipping groups, ${stats.loops} LineLoops, ${stats.records} bundles recorded, ${stats.arrays} array cameras, ${stats.compiles} compiles` );
console.log( `${n} cases, ${items} items compared, ${bad} bad${threw ? `; ${threw} random programs throw in three` : ''}` );
process.exit( bad ? 1 : 0 );
