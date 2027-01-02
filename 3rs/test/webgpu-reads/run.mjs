// WebGPURenderer: what user code may do to an object while it is drawn, on r187 and on this tree, call for call.
//   node 3rs/test/webgpu-reads/run.mjs [--only name,name] [--random 200 [--seed 1]] [--webgl2] [--pool] [--tree DIR] [--log]     Exit 1 on any difference.
//   --pool: this tree with the uniform pool on; uniform bytes are then compared as each draw of each submit reads them, not write by write (stub.js, 'resolve')
//   --draws [--order free]: not the calls are compared but what they draw, one logical draw per object ( 3rs/WEBGPU-SEAM.md, "The draw oracle" ). With or without --pool.
//     --fast batch|gather|bundle[,…]: the toy fast path of ../webgpu-draws stands between this tree and the device, so that its calls are others than stock's
//   --no-record: with the draw records off ( the pipeline states with them ); --no-pipestate: only those; --coverage: what the kernel answered for, case by case ( 3rs/WEBGPU-SEAM.md )
//   --no-batch: without instanced draws of ordinary meshes ( src/renderers/webgpu/utils/WebGPUBatcher.js ); they are on with --draws --pool only
//   --late N: the module of the draw records ( webgpu.wasm ) is not there for the first N render lists, as when it is fetched
//   --meet: of the random programs only those of meet.mjs
//   --wraps: of the random programs only those of wraps.mjs
//   --values: of the random programs only those of values.mjs
//   --off shadow|instances|skins|sprites|materials: without that part of the draw records
//   --rest: this tree gives the objects of every scene back to three ( src/wasm/plain.js ) and takes them again, at frames drawn by lot; the cases' floors do not count then
//   --random N: after the cases, N random programs (random.mjs) from --seed on
// Pristine stock three: STOCK_TREE, else 3rs/stock.mjs unpacks it.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cases, quiet } from './cases.mjs';
import { program } from './random.mjs';
import { poolCases, poolProgram, disposedWhileDrawn } from './pool.mjs';
import { recordCases, recordProgram, floor } from './record.mjs';
import { nodeCases, nodeProgram, nodeFloor } from './nodes.mjs';
import { pipeCases, pipeProgram, pipeFloor } from './pipestate.mjs';
import { meetProgram } from './meet.mjs';
import { kindCases, kindProgram, kindFloor } from './kinds.mjs';
import { valueCases, valueProgram, valueFloor } from './values.mjs';
import { batchCases, batchProgram, batchFloor, lentFloor } from './batches.mjs';
import { wrapCases, wrapProgram, wrapFloor, listFloor, restFloor, backFloor } from './wraps.mjs';
import { load, play, differ } from './world.mjs';
import { compare } from '../webgpu-draws/compare.mjs';
import { fastPath } from '../webgpu-draws/fastpath.mjs';
import { pristine } from '../../stock.mjs'; // the stock release compared against (3rs/UPSTREAM.md)

const args = process.argv.slice( 2 ), opt = ( k, d ) => { const i = args.indexOf( '--' + k ); return i < 0 ? d : args[ i + 1 ]; };
const here = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '../../..' );

export function stockTree() { return pristine(); }

