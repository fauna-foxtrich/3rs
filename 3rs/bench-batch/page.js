// An ordinary app: N meshes, each its own Mesh, on one tree of three. See run.mjs for the scenes and what is measured.
const raf = () => new Promise( r => requestAnimationFrame( r ) );
window.setup = async ( { tree, off, N, geos = 1, own = false, move = '', frames, few, shadow = false, lights = 0, read = false } ) => {

	( globalThis.__3RS ??= {} ).off = off; if ( few ) __3RS.batchFew = few;
	const T = await import( tree + 'src/Three.WebGPU.js' );
	const canvas = document.body.appendChild( document.createElement( 'canvas' ) ), R = new T.WebGPURenderer( { canvas, antialias: false } );
	R.setPixelRatio( 1 ); R.setSize( 1280, 720, false ); const errors = []; R.onError = e => errors.push( String( e.message ).slice( 0, 300 ) ); await R.init();
	if ( ! R.backend.isWebGPUBackend ) throw Error( 'no WebGPU' );
	let seed = 12345; const rnd = () => ( seed = ( seed * 1664525 + 1013904223 ) >>> 0 ) / 4294967296;
	const S = new T.Scene(), side = Math.ceil( Math.sqrt( N ) ), meshes = []; S.background = new T.Color( 0x202428 );
	S.add( new T.AmbientLight( 0xffffff, 0.4 ) ); const d = new T.DirectionalLight( 0xffffff, 2 ); d.position.set( side * .3, side * .4, side * 1.5 ); S.add( d );
	if ( shadow ) { R.shadowMap.enabled = true; d.castShadow = true; d.shadow.mapSize.set( 2048, 2048 ); const c = d.shadow.camera; c.left = c.bottom = - side * 1.2; c.right = c.top = side * 1.2; c.near = 1; c.far = side * 5; }
	const G = Array.from( { length: geos }, ( _, i ) => i === 0 ? new T.BoxGeometry( 1, 1, 1 ) : i % 2 ? new T.CylinderGeometry( .3 + i % 5 * .05, .5, 1, 6 + i % 7 ) : new T.BoxGeometry( .6 + i % 9 * .05, 1, .5 + i % 7 * .07 ) );
	const material = () => new T.MeshStandardMaterial( { color: new T.Color( rnd(), rnd(), rnd() ), roughness: 0.6, metalness: 0.1 } ), shared = material();
	for ( let i = 0; i < N; i ++ ) {

		const m = new T.Mesh( G[ i % geos ], own ? material() : shared );
		m.position.set( ( i % side - ( side - 1 ) / 2 ) * 2, ( Math.floor( i / side ) - ( side - 1 ) / 2 ) * 2, 0 ); m.rotation.set( rnd(), rnd(), rnd() ); m.castShadow = m.receiveShadow = shadow; meshes.push( m ); S.add( m );

	}
	const lamps = []; for ( let i = 0; i < lights; i ++ ) { const p = new T.PointLight( new T.Color().setHSL( rnd(), 1, .6 ), 60, 24 ); p.position.set( ( rnd() - .5 ) * side * 2, ( rnd() - .5 ) * side * 2, 4 ); p.at = p.position.x; lamps.push( p ); S.add( p ); }
	const cam = new T.PerspectiveCamera( 50, 16 / 9, 1, 20000 ); cam.position.set( 0, 0, ( side + 2 ) / Math.tan( Math.PI * 25 / 180 ) * 1.05 ); cam.lookAt( 0, 0, 0 );
	const app = f => {

		if ( move.includes( 'm' ) ) for ( let i = 0; i < N; i ++ ) { const m = meshes[ i ]; m.position.z = Math.sin( f * .05 + i ) * 2; m.rotation.x += .01; }
		if ( move.includes( 'l' ) ) for ( let i = 0; i < lights; i ++ ) lamps[ i ].position.x = lamps[ i ].at + 6 * Math.sin( f * .03 + i );
		if ( move.includes( 'c' ) ) for ( let i = 0; i < N; i ++ ) meshes[ i ].material.color.r = .5 + .5 * Math.sin( f * .05 + i );

	};
	const q = R.backend.device.queue, mean = v => v.reduce( ( x, y ) => x + y, 0 ) / v.length; let f = 0;
	window.go = async () => {

		if ( read ) { R.render( S, cam ); window.held = meshes.map( m => m.matrixWorld ); } // as applications do: the matrices are in its hands from here
		for ( let i = 0; i < 60; i ++ ) { await raf(); app( f ++ ); R.render( S, cam ); if ( i % 4 === 3 ) await q.onSubmittedWorkDone(); }
		const done = [], js = [], apps = [];
		await new Promise( end => { let i = 0; const g = () => { if ( i ++ >= frames ) return end(); const x = performance.now(); app( f ++ ); const y = performance.now(); R.render( S, cam ); const e = performance.now(); js.push( e - x ); apps.push( y - x ); q.onSubmittedWorkDone().then( () => done.push( performance.now() ) ); requestAnimationFrame( g ); }; requestAnimationFrame( g ); } );
		await q.onSubmittedWorkDone(); const k = done.length >> 2;
		const rt = new T.RenderTarget( 1280, 720 ); R.setRenderTarget( rt ); if ( move.includes( 'm' ) ) for ( const m of meshes ) m.rotation.x = .5;
		// five frames: the pipelines for a render target are new, and so is the one of batches, and then the list's plan. The last one is compared, and it has moved
		for ( f = 996; f <= 1000; f ++ ) { app( f ); R.render( S, cam ); await q.onSubmittedWorkDone(); await new Promise( r => setTimeout( r, 100 ) ); }
		const px = await R.readRenderTargetPixelsAsync( rt, 0, 0, 1280, 720 ); let b = ''; for ( let i = 0; i < px.length; i += 8192 ) b += String.fromCharCode( ...px.subarray( i, i + 8192 ) );
		const s = tree.includes( 'new' ) ? ( await import( tree + 'src/renderers/webgpu/utils/WebGPUBatcher.js' ) ).batchStats : null;
		const pl = tree.includes( 'new' ) ? ( await import( tree + 'src/wasm/batch.js' ) ).planStats : null, plans = pl && { ...pl };
		return { frame: ( done.at( - 1 ) - done[ k ] ) / ( done.length - 1 - k ), js: mean( js ), app: mean( apps ), draws: R.info.render.drawCalls, batches: s && { ...s }, plans, lit: tree.includes( 'new' ) ? { ...__3RS.lightStats } : null, bundles: tree.includes( 'new' ) ? await import( tree + 'src/wasm/bundles.js' ).then( m => ( { ...m.bundleCoverage, changed: m.bundleChanged, shy: m.bundleShy, why: m.bundleWhy } ) ) : null, errors: errors.slice( 0, 2 ), px: btoa( b ) };

	};
	const l = R.backend.device.limits; return Object.fromEntries( [ 'maxStorageBuffersPerShaderStage', 'maxStorageBuffersInVertexStage', 'maxStorageBuffersInFragmentStage', 'maxStorageBufferBindingSize', 'maxBufferSize', 'minUniformBufferOffsetAlignment', 'minStorageBufferOffsetAlignment', 'maxInterStageShaderVariables', 'maxBindGroups' ].map( k => [ k, l[ k ] ] ) );

};
window.ready = true;
