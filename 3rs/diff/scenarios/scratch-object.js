// Adversarial scenario for Object3Ds used as calculators, and for the lazy Euler behind .rotation: a few objects,
// mostly outside any scene, with views and matrices taken at random moments and written later, attached to and
// detached from a scene now and then. Every operation is one three.js applications use; after each, something of the
// object is read through a randomly chosen door (the object, a view held since birth, a matrix held for long), so a
// value computed late must equal the one stock computed at once.
export const name = 'scratch-object';

export function run( { THREE, rng: r, record, int, pick } ) {

	const { Object3D, Mesh, Group, PerspectiveCamera, Vector3, Quaternion, Matrix4, Euler, Scene, AnimationMixer, AnimationClip, VectorKeyframeTrack, QuaternionKeyframeTrack, NumberKeyframeTrack } = THREE;
	const rv = () => r() * 20 - 10, ra = () => r() * 7 - 3.5;
	const rq = () => new Quaternion( r() - 0.5, r() - 0.5, r() - 0.5, r() - 0.5 ).normalize();
	const rm = () => new Matrix4().compose( new Vector3( rv(), rv(), rv() ), rq(), new Vector3( 0.5 + r(), r() < 0.1 ? 0 : 0.5 + r(), r() < 0.2 ? - 1 : 0.5 + r() ) );
	const ORDERS = [ 'XYZ', 'YXZ', 'ZXY', 'ZYX', 'YZX', 'XZY' ];
	const scene = new Scene(), stage = new Group(); scene.add( stage );
	const all = [];

	function make() {

		const o = pick( [ () => new Object3D(), () => new Object3D(), () => new Mesh(), () => new PerspectiveCamera() ] )();
		const h = { o, p: o.position, e: o.rotation, q: o.quaternion, s: o.scale, m: r() < 0.5 ? o.matrix : null, w: r() < 0.3 ? o.matrixWorld : null, calls: 0 };
		all.push( h );
		return h;

	}

	for ( let i = 0; i < 12; i ++ ) make();
	const v = new Vector3(), q = new Quaternion(), m = new Matrix4();

	// a mixer writes the slab from the kernel, whether or not the object was ever in a scene
	const clip = new AnimationClip( 'c', 1, [ new VectorKeyframeTrack( '.position', [ 0, 1 ], [ 0, 0, 0, 1, 2, 3 ] ), new QuaternionKeyframeTrack( '.quaternion', [ 0, 1 ], [ 0, 0, 0, 1, 0, 1, 0, 0 ] ), new NumberKeyframeTrack( '.scale[x]', [ 0, 1 ], [ 1, 2 ] ) ] );

	const ops = [
		h => { if ( h.mx === undefined ) { if ( r() < 0.9 ) return; h.mx = new AnimationMixer( h.o ); h.mx.clipAction( clip ).play(); } h.mx.update( r() ); },
		h => h.o.matrix.decompose( h.o.position, h.o.quaternion, h.o.scale ),
		h => rm().decompose( h.p, h.q, h.s ),
		h => { m.copy( h.o.matrix ); m.decompose( h.p, h.q, h.s ); h.p.y = rv(); h.o.updateMatrix(); },
		h => { h.o.position.set( rv(), rv(), rv() ); h.o.rotation.set( ra(), ra(), ra() ); h.o.scale.setScalar( r() + 0.5 ); h.o.updateMatrix(); },
		h => { h.p.x += 1; h.o.updateMatrix(); },
		h => h.o.updateMatrix(),
		h => h.q.copy( rq() ), h => h.q.slerp( rq(), r() ), h => h.q.multiply( rq() ), h => h.q.identity(),
		h => h.q.set( r(), r(), r(), r() ), h => { h.q.x = r(); }, h => h.q.fromArray( [ r(), r(), r(), r() ] ), h => h.q.setFromAxisAngle( v.set( 0, 1, 0 ), Math.PI / 2 ),
		h => h.q.setFromEuler( new Euler( ra(), ra(), ra(), pick( ORDERS ) ) ),
		h => { h.e.x += 0.1; }, h => { h.e.y = ra(); }, h => { h.e.order = pick( ORDERS ); }, h => h.e.set( ra(), ra(), ra(), pick( ORDERS ) ),
		h => h.e.reorder( pick( ORDERS ) ), h => h.e.copy( pick( all ).e ), h => h.e.setFromQuaternion( rq() ), h => h.e.setFromVector3( v.set( ra(), ra(), ra() ) ), h => h.e.fromArray( [ ra(), ra(), ra() ] ),
		h => h.q.copy( pick( all ).q ), h => h.p.copy( pick( all ).p ), h => h.p.applyQuaternion( pick( all ).q ), h => h.p.applyEuler( pick( all ).e ),
		h => { const c = v.set( rv(), rv(), rv() ); h.o.lookAt( c ); }, h => h.o.rotateX( r() ), h => h.o.translateZ( rv() ), h => h.o.applyMatrix4( rm() ), h => h.o.setRotationFromMatrix( m.makeRotationY( r() ) ),
		h => { h.o.matrix.elements[ int( 16 ) ] = rv(); }, h => { if ( h.m !== null ) h.m.copy( rm() ); }, h => { h.m = h.o.matrix; }, h => { h.w = h.o.matrixWorld; }, h => { if ( h.w !== null ) h.w.elements[ 13 ] = rv(); },
		h => { h.o.matrixAutoUpdate = ! h.o.matrixAutoUpdate; }, h => { h.o.matrixWorldAutoUpdate = ! h.o.matrixWorldAutoUpdate; },
		h => { h.o.updateMatrix(); h.o.matrix.elements[ 12 ] = rv(); }, h => { h.o.updateMatrix(); h.o.matrixAutoUpdate = false; }, h => { h.o.matrixAutoUpdate = false; h.p.x = rv(); h.o.updateMatrix(); h.p.x = rv(); h.o.updateMatrixWorld(); },
		h => { h.o.updateMatrix(); h.o.updateMatrixWorld(); }, h => h.o.updateMatrixWorld( true ), h => h.o.updateWorldMatrix( true, false ),
		h => { h.o.pivot = r() < 0.5 ? null : new Vector3( rv(), rv(), rv() ); },
		h => { if ( r() < 0.2 ) { h.m = h.o.matrix = rm(); } }, h => { if ( r() < 0.1 ) h.w = h.o.matrixWorld = new Matrix4(); },
		h => stage.add( h.o ), h => scene.add( h.o ), h => h.o.removeFromParent(), h => { if ( h.o.parent === null ) stage.attach( h.o ); },
		h => { const k = pick( all ); if ( k !== h && k.o.type === h.o.type ) h.o.copy( k.o, false ); }, h => { const c = h.o.clone( false ); record( 'clone', [ c.rotation.x, c.rotation.y, c.rotation.z, c.matrix.elements[ 0 ], c.matrix.elements[ 12 ] ] ); },
		// not once a mixer drives it: the anim organ looks at the callback when it binds, not later (trunk 152fbdf too; inst-regression.md)
		h => { if ( h.mx === undefined ) h.q._onChange( pick( [ h.q._onChangeCallback, () => { h.calls ++; } ] ) ); },
		h => { if ( r() < 0.3 ) { const f = h.e._onChangeCallback; if ( h.own === undefined ) h.own = f; h.e._onChange( pick( [ h.own, h.own, () => { h.calls ++; } ] ) ); } },
		() => { stage.position.x = rv(); stage.rotation.y += 0.1; }, () => { if ( all.length < 30 ) make(); }, () => {}
	];

	const reads = [
		h => [ h.e.x, h.e.y, h.e.z, ORDERS.indexOf( h.e.order ) ], h => h.o.rotation.toArray().slice( 0, 3 ), h => new Euler().copy( h.e ).toArray().slice( 0, 3 ), h => [ ...h.e ].slice( 0, 3 ),
		h => h.q.toArray(), h => h.p.toArray(), h => h.s.toArray(), h => h.o.matrix.elements, h => h.m === null ? 0 : h.m.elements, h => h.w === null ? 0 : h.w.elements,
		h => h.o.matrixWorldNeedsUpdate, h => h.o.toJSON().object.matrix, h => h.o.getWorldPosition( v ).toArray(), h => h.o.getWorldQuaternion( q ).toArray(), h => new Quaternion().setFromEuler( h.e ).toArray(), h => h.e.equals( new Euler( h.e.x, h.e.y, h.e.z, h.e.order ) )
	];

	for ( let step = 0; step < 6000; step ++ ) {

		const n = 1 + int( 4 ), h = pick( all );
		for ( let k = 0; k < n; k ++ ) pick( ops )( r() < 0.8 ? h : pick( all ) );
		record( 'read ' + step, pick( reads )( h ) );
		if ( r() < 0.1 ) scene.updateMatrixWorld( r() < 0.2 );
		if ( step % 200 === 199 ) for ( const g of all ) for ( let k = 0; k < reads.length; k ++ ) record( `all ${step} ${k}`, reads[ k ]( g ) );

	}

	record( 'calls', all.map( h => h.calls ) );

}
