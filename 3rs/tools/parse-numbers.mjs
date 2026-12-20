// Differential test of the kernel's parseFloat / parseInt against the JS engine's.
// usage: node 3rs/tools/parse-numbers.mjs [millions=4] [seed=1]
import { parseTestNumbers } from '../../examples/jsm/wasm/parse.js';

const MILLIONS = Number( process.argv[ 2 ] || 4 );
let seed = Number( process.argv[ 3 ] || 1 ) >>> 0;
function rnd() { // mulberry32

	seed = ( seed + 0x6D2B79F5 ) >>> 0;
	let t = seed;
	t = Math.imul( t ^ ( t >>> 15 ), t | 1 );
	t ^= t + Math.imul( t ^ ( t >>> 7 ), t | 61 );
	return ( ( t ^ ( t >>> 14 ) ) >>> 0 ) / 4294967296;

}

const ri = n => Math.floor( rnd() * n );
const f64 = new Float64Array( 1 ), u64 = new BigUint64Array( f64.buffer ), u32 = new Uint32Array( f64.buffer );
function randomDouble() {

	u32[ 0 ] = ri( 4294967296 ); u32[ 1 ] = ri( 4294967296 );
	const k = ri( 10 );
	if ( k === 0 ) u32[ 1 ] &= 0x800FFFFF; // subnormal
	if ( k === 1 ) u32[ 1 ] = ( u32[ 1 ] & 0x800FFFFF ) | ( ( 1023 + ri( 60 ) - 30 ) << 20 ); // near 1
	if ( k === 2 ) u32[ 1 ] = ( u32[ 1 ] & 0x800FFFFF ) | ( ( 2046 - ri( 3 ) ) << 20 ); // near max
	if ( k === 3 ) u32[ 1 ] = ( u32[ 1 ] & 0x800FFFFF ) | ( ( 1 + ri( 3 ) ) << 20 ); // near min normal
	if ( ( u32[ 1 ] & 0x7FF00000 ) === 0x7FF00000 ) u32[ 1 ] ^= 0x00100000;
	return f64[ 0 ];

}

const digits = n => { let s = ''; for ( let i = 0; i < n; i ++ ) s += ri( 10 ); return s; };

// exact decimal of the midpoint between |d| and the next double up, as "<int>e<exp>"
function midpoint( d ) {

	f64[ 0 ] = Math.abs( d );
	const bits = u64[ 0 ];
	const ef = Number( bits >> 52n ), frac = bits & 0xFFFFFFFFFFFFFn;
	const m = ef === 0 ? frac : frac | ( 1n << 52n );
	const k = ( ef === 0 ? - 1074 : ef - 1075 ) - 1;
	const h = 2n * m + 1n;
	if ( k >= 0 ) return [ h << BigInt( k ), 0 ];
	return [ h * 5n ** BigInt( - k ), k ];

}

function pointed( intStr, e ) { // writes int * 10^e in a random but equivalent shape

	const mode = ri( 4 );
	if ( mode === 0 ) return intStr + 'e' + e;
	if ( mode === 1 ) return intStr[ 0 ] + '.' + intStr.slice( 1 ) + 'E' + ( e + intStr.length - 1 >= 0 ? '+' : '' ) + ( e + intStr.length - 1 );
	if ( mode === 2 && e < 0 && - e < 400 ) {

		const p = intStr.length + e;
		return p > 0 ? intStr.slice( 0, p ) + '.' + intStr.slice( p ) : '0.' + '0'.repeat( - p ) + intStr;

	}

	if ( mode === 2 && e >= 0 && e < 400 ) return intStr + '0'.repeat( e ) + ( ri( 2 ) ? '.' : '.000' );
	const shift = ri( 30 );
	return '0'.repeat( ri( 3 ) ) + intStr + '0'.repeat( shift ) + 'e' + ( e - shift );

}

