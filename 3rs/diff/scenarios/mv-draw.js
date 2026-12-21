// organ/mv: the scenes of 3rs/test/mv/scenes.js, small, rendered through a real WebGLRenderer. Records, in order,
// every modelViewMatrix / normalMatrix uniform upload, a marker per draw call, everything the scenes' hooks read,
// and both matrices of every object after each render.
import { build, SCENES } from '../../test/mv/scenes.js';

export const name = 'mv-draw';

const SIZE = { flat: 600, hier: 400, shadows: 400, vsm: 200, transmission: 300, hooks: 500, multicam: 400, mixed: 400, usercode: 300, userread: 200, shadowuser: 300, exposed: 300 };

export function run( { THREE, record } ) {

	for ( const scene of Object.keys( SCENES ) ) {

		const canvas = document.createElement( 'canvas' );
		const renderer = new THREE.WebGLRenderer( { canvas, antialias: false } );
		renderer.setPixelRatio( 1 );
		renderer.setSize( 320, 180 );
		const gl = renderer.getContext();

		const names = new WeakMap();
		const gul = gl.getUniformLocation, m4 = gl.uniformMatrix4fv, m3 = gl.uniformMatrix3fv;
		gl.getUniformLocation = function ( program, n ) { const loc = gul.call( gl, program, n ); if ( loc !== null ) names.set( loc, n ); return loc; };
		// WebGL2's ( data, srcOffset, srcLength ) overload: record the slice the call selects and forward every argument
		// (the gate's GL recorder does the same since render seam S0; the submit organ uploads from wasm memory)
		const sel = ( v, o, n ) => o === undefined ? v : v.subarray( o, n ? o + n : v.length );
		gl.uniformMatrix4fv = function ( loc, t, v, o, n ) { if ( names.get( loc ) === 'modelViewMatrix' ) record( scene + ' mv upload', sel( v, o, n ) ); return m4.call( gl, loc, t, v, o, n ); };
		gl.uniformMatrix3fv = function ( loc, t, v, o, n ) { if ( names.get( loc ) === 'normalMatrix' ) record( scene + ' nm upload', sel( v, o, n ) ); return m3.call( gl, loc, t, v, o, n ); };

		for ( const fn of [ 'drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced' ] ) {

			const orig = gl[ fn ];
			gl[ fn ] = function ( ...a ) { record( scene + ' draw', 0 ); return orig.apply( gl, a ); };

		}

		const R = { add: ( tag, arr ) => record( scene + ' ' + tag, arr ) };
		const s = build( THREE, scene, SIZE[ scene ], renderer, R );
		for ( let f = 0; f < s.frames; f ++ ) s.frame( f );

		renderer.dispose();
		renderer.forceContextLoss();

	}

}
