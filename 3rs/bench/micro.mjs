// organ/mv micro-benchmark (node): the matrix math alone, no renderer.     node 3rs/bench/micro.mjs
// stock  = three's own JS on plain Matrix4 / Matrix3 objects (what stock r187 does per object)
// kernel = mv_update over a run in linear memory, plus the per-object copy into the MV / NM columns (mvPublish)
// "render order" = the list visits slots in a shuffled order, as a sorted render list does.
// CHUNK = run length, as in mv.js.
import { KERNEL_WASM_BASE64 } from '../../src/wasm/kernel.wasm.js';
import { Matrix4 } from '../../src/math/Matrix4.js';
import { Matrix3 } from '../../src/math/Matrix3.js';

const bin = Uint8Array.from( atob( KERNEL_WASM_BASE64 ), c => c.charCodeAt( 0 ) );
const median = a => { const s = [ ...a ].sort( ( x, y ) => x - y ); return s[ s.length >> 1 ]; };
let seed = 1; const rnd = () => ( seed = ( seed * 1664525 + 1013904223 ) >>> 0 ) / 4294967296;
const CHUNK = + ( process.argv[ 2 ] || 128 );

for ( const N of [ 1000, 10000, 50000 ] ) {

	const memory = new WebAssembly.Memory( { initial: 2000, maximum: 2000 } );
	const ex = new WebAssembly.Instance( new WebAssembly.Module( bin ), { env: { memory } } ).exports;
	const F64 = new Float64Array( memory.buffer ), U32 = new Uint32Array( memory.buffer );
	const base = ( ex.__heap_base.value + 7 ) & ~ 7;
	const bWORLD = base, bMV = bWORLD + N * 128, bNM = bMV + N * 128, bLIST = bNM + N * 72, bOUT = ( bLIST + N * 4 + 7 ) & ~ 7, bCAM = bOUT + N * 200;
	const MV = bMV / 8, NM = bNM / 8, OUT = bOUT / 8;
	ex.a_init( 0, 0, 0, 0, bWORLD, 0, 0 );
	ex.mv_init( bCAM, bOUT );

	const cam = new Matrix4().makeRotationY( 0.3 ).setPosition( 1, 2, - 30 );
	const objs = [];
	for ( let i = 0; i < N; i ++ ) {

		const w = new Matrix4().makeRotationX( rnd() * 6 ).scale( { x: 1 + rnd(), y: 1 + rnd(), z: 1 + rnd() } ).setPosition( rnd() * 100, rnd() * 100, rnd() * 100 );
		F64.set( w.elements, bWORLD / 8 + i * 16 );
		objs.push( { matrixWorld: w, modelViewMatrix: new Matrix4(), normalMatrix: new Matrix3(), pad: new Array( 8 ).fill( i ) } );

	}

	F64.set( cam.elements, bCAM / 8 );
	const order = Array.from( { length: N }, ( _, i ) => i );
	const shuffled = order.slice(); for ( let i = N - 1; i > 0; i -- ) { const j = Math.floor( rnd() * ( i + 1 ) ); [ shuffled[ i ], shuffled[ j ] ] = [ shuffled[ j ], shuffled[ i ] ]; }

	function kernel( ord, normal ) {

		for ( let from = 0; from < N; from += CHUNK ) {

			const count = Math.min( CHUNK, N - from );
			for ( let k = 0; k < count; k ++ ) U32[ bLIST / 4 + k ] = ord[ from + k ];
			ex.mv_update( bLIST, count, normal );
			for ( let k = 0; k < count; k ++ ) {

				const s = OUT + k * 25, i = ord[ from + k ], m = MV + i * 16, n = NM + i * 9;
				for ( let e = 0; e < 16; e ++ ) F64[ m + e ] = F64[ s + e ];
				if ( normal ) for ( let e = 0; e < 9; e ++ ) F64[ n + e ] = F64[ s + 16 + e ];

			}

		}

	}

	for ( const [ name, ord ] of [ [ 'creation order', order ], [ 'render order', shuffled ] ] ) {

		const list = ord.map( i => objs[ i ] );
		const js = [], wa = [], waShadow = [], jsShadow = [];
		for ( let rep = 0; rep < 200; rep ++ ) {

			let t = performance.now();
			for ( let k = 0; k < N; k ++ ) { const o = list[ k ]; o.modelViewMatrix.multiplyMatrices( cam, o.matrixWorld ); o.normalMatrix.getNormalMatrix( o.modelViewMatrix ); }
			js.push( performance.now() - t );
			t = performance.now(); kernel( ord, 1 ); wa.push( performance.now() - t );
			t = performance.now();
			for ( let k = 0; k < N; k ++ ) { const o = list[ k ]; o.modelViewMatrix.multiplyMatrices( cam, o.matrixWorld ); }
			jsShadow.push( performance.now() - t );
			t = performance.now(); kernel( ord, 0 ); waShadow.push( performance.now() - t );

		}

		kernel( ord, 1 );
		let same = true;
		for ( let i = 0; i < N; i ++ ) { const o = objs[ i ]; o.modelViewMatrix.multiplyMatrices( cam, o.matrixWorld ); o.normalMatrix.getNormalMatrix( o.modelViewMatrix ); for ( let k = 0; k < 16; k ++ ) if ( ! Object.is( o.modelViewMatrix.elements[ k ], F64[ MV + i * 16 + k ] ) ) same = false; for ( let k = 0; k < 9; k ++ ) if ( ! Object.is( o.normalMatrix.elements[ k ], F64[ NM + i * 9 + k ] ) ) same = false; }
		const ns = a => ( median( a ) * 1e6 / N ).toFixed( 0 ).padStart( 4 ) + ' (min ' + ( Math.min( ...a ) * 1e6 / N ).toFixed( 0 ).padStart( 3 ) + ')';
		console.log( `N=${ String( N ).padEnd( 6 ) } ${ name.padEnd( 15 ) } ns/object  modelView+normal: stock JS ${ ns( js ) }  kernel ${ ns( wa ) } | modelView only (shadow): stock JS ${ ns( jsShadow ) }  kernel ${ ns( waShadow ) } | bits equal: ${ same }` );

	}

}