const JUNK = [ '', ' ', 'x', 'e5', 'E', 'e', 'e+', 'e-', '.', '..5', 'px', ' 7', '\n', '_1', 'n', '-', '+', 'Infinity', 'f', 'e+5', '.5', 'e5e5', '\t3' ];
const WS = [ '', '', '', ' ', '\t', '\n', '\r\n', '\v\f ', '  ' ];
const SPECIAL = [ 'Infinity', '-Infinity', '+Infinity', 'infinity', 'INFINITY', 'Infinit', 'Infinityx', 'Inf', 'NaN', 'nan', '', ' ', '.', '+', '-', '+.', '-.', '.e5', '-.e5', '+-1', '-+1', '--1', '0x10', '0X1F', '-0x10', '0b11', '0o7', '1_000', '1e', '1e+', '1e-', '1E5', '1e5.5', '1.e3', '1..2', '.5.5', '5.', '5.e', '5.e+', '-0', '+0', '-0.0', '0e0', '-0e-999', '0e99999999999999999999', '1e99999999999999999999', '1e-99999999999999999999', '-1e-99999999999999999999', '0.' + '0'.repeat( 400 ) + '1e401', '1' + '0'.repeat( 400 ) + 'e-400', '9007199254740993', '9007199254740992', '9007199254740991', '18446744073709551615', '18446744073709551616', '1.7976931348623157e308', '1.7976931348623158e308', '1.7976931348623159e308', '179769313486231580793728971405303415079934132710037826936173778980444968292764750946649017977587207096330286416692887910946555547851940402630657488671505820681908902000708383676273854845817711531764475730270069855571366959622842914819860834936475292719074168444365510704342711559699508093042880177904174497791.999', '179769313486231580793728971405303415079934132710037826936173778980444968292764750946649017977587207096330286416692887910946555547851940402630657488671505820681908902000708383676273854845817711531764475730270069855571366959622842914819860834936475292719074168444365510704342711559699508093042880177904174497792', '4.9e-324', '5e-324', '2.4703282292062327e-324', '2.4703282292062328e-324', '2.47032822920623272088284396434110686182e-324', '2.4703282292062327208828439643411068618252990130716238221279284125033775363510437593264991818081799618989828234772285886546332835517796989819938739800539093906315035659515570226392290858392449105184435931802849936536152500319370457678249219365623669863658480757001585769269903706311928279558551332927834338409351978015531246597263579574622766465272827220056374006485499977096599470454020828166226237857393450736339007967761930577506740176324673600968951340535537458516661134223766678604162159680461914467291840300530057530849048765391711386591646239524912623653881879636239373280423891018672348497668235089863388587925628302755995657524455507255189313690836254779186948667994968324049705821028513185451396213837722826145437693412532098591327667236328124999e-324', '2.4703282292062327208828439643411068618252990130716238221279284125033775363510437593264991818081799618989828234772285886546332835517796989819938739800539093906315035659515570226392290858392449105184435931802849936536152500319370457678249219365623669863658480757001585769269903706311928279558551332927834338409351978015531246597263579574622766465272827220056374006485499977096599470454020828166226237857393450736339007967761930577506740176324673600968951340535537458516661134223766678604162159680461914467291840300530057530849048765391711386591646239524912623653881879636239373280423891018672348497668235089863388587925628302755995657524455507255189313690836254779186948667994968324049705821028513185451396213837722826145437693412532098591327667236328125e-324', '2.4703282292062327208828439643411068618252990130716238221279284125033775363510437593264991818081799618989828234772285886546332835517796989819938739800539093906315035659515570226392290858392449105184435931802849936536152500319370457678249219365623669863658480757001585769269903706311928279558551332927834338409351978015531246597263579574622766465272827220056374006485499977096599470454020828166226237857393450736339007967761930577506740176324673600968951340535537458516661134223766678604162159680461914467291840300530057530849048765391711386591646239524912623653881879636239373280423891018672348497668235089863388587925628302755995657524455507255189313690836254779186948667994968324049705821028513185451396213837722826145437693412532098591327667236328125000000000001e-324', '2.2250738585072011e-308', '2.2250738585072012e-308', '2.2250738585072014e-308', '6.9294956446009195e15', '3.7455744005952583e15', '0.1', '0.3', '1e23', '8.5e22', '9.5e22', '1e22', '1e-22', '123456789012345678e-22', '0.000001', '1.0000000000000002', '1.00000000000000011102230246251565404236316680908203125', '1.00000000000000011102230246251565404236316680908203124', '1.00000000000000011102230246251565404236316680908203126', '9e999', '-9e999', ' 1', '1 ' ].filter( s => ! /[^\x00-\x7f]/.test( s ) );

