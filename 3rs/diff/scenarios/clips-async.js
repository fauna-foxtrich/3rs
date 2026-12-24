// organ/clips when things are first touched at different times: rigs, clips and skin weights made up front, before the wasm is
// there, and used on both sides of its arrival (3rs/diff/async.scenario.mjs; run by itself, the kernel is there from the start).
// What matters is what each bone went through first: its matrices never asked for, or first read, kept, written or replaced
// before or after; its transform moved by hand before it had a parent; bones made later joining a skeleton made earlier,
// under parents made earlier. Until the end nothing here reads a matrix but the steps that say so.
import { sizes } from '../../../src/wasm/clips.js';

export const name = 'clips-async';

export function run( { THREE, rng: r, record, int, pick } ) {

	const { Bone, Group, Skeleton, Matrix4, Vector3, Quaternion } = THREE, U = THREE.AnimationUtils;
	const before = sizes.none;
	sizes.none = true;

	const rv = () => r() * 6 - 3, rq = () => new Quaternion( r() - 0.5, r() - 0.5, r() - 0.5, r() - 0.5 ).normalize();
	const rm = () => new Matrix4().compose( new Vector3( rv(), rv(), rv() ), rq(), new Vector3( 0.5 + r(), 0.5 + r(), 0.5 + r() ) );
	const move = o => { o.position.set( rv(), rv(), rv() ); if ( r() < 0.5 ) o.quaternion.copy( rq() ); else o.rotation.set( rv(), rv(), rv() ); if ( r() < 0.3 ) o.scale.set( 0.5 + r(), 0.5 + r(), 0.5 + r() ); };

	function bone( above ) {

		const b = new Bone();
		move( b );
		if ( r() < 0.2 ) b.updateMatrix(); // used by hand before it has a parent
		if ( above ) above.add( b );
		return b;

	}

	function rig() {

		const n = 1 + int( 14 ), root = new Group(), bones = [];
		for ( let i = 0; i < n; i ++ ) bones.push( bone( i === 0 ? root : r() < 0.6 ? bones[ i - 1 ] : bones[ int( i ) ] ) );
		if ( r() < 0.8 ) root.updateMatrixWorld();
		// some with the inverses given, so that nothing has asked these bones for a world matrix
		return { root, bones, all: bones.slice(), kept: [], skeleton: new Skeleton( bones, r() < 0.6 ? bones.map( rm ) : undefined ) };

	}

	const rigs = Array.from( { length: 70 }, rig );

	// two bones with one matrix. Posed only: matrix passes over such a pair differ from r187 on trunk already (reports/clips.md)
	const shared = Array.from( { length: 6 }, ( _, i ) => {

		const g = rig(), prop = i & 1 ? 'matrix' : 'matrixWorld';
		for ( let k = 0; k < 3; k ++ ) g.bones.push( bone( pick( g.bones ) ) );
		g.skeleton = new Skeleton( g.bones, g.bones.map( rm ) );
		g.bones[ 2 ][ prop ] = g.bones[ 1 ][ prop ];
		return g;

	} );

	const curve = ( C, size, n ) => {

		const t = Float32Array.from( { length: n }, ( _, i ) => i / 30 ), v = new Float32Array( n * size );
		for ( let i = 0; i < n; i ++ ) for ( let j = 0; j < size; j ++ ) v[ i * size + j ] = i > 0 && r() < 0.7 ? v[ ( i - 1 ) * size + j ] : rv();
		return new C( size === 4 ? 'b.quaternion' : 'b.position', t, v );

	};

	const clip = i => new THREE.AnimationClip( 'c' + i, - 1, [ curve( THREE.VectorKeyframeTrack, 3, 2 + int( 60 ) ), curve( THREE.QuaternionKeyframeTrack, 4, 2 + int( 60 ) ) ] );
	const clips = Array.from( { length: 20 }, ( _, i ) => clip( i ) );
	const mixers = clips.slice( 0, 8 ).map( c => { const o = new Group(), b = new Bone(); b.name = 'b'; o.add( b ); const mixer = new THREE.AnimationMixer( o ); mixer.clipAction( c ).play(); return { mixer, b }; } );

	const skins = Array.from( { length: 12 }, () => {

		const n = 1 + int( 40 ), g = new THREE.BufferGeometry(), bytes = r() < 0.4;
		const a = Array.from( { length: n * 4 }, () => r() < 0.3 ? 0 : r() );
		g.setAttribute( 'skinWeight', bytes ? new THREE.BufferAttribute( Uint8Array.from( a, v => v * 255 ), 4, true ) : new THREE.BufferAttribute( new Float32Array( a ), 4 ) );
		return new THREE.SkinnedMesh( g );

	} );

	const p = new Vector3(), q = new Quaternion();

	const ops = [
		[ 10, g => g.skeleton.pose() ],
		[ 5, g => g.root.updateMatrixWorld() ],
		[ 1, g => g.root.updateMatrixWorld( true ) ],
		[ 6, g => move( pick( g.all ) ) ],
		[ 3, g => { g.kept.push( pick( g.all ).matrixWorld ); } ], // first asked for now, and kept
		[ 3, g => { g.kept.push( pick( g.all ).matrix ); } ],
		[ 3, g => { if ( g.kept.length > 0 ) pick( g.kept ).elements[ 12 + int( 3 ) ] = rv(); } ],
		[ 1, g => { pick( g.all ).matrixWorld = rm(); } ], // three's own code drives it from here on
		[ 1, g => { pick( g.all ).matrix = rm(); } ],
		[ 2, g => { const b = pick( g.all ); b.matrixAutoUpdate = ! b.matrixAutoUpdate; } ],
		[ 1, g => { const b = pick( g.all ); b.matrixWorldAutoUpdate = ! b.matrixWorldAutoUpdate; } ],
		[ 1, g => { pick( g.all ).updateWorldMatrix( true, false ); } ],
		[ 1, g => { pick( g.all ).updateMatrix(); } ],
		[ 4, g => { // a new bone under an old one, in the old skeleton

			const b = bone( pick( g.all ) );
			g.all.push( b ); g.skeleton.bones.push( b ); g.skeleton.boneInverses.push( rm() ); g.skeleton.init();

		} ],
		[ 2, g => { const b = pick( g.all ), over = new Bone(); move( over ); const above = b.parent; if ( above ) { above.add( over ); over.add( b ); } } ], // a new parent, outside the skeleton
		[ 2, g => { const keep = g.skeleton.bones.map( () => r() < 0.8 ); g.skeleton = new Skeleton( g.skeleton.bones.filter( ( b, i ) => keep[ i ] ), g.skeleton.boneInverses.filter( ( b, i ) => keep[ i ] ) ); } ], // parents outside it
		[ 1, g => { pick( g.all ).quaternion._onChange( () => {} ); } ],
		[ 1, g => g.skeleton.calculateInverses() ],
		[ 3, g => { g.skeleton.update(); record( 'bone matrices', g.skeleton.boneMatrices ); } ]
	];

	const edits = [
		c => c.optimize(), c => record( 'valid', c.validate() ), c => pick( c.tracks ).shift( r() ), c => pick( c.tracks ).scale( 0.5 + r() ),
		c => { U.makeClipAdditive( c, int( 5 ) ); }, c => { const s = U.subclip( c, 'part', int( 5 ), 20 + int( 40 ) ); s.tracks.forEach( t => { record( 'part', t.times ); record( 'part', t.values ); } ); },
		c => record( 'order', U.getKeyframeOrder( Array.from( { length: 1 + int( 40 ) }, () => int( 30 ) ) ) )
	];

	const total = ops.reduce( ( s, o ) => s + o[ 0 ], 0 );

	for ( let step = 0; step < 500; step ++ ) {

		const g = pick( rigs );
		for ( let k = int( 5 ); k >= 0; k -- ) { let x = r() * total, i = 0; while ( ( x -= ops[ i ][ 0 ] ) > 0 ) i ++; ops[ i ][ 1 ]( g ); }

		if ( r() < 0.4 ) { const c = pick( clips ); pick( edits )( c ); c.tracks.forEach( t => { record( 'times', t.times ); record( 'values', t.values ); } ); }
		if ( r() < 0.3 ) { const m = pick( mixers ); m.mixer.update( 0.07 ); record( 'played', [ m.b.position, m.b.quaternion ] ); }
		if ( r() < 0.2 ) { const s = pick( skins ); s.normalizeSkinWeights(); record( 'weights', s.geometry.attributes.skinWeight.array ); }

		if ( r() < 0.1 ) { const s = pick( shared ); s.skeleton.pose(); record( 'shared', s.bones.map( b => [ b.position, b.quaternion, b.scale ] ) ); }

		// without handing a matrix out: transforms, and where one bone is
		const out = [];
		for ( const b of g.all ) out.push( b.position.x, b.position.y, b.position.z, b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w, b.scale.x, b.matrixWorldNeedsUpdate ? 1 : 0 );
		if ( r() < 0.5 ) { const b = pick( g.all ); b.getWorldPosition( p ); b.getWorldQuaternion( q ); out.push( p.x, p.y, p.z, q.x, q.y, q.z, q.w ); }
		if ( r() < 0.3 ) for ( const b of g.all ) out.push( b.rotation.x, b.rotation.y, b.rotation.z );
		record( 'step ' + step, out );
		if ( r() < 0.3 ) record( 'kept', g.kept );

	}

	rigs.forEach( g => { record( 'kept at the end', g.kept ); record( 'end', g.all.map( b => [ b.matrix, b.matrixWorld ] ) ); } );
	sizes.none = before;

}
