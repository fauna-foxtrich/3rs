// node release.mjs stock r10 r10b r11.jsonl[=NEW] more.jsonl=NEW ..: the table of a release: a line per scene, frame ms, new / stock, new / old, the old build against
// itself, and a word: better / worse when the 95 % bootstrap interval ( medians of pages ) lies wholly on one side of 1. A later file's rows of a scene replace an earlier one's.
// The mean is over the 15 scenes of every release; the rest stands under it. NEW: the tree that is the new build in that file, r11 if not said.
import fs from 'node:fs';
const [ , , stock, old, old2, ...files ] = process.argv, metric = process.env.METRIC || 'frame';
const med = a => { const s = [ ...a ].sort( ( x, y ) => x - y ); return ( s[ ( s.length - 1 ) >> 1 ] + s[ s.length >> 1 ] ) / 2; };
let seed = 1; const rnd = () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul( seed ^ seed >>> 15, 1 | seed ); t = t + Math.imul( t ^ t >>> 7, 61 | t ) ^ t; return ( ( t ^ t >>> 14 ) >>> 0 ) / 4294967296; };
const pick = a => a.map( () => a[ Math.floor( rnd() * a.length ) ] ), q = ( a, p ) => [ ...a ].sort( ( x, y ) => x - y )[ Math.min( a.length - 1, Math.floor( p * a.length ) ) ];
const at = new Map();
for ( const f of files ) { const [ name, tree = 'r11' ] = f.split( '=' ), R = fs.readFileSync( name, 'utf8' ).trim().split( '\n' ).map( l => JSON.parse( l ) ); for ( const s of new Set( R.map( r => r.scene ) ) ) at.set( s, { tree, R: R.filter( r => r.scene === s ) } ); }
const FIFTEEN = 'static:10000,static:50000,moving:10000,moving:50000,unique:10000,unique-moving:10000,unique-moving:50000,static:10000:shadow,moving:10000:shadow,moving:50000:shadow,unique-moving:10000:shadow,multi:10000,mixed:10000,mixed:50000,gltf:1'.split( ',' );
const f3 = x => x.toFixed( 3 ), logs = {};
const ratio = ( a, b ) => { const r = med( a ) / med( b ), bs = Array.from( { length: 4000 }, () => med( pick( a ) ) / med( pick( b ) ) ), lo = q( bs, 0.025 ), hi = q( bs, 0.975 ); return { r, bs, lo, hi, word: hi < 1 ? 'better' : lo > 1 ? 'worse' : 'same' }; };
const print = x => `${f3( x.r )} [${f3( x.lo )}-${f3( x.hi )}]`;
console.log( `| scene | stock ms | old ms | new ms | new / stock | | new / old | | old / old | pages |\n|---|---:|---:|---:|---|---|---|---|---|---|` );
for ( const s of [ ...FIFTEEN, ...[ ...at.keys() ].filter( s => ! FIFTEEN.includes( s ) ) ] ) {

	if ( ! at.has( s ) ) { console.log( `| ${s} | missing |` ); continue; }
	const { tree, R } = at.get( s ), v = t => R.filter( r => r.tree === t ).map( r => r[ metric ] ), S = v( stock ), O = v( old ), P = v( old2 ), N = v( tree );
	const a = ratio( N, S ), b = ratio( N, O ), c = ratio( P, O );
	if ( FIFTEEN.includes( s ) ) for ( const [ k, x ] of [ [ 'new / stock', a ], [ 'new / old', b ], [ 'old / old', c ] ] ) ( logs[ k ] = logs[ k ] || [] ).push( { s, ...x } );
	console.log( `| ${s} | ${[ S, O, N ].map( x => med( x ).toFixed( 2 ) ).join( ' | ' )} | ${print( a )} | ${a.word} | ${print( b )} | ${b.word}${b.word !== 'same' && Math.abs( b.r - 1 ) < 0.05 ? ' ?' : ''} | ${print( c )} | ${[ S, O, P, N ].map( x => x.length ).join( '/' )} |` );

}
console.log( '\n?: under 5 %, to be run again\n' );
for ( const k in logs ) for ( const gltf of [ true, false ] ) { const L = logs[ k ].filter( x => gltf || x.s !== 'gltf:1' ), g = i => Math.exp( L.reduce( ( p, x ) => p + Math.log( i < 0 ? x.r : x.bs[ i ] ), 0 ) / L.length ), gs = Array.from( { length: 4000 }, ( _, i ) => g( i ) ); console.log( `geometric mean ${k}, ${L.length} scenes${gltf ? '' : ', without gltf:1'}: ${g( - 1 ).toFixed( 4 )} [${q( gs, 0.025 ).toFixed( 4 )}-${q( gs, 0.975 ).toFixed( 4 )}]` ); }
