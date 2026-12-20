// times the kernel's OBJ entry point alone (no JS glue, no three): node 3rs/tools/parse-prof.mjs [triangles]
import { KERNEL_ADDONS_WASM_BASE64 as KERNEL_WASM_BASE64 } from '../../examples/jsm/wasm/kernel-addons.wasm.js';
const bin = Uint8Array.from( atob( KERNEL_WASM_BASE64 ), c => c.charCodeAt( 0 ) );
const mod = new WebAssembly.Module( bin );
const tris = Number( process.argv[ 2 ] || 1000000 );
let s = 12345;
const r = () => ( s = ( s * 1103515245 + 12345 ) >>> 0 ) / 4294967296;
const parts = [];
const nv = tris / 2;
for ( let i = 0; i < nv; i ++ ) parts.push( `v ${( r() * 200 - 100 ).toFixed( 6 )} ${( r() * 200 - 100 ).toFixed( 6 )} ${( r() * 200 - 100 ).toFixed( 6 )}\n` );
const vEnd = parts.length;
for ( let i = 0; i < tris; i ++ ) parts.push( `f ${1 + ( r() * nv | 0 )} ${1 + ( r() * nv | 0 )} ${1 + ( r() * nv | 0 )}\n` );
const vText = new TextEncoder().encode( parts.slice( 0, vEnd ).join( '' ) ), fText = new TextEncoder().encode( parts.slice( vEnd ).join( '' ) );
function run( label, bytes ) {

	const best = [];
	for ( let k = 0; k < 5; k ++ ) {

		const memory = new WebAssembly.Memory( { initial: 32 } );
		const ex = new WebAssembly.Instance( mod, { env: { memory } } ).exports;
		const p = ex.parse_alloc( bytes.length );
		new Uint8Array( memory.buffer, p, bytes.length ).set( bytes );
		const t0 = performance.now();
		const status = ex.parse_obj( p, bytes.length );
		best.push( performance.now() - t0 );
		if ( status !== 0 ) throw new Error( 'status ' + status );

	}

	console.log( label, ( bytes.length / 1048576 ).toFixed( 1 ), 'MB', Math.min( ...best ).toFixed( 1 ), 'ms', ( bytes.length / 1048576 / Math.min( ...best ) * 1000 ).toFixed( 0 ), 'MB/s' );

}

const all = new Uint8Array( vText.length + fText.length ); all.set( vText ); all.set( fText, vText.length );
run( 'v lines only', vText );
run( 'v + f lines ', all );
