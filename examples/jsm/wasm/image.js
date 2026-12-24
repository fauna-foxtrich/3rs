// 3rs organ "image": the pixel loops of HDRLoader, UltraHDRLoader and LightProbeGenerator in a wasm module of their own
// (3rs/kernel/src/image.rs, feature `image`, built by 3rs/build.sh into ./image.wasm.js).
//
// Imports nothing from three, and only those addons import it. The module is compiled on first use, on a memory of its
// own that never grows: pixels go through it in chunks. Entry points return null / false when three's JS must run, which
// then writes every value again. Columns: none; nothing is kept between calls but the instance.

import { IMAGE_WASM_BASE64 } from './image.wasm.js';

/** Escape-hatch coverage (3rs/gate/README.md): images or cube faces done here / handed to stock. */
export const coverage = { handled: 0, declined: 0 };
function tally( r ) { if ( r === false || r === null ) coverage.declined ++; else coverage.handled ++; return r; }

// Pixels below which stock runs. The first call pays for compiling the module, so these are where a cold process breaks
// even (3rs/reports/data.md), not where a warm one does. __3RS.alwaysWasm = true (tests) switches them off.
const MIN = { rgbe: 4096, gain: 4096, probe: 1024 };

// organ switch, read on every call so one page can run A/B
function off( kind, pixels ) {

	const cfg = globalThis.__3RS;
	if ( cfg === undefined || cfg === null ) return ! ( pixels >= MIN[ kind ] );
	return cfg.off === true || ( Array.isArray( cfg.off ) && cfg.off.includes( 'image' ) ) || ( cfg.alwaysWasm !== true && ! ( pixels >= MIN[ kind ] ) );

}

// memory: the module's stack and statics below 128 kB, then a table, one output area and two input areas
const PIXELS = 8192, TABLE = 0x20000, OUT = TABLE + 10240, IN = OUT + PIXELS * 16, END = IN + PIXELS * 16;
let ex = null, broken = false, U8, U16, F32, F64;

function boot() {

	if ( ex !== null || broken ) return ex !== null;

	try {

		let bin;

		if ( typeof Uint8Array.fromBase64 === 'function' ) {

			bin = Uint8Array.fromBase64( IMAGE_WASM_BASE64 );

		} else {

			const s = atob( IMAGE_WASM_BASE64 );
			bin = new Uint8Array( s.length );
			for ( let i = 0; i < s.length; i ++ ) bin[ i ] = s.charCodeAt( i );

		}

		const memory = new WebAssembly.Memory( { initial: Math.ceil( END / 65536 ) } );
		ex = new WebAssembly.Instance( new WebAssembly.Module( bin ), { env: { memory, js_pow: Math.pow } } ).exports; // Math.pow: the host's own, as three uses
		U8 = new Uint8Array( memory.buffer ); U16 = new Uint16Array( memory.buffer ); F32 = new Float32Array( memory.buffer ); F64 = new Float64Array( memory.buffer );

	} catch ( e ) {

		broken = true; // no WebAssembly here: stock from now on

	}

	return ex !== null;

}

function bytes( array, at, n ) {

	const b = array.BYTES_PER_ELEMENT;
	return new Uint8Array( array.buffer, array.byteOffset + at * b, n * b );

}

// Runs `call( pixels )` over RGBA `inputs` of bytes and writes OUT to `out`. false: refused, `out` is half written.
function pixels( n, inputs, out, call ) {

	const wide = 4 * out.BYTES_PER_ELEMENT;

	for ( let i = 0; i < n; i += PIXELS ) {

		const count = Math.min( PIXELS, n - i );
		for ( let k = 0; k < inputs.length; k ++ ) U8.set( bytes( inputs[ k ], i * 4, count * 4 ), IN + k * PIXELS * 4 );
		if ( call( count ) === false ) return false;
		bytes( out, i * 4, count * 4 ).set( U8.subarray( OUT, OUT + count * wide ) );

	}

	return true;

}

