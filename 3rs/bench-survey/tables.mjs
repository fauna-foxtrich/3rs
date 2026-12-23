// survey2: summary.json -> markdown tables on stdout
import fs from 'node:fs';
const d = JSON.parse( fs.readFileSync( process.argv[ 2 ] ) );
const f2 = x => x === undefined || isNaN( x ) ? '–' : x < 0.005 ? '0' : x.toFixed( 2 );
const by = {};
for ( const r of d ) ( by[ r.scene ] = by[ r.scene ] || {} )[ r.build ] = r;
const order = [ 'static:10000', 'static:50000', 'moving:10000', 'moving:50000', 'unique:10000', 'unique-moving:10000', 'unique-moving:50000', 'static:10000:shadow', 'moving:10000:shadow', 'moving:50000:shadow', 'unique-moving:10000:shadow', 'multi:10000', 'mixed:10000', 'mixed:50000', 'gltf:1', 'skin:1', 'skin:50', 'inst:10000', 'bloom:1' ].filter( s => by[ s ] && by[ s ].trunk && by[ s ].stock && by[ s ].trunk.frame );
const C = ( r, k ) => ( r.frame.cat[ k ] || 0 );
const js3 = r => C( r, 'three JS (stock path)' ) + C( r, 'three addons JS' );
const misc = r => C( r, 'GC' ) + C( r, '(program)' ) + C( r, 'other native/builtin' );
let o = '';
o += '| scene | draws | stock CPU | trunk CPU | trunk/stock | GPU side (trunk) | Rust | organ glue JS | three JS still stock | app JS | GL calls | GC + native other |\n|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|\n';
const agg = { rust: 0, glue: 0, js: 0, stockjs: 0, gl: 0, glS: 0, cpuT: 0, cpuS: 0 };
const shares = [];
for ( const s of order ) {

	const S = by[ s ].stock, T = by[ s ].trunk;
	o += `| ${s} | ${T.profiled.calls} | ${f2( S.measure.cpu )} | ${f2( T.measure.cpu )} | ${( T.measure.cpu / S.measure.cpu ).toFixed( 2 )} | ${f2( T.measure.gpuSide )} | ${f2( C( T, 'rust (wasm)' ) )} | ${f2( C( T, 'organ glue JS' ) )} | ${f2( js3( T ) )} | ${f2( C( T, 'app/harness JS' ) )} | ${f2( C( T, 'GL calls' ) )} | ${f2( misc( T ) )} |\n`;
	const rust = C( T, 'rust (wasm)' ), glue = C( T, 'organ glue JS' ), js = js3( T ), sj = js3( S );
	shares.push( [ s, rust / ( rust + glue + js ), 1 - js / sj, sj, js, rust + glue ] );

}

o += '\n| scene | stock: three JS ms | trunk: three JS still stock ms | trunk: organs (Rust + glue) ms | share of three\'s frame JS (stock) no longer on the stock path | share of trunk\'s three-side CPU (excl. GL) in Rust |\n|---|---:|---:|---:|---:|---:|\n';
for ( const [ s, inRust, gone, sj, js, org ] of shares ) o += `| ${s} | ${f2( sj )} | ${f2( js )} | ${f2( org )} | ${( gone * 100 ).toFixed( 0 )}% | ${( inRust * 100 ).toFixed( 0 )}% |\n`;

// phases of the stock JS still running in trunk
const phs = {};
for ( const s of order ) { const T = by[ s ].trunk; for ( const [ p, cats ] of Object.entries( T.frame.phCat ) ) { const v = ( cats[ 'three JS (stock path)' ] || 0 ) + ( cats[ 'three addons JS' ] || 0 ); if ( v > 0 ) ( phs[ p ] = phs[ p ] || {} )[ s ] = v; } }
const phList = Object.entries( phs ).map( ( [ p, m ] ) => [ p, m, Math.max( ...Object.values( m ) ) ] ).sort( ( a, b ) => b[ 2 ] - a[ 2 ] ).filter( x => x[ 2 ] >= 0.02 );
o += '\n| phase (trunk, three JS still stock, ms/frame) | ' + order.join( ' | ' ) + ' |\n|---|' + order.map( () => '---:' ).join( '|' ) + '|\n';
for ( const [ p, m ] of phList ) o += `| ${p} | ` + order.map( s => f2( m[ s ] ) ).join( ' | ' ) + ' |\n';
// GL by phase
const glp = {};
for ( const s of order ) { const T = by[ s ].trunk; for ( const [ p, cats ] of Object.entries( T.frame.phCat ) ) { const v = cats[ 'GL calls' ] || 0; if ( v > 0 ) ( glp[ p ] = glp[ p ] || {} )[ s ] = v; } }
o += '\n| GL calls by phase (trunk ms) | ' + order.join( ' | ' ) + ' |\n|---|' + order.map( () => '---:' ).join( '|' ) + '|\n';
for ( const [ p, m ] of Object.entries( glp ).sort( ( a, b ) => Math.max( ...Object.values( b[ 1 ] ) ) - Math.max( ...Object.values( a[ 1 ] ) ) ).filter( x => Math.max( ...Object.values( x[ 1 ] ) ) > 0.02 ) ) o += `| ${p} | ` + order.map( s => f2( m[ s ] ) ).join( ' | ' ) + ' |\n';
// top leaves, stock-path JS in trunk
for ( const s of order ) {

	const T = by[ s ].trunk;
	const L = Object.entries( T.frame.leaf ).filter( ( [ k ] ) => ! k.includes( '\tidle' ) ).slice( 0, 14 );
	o += `\n**${s}** trunk top self time (ms/frame): ` + L.map( ( [ k, v ] ) => { const [ fn, c, p ] = k.split( '\t' ); return `${fn.replace( /^src\//, '' )} [${c.split( ' ' )[ 0 ]}; ${p}] ${f2( v )}`; } ).join( '; ' ) + '\n';

}

// load
o += '\n| scene | stock build+first frame ms | trunk | trunk load: Rust | glue | three JS | addons | GL | app |\n|---|---:|---:|---:|---:|---:|---:|---:|---:|\n';
for ( const s of order ) {

	const S = by[ s ].stock, T = by[ s ].trunk; if ( ! T.load ) continue;
	const L = k => T.load.cat[ k ] || 0;
	o += `| ${s} | ${f2( S.setup.buildMs + S.setup.firstFrameMs )} | ${f2( T.setup.buildMs + T.setup.firstFrameMs )} | ${f2( L( 'rust (wasm)' ) )} | ${f2( L( 'organ glue JS' ) )} | ${f2( L( 'three JS (stock path)' ) )} | ${f2( L( 'three addons JS' ) )} | ${f2( L( 'GL calls' ) )} | ${f2( L( 'app/harness JS' ) )} |\n`;

}

console.log( o );
