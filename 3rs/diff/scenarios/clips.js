// organ/clips: animation work outside the mixer. Keyframe tracks and AnimationUtils on every kind of track, edited before and
// while they play, Skeleton.pose on rigs whose matrices user code holds, writes or replaces, and skin weights in every layout.
// Odd seeds lift the minimum sizes (sizes.none); even ones use tracks long enough to pass them.
import { rigFor } from '../../test/anim/rig-core.js';
import { coverage, sizes } from '../../../src/wasm/clips.js';

export const name = 'clips';

export function run( { THREE, rng: r, record, int, pick, side, seed } ) {

	const small = ( seed & 1 ) === 0;
	const before = sizes.none;
	if ( small ) sizes.none = true;
	const U = THREE.AnimationUtils;
	const messages = [];
	const consoleBefore = THREE.getConsoleFunction();
	THREE.setConsoleFunction( ( type, message, ...more ) => messages.push( type + ' ' + message + ' ' + more.map( x => x && x.isObject3D === undefined && typeof x === 'object' ? x.name : String( x ) ).join( ' ' ) ) );

	const handled = {};
	const count = ( what, fn ) => { const h = coverage.handled; const v = fn(); handled[ what ] = ( handled[ what ] || 0 ) + coverage.handled - h; return v; };

	// what user code can see of an array: kind, numbers, and whether it is an ordinary array of its own size
	const see = ( label, a ) => {

		record( label + ' kind', a === undefined ? 'undefined' : a.constructor.name + ' ' + a.length + ( ArrayBuffer.isView( a ) ? ' ' + a.byteOffset + ' ' + a.buffer.byteLength + ' ' + a.buffer.constructor.name : '' ) );
		if ( a !== undefined ) if ( typeof a[ 0 ] === 'string' ) record( label, a.join() ); else record( label, a );

	};

	const whole = t => Number.isInteger( t.getValueSize() ); // stock's optimize never returns on a fraction of a value
	const seeTrack = t => { see( 'times', t.times ); see( 'values', t.values ); if ( t.settings ) { see( 'in', t.settings.inTangents ); see( 'out', t.settings.outTangents ); } record( 'way', String( t.getInterpolation() ) ); };
	const attempt = fn => { try { return fn(); } catch ( e ) { record( 'threw', e.constructor.name + e.message ); return undefined; } };

	class Halved extends THREE.VectorKeyframeTrack { getValueSize() { return super.getValueSize() / 2; } } // a subclass with its own idea
	class Doubles extends THREE.NumberKeyframeTrack {}
	Doubles.prototype.ValueBufferType = Float64Array; Doubles.prototype.TimeBufferType = Float64Array;

	// ---- tracks

	const length = () => small ? 1 + int( r() < 0.2 ? 400 : 24 ) : pick( [ 1, 2, 60, 260, 700, 700, 5000 ] );

	function track( name, n = length() ) {

		const kind = int( 12 );
		const times = [], values = [];
		let size = [ 3, 4, 1, 3, 1, 1, 3, 2, 1, 12, 3, 5 ][ kind ], t = r() < 0.5 ? 0 : r() * 3 - 1;
		const odd = r() < 0.12 ? int( n ) : - 1, what = int( 5 );
		const hold = () => r() < 0.6;
		let key = Array.from( { length: size }, () => r() * 4 - 2 );

		for ( let i = 0; i < n; i ++ ) {

			if ( ! hold() ) key = key.map( v => r() < 0.5 ? v : pick( [ 0, - 0, 1, r() * 4 - 2, 1e-40, 3e38 ] ) );
			times.push( t ); values.push( ...key );
			if ( r() < 0.85 ) t += pick( [ 1 / 30, 0.5, r() ] );

		}

		if ( odd >= 0 ) { if ( what === 0 ) times[ odd ] = NaN; else if ( what === 1 ) times[ odd ] = - 5; else if ( what === 2 ) values[ odd * size ] = NaN; else if ( what === 3 ) times[ odd ] = Infinity; else values.push( 1 ); }

		const how = pick( [ undefined, undefined, THREE.InterpolateSmooth, THREE.InterpolateDiscrete ] );
		let x;

		if ( kind === 1 ) x = new THREE.QuaternionKeyframeTrack( name + '.quaternion', times, values );
		else if ( kind === 4 ) x = new THREE.StringKeyframeTrack( name + '.text', times, values.map( v => v > 0 ? 'up' : 'down' ) );
		else if ( kind === 5 ) x = new THREE.BooleanKeyframeTrack( name + '.visible', times, values.map( v => v > 0 ) );
		else if ( kind === 6 ) x = new THREE.ColorKeyframeTrack( name + '.color', times, values );
		else if ( kind === 7 ) x = new Halved( name + '.position', times, values );
		else if ( kind === 8 ) x = new Doubles( name + '.weight', times, values );
		else if ( kind === 9 ) { // GLTFLoader's cubic spline: three values per keyframe, and a factory that says so

			size = 12;
			x = new ( r() < 0.5 ? THREE.QuaternionKeyframeTrack : THREE.VectorKeyframeTrack )( name + '.quaternion', times, values );
			const own = function ( result ) { return new THREE.LinearInterpolant( this.times, this.values, this.getValueSize() / 1, result ); };
			own.isInterpolantFactoryMethodGLTFCubicSpline = true;
			x.createInterpolant = own;

		} else x = new THREE.VectorKeyframeTrack( name + '.position', times, values, how );

		if ( r() < 0.15 ) x.settings = { inTangents: ( r() < 0.7 ? Float32Array : Array ).from( { length: n * 2 }, r ), outTangents: Float32Array.from( { length: n * 2 }, r ) };
		return x;

	}

	for ( let round = 0; round < ( small ? 60 : 40 ); round ++ ) {

		const tracks = Array.from( { length: 1 + int( 5 ) }, ( _, i ) => track( 'o' + i ) );
		if ( tracks.length > 1 && r() < 0.4 ) { tracks[ 1 ].times = tracks[ 0 ].times; tracks[ 1 ].values = tracks[ 0 ].values; tracks[ 1 ].createInterpolant = tracks[ 0 ].createInterpolant; } // shared arrays
		const clip = new THREE.AnimationClip( 'c' + round, pick( [ - 1, 2, 5 ] ), tracks );
		const held = tracks.map( t => [ t.times, t.values ] ); // user code has the first arrays

		// while it plays
		let mixer = null, object = null;
		if ( r() < 0.4 && tracks.every( t => t.constructor === THREE.VectorKeyframeTrack && t.name.endsWith( 'position' ) && t.getValueSize() === 3 ) ) {

			object = new THREE.Group();
			tracks.forEach( ( t, i ) => { const o = new THREE.Object3D(); o.name = 'o' + i; object.add( o ); } );
			mixer = new THREE.AnimationMixer( object );
			mixer.clipAction( clip ).play();
			mixer.update( 0.1 );

		}

		const moves = () => { if ( mixer !== null ) { mixer.update( 0.13 ); record( 'played', object.children.map( o => o.position ) ); } };

		for ( let step = 0; step < 4; step ++ ) {

			const t = pick( tracks ), x = int( 11 ), amount = pick( [ 0, 1, 0.5, 1 / 3, - 2, 1e30, r(), '2', NaN ] );

			if ( x === 0 ) { if ( tracks.every( whole ) && tracks.length === 1 ) count( 'optimize', () => clip.optimize() ); else for ( const q of tracks ) if ( whole( q ) ) count( 'optimize', () => q.optimize() ); }
			else if ( x === 1 ) count( 'validate', () => record( 'valid', clip.validate() ) );
			else if ( x === 2 ) count( 'validate', () => record( 'valid', t.validate() ) );
			else if ( x === 3 ) count( 'scale', () => t.scale( amount ) );
			else if ( x === 4 ) count( 'shift', () => t.shift( amount ) );
			else if ( x === 5 ) t.trim( r() * 2, r() * 20 );
			else if ( x === 6 ) clip.trim();
			else if ( x === 7 ) {

				const from = pick( [ 0, int( 40 ), - 10, 1e6, undefined, '3' ] );
				const part = attempt( () => count( 'subclip', () => U.subclip( clip, 'part', from, pick( [ 10, 100, 1e5, 5000 ] ), pick( [ 30, 24, 60.5, undefined ] ) ) ) );
				if ( part ) { record( 'part', [ part.duration, part.tracks.length ] ); part.tracks.forEach( seeTrack ); }

			} else if ( x === 8 ) {

				if ( tracks.every( whole ) === false ) continue; // nor do its interpolants

				const reference = r() < 0.4 ? clip : clip.clone();
				if ( reference !== clip && r() < 0.5 ) for ( const q of reference.tracks ) q.scale( 1.1 );
				attempt( () => count( 'additive', () => U.makeClipAdditive( clip, pick( [ 0, 0, 3, 17, 1e5 ] ), reference, pick( [ 30, 0, 24 ] ) ) ) );
				record( 'blend', clip.blendMode );

			} else if ( x === 9 ) { if ( whole( t ) ) t.optimize(); if ( whole( t ) ) t.optimize(); }
			else if ( t.times.length > 3 ) { t.times[ 2 ] += 0.01; t.values[ 1 ] = t.values[ 0 ]; } // edited in place

			record( 'messages', messages.join( '\n' ) ); messages.length = 0;
			moves();

		}

		clip.resetDuration(); record( 'duration', clip.duration );
		tracks.forEach( seeTrack );
		held.forEach( ( [ t, v ], i ) => { see( 'held t', t ); see( 'held v', v ); record( 'same', [ t === tracks[ i ].times, v === tracks[ i ].values ] ); } );

	}

	// long ones, once each whatever the seed
	for ( const amount of [ 1.7, 0.3 ] ) {

		const t = new THREE.VectorKeyframeTrack( 'a.position', Float32Array.from( { length: 6000 }, ( _, i ) => i / 60 ), Float32Array.from( { length: 18000 }, () => int( 3 ) ) );
		t.settings = { inTangents: Float32Array.from( { length: 12000 }, r ), outTangents: Float32Array.from( { length: 12000 }, r ) };
		count( 'scale', () => t.scale( amount ) ); count( 'shift', () => t.shift( amount ) );
		seeTrack( t );
		count( 'validate', () => record( 'valid', t.validate() ) );
		t.values[ 17999 ] = amount > 1 ? NaN : 1; t.times[ 5998 ] = 0;
		record( 'valid', t.validate() ); record( 'messages', messages.join( '\n' ) ); messages.length = 0;
		count( 'optimize', () => t.optimize() );
		seeTrack( t );
		const part = count( 'subclip', () => U.subclip( new THREE.AnimationClip( 'long', - 1, [ t ] ), 'part', 9, 1500 ) );
		count( 'additive', () => U.makeClipAdditive( part, 5 ) );
		seeTrack( part.tracks[ 0 ] );

	}

	// a user's own quaternion product is called, by the additive clip too
	{

		const stock = THREE.Quaternion.multiplyQuaternionsFlat;
		let calls = 0;
		THREE.Quaternion.multiplyQuaternionsFlat = ( ...a ) => { calls ++; return stock( ...a ); };
		const n = 300, t = new THREE.QuaternionKeyframeTrack( 'a.quaternion', Array.from( { length: n }, ( _, i ) => i ), Array.from( { length: n * 4 }, r ) );
		try { U.makeClipAdditive( new THREE.AnimationClip( 'q', - 1, [ t ] ), 4 ); } finally { THREE.Quaternion.multiplyQuaternionsFlat = stock; }
		record( 'calls', calls ); seeTrack( t );

	}

	// what the random cases above never reach (each found by a mutant that survived them)
	{

		const n = 600, ramp = Float32Array.from( { length: n }, ( _, i ) => i ), up = Array.from( ramp );
		const say = t => { record( 'valid', t.validate() ); record( 'messages', messages.join( '\n' ) ); messages.length = 0; };

		const doubles = new THREE.NumberKeyframeTrack( 'a.weight', ramp, up );
		doubles.values = Float64Array.from( up ); doubles.values[ 7 ] = NaN;
		say( doubles );
		say( new THREE.NumberKeyframeTrack( 'a.weight', [ NaN ], [ 1 ] ) );
		say( Object.assign( new THREE.NumberKeyframeTrack( 'a.weight', [ NaN ], [ 1 ] ), { values: new Float32Array( n ) } ) );

		const clip = new THREE.AnimationClip( 'edges', - 1, [ new THREE.NumberKeyframeTrack( 'a.weight', ramp, up ) ] );
		for ( const [ from, to ] of [ [ 60, 15000 ], [ BigInt( 60 ), 15000 ], [ 60, BigInt( 15000 ) ] ] ) { // both ends on a keyframe

			const part = attempt( () => count( 'subclip itself', () => U.subclip( clip, 'part', from, to, 30 ) ) );
			if ( part ) part.tracks.forEach( seeTrack );

		}

		see( 'text order', U.getKeyframeOrder( Array.from( { length: 40 }, ( _, i ) => String( i ) ).sort() ) ); // in order as text, not as numbers

		const g = new THREE.BufferGeometry(), a = new THREE.BufferAttribute( new Uint16Array( n * 4 ), 4, true );
		a.array = Int16Array.from( { length: n * 4 }, ( _, i ) => i * 37 % 30000 - 9000 ); // the scale stays that of the first array
		g.setAttribute( 'skinWeight', a );
		new THREE.SkinnedMesh( g ).normalizeSkinWeights();
		see( 'swapped array', a.array );

	}

	// ---- keyframe order

	for ( let round = 0; round < 60; round ++ ) {

		const n = pick( [ 0, 1, 2, 11, 12, 13, 24, 25, 48, 49, 100, 1000, 1 + int( 700 ) ] ), few = r() < 0.4;
		let times = Array.from( { length: n }, () => few ? int( 9 ) - 4 : r() * 100 - 50 );
		const kind = int( 10 );
		if ( kind === 0 ) times.sort( ( a, b ) => a - b );
		else if ( kind === 1 ) times.sort( ( a, b ) => b - a );
		else if ( kind === 2 ) times = Float32Array.from( times );
		else if ( kind === 3 && n > 3 ) { times[ 1 ] = NaN; times[ n - 1 ] = NaN; }
		else if ( kind === 4 ) times = times.map( String );
		else if ( kind === 5 && n > 3 ) { times[ 0 ] = Infinity; times[ 2 ] = - Infinity; times[ 3 ] = Infinity; times[ n - 1 ] = - 0; }
		else if ( kind === 6 && n > 3 ) delete times[ 2 ];
		else if ( kind === 7 && n > 20 ) { // an accessor that comes back into three, and makes the memory grow

			const v = times[ 9 ];
			let busy = false;
			Object.defineProperty( times, 9, { get() {

				if ( busy === false ) { busy = true; const many = Array.from( { length: 200 }, ( _, i ) => - i ); U.getKeyframeOrder( many ); for ( let i = 0; i < 40; i ++ ) new THREE.Object3D(); new THREE.VectorKeyframeTrack( 'a.position', many, new Float32Array( 600 ) ).optimize(); busy = false; }
				return v;

			} } );

		} else if ( kind === 8 && n > 30 ) times[ n - 2 ] = NaN; // after the first pair out of order

		const order = count( 'order', () => U.getKeyframeOrder( times ) );
		see( 'order', order );
		record( 'times left alone', kind === 4 ? times.join() : Array.from( times ) );
		if ( n > 0 ) see( 'sorted', U.sortedArray( pick( [ Array, Float32Array ] ).from( { length: n * 3 }, r ), 3, order ) );

	}

	// ---- skin weights

	for ( let round = 0; round < 40; round ++ ) {

		const n = small ? 1 + int( 40 ) : pick( [ 1, 127, 128, 1200 ] ), kind = int( 10 );
		const cell = max => { const x = r(); return x < 0.3 ? 0 : x < 0.35 ? max : r() * max; };
		const zero = Array.from( { length: n }, () => r() < 0.1 );
		const fill = max => Array.from( { length: n * 4 }, ( _, i ) => zero[ i >> 2 ] ? 0 : cell( max ) );
		const g = new THREE.BufferGeometry();
		let a, all;

		if ( kind < 3 ) {

			a = new THREE.BufferAttribute( all = Float32Array.from( fill( pick( [ 1, 1, 1e38 ] ) ) ), 4 );
			if ( kind === 1 ) { all[ int( n * 4 ) ] = - 0.5; all[ int( n * 4 ) ] = pick( [ NaN, Infinity, - 0, 1e-45 ] ); }

		} else if ( kind === 3 ) a = new THREE.BufferAttribute( all = Uint8Array.from( fill( 255 ) ), 4, true );
		else if ( kind === 4 ) a = new THREE.BufferAttribute( all = Uint16Array.from( fill( 65535 ) ), 4, true );
		else if ( kind === 5 ) a = new THREE.BufferAttribute( all = Uint16Array.from( fill( 9 ) ), 4 );
		else if ( kind === 6 ) a = new THREE.BufferAttribute( all = Int16Array.from( fill( 32767 ) ), 4, true );
		else if ( kind === 7 ) a = new THREE.InterleavedBufferAttribute( new THREE.InterleavedBuffer( all = Float32Array.from( { length: n * 7 }, () => cell( 1 ) ), 7 ), 4, 2 );
		else if ( kind === 8 ) a = new THREE.InterleavedBufferAttribute( new THREE.InterleavedBuffer( all = Uint8Array.from( { length: n * 12 }, () => cell( 255 ) ), 12 ), 4, 8, true );
		else { a = new THREE.BufferAttribute( all = Float32Array.from( fill( 1 ) ), 4 ); const set = a.setXYZW; a.setXYZW = function ( i, x, y, z, w ) { return set.call( this, i, w, z, y, x ); }; }

		g.setAttribute( 'skinWeight', a );
		const mesh = new THREE.SkinnedMesh( g );
		count( 'weights', () => mesh.normalizeSkinWeights() );
		see( 'weights ' + kind, all ); record( 'version', a.version === undefined ? - 1 : a.version );

	}

	// ---- pose

	const { makeRig, randTRS } = rigFor( THREE );

	for ( let rig = 0; rig < 30; rig ++ ) {

		const n = ( small ? 1 : 10 ) + int( 60 );
		const { root, bones, skeleton } = makeRig( r, n, { chain: r() } );
		const some = () => bones[ int( n ) ];
		const leaf = new THREE.Mesh(); leaf.position.set( 1, 2, 3 ); some().add( leaf );
		const kept = []; // matrices user code holds
		const odd = int( 14 );
		let used = skeleton;

		if ( odd === 0 ) used = new THREE.Skeleton( bones.filter( ( b, i ) => i % 3 !== 1 ), skeleton.boneInverses.filter( ( b, i ) => i % 3 !== 1 ) ); // parents outside it
		else if ( odd === 1 ) used = new THREE.Skeleton( [ ...bones, bones[ 0 ], bones[ n >> 1 ] ], [ ...skeleton.boneInverses, skeleton.boneInverses[ 0 ], new THREE.Matrix4().makeRotationX( 1 ) ] ); // a bone twice
		else if ( odd === 2 ) skeleton.bones[ int( n ) ] = undefined;
		else if ( odd === 3 ) skeleton.boneInverses[ int( n ) ].makeScale( 0, 1, 1 );
		else if ( odd === 4 ) skeleton.boneInverses[ int( n ) ].makeScale( - 1, 2, 1 );
		else if ( odd === 5 ) some().matrixWorld = new THREE.Matrix4().makeRotationY( 2 );
		else if ( odd === 6 ) { const b = some(); b.quaternion._onChange( () => { record( 'called', b.quaternion ); } ); }
		else if ( odd === 8 ) skeleton.boneInverses[ int( n ) ].elements[ int( 16 ) ] = pick( [ NaN, Infinity ] );
		else if ( odd === 9 ) { const b = some(); b.rotation.order = 'ZYX'; b.rotation.set( 1, 2, 3 ); }

		for ( let k = int( 4 ); k > 0; k -- ) some().matrixAutoUpdate = false;
		if ( r() < 0.3 ) some().matrixWorldAutoUpdate = false;

		for ( let frame = 0; frame < 8; frame ++ ) {

			if ( r() < 0.3 ) kept.push( some().matrixWorld );
			if ( r() < 0.2 ) kept.push( some().matrix );
			if ( kept.length > 0 && r() < 0.3 ) pick( kept ).elements[ 12 + int( 3 ) ] = r() * 5;
			for ( let k = int( 4 ); k > 0; k -- ) randTRS( r, some(), 0.3 );
			if ( r() < 0.15 ) { const b = some(); b.updateMatrix(); } // out of the slab, or its own matrix ahead of the world's
			if ( r() < 0.15 ) root.add( some() );

			if ( r() < 0.5 ) {

				const patched = r() < 0.06, stock = THREE.Matrix4.prototype.invert;
				let calls = 0;
				if ( patched ) THREE.Matrix4.prototype.invert = function () { calls ++; return stock.call( this ); };
				try { count( 'pose', () => skeleton === used ? skeleton.pose() : used.pose() ); } finally { THREE.Matrix4.prototype.invert = stock; }
				record( 'calls', calls );
				record( 'needs', bones.map( b => b.matrixWorldNeedsUpdate ) );

			}

			record( 'kept', kept );
			if ( r() < 0.4 ) record( 'transforms', bones.map( b => [ b.position, b.quaternion, b.scale, b.rotation.x, b.rotation.y, b.rotation.z ] ) );
			if ( r() < 0.15 ) record( 'matrices', bones.map( b => [ b.matrix, b.matrixWorld ] ) ); // held from now on
			if ( r() < 0.5 ) { used.update(); record( 'bone matrices', used.boneMatrices ); }
			const x = r();
			if ( x < 0.6 ) root.updateMatrixWorld(); else if ( x < 0.7 ) root.updateMatrixWorld( true ); else if ( x < 0.8 ) leaf.updateWorldMatrix( true, false );
			used.update(); record( 'bone matrices', used.boneMatrices );
			record( 'leaf', new THREE.Vector3().setFromMatrixPosition( leaf.matrixWorld ) );

		}

		record( 'end', bones.map( b => [ b.position, b.quaternion, b.scale, b.matrix, b.matrixWorld ] ) );

	}

	// a transform somebody replaced gets the numbers (looked at before any matrix pass: with one of these redefined, updateMatrix
	// already differs from stock on trunk, see anim-patch.md)
	for ( const which of [ 'position', 'quaternion', 'scale', 'rotation' ] ) {

		const { bones, skeleton } = makeRig( r, 12 );
		const own = which === 'quaternion' ? new THREE.Quaternion() : which === 'rotation' ? new THREE.Euler() : new THREE.Vector3( 7, 7, 7 );
		Object.defineProperty( bones[ 5 ], which, { value: own, configurable: true } );
		bones.forEach( b => randTRS( r, b ) );
		skeleton.pose();
		record( 'own', bones.map( b => [ b.position, b.quaternion, b.scale, b.rotation.x, b.matrix, b.matrixWorld ] ) );

	}

	// two bones with one matrix: whoever writes last wins, and the other's children see that
	for ( const which of [ 'matrix', 'matrixWorld' ] ) {

		const { root, bones, skeleton } = makeRig( r, 12 );
		bones[ 8 ][ which ] = bones[ 3 ][ which ];
		for ( let i = 0; i < 2; i ++ ) { skeleton.pose(); record( 'shared matrix', bones.map( b => [ b.position, b.quaternion, b.scale, b.matrix, b.matrixWorld ] ) ); root.updateMatrixWorld(); }

	}

	// a matrix user code holds and has given a step of its own, or single precision
	for ( const which of [ 'matrix', 'matrixWorld' ] ) for ( const how of [ 'copy', 'invert', 'multiply', 'decompose', 'f32' ] ) {

		const { bones, skeleton } = makeRig( r, 12 );
		const m = bones[ 5 ][ which ], stock = m[ how ];
		let calls = 0;
		if ( how === 'f32' ) m.elements = Float32Array.from( m.elements ); else m[ how ] = function ( ...a ) { calls ++; return stock.apply( this, a ); };
		skeleton.pose();
		record( 'held calls', calls );
		record( 'held numbers', Array.from( m.elements ) );
		record( 'held poses', bones.map( b => [ b.position, b.quaternion, b.scale ] ) );

	}

	// an inverse that is a bone's world matrix: stock writes the one bone before it reads the next one's inverse
	for ( const at of [ 7, 3 ] ) {

		const { bones, skeleton } = makeRig( r, 12 );
		skeleton.boneInverses[ at ] = bones[ 5 ].matrixWorld;
		skeleton.boneInverses[ 5 ].makeTranslation( 2, 0, 0 );
		skeleton.pose();
		record( 'inverse of a bone', bones.map( b => [ b.position, b.quaternion, b.scale, b.matrixWorld ] ) );

	}

	// a track without values, whose size is its class's to say
	{

		const t = new THREE.NumberKeyframeTrack( 'x', [ 0, 1 ], [ 1, 2 ] );
		t.getValueSize = () => 1;
		for ( const none of [ null, undefined ] ) { t.values = none; record( 'no values', String( attempt( () => t.validate() ) ) ); }

	}

	THREE.setConsoleFunction( consoleBefore );
	sizes.none = before;

	// stock against stock proves nothing
	for ( const what of [ 'optimize', 'validate', 'scale', 'shift', 'subclip', 'subclip itself', 'additive', 'order', 'weights', 'pose' ] ) {

		const h = handled[ what ] || 0;
		if ( side === 'A' ? h !== 0 : h === 0 ) throw new Error( `clips: ${what} was done by the kernel ${h} times on side ${side}` );

	}

}
