// Node module-resolution hook: the bare specifier "three" resolves to the tree under test (src/Three.js),
// so 3rs/oracle's op registry, written against the npm package, replays against the working tree instead.
let entry = null;
export function initialize( data ) { entry = data.entry; }
export function resolve( specifier, context, next ) {

	if ( specifier === 'three' ) return { url: entry, shortCircuit: true };
	return next( specifier, context );

}
