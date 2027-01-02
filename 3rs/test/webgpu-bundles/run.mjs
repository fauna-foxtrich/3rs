// The draws of WebGPURenderer's lists from bundles ( src/wasm/bundles.js ): the same as stock three's, draw for draw?
//   node 3rs/test/webgpu-bundles/run.mjs [--only name,name] [--random 100 [--seed 1]] [--tree DIR] [--oracle DIR] [--plain] [--rests] [--loud] [--off] [--no-pool] [--counts] [--stop]     Exit 1 on any difference, or where too few came from bundles.
//   --alone: without batches ( src/wasm/batch.js ); the floors are for this. --free: batches may change the order
//   --tree: another tree than this one. --oracle: the tree that has 3rs/test/webgpu-draws ( default: this one ). --plain: with the numbers apps get ( else small ones, so that a
//   scene of twenty objects comes this way after two frames ); then only `plainCases`. --rests: with the pauses after frames in which nearly all was three's. --loud: several callbacks in every random program. --off: without the organ. --counts: what came how, case by case. --stop: at the first difference
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { pristine } from '../../stock.mjs';
import { cases, program, FRAMES, late } from './cases.mjs';
import { fieldCases } from './fields.mjs';
import { plainCases, floor } from './floor.mjs';

const args = process.argv.slice( 2 ), opt = ( k, d ) => { const i = args.indexOf( '--' + k ); return i < 0 ? d : args[ i + 1 ]; }, has = k => args.includes( '--' + k );
const here = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '../../..' ), tree = path.resolve( opt( 'tree', here ) ), oracle = path.resolve( opt( 'oracle', here ) );
const from = ( dir, p ) => import( pathToFileURL( path.join( dir, p ) ).href );

globalThis.__3RS = { smallScenes: true, off: [ ...( has( 'off' ) ? [ 'bundles' ] : [] ), ...( has( 'alone' ) ? [ 'batch' ] : has( 'free' ) ? [] : [ 'batch-order' ] ) ], ...( has( 'plain' ) ? {} : { bundleTuning: { chunk: 8, least: 1, shortest: 1, again: 1, young: 0, page: 2, rests: has( 'rests' ) } } ) };
const { load, play } = await from( oracle, '3rs/test/webgpu-reads/world.mjs' ), { compare } = await from( oracle, '3rs/test/webgpu-draws/compare.mjs' );
const S = await load( pristine() ), N = await load( tree ), { bundleCoverage: c, bundleWhy, bundleChanged, bundleRefused, bundleShy } = await from( tree, 'src/wasm/bundles.js' );

const only = opt( 'only', null )?.split( ',' ), first = + opt( 'seed', 1 ), all = Object.entries( has( 'plain' ) ? plainCases : { ...cases, ...fieldCases } ).filter( ( [ k ] ) => ! only || only.includes( k ) );
for ( let i = 0; i < + opt( 'random', 0 ); i ++ ) all.push( [ 'random' + ( first + i ), program( first + i, has( 'loud' ) ) ] );
let bad = 0, once = 0, threw = 0, broken = 0; const tally = {}, quiet = [], warn = console.warn, error = console.error;
const totals = { ...c };

