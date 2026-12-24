// Submit organ, hooked list then planned list in one render (3rs/test/render/submit/lists.js). Records every draw
// call's arguments, the front face and the modelView uploads, per variant. Side B (the organ on) must also keep the
// transparent list planned with FAST draws (below): a pass where nothing was planned proves nothing.
import { build, VARIANTS } from '../../test/render/submit/lists.js';

export const name = 'submit-lists';

export async function run( { THREE, record, side } ) {

	const sub = await import( new URL( '../../../src/wasm/submit.js', import.meta.url ).href );

	for ( const variant of VARIANTS ) {

		const canvas = document.createElement( 'canvas' );
		const renderer = new THREE.WebGLRenderer( { canvas, antialias: false } );
		renderer.setPixelRatio( 1 );
		renderer.setSize( 320, 180 );
		const gl = renderer.getContext();

		const names = new WeakMap();
		const gul = gl.getUniformLocation, m4 = gl.uniformMatrix4fv, ff = gl.frontFace;
		gl.getUniformLocation = function ( program, n ) { const loc = gul.call( gl, program, n ); if ( loc !== null ) names.set( loc, n ); return loc; };
		const sel = ( v, o, n ) => o === undefined ? v : v.subarray( o, n ? o + n : v.length );
		gl.uniformMatrix4fv = function ( loc, t, v, o, n ) { if ( names.get( loc ) === 'modelViewMatrix' ) record( variant + ' mv upload', sel( v, o, n ) ); return m4.call( gl, loc, t, v, o, n ); };
		gl.frontFace = function ( m ) { record( variant + ' frontFace', [ m ] ); return ff.call( gl, m ); };
		for ( const fn of [ 'drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced' ] ) {

			const orig = gl[ fn ];
			gl[ fn ] = function ( ...a ) { record( variant + ' ' + fn, a ); return orig.apply( gl, a ); };

		}

		// side B: from the third render (the table's first is stock-built rows; the second plans on them) the
		// transparent list must stay planned with FAST draws in every render (N - 1 of them: one run). A list that
		// trusts facts nobody read this render goes STOCK, then declines: b0f4501's bug, seen as lost FAST draws.
		const st = sub.submitStats, s = build( THREE, variant, renderer ), N = s.n;
		for ( let f = 0; f < s.frames; f ++ ) {

			const fast0 = st.fast, planned0 = st.planned;
			s.frame( f );
			record( variant + ' info', [ renderer.info.render.calls, renderer.info.render.triangles ] );
			const fast = st.fast - fast0, planned = st.planned - planned0, want = variant === 'declined' ? 1 : 2;
			if ( side === 'B' && f >= 2 && ( ( variant === 'mirror' ? planned < want : planned !== want ) || fast < N - 1 ) ) throw new Error( `submit-lists ${ variant } render ${ f }: ${ planned } lists planned (want ${ want }), ${ fast } FAST draws (want at least ${ N - 1 })` );

		}

		renderer.dispose();
		renderer.forceContextLoss();

	}

}
