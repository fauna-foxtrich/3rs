// Animated arrays (morph target influences, whole and by element; arrays of the user's): the kernel blends, compares and marks, JS stores
// the numbers (src/wasm/anim.js, arrayTarget). Several bindings on one array, arrays of another length than the track, typed arrays, an array shared by two
// meshes, crossfades, additive clips, weights below one, stops and restarts; the array written by hand between updates; a user's
// setter, or a listener that throws, in the same mixer; and the matrix pass, which has to see matrixWorldNeedsUpdate.
import { coverage } from '../../../src/wasm/anim.js';

export const name = 'morph-apply';

export function run( { THREE, rng: r, record, int, pick, side } ) {

	const handled0 = coverage.handled;
	const consoleBefore = THREE.getConsoleFunction();
	THREE.setConsoleFunction( () => {} );
	const num = () => pick( [ 0, 1, - 0, r() * 2 - 1, r() * 2 - 1 ] );
	const nums = n => Array.from( { length: n }, num );

	for ( let round = 0; round < 300; round ++ ) {

		const root = new THREE.Group(), nodes = [], n = 1 + int( 3 ), V = pick( [ 1, 2, 5, 15 ] );

		for ( let i = 0; i < n; i ++ ) {

			const o = new THREE.Mesh();
			o.name = 'n' + i;
			o.morphTargetInfluences = i > 0 && r() < 0.15 ? nodes[ 0 ].morphTargetInfluences : nums( r() < 0.1 ? V + 1 : V );
			o.morphTargetDictionary = { a: 0, b: V - 1 };
			o.weird = 0;
			o.typed = new Float32Array( 3 ); // (by element only: whole, three replaces it by a number)
			if ( r() < 0.1 ) { let w = 0; Object.defineProperty( o, 'weird', { get: () => w, set( v ) { w = v; record( 'setter', [ o.morphTargetInfluences, v ] ); } } ); }
			root.add( o ); nodes.push( o );

		}

		const make = () => Array.from( { length: 1 + ( r() < 0.5 ? 0 : int( 5 ) ) }, () => {

			const k = 1 + int( 6 ), times = Array.from( { length: k }, ( _, i ) => i * 0.2 ), way = pick( [ undefined, undefined, undefined, THREE.InterpolateDiscrete, THREE.InterpolateSmooth ] ), at = `n${int( n )}`;
			return pick( [
				() => new THREE.NumberKeyframeTrack( `${at}.typed[1]`, times, nums( k ), way ),
				() => new THREE.NumberKeyframeTrack( `${at}.morphTargetInfluences`, times, nums( k * V ), way ),
				() => new THREE.NumberKeyframeTrack( `${at}.morphTargetInfluences`, times, nums( k * V ), way ),
				() => new THREE.NumberKeyframeTrack( `${at}.morphTargetInfluences[${pick( [ 'a', 'b', 0 ] )}]`, times, nums( k ), way ),
				() => new THREE.VectorKeyframeTrack( `${at}.position`, times, nums( k * 3 ), way ),
				() => new THREE.NumberKeyframeTrack( `${at}.weird`, times, nums( k ), way )
			] )();

		} );

		const clips = [ new THREE.AnimationClip( 'a', 1, make() ), new THREE.AnimationClip( 'b', 0.7, make() ) ];
		if ( r() < 0.3 ) THREE.AnimationUtils.makeClipAdditive( clips[ 1 ] );
		const mixer = new THREE.AnimationMixer( root ), actions = clips.map( c => mixer.clipAction( c ) );
		actions[ 0 ].play();
		if ( r() < 0.3 ) actions[ 0 ].setEffectiveWeight( r() );
		let armed = false;
		mixer.addEventListener( 'loop', () => { if ( armed ) { armed = false; throw new Error( 'loop' ); } } );

		for ( let f = 0; f < 14; f ++ ) {

			let threw = 0;
			armed = r() < 0.03;
			try { mixer.update( pick( [ 0, 1 / 60, 1 / 60, 0.1, 0.3 ] ) ); } catch ( e ) { threw = e.message === 'loop' ? 1 : 2; }
			armed = false;
			record( 'pose', [ threw, nodes.map( o => [ o.morphTargetInfluences, o.position, o.weird, o.typed, o.matrixWorldNeedsUpdate ] ) ] );
			if ( r() < 0.5 ) { root.updateMatrixWorld(); record( 'world', nodes.map( o => [ o.matrixWorld, o.matrixWorldNeedsUpdate ] ) ); }

			const x = int( 14 );
			if ( x === 0 ) actions[ 1 ].play();
			else if ( x === 1 ) { actions[ 1 ].reset().play(); actions[ 0 ].crossFadeTo( actions[ 1 ], 0.2, false ); }
			else if ( x === 2 ) pick( actions ).stop();
			else if ( x === 3 ) actions[ 0 ].reset().play();
			else if ( x === 4 ) { const a = pick( nodes ).morphTargetInfluences; a[ int( a.length ) ] = num(); }
			else if ( x === 5 ) pick( nodes ).morphTargetInfluences = nums( V ); // the binding keeps the old one
			else if ( x === 7 && r() < 0.3 ) { const pm = pick( mixer._bindings ), apply = pm.apply; pm.apply = function ( i ) { record( 'patched', [ i, this.cumulativeWeight ] ); apply.call( this, i ); }; }
			else if ( x === 6 && r() < 0.3 ) { mixer.stopAllAction(); mixer.uncacheClip( clips[ 1 ] ); actions[ 1 ] = mixer.clipAction( clips[ 1 ] ).play(); }

		}

	}

	THREE.setConsoleFunction( consoleBefore );
	const h = coverage.handled - handled0;
	if ( side === 'A' ? h !== 0 : side === 'B' && h === 0 ) throw new Error( `morph-apply: ${h} by the kernel on side ${side}` );

}
