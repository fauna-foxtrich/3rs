// Keyframe arrays that user code holds and writes into while they play: given to a track's constructor, assigned to it, read from
// it before the first update or after, shared between tracks and clips. Edits of single keys, whole arrays and times; jumps,
// loops, ends, ping-pong; times out of order and NaN; three's own methods on a clip that plays.
import { coverage } from '../../../src/wasm/anim.js';

export const name = 'keyframes-held';

export function run( { THREE, rng: r, record, int, pick, side } ) {

	const handled0 = coverage.handled;
	const consoleBefore = THREE.getConsoleFunction();
	THREE.setConsoleFunction( () => {} );
	const num = () => pick( [ 0, 1, - 0, r() * 4 - 2, r() * 4 - 2, r() * 4 - 2 ] );

	for ( let round = 0; round < 250; round ++ ) {

		const root = new THREE.Group(), nodes = [], tracks = [], held = [], shared = [];
		for ( let i = 0; i < 3; i ++ ) { const o = new THREE.Mesh( new THREE.BufferGeometry(), new THREE.MeshBasicMaterial() ); o.name = 'n' + i; o.morphTargetInfluences = [ 0, 0, 0, 0, 0 ]; root.add( o ); nodes.push( o ); }

		const newTimes = n => { let t = r() < 0.7 ? 0 : r(); return Float32Array.from( { length: n }, () => { const v = t; t += pick( [ 0.05, 0.1, r() ] ); return v; } ); };

		for ( let i = 0; i < 1 + int( 5 ); i ++ ) {

			const [ path, C, size ] = pick( [ [ 'position', THREE.VectorKeyframeTrack, 3 ], [ 'scale', THREE.VectorKeyframeTrack, 3 ], [ 'quaternion', THREE.QuaternionKeyframeTrack, 4 ], [ 'morphTargetInfluences', THREE.NumberKeyframeTrack, 5 ], [ 'material.opacity', THREE.NumberKeyframeTrack, 1 ] ] );
			let times = shared.length > 0 && r() < 0.5 ? pick( shared ) : newTimes( 1 + int( 12 ) );
			shared.push( times );
			let values = Float32Array.from( { length: times.length * size }, num );
			const how = int( 5 ), way = pick( [ undefined, undefined, THREE.InterpolateDiscrete, size === 4 ? undefined : THREE.InterpolateSmooth ] );
			let track;

			if ( how === 0 ) track = new C( `n${int( 3 )}.${path}`, times, values, way ); // the caller's own
			else if ( how === 1 ) { track = new C( `n${int( 3 )}.${path}`, Array.from( times ), Array.from( values ), way ); times = values = null; } // three's, nobody has them
			else if ( how === 2 ) { track = new C( `n${int( 3 )}.${path}`, Array.from( times ), Array.from( values ), way ); times = track.times; values = track.values; } // read before
			else if ( how === 3 ) { track = new C( `n${int( 3 )}.${path}`, [ 0 ], Array( size ).fill( 0 ), way ); track.times = times; track.values = values; } // assigned
			else { track = new C( `n${int( 3 )}.${path}`, times, values, way ).clone(); times = values = null; }

			tracks.push( track );
			if ( times !== null ) held.push( [ times, values, size ] );

		}

		const clips = [ new THREE.AnimationClip( 'a', - 1, tracks ) ];
		if ( r() < 0.4 ) clips.push( new THREE.AnimationClip( 'b', 1 + r(), tracks.slice( 0, 1 + int( tracks.length ) ) ) );
		const mixer = new THREE.AnimationMixer( root ), actions = clips.map( c => mixer.clipAction( c ) );
		actions.forEach( ( a, i ) => { a.loop = pick( [ THREE.LoopRepeat, THREE.LoopRepeat, THREE.LoopPingPong, THREE.LoopOnce ] ); a.clampWhenFinished = r() < 0.5; if ( i ) a.weight = 0.5; if ( r() < 0.2 ) a.timeScale = - 1; a.play(); } );

		for ( let f = 0; f < 16; f ++ ) {

			mixer.update( pick( [ 0, 1 / 60, 1 / 60, 0.1, 0.1, r() * 2 ] ) );
			record( 'pose', nodes.map( o => [ o.position, o.quaternion, o.scale, o.morphTargetInfluences, o.material.opacity ] ) );
			if ( r() < 0.1 ) pick( actions ).time = r() * 2;

			const x = int( 14 ), t = pick( tracks );
			if ( held.length > 0 && x < 6 ) {

				const [ times, values ] = pick( held );
				if ( x < 2 ) values.fill( num() );
				else if ( x < 4 ) for ( let k = 0; k < 4; k ++ ) values[ int( values.length ) ] = pick( [ num(), num(), num(), NaN ] );
				else if ( x === 4 ) { const d = r() - 0.5; for ( let k = 0; k < times.length; k ++ ) times[ k ] += d; }
				else times[ int( times.length ) ] = r() < 0.15 ? NaN : r() * 3; // out of order, too

			} else if ( x === 6 ) { const v = t.values; if ( ! held.some( h => h[ 1 ] === v ) ) held.push( [ t.times, v ] ); } // first read while it plays
			else if ( x === 7 ) t.shift( 0.1 );
			else if ( x === 8 ) t.scale( 0.9 );
			else if ( x === 9 && r() < 0.3 ) THREE.AnimationUtils.makeClipAdditive( clips[ 0 ], int( 3 ) );
			else if ( x === 10 && r() < 0.3 ) { t.optimize(); actions[ 0 ].stop(); mixer.uncacheClip( clips[ 0 ] ); actions[ 0 ] = mixer.clipAction( clips[ 0 ] ).play(); }

		}

		record( 'arrays', tracks.map( t => [ t.times, t.values ] ) );

	}

	THREE.setConsoleFunction( consoleBefore );
	const h = coverage.handled - handled0;
	if ( side === 'A' ? h !== 0 : side === 'B' && h === 0 ) throw new Error( `keyframes-held: ${h} tracks by the kernel on side ${side}` );

}
