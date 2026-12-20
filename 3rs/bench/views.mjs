// organ/mv: should modelViewMatrix / normalMatrix be views onto linear memory, or plain Matrix4 / Matrix3 that the
// glue fills (what the seam chose for matrix / matrixWorld)? Costs per object of the three things that touch them:
//   publish   the glue's copy of 25 numbers out of the run scratch
//   upload    what WebGLUniforms does with them per draw: arraysEqual( cache, elements ), Float32Array.set( elements ), copyArray
//   stock     three's own multiplyMatrices + getNormalMatrix writing into them (hooked objects, organ off, user code)
// node 3rs/bench/views.mjs [N]      ns per object, best of 15 passes, objects visited in shuffled order
const T = await import( '../../src/Three.Core.js' );
const N = parseInt( process.argv[ 2 ] || '10000' ), PASSES = 15;
let seed = 99; const rnd = () => ( seed = ( seed * 1664525 + 1013904223 ) >>> 0 ) / 4294967296;

const big = new Float64Array( N * 25 ), scratch = new Float64Array( N * 25 ).map( () => rnd() );
function make( typed ) {

	const a = [];
	for ( let i = 0; i < N; i ++ ) {

		const mv = new T.Matrix4(), nm = new T.Matrix3();
		if ( typed ) { mv.elements = big.subarray( i * 25, i * 25 + 16 ); nm.elements = big.subarray( i * 25 + 16, i * 25 + 25 ); mv.identity(); nm.identity(); }
		const world = new T.Matrix4().makeRotationFromEuler( new T.Euler( rnd(), rnd(), rnd() ) ).setPosition( rnd(), rnd(), rnd() );
		a.push( { mv, nm, world } );

	}

	for ( let i = N - 1; i > 0; i -- ) { const j = Math.floor( rnd() * ( i + 1 ) ); const t = a[ i ]; a[ i ] = a[ j ]; a[ j ] = t; }
	return a;

}

function publish( o, s ) {

	const m = o.mv.elements, n = o.nm.elements, F64 = scratch;
	m[ 0 ] = F64[ s ]; m[ 1 ] = F64[ s + 1 ]; m[ 2 ] = F64[ s + 2 ]; m[ 3 ] = F64[ s + 3 ]; m[ 4 ] = F64[ s + 4 ]; m[ 5 ] = F64[ s + 5 ]; m[ 6 ] = F64[ s + 6 ]; m[ 7 ] = F64[ s + 7 ];
	m[ 8 ] = F64[ s + 8 ]; m[ 9 ] = F64[ s + 9 ]; m[ 10 ] = F64[ s + 10 ]; m[ 11 ] = F64[ s + 11 ]; m[ 12 ] = F64[ s + 12 ]; m[ 13 ] = F64[ s + 13 ]; m[ 14 ] = F64[ s + 14 ]; m[ 15 ] = F64[ s + 15 ];
	n[ 0 ] = F64[ s + 16 ]; n[ 1 ] = F64[ s + 17 ]; n[ 2 ] = F64[ s + 18 ]; n[ 3 ] = F64[ s + 19 ]; n[ 4 ] = F64[ s + 20 ]; n[ 5 ] = F64[ s + 21 ]; n[ 6 ] = F64[ s + 22 ]; n[ 7 ] = F64[ s + 23 ]; n[ 8 ] = F64[ s + 24 ];

}

// WebGLUniforms.js: setValueM4 / setValueM3 minus the GL call
const cache4 = [], cache3 = [], f4 = new Float32Array( 16 ), f3 = new Float32Array( 9 );
function arraysEqual( a, b ) { if ( a.length !== b.length ) return false; for ( let i = 0, l = a.length; i < l; i ++ ) if ( a[ i ] !== b[ i ] ) return false; return true; }
function copyArray( a, b ) { for ( let i = 0, l = b.length; i < l; i ++ ) a[ i ] = b[ i ]; }
let sink = 0;
function upload( o ) {

	const e = o.mv.elements; if ( arraysEqual( cache4, e ) === false ) { f4.set( e ); sink += f4[ 5 ]; copyArray( cache4, e ); }
	const g = o.nm.elements; if ( arraysEqual( cache3, g ) === false ) { f3.set( g ); sink += f3[ 5 ]; copyArray( cache3, g ); }

}

const cam = new T.Matrix4().makeTranslation( 1, 2, 3 );
function stock( o ) { o.mv.multiplyMatrices( cam, o.world ); o.nm.getNormalMatrix( o.mv ); }

function time( objs, fn ) {

	let best = Infinity;
	for ( let p = 0; p < PASSES; p ++ ) {

		const t = performance.now();
		for ( let i = 0; i < N; i ++ ) fn( objs[ i ], i * 25 );
		best = Math.min( best, performance.now() - t );

	}

	return ( best * 1e6 / N ).toFixed( 1 );

}

const plain = make( false ), typed = make( true );
// interleaved, twice, so neither kind owns the warm JIT state (the functions see both element kinds, as three's would)
for ( let r = 0; r < 2; r ++ ) for ( const [ label, objs ] of [ [ 'plain arrays', plain ], [ 'Float64Array views', typed ] ] ) {

	const a = time( objs, publish ), b = time( objs, upload ), c = time( objs, stock ), d = time( objs, ( o, s ) => { publish( o, s ); upload( o ); } );
	if ( r === 1 ) console.log( `${ label.padEnd( 20 ) } publish ${ a }  upload ${ b }  publish+upload ${ d }  stock math into them ${ c }   ns/object (N=${ N })` );

}
