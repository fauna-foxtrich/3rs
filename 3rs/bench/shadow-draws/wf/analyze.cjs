// node analyze.cjs results.json  -> markdown table rows + JSON summary
// ratio = stock / trunk (>1: trunk faster). Paired per round (cpu) or per block (frame, sync): the two variants of a
// round/block ran back to back. CI: 95%, t on the log ratios.
const r = require( require( 'path' ).resolve( process.argv[ 2 ] ) );
const T = { 1: 12.71, 2: 4.30, 3: 3.18, 4: 2.78, 5: 2.57, 6: 2.45, 7: 2.36, 8: 2.31, 9: 2.26, 10: 2.23, 11: 2.20, 12: 2.18, 13: 2.16, 14: 2.14, 15: 2.13, 16: 2.12, 20: 2.09, 30: 2.04 };
const tq = df => T[ df ] || ( df > 30 ? 1.96 : T[ Object.keys( T ).map( Number ).filter( k => k >= df )[ 0 ] ] );
const med = a => { const s = [ ...a ].sort( ( x, y ) => x - y ); return ( s[ ( s.length - 1 ) >> 1 ] + s[ s.length >> 1 ] ) / 2; };
function paired( a, b ) {

	const l = a.map( ( x, i ) => Math.log( x / b[ i ] ) ), n = l.length, m = l.reduce( ( s, x ) => s + x, 0 ) / n;
	const sd = Math.sqrt( l.reduce( ( s, x ) => s + ( x - m ) ** 2, 0 ) / ( n - 1 ) ), h = tq( n - 1 ) * sd / Math.sqrt( n );
	return { ratio: Math.exp( m ), lo: Math.exp( m - h ), hi: Math.exp( m + h ), n };

}

const f2 = x => x.toFixed( 2 ), f3 = x => x.toFixed( 3 );
const rows = [], summary = [];
for ( const s of r.scenes ) {

	const name = s.scene + ( s.scene === 'gltf' ? ' (Littlest Tokyo)' : ' ' + ( s.n / 1000 ) + 'k' ) + ( s.shadow ? ' +shadow' : '' );
	if ( s.error ) { rows.push( `| ${name} | error: ${s.error.slice( 0, 80 )} |` ); continue; }
	const o = { name, drawCalls: s.variants.trunk.drawCalls };
	for ( const k of [ 'cpu', 'frame', 'sync' ] ) o[ k ] = { stock: med( s[ k ].stock ), trunk: med( s[ k ].trunk ), ...paired( s[ k ].stock, s[ k ].trunk ) };
	// GPU side: (CPU + wait for GPU) - CPU, same frames
	o.gpu = { stock: med( s.sync.stock.map( ( x, i ) => x - s.cpuInSync.stock[ i ] ) ), trunk: med( s.sync.trunk.map( ( x, i ) => x - s.cpuInSync.trunk[ i ] ) ) };
	o.cpuInFrame = { stock: med( s.cpuInFrame.stock ), trunk: med( s.cpuInFrame.trunk ) };
	const dCpu = o.cpuInFrame.stock - o.cpuInFrame.trunk, dFrame = o.frame.stock - o.frame.trunk;
	o.slope = Math.abs( dCpu ) > 0.05 ? dFrame / dCpu : null;
	const gpu = Math.max( o.gpu.stock, o.gpu.trunk ), cpu = Math.min( o.cpuInFrame.stock, o.cpuInFrame.trunk );
	o.bound = cpu > 1.5 * gpu ? 'CPU' : gpu > 1.5 * cpu ? 'GPU' : 'mixed';
	summary.push( o );
	const ci = x => `${f2( x.ratio )} [${f2( x.lo )}–${f2( x.hi )}]`;
	rows.push( `| ${name} | ${o.drawCalls} | ${f2( o.cpu.stock )} | ${f2( o.cpu.trunk )} | ${ci( o.cpu )} | ${f2( o.frame.stock )} | ${f2( o.frame.trunk )} | ${ci( o.frame )} | ${f2( o.sync.stock )} | ${f2( o.sync.trunk )} | ${ci( o.sync )} | ${f2( o.gpu.stock )} / ${f2( o.gpu.trunk )} | ${o.slope === null ? '–' : f2( o.slope )} | ${o.bound} |` );

}

const gm = k => Math.exp( summary.reduce( ( s, o ) => s + Math.log( o[ k ].ratio ), 0 ) / summary.length );
console.log( '| scene | draws | render CPU stock ms | trunk ms | ratio [95% CI] | whole frame (rAF→rAF) stock ms | trunk ms | ratio [95% CI] | frame+GPU wait stock ms | trunk ms | ratio [95% CI] | GPU side stock / trunk ms | Δframe/ΔCPU | bound |' );
console.log( '|---|---:|---:|---:|---|---:|---:|---|---:|---:|---|---:|---:|---|' );
for ( const l of rows ) console.log( l );
console.log( `\ngeomean over ${summary.length} scenes: render CPU ×${f3( gm( 'cpu' ) )}, whole frame ×${f3( gm( 'frame' ) )}, frame+GPU wait ×${f3( gm( 'sync' ) )}` );
console.log( 'faster (CI above 1):', summary.filter( o => o.frame.lo > 1 ).map( o => o.name ).join( ', ' ) );
console.log( 'slower (CI below 1):', summary.filter( o => o.frame.hi < 1 ).map( o => o.name ).join( ', ' ) );
console.log( 'idle rAF', r.idleRafMs, 'chrome', r.chrome, JSON.stringify( r.info ), 'params', JSON.stringify( r.params ), r.started, r.finished, 'load', r.scenes.map( s => s.load && s.load.map( x => x.toFixed( 1 ) ).join( '→' ) ).join( ' ' ) );
console.log( '\n| scene | updateMatrixWorld stock / trunk ms | shadow pass stock / trunk ms | rest of render()+mutate stock / trunk ms |' );
console.log( '|---|---:|---:|---:|' );
for ( const s of r.scenes ) {

	if ( s.error || ! s.umw ) continue;
	const name = s.scene + ( s.scene === 'gltf' ? '' : ' ' + ( s.n / 1000 ) + 'k' ) + ( s.shadow ? ' +shadow' : '' );
	const m = ( k, v ) => med( s[ k ][ v ] );
	const rest = v => m( 'cpu', v ) - m( 'umw', v ) - m( 'shadow', v );
	console.log( `| ${name} | ${f2( m( 'umw', 'stock' ) )} / ${f2( m( 'umw', 'trunk' ) )} | ${f2( m( 'shadow', 'stock' ) )} / ${f2( m( 'shadow', 'trunk' ) )} | ${f2( rest( 'stock' ) )} / ${f2( rest( 'trunk' ) )} |` );

}
