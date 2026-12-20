// node micro-benchmark of the cull organ without a renderer: cullProject() against a real
// WebGLRenderList with WebGLObjects stubbed. min over frames, for tuning (not the reported numbers).
//   node 3rs/bench/cull/micro.mjs
globalThis.__3RS = { prof: true };
const T = await import( '../../../src/Three.js' );
const { WebGLRenderList } = await import( '../../../src/renderers/webgl/WebGLRenderLists.js' );
const { cullProject, cullStats } = await import( '../../../src/wasm/cull.js' );
const S = await import( './scenes.js' );

const objects = { update( o ) { return o.geometry; } };
const state = { pushLight() {}, pushShadow() {} };
const frustum = new T.Frustum(), psm = new T.Matrix4();

for ( const cfg of [ { n: 50000, inside: 1 }, { n: 50000, inside: 0.1 }, { n: 10000, inside: 0.5 }, { n: 1000, inside: 0.5 }, { n: 50000, inside: 1, unique: true } ] ) {

	const { scene, camera } = S.speedScene( T, cfg );
	scene.traverse( o => { if ( o.geometry ) o.geometry.computeBoundingSphere(); } );
	scene.updateMatrixWorld(); camera.updateMatrixWorld();
	psm.multiplyMatrices( camera.projectionMatrix, camera.matrixWorldInverse );
	frustum.setFromProjectionMatrix( psm );
	const list = new WebGLRenderList();
	const best = { total: 1e9, msSync: 1e9, msKernel: 1e9, msJS: 1e9, msArrange: 1e9 };
	let r;

	for ( let f = 0; f < 300; f ++ ) {

		const b = { ...cullStats };
		list.init();
		const t = performance.now();
		r = cullProject( scene, camera, true, false, list, state, objects, frustum, psm, undefined, 0 ); // frame, render depth
		list.finish();
		best.total = Math.min( best.total, performance.now() - t );
		for ( const k of [ 'msSync', 'msKernel', 'msJS', 'msArrange' ] ) best[ k ] = Math.min( best[ k ], cullStats[ k ] - b[ k ] );

	}

	console.log( JSON.stringify( cfg ), 'ret', r, 'items', list.opaque.length + list.transparent.length, Object.entries( best ).map( ( [ k, v ] ) => k + ' ' + v.toFixed( 3 ) ).join( '  ' ) );

}

// order rebuild: what one add()/remove() anywhere costs the next render
{

	const { scene, camera } = S.speedScene( T, { n: 50000, inside: 0.5 } );
	scene.traverse( o => { if ( o.geometry ) o.geometry.computeBoundingSphere(); } );
	scene.updateMatrixWorld(); camera.updateMatrixWorld();
	psm.multiplyMatrices( camera.projectionMatrix, camera.matrixWorldInverse );
	frustum.setFromProjectionMatrix( psm );
	const list = new WebGLRenderList(), spare = new T.Object3D();
	let best = 1e9;

	for ( let f = 0; f < 100; f ++ ) {

		scene.add( spare ); scene.remove( spare );
		list.init();
		const t = performance.now();
		cullProject( scene, camera, true, false, list, state, objects, frustum, psm, undefined, 0 );
		best = Math.min( best, performance.now() - t );

	}

	console.log( 'n=50000 inside=0.5 with the order rebuilt every frame: total', best.toFixed( 3 ), 'stock', cullStats.stock, cullStats.msDerive !== undefined ? 'derive+collect per frame ' + ( cullStats.msPre / cullStats.calls ).toFixed( 3 ) + ' derive ' + ( cullStats.msDerive / cullStats.calls ).toFixed( 3 ) : '' );

}
