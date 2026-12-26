// 3rs: three's own attribute accessors, as they were when the classes loaded. The organs read an attribute's array
// directly; that is what stock reads only while nobody has given the attribute, its class or a subclass another getX.
// Each class hands its methods over on its first construction (no import cycle, and a bundle without the class does
// not get it from here); until then there is no such attribute, and the test says no.
export const own = { plain: null, interleaved: null, geometry: null, mesh: null, skin: null }; // mesh, skin: getVertexPosition and what it calls

/**
 * A class's own methods as they are now, by name (`only`: those that match). Called where the class is defined, before user
 * code can patch it.
 */
export function methods( C, only = /./ ) {

	const p = C.prototype, m = {};
	for ( const k of Object.getOwnPropertyNames( p ) ) if ( k !== 'constructor' && only.test( k ) && Object.getOwnPropertyDescriptor( p, k ).value !== undefined ) m[ k ] = p[ k ];
	return m;

}

/** Does `o` still have all the methods of `kit`? null, before the first construction of the class: there is no such object. */
export function same( o, kit ) {

	for ( const k in kit ) if ( o[ k ] !== kit[ k ] ) return false;
	return kit !== null;

}

/** The methods of an attribute that decide what is read and written. */
export const ACCESS = /*@__PURE__*/ ( () => /^(get|set|_)/ )();

/** Whether a box fills itself from an attribute by three's own code. `min` and `max` are its corners' methods. */
export function stockBox( box, min, max ) {

	const b = own.geometry.box;
	return box.makeEmpty === b.makeEmpty && box.expandByPoint === b.expandByPoint && box.min.min === min && box.max.max === max;

}

/** Whether getX, getY, getZ and getW of a BufferAttribute or InterleavedBufferAttribute are three's own. */
export function stockReads( a ) {

	const p = a.isInterleavedBufferAttribute === true ? own.interleaved : own.plain;
	return p !== null && a.getX === p.getX && a.getY === p.getY && a.getZ === p.getZ && a.getW === p.getW;

}

export function isValue( o, name ) {

	const d = Object.getOwnPropertyDescriptor( o, name );
	return d !== undefined && 'value' in d;

}

// Nothing of the user's runs when three's own raycast() goes through ... this mesh's vertices,
export const quietMesh = ( o, m = own.mesh ) => o.getVertexAttribute === m.getVertexAttribute && o.getVertexPosition === m.getVertexPosition && o._computeIntersections === m._computeIntersections;

// ... reads this material (or these),
export function quietMaterial( m ) {

	if ( ! m || typeof m !== 'object' ) return false;
	return Array.isArray( m ) ? m.every( x => ! x || isValue( x, 'side' ) ) : isValue( m, 'side' );

}

// ... and this geometry's attributes.
export function quietGeometry( g ) {

	const a = g.attributes, reads = x => ! x || stockReads( x );
	return reads( g.index ) && reads( a.position ) && reads( a.uv ) && reads( a.uv1 ) && reads( a.normal ) && isValue( g, 'drawRange' ) && isValue( g, 'boundingBox' );

}
