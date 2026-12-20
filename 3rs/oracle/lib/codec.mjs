// JSON codec for fixtures.
//
// Numbers are written as shortest-round-trip doubles (what JSON.stringify
// emits), so parsing with any correct double parser recovers the exact bits.
// Values JSON cannot carry:
//   -0        -> written as the JSON number  -0.0   (serde_json and JSON.parse both give -0.0)
//   NaN       -> the JSON string "NaN"
//   +Infinity -> the JSON string "Infinity"
//   -Infinity -> the JSON string "-Infinity"
// No genuine string value in any fixture is ever one of those three words.

const SPECIAL = { NaN: NaN, Infinity: Infinity, '-Infinity': - Infinity };

function num( n ) {

	if ( Number.isNaN( n ) ) return '"NaN"';
	if ( n === Infinity ) return '"Infinity"';
	if ( n === - Infinity ) return '"-Infinity"';
	if ( Object.is( n, - 0 ) ) return '-0.0';
	return JSON.stringify( n );

}

// Canonical compact serialisation. undefined object members are dropped;
// typed arrays become plain arrays. Key order is insertion order.
export function stringify( v ) {

	if ( v === null || v === undefined ) return 'null';
	if ( typeof v === 'number' ) return num( v );
	if ( typeof v === 'boolean' ) return v ? 'true' : 'false';
	if ( typeof v === 'string' ) {

		if ( v in SPECIAL ) throw new Error( 'string value collides with special-number encoding: ' + v );
		return JSON.stringify( v );

	}

	if ( Array.isArray( v ) || ArrayBuffer.isView( v ) ) {

		let s = '[';
		for ( let i = 0; i < v.length; i ++ ) s += ( i ? ',' : '' ) + stringify( v[ i ] );
		return s + ']';

	}

	if ( typeof v === 'object' ) {

		let s = '{', first = true;
		for ( const k of Object.keys( v ) ) {

			if ( v[ k ] === undefined ) continue;
			s += ( first ? '' : ',' ) + JSON.stringify( k ) + ':' + stringify( v[ k ] );
			first = false;

		}

		return s + '}';

	}

	throw new Error( 'cannot serialise ' + typeof v );

}

export function parse( text ) {

	return JSON.parse( text, ( k, v ) => ( typeof v === 'string' && v in SPECIAL ) ? SPECIAL[ v ] : v );

}

// Round-trip a live value through the wire format (what a consumer would see).
export function wire( v ) { return parse( stringify( v ) ); }

export function writeCases( cases ) {

	return '[\n' + cases.map( c => stringify( c ) ).join( ',\n' ) + '\n]\n';

}

// First differing path between two wire values, or null. Uses Object.is,
// so -0 != 0 and NaN == NaN.
export function firstDiff( a, b, path = '$' ) {

	if ( typeof a !== typeof b || ( a === null ) !== ( b === null ) || Array.isArray( a ) !== Array.isArray( b ) ) return path;
	if ( a === null || typeof a !== 'object' ) return Object.is( a, b ) ? null : path;
	if ( Array.isArray( a ) ) {

		if ( a.length !== b.length ) return path + '.length';
		for ( let i = 0; i < a.length; i ++ ) { const d = firstDiff( a[ i ], b[ i ], path + '[' + i + ']' ); if ( d ) return d; }
		return null;

	}

	const ka = Object.keys( a ), kb = Object.keys( b );
	if ( ka.length !== kb.length ) return path + '{keys}';
	for ( const k of ka ) {

		if ( ! ( k in b ) ) return path + '.' + k;
		const d = firstDiff( a[ k ], b[ k ], path + '.' + k ); if ( d ) return d;

	}

	return null;

}
