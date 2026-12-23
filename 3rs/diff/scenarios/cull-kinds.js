// The kinds the cull organ decides from records of their own (src/wasm/cullkinds.js: Sprites, SkinnedMesh /
// InstancedMesh / BatchedMesh and anything with a bounding sphere of its own, material arrays), mixed with the rest,
// against stock: every field of every render item in list order, the draws, the calls user code gets (sort functions
// with their arguments, overridden methods), the spheres, poses and LOD levels left behind. The scenes and the
// comparison are 3rs/bench/cull/scenes-kinds.js and kinds-page.js; here both sides run in one page (3rs/diff).
export const name = 'cull-kinds';

// the harness counts and compares numbers: words ('NaN', 'null', a log entry) become a hash
function numbers( list ) {

	const out = [];

	for ( const v of list ) for ( const t of String( Number( v ) ) === 'NaN' ? v.split( ' ' ) : [ v ] ) {

		let n = Number( t );
		if ( n !== n ) { n = 7; for ( let i = 0; i < t.length; i ++ ) n = Math.imul( n, 31 ) + t.charCodeAt( i ) | 0; }
		out.push( n );

	}

	return out;

}

export async function run( { THREE: T, record, seed, side } ) {

	const S = await import( '../../bench/cull/scenes.js' );
	const { kindsConfigs } = await import( '../../bench/cull/scenes-kinds.js' );
	const { runKinds } = await import( '../../bench/cull/kinds-page.js' );
	const cull = await import( '../../../src/wasm/cull.js' );

	const canvas = document.createElement( 'canvas' );
	canvas.width = canvas.height = 256;
	const renderer = S.makeRenderer( T, canvas );
	new T.Sprite(); // the geometry all Sprites share is older than the run's ids
	const base = [ new T.Object3D().id, new T.BufferGeometry().id, new T.Material().id ];
	const before = { ...cull.cullStats };

	for ( const cfg of kindsConfigs( ( seed >>> 0 ) % 100000, 1 ) ) {

		const label = JSON.stringify( cfg );
		runKinds( T, renderer, cfg, base ).forEach( ( frame, f ) => { for ( const k in frame ) record( `${ label } frame ${ f } ${ k }`, numbers( frame[ k ] ) ); } );

	}

	renderer.dispose();
	renderer.forceContextLoss();

	// a run that silently took the stock path would compare stock with stock
	const off = globalThis.__3RS && globalThis.__3RS.off, s = cull.cullStats;

	if ( side === 'B' && ( off === undefined || off === false || ( Array.isArray( off ) && off.length === 0 ) ) &&
		( s.kinds - before.kinds < 1000 || s.kernelSorts - before.kernelSorts < 10 || s.fullSorts - before.fullSorts < 3 ) ) throw new Error( 'cull-kinds: the kernel was not exercised: ' + JSON.stringify( s ) );

}
