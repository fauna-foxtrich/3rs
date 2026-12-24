// The memory grows inside each piece of user code that a mixer update can run: interpolants (wrapped, of a class of the user's, from a
// factory of his), prototypes, bindings, PropertyMixer methods, setters, fromArray, Proxies, listeners, and stop(). Every call is counted
// and what it was given and left is compared: nothing may run twice, and no number may be read from or written to a detached array.
// Growth is forced on side B only (stock has nothing to detach); everything else is the same on both sides.
export const name = 'mixer-growth';

export function run( { THREE: T, record, rng: r, side, slab: { slab: S } } ) {

	const forcing = side === 'B' && S.growth === 'grow' && S.growable;
	let armed = false, grew = 0, calls = [];

	// user code: says who it is, and allocates
	const user = ( who, ...what ) => {

		calls.push( who, ...what );
		if ( armed === false ) return;
		armed = false;
		if ( forcing === false ) return;
		const g = S.generation;
		S.alloc( S.buffer.byteLength - S.alloc( 0 ) + 8 );
		if ( S.generation !== g ) grew ++;

	};

	const L = T.LinearInterpolant.prototype, PM = T.PropertyMixer.prototype, V = T.Vector3.prototype;
	const patch = ( o, k, f ) => { const had = Object.hasOwn( o, k ), old = o[ k ]; o[ k ] = f( old ); return () => { if ( had ) o[ k ] = old; else delete o[ k ]; }; };
	class Mine extends T.LinearInterpolant { interpolate_( ...a ) { user( 'class', a[ 0 ] ); const out = super.interpolate_( ...a ); out[ 0 ] += 0.25; return out; } }
	const num = () => r() * 2 - 1, nums = n => Array.from( { length: n }, num );

	// before play, or after the first two updates; what comes back undoes it
	const cases = {
		'interpolant.evaluate, before': { late: w => patch( w.action._interpolants[ w.k ], 'evaluate', f => function ( t ) { user( 'before', t ); return f.call( this, t ); } ) },
		'interpolant.evaluate, after': { late: w => patch( w.action._interpolants[ w.k ], 'evaluate', f => function ( t ) { const out = f.call( this, t ); user( 'after', ...out.slice( 0, this.valueSize ) ); out[ 0 ] += 1; return out; } ) },
		'interpolant.evaluate, with a memory': { late: w => { let n = 0; return patch( w.action._interpolants[ w.k ], 'evaluate', f => function ( t ) { n ++; user( 'n', n ); const out = f.call( this, t ); out[ 0 ] += n; return out; } ); } },
		'interpolant.evaluate, for good': { late: w => { patch( w.action._interpolants[ w.k ], 'evaluate', f => function ( t ) { user( 'good', t ); return f.call( this, t ); } ); } },
		'interpolant.interpolate_': { late: w => patch( w.action._interpolants[ w.k ], 'interpolate_', f => function ( ...a ) { const out = this.resultBuffer; f.apply( this, a ); user( 'step', out[ 0 ] ); out[ 0 ] *= 2; return out; } ) },
		'resultBuffer kept': { late: w => { const i = w.action._interpolants[ w.k ], out = i.resultBuffer; return patch( i, 'evaluate', f => function ( t ) { user( 'kept', t ); f.call( this, t ); out[ 0 ] = 3; return out; } ); } },
		'interpolant.evaluate, two actions': { two: true, late: w => patch( w.action._interpolants[ w.k ], 'evaluate', f => function ( t ) { user( 'two', t ); return f.call( this, t ); } ) },
		'a factory of the user\'s': { early: w => { w.clip.tracks[ w.k ].createInterpolant = function ( result ) { return new Mine( this.times, this.values, this.getValueSize(), result ); }; } },
		'a prototype\'s evaluate': { late: () => patch( L, 'evaluate', f => function ( t ) { user( 'proto', t ); return f.call( this, t ); } ) },
		'a prototype\'s interpolate_, two actions': { two: true, late: () => patch( L, 'interpolate_', f => function ( ...a ) { user( 'proto', a[ 0 ] ); return f.apply( this, a ); } ) },
		'binding.setValue': { late: w => patch( w.action._propertyBindings[ w.k ].binding, 'setValue', f => function ( a, o ) { user( 'set', a[ o ] ); f.call( this, a, o ); calls.push( a[ o ] ); } ) },
		'binding.setValue that edits the array': { late: w => patch( w.action._propertyBindings[ w.k ].binding, 'setValue', f => function ( a, o ) { user( 'set', a[ o ] ); a[ o ] += 0.5; f.call( this, a, o ); } ) },
		'PropertyMixer.apply': { late: w => patch( w.action._propertyBindings[ w.k ], 'apply', f => function ( i ) { const b = this.buffer; user( 'apply', b[ 0 ] ); f.call( this, i ); b[ 0 ] += 0; calls.push( b[ 0 ], b[ this.valueSize ] ); } ) },
		'PropertyMixer.accumulate': { late: w => patch( w.action._propertyBindings[ w.k ], 'accumulate', f => function ( i, x ) { const b = this.buffer; user( 'accumulate', b[ 0 ] ); b[ 0 ] += 1; f.call( this, i, x ); } ) },
		'PropertyMixer.prototype.accumulate': { late: () => patch( PM, 'accumulate', f => function ( i, x ) { const b = this.buffer; user( 'accumulate', b[ 0 ] ); b[ 0 ] += 1; f.call( this, i, x ); } ) },
		'position.fromArray': { early: w => patch( w.o.position, 'fromArray', f => function ( a, o ) { user( 'from', a[ o ] ); return f.call( this, a, o ); } ) },
		'Vector3.prototype.fromArray': { late: () => patch( V, 'fromArray', f => function ( a, o ) { user( 'from', a[ o ] ); return f.call( this, a, o ); } ) },
		'binding.setValue, the only track': { only: true, late: w => patch( w.action._propertyBindings[ 0 ].binding, 'setValue', f => function ( a, o ) { user( 'set', a[ o ] ); f.call( this, a, o ); calls.push( a[ o ] ); } ) },
		'Vector3.prototype.fromArray, the only track': { only: true, late: () => patch( V, 'fromArray', f => function ( a, o ) { user( 'from', a[ o ] ); return f.call( this, a, o ); } ) },
		'a prototype\'s evaluate, the mixer switched off': { off: true, late: () => patch( L, 'evaluate', f => function ( t ) { user( 'proto', t ); return f.call( this, t ); } ) },
		'an array behind a Proxy': { early: w => { w.o.morphTargetInfluences = new Proxy( w.o.morphTargetInfluences, { set( a, k, v ) { user( 'put', v ); a[ k ] = v; return true; } } ); } },
		'an accessor in an array': { early: w => { let x = 0; Object.defineProperty( w.o.morphTargetInfluences, 0, { get: () => x, set( v ) { user( 'put', v ); x = v; } } ); } },
		'a setter': { early: w => { let x = 0; Object.defineProperty( w.o, 'weird', { get: () => x, set( v ) { user( 'weird', v ); x = v; } } ); } },
		'a listener': { late: w => { const f = () => user( 'loop' ); w.mixer.addEventListener( 'loop', f ); return () => w.mixer.removeEventListener( 'loop', f ); } },
		'stop()': { stop: true, early: w => { w.o.morphTargetInfluences = new Proxy( w.o.morphTargetInfluences, { set( a, k, v ) { user( 'put', v ); a[ k ] = v; return true; } } ); } }
	};

	for ( const [ what, c ] of Object.entries( cases ) ) {

		const root = new T.Group(), o = new T.Mesh(), p = new T.Mesh(), times = [ 0, 0.2, 0.5, 1 ];
		o.name = 'o'; p.name = 'p'; o.morphTargetInfluences = [ 0, 0, 0 ]; o.weird = 0; root.add( o, p );
		const tracks = () => [ new T.VectorKeyframeTrack( 'o.position', times, nums( 12 ) ), new T.NumberKeyframeTrack( 'o.morphTargetInfluences', times, nums( 12 ) ), new T.NumberKeyframeTrack( 'o.weird', times, nums( 4 ) ),
			new T.VectorKeyframeTrack( 'p.position', times, nums( 12 ) ), new T.VectorKeyframeTrack( 'p.scale', times, nums( 12 ) ), new T.QuaternionKeyframeTrack( 'p.quaternion', times, [ 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0 ] ) ];
		const w = { o, p, k: /setValue|accumulate|apply/.test( what ) ? 3 : Math.floor( r() * 2 ), clip: new T.AnimationClip( 'c', 1, c.only ? tracks().slice( 3, 4 ) : tracks() ), mixer: new T.AnimationMixer( root ) };
		let undo = c.early !== undefined ? c.early( w ) : undefined;
		w.action = w.mixer.clipAction( w.clip ).play();
		if ( c.two ) { w.action.weight = 0.6; w.mixer.clipAction( new T.AnimationClip( 'd', 0.8, tracks() ) ).play().weight = 0.7; }

		const before = grew;
		const look = () => { record( what, [ ...calls.map( x => typeof x === 'string' ? x.length : x ), o.position, [ ...o.morphTargetInfluences ], o.weird, p.position, p.scale, p.quaternion ] ); calls = []; };

		for ( let f = 0; f < 16; f ++ ) {

			if ( f === ( c.off ? 5 : 2 ) && c.late !== undefined ) undo = c.late( w );
			if ( f === 12 && typeof undo === 'function' ) undo(); // and back to the kernel, or not: the numbers go on
			armed = f === 5 && c.stop !== true || what === 'a listener';
			const cfg = globalThis.__3RS, off = cfg && cfg.off;
			if ( c.off && forcing && f >= 5 && f < 9 ) cfg.off = [ 'mixer' ]; // its buffers are in wasm memory when it goes off
			w.mixer.update( 0.09 );
			if ( cfg ) cfg.off = off;
			look();

		}

		armed = c.stop === true;
		w.mixer.stopAllAction();
		look();
		armed = false;
		if ( forcing && grew === before ) throw new Error( `mixer-growth: the memory did not grow in "${what}"` );

	}

}