function gen( kind ) {

	switch ( kind ) {

		case 0: return String( randomDouble() );
		case 1: return randomDouble().toExponential( ri( 21 ) );
		case 2: return randomDouble().toPrecision( 1 + ri( 30 ) );
		case 3: { const d = randomDouble(); return Math.abs( d ) < 1e21 ? d.toFixed( ri( 20 ) ) : String( d ); }
		case 4: return ( ri( 2 ) ? '-' : '' ) + digits( 1 + ri( 25 ) ) + '.' + digits( ri( 25 ) );
		case 5: return ( ri( 2 ) ? '-' : '' ) + digits( 1 + ri( 40 ) ) + 'e' + ( ri( 700 ) - 350 );
		case 6: return ( ri( 2 ) ? '+' : '' ) + '.' + digits( 1 + ri( 30 ) ) + 'E' + ( ri( 80 ) - 40 );
		case 7: { // exact halfway, or one off in the last place, or with a long tail

			const [ h, e ] = midpoint( randomDouble() );
			const v = ri( 5 );
			let s = ( v === 1 ? h - 1n : v === 2 ? h + 1n : h ).toString();
			let ee = e;
			if ( v === 3 ) { const t = ri( 40 ); s += '0'.repeat( t ) + '1'; ee -= t + 1; }
			if ( v === 4 ) { const t = 1 + ri( 30 ); s = ( h * 10n ** BigInt( t ) - 1n ).toString(); ee -= t; }
			return pointed( s, ee );

		}

		case 8: return WS[ ri( WS.length ) ] + gen( ri( 8 ) ) + JUNK[ ri( JUNK.length ) ];
		case 9: return ( ri( 2 ) ? '-' : '' ) + ( ri( 1e6 ) / 10 ** ri( 7 ) ).toFixed( ri( 8 ) ); // mesh-like
		case 10: return ( Math.fround( ( rnd() - 0.5 ) * 10 ** ( ri( 9 ) - 3 ) ) ).toPrecision( 1 + ri( 10 ) ); // float32 printed
		case 11: return digits( 15 + ri( 6 ) ) + 'e' + ( ri( 60 ) - 40 ); // Eisel-Lemire territory
		default: { // random soup from the number alphabet

			const A = '0123456789.eE+- xIinfty';
			let s = '';
			for ( let i = 0, n = ri( 12 ); i < n; i ++ ) s += A[ ri( rnd() < 0.7 ? 14 : A.length ) ];
			return s;

		}

	}

}

function genInt() {

	const k = ri( 8 );
	if ( k === 0 ) return WS[ ri( WS.length ) ] + ( ri( 2 ) ? '-' : '' ) + digits( 1 + ri( 30 ) ) + JUNK[ ri( JUNK.length ) ];
	if ( k === 1 ) { let s = ''; for ( let i = 0, n = ri( 40 ); i < n; i ++ ) s += '0123456789abcdefABCDEFg'[ ri( 23 ) ]; return ( ri( 3 ) ? '' : '-' ) + ( ri( 2 ) ? '0x' : '0X' ) + s; }
	if ( k === 2 ) return gen( ri( 13 ) );
	if ( k === 3 ) return String( ri( 4294967296 ) - ( ri( 2 ) ? 2147483648 : 0 ) );
	if ( k === 4 ) return ( 2n ** BigInt( 50 + ri( 80 ) ) + BigInt( ri( 3 ) - 1 ) ).toString();
	if ( k === 5 ) return '0x' + ( ( 2n ** BigInt( 50 + ri( 80 ) ) + BigInt( ri( 5 ) - 2 ) ) * BigInt( 1 + ri( 4096 ) ) ).toString( 16 );
	return String( ri( 1000 ) );

}

const a = new Float64Array( 1 ), b = new Float64Array( 1 ), ab = new BigUint64Array( a.buffer ), bb = new BigUint64Array( b.buffer );
function same( x, y ) {

	if ( x !== x && y !== y ) return true;
	a[ 0 ] = x; b[ 0 ] = y;
	return ab[ 0 ] === bb[ 0 ];

}

let fails = 0, total = 0;
function check( strings, mode, ref ) {

	const got = parseTestNumbers( strings, mode );

	for ( let i = 0; i < strings.length; i ++ ) {

		total ++;
		const want = ref( strings[ i ] );
		if ( ! same( got[ i ], want ) ) {

			if ( fails ++ < 20 ) console.log( 'MISMATCH mode', mode, JSON.stringify( strings[ i ] ), 'js', want, 'kernel', got[ i ] );

		}

	}

}

check( SPECIAL, 0, parseFloat );
check( SPECIAL, 1, parseInt );

const BATCH = 50000;
const t0 = Date.now();

for ( let done = 0; done < MILLIONS * 1e6; done += BATCH * 2.5 ) {

	const fl = [], sl = [], it = [];
	for ( let i = 0; i < BATCH; i ++ ) fl.push( gen( ri( 13 ) ) );
	for ( let i = 0; i < BATCH; i ++ ) it.push( genInt() );
	for ( let i = 0; i < BATCH / 2; i ++ ) sl.push( gen( ri( 8 ) ) );
	check( fl, 0, parseFloat );
	check( it, 1, parseInt );
	check( sl, 2, parseFloat ); // the big-integer path alone must agree too

}

console.log( `numbers: ${total} strings, ${fails} mismatches, ${( ( Date.now() - t0 ) / 1000 ).toFixed( 1 )} s` );
process.exit( fails ? 1 : 0 );
