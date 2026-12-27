// WebGPURenderer: what user code may do to an object while it is drawn, on r187 and on this tree, call for call.
//   node 3rs/test/webgpu-reads/run.mjs [--only name,name] [--random 200 [--seed 1]] [--webgl2] [--pool] [--tree DIR] [--log]     Exit 1 on any difference.
//   --pool: this tree with the uniform pool on; uniform bytes are then compared as each draw of each submit reads them, not write by write (stub.js, 'resolve')
//   --no-record: with the draw records off; --coverage: what the kernel answered for, case by case ( 3rs/WEBGPU-SEAM.md )
//   --random N: after the cases, N random programs (random.mjs) from --seed on
// Pristine stock three (3rs/stock.mjs): STOCK_TREE, else unpacked from git into ~/.cache/3rs.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cases, quiet } from './cases.mjs';
import { program } from './random.mjs';
import { poolCases, poolProgram, disposedWhileDrawn } from './pool.mjs';
import { recordCases, recordProgram, floor } from './record.mjs';
import { nodeCases, nodeProgram, nodeFloor } from './nodes.mjs';
import { load, play, differ } from './world.mjs';
import { pristine } from '../../stock.mjs'; // the stock release compared against (3rs/UPSTREAM.md)

const args = process.argv.slice( 2 ), opt = ( k, d ) => { const i = args.indexOf( '--' + k ); return i < 0 ? d : args[ i + 1 ]; };
const here = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '../../..' );

export function stockTree() { return pristine(); }

( globalThis.__3RS ??= {} ).smallScenes = true; // read at load: the cases have a dozen nodes, and are to go through the kernel's walk (src/wasm/project.js), not under TINY (cull.js)
const S = await load( stockTree() ), N = await load( path.resolve( opt( 'tree', here ) ) );
const { slab, kSlot, kF } = await import( pathToFileURL( path.resolve( opt( 'tree', here ), 'src/wasm/slab.js' ) ).href );
const project = await import( pathToFileURL( path.resolve( opt( 'tree', here ), 'src/wasm/project.js' ) ).href ).catch( () => null ); // null: a tree without the organ
const { coverage } = await import( pathToFileURL( path.resolve( opt( 'tree', here ), 'src/wasm/record.js' ) ).href );
const { nodeCoverage } = await import( pathToFileURL( path.resolve( opt( 'tree', here ), 'src/wasm/recordNodes.js' ) ).href );
const only = opt( 'only', null )?.split( ',' );
const off = args.includes( '--no-record' );
if ( off ) ( globalThis.__3RS ??= {} ).off = [ 'record' ];
const pool = args.includes( '--pool' ), how = { webgl2: args.includes( '--webgl2' ), mode: pool ? 'resolve' : 'record' };
const REFUSED = 'ERROR destroyed uniform buffer in a submit;';
let pooled = 0, refused = 0, writes = [ 0, 0 ], bad = 0, n = 0, threw = 0;
const all = Object.entries( pool ? { ...cases, ...recordCases, ...nodeCases, ...poolCases } : { ...cases, ...recordCases, ...nodeCases } ), first = + opt( 'seed', 1 );
for ( let i = 0; i < + opt( 'random', 0 ); i ++ ) all.push( [ 'random' + ( first + i ), ( pool ? poolProgram : program )( first + i ) ], [ 'randomRecord' + ( first + i ), recordProgram( first + i ) ], [ 'randomNodes' + ( first + i ), nodeProgram( first + i ) ] );
for ( const [ name, c ] of all ) {

	if ( only && ! only.includes( name ) && ! name.startsWith( 'random' ) ) continue;
	const a = await play( S, c, how ), was = { ...coverage }, had = { ...nodeCoverage }, b = await play( N, c, { ...how, pool } ), moved = coverage.moved - was.moved;
	const nodes = Object.fromEntries( Object.entries( nodeCoverage ).map( ( [ k, v ] ) => [ k, v - had[ k ] ] ) );
	if ( args.includes( '--coverage' ) && nodes.nodes + nodes.quick + nodes.declined > 0 ) console.log( name, 'nodes:', Object.entries( nodes ).map( ( [ k, v ] ) => k + ' ' + v ).join( ', ' ) );
	if ( nodeFloor[ name ] !== undefined && ! off && [ nodes.quick, nodes.quick + nodes.nodes, moved ].some( ( v, i ) => v < nodeFloor[ name ][ i ] ) ) { bad ++; console.log( name, 'of node materials the kernel answered for', nodes.quick, 'quick,', nodes.nodes, 'other turns,', moved, 'moved only' ); }
	if ( args.includes( '--coverage' ) ) console.log( name, Object.entries( coverage ).map( ( [ k, v ] ) => k + ' ' + ( v - was[ k ] ) ).join( ', ' ) );
	if ( floor[ name ] !== undefined && moved < floor[ name ] && ! off ) { bad ++; console.log( name, 'the kernel answered for', moved, 'moved objects only' ); }
	if ( pool ) {

		pooled += b.pool.writes; writes[ 0 ] += a.counts.uniformWrites || 0; writes[ 1 ] += b.counts.uniformWrites || 0;

		// disposed while drawn: three submits a destroyed buffer, WebGPU refuses the submit and the frame is lost. A slot of a page is still
		// there; without user writes to it ( the cases ) it holds what stock would have shown

		if ( disposedWhileDrawn[ name ] !== undefined && ( ! a.some( l => l.startsWith( REFUSED ) ) || b.some( l => l.startsWith( REFUSED ) ) ) ) { bad ++; console.log( name, 'is not the known difference any more ( TEST-DEVIATIONS.md )' ); }
		for ( let k = 0; k < a.length; k ++ ) if ( a[ k ].startsWith( REFUSED ) && a[ k ] !== b[ k ] ) { a[ k ] = name.startsWith( 'random' ) && b[ k ]?.startsWith( '  reads' ) ? b[ k ] : a[ k ].slice( REFUSED.length ); refused ++; }

	}

	const i = differ( a, b ); n ++;
	const odd = a.find( l => /^(THROWS|ERROR)/.test( l ) );
	if ( odd && name.startsWith( 'random' ) ) threw ++; else if ( odd && odd !== 'THROWS mine' ) { bad ++; console.log( name, 'the case itself fails in r187:', odd ); }
	if ( i >= 0 ) { bad ++; console.log( `${name} DIFFERENT at ${i} of ${a.length}, frame ${a.slice( 0, i ).filter( l => l.startsWith( 'frame ' ) ).length - 1}\n  r187: ${String( a[ i ] ).slice( 0, 260 )}\n  here: ${String( b[ i ] ).slice( 0, 260 )}` ); } else if ( args.includes( '--log' ) ) console.log( name, 'same', a.length );

	if ( quiet.includes( name ) ) { // nothing here reads a matrix but the renderer: none may be handed out (lights and cameras are, by three's own code for them)

		const out = []; b.scene.traverse( o => { if ( ! o.isLight && ! o.isLOD && o.parent !== null && ! o.parent.isLight && o[ kSlot ] !== undefined && ( slab.U8[ o[ kF ] + 1 ] & 2 ) !== 0 ) out.push( o.name || o.type ); } );
		if ( out.length ) { bad ++; console.log( name, 'matrices handed out:', out.join( ' ' ) ); }

	}

}

