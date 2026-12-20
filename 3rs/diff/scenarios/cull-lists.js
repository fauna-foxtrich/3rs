// The cull organ against stock: for seeded scenes (3rs/bench/cull/scenes.js: every feature projectObject and
// the render-list sort look at), what reaches the draw stage and in which order, frame after frame with
// mutations in between. Recorded per frame: ( object, geometry, material, group index ) of every draw in order,
// the lights visited, and the visible flags LOD.update leaves behind. Ids are recorded relative to the first
// id of the run, since both sides live in one page and share three's id counters.
//
// Run under 3rs/diff/run.mjs with --entry=/src/Three.js (the scenario needs WebGLRenderer), or through the gate
// (3rs/diff/cull.scenario.mjs). On the Rust side it also checks that the kernel really did the work.
export const name = 'cull-lists';

function configs( base ) {

	const out = [];
	let seed = base;
	const n = 1200;

	out.push( { n, frames: 5 } );
	out.push( { n, frames: 5, transmission: true } );
	out.push( { n, frames: 4, sort: false } );
	out.push( { n, frames: 4, ortho: true, reversed: true, transmission: true } );
	out.push( { n, frames: 4, custom: true, transmission: true } );
	out.push( { n, frames: 4, extent: 400 } );
	out.push( { n, frames: 4, extent: 15 } );
	out.push( { n, frames: 5, pure: true, transmission: true } );
	out.push( { n, frames: 4, pure: true, reversed: true, extent: 20 } );
	out.push( { n, frames: 4, pure: true, sort: false } );
	out.push( { n, frames: 5, pure: true, calm: true, transmission: true } );
	out.push( { n, frames: 5, pure: true, calm: true, reversed: true, ortho: true } );
	out.push( { n, frames: 4, flat: true, extent: 25, transmission: true } );
	out.push( { n, frames: 4, flat: true, extent: 25, pure: true, calm: true, transmission: true } );
	out.push( { n: 12000, frames: 3, flat: true, extent: 25, pure: true, calm: true, transmission: true } );
	out.push( { n: 800, frames: 4, edge: true } );
	out.push( { n: 800, frames: 4, edge: true, ortho: true } );
	out.push( { n: 50, frames: 4, edge: true, pure: true } );
	out.push( { n: 800, frames: 4, nan: true, transmission: true } );
	for ( const odd of [ 'layers', 'field', 'order', 'children', 'getter', 'hand', 'stockborn' ] ) out.push( { n: 600, frames: 5, odd, pure: odd === 'hand', transmission: true } );
	out.push( { n: 600, frames: 6, odd: 'hand', noauto: true, pure: true, transmission: true } );

	for ( const c of out ) c.seed = seed ++;
	return out;

}

export async function run( { THREE: T, record, seed, side } ) {

	const S = await import( '../../bench/cull/scenes.js' );
	const cull = await import( '../../../src/wasm/cull.js' );

	const canvas = document.createElement( 'canvas' );
	canvas.width = canvas.height = 256;
	const renderer = S.makeRenderer( T, canvas );

	// first ids of this run. Whatever three shares between renderers and scenes (the one geometry of all
	// Sprites, made with the first Sprite) is older than that on the second side: recorded as - 1 on both.
	new T.Sprite();
	const o0 = new T.Object3D().id, g0 = new T.BufferGeometry().id, m0 = new T.Material().id;
	const rel = ( id, base ) => id < base ? - 1 : id - base;
	let list = [];
	renderer.renderBufferDirect = function ( camera, scene, geometry, material, object, group ) { // nothing is drawn

		list.push( rel( object.id, o0 ), rel( geometry.id, g0 ), rel( material.id, m0 ), group ? geometry.groups.indexOf( group ) : - 1 );

	};

	const before = { ...cull.cullStats };

	for ( const cfg of configs( ( seed >>> 0 ) % 100000 ) ) {

		renderer.sortObjects = cfg.sort !== false;
		renderer.setOpaqueSort( cfg.custom ? ( a, b ) => ( ( b.id - o0 ) % 7 ) - ( ( a.id - o0 ) % 7 ) || a.z - b.z : null );
		renderer.setTransparentSort( cfg.custom ? ( a, b ) => a.renderOrder - b.renderOrder || b.id - a.id : null );

		const sc = S.diffScene( T, cfg );
		const label = JSON.stringify( cfg );

		for ( let f = 0; f < cfg.frames; f ++ ) {

			list = []; sc.log.length = 0;
			renderer.render( sc.scene, sc.camera );
			record( label + ' frame ' + f + ' draws', list );
			record( label + ' frame ' + f + ' lights', sc.log.map( id => rel( id, o0 ) ) );
			const lod = [];
			for ( const l of sc.lods ) for ( const c of l.children ) lod.push( c.visible ? 1 : 0 );
			record( label + ' frame ' + f + ' lod', lod );
			sc.mutate( f );

		}

	}

	renderer.dispose();
	renderer.forceContextLoss();

	// a run that silently took the stock path everywhere would compare stock with stock
	const off = globalThis.__3RS && globalThis.__3RS.off;

	if ( side === 'B' && ( off === undefined || off === false || ( Array.isArray( off ) && off.length === 0 ) ) ) {

		const s = cull.cullStats;
		if ( s.crossings - before.crossings < 60 || s.kernelSorts - before.kernelSorts < 10 || s.stale - before.stale < 1 ) throw new Error( 'cull-lists: the kernel was not exercised: ' + JSON.stringify( s ) );

	}

}