( globalThis.__3RS ??= {} ).smallScenes = true; // read at load: the cases have a dozen nodes, and are to go through the kernel's walk (src/wasm/project.js), not under TINY (cull.js)
const S = await load( stockTree() ), N = await load( path.resolve( opt( 'tree', here ) ) );
const { slab, kSlot, kF } = await import( pathToFileURL( path.resolve( opt( 'tree', here ), 'src/wasm/slab.js' ) ).href );
const project = await import( pathToFileURL( path.resolve( opt( 'tree', here ), 'src/wasm/project.js' ) ).href ).catch( () => null ); // null: a tree without the organ
const { stats: anim } = await import( pathToFileURL( path.resolve( opt( 'tree', here ), 'src/wasm/anim.js' ) ).href );
const { coverage, partCoverage: counts } = await import( pathToFileURL( path.resolve( opt( 'tree', here ), 'src/wasm/record.js' ) ).href );
const partCoverage = {}; for ( const k in counts ) Object.defineProperty( partCoverage, k, { enumerable: true, get: () => counts[ k ] } );
Object.defineProperty( partCoverage, 'skeletons', { enumerable: true, get: () => anim.skeletonWasm } ); // bone matrices, by the anim organ
const { pipeCoverage } = await import( pathToFileURL( path.resolve( opt( 'tree', here ), 'src/wasm/pipestate.js' ) ).href ).catch( () => ( { pipeCoverage: null } ) ); // null: a tree without
const { nodeCoverage } = await import( pathToFileURL( path.resolve( opt( 'tree', here ), 'src/wasm/recordNodes.js' ) ).href );
const only = opt( 'only', null )?.split( ',' );
let late = + opt( 'late', 0 ); const rest = args.includes( '--rest' ), floors = late === 0 && rest === false; // while it is not there nothing can be answered for
if ( ! floors ) for ( const f of [ floor, pipeFloor, kindFloor, nodeFloor, valueFloor, wrapFloor ] ) for ( const k in f ) delete f[ k ];
if ( late > 0 ) { const load = slab.loadOrgan; slab.loadOrgan = ( name, src ) => name === 'webgpu' && late -- > 0 ? null : load( name, src ); }
const plain = await import( pathToFileURL( path.resolve( opt( 'tree', here ), 'src/wasm/plain.js' ) ).href ).catch( () => null );
let lot = 1; const before = rest ? scene => { lot = Math.imul( lot, 1103515245 ) + 12345 | 0; const k = lot >>> 16 & 7; if ( k < 3 ) plain.plainTree( scene ); else if ( k < 5 ) plain.slabTree( scene ); } : null;
const off = args.includes( '--no-record' );
const without = opt( 'off', null ); // one part of the draw records, see kinds.mjs
if ( off ) globalThis.__3RS.off = [ 'record' ]; else if ( without ) globalThis.__3RS.off = [ 'record-' + without ];
if ( args.includes( '--bundles' ) ) globalThis.__3RS.bundleTuning = { chunk: 8, least: 1, shortest: 1, again: 1, young: 0, page: 2, rests: false }; // --bundles ( with --draws ): with the bundles too, for small scenes
else ( globalThis.__3RS.off ??= [] ).push( 'bundles' ); // its calls are others on purpose: ../webgpu-bundles compares what they draw
if ( args.includes( '--no-pipestate' ) ) ( ( globalThis.__3RS ??= {} ).off ??= [] ).push( 'pipestate' );
const pipesOn = ! off && ! args.includes( '--no-pipestate' ) && ! args.includes( '--webgl2' ); // WebGL has no such pipelines
const pool = args.includes( '--pool' ), how = { webgl2: args.includes( '--webgl2' ), mode: args.includes( '--draws' ) ? 'draws' : pool ? 'resolve' : 'record' };
let graces = 0;
const draws = how.mode === 'draws', tally = {}, order = opt( 'order', 'exact' ), fast = opt( 'fast', null ), did = {}; if ( draws && how.webgl2 || ! draws && fast ) throw new Error( '--draws is for the WebGPU backend, --fast for --draws' );
const batching = draws && ! args.includes( '--no-batch' ); if ( ! batching ) ( globalThis.__3RS.off ??= [] ).push( 'batch' ); // batches are other calls than stock's: only what is drawn can be compared
if ( batching && order !== 'free' ) ( globalThis.__3RS.off ??= [] ).push( 'batch-order' );
const { batchStats } = await import( pathToFileURL( path.resolve( opt( 'tree', here ), 'src/renderers/webgpu/utils/WebGPUBatcher.js' ) ).href ).catch( () => ( { batchStats: null } ) ); // null: a tree without
const { planStats } = await import( pathToFileURL( path.resolve( opt( 'tree', here ), 'src/wasm/batch.js' ) ).href ).catch( () => ( { planStats: null } ) );
const REFUSED = 'ERROR destroyed uniform buffer in a submit;';
let pooled = 0, refused = 0, writes = [ 0, 0 ], bad = 0, n = 0, threw = 0;
const all = Object.entries( pool ? { ...cases, ...recordCases, ...pipeCases, ...kindCases, ...nodeCases, ...valueCases, ...wrapCases, ...poolCases, ...batchCases } : { ...cases, ...recordCases, ...pipeCases, ...kindCases, ...nodeCases, ...valueCases, ...wrapCases, ...batchCases } ), first = + opt( 'seed', 1 );
for ( let i = 0; i < + opt( 'random', 0 ); i ++ ) all.push( [ 'random' + ( first + i ), ( pool ? poolProgram : program )( first + i ) ], [ 'randomPipe' + ( first + i ), pipeProgram( first + i ) ], [ 'randomRecord' + ( first + i ), recordProgram( first + i ) ], [ 'randomMeet' + ( first + i ), meetProgram( first + i ) ], [ 'randomKinds' + ( first + i ), kindProgram( first + i ) ], [ 'randomNodes' + ( first + i ), nodeProgram( first + i ) ], [ 'randomValues' + ( first + i ), valueProgram( first + i ) ], [ 'randomWraps' + ( first + i ), wrapProgram( first + i ) ], [ 'randomBatch' + ( first + i ), batchProgram( first + i ) ] );
if ( args.includes( '--values' ) ) for ( let i = all.length - 1; i >= 0; i -- ) if ( /^random(?!Values)/.test( all[ i ][ 0 ] ) ) all.splice( i, 1 );
if ( args.includes( '--batches' ) ) for ( let i = all.length - 1; i >= 0; i -- ) if ( ! /^(bat|randomBatch)/.test( all[ i ][ 0 ] ) ) all.splice( i, 1 );
if ( args.includes( '--wraps' ) ) for ( let i = all.length - 1; i >= 0; i -- ) if ( /^random(?!Wraps)/.test( all[ i ][ 0 ] ) ) all.splice( i, 1 );
if ( args.includes( '--meet' ) ) for ( let i = all.length - 1; i >= 0; i -- ) if ( ! all[ i ][ 0 ].startsWith( 'randomMeet' ) ) all.splice( i, 1 );
for ( const [ name, c ] of all ) {

	if ( /gather/.test( fast ) && name === 'nodNestedOnce' ) continue; // all its objects lie on each other ( stock's shared nodes in a render inside a render ), and the toy moves them without asking: the oracle says so, rightly
	if ( fast && ! pool && name === 'disposals' ) continue; // the toy would copy from a uniform buffer that is destroyed before the submit ( stock submits it too, and loses the frame )
	if ( only && ! only.includes( name ) && ! name.startsWith( 'random' ) ) continue;
	if ( n % 32 === 31 ) await new Promise( r => setImmediate( r ) ); // memory of scenes that are gone is given back between two tasks
	const taken = planStats?.taken, lent = planStats?.lent;
	const a = await play( S, c, how ), was = { ...coverage }, pipesWere = pipeCoverage?.handled, parts = { ...partCoverage }, had = { ...nodeCoverage }, pipesRested = pipeCoverage?.rests, lists = project?.coverage.handled, given = { ...plain?.plainStats }, b = await play( N, c, { ...how, pool, before, wrap: fast && ( ( device, declare ) => fastPath( device, { do: fast.split( ',' ), declare, did } ) ) } ), moved = coverage.moved - was.moved;
	const nodes = Object.fromEntries( Object.entries( nodeCoverage ).map( ( [ k, v ] ) => [ k, v - had[ k ] ] ) );
	if ( args.includes( '--coverage' ) && nodes.nodes + nodes.quick + nodes.declined > 0 ) console.log( name, 'nodes:', Object.entries( nodes ).map( ( [ k, v ] ) => k + ' ' + v ).join( ', ' ) );
	if ( nodeFloor[ name ] !== undefined && ! off && ! without && [ nodes.quick, nodes.quick + nodes.nodes, moved ].some( ( v, i ) => v < nodeFloor[ name ][ i ] ) ) { bad ++; console.log( name, 'of node materials the kernel answered for', nodes.quick, 'quick,', nodes.nodes, 'other turns,', moved, 'moved only' ); }
	if ( args.includes( '--coverage' ) ) console.log( name, Object.entries( coverage ).map( ( [ k, v ] ) => k + ' ' + ( v - was[ k ] ) ).join( ', ' ) );
	if ( listFloor[ name ] !== undefined && floors && project !== null && project.coverage.handled - lists < listFloor[ name ] ) { bad ++; console.log( name, 'the kernel made', project.coverage.handled - lists, 'projections only' ); }
	if ( backFloor[ name ] !== undefined && floors && ! off && ! without && pipesOn ) {

		const did = [ coverage.rests - was.rests, pipeCoverage.rests - pipesRested, moved, pipeCoverage.handled - pipesWere ];
		if ( did.some( ( v, i ) => v < backFloor[ name ][ i ] ) ) { bad ++; console.log( name, 'left alone, pipelines left alone, moved, pipelines:', did.join( ', ' ) ); }

	}

	if ( restFloor[ name ] !== undefined && floors && plain !== null && ( plain.plainStats.trees - given.trees < restFloor[ name ][ 0 ] || plain.plainStats.returned - given.returned < restFloor[ name ][ 1 ] ) ) { bad ++; console.log( name, 'given back to three:', plain.plainStats.trees - given.trees, 'trees; taken again:', plain.plainStats.returned - given.returned, 'objects' ); }
	if ( wrapFloor[ name ] !== undefined && ! off && ! without && ( moved < wrapFloor[ name ][ 0 ] || nodes.quick < wrapFloor[ name ][ 1 ] ) ) { bad ++; console.log( name, 'through a function of the user\'s the kernel answered for', moved, 'moved,', nodes.quick, 'quick' ); }
	if ( floor[ name ] !== undefined && moved < floor[ name ] && ! off ) { bad ++; console.log( name, 'the kernel answered for', moved, 'moved objects only' ); }
	if ( pipeFloor[ name ] !== undefined && pipeCoverage !== null && pipesOn && pipeCoverage.handled - pipesWere < pipeFloor[ name ] ) { bad ++; console.log( name, 'pipeline states: the kernel answered for', pipeCoverage.handled - pipesWere, 'objects only' ); }
	if ( batching && planStats && floors && ! off && ! without && lentFloor[ name ] !== undefined && order === 'exact' && planStats.lent - lent < lentFloor[ name ] ) { bad ++; console.log( name, 'without JavaScript of their own, with an override material, were', planStats.lent - lent, 'objects only' ); }
	if ( batching && planStats && floors && ! off && ! without && batchFloor[ name ] !== undefined && order === 'exact' && planStats.taken - taken < batchFloor[ name ] ) { bad ++; console.log( name, 'without JavaScript of their own were', planStats.taken - taken, 'objects only' ); }
	for ( const [ k, v ] of Object.entries( kindFloor[ name ] ?? {} ) ) if ( partCoverage[ k ] - parts[ k ] < v && ! off && ! without ) { bad ++; console.log( name, 'the kernel did', partCoverage[ k ] - parts[ k ], 'of', k, 'only' ); }
	if ( valueFloor[ name ] !== undefined && ! off && ! without && [ 'materials', 'values' ].some( ( k, i ) => partCoverage[ k ] - parts[ k ] < valueFloor[ name ][ i ] ) ) { bad ++; console.log( name, 'values of materials: the kernel answered for', partCoverage.materials - parts.materials, 'refreshes only, with changes in', partCoverage.values - parts.values ); }
	if ( args.includes( '--coverage' ) ) console.log( ' ', Object.entries( partCoverage ).map( ( [ k, v ] ) => k + ' ' + ( v - parts[ k ] ) ).join( ', ' ) );
	if ( pool ) {

		pooled += b.pool.writes; writes[ 0 ] += a.counts.uniformWrites || 0; writes[ 1 ] += b.counts.uniformWrites || 0;

		// ( a pass whose render threw stays open until the next disposal: WebGPUUniformPool.destroy )
		// between two frames nothing may be under way, and what is free must be on a page that lives: else memory grows, or a later draw reads nothing

		const { open, leaving, free, pages, detached } = b.pool, threwToo = [ a, b ].every( x => x.some( l => typeof l === 'string' && l.startsWith( 'THROWS' ) ) ), wrong = [ open.size && ! threwToo && 'open ' + open.size, leaving.length && 'leaving ' + leaving.length, [ ...free.values() ].flat().some( s => ! pages.includes( s.page ) ) && 'free slots without a page', pages.some( p => p.used < 0 ) && 'more given back than taken', [ ...detached ].some( d => ! pages.includes( d.page ) ) && 'a detached block without a page' ].filter( Boolean );
		if ( wrong.length ) { bad ++; console.log( name, 'the case itself leaves the pool with', wrong.join( ', ' ) ); }

		// disposed while drawn: three submits a destroyed buffer, WebGPU refuses the submit and the frame is lost. A slot of a page is still
		// there and holds what stock would have shown

		if ( ! draws && disposedWhileDrawn[ name ] !== undefined && ( ! a.some( l => l.startsWith( REFUSED ) ) || b.some( l => l.startsWith( REFUSED ) ) ) ) { bad ++; console.log( name, 'is not the known difference any more ( TEST-DEVIATIONS.md )' ); }
		// ( the bytes are compared all the same, those of random programs too; a draw refused here must be refused in stock as often )

		const strip = l => { let t = 0; while ( l !== undefined && l.startsWith( REFUSED ) ) { l = l.slice( REFUSED.length ); t ++; } return [ l, t ]; };
		if ( ! draws ) for ( let k = 0; k < a.length; k ++ ) { const [ x, s ] = strip( a[ k ] ), [ y, t ] = strip( b[ k ] ); if ( s === 0 || t > s ) continue; a[ k ] = x; b[ k ] = y; if ( s > t ) refused ++; }

	}

	if ( draws && a.late?.length > 0 ) for ( const l of [ a, b ] ) { let f = - 1; const stay = l.filter( e => { if ( typeof e === 'string' && e.startsWith( 'frame ' ) ) f ++; return a.late.includes( f ) === false || e?.kind !== 'pass'; } ); l.splice( 0, Infinity, ...stay ); graces ++; } // batches.mjs
	const unlike = draws ? compare( a, b, { order, tally } ) : null, i = draws ? - 1 : differ( a, b ); n ++;
	if ( unlike !== null ) { bad ++; console.log( `${name} DIFFERENT ${unlike}` ); }
	for ( const k in b.stats ) did[ k ] = ( did[ k ] ?? 0 ) + b.stats[ k ];
	const odd = a.find( l => typeof l === 'string' && /^(THROWS|ERROR)/.test( l ) );
	if ( odd && name.startsWith( 'random' ) ) threw ++; else if ( odd && odd !== 'THROWS mine' ) { bad ++; console.log( name, 'the case itself fails in r187:', odd ); }
	if ( i >= 0 ) { bad ++; console.log( `${name} DIFFERENT at ${i} of ${a.length}, frame ${a.slice( 0, i ).filter( l => l.startsWith( 'frame ' ) ).length - 1}\n  r187: ${String( a[ i ] ).slice( 0, 260 )}\n  here: ${String( b[ i ] ).slice( 0, 260 )}` ); } else if ( args.includes( '--log' ) ) console.log( name, 'same', a.length );

	if ( quiet.includes( name ) ) { // nothing here reads a matrix but the renderer: none may be handed out (lights and cameras are, by three's own code for them)

		const out = []; b.scene.traverse( o => { if ( ! o.isLight && ! o.isLOD && o.parent !== null && ! o.parent.isLight && o[ kSlot ] !== undefined && ( slab.U8[ o[ kF ] + 1 ] & 2 ) !== 0 ) out.push( o.name || o.type ); } );
		if ( out.length && ! rest ) { bad ++; console.log( name, 'matrices handed out:', out.join( ' ' ) ); }

	}

}

