// organ/anim: user code that changes a step of the animation pipeline after the mixer's first update (3rs/reports/
// anim-patch.md). Stock looks every method, array and target up again on each update, so it honours the change on the
// next one; the kernel path works from tables built earlier and has to notice. Each case is a small world of its own:
// three objects, a clip with linear, cubic, discrete, quaternion, component and bool tracks, and a second clip blended
// over it. It runs 3 updates, makes one change, and runs 9 more; every target's state is recorded after each update.
import { stats, declineReasons } from '../../../src/wasm/anim.js';
import { slab, kSlot } from '../../../src/wasm/slab.js';

export const name = 'anim-patch';

const FRAMES = 12, CHANGE = 3; // at 0.17 s a frame; frame 7 jumps into the last interval, frame 10 loops

function makeWorld( THREE, rng, opt = {} ) {

	const root = new THREE.Group(), o = [];
	for ( let i = 0; i < 3; i ++ ) { const c = new THREE.Object3D(); c.name = 'o' + i; root.add( c ); o.push( c ); }
	const v = n => Array.from( { length: n }, () => rng() * 4 - 2 );
	const q = n => { const a = []; for ( let i = 0; i < n; i ++ ) new THREE.Quaternion( rng() - 0.5, rng() - 0.5, rng() - 0.5, rng() + 0.2 ).normalize().toArray( a, i * 4 ); return a; };
	const T = [ 0, 0.5, 1, 1.5, 2 ];
	const tracks = [
		new THREE.VectorKeyframeTrack( 'o0.position', T, v( 15 ) ),
		new THREE.QuaternionKeyframeTrack( 'o0.quaternion', T, q( 5 ) ),
		new THREE.VectorKeyframeTrack( 'o1.position', T, v( 15 ), THREE.InterpolateSmooth ),
		new THREE.VectorKeyframeTrack( 'o1.scale', T, v( 15 ), THREE.InterpolateDiscrete ),
		new THREE.NumberKeyframeTrack( 'o2.position[y]', T, v( 5 ) ),
		new THREE.BooleanKeyframeTrack( 'o2.visible', [ 0, 1 ], [ true, false ] ),
		new THREE.QuaternionKeyframeTrack( 'o2.quaternion', T, q( 5 ) )
	];
	const over = [ new THREE.VectorKeyframeTrack( 'o0.position', [ 0, 2 ], v( 6 ) ), new THREE.QuaternionKeyframeTrack( 'o0.quaternion', [ 0, 2 ], q( 2 ) ) ];
	const w = { THREE, root, o, tracks, over, v, log: [], undo: [] };
	if ( opt.before ) opt.before( w );
	w.clip = new THREE.AnimationClip( 'main', 2, tracks );
	w.clip2 = new THREE.AnimationClip( 'over', 2, over );
	w.mixer = new THREE.AnimationMixer( root );
	w.a = w.mixer.clipAction( w.clip ).play();
	w.b = w.mixer.clipAction( w.clip2, undefined, opt.additive ? THREE.AdditiveAnimationBlendMode : undefined ).play().setEffectiveWeight( 0.6 );
	return w;

}

// replaces object[ name ] by make( original ); undone after the case (the prototypes are shared by every case)
function patch( w, object, name, make ) {

	const own = Object.getOwnPropertyDescriptor( object, name ), orig = object[ name ];
	object[ name ] = make( orig );
	w.undo.push( () => { if ( own ) Object.defineProperty( object, name, own ); else delete object[ name ]; } );

}

// an evaluate / interpolate_ / copySampleValue_ that shifts what the original computed
const shifted = ( orig, by = 1 ) => function ( ...args ) { const r = orig.apply( this, args ); for ( let i = 0; i < this.valueSize; i ++ ) r[ i ] += by; return r; };
// an accumulate that also moves the accumulated value
const nudged = orig => function ( ...args ) { orig.apply( this, args ); const s = this.valueSize, b = this.buffer; for ( let i = 0; i < s; i ++ ) { b[ s + i ] += 0.25; b[ 2 * s + i ] += 0.25; } };
// an apply that also moves the target
const pushed = orig => function ( i ) { orig.call( this, i ); const t = this.binding.targetObject; if ( t ) t.position.x += 0.5; };

// runs fn before the evaluate of the bool track, whose interpolant a wrapped factory patches, while w.arm is set: user code
// in the middle of an action's update
function inEvaluate( w, fn ) {

	const t = w.tracks[ 5 ], make = t.createInterpolant;
	t.createInterpolant = function ( r ) { const ip = make.call( this, r ), ev = ip.evaluate; ip.evaluate = function ( x ) { if ( w.arm ) fn(); return ev.call( this, x ); }; return ip; };

}

