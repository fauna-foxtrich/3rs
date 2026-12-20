// What the kernel's takeover of pending objects (src/wasm/slab.js, takeOver) must carry across: state three's own
// code built while the kernel was on its way, in objects whose matrices were never handed out (so nothing but the
// takeover itself can bring them into the slab). Every step reads only through paths that do not hand a matrix out
// (getWorldPosition / getWorldQuaternion / localToWorld use worldOf); the full dump through the public getters
// comes once, at the end. Made for 3rs/diff/async.scenario.mjs (arrival part-way); it means little without one.
// Covers: hand-set local matrices (matrixAutoUpdate off, then updateMatrix), stale worlds (matrixWorldAutoUpdate
// off), pending matrixWorldNeedsUpdate, TRS written since the last update, pivots, reparenting, objects made
// foreign for good by a replaced matrix, and objects born after the arrival.
export const name = 'async-takeover';

export function run( { THREE, rng: r, record, int, pick } ) {

	const { Object3D, Group, Vector3, Quaternion, Matrix4 } = THREE;
	const N = 300, STEPS = 320;
	const nodes = [];
	const scene = new Object3D();
	nodes.push( scene );

	const rv = () => r() * 20 - 10;
	const rq = () => new Quaternion( r() - 0.5, r() - 0.5, r() - 0.5, r() - 0.5 ).normalize();
	const rm = () => new Matrix4().compose( new Vector3( rv(), rv(), rv() ), rq(), new Vector3( 0.5 + r(), 0.5 + r(), 0.5 + r() ) );

	function make() {

		const o = r() < 0.2 ? new Group() : new Object3D();
		o.position.set( rv(), rv(), rv() );
		o.quaternion.copy( rq() );
		o.scale.set( 0.5 + r(), 0.5 + r(), 0.5 + r() );
		return o;

	}

	for ( let i = 1; i < N; i ++ ) {

		const o = make();
		( r() < 0.4 ? nodes[ i - 1 ] : nodes[ int( i ) ] ).add( o );
		nodes.push( o );

	}

	const inSubtree = ( a, b ) => { let p = b; while ( p ) { if ( p === a ) return true; p = p.parent; } return false; };
	const any = () => pick( nodes );
	const notRoot = () => nodes[ 1 + int( nodes.length - 1 ) ];
	const tv = new Vector3(), tq = new Quaternion();

	const ops = [
		[ 12, () => { any().position.x += rv(); } ],
		[ 5, () => { any().quaternion.multiply( rq() ); } ],
		[ 4, () => { any().scale.setScalar( 0.5 + r() ); } ],
		[ 3, () => { any().lookAt( rv(), rv(), rv() ); } ],
		// a hand-set local matrix, never handed out: only takeOver can bring it into the slab
		[ 5, () => { const o = any(); o.matrixAutoUpdate = false; o.position.set( rv(), rv(), rv() ); o.quaternion.copy( rq() ); o.updateMatrix(); } ],
		[ 3, () => { const o = any(); o.matrixAutoUpdate = false; o.position.y += rv(); } ], // TRS moved, local not recomposed
		[ 3, () => { any().matrixAutoUpdate = true; } ],
		[ 3, () => { const o = any(); o.matrixWorldAutoUpdate = ! o.matrixWorldAutoUpdate; } ],
		[ 4, () => { any().matrixWorldNeedsUpdate = true; } ],
		[ 3, () => { any().updateMatrix(); } ],
		[ 3, () => { any().updateMatrixWorld(); } ],
		[ 2, () => { any().updateWorldMatrix( r() < 0.5, r() < 0.5, r() < 0.3 ); } ],
		[ 2, () => { any().pivot = new Vector3( rv(), rv(), rv() ); } ],
		[ 1, () => { any().pivot = null; } ],
		[ 4, () => { const a = notRoot(), b = any(); if ( ! inSubtree( a, b ) ) b.add( a ); } ],
		[ 2, () => { const a = notRoot(), b = any(); if ( ! inSubtree( a, b ) ) b.attach( a ); } ],
		[ 1, () => { notRoot().removeFromParent(); } ],
		[ 1, () => { const a = notRoot(); if ( a.parent === null ) scene.add( a ); } ],
		[ 2, () => { const o = make(); any().add( o ); nodes.push( o ); } ],
		[ 1, () => { const a = notRoot(), b = notRoot(); if ( a.constructor === b.constructor ) a.copy( b, false ); } ],
		[ 0.5, () => { notRoot().matrix = rm(); } ], // foreign for good, before or after the arrival
		[ 0.3, () => { notRoot().matrixWorld = rm(); } ],
		[ 4, () => {} ]
	];

	let total = 0;
	for ( const o of ops ) total += o[ 0 ];
	const draw = () => { let x = r() * total; for ( const o of ops ) { x -= o[ 0 ]; if ( x < 0 ) return o[ 1 ]; } return ops[ ops.length - 1 ][ 1 ]; };

	scene.updateMatrixWorld();

	for ( let step = 0; step < STEPS; step ++ ) {

		const n = r() < 0.1 ? 0 : 1 + int( 5 );
		for ( let k = 0; k < n; k ++ ) draw()();
		const u = r();
		if ( u < 0.7 ) scene.updateMatrixWorld();
		else if ( u < 0.8 ) scene.updateMatrixWorld( true );
		else if ( u < 0.9 ) scene.updateWorldMatrix( false, true );

		// read without handing anything out: world positions / rotations of a sample, and every node's flags
		const out = [];
		for ( let k = 0; k < 24; k ++ ) { const o = any(); o.getWorldPosition( tv ); o.getWorldQuaternion( tq ); out.push( tv.x, tv.y, tv.z, tq.x, tq.y, tq.z, tq.w ); }
		for ( const o of nodes ) out.push( ( o.matrixWorldNeedsUpdate ? 1 : 0 ) | ( o.matrixAutoUpdate ? 2 : 0 ) | ( o.matrixWorldAutoUpdate ? 4 : 0 ) );
		record( 'step ' + step, out );

	}

	// the end: everything, through the public getters
	const all = new Float64Array( nodes.length * 32 );
	for ( let i = 0; i < nodes.length; i ++ ) { all.set( nodes[ i ].matrix.elements, i * 32 ); all.set( nodes[ i ].matrixWorld.elements, i * 32 + 16 ); }
	record( 'final', all );

}
