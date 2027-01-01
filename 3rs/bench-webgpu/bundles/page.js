// A frame of N boxes under one list: which of them change between two frames is the question. See run.mjs.
const raf = () => new Promise( r => requestAnimationFrame( r ) );

// kind: shared (one material), own (a material each), mixed (8 shapes, 12 materials), late (a material each, whose own texture comes at the 20th frame); move: still, cam, turn, some (1%), all; where there is nothing to win: paint (every material another color), shuffle (every object elsewhere in the order), calls (a callback each)
window.setup = async ( { tree, kind, move, N, off, sort, shadow } ) => {

	if ( tree !== 'stock' ) globalThis.__3RS = { ...globalThis.__3RS, off };
	const base = '/@t/' + tree + '/', T = await import( base + 'src/Three.WebGPU.js' );
	const bundles = tree === 'stock' ? null : ( await import( base + 'src/wasm/bundles.js' ).catch( () => ( {} ) ) ).bundleCoverage ?? null;
	const canvas = document.body.appendChild( document.createElement( 'canvas' ) );
	const R = new T.WebGPURenderer( { canvas, antialias: false } ); R.setPixelRatio( 1 ); R.setSize( 1280, 720, false );
	const errors = []; R.onError = e => errors.push( String( e.message ) ); await R.init();
	if ( ! R.backend.isWebGPUBackend ) throw Error( 'no WebGPU' );
	let seed = 12345; const rnd = () => ( seed = ( seed * 1664525 + 1013904223 ) >>> 0 ) / 4294967296;
	const S = new T.Scene(), side = Math.ceil( Math.sqrt( N ) ), meshes = []; S.background = new T.Color( 0x202428 );
	S.add( new T.AmbientLight( 0xffffff, 0.4 ) ); const d = new T.DirectionalLight( 0xffffff, 2 ); d.position.set( side * .3, side * .4, side * 1.5 ); S.add( d );
	const box = new T.BoxGeometry( 1, 1, 1 ), one = new T.MeshStandardMaterial( { color: 0x88aacc, roughness: 0.6, metalness: 0.1 } );
	const shapes = [ box, new T.SphereGeometry( .6, 12, 8 ), new T.ConeGeometry( .6, 1, 12 ), new T.CylinderGeometry( .4, .4, 1, 12 ), new T.TorusGeometry( .5, .2, 6, 12 ), new T.OctahedronGeometry( .7 ), new T.IcosahedronGeometry( .7 ), new T.BoxGeometry( .5, 1.4, .5 ) ];
	const few = Array.from( { length: 12 }, () => new T.MeshStandardMaterial( { color: new T.Color( rnd(), rnd(), rnd() ), roughness: rnd(), metalness: 0.1 } ) );

	for ( let i = 0; i < N; i ++ ) {

		const c = new T.Color( rnd(), rnd(), rnd() );
		const m = new T.Mesh( kind === 'mixed' ? shapes[ rnd() * 8 | 0 ] : box, kind === 'own' || kind === 'late' ? new T.MeshStandardMaterial( { color: c, roughness: 0.6, metalness: 0.1 } ) : kind === 'mixed' ? few[ rnd() * 12 | 0 ] : one );
		m.position.set( ( i % side - ( side - 1 ) / 2 ) * 2, ( Math.floor( i / side ) - ( side - 1 ) / 2 ) * 2, 0 ); m.rotation.set( rnd(), rnd(), rnd() );
		meshes.push( m ); S.add( m );

	}

	if ( sort ) R.setOpaqueSort( ( a, b ) => a.material.id - b.material.id || a.geometry.id - b.geometry.id || a.id - b.id ); // an app that sorts by kind: what reordering could bring at most
	if ( shadow ) { R.shadowMap.enabled = true; d.castShadow = true; const { camera: c } = d.shadow; c.left = c.bottom = - side * 1.2; c.right = c.top = side * 1.2; c.far = side * 4; for ( const m of meshes ) m.castShadow = m.receiveShadow = true; }
	const cam = new T.PerspectiveCamera( 50, 16 / 9, 1, 20000 ), far = ( side + 2 ) / Math.tan( Math.PI * 25 / 180 ) * 1.05; cam.position.set( 0, 0, far ); cam.lookAt( 0, 0, 0 );

	const picture = i => { const t = new T.DataTexture( new Uint8Array( 256 ).map( ( _, k ) => ( k * 7 + i * 13 ) | 128 ), 8, 8 ); t.needsUpdate = true; return t; };

	const app = f => {

		if ( kind === 'late' && f === 20 ) meshes.forEach( ( { material: m }, i ) => { m.map = picture( i ); m.needsUpdate = true; } );
		if ( move === 'cam' ) { const a = Math.sin( f * .01 ) * .6; cam.position.set( Math.sin( a ) * far, far * .1, Math.cos( a ) * far ); cam.lookAt( 0, 0, 0 ); }
		if ( move === 'turn' ) cam.rotation.y = Math.sin( f * .02 ) * .5; // some go out of view
		if ( move === 'some' ) for ( let i = f % 7; i < N; i += 100 ) { const m = meshes[ i ]; m.position.z = Math.sin( f * .05 + i ) * 2; m.rotation.x += .01; }
		if ( move === 'paint' ) for ( const m of meshes ) m.material.color.r = f % 100 / 100;
		if ( move === 'shuffle' ) for ( const m of meshes ) m.position.z = rnd() * 4;
		if ( move === 'all' ) for ( let i = 0; i < N; i ++ ) { const m = meshes[ i ]; m.position.z = Math.sin( f * .05 + i ) * 2; m.rotation.x += .01; }

	};

	if ( move === 'calls' ) for ( const m of meshes ) m.onBeforeRender = () => {};
	const q = R.backend.device.queue; let f = 0; const js = [], render = [], done = [], med = v => Float64Array.from( v ).sort()[ v.length >> 1 ];

	window.go = async frames => {

		for ( let i = 0; i < 60; i ++ ) { await raf(); app( f ++ ); R.render( S, cam ); if ( i % 4 === 3 ) await q.onSubmittedWorkDone(); }
		const was = bundles && { ...bundles };
		await new Promise( end => { let i = 0; const g = () => { if ( i ++ >= frames ) return end(); const x = performance.now(); app( f ++ ); const y = performance.now(); R.render( S, cam ); const z = performance.now(); js.push( z - x ); render.push( z - y ); q.onSubmittedWorkDone().then( () => done.push( performance.now() ) ); requestAnimationFrame( g ); }; requestAnimationFrame( g ); } );
		await q.onSubmittedWorkDone(); const k = done.length >> 2, draws = R.info.render.drawCalls, counted = bundles && Object.fromEntries( Object.entries( bundles ).map( ( [ n, v ] ) => [ n, typeof v === 'number' ? v - was[ n ] : v ] ) );
		return { frame: ( done.at( - 1 ) - done[ k ] ) / ( done.length - 1 - k ), js: med( js ), render: med( render ), draws, tris: R.info.render.triangles, bundles: counted, errors: errors.slice( 0, 2 ) };

	};

	// the same frames into a target, read back at some of them: what the fast path has to draw as stock does
	window.pictures = async at => {

		const rt = new T.RenderTarget( 1280, 720 ), out = []; R.setRenderTarget( rt );
		if ( move === 'some' || move === 'all' ) for ( const m of meshes ) { m.position.z = 0; m.rotation.x = .5; }

		for ( let i = 0; i <= at.at( - 1 ); i ++ ) {

			app( i ); R.render( S, cam );
			if ( at.includes( i ) === false ) continue;
			const px = await R.readRenderTargetPixelsAsync( rt, 0, 0, 1280, 720 ); let b = '';
			for ( let j = 0; j < px.length; j += 8192 ) b += String.fromCharCode( ...px.subarray( j, j + 8192 ) );
			out.push( btoa( b ) );

		}

		R.setRenderTarget( null );
		return out;

	};

};

window.ready = true;