// what GLTFLoader says of its arrays: nobody else has them. They are then not looked at on every update, whoever shares them
const owned = t => { const own = t[ Symbol.for( '3rs.ownKeyframes' ) ]; if ( own ) own.call( t ); return t; };
// a second mixer, on a clone, that plays these tracks: they share arrays with the first one's
function second( w, tracks ) { const T = w.THREE, r = w.root.clone(); w.o.push( ...r.children ); w.other = new T.AnimationMixer( r ); w.other.clipAction( new T.AnimationClip( 'sharing', 2, tracks ) ).play(); }
const grow = () => { if ( slab.memory !== null ) slab.free( slab.malloc( slab.memory.buffer.byteLength >> 1 ) ); };

export const cases = {

	// held from before the first update (scenarios/keyframes-held.js has the random ones)
	'an array the caller built, passed to the track and kept': { before: w => { w.vals = new Float32Array( w.v( 15 ) ); w.tracks[ 0 ] = new w.THREE.VectorKeyframeTrack( 'o0.position', [ 0, 0.5, 1, 1.5, 2 ], w.vals ); }, change: w => { w.vals[ 4 ] += 2; } },
	'track.values, reference taken before the first update': { init: w => { w.vals = w.tracks[ 0 ].values; }, change: w => { w.vals[ 4 ] += 2; } },


	// ---- an interpolant of a running action
	'evaluate on an interpolant': { change: w => { const ip = w.a._interpolants[ 0 ]; ip.evaluate = shifted( ip.evaluate ); } },
	// (handedOut: from then on its results go to buffers outside wasm memory, for every action on the same bindings)
	'evaluate, reference taken before the first update': { handedOut: true, init: w => { w.ip = w.a._interpolants[ 0 ]; }, change: w => { w.ip.evaluate = shifted( w.ip.evaluate ); } },
	'interpolate_ on an interpolant': { change: w => { const ip = w.a._interpolants[ 1 ]; ip.interpolate_ = shifted( ip.interpolate_, 0.1 ); } },
	'copySampleValue_ on an interpolant': { change: w => { const ip = w.a._interpolants[ 3 ]; ip.copySampleValue_ = shifted( ip.copySampleValue_ ); } },
	'an interpolant replaced': { change: w => { const ips = w.a._interpolants, old = ips[ 0 ]; ips[ 0 ] = new w.THREE.LinearInterpolant( old.parameterPositions, new Float32Array( w.v( 15 ) ), 3, old.resultBuffer ); } },
	'the interpolant list replaced': { change: w => { const ips = w.a._interpolants.slice(), old = ips[ 0 ]; ips[ 0 ] = new w.THREE.DiscreteInterpolant( old.parameterPositions, old.sampleValues, 3, old.resultBuffer ); w.a._interpolants = ips; } },
	'sampleValues swapped': { change: w => { w.a._interpolants[ 0 ].sampleValues = new Float32Array( w.v( 15 ) ); } },
	'parameterPositions swapped': { change: w => { w.a._interpolants[ 2 ].parameterPositions = new Float32Array( [ 0, 0.2, 0.4, 0.6, 2 ] ); } },
	'sampleValues edited in place every frame': { handedOut: true, init: w => { w.ip = w.a._interpolants[ 0 ]; }, each: w => { w.ip.sampleValues[ 4 ] += 0.5; w.ip.sampleValues[ 7 ] -= 0.5; } },
	'resultBuffer replaced': { change: w => { w.a._interpolants[ 0 ].resultBuffer = new Float64Array( 3 ); } },
	'settings of a cubic interpolant replaced': { change: w => { w.a._interpolants[ 2 ].settings = { endingStart: w.THREE.ZeroSlopeEnding, endingEnd: w.THREE.ZeroSlopeEnding }; } },
	'interpolants evaluated by hand between updates': { handedOut: true, each: w => { w.log.push( w.a._interpolants[ 1 ].evaluate( 0.3 )[ 0 ], w.a._interpolants[ 1 ]._cachedIndex ); } },
	'an interpolant evaluated by hand after the memory grew': { change: w => {

		if ( slab.memory !== null ) slab.free( slab.malloc( slab.memory.buffer.byteLength >> 1 ) );
		w.log.push( w.a._interpolants[ 0 ].evaluate( 0.7 )[ 1 ] );

	} },
	'the interpolant list replaced, never read': { change: w => { w.a._interpolants = w.tracks.map( ( t, i ) => { const n = [ 3, 4, 3, 3, 1, 1, 4 ][ i ]; return new w.THREE.LinearInterpolant( new Float32Array( [ 0, 2 ] ), new Float32Array( w.v( 2 * n ) ), n, new Float64Array( n ) ); } ); } },
	'state of the interpolants, read once while playing': { change: w => { w.log.push( ...w.a._interpolants.flatMap( ip => [ ip._cachedIndex, ip._offsetNext || 0, ip._weightNext || 0 ] ) ); } },
	'arrays swapped, tables rebuilt, evaluate patched': { change: w => { w.ip = w.a._interpolants[ 0 ]; w.ip.sampleValues = new Float32Array( w.v( 15 ) ); w.ip.parameterPositions = w.ip.parameterPositions.slice(); }, each: ( w, f ) => { if ( f === 5 ) w.tracks[ 1 ].values[ 0 ] = 0.5; if ( f === 7 ) w.ip.evaluate = shifted( w.ip.evaluate ); } },
	'action._interpolantSettings replaced': { change: w => { w.a._interpolantSettings = { endingStart: w.THREE.ZeroSlopeEnding, endingEnd: w.THREE.ZeroSlopeEnding }; } },
	'action._interpolantSettings edited': { change: w => { w.a._interpolantSettings.endingStart = w.THREE.ZeroSlopeEnding; w.a._interpolantSettings.endingEnd = w.THREE.ZeroSlopeEnding; } },
	'interpolant kept by a wrapped createInterpolant': {
		before: w => { const t = w.tracks[ 0 ], make = t.createInterpolant; t.createInterpolant = function ( r ) { return w.ip = make.call( this, r ); }; },
		change: w => { w.ip.evaluate = shifted( w.ip.evaluate ); }
	},

	// ---- keyframes
	'track.values edited': { change: w => { for ( let i = 0; i < 15; i ++ ) w.tracks[ 0 ].values[ i ] += 1; } },
	'track.values edited every frame': { each: ( w, f ) => { w.tracks[ 2 ].values[ 4 ] = Math.sin( f ); w.tracks[ 2 ].values[ 1 ] = f; } },
	'track.times edited': { change: w => { w.tracks[ 0 ].times[ 1 ] = 0.05; w.tracks[ 0 ].times[ 2 ] = 1.4; } },
	'track.values, reference taken after the first update': { init: w => {}, each: ( w, f ) => { if ( f === 1 ) w.vals = w.tracks[ 0 ].values; if ( f > 3 ) w.vals[ 4 ] += 0.5; } },
	'track.scale': { change: w => { w.tracks[ 0 ].scale( 0.4 ); w.tracks[ 2 ].scale( 0.5 ); } },
	'track.shift': { change: w => { w.tracks[ 1 ].shift( 0.3 ); } },
	'track.trim and optimize (new arrays: no effect in stock)': { change: w => { w.tracks[ 0 ].trim( 0.4, 1.6 ); w.tracks[ 2 ].optimize(); } },
	'track.values replaced (no effect in stock)': { change: w => { w.tracks[ 0 ].values = new Float32Array( w.v( 15 ) ); } },
	'makeClipAdditive on a playing clip': { change: w => { w.THREE.AnimationUtils.makeClipAdditive( w.clip2 ); } },
	'sampleValues edited, seen by another mixer playing the clip': {
		init: w => { const r = w.root.clone(); w.o.push( ...r.children ); w.other = new w.THREE.AnimationMixer( r ); w.other.clipAction( w.clip ).play(); w.other.update( 0.1 ); },
		change: w => { w.a._interpolants[ 0 ].sampleValues[ 4 ] += 3; },
		each: w => { w.other.update( 0.12 ); }
	},
	'track.values edited, played by a new mixer': { change: w => {

		w.mixer.stopAllAction(); w.tracks[ 0 ].values[ 1 ] += 2; w.tracks[ 0 ].scale( 0.7 );
		w.mixer = new w.THREE.AnimationMixer( w.root ); w.a = w.mixer.clipAction( w.clip ).play();

	} },

	'keyframes edited inside another track\'s evaluate': {
		before: w => { inEvaluate( w, () => {

			const v = w.tracks[ 0 ].values;
			for ( let i = 0; i < 15; i ++ ) v[ i ] += 0.5;
			for ( let i = 0; i < 8; i ++ ) new w.THREE.PropertyMixer( w.THREE.PropertyBinding.create( w.root, 'o1.scale[x]' ), 'number', 1 ).buffer.fill( 99 ); // small blocks: they land in memory just freed

		} ); },
		change: w => { w.arm = true; }
	},
	'interpolants read inside another track\'s evaluate': {
		before: w => { inEvaluate( w, () => { w.log.push( ...w.a._interpolants.slice( 0, 5 ).map( ip => ip._cachedIndex ) ); } ); },
		each: ( w, f ) => { w.arm = f === 7; }
	},
	'arrays shared with another clip, edited through the interpolants': {
		init: w => {

			const T = w.THREE, r = w.root.clone(), ps = w.tracks[ 0 ].times, vs = w.tracks[ 2 ].values;
			w.o.push( ...r.children );
			w.other = new T.AnimationMixer( r );
			w.other.clipAction( new T.AnimationClip( 'sharing', 2, [ new T.VectorKeyframeTrack( 'o0.position', ps, w.v( 15 ) ), new T.VectorKeyframeTrack( 'o1.position', [ 0, 0.4, 0.8, 1.2, 2 ], vs ) ] ) ).play();

		},
		change: w => { w.a._interpolants[ 0 ].parameterPositions[ 1 ] = 0.05; w.a._interpolants[ 2 ].sampleValues[ 4 ] += 3; w.a._interpolants[ 2 ].sampleValues[ 7 ] += 3; },
		each: w => { w.other.update( 0.12 ); }
	},

	// one array each: with both, retiring one would already rebuild the other mixer's table
	'values shared with a track of other times (a loader\'s), edited through the interpolants': {
		before: w => { w.vs = new Float32Array( w.v( 15 ) ); w.tracks[ 0 ] = owned( new w.THREE.VectorKeyframeTrack( 'o0.position', [ 0, 0.5, 1, 1.5, 2 ], w.vs ) ); },
		init: w => { second( w, [ owned( new w.THREE.VectorKeyframeTrack( 'o1.position', [ 0, 0.4, 0.8, 1.2, 2 ], w.vs ) ) ] ); },
		change: w => { const a = w.a._interpolants[ 0 ].sampleValues; a[ 4 ] += 3; a[ 7 ] += 3; },
		each: w => { w.other.update( 0.12 ); }
	},
	'times shared with a track of other values (a loader\'s), edited through the interpolants': {
		before: w => { w.ts = new Float32Array( [ 0, 0.5, 1, 1.5, 2 ] ); w.tracks[ 0 ] = owned( new w.THREE.VectorKeyframeTrack( 'o0.position', w.ts, w.v( 15 ) ) ); },
		init: w => { second( w, [ owned( new w.THREE.VectorKeyframeTrack( 'o1.position', w.ts, w.v( 15 ) ) ) ] ); },
		change: w => { const a = w.a._interpolants[ 0 ].parameterPositions; a[ 1 ] = 0.05; a[ 2 ] = 1.4; },
		each: w => { w.other.update( 0.12 ); }
	},
	'times the caller built and kept, values from a list': { before: w => { w.ts = new Float32Array( [ 0, 0.5, 1, 1.5, 2 ] ); w.tracks[ 0 ] = new w.THREE.VectorKeyframeTrack( 'o0.position', w.ts, w.v( 15 ) ); }, change: w => { w.ts[ 1 ] = 0.05; w.ts[ 2 ] = 1.4; } },
	'times assigned to a track and kept': { before: w => { w.tracks[ 0 ].times = w.ts = new Float32Array( [ 0, 0.5, 1, 1.5, 2 ] ); }, change: w => { w.ts[ 1 ] = 0.05; w.ts[ 2 ] = 1.4; } },

	// ---- the PropertyMixers and bindings
	'a PropertyMixer and keyframes put in, the interpolant patched later': {
		change: w => {

			w.ip = w.a._interpolants[ 0 ]; // (first: this moves the buffers of the PropertyMixers there are out of wasm memory)
			const pm = new w.THREE.PropertyMixer( w.THREE.PropertyBinding.create( w.root, 'o0.position' ), 'vector', 3 );
			pm.saveOriginalState();
			const old = w.a._propertyBindings[ 0 ]; w.a._propertyBindings[ 0 ] = pm; pm._cacheIndex = old._cacheIndex; w.mixer._bindings[ old._cacheIndex ] = pm;
			w.ip.resultBuffer = pm.buffer;
			w.ip.sampleValues = new Float32Array( w.v( 15 ) ); w.ip.parameterPositions = w.ip.parameterPositions.slice(); // (the old ones are never played from a copy again)

		},
		each: ( w, f ) => { if ( f === 6 ) w.ip.evaluate = shifted( w.ip.evaluate ); }
	},
	'_mixBufferRegion on a PropertyMixer that no action has fed yet': { init: w => { w.a.weight = 0; }, change: w => { w.a._propertyBindings[ 2 ]._mixBufferRegion = function ( b, d, s, t, n ) { for ( let i = 0; i < n; i ++ ) b[ d + i ] = b[ s + i ] + d; }; } },
	'interpolants read while another action on the same target is out of mixer._actions': { change: w => { const acts = w.mixer._actions, at = acts.indexOf( w.b ); acts.splice( at, 1 ); w.log.push( w.a._interpolants[ 0 ]._cachedIndex ); acts.splice( at, 0, w.b ); } }, // (uncaching can lose one so, too)
	'interpolants of an uncached action, evaluated by hand after the memory grew, twice': {
		change: w => { w.mixer.uncacheAction( w.clip ); grow(); w.ip = w.a._interpolants[ 0 ]; w.log.push( ...w.ip.evaluate( 0.7 ) ); },
		each: ( w, f ) => { if ( f === 5 ) { grow(); w.log.push( ...w.ip.evaluate( 0.8 ) ); } }
	},
	'apply on a PropertyMixer': { change: w => { const pm = w.a._propertyBindings[ 0 ]; pm.apply = pushed( pm.apply ); } },
	'apply on a PropertyMixer, from mixer._bindings': { init: w => { w.pm = w.mixer._bindings[ 1 ]; }, change: w => { const pm = w.pm; pm.apply = pushed( pm.apply ); } },
	'apply on a PropertyMixer that writes what a later one sets': { change: w => { const pm = w.a._propertyBindings[ 5 ], ap = pm.apply, o = w.o; pm.apply = function ( i ) { ap.call( this, i ); o[ 2 ].quaternion.x = 9; }; } },
	'setValue on a binding that writes what a later one sets': {
		before: w => { const o = new w.THREE.Object3D(); o.name = 'o3'; w.root.add( o ); w.tracks.splice( 6, 0, new w.THREE.BooleanKeyframeTrack( 'o3.visible', [ 0, 0.8 ], [ true, false ] ) ); },
		change: w => { const o = w.o; w.a._propertyBindings[ 6 ].binding.setValue = () => { o[ 2 ].quaternion.x = 9; }; }
	},
	'setValue on a binding, from mixer._bindingsByRootAndName': { change: w => { w.mixer._bindingsByRootAndName.get( w.root.uuid ).get( 'o1.position' ).binding.setValue = () => {}; } },
	'_mixBufferRegionAdditive and _setIdentity on a PropertyMixer': { additive: true, change: w => { const pm = w.b._propertyBindings[ 0 ]; pm._mixBufferRegionAdditive = function () {}; }, each: ( w, f ) => { if ( f === 6 ) { const pm = w.b._propertyBindings[ 1 ], id = pm._setIdentity; pm._setIdentity = function () { id.call( this ); this.buffer[ 16 ] = 0.5; }; } } },
	'accumulate on a PropertyMixer': { change: w => { const pm = w.a._propertyBindings[ 0 ]; pm.accumulate = nudged( pm.accumulate ); } },
	'accumulateAdditive on a PropertyMixer': { additive: true, change: w => { const pm = w.b._propertyBindings[ 0 ]; pm.accumulateAdditive = function () {}; } },
	'_mixBufferRegion on a PropertyMixer': { change: w => { const pm = w.a._propertyBindings[ 0 ]; pm._mixBufferRegion = function () {}; } },
	'_mixBufferRegion on a PropertyMixer, weights below one': { init: w => { w.a.weight = 0.3; w.b.weight = 0.2; }, change: w => { const pm = w.a._propertyBindings[ 0 ]; pm._mixBufferRegion = function () {}; } },
	'one PropertyMixer of an action replaced by another': { change: w => { w.a._propertyBindings[ 0 ] = w.a._propertyBindings[ 2 ]; } },
	'buffer of a PropertyMixer replaced': { init: w => { w.pm = w.a._propertyBindings[ 0 ]; }, change: w => { w.pm.buffer = Float64Array.from( w.pm.buffer ); } },
	'setValue on a binding': { change: w => { const b = w.a._propertyBindings[ 0 ].binding, set = b.setValue; b.setValue = function ( a, i ) { set.call( this, a, i ); this.resolvedProperty.x *= 2; }; } },
	'setValue patched, then restored': { init: w => { w.pb = w.a._propertyBindings[ 0 ].binding; }, change: w => { w.set = w.pb.setValue; w.pb.setValue = () => {}; }, each: ( w, f ) => { if ( f === 6 ) w.pb.setValue = w.set; } },
	'setValue patched by a listener': { init: w => { w.a.setLoop( w.THREE.LoopRepeat, Infinity ); w.mixer.addEventListener( 'loop', () => { w.a._propertyBindings[ 0 ].binding.setValue = () => {}; } ); } },
	'resolvedProperty of a binding replaced': { change: w => { w.a._propertyBindings[ 0 ].binding.resolvedProperty = w.o[ 2 ].scale; } },
	'targetObject of a binding replaced': { change: w => { for ( const i of [ 0, 1 ] ) w.a._propertyBindings[ i ].binding.targetObject = w.o[ 1 ]; } },
	'propertyIndex of a binding replaced': { change: w => { w.a._propertyBindings[ 4 ].binding.propertyIndex = 'z'; } },
	'binding of a PropertyMixer replaced': { change: w => { w.a._propertyBindings[ 0 ].binding = w.THREE.PropertyBinding.create( w.root, 'o2.scale' ); } },
	'a PropertyMixer replaced': { change: w => {

		const pm = new w.THREE.PropertyMixer( w.THREE.PropertyBinding.create( w.root, 'o2.scale' ), 'vector', 3 );
		pm.saveOriginalState();
		const old = w.a._propertyBindings[ 0 ]; w.a._propertyBindings[ 0 ] = pm; w.mixer._bindings[ old._cacheIndex ] = pm; w.a._interpolants[ 0 ].resultBuffer = pm.buffer;

	} },
	'cumulativeWeight set between updates': { each: w => { w.mixer._bindings[ 0 ].cumulativeWeight = 0.5; } },

	// ---- prototypes and statics
	'Interpolant.prototype.evaluate': { change: w => patch( w, w.THREE.Interpolant.prototype, 'evaluate', o => shifted( o ) ) },
	'Interpolant.prototype.copySampleValue_': { change: w => patch( w, w.THREE.Interpolant.prototype, 'copySampleValue_', o => shifted( o ) ) },
	'LinearInterpolant.prototype.interpolate_': { change: w => patch( w, w.THREE.LinearInterpolant.prototype, 'interpolate_', o => shifted( o ) ) },
	'LinearInterpolant.prototype.evaluate (a new override)': { change: w => patch( w, w.THREE.LinearInterpolant.prototype, 'evaluate', o => shifted( o ) ) },
	'CubicInterpolant.prototype.intervalChanged_': { change: w => patch( w, w.THREE.CubicInterpolant.prototype, 'intervalChanged_', o => function ( ...a ) { o.apply( this, a ); this._weightPrev *= 2; } ) },
	'QuaternionLinearInterpolant.prototype.interpolate_': { change: w => patch( w, w.THREE.QuaternionLinearInterpolant.prototype, 'interpolate_', o => shifted( o, 0.1 ) ) },
	'PropertyMixer.prototype.apply': { change: w => patch( w, w.THREE.PropertyMixer.prototype, 'apply', o => pushed( o ) ) },
	'PropertyMixer.prototype.accumulate': { change: w => patch( w, w.THREE.PropertyMixer.prototype, 'accumulate', o => nudged( o ) ) },
	'PropertyMixer.prototype.accumulateAdditive': { additive: true, change: w => patch( w, w.THREE.PropertyMixer.prototype, 'accumulateAdditive', () => function () {} ) },
	'PropertyMixer.prototype._lerp, patched before the mixer': { before: w => patch( w, w.THREE.PropertyMixer.prototype, '_lerp', () => function () {} ) },
	'Quaternion.slerpFlat': { change: w => patch( w, w.THREE.Quaternion, 'slerpFlat', () => function ( d, o, a, i ) { for ( let k = 0; k < 4; k ++ ) d[ o + k ] = a[ i + k ]; } ) },
	'Quaternion.multiplyQuaternionsFlat': { additive: true, change: w => patch( w, w.THREE.Quaternion, 'multiplyQuaternionsFlat', () => function ( d, o, a, i ) { for ( let k = 0; k < 4; k ++ ) d[ o + k ] = a[ i + k ]; } ) },
	'Vector3.prototype.fromArray': { change: w => patch( w, w.THREE.Vector3.prototype, 'fromArray', o => function ( a, i ) { o.call( this, a, i ); this.x += 1; return this; } ) },
	'Quaternion.prototype.fromArray': { change: w => patch( w, w.THREE.Quaternion.prototype, 'fromArray', o => function ( a, i ) { o.call( this, a, i ); this.x += 0.1; return this; } ) },
	'CubicInterpolant.prototype.getSettings_': { change: w => patch( w, w.THREE.CubicInterpolant.prototype, 'getSettings_', () => () => ( { endingStart: w.THREE.ZeroSlopeEnding, endingEnd: w.THREE.ZeroSlopeEnding } ) ) },
	'PropertyMixer.prototype._setAdditiveIdentityNumeric': { additive: true, change: w => patch( w, w.THREE.PropertyMixer.prototype, '_setAdditiveIdentityNumeric', o => function () { o.call( this ); this.buffer[ 4 * this.valueSize ] = 0.5; } ) },
	'a prototype patched by a listener': { init: w => { w.mixer.addEventListener( 'loop', () => { if ( w.undo.length === 0 ) patch( w, w.THREE.LinearInterpolant.prototype, 'interpolate_', o => shifted( o ) ); } ); } },
	// (back on the kernel afterwards: one JS track a frame, the bool)
	'a prototype patched, then restored': { change: w => patch( w, w.THREE.LinearInterpolant.prototype, 'interpolate_', o => shifted( o ) ), each: ( w, f ) => { if ( f === 6 ) { w.undo.pop()(); w.js = declineReasons.track; } }, end: w => { w.kernelAgain = ! ( declineReasons.track - w.js > FRAMES - 6 ); } },

	// ---- the target
	'quaternion._onChange': { change: w => { const q = w.o[ 0 ].quaternion; q._onChange( () => { w.log.push( q.x ); } ); } },
	'quaternion._onChange that chains to the original': { change: w => { const q = w.o[ 2 ].quaternion, cb = q._onChangeCallback; q._onChange( () => { cb(); w.log.push( q.y ); } ); } },
	'quaternion._onChange, then the original again': { change: w => { const q = w.o[ 0 ].quaternion; w.cb = q._onChangeCallback; q._onChange( () => { w.log.push( q.x ); } ); }, each: ( w, f ) => { if ( f === 7 ) w.o[ 0 ].quaternion._onChange( w.cb ); } },
	'quaternion._onChange before the first update, the original later': { init: w => { const q = w.o[ 0 ].quaternion; w.cb = q._onChangeCallback; q._onChange( () => { w.log.push( q.x ); } ); }, change: w => { w.o[ 0 ].quaternion._onChange( w.cb ); } },
	'setValue and apply patched before the first update': { init: w => { const pb = w.a._propertyBindings, b = pb[ 0 ].binding, o = w.o[ 0 ]; b.setValue = ( a, i ) => { o.position.fromArray( a, i ); o.position.x += 1; }; const pm = pb[ 6 ], apply = pm.apply; pm.apply = function ( i ) { apply.call( this, i ); w.o[ 2 ].quaternion.x += 0.1; }; } },
	// (noMatrix: updateMatrix() does not see a redefined position, with or without a mixer; the matrix organ's, on trunk too)
	'object.position redefined': { noMatrix: true, change: w => { Object.defineProperty( w.o[ 0 ], 'position', { configurable: true, enumerable: true, value: new w.THREE.Vector3( 9, 9, 9 ) } ); } },

	// ---- the action's public knobs (read live by both; here to keep it so)
	'blendMode changed': { change: w => { w.b.blendMode = w.THREE.AdditiveAnimationBlendMode; } },
	'weight, timeScale and zero slope changed': { change: w => { w.b.weight = 0.1; w.a.timeScale = 2; w.a.zeroSlopeAtStart = false; w.a.setLoop( w.THREE.LoopPingPong, 5 ); } }

};

