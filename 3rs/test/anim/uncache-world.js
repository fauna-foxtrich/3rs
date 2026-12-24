// Actions that are played again after the mixer has forgotten them, for stock-diff.mjs. Stock's own lists come apart then (a binding it holds
// twice, one that is played and not in the list, holes it throws at), and what the objects show depends on that, so it is all compared.
// Nothing private is read: that alone changes how the port goes on (mixerHandedOut).
import { mulberry32 } from './util.js';

const HOW = [ 'uncacheAction', 'uncacheClip', 'uncacheRoot' ], WHOM = [ 'this', 'same', 'other' ], WHEN = [ 'before', 'after' ], STATE = [ 'play', 'startAt', 'fadeIn', 'crossFade', 'paused', 'weight0', 'finished' ];
const TRACKS = [ 'p', 'mc', 'pqsbt', 'cu', 'rjv' ], EXTRA = [ 'alone', 'additive', 'bystander' ];

// again: an action the mixer has forgotten is played once more. Without it the program is one that asks clipAction() every time.
export const GRID = [];
for ( const again of [ true, false ] ) for ( const how of HOW ) for ( const whom of WHOM ) for ( const when of WHEN ) for ( const state of STATE ) for ( const updates of [ 1, 2 ] ) for ( const tracks of TRACKS ) for ( const extra of EXTRA ) GRID.push( { again, how, whom, when, state, updates, tracks, extra } );

function world( T, tracks ) {

	const root = new T.Group(), a = new T.Mesh( new T.BufferGeometry(), new T.MeshBasicMaterial() ), b = new T.Object3D(), out = [], calls = [];
	a.name = 'a'; b.name = 'b'; root.add( a, b );
	a.position.set( .1, .2, .3 ); a.quaternion.set( .1, .2, .3, .9 ).normalize(); a.scale.set( 1.5, 1, 2 ); b.position.set( - .4, .5, .6 );
	a.morphTargetInfluences = [ .25, .5, .75 ]; a.morphTargetDictionary = {}; a.userData.n = .125; a.userData.text = 'was';
	let own = .3; Object.defineProperty( a, 'watched', { get: () => own, set( v ) { calls.push( v, a.position.x, b.position.y ); own = v; } } ); // the user's setter: sees the order
	const mixer = new T.AnimationMixer( root );
	for ( const t of [ 'finished', 'loop' ] ) mixer.addEventListener( t, e => calls.push( t, e.action.getClip().name, a.position.x ) );

	const V = T.VectorKeyframeTrack, N = T.NumberKeyframeTrack, t2 = [ 0, 1 ], t3 = [ 0, .4, 1 ];
	const make = { // k: which clip
		p: k => new V( 'a.position', t2, [ k, 1, 0, 1, k + 2, 3 ] ),
		q: k => new T.QuaternionKeyframeTrack( 'a.quaternion', t3, [ 0, 0, 0, 1, 0, .6, 0, .8, k ? .6 : 0, 0, k ? 0 : 1, k ? .8 : 0 ] ),
		s: k => new V( 'a.scale', t3, [ 1, 2, 1, k, 2, 3, 3, 1, k ], T.InterpolateSmooth ),
		m: k => new N( 'a.morphTargetInfluences', t2, [ k, 0, 1, 1, k + .5, 0 ] ),
		c: k => new N( 'a.position[y]', t2, [ .7 + k, 2 ] ),
		b: k => new T.BooleanKeyframeTrack( 'a.visible', t3, [ true, k === 1, false ] ),
		t: k => new T.StringKeyframeTrack( 'a.userData[text]', t3, [ 'x' + k, 'y', 'z' ] ),
		u: k => new N( 'nobody.position[x]', t2, [ k, 1 ] ), // no such object
		r: k => new N( 'a.rotation[x]', t2, [ k, 1 ] ),
		j: k => new N( 'a.morphTargetInfluences[1]', t2, [ k, 1 ] ),
		v: k => new N( 'a.watched', t2, [ k, 1 ] )
	};
	const clip = ( name, k, from = tracks ) => new T.AnimationClip( name, 1, [ ...from ].map( c => make[ c ]( k ) ) );
	const clips = { this: clip( 'this', 0 ), same: clip( 'same', 1 ), other: new T.AnimationClip( 'other', 1, [ new V( 'b.position', t2, [ 1, 2, 3, 4, 5, 6 ] ), new N( 'none.position[x]', t2, [ 0, 1 ] ) ] ), part: clip( 'part', 2, tracks[ tracks.length - 1 ] ), bystander: new T.AnimationClip( 'bystander', 1, [ new V( 'b.scale', t2, [ 1, 1, 1, 2, 2, 2 ] ) ] ) };

	const look = () => {

		out.push( ...a.position.toArray(), ...a.quaternion.toArray(), a.rotation.x, ...a.scale.toArray(), ...a.morphTargetInfluences, a.visible, a.userData.text, own, ...b.position.toArray(), ...b.scale.toArray(), ...calls.splice( 0 ) );
		for ( const s of [ mixer.stats.actions, mixer.stats.bindings, mixer.stats.controlInterpolants ] ) out.push( s.total, s.inUse );

	};
	const does = f => { try { return f(); } catch ( e ) { out.push( e.constructor.name + ': ' + e.message ); } };
	const update = dt => { does( () => mixer.update( dt ) ); look(); };
	const start = ( action, state, from ) => does( () => {

		action.stop();
		if ( state === 'startAt' ) action.startAt( mixer.time + .25 );
		if ( state === 'fadeIn' ) action.fadeIn( .3 );
		if ( state === 'paused' ) action.paused = true;
		if ( state === 'weight0' ) action.setEffectiveWeight( 0 );
		if ( state === 'finished' ) { action.setLoop( T.LoopOnce ); action.clampWhenFinished = mixer.time > .5; }
		action.play();
		if ( state === 'crossFade' && from ) action.crossFadeFrom( from, .3, true );

	} );
	const uncache = ( how, action ) => does( () => {

		if ( how === 'uncacheRoot' ) mixer.uncacheRoot( root ); else mixer[ how ]( action.getClip() );

	} );
	return { T, mixer, clips, out, look, does, update, start, uncache };

}