for ( const [ name, make ] of all ) {

	const how = { frames: ( make.frames ?? FRAMES ) + ( has( 'loud' ) ? 2 : 0 ), mode: 'draws' }, was = { ...c };
	console.warn = console.error = () => {}; // ( both trees say the same of a wrong program )
	const a = await play( S, make, how ), b = await play( N, make, { ...how, pool: ! has( 'no-pool' ) } );
	console.warn = warn; console.error = error;
	if ( name === 'textureMatrix' && ! has( 'alone' ) ) for ( const l of [ a, b ] ) l.splice( l.findIndex( e => e === 'frame 8' ) ); // 3rs/TEST-DEVIATIONS.md, "Drawn together"
	for ( const l of late[ name ] === undefined ? [] : [ a, b ] ) { let f = - 1; const stay = l.filter( e => { if ( typeof e === 'string' && e.startsWith( 'frame ' ) ) f ++; return late[ name ].includes( f ) === false || e?.kind !== 'pass'; } ); l.splice( 0, l.length, ...stay ); }
	let d = compare( a, b, { order: has( 'free' ) ? 'free' : 'exact', tally } );

	// callbacks that change things in the middle of a list, or render it again while it is being drawn in another order ( for the first time: src/wasm/batch.js, KEEP ): a frame may be another, or two if they change things in both, if it is right again after that ( 3rs/TEST-DEVIATIONS.md )

	if ( d !== null && ( has( 'loud' ) || has( 'free' ) ) ) {

		const frames = l => { const all = []; for ( const e of l ) { if ( typeof e === 'string' && e.startsWith( 'frame ' ) ) all.push( [] ); all.at( - 1 )?.push( typeof e === 'string' && e.startsWith( 'THROWS' ) ? 'THROWS' : e ); } return all; }, x = frames( a ), y = frames( b );
		const odd = x.map( ( f, i ) => compare( f, y[ i ] ?? [], { order: has( 'free' ) ? 'free' : 'exact' } ) !== null );
		if ( x.length === y.length && odd.every( ( o, i ) => o === false || i >= odd.length - 2 || odd[ i + 1 ] === false || odd[ i + 2 ] === false ) ) { d = null; once += odd.filter( o => o ).length; } else d = `in frames ${odd.flatMap( ( o, i ) => o ? i : [] )}: ${d}`;

	}

	const did = Object.fromEntries( Object.entries( c ).map( ( [ k, v ] ) => [ k, v - was[ k ] ] ) );
	const odd = a.find( l => typeof l === 'string' && /^(THROWS|ERROR)/.test( l ) );
	if ( odd && odd !== 'THROWS mine' ) { if ( name.startsWith( 'random' ) ) threw ++; else { bad ++; console.log( name, 'the case itself fails in stock:', odd ); } }
	// stock's own pass is one that WebGPU refuses ( a geometry or texture was disposed in the middle of a frame that draws it ): nothing to compare with from here on
	const pass = d !== null && name.startsWith( 'random' ) ? a[ parseInt( d.slice( 3 ) ) ] : null, refused = pass?.refused || pass?.draws?.some( x => x.refused || / of an index buffer that is undefined$| is not set( |$)/.test( x.geometry ) );
	if ( refused ) { broken ++; console.log( `${name}: WebGPU refuses stock's own pass, not compared further: ${d.slice( 0, 160 )}` ); }
	else if ( d !== null ) { bad ++; console.log( `${name} DIFFERENT ${d.slice( 0, 700 )}` ); if ( has( 'stop' ) ) break; }
	const least = floor[ name ] ?? ( name.startsWith( 'random' ) ? null : [ 0, 0 ] );
	if ( least !== null && ! has( 'off' ) && ! has( 'rests' ) && ! has( 'no-pool' ) && has( 'alone' ) && ( did.replayed < least[ 0 ] || did.kept < least[ 1 ] ) ) { bad ++; console.log( `${name}: ${did.replayed} draws from bundles and ${did.kept} turns kept, ${least} at least` ); }
	if ( has( 'counts' ) ) console.log( `	${name}: [ ${did.replayed}, ${did.kept} ], // of ${did.kept + did.slow}; single ${did.single}, recorded ${did.recorded}, declined ${did.declined}` );

}

const some = o => Object.entries( o ).map( ( [ k, v ] ) => k + ' ' + v ).join( ', ' );
console.log( `logical draws: ${tally.draws}. Bundles: ${some( c )}. Declined: ${some( bundleWhy )}. Three's turns: ${some( bundleChanged )}; drawn by three: ${some( bundleRefused )}. Not good: ${some( bundleShy )}` );
if ( has( 'off' ) && c.lists > 0 ) { bad ++; console.log( 'the switch does not switch' ); }
console.log( `${all.length} cases, ${bad} bad${once ? `, ${once} frames another picture for once` : ''}${broken ? `, ${broken} refused in stock` : ''}${threw ? `; ${threw} random programs throw, in both trees alike unless listed` : ''}` );
process.exit( bad ? 1 : 0 );