// Changes stock honours and the kernel path does not (3rs/reports/anim-patch.md, "Documented"). Not part of the gate's
// run; `node 3rs/tools/anim-patch-cases.mjs documented` shows them, so that the list stays true.
export const documented = {

	'fromArray on one vector': { change: w => { const p = w.o[ 0 ].position, f = p.fromArray; p.fromArray = function ( a, i ) { f.call( this, a, i ); this.x += 1; return this; }; } },
	'quaternion._onChangeCallback assigned directly': { change: w => { const q = w.o[ 0 ].quaternion; q._onChangeCallback = () => { w.log.push( q.x ); }; } },
	'an accessor defined over position.x': { change: w => { const p = w.o[ 0 ].position; let x = p.x; Object.defineProperty( p, 'x', { get: () => x, set: v => { x = v; w.log.push( v ); }, configurable: true, enumerable: true } ); } },
	'an accessor defined over matrixWorldNeedsUpdate': { change: w => { let n = false; Object.defineProperty( w.o[ 0 ], 'matrixWorldNeedsUpdate', { get: () => n, set: v => { n = v; w.log.push( 1 ); }, configurable: true } ); } }

};

// one override per interpolant class and method (each is a compare of its own in protosMoved)
for ( const cls of [ 'LinearInterpolant', 'DiscreteInterpolant', 'CubicInterpolant', 'QuaternionLinearInterpolant' ] ) {

	for ( const m of [ 'evaluate', 'interpolate_', 'copySampleValue_', 'intervalChanged_' ] ) {

		cases[ `an override of ${m} on ${cls}.prototype` ] = {
			// the late start keeps the fade and the ends of the clip in view: copySampleValue_ runs only outside the keys
			init: w => { if ( m === 'copySampleValue_' ) { w.a.time = 1.7; w.a.setLoop( w.THREE.LoopOnce ); w.a.clampWhenFinished = true; } },
			change: w => patch( w, w.THREE[ cls ].prototype, m, o => m === 'intervalChanged_' ? function ( i1, t0, t1 ) { o.call( this, i1, t0, t1 ); for ( let i = 0; i < 3; i ++ ) this.sampleValues[ i1 * this.valueSize + i ] *= 0.9; } : shifted( o, 0.1 ) )
		};

	}

}