if ( draws ) console.log( `logical draws: ${tally.draws} in both, ${tally.free} of them free to change places; order ${order === 'free' ? `relaxed in ${tally.runs} runs, ${tally.moved} draws elsewhere than in stock` : 'exact'}; ${tally.refused} of destroyed buffers in stock only. Here: ${JSON.stringify( did )}` );
if ( pool && ! draws ) { console.log( `uniform writes: ${writes[ 0 ]} -> ${writes[ 1 ]}, ${pooled} by the pool; ${refused} draws of destroyed buffers in stock only` ); if ( pooled === 0 ) { bad ++; console.log( 'the pool never ran' ); } }
if ( project !== null ) { const { coverage: c, projectStats: p } = project; console.log( `projections: ${c.handled} by the kernel ( ${p.shadows} shadow maps ), ${c.declined} three's ( ${p.small} of them quads ); ${p.items} items from its rows, ${p.stock} positions three's, ${p.resumes} walks finished by three, ${p.sorts} sorted` ); if ( ! only && ( c.handled < 4 * ( c.declined - p.small - p.plain - p.rests ) || p.sorts === 0 || p.shadows === 0 ) ) { bad ++; console.log( 'the projection went to three too often' ); } }
if ( graces ) console.log( `${graces / 2} programs with frames that were not compared, because a callback changed a material in the middle of a list ( batches.mjs, late )` );
console.log( `records: ${coverage.handled} turns answered by the kernel ( ${coverage.moved} moved ), ${coverage.declined} by three` );
console.log( `node materials: ${nodeCoverage.quick} turns quick, ${nodeCoverage.nodes} with three's nodes ( ${nodeCoverage.loud} with callbacks per object ), ${nodeCoverage.back} given back, ${nodeCoverage.declined} three's` );
if ( off ? coverage.handled > 0 : coverage.handled === 0 && floors ) { bad ++; console.log( 'the switch does not work' ); }
if ( pipeCoverage !== null ) { console.log( `pipelines: ${pipeCoverage.handled} objects answered for by numbers, ${pipeCoverage.declined} looked at by three; ${pipeCoverage.rows} material rows read` ); if ( pipesOn ? pipeCoverage.handled === 0 && floors : pipeCoverage.handled > 0 ) { bad ++; console.log( 'the switch does not work' ); } }
const ofPart = { nodes: nodeCoverage.quick + nodeCoverage.nodes, 'nodes-quick': nodeCoverage.quick, 'nodes-groups': nodeCoverage.groups, 'nodes-loud': nodeCoverage.loud, 'nodes-shared': 0, batch: batchStats?.batches, 'batch-list': planStats?.taken, 'batch-order': planStats?.placed }[ without ] ?? partCoverage[ without ];
if ( without && ( ofPart !== 0 || coverage.handled === 0 ) ) { bad ++; console.log( 'the switch of the part does not work' ); }
console.log( 'parts:', Object.entries( partCoverage ).map( ( [ k, v ] ) => k + ' ' + v ).join( ', ' ) );
if ( planStats !== null && batching && pool ) console.log( 'without JavaScript of their own:', JSON.stringify( planStats ) );
if ( batchStats !== null ) { const { declined, ...rest } = batchStats; if ( draws && pool ) console.log( 'batches:', JSON.stringify( rest ), 'drawn alone:', JSON.stringify( declined ) ); if ( ( batching && pool && ! only ) !== batchStats.batches > 0 && ! only ) { bad ++; console.log( 'the switch of the batches does not work' ); } }
console.log( `${n} cases, ${bad} bad${threw ? `; ${threw} random programs throw, in both trees alike unless listed` : ''}` );
process.exit( bad ? 1 : 0 );
