// node 3rs/bench/submit/pages.cjs <outdir>: per scene, every page's render() median per build; pristine's pages split into
// a fast and a slow mode (the largest gap between sorted page medians, if it exceeds 8 %); ratios against both.
const fs = require( 'fs' ), path = require( 'path' );
const dir = process.argv[ 2 ];
const med = a => { const s = Float64Array.from( a ).sort(); return s.length ? ( s[ ( s.length - 1 ) >> 1 ] + s[ s.length >> 1 ] ) / 2 : NaN; };
const pages = fs.readdirSync( dir ).filter( f => /^page\d+\.json$/.test( f ) ).map( f => JSON.parse( fs.readFileSync( path.join( dir, f ) ) ) );
const by = {};
for ( const p of pages ) for ( const s of p.scenes ) {

	if ( s.error ) continue;
	const k = s.scene + ':' + s.n + ( s.shadowed ? '+shadow' : '' );
	const e = by[ k ] = by[ k ] || { cpu: {}, frame: {} };
	for ( const v of Object.keys( s.cpu ) ) { ( e.cpu[ v ] = e.cpu[ v ] || [] ).push( med( s.cpu[ v ] ) ); ( e.frame[ v ] = e.frame[ v ] || [] ).push( med( s.frame[ v ] ) ); }

}
function modes( a ) {

	const s = [ ...a ].sort( ( x, y ) => x - y );
	let gi = - 1, g = 0;
	for ( let i = 0; i + 1 < s.length; i ++ ) { const r = s[ i + 1 ] / s[ i ]; if ( r > g ) { g = r; gi = i; } }
	if ( g < 1.08 ) return { fast: med( s ), slow: null, nf: s.length, ns: 0 };
	return { fast: med( s.slice( 0, gi + 1 ) ), slow: med( s.slice( gi + 1 ) ), nf: gi + 1, ns: s.length - gi - 1 };

}
console.log( `${ pages.length } pages\n` );
for ( const kind of [ 'cpu', 'frame' ] ) {

	console.log( `### ${ kind === 'cpu' ? 'render() CPU' : 'whole frame' } ms (median over pages; pristine split by mode)\n` );
	console.log( '| scene | pristine fast mode (pages) | pristine slow mode (pages) | trunk | s5 | s5 / pristine fast | s5 / pristine slow | s5 / trunk | per-page s5 / trunk |' );
	console.log( '|---|---|---|---|---|---|---|---|---|' );
	for ( const [ k, e ] of Object.entries( by ) ) {

		const m = modes( e[ kind ].stock ), t = med( e[ kind ].trunk ), x = med( e[ kind ].s5 );
		const pp = e[ kind ].s5.map( ( v, i ) => ( v / e[ kind ].trunk[ i ] ).toFixed( 2 ) ).join( ' ' );
		console.log( `| ${ k } | ${ m.fast.toFixed( 2 ) } (${ m.nf }) | ${ m.slow === null ? 'none' : m.slow.toFixed( 2 ) + ' (' + m.ns + ')' } | ${ t.toFixed( 2 ) } | ${ x.toFixed( 2 ) } | x${ ( x / m.fast ).toFixed( 2 ) } | ${ m.slow === null ? '' : 'x' + ( x / m.slow ).toFixed( 2 ) } | x${ ( x / t ).toFixed( 2 ) } | ${ pp } |` );

	}
	console.log( '' );

}
console.log( 'pristine per page (cpu):' );
for ( const [ k, e ] of Object.entries( by ) ) console.log( ' ', k, e.cpu.stock.map( v => v.toFixed( 1 ) ).join( ' ' ) );
