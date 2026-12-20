// 3rs organ "batched": end-to-end check on a real WebGL context. The same BatchedMesh scene is
// rendered by each implementation's own WebGLRenderer and the framebuffers are compared byte for
// byte. This is what proves that textures whose image.data is a view into wasm memory upload, and
// that multi-draw accepts start/count arrays that are such views.

import { mulberry32 } from './diff.mjs';

function scene( impl, T, material, seed ) {

	globalThis.__3RS.off = impl.off ? [ 'batched' ] : false;
	const rnd = mulberry32( seed );
	const geos = [ new T.BoxGeometry( 1, 1, 1 ), new T.SphereGeometry( 0.6, 10, 8 ), new T.ConeGeometry( 0.6, 1.2, 9 ) ];
	let vc = 0, ic = 0;
	for ( const g of geos ) { vc += g.attributes.position.count; ic += g.index.count; }
	const mesh = new T.BatchedMesh( 5000, vc, ic, material );
	const gids = geos.map( g => mesh.addGeometry( g ) );
	const m = new T.Matrix4(), p = new T.Vector3(), q = new T.Quaternion(), s = new T.Vector3(), c = new T.Color();

	const place = ( id ) => {

		p.set( ( rnd() - 0.5 ) * 60, ( rnd() - 0.5 ) * 40, ( rnd() - 0.5 ) * 60 );
		q.set( rnd() - 0.5, rnd() - 0.5, rnd() - 0.5, rnd() - 0.5 ).normalize();
		s.setScalar( 0.5 + rnd() * 2 );
		mesh.setMatrixAt( id, m.compose( p, q, s ) );
		mesh.setColorAt( id, c.setRGB( rnd(), rnd(), rnd() ) );

	};

	for ( let i = 0; i < 4500; i ++ ) place( mesh.addInstance( gids[ i % 3 ] ) );
	const sc = new T.Scene();
	sc.add( mesh );
	const camera = new T.PerspectiveCamera( 50, 1, 0.1, 200 );
	camera.position.set( 10, 8, 55 ); camera.lookAt( 0, 0, 0 );
	return { mesh, sc, camera, rnd, place, gids };

}

export async function runRender( impls, log ) {

	const size = 384, results = {};
	let fails = 0;

	for ( const kind of [ 'transparent, sorted', 'opaque' ] ) {

		const frames = impls.map( impl => {

			const T = impl.T3;
			const canvas = document.createElement( 'canvas' ); canvas.width = canvas.height = size;
			const renderer = new T.WebGLRenderer( { canvas, antialias: false } );
			renderer.setSize( size, size, false );
			const material = kind === 'opaque' ? new T.MeshBasicMaterial() : new T.MeshBasicMaterial( { transparent: true, opacity: 0.45, depthWrite: false } );
			const S = scene( impl, T, material, 7 );
			const gl = renderer.getContext();
			const out = [];
			const shot = () => {

				globalThis.__3RS.off = impl.off ? [ 'batched' ] : false;
				renderer.render( S.sc, S.camera );
				const px = new Uint8Array( size * size * 4 );
				gl.readPixels( 0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, px );
				out.push( px );

			};

			shot();
			// edits that re-upload the matrices texture, change the draw list, and replace every array
			for ( let k = 0; k < 600; k ++ ) S.place( Math.floor( S.rnd() * 4500 ) );
			for ( let k = 0; k < 400; k ++ ) S.mesh.setVisibleAt( Math.floor( S.rnd() * 4500 ), false );
			for ( let k = 0; k < 300; k ++ ) { const id = Math.floor( S.rnd() * 4500 ); try { S.mesh.deleteInstance( id ); } catch ( e ) { /* already deleted */ } }
			shot();
			S.mesh.setInstanceCount( 8000 );
			for ( let k = 0; k < 1500; k ++ ) S.place( S.mesh.addInstance( S.gids[ k % 3 ] ) );
			shot();
			S.mesh.sortObjects = false; S.camera.position.set( - 30, 5, 30 ); S.camera.lookAt( 0, 0, 0 );
			shot();
			S.mesh.perObjectFrustumCulled = false; material.wireframe = true; material.needsUpdate = true;
			shot();
			renderer.dispose();
			return out;

		} );

		for ( let f = 0; f < frames[ 0 ].length; f ++ ) {

			const a = frames[ 0 ][ f ];
			let lit = 0;
			for ( let i = 0; i < a.length; i += 4 ) if ( a[ i ] | a[ i + 1 ] | a[ i + 2 ] ) lit ++;
			const row = [ `${kind}, frame ${f}: ${lit} of ${size * size} pixels drawn` ];

			for ( let k = 1; k < impls.length; k ++ ) {

				const b = frames[ k ][ f ];
				let diff = 0;
				for ( let i = 0; i < a.length; i ++ ) if ( a[ i ] !== b[ i ] ) diff ++;
				if ( diff > 0 || lit === 0 ) fails ++;
				row.push( `${impls[ 0 ].name}/${impls[ k ].name} ${diff} bytes differ` );

			}

			log( '  render ' + row.join( '; ' ) );

		}

	}

	const gl = document.createElement( 'canvas' ).getContext( 'webgl2' );
	const ext = gl.getExtension( 'WEBGL_debug_renderer_info' );
	results.gpu = ext ? gl.getParameter( ext.UNMASKED_RENDERER_WEBGL ) : 'unknown';
	results.multiDraw = !! gl.getExtension( 'WEBGL_multi_draw' );
	log( `  GPU: ${results.gpu}; WEBGL_multi_draw: ${results.multiDraw}; ${fails} failing frames` );
	results.fails = fails;
	return results;

}
