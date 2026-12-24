// random animation programs: mixer, actions, skeletons, matrices
const T = await import( process.argv[ 2 ] + '/src/Three.js' );
let s = 1; const R = () => ( s = ( s * 1103515245 + 12345 ) % 2147483648 ) / 2147483648, I = n => Math.floor( R() * n ), pick = a => a[ I( a.length ) ];
const A = + process.env.A || 1, B = + process.env.B || 400, V = process.env.V; console.warn = console.error = () => {};
const HS = x => { let h = 0; for ( let i = 0; i < x.length; i ++ ) h = ( h * 31 + x.charCodeAt( i ) ) | 0; return h; };
const J = v => JSON.stringify( v, ( k, x ) => typeof x === 'number' ? ( Object.is( x, - 0 ) ? '-0' : String( x ) ) : ( ArrayBuffer.isView( x ) ? [ ...x ].map( String ) : x ) );
for ( let seed = A; seed <= B; seed ++ ) {
	s = seed * 7919 + 1; const log = [], root = new T.Group(), objs = []; let nev = 0;
	for ( let i = 0; i < 6 + I( 12 ); i ++ ) { const o = I( 2 ) ? new T.Bone() : new T.Mesh( new T.BufferGeometry(), new T.MeshStandardMaterial() ); o.name = 'n' + i; ( i && I( 2 ) ? pick( objs ) : root ).add( o ); objs.push( o ); }
	const bones = objs.filter( o => o.isBone ), sk = bones.length ? new T.Skeleton( bones ) : null; if ( sk ) sk.computeBoneTexture();
	const track = () => { const o = pick( objs ), n = 1 + I( 7 ), t = Array.from( { length: n }, ( _, i ) => i * 0.3 + R() * 0.2 ), it = pick( [ T.InterpolateLinear, T.InterpolateLinear, T.InterpolateSmooth, T.InterpolateDiscrete ] ), f = k => Array.from( { length: n * k }, () => R() * 2 - 1 );
		switch ( I( 7 ) ) { case 0: case 1: return new T.VectorKeyframeTrack( o.name + '.position', t, f( 3 ), it ); case 2: return new T.VectorKeyframeTrack( o.name + '.scale', t, f( 3 ), it ); case 3: return new T.NumberKeyframeTrack( o.name + '.position[' + pick( 'xyz' ) + ']', t, f( 1 ), it );
			case 4: return o.material ? new T.ColorKeyframeTrack( o.name + '.material.color', t, f( 3 ) ) : new T.BooleanKeyframeTrack( o.name + '.visible', t, t.map( () => I( 2 ) === 0 ) ); default: { const q = []; for ( let i = 0; i < n; i ++ ) new T.Quaternion().setFromEuler( new T.Euler( R() * 6, R() * 6, 0 ) ).toArray( q, i * 4 ); return new T.QuaternionKeyframeTrack( o.name + '.quaternion', t, q ); } } };
	const clips = Array.from( { length: 3 }, ( _, i ) => new T.AnimationClip( 'c' + i, I( 2 ) ? - 1 : 1.5, Array.from( { length: 1 + I( 14 ) }, track ) ) ); if ( I( 2 ) ) T.AnimationUtils.makeClipAdditive( clips[ 2 ] );
	const mx = new T.AnimationMixer( root ); mx.addEventListener( 'loop', () => { nev ++; if ( I( 6 ) === 0 ) edit(); } ); mx.addEventListener( 'finished', () => { nev += 100; if ( I( 3 ) === 0 ) edit(); } );
	const acts = clips.map( c => mx.clipAction( c ) ), foreign = [];
	function edit() { const a = pick( acts ), o = pick( objs ); switch ( I( 26 ) ) {
		case 0: case 1: case 2: a.play(); break; case 3: a.stop(); break; case 4: a.reset(); break; case 5: a.setEffectiveWeight( R() ); break; case 6: a.setEffectiveTimeScale( R() * 3 - 1 ); break; case 7: a.crossFadeTo( pick( acts ), R(), I( 2 ) === 0 ); break; case 8: a.setLoop( pick( [ T.LoopOnce, T.LoopRepeat, T.LoopPingPong ] ), 1 + I( 3 ) ); a.clampWhenFinished = I( 2 ) === 0; break;
		case 9: a.fadeIn( R() ).play(); break; case 10: a.fadeOut( R() ); break; case 11: a.zeroSlopeAtStart = I( 2 ) === 0; a.zeroSlopeAtEnd = I( 2 ) === 0; break; case 12: a.time = R() * 2; break; case 13: a.paused = I( 3 ) === 0; break; case 14: a.enabled = I( 3 ) > 0; break;
		case 15: o.position.set( R(), R(), R() ); break; case 16: o.rotation.x = R(); break; case 17: o.matrixAutoUpdate = I( 3 ) > 0; break; case 18: { const t = pick( pick( clips ).tracks ); t.values[ I( t.values.length ) ] = I( 2 ); break; } case 19: mx.stopAllAction(); break;
		case 20: mx.uncacheAction( a.getClip() ); acts[ acts.indexOf( a ) ] = mx.clipAction( a.getClip() ); break; case 21: { const o2 = pick( objs ); let q = o2; while ( q && q !== o ) q = q.parent; if ( ! q ) o2.add( o ); break; } case 22: a.setDuration( 0.5 + R() ); break; case 23: o.updateMatrix(); break; case 24: if ( sk ) sk.pose(); break;
		case 25: if ( I( 2 ) ) o.updateMatrixWorld = function ( f ) { nev ++; T.Object3D.prototype.updateMatrixWorld.call( this, f ); }; else delete o.updateMatrixWorld; break; } }
	for ( let k = 0; k < 40; k ++ ) { let e = ''; try { for ( let i = I( 3 ); i --; ) edit(); if ( I( 8 ) ) mx.update( R() * 0.4 ); else mx.setTime( R() * 3 ); root.updateMatrixWorld( I( 9 ) === 0 ); if ( sk ) sk.update(); } catch ( x ) { e = x.message; }
		log.push( J( [ e, nev, mx.time, acts.map( a => [ a.time, a.getEffectiveWeight(), a.isRunning() ] ), objs.map( o => [ o.position, o.quaternion, o.rotation.x, o.scale, o.visible, o.matrixWorldNeedsUpdate, o.matrix.elements, o.matrixWorld.elements, o.material ? o.material.color : 0 ] ), sk && sk.boneMatrices, sk && sk.boneTexture && sk.boneTexture.version ] ) ); }
	if ( V ) log.forEach( ( l, i ) => console.log( seed + '.' + i, HS( l ), l ) ); else console.log( seed, HS( log.join() ) );
}
