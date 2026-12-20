// node 3rs/geom-test/tables.mjs <results dir>     markdown tables for 3rs/reports/geom.md
import fs from 'node:fs';
import path from 'node:path';

const dir = process.argv[ 2 ];
const load = f => { try { return JSON.parse( fs.readFileSync( path.join( dir, f ), 'utf8' ) ); } catch ( e ) { return null; } };
const iso = name => { const rows = []; for ( let i = 0; i < 17; i ++ ) { const r = load( `${name}-${i}.json` ); if ( r && r.rows ) rows.push( ...r.rows ); } return rows; };
const ms = x => x >= 100 ? x.toFixed( 0 ) : ( x >= 10 ? x.toFixed( 1 ) : ( x >= 1 ? x.toFixed( 2 ) : x.toFixed( 3 ) ) );
const K = n => n >= 1e6 ? n / 1e6 + 'M' : n / 1e3 + 'k';

const copy = iso( 'iso-speed-copy' ), keep = iso( 'iso-speed-keep' ), arena = iso( 'iso-speed-arena' );
const mixed = ( load( 'speed-copy.json' ) || { rows: [] } ).rows;
const find = ( rows, op, n, born ) => rows.find( r => r.op === op && r.n === n && ( born === undefined || r.born === born ) );
const ops = [ ...new Set( copy.map( r => r.op ) ) ];
const sizes = [ ...new Set( copy.map( r => r.n ) ) ];

// stock: the fastest of the fresh pages that timed the same JS on the same JS-heap arrays
const bestStock = ( op, n ) => Math.min( ...[ find( copy, op, n ), find( keep, op, n ), find( arena, op, n, 'user' ) ].filter( Boolean ).map( r => r.stock ) );

console.log( '### Speed, copy mode (default), one fresh page per operation\n' );
console.log( '| operation | ' + sizes.map( n => `${K( n )} stock | ${K( n )} organ | x` ).join( ' | ' ) + ' | crossings |' );
console.log( '|---|' + sizes.map( () => '---:|---:|---:' ).join( '|' ) + '|---:|' );
for ( const op of ops ) console.log( `| ${op} | ` + sizes.map( n => { const r = find( copy, op, n ); return r ? `${ms( bestStock( op, n ) )} | ${ms( r.organ )} | ${( bestStock( op, n ) / r.organ ).toFixed( 1 )}` : '- | - | -'; } ).join( ' | ' ) + ` | ${find( copy, op, sizes[ 0 ] ).crossings} |` );

console.log( '\n### The data question: organ ms per mode (stock for reference)\n' );
console.log( '| operation | n | stock JS | copy, scratch released (default) | copy, scratch kept | arena, three-born arrays | arena, user arrays | stock JS over arena arrays |' );
console.log( '|---|---:|---:|---:|---:|---:|---:|---:|' );
for ( const op of ops ) for ( const n of sizes ) {

	const c = find( copy, op, n ), k = find( keep, op, n ), a = find( arena, op, n, 'three' ), u = find( arena, op, n, 'user' );
	const f = r => r ? ms( r.organ ) : '-';
	console.log( `| ${op} | ${K( n )} | ${c ? ms( bestStock( op, n ) ) : '-'} | ${f( c )} | ${f( k )} | ${f( a )} | ${f( u )} | ${a ? ms( a.stock ) : '-'} |` );

}

console.log( '\n### How much stock JS moves with JIT state (ms at 1M; the organ column is the copy-mode kernel path in the same page)\n' );
const r1 = ( load( 'speed-copy-r1.json' ) || { rows: [] } ).rows;
console.log( '| operation | stock, fresh pages (min .. max of 3) | stock, shared page (final) | stock, shared page (first run) | organ, fresh | organ, shared (final) | organ, shared (first run) |' );
console.log( '|---|---:|---:|---:|---:|---:|---:|' );
for ( const op of ops ) {

	const n = sizes[ 1 ], c = find( copy, op, n ), m = find( mixed, op, n ), o = find( r1, op, n );
	const all = [ find( copy, op, n ), find( keep, op, n ), find( arena, op, n, 'user' ) ].filter( Boolean ).map( r => r.stock );
	if ( c ) console.log( `| ${op} | ${ms( Math.min( ...all ) )} .. ${ms( Math.max( ...all ) )} | ${m ? ms( m.stock ) : '-'} | ${o ? ms( o.stock ) : '-'} | ${ms( c.organ )} | ${m ? ms( m.organ ) : '-'} | ${o ? ms( o.organ ) : '-'} |` );

}

console.log( '\n### Stock at 5M across the fresh pages (ms)\n' );
console.log( '| operation | copy page | keep page | arena page (user arrays) |' );
console.log( '|---|---:|---:|---:|' );
for ( const op of ops ) { const n = sizes[ 2 ], x = [ find( copy, op, n ), find( keep, op, n ), find( arena, op, n, 'user' ) ]; console.log( `| ${op} | ${x.map( r => r ? ms( r.stock ) : '-' ).join( ' | ' )} |` ); }

console.log( '\n### Crossover (copy mode, fresh page per operation): microseconds per call, stock / organ\n' );
for ( const [ title, cross ] of [ [ 'copy', iso( 'iso-cross-copy' ) ], [ 'arena', iso( 'iso-cross-arena' ) ] ] ) if ( cross.length ) {

	console.log( `\n${title} mode\n` );

	console.log( '| operation | wins from | ' + cross[ 0 ].sizes.join( ' | ' ) + ' |' );
	console.log( '|---|---:|' + cross[ 0 ].sizes.map( () => '---:' ).join( '|' ) + '|' );
	for ( const r of cross ) console.log( `| ${r.op} | ${r.crossover} | ` + r.sizes.map( ( n, i ) => `${r.stock[ i ].toFixed( 2 )} / ${r.organ[ i ].toFixed( 2 )}` ).join( ' | ' ) + ' |' );

}

const micro = load( 'micro.json' );

if ( micro ) {

	console.log( '\n### Copies and views in isolation (ms)\n' );
	console.log( '| Float32 x3 vertices | bytes | copy in | copy out | copy in, fresh wasm memory | ArrayBuffer.slice out | JS read loop heap / wasm-backed | JS write loop heap / wasm-backed | three accessors heap / wasm-backed |' );
	console.log( '|---:|---:|---:|---:|---:|---:|---:|---:|---:|' );
	for ( const r of micro.rows ) console.log( `| ${K( r.n )} | ${( r.bytes / 1e6 ).toFixed( 2 )} MB | ${ms( r.copyIn )} | ${ms( r.copyOut )} | ${ms( r.copyInFreshMemory )} | ${ms( r.sliceOut )} | ${ms( r.readHeap )} / ${ms( r.readWasm )} | ${ms( r.writeHeap )} / ${ms( r.writeWasm )} | ${ms( r.accessorHeap )} / ${ms( r.accessorWasm )} |` );
	console.log( `\ntoResizableBuffer available: ${micro.resizable}; ${JSON.stringify( micro.rab )}` );

}

for ( const f of [ 'diff.json', 'diff-arena.json', 'diff-big.json' ] ) {

	const d = load( f );
	if ( d ) console.log( `\n${f}: ${d.cases} cases, ${d.failures} failed, NaN payload differences ${d.nanPayload}, ${d.chrome}, kernel calls ${d.stats.crossings}, copied in ${( d.stats.copiedIn / 1e6 ).toFixed( 0 )} MB, out ${( d.stats.copiedOut / 1e6 ).toFixed( 0 )} MB` );

}
