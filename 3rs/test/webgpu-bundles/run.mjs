// The draws of WebGPURenderer's lists from bundles ( src/wasm/bundles.js ): the same as stock three's, draw for draw?
//   node 3rs/test/webgpu-bundles/run.mjs [--only name,name] [--random 100 [--seed 1]] [--tree DIR] [--oracle DIR] [--plain] [--rests] [--loud] [--off] [--no-pool] [--counts] [--stop]     Exit 1 on any difference, or where too few came from bundles.
//   --tree: another tree than this one. --oracle: the tree that has 3rs/test/webgpu-draws ( default: this one ). --plain: with the numbers apps get ( else small ones, so that a
//   scene of twenty objects comes this way after two frames ); then only `plainCases`. --rests: with the pauses after frames in which nearly all was three's. --loud: several callbacks in every random program. --off: without the organ. --counts: what came how, case by case. --stop: at the first difference
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { pristine } from '../../stock.mjs';
import { cases, program, FRAMES } from './cases.mjs';
import { fieldCases } from './fields.mjs';
import { plainCases, floor } from './floor.mjs';

const args = process.argv.slice( 2 ), opt = ( k, d ) => { const i = args.indexOf( '--' + k ); return i < 0 ? d : args[ i + 1 ]; }, has = k => args.includes( '--' + k );
const here = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '../../..' ), tree = path.resolve( opt( 'tree', here ) ), oracle = path.resolve( opt( 'oracle', here ) );
const from = ( dir, p ) => import( pathToFileURL( path.join( dir, p ) ).href );

globalThis.__3RS = { smallScenes: true, off: has( 'off' ) ? [ 'bundles' ] : [], ...( has( 'plain' ) ? {} : { bundleTuning: { chunk: 8, least: 1, shortest: 1, again: 1, young: 0, page: 2, rests: has( 'rests' ) } } ) };
const { load, play } = await from( oracle, '3rs/test/webgpu-reads/world.mjs' ), { compare } = await from( oracle, '3rs/test/webgpu-draws/compare.mjs' );
const S = await load( pristine() ), N = await load( tree ), { bundleCoverage: c, bundleWhy, bundleChanged, bundleRefused, bundleShy } = await from( tree, 'src/wasm/bundles.js' );

const only = opt( 'only', null )?.split( ',' ), first = + opt( 'seed', 1 ), all = Object.entries( has( 'plain' ) ? plainCases : { ...cases, ...fieldCases } ).filter( ( [ k ] ) => ! only || only.includes( k ) );
for ( let i = 0; i < + opt( 'random', 0 ); i ++ ) all.push( [ 'random' + ( first + i ), program( first + i, has( 'loud' ) ) ] );
let bad = 0, threw = 0, broken = 0; const tally = {}, quiet = [], warn = console.warn, error = console.error;
const totals = { ...c };

for ( const [ name, make ] of all ) {

	const how = { frames: make.frames ?? FRAMES, mode: 'draws' }, was = { ...c };
	console.warn = console.error = () => {}; // ( both trees say the same of a wrong program )
	const a = await play( S, make, how ), b = await play( N, make, { ...how, pool: ! has( 'no-pool' ) } );
	console.warn = warn; console.error = error;
	const d = compare( a, b, { order: 'exact', tally } ), did = Object.fromEntries( Object.entries( c ).map( ( [ k, v ] ) => [ k, v - was[ k ] ] ) );
	const odd = a.find( l => typeof l === 'string' && /^(THROWS|ERROR)/.test( l ) );
	if ( odd && odd !== 'THROWS mine' ) { if ( name.startsWith( 'random' ) ) threw ++; else { bad ++; console.log( name, 'the case itself fails in stock:', odd ); } }
	// stock's own pass is one that WebGPU refuses ( a geometry or texture was disposed in the middle of a frame that draws it ): nothing to compare with from here on
	const pass = d !== null && name.startsWith( 'random' ) ? a[ parseInt( d.slice( 3 ) ) ] : null, refused = pass?.refused || pass?.draws?.some( x => x.refused || / of an index buffer that is undefined$| is not set( |$)/.test( x.geometry ) );
	if ( refused ) { broken ++; console.log( `${name}: WebGPU refuses stock's own pass, not compared further: ${d.slice( 0, 160 )}` ); }
	else if ( d !== null ) { bad ++; console.log( `${name} DIFFERENT ${d.slice( 0, 700 )}` ); if ( has( 'stop' ) ) break; }
	const least = floor[ name ] ?? ( name.startsWith( 'random' ) ? null : [ 0, 0 ] );
	if ( least !== null && ! has( 'off' ) && ! has( 'rests' ) && ! has( 'no-pool' ) && ( did.replayed < least[ 0 ] || did.kept < least[ 1 ] ) ) { bad ++; console.log( `${name}: ${did.replayed} draws from bundles and ${did.kept} turns kept, ${least} at least` ); }
	if ( has( 'counts' ) ) console.log( `	${name}: [ ${did.replayed}, ${did.kept} ], // of ${did.kept + did.slow}; single ${did.single}, recorded ${did.recorded}, declined ${did.declined}` );

}

const some = o => Object.entries( o ).map( ( [ k, v ] ) => k + ' ' + v ).join( ', ' );
console.log( `logical draws: ${tally.draws}. Bundles: ${some( c )}. Declined: ${some( bundleWhy )}. Three's turns: ${some( bundleChanged )}; drawn by three: ${some( bundleRefused )}. Not good: ${some( bundleShy )}` );
if ( has( 'off' ) && c.lists > 0 ) { bad ++; console.log( 'the switch does not switch' ); }
console.log( `${all.length} cases, ${bad} bad${broken ? `, ${broken} refused in stock` : ''}${threw ? `; ${threw} random programs throw, in both trees alike unless listed` : ''}` );
process.exit( bad ? 1 : 0 );
