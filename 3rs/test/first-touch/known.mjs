const hook = ( op, ...points ) => ( op.op === 'hook' || op.op === 'classhook' ) && points.includes( op.point ) || ( op.sub && points.some( p => op.sub.includes( p ) ) && ( op.sub = undefined, false ) );
export const KNOWN = [
	{ name: 'intersectsFrustum', avoid: op => hook( op, 'intersectsFrustum' ) },
	{ name: 'LOD.update', avoid: op => op.op === 'hook' && op.point === 'update' && /^o\d+$/.test( op.on ) }
];
