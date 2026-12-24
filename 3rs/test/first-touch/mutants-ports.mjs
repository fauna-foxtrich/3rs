// Mutants of the port organs ( shapes, clips, picking, data ), for programs with --ports: node mutants.mjs --ports
// [ organ, what is broken, file, from, to ]. A file the tree does not have is left out.
const G = 'src/wasm/geom.js', H = 'src/wasm/shape.js', L = 'src/wasm/solids.js', C = 'src/wasm/clips.js';

export const PORT_MUTANTS = [
	[ 'solids', 'an accessor of the position patched before EdgesGeometry / WireframeGeometry', L, ' && a.getX === S.getX && a.getY === S.getY && a.getZ === S.getZ', '' ],
	[ 'solids', 'positions of another type read as Float32', L, 'a.normalized === false && a.array.constructor === Float32Array &&', 'a.normalized === false &&' ],
	[ 'solids', 'the workspace of the edges not cleared', L, 'U32.fill( 0, ( x + names ) >>> 2, ( x + entries ) >>> 2 );', '' ],
	[ 'solids', 'an index past the end', L, 'if ( edges < 0 ) { give(); return declined(); }', 'if ( edges < 0 ) edges = 0;' ],
	[ 'geom', 'an accessor of an attribute patched', G, 'BAp !== null && a.getX === BAp.getX && a.getY === BAp.getY && a.getZ === BAp.getZ &&', 'BAp !== null &&' ],
	[ 'geom', 'an attribute given another type', G, 'a.array.constructor === Float32Array && a.itemSize >= minItemSize', 'a.itemSize >= minItemSize' ],
	[ 'geom', 'an interleaved attribute taken for a plain one', G, 'return a !== undefined && a !== null && a.isBufferAttribute === true && a.normalized === false &&', 'return a !== undefined && a !== null &&' ],
	[ 'shape', 'getPointAt or getLengths replaced after a first use', H, 'return ( curve.getPointAt === C_getPointAt && curve.getUtoTmapping === C_getUtoTmapping && curve.getLengths === C_getLengths ) ? 2 : 0;', 'return 2;' ],
	[ 'shape', 'the arc lengths of a path that is stale', H, 't.length !== c.arcLengthDivisions + 1 || c.needsUpdate ) return null;', 'false ) return null;' ],
	[ 'shape', 'the tension of a spline changed after its first use', H, 'S[ sn + 2 ] = uniform ? tension : 0;', 'S[ sn + 2 ] = uniform ? 0.5 : 0;' ],
	[ 'shape', 'a spline closed after its first use', H, 'const closed = curve.closed ? true : false;\n\t\t\tconst stored', 'const closed = false;\n\t\t\tconst stored' ],
	[ 'clips', 'an array of values that is not as long as the times say', C, '|| nv !== n * stride || Number.isInteger( stride ) === false ) { declined(); return 0; }', ') { declined(); return 0; }' ],
	[ 'clips', 'smooth tracks optimized as linear ones', C, 'n, stride, smooth ? 1 : 0 )', 'n, stride, 0 )' ],
	[ 'clips', 'a shift past the last key of an interpolant that is playing', C, 'a.set( MEM_F32.subarray( p >>> 2, ( p >>> 2 ) + n ) );', 'if ( op === 1 ) a.set( MEM_F32.subarray( p >>> 2, ( p >>> 2 ) + n ) );' ],
	[ 'clips', 'weights of whole numbers divided as floats', C, 'max === 255 ? MEM_U8 : MEM_U16', 'max === 255 ? MEM_U8 : MEM_U8' ],
	[ 'clips', 'a bone\'s world matrix the user holds is left behind by pose', C, 'if ( ( held & HANDED_WORLD ) !== 0 ) { copyOut(', 'if ( false ) { copyOut(' ],
	[ 'clips', 'a bone\'s matrix the user holds is left behind by pose', C, 'if ( ( held & HANDED_LOCAL ) !== 0 ) copyOut( b[ kMatrix ]', 'if ( false ) copyOut( b[ kMatrix ]' ],
	[ 'clips', 'the angles after a pose', C, 'eulerStale( b.rotation );', '' ],
	[ 'clips', 'a parent outside the skeleton whose matrix the user holds', C, 'ok = ( isHandedOut( parent ) & HANDED_WORLD ) === 0 || bones.includes( parent );', 'ok = true;' ],
	[ 'clips', 'a bone driven from JS posed by the kernel', C, 'if ( b[ kForeign ] !== false ) return false;', '' ]
];
