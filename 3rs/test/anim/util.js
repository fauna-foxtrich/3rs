export function mulberry32( a ) {

	return function () {

		a |= 0; a = a + 0x6D2B79F5 | 0;
		let t = Math.imul( a ^ a >>> 15, 1 | a );
		t = t + Math.imul( t ^ t >>> 7, 61 | t ) ^ t;
		return ( ( t ^ t >>> 14 ) >>> 0 ) / 4294967296;

	};

}

// bitwise comparison of two typed arrays of the same type; NaN equals NaN. Returns [mismatches, maxAbsDiff].
export function bitDiff( a, b ) {

	let bad = a.length === b.length ? 0 : 1, max = 0;
	const n = Math.min( a.length, b.length );

	for ( let i = 0; i < n; i ++ ) {

		const x = a[ i ], y = b[ i ];
		if ( Object.is( x, y ) ) continue;
		bad ++;
		const d = Math.abs( x - y );
		if ( d > max || d !== d ) max = d !== d ? Infinity : d;

	}

	return [ bad, max ];

}

export function median( a ) {

	const s = Array.from( a ).sort( ( x, y ) => x - y );
	const m = s.length >> 1;
	return s.length % 2 ? s[ m ] : ( s[ m - 1 ] + s[ m ] ) / 2;

}
