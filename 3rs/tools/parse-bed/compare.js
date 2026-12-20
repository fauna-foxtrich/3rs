// 3rs parse organ: snapshot of a parse outcome and bit-for-bit comparison of two of them.
// Shared by the bed (bed.js) and the gate scenario (3rs/diff/scenarios/parse-files.js).

// ---- snapshot and compare ---------------------------------------------------------------------

export function snap( v, depth = 0 ) {

	if ( v === null || typeof v !== 'object' ) return typeof v === 'function' ? '[function]' : v;
	if ( ArrayBuffer.isView( v ) ) return v;
	if ( depth > 40 ) return '[deep]';
	if ( Array.isArray( v ) ) return v.map( x => snap( x, depth + 1 ) );

	const o = { __class: v.constructor ? v.constructor.name : null };

	if ( v.isObject3D ) { // slab-backed in 3rs: read through the public interface

		o.type = v.type; o.name = v.name; o.visible = v.visible; o.userData = snap( v.userData, depth + 1 );
		o.matrix = Float64Array.from( v.matrix.elements );
		o.position = [ v.position.x, v.position.y, v.position.z ];
		if ( v.materialLibraries !== undefined ) o.materialLibraries = snap( v.materialLibraries, depth + 1 );
		if ( v.geometry !== undefined ) o.geometry = snap( v.geometry, depth + 1 );
		if ( v.material !== undefined ) o.material = snap( v.material, depth + 1 );
		o.children = v.children.map( x => snap( x, depth + 1 ) );
		return o;

	}

	for ( const k of Object.keys( v ) ) {

		if ( k === 'uuid' || k === 'parent' ) continue;
		o[ k ] = snap( v[ k ], depth + 1 );

	}

	return o;

}

// returns null when equal, else a path describing the first difference
export function differ( a, b, path = '' ) {

	if ( ArrayBuffer.isView( a ) || ArrayBuffer.isView( b ) ) {

		if ( ! ArrayBuffer.isView( a ) || ! ArrayBuffer.isView( b ) ) return path + ': typed array vs not';
		if ( a.constructor !== b.constructor ) return `${path}: ${a.constructor.name} vs ${b.constructor.name}`;
		if ( a.length !== b.length ) return `${path}: length ${a.length} vs ${b.length}`;
		const x = new Uint8Array( a.buffer, a.byteOffset, a.byteLength ), y = new Uint8Array( b.buffer, b.byteOffset, b.byteLength );
		for ( let i = 0; i < x.length; i ++ ) if ( x[ i ] !== y[ i ] ) {

			const e = Math.floor( i / a.BYTES_PER_ELEMENT );
			const hex = u => Array.from( u.subarray( e * a.BYTES_PER_ELEMENT, ( e + 1 ) * a.BYTES_PER_ELEMENT ) ).reverse().map( v => v.toString( 16 ).padStart( 2, '0' ) ).join( '' );
			return `${path}[${e}]: ${a[ e ]} (${hex( x )}) vs ${b[ e ]} (${hex( y )})`;

		}

		return null;

	}

	if ( a === null || b === null || typeof a !== 'object' || typeof b !== 'object' ) {

		return Object.is( a, b ) ? null : `${path}: ${String( a )} vs ${String( b )}`;

	}

	if ( Array.isArray( a ) !== Array.isArray( b ) ) return path + ': array vs object';
	const ka = Object.keys( a ), kb = Object.keys( b );
	if ( ka.length !== kb.length || ka.some( ( k, i ) => k !== kb[ i ] ) ) return `${path}: keys [${ka}] vs [${kb}]`;

	for ( const k of ka ) {

		const d = differ( a[ k ], b[ k ], path + '.' + k );
		if ( d !== null ) return d;

	}

	return null;

}

// parses with whatever path is live; returns the result tree, the class of a thrown error, console output
export function capture( parse, data ) {

	const logs = [];
	const saved = {};

	for ( const m of [ 'log', 'warn', 'error', 'info' ] ) {

		saved[ m ] = console[ m ];
		console[ m ] = ( ...args ) => logs.push( m + ': ' + args.map( x => x !== null && typeof x === 'object' ? '[' + ( x.constructor ? x.constructor.name : 'object' ) + ']' : String( x ) ).join( ' ' ) );

	}

	const out = { result: null, error: null, logs };

	try {

		out.result = snap( parse( data ) );

	} catch ( e ) {

		out.error = e.name; // messages of engine-thrown RangeErrors name sizes; the class is what callers see

	} finally {

		for ( const m in saved ) console[ m ] = saved[ m ];

	}

	return out;

}