if ( pool ) { console.log( `uniform writes: ${writes[ 0 ]} -> ${writes[ 1 ]}, ${pooled} by the pool; ${refused} draws of destroyed buffers in stock only` ); if ( pooled === 0 ) { bad ++; console.log( 'the pool never ran' ); } }
if ( project !== null ) { const { coverage: c, projectStats: p } = project; console.log( `projections: ${c.handled} by the kernel ( ${p.shadows} shadow maps ), ${c.declined} three's ( ${p.small} of them quads ); ${p.items} items from its rows, ${p.stock} positions three's, ${p.resumes} walks finished by three, ${p.sorts} sorted` ); if ( ! only && ( c.handled < 4 * ( c.declined - p.small ) || p.sorts === 0 || p.shadows === 0 ) ) { bad ++; console.log( 'the projection went to three too often' ); } }
console.log( `records: ${coverage.handled} turns answered by the kernel ( ${coverage.moved} moved ), ${coverage.declined} by three` );
console.log( `node materials: ${nodeCoverage.quick} turns quick, ${nodeCoverage.nodes} with three's nodes ( ${nodeCoverage.loud} with callbacks per object ), ${nodeCoverage.back} given back, ${nodeCoverage.declined} three's` );
if ( off ? coverage.handled > 0 : coverage.handled === 0 ) { bad ++; console.log( 'the switch does not work' ); }
console.log( `${n} cases, ${bad} bad${threw ? `; ${threw} random programs throw, in both trees alike unless listed` : ''}` );
process.exit( bad ? 1 : 0 );