// `early`: the mixer has been handed out (and so is verified) before the change, not by it
// `detached`: the targets were used as calculators first, so their transforms are out of the slab (slab.js, detachTRS) until
// the kernel binds them; what a patch keeps from the kernel stays out
export function runCase( THREE, rng, record, name, set = cases, early = false, detached = false ) {

	const c = set[ name ], w = makeWorld( THREE, rng, c );

	try {

		if ( detached ) for ( const o of w.o ) {

			o.position.set( 1, 2, 3 ); o.rotation.set( 0.1, 0.2, 0.3 ); o.updateMatrix();
			const h = o[ kSlot ];
			if ( h && ! ( h.t !== null && h.t.p === o.position ) ) throw new Error( 'anim-patch: a target is not detached' );

		}

		if ( c.init ) c.init( w );

		for ( let f = 0; f < FRAMES; f ++ ) {

			if ( early && f === 1 ) w.a._propertyBindings;
			if ( f === CHANGE && c.change ) c.change( w );
			if ( c.each ) c.each( w, f );
			w.mixer.update( f === 7 ? 0.45 : 0.17 );
			record( name, [ w.o.map( o => [ o.position.toArray(), o.quaternion.toArray(), o.scale.toArray(), o.visible, o.matrixWorldNeedsUpdate ] ), w.log ] );
			for ( const o of w.o ) o.matrixWorldNeedsUpdate = false;
			if ( detached && c.noMatrix !== true ) { for ( const o of w.o ) o.updateMatrix(); record( name + ' (matrix)', w.o.map( o => o.matrix.elements ) ); }
			if ( f % 4 === 3 ) record( name + ' (euler)', w.o.map( o => o.rotation.toArray().slice( 0, 3 ) ) );

		}

	} finally {

		while ( w.undo.length > 0 ) w.undo.pop()();

	}

	if ( c.end ) c.end( w );
	w.mixer.stopAllAction();
	record( name + ' (stopped)', w.o.map( o => [ o.position.toArray(), o.quaternion.toArray() ] ) );
	return w;

}

