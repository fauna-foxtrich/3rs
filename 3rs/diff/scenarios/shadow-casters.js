// The shadow organ against stock: for seeded shadowed scenes (3rs/bench/shadow/scenes.js: everything
// WebGLShadowMap's walk looks at), what reaches the draw stage and in which order, in the shadow pass and in
// the main pass, frame after frame with mutations in between. Recorded per frame: ( object, geometry,
// material, group index, material.side ) and the translation of the object's modelViewMatrix for every draw
// in order (in the shadow pass that is the matrix against the shadow camera), and what the scenes'
// onBeforeShadow / onAfterShadow hooks logged. Ids are relative to the first id of the run, since both sides
// live in one page and share three's id counters.
//
// Run under 3rs/diff/run.mjs with --entry=/src/Three.js, or through the gate (3rs/diff/shadow.scenario.mjs).
// On the Rust side it also checks that the kernel really did the work.
export const name = 'shadow-casters';

function configs( base ) {

	const L = { d: [ 'dir' ], s: [ 'spot' ], p: [ 'point' ], ds: [ 'dir', 'spot' ], dsp: [ 'dir', 'spot', 'point' ], dspd: [ 'dir', 'spot', 'point', 'dir' ], ddd: [ 'dir', 'dir', 'dir' ] };
	const out = [];
	const add = ( n, lights, type, frames, extra ) => out.push( { n, lights: L[ lights ], type, frames, lod: true, mapSize: 64, ...extra } );

	for ( const type of [ 'pcf', 'basic', 'vsm' ] ) for ( const l of [ 'd', 's', 'p', 'dspd' ] ) add( 500, l, type, 4 );
	add( 500, 'dsp', 'pcf', 5, { hooks: 0.01 } );
	add( 500, 'ds', 'vsm', 5, { hooks: 0.3 } );
	add( 500, 'ddd', 'pcf', 5, { csm: true } );
	add( 500, 'dsp', 'pcf', 7, { manual: true } );
	add( 500, 'dsp', 'pcf', 6, { mapAuto: true } );
	add( 500, 'ds', 'pcf', 6, { typeFlip: true } );
	add( 500, 'dsp', 'pcf', 4, { odd: true } );
	add( 500, 'dsp', 'pcf', 5, { hand: true } );
	add( 500, 'ds', 'vsm', 5, { hand: true, hooks: 0.01 } );
	add( 20, 'dsp', 'vsm', 5, { hooks: 0.1 } );
	add( 6000, 'dsp', 'pcf', 3 );

	let seed = base;
	for ( const c of out ) c.seed = seed ++;
	return out;

}

export async function run( { THREE: T, record, seed, side } ) {

	const S = await import( '../../bench/shadow/scenes.js' );
	const shadow = await import( '../../../src/wasm/shadow.js' );
	const before = { ...shadow.shadowStats };

	for ( const cfg of configs( ( seed >>> 0 ) % 100000 ) ) {

		// first ids of this configuration; the one geometry all Sprites share is older on the second side: - 1 on both
		new T.Sprite();
		const o0 = new T.Object3D().id, g0 = new T.BufferGeometry().id, m0 = new T.Material().id;
		const rel = ( id, base ) => id < base ? - 1 : id - base;

		const canvas = document.createElement( 'canvas' );
		canvas.width = canvas.height = 128;
		const renderer = new T.WebGLRenderer( { canvas, antialias: false } );
		let list = [], mv = [];

		renderer.renderBufferDirect = function ( camera, scene, geometry, material, object, group ) { // nothing is drawn

			list.push( rel( object.id, o0 ), rel( geometry.id, g0 ), rel( material.id, m0 ), group ? geometry.groups.indexOf( group ) : - 1, material.side );
			const e = object.modelViewMatrix.elements;
			mv.push( e[ 12 ], e[ 13 ], e[ 14 ] );

		};
		renderer.renderBufferDirect.__3rsObserver = true; // it changes nothing: the kernel's list of casters is what is tested here (src/wasm/shadow.js)

		const sc = S.diffScene( T, renderer, { ...cfg, idBase: m0 } );
		const label = JSON.stringify( cfg );

		for ( let f = 0; f < cfg.frames; f ++ ) {

			list = []; mv = []; sc.log.length = 0;
			if ( f > 0 ) sc.mutate();
			renderer.render( sc.scene, sc.camera );
			record( label + ' frame ' + f + ' draws', list );
			record( label + ' frame ' + f + ' modelView', mv );
			record( label + ' frame ' + f + ' hooks', sc.log.map( x => typeof x === 'string' ? ( x === 'b' ? - 1 : - 2 ) : x ) );

		}

		renderer.dispose();
		renderer.forceContextLoss();

	}

	// a run that silently took the stock path everywhere would compare stock with stock
	const off = globalThis.__3RS && globalThis.__3RS.off;

	if ( side === 'B' && ( off === undefined || off === false || ( Array.isArray( off ) && off.length === 0 ) ) ) {

		const s = shadow.shadowStats;
		if ( s.crossings - before.crossings < 150 || s.resumes - before.resumes < 5 || s.casters - before.casters < 10000 ) throw new Error( 'shadow-casters: the kernel was not exercised: ' + JSON.stringify( s ) );

	}

}
