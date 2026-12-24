import { A, B, N, rnd, pick, rep, bad } from './lib.mjs';
const trk = t => [ t.name, t.times, t.values, t.constructor.name ];
for ( let it = 0; it < N; it ++ ) {
	const n = pick( [ 1, 2, 3, 23, 25, 70, 200, 300, 5000 ] ), kind = pick( [ 'NumberKeyframeTrack', 'VectorKeyframeTrack', 'QuaternionKeyframeTrack', 'BooleanKeyframeTrack' ] ), size = { N: 1, V: 3, Q: 4, B: 1 }[ kind[ 0 ] ];
	const dupv = rnd() < .5, dirty = rnd() < .2, unsorted = rnd() < .2, interp = pick( [ undefined, 2301, 2300, 2302 ] );
	let c = 0; const times = Array.from( { length: n }, () => unsorted ? rnd() * 9 : ( c += pick( [ 0, .1, .033, rnd() ] ) ) );
	const values = Array.from( { length: n * size }, () => kind[ 0 ] === 'B' ? rnd() < .5 : dirty && rnd() < .01 ? pick( [ NaN, Infinity, - 0 ] ) : dupv ? pick( [ 0, 0, 0, 1, - 0 ] ) : rnd() );
	if ( dirty && rnd() < .3 ) times[ Math.floor( rnd() * n ) ] = pick( [ NaN, Infinity ] );
	const off = pick( [ 0.1, - 3, 0, 1e30, NaN ] ), f = pick( [ 1, 30, 24, NaN ] ), s = pick( [ 0, 1, 30, 1.5 ] ), e = pick( [ 2, 60, 1e9, Infinity ] ), ref = pick( [ 0, 1, 7, 1e5 ] );
	const mk = t => new t[ kind ]( 'a.b', times, values, interp );
	const info = { n, kind, dirty, unsorted, interp, off, f, s, e, ref };
	rep( 'validate', info, t => mk( t ).validate() );
	rep( 'shift', info, t => trk( mk( t ).shift( off ) ) ); rep( 'scale', info, t => trk( mk( t ).scale( off ) ) );
	rep( 'optimize', info, t => trk( mk( t ).optimize() ) );
	rep( 'subclip', info, t => { const k = t.AnimationUtils.subclip( new t.AnimationClip( 'c', - 1, [ mk( t ) ] ), 'x', s, e, f ); return [ k.duration, k.tracks.map( trk ) ]; } );
	rep( 'additive', info, t => { const k = t.AnimationUtils.makeClipAdditive( new t.AnimationClip( 'c', - 1, [ mk( t ) ] ), ref, undefined, f || 30 ); return [ k.duration, k.blendMode, k.tracks.map( trk ) ]; } );
	rep( 'order', info, t => [ t.AnimationUtils.getKeyframeOrder( times ), t.AnimationUtils.getKeyframeOrder( new Float32Array( times ) ) ] );
	const nw = pick( [ 1, 5, 200, 1100 ] ), wt = pick( [ Float32Array, Uint8Array, Uint16Array, Int8Array, Int16Array, Uint32Array ] ), norm = rnd() < .7, il = rnd() < .3, is = pick( [ 4, 4, 5, 3 ] );
	const w = Array.from( { length: nw * 6 }, () => pick( [ 0, 0, 1, rnd() * 65535, rnd(), 255, wt === Float32Array ? pick( [ NaN, - 1, Infinity, 1e-310, 1e-45 ] ) : 128 ] ) );
	rep( 'weights', { nw, wt: wt.name, norm, il, is }, t => { const g = new t.BufferGeometry(); g.setAttribute( 'skinWeight', il ? new t.InterleavedBufferAttribute( new t.InterleavedBuffer( new wt( w ), 6 ), 4, 1, norm ) : new t.BufferAttribute( new wt( w ).slice( 0, nw * is ), is, norm ) ); new t.SkinnedMesh( g ).normalizeSkinWeights(); const a = g.attributes.skinWeight; return [ ( a.data || a ).array, ( a.data || a ).version ]; } );
}
// Skeleton.pose with trees, held matrices, scales, matrixAutoUpdate off, followed by reads and updates
const m = x => [ ...x.elements ];
for ( let it = 0; it < N * 3; it ++ ) {
	const n = pick( [ 2, 9, 10, 11, 30 ] ), P = [], q = [];
	for ( let i = 0; i < n; i ++ ) { P.push( Math.floor( rnd() * ( i + 1 ) ) - 1 ); q.push( Array.from( { length: 10 }, () => pick( [ 0, 1, - 1, rnd(), rnd() * 4 - 2 ] ) ) ); }
	const s0 = pick( [ 0, .05, .2 ] ), fl = q.map( () => [ rnd() < s0, rnd() < s0, rnd() < s0, rnd() < s0, rnd() < s0, rnd() < s0 ] ), holeAt = rnd() < .1 ? Math.floor( rnd() * n ) : - 1, order = Array.from( { length: n }, ( _, i ) => i ), sub = rnd() < .2 ? Math.floor( n * .9 ) : n, tail = pick( [ 0, 1, 2, 3 ] );
	if ( rnd() < .3 ) order.reverse();
	rep( 'pose', { n, P, fl, holeAt, sub, tail }, t => {
		const scene = new t.Scene(), b = P.map( ( p, i ) => { const o = new t.Bone(); return o; } );
		const root = new t.Object3D(); root.position.set( 1, 2, 3 ); scene.add( root );
		const load = ( o, v ) => { o.position.set( v[ 0 ], v[ 1 ], v[ 2 ] ); o.rotation.set( v[ 3 ], v[ 4 ], v[ 5 ] ); o.scale.set( v[ 6 ], v[ 7 ], v[ 8 ] ); };
		b.forEach( ( o, i ) => { ( P[ i ] < 0 ? root : b[ P[ i ] ] ).add( o ); load( o, q[ i ] ); if ( fl[ i ][ 0 ] ) o.matrixAutoUpdate = false; if ( fl[ i ][ 1 ] ) o.matrixWorldAutoUpdate = false; } );
		const kid = new t.Mesh(); b[ n - 1 ].add( kid ); kid.position.x = 2;
		scene.updateMatrixWorld();
		const held = []; b.forEach( ( o, i ) => { if ( fl[ i ][ 2 ] ) held.push( o.matrixWorld ); if ( fl[ i ][ 3 ] ) held.push( o.matrix ); if ( fl[ i ][ 4 ] ) held.push( o.rotation ); } );
		const bones = order.slice( 0, sub ).map( i => b[ i ] ), sk = new t.Skeleton( bones );
		if ( holeAt >= 0 && holeAt < bones.length ) sk.bones[ holeAt ] = undefined;
		b.forEach( ( o, i ) => load( o, q[ ( i + 1 ) % n ] ) );
		scene.updateMatrixWorld();
		b.forEach( ( o, i ) => { if ( fl[ i ][ 5 ] ) o.position.x += 1; } );
		sk.pose();
		const out = [];
		const read = () => b.forEach( o => out.push( o.position.toArray(), o.quaternion.toArray(), o.scale.toArray(), o.rotation.toArray(), o.matrixWorldNeedsUpdate ) );
		const mats = () => b.forEach( o => out.push( m( o.matrix ), m( o.matrixWorld ) ) );
		if ( tail === 0 ) { read(); mats(); }
		out.push( held.map( h => h.elements ? m( h ) : h.toArray() ) );
		if ( tail === 1 ) { scene.updateMatrixWorld(); mats(); out.push( m( kid.matrixWorld ) ); }
		if ( tail === 2 ) { b[ 0 ].rotation.x += .1; sk.pose(); root.position.x = 5; scene.updateMatrixWorld(); read(); mats(); out.push( m( kid.matrixWorld ) ); }
		if ( tail === 3 ) { out.push( m( b[ n - 1 ].matrixWorld ) ); b[ n - 1 ].updateWorldMatrix( true, true ); mats(); out.push( kid.getWorldPosition( new t.Vector3() ).toArray() ); sk.update(); out.push( [ ...sk.boneMatrices ] ); }
		return out;
	} );
}
const { coverage } = await import( '/home/giblfiz/hearth/3rs-wt/rev2/src/wasm/clips.js' );
console.log( 'done', bad, coverage );