export function gridCase( T, v ) {

	const w = world( T, v.tracks ), { mixer, clips } = w;
	const first = mixer.clipAction( clips.this ).play();
	if ( v.extra === 'additive' ) mixer.clipAction( clips.this, undefined, T.AdditiveAnimationBlendMode );
	if ( v.extra === 'bystander' ) mixer.clipAction( clips.bystander ).play();
	const mate = mixer.clipAction( v.whom === 'other' ? clips.other : clips.same ); if ( v.whom !== 'this' ) mate.play();
	const forget = () => w.uncache( v.how, v.whom === 'this' ? first : mate ), between = () => { for ( let i = 0; i < v.updates; i ++ ) w.update( .1 ); };
	between();
	if ( v.again ) w.uncache( 'uncacheClip', first );
	const known = ( action, clip ) => v.again ? action : w.does( () => mixer.clipAction( clip ) ) || action;
	if ( v.when === 'before' ) forget();
	const late = w.does( () => mixer.clipAction( clips.same ).play() ) || mate;
	between();
	w.start( known( first, clips.this ), v.state, late );
	if ( v.when === 'after' ) forget();
	for ( const dt of [ .1, .2, .8, .1 ] ) w.update( dt );
	w.start( known( mate, mate.getClip() ), v.state, known( first, clips.this ) ); w.update( .1 );
	w.does( () => mixer.stopAllAction() ); w.look();
	w.update( .1 );
	w.start( known( first, clips.this ), 'play' ); w.update( .1 );
	return w.out;

}

// any order of the same steps
export function walk( T, seed, again = true ) {

	const rnd = mulberry32( seed ), pick = a => a[ Math.floor( rnd() * a.length ) ], w = world( T, pick( TRACKS ) ), all = [], steps = [];
	const action = () => { const a = w.does( () => w.mixer.clipAction( w.clips[ name ], undefined, blend ) ); if ( a && all.includes( a ) === false ) all.push( a ); return a; };
	let name = 'this', blend; if ( action() ) all[ 0 ].play(); // (each choice is drawn whether it is used or not: both sides draw the same)

	for ( let i = 0, n = 6 + Math.floor( rnd() * 20 ); i < n; i ++ ) {

		const x = rnd(), known = c => again ? c : w.does( () => w.mixer.clipAction( c.getClip(), undefined, c.blendMode ) ) || c, one = pick( all ), two = pick( all ), how = pick( HOW ), state = pick( STATE ), dt = pick( [ 0, .05, .1, .3, .9, - .1 ] );
		name = pick( Object.keys( w.clips ) ); blend = rnd() < .25 ? T.AdditiveAnimationBlendMode : undefined;
		if ( x < .15 ) { steps.push( 'new ' + name + ( blend ? ' additive' : '' ) ); const c = action(); if ( c ) w.does( () => c.play() ); }
		else if ( x < .35 ) { steps.push( how + ' ' + one.getClip().name ); w.uncache( how, one ); w.look(); }
		else if ( x < .55 ) { steps.push( state + ' ' + all.indexOf( one ) ); w.start( known( one ), state, known( two ) ); }
		else if ( x < .6 ) { steps.push( 'stop ' + all.indexOf( one ) ); w.does( () => one.stop() ); w.look(); }
		else if ( x < .62 ) { steps.push( 'setTime' ); w.does( () => w.mixer.setTime( .3 ) ); w.look(); }
		else if ( x < .64 ) { steps.push( 'stopAll' ); w.does( () => w.mixer.stopAllAction() ); w.look(); }
		else { steps.push( 'update ' + dt ); w.update( dt ); }

	}

	w.out.steps = steps;
	return w.out;

}
