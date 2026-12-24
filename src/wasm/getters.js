// 3rs: three's own attribute accessors, as they were when the classes loaded. The organs read an attribute's array
// directly; that is what stock reads only while nobody has given the attribute, its class or a subclass another getX.
// Each class hands its methods over on its first construction (no import cycle, and a bundle without the class does
// not get it from here); until then there is no such attribute, and the test says no.
export const own = { plain: null, interleaved: null };

/** Whether getX, getY and getZ of a BufferAttribute or InterleavedBufferAttribute are three's own. */
export function stockReads( a ) {

	const p = a.isInterleavedBufferAttribute === true ? own.interleaved : own.plain;
	return p !== null && a.getX === p.getX && a.getY === p.getY && a.getZ === p.getZ;

}