export function run( { THREE, rng, record, side } ) {

	const t0 = stats.mixerWasmTracks;

	for ( const name of Object.keys( cases ) ) {

		const t = stats.mixerWasmTracks;
		const w = runCase( THREE, rng, record, name );
		runCase( THREE, rng, record, name, cases, true );
		runCase( THREE, rng, record, name, cases, false, true );
		if ( side === 'B' && w.kernelAgain === false ) throw new Error( 'anim-patch: "' + name + '" did not come back to the kernel' );
		// every case starts on the kernel path, or it proves nothing about leaving it
		if ( side === 'B' && ( stats.mixerWasmTracks > t ) === ( cases[ name ].handedOut === true ) ) throw new Error( 'anim-patch: "' + name + ( cases[ name ].handedOut ? '" used the kernel' : '" never used the kernel' ) );

	}

	// and what three's own code does to a playing clip is not a change: a crowd spawned later, a clone, a new clip from
	// the same tracks, a track with a loader's own factory over a shared times array, stats
	const w = makeWorld( THREE, rng ), times = w.tracks[ 0 ].times;
	w.mixer.update( 0.1 );
	const js = stats.mixerJSTracks, own = new THREE.VectorKeyframeTrack( 'o2.scale', times, w.v( 15 ) );
	own.createInterpolant = function ( r ) { return new THREE.LinearInterpolant( this.times, this.values, 3, r ); };
	const clip = new THREE.AnimationClip( 'c', - 1, [ ...w.tracks.filter( t => t.ValueTypeName !== 'bool' ), own ] );
	const crowd = [ 0, 1, 2 ].map( () => { const r = w.root.clone(), m = new THREE.AnimationMixer( r ); m.clipAction( clip ).play(); m.update( 0.2 ); clip.clone(); clip.resetDuration(); return [ r, m ]; } );
	for ( let f = 0; f < 4; f ++ ) { w.mixer.update( 0.1 ); for ( const [ r, m ] of crowd ) { m.update( 0.15 ); record( 'crowd', [ m.stats.bindings.total, r.children.map( o => [ o.position.toArray(), o.quaternion.toArray(), o.scale.toArray() ] ) ] ); } }
	if ( side === 'B' && stats.mixerJSTracks - js !== 3 ) throw new Error( 'anim-patch: a crowd on a playing clip left the kernel (' + ( stats.mixerJSTracks - js ) + ' JS tracks, expected 3: the one with its own factory)' );

	if ( side === 'A' && stats.mixerWasmTracks !== t0 ) throw new Error( 'anim-patch: the kernel ran on the stock side' );

}