function eight( a, n ) { return ( a.constructor === Uint8Array || a.constructor === Uint8ClampedArray ) && a.length === n * 4; }

/** HDRLoader: RGBE bytes into a Uint16Array of half floats or a Float32Array. */
export function imageRGBE( source, out ) {

	const n = source.length / 4;
	if ( off( 'rgbe', n ) || ! Number.isInteger( n ) || ! eight( source, n ) || out.length !== n * 4 || ! boot() ) return tally( false );
	const half = out.constructor === Uint16Array ? 1 : 0;
	ex.image_rgbe_table( TABLE );
	return tally( pixels( n, [ source ], out, count => { ex.image_rgbe( TABLE, IN, count, half, OUT ); } ) );

}

/** UltraHDRLoader: SDR pixels and gain map into `out` (Uint16Array of half floats or Float32Array), alpha 1. */
export function imageGainMap( sdr, gain, out, min, max, invGamma, gammaOne, weight, offsetSDR, offsetHDR ) {

	const n = sdr.length / 4, p = [ min, max, invGamma, weight, offsetSDR, offsetHDR ];
	if ( off( 'gain', n ) || ! Number.isInteger( n ) || ! eight( sdr, n ) || ! eight( gain, n ) || out.length !== n * 4 || p.some( v => typeof v !== 'number' ) || ! boot() ) return tally( false );

	const half = out.constructor === Uint16Array ? 1 : 0;
	F64.set( p.slice( 0, 4 ), IN >>> 3 );
	ex.image_gain_table( IN, gammaOne ? 1 : 0, TABLE );
	if ( half ) U16.fill( 15360, OUT >>> 1, IN >>> 1 ); else F32.fill( 1, OUT >>> 2, IN >>> 2 ); // the kernel writes no alpha
	return tally( pixels( n, [ sdr, gain ], out, count => ex.image_gain( TABLE, IN, IN + PIXELS * 4, count, offsetSDR, offsetHDR, half, OUT ) === 0 ) );

}

/**
 * LightProbeGenerator: adds one cube face of RGBA pixels to `coefficients` (nine Vector3). `kind`: 'float', 'half' or
 * 'byte', what three's loop takes the data for. flip: 0 for fromCubeTexture, else fromCubeRenderTarget's 1 or -1.
 * Returns the new total weight, or null (also for sRGB floats: one Math.pow a value, no gain).
 */
export function imageProbe( data, kind, width, face, flip, srgb, coefficients, totalWeight ) {

	const n = data.length / 4, C = data.constructor;
	if ( off( 'probe', n ) || ( srgb && kind !== 'byte' ) || ! Number.isInteger( n ) || ! Number.isInteger( width ) || width < 1 ||
		( kind === 'float' ? C !== Float32Array : ( kind === 'half' ? C !== Uint16Array : eight( data, n ) === false ) ) || ! boot() ) return tally( null );

	const type = kind === 'float' ? 0 : ( kind === 'half' ? 9 : 3 ), acc = OUT >>> 3;
	F64[ acc ] = totalWeight;
	for ( let j = 0; j < 9; j ++ ) { const c = coefficients[ j ]; F64[ acc + 1 + j * 3 ] = c.x; F64[ acc + 2 + j * 3 ] = c.y; F64[ acc + 3 + j * 3 ] = c.z; }
	if ( type === 3 ) ex.image_probe_table( srgb ? 1 : 0, TABLE );

	for ( let i = 0; i < n; i += PIXELS ) {

		const count = Math.min( PIXELS, n - i );
		U8.set( bytes( data, i * 4, count * 4 ), IN );
		ex.image_probe( IN, type, i, count, width, face, flip, TABLE, OUT );

	}

	for ( let j = 0; j < 9; j ++ ) { const c = coefficients[ j ]; c.x = F64[ acc + 1 + j * 3 ]; c.y = F64[ acc + 2 + j * 3 ]; c.z = F64[ acc + 3 + j * 3 ]; }
	return tally( F64[ acc ] );

}
