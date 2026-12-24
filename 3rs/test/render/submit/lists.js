// Submit organ: two lists of one DrawItem table in one render, where the first runs user code the epoch does not
// count and the second is planned (b0f4501, 3rs/reports/s5-decline.md). The opaque list holds a hooked item that
// three's own loop draws; its hook changes a fact of the transparent list (the shared geometry's draw range, which
// the plan reads from the facts as each FAST draw's count). Every render the transparent list must re-read its
// rows' facts (resync) instead of trusting a re-read made for the opaque list's rows, or cull's sync from before
// the hook ran. Three variants of the opaque list:
//   obj       shared material, planned; one object has onBeforeRender (the replay's SCAFFOLD path draws it)
//   mat       shared material, planned; one item's material has onBeforeRender (a STOCK draw with a hook)
//   declined  a material per item, so the list is declined (three's loop draws all of it); one object hook
//   mirror    shared material, planned; one object early in the list renders the scene again from onBeforeRender, with
//             another camera, into a render target (what Reflector and Water do), and the rest of the list has to be
//             drawn after it. The gate's reflector scene could not show this: its mirror has a material made after the
//             shared one, sorts last, and nothing of the list is left to lose (3rs/reports/first-touch.md, F8)
// Both kinds of mutant must fail this: resync marking the whole table's facts read (obj, mat) and a declined list
// not marking them stale (declined). Run by the gate's diff step: 3rs/diff/scenarios/submit-lists.js.
//
// build( THREE, variant, renderer ) -> { frames, frame( f ) }

export const VARIANTS = [ 'obj', 'mat', 'declined', 'mirror' ];

export function build( THREE, variant, renderer ) {

	const scene = new THREE.Scene();
	const camera = new THREE.PerspectiveCamera( 50, 16 / 9, 0.5, 200 );
	camera.position.set( 0, 0, 30 );
	camera.lookAt( 0, 0, 0 );
	scene.add( new THREE.AmbientLight( 0xffffff, 0.5 ) );
	const sun = new THREE.DirectionalLight( 0xffffff, 2 );
	sun.position.set( 5, 8, 20 );
	scene.add( sun );

	const N = 48;
	const gO = new THREE.BoxGeometry( 1, 1, 1 ), gT = new THREE.BoxGeometry( 0.8, 0.8, 0.8 ); // indexed, 36 indices
	// mat: the hooked material is made first, so it sorts first (material id) and the rest of the opaque list is
	// replanned after it; made last it would end the list and nothing of the table would be re-read before the next
	const mH = variant === 'mat' ? new THREE.MeshLambertMaterial( { color: 0x88aacc } ) : null;
	const mO = new THREE.MeshLambertMaterial( { color: 0x88aacc } );
	const mT = new THREE.MeshBasicMaterial( { color: 0xffcc66, transparent: true, opacity: 0.5 } );

	let frameNo = 0;
	// the hook: a different draw range for the transparent geometry at every render (cull synced the previous one)
	const hook = () => gT.setDrawRange( 0, 6 * ( 1 + frameNo % 5 ) );

	const eye = new THREE.PerspectiveCamera( 20, 1, 0.5, 200 ), target = variant === 'mirror' ? new THREE.WebGLRenderTarget( 64, 64 ) : null;
	eye.position.set( 4, 3, 30 ); // sees part of the scene: lists of other lengths than the outer ones
	let inside = false;
	const mirror = () => {

		if ( inside ) return;
		inside = true;
		const before = renderer.getRenderTarget();
		renderer.setRenderTarget( target ); renderer.render( scene, eye ); renderer.setRenderTarget( before );
		inside = false;

	};

	for ( let i = 0; i < N; i ++ ) {

		const x = ( i % 8 ) * 2.2 - 7.7, y = Math.floor( i / 8 ) * 2.2 - 5.5;
		let m = mO;
		if ( variant === 'declined' ) m = new THREE.MeshLambertMaterial( { color: new THREE.Color().setHSL( i / N, 0.6, 0.5 ) } );
		if ( variant === 'mat' && i === 21 ) { m = mH; m.onBeforeRender = hook; }
		const o = new THREE.Mesh( gO, m );
		o.position.set( x, y, - 2 );
		if ( ( variant === 'obj' || variant === 'declined' ) && i === 21 ) o.onBeforeRender = hook;
		if ( variant === 'mirror' && i === 21 ) o.onBeforeRender = mirror;
		scene.add( o );

		const t = new THREE.Mesh( gT, mT );
		t.position.set( x + 0.5, y + 0.5, 1 + ( i % 5 ) * 0.1 );
		t.rotation.set( i * 0.3, i * 0.7, 0 );
		scene.add( t );

	}

	return {
		frames: 10, n: N,
		frame( f ) {

			frameNo = f;
			scene.rotation.z = f * 0.01;
			renderer.render( scene, camera );

		}
	};

}
