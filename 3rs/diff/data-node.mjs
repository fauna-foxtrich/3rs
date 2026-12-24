// node-run.mjs with src/Three.js and a resolver for the addons' bare 'three', for scenarios/data-ops.js: CFG='{"alwaysWasm":true}' node 3rs/diff/data-node.mjs data-ops.js [seeds]
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
const here = path.dirname( fileURLToPath( import.meta.url ) );
if ( process.env.DEBUG ) globalThis.__3RS_DIFF_DEBUG = true;
if ( process.env.STOP ) globalThis.__3RS_DIFF_STOP = process.env.STOP.split( ',' ).map( Number );
const onlySeed = process.env.SEED !== undefined ? Number( process.env.SEED ) : null;
globalThis.__3RS = { off: true, ...( process.env.CFG ? JSON.parse( process.env.CFG ) : {} ) };
const baseCfg = { ...globalThis.__3RS }; delete baseCfg.off;
import { register } from 'node:module';
if ( process.env.GUARD ) register( new URL( '../test/data/guard.mjs', import.meta.url ) ); // canaries round every scratch block
if ( process.env.GUARD ) process.on( 'exit', () => { // also after a crash: an overrun may well be the cause of it

	const g = globalThis.__3RSguard;
	console.log( `guard: ${g.blocks} scratch blocks, ${g.broken.length} overrun ${g.broken.slice( 0, 3 ).join( '; ' )}` );
	if ( g.blocks < 1000 || g.broken.length > 0 ) process.exitCode = 1;

} );
register( 'data:text/javascript,' + encodeURIComponent( `export async function resolve( s, c, n ) { return s === 'three' ? { url: '${new URL( '../../src/Three.js', import.meta.url ).href}', shortCircuit: true } : n( s, c ); }` ) );
const THREE = await import( '../../src/Three.js' );
const slab = await import( '../../src/wasm/slab.js' );
await ( await import( '../gate/pages/organs.js' ) ).organsHere( new URL( '../../', import.meta.url ).href );
const file = process.argv[ 2 ];
const mod = await import( pathToFileURL( path.resolve( file.includes( '/' ) ? file : path.join( here, 'scenarios', file ) ) ) );
const seeds = Number( process.argv[ 3 ] || 2 );

function mulberry32( seed ) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul( seed ^ seed >>> 15, 1 | seed ); t = t + Math.imul( t ^ t >>> 7, 61 | t ) ^ t; return ( ( t ^ t >>> 14 ) >>> 0 ) / 4294967296; }; }

function flat( out, v ) {

	if ( typeof v === 'number' ) out.push( v );
	else if ( typeof v === 'boolean' ) out.push( v ? 1 : 0 );
	else if ( v === null || v === undefined ) out.push( v === null ? - 7777771 : - 7777772 );
	else if ( ArrayBuffer.isView( v ) || Array.isArray( v ) ) for ( let i = 0; i < v.length; i ++ ) flat( out, v[ i ] );
	else if ( v.elements !== undefined ) flat( out, v.elements );
	else flat( out, v.toArray() );

}

let failed = 0;
for ( let s = 0; s < seeds; s ++ ) {

	const seed = ( 0x3A5 + s * 0x9E3779B1 ) | 0;
	if ( onlySeed !== null && s !== onlySeed ) continue;
	const recs = [];
	for ( const off of [ true, process.env.OFF_B ? process.env.OFF_B.split( ',' ) : [] ] ) {

		globalThis.__3RS = { ...baseCfg, off };
		const items = [];
		const rng = mulberry32( seed );
		await mod.run( { THREE, rng, seed, slab, side: off === true ? 'A' : 'B', record: ( label, v ) => { if ( typeof v === 'string' ) items.push( [ label, v ] ); else { const o = []; flat( o, v ); items.push( [ label, o ] ); } }, int: n => Math.floor( rng() * n ), pick: a => a[ Math.floor( rng() * a.length ) ] } );
		recs.push( items );

	}

	let bad = 0, nums = 0, first = null;
	const [ a, b ] = recs;
	if ( a.length !== b.length ) { bad ++; first = `record count ${a.length} vs ${b.length}`; }
	for ( let k = 0; k < Math.min( a.length, b.length ); k ++ ) {

		const x = a[ k ], y = b[ k ];
		if ( x[ 0 ] !== y[ 0 ] ) { bad ++; first ??= `#${k} label ${x[ 0 ]} vs ${y[ 0 ]}`; continue; }
		if ( typeof x[ 1 ] === 'string' || typeof y[ 1 ] === 'string' ) { if ( x[ 1 ] !== y[ 1 ] ) { bad ++; first ??= `#${k} ${x[ 0 ]}: "${String( x[ 1 ] ).slice( 0, 200 )}" vs "${String( y[ 1 ] ).slice( 0, 200 )}"`; } continue; }
		if ( x[ 1 ].length !== y[ 1 ].length ) { bad ++; first ??= `#${k} ${x[ 0 ]}: length ${x[ 1 ].length} vs ${y[ 1 ].length}`; continue; }
		for ( let i = 0; i < x[ 1 ].length; i ++ ) { nums ++; if ( ! Object.is( x[ 1 ][ i ], y[ 1 ][ i ] ) ) { bad ++; first ??= `#${k} ${x[ 0 ]}: [${i}] ${x[ 1 ][ i ]} vs ${y[ 1 ][ i ]}`; } }

	}

	if ( bad ) failed ++;
	console.log( `${mod.name} seed ${seed}: ${a.length} records, ${nums} numbers, ${bad ? 'DIFFERS in ' + bad + '; first: ' + first : 'BIT-EXACT'}` );

}

process.exit( failed ? 1 : 0 );
