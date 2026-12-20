// Adversarial scenario for the seam's dirty tracking: a few hundred nodes, a few hundred steps, each step a
// handful of random operations drawn from everything three's interface allows to touch a transform, then
// (usually) an update, then a full dump of every node's local matrix, world matrix and flags.
// Includes what dirty tracking must not get wrong: writes to matrix.elements / matrixWorld.elements of
// auto-updated nodes, writes through references taken long before, updateMatrix() / updateWorldMatrix() by
// hand, flag flips, reparenting, pivots, replaced matrices, cameras, mid-tree and forced updates, and steps
// where nothing at all happens.
export const name = 'matrix-dirty';

export function run( { THREE, rng: r, record, int, pick, slab } ) {

	const { Object3D, PerspectiveCamera, OrthographicCamera, Group, Vector3, Quaternion, Matrix4, Euler } = THREE;
	const N = 260, STEPS = 420;
	const nodes = [];
	const scene = new Object3D();
	nodes.push( scene );

	const rv = () => r() * 20 - 10;
	const rq = () => new Quaternion( r() - 0.5, r() - 0.5, r() - 0.5, r() - 0.5 ).normalize();
	const rm = () => new Matrix4().compose( new Vector3( rv(), rv(), rv() ), rq(), new Vector3( 0.5 + r(), 0.5 + r(), 0.5 + r() ) );

	function make() {

		const k = r();
		const o = k < 0.04 ? new PerspectiveCamera() : k < 0.06 ? new OrthographicCamera() : k < 0.2 ? new Group() : new Object3D();
		o.position.set( rv(), rv(), rv() );
		o.rotation.set( r() * 7 - 3.5, r() * 7 - 3.5, r() * 7 - 3.5 );
		o.scale.set( 0.5 + r(), 0.5 + r(), r() < 0.05 ? - 1 - r() : 0.5 + r() );
		return o;

	}

	for ( let i = 1; i < N; i ++ ) {

		const o = make();
		( r() < 0.35 ? nodes[ i - 1 ] : nodes[ int( i ) ] ).add( o );
		nodes.push( o );

	}

	// references taken once and written through much later, without going back to the object
	const held = [];
	for ( let i = 0; i < 40; i ++ ) { const o = pick( nodes ); held.push( { o, m: o.matrix, w: o.matrixWorld, me: o.matrix.elements, we: o.matrixWorld.elements } ); }

	const inSubtree = ( a, b ) => { let p = b; while ( p ) { if ( p === a ) return true; p = p.parent; } return false; }; // is b under a?
	const any = () => pick( nodes );
	const notRoot = () => nodes[ 1 + int( nodes.length - 1 ) ];
	const tmpV = new Vector3(), tmpQ = new Quaternion();

	const ops = [
		// --- ordinary transform writes
		[ 14, () => { any().position.x += rv(); } ],
		[ 6, () => { any().position.set( rv(), rv(), rv() ); } ],
		[ 6, () => { any().rotation.y += r(); } ],
		[ 3, () => { any().rotation.set( r(), r(), r(), pick( [ 'XYZ', 'YXZ', 'ZYX' ] ) ); } ],
		[ 4, () => { any().quaternion.multiply( rq() ); } ],
		[ 3, () => { any().quaternion.copy( rq() ); } ],
		[ 3, () => { any().scale.setScalar( 0.5 + r() ); } ],
		[ 2, () => { any().scale.z *= - 1; } ],
		[ 2, () => { any().translateX( rv() ); } ],
		[ 2, () => { any().rotateOnAxis( new Vector3( 0, 1, 0 ), r() ); } ],
		[ 2, () => { any().rotateOnWorldAxis( new Vector3( 1, 0, 0 ), r() ); } ],
		[ 2, () => { any().applyQuaternion( rq() ); } ],
		[ 2, () => { any().applyMatrix4( rm() ); } ],
		[ 3, () => { any().lookAt( rv(), rv(), rv() ); } ],
		[ 1, () => { any().setRotationFromEuler( new Euler( r(), r(), r() ) ); } ],
		[ 1, () => { any().position.copy( any().position ); } ],
		[ 1, () => { const o = any(); o.position.x = o.position.x; } ], // a write that changes nothing
		// --- flags
		[ 4, () => { const o = any(); o.matrixAutoUpdate = ! o.matrixAutoUpdate; } ],
		[ 3, () => { const o = any(); o.matrixWorldAutoUpdate = ! o.matrixWorldAutoUpdate; } ],
		[ 4, () => { any().matrixWorldNeedsUpdate = true; } ],
		[ 1, () => { any().matrixWorldNeedsUpdate = false; } ],
		[ 1, () => { scene.matrixAutoUpdate = ! scene.matrixAutoUpdate; } ],
		[ 1, () => { scene.matrixWorldAutoUpdate = ! scene.matrixWorldAutoUpdate; } ],
		// --- writing matrices directly
		[ 4, () => { any().matrix.elements[ 12 + int( 3 ) ] = rv(); } ], // "rogue" on auto nodes: stock overwrites it at the next update
		[ 3, () => { any().matrix.copy( rm() ); } ],
		[ 3, () => { const o = any(); o.matrix.copy( rm() ); o.matrixWorldNeedsUpdate = true; } ],
		[ 3, () => { const o = any(); o.matrixAutoUpdate = false; o.matrix.makeRotationX( r() ).setPosition( rv(), rv(), rv() ); } ],
		[ 4, () => { any().matrixWorld.elements[ int( 16 ) ] = rv(); } ],
		[ 3, () => { any().matrixWorld.copy( rm() ); } ],
		[ 2, () => { any().matrixWorld.multiply( rm() ); } ], // accumulates if it is not overwritten
		[ 2, () => { const o = any(); o.matrixWorldAutoUpdate = false; o.matrixWorld.makeTranslation( rv(), rv(), rv() ); } ],
		[ 4, () => { pick( held ).me[ 12 ] = rv(); } ],
		[ 4, () => { pick( held ).we[ int( 16 ) ] = rv(); } ],
		[ 2, () => { pick( held ).m.premultiply( rm() ); } ],
		[ 2, () => { pick( held ).w.copy( rm() ); } ],
		[ 1, () => { const h = pick( held ); h.we[ 13 ] = rv(); const c = h.o.children[ 0 ]; if ( c ) c.updateMatrixWorld(); } ], // child computed against a scribbled parent
		[ 1, () => { const h = pick( held ); const keep = h.w.clone(); h.w.copy( rm() ); const c = h.o.children[ 0 ]; if ( c ) c.updateWorldMatrix( false, true ); h.w.copy( keep ); } ], // ... and the scribble undone
		// --- updates by hand
		[ 5, () => { any().updateMatrix(); } ],
		[ 2, () => { const o = any(); o.updateMatrix(); o.matrixWorldNeedsUpdate = false; } ],
		[ 4, () => { any().updateMatrixWorld(); } ],
		[ 2, () => { any().updateMatrixWorld( true ); } ],
		[ 4, () => { any().updateWorldMatrix( r() < 0.5, r() < 0.5 ); } ],
		[ 2, () => { any().updateWorldMatrix( r() < 0.5, r() < 0.5, true ); } ],
		// --- reads that must not change anything
		[ 3, () => { record( 'getWorldPosition', any().getWorldPosition( tmpV ) ); } ],
		[ 1, () => { record( 'getWorldQuaternion', any().getWorldQuaternion( tmpQ ) ); } ],
		[ 1, () => { record( 'getWorldScale', any().getWorldScale( tmpV ) ); } ],
		[ 1, () => { record( 'getWorldDirection', any().getWorldDirection( tmpV ) ); } ],
		[ 1, () => { record( 'localToWorld', any().localToWorld( tmpV.set( 1, 2, 3 ) ) ); } ],
		[ 1, () => { record( 'worldToLocal', any().worldToLocal( tmpV.set( 1, 2, 3 ) ) ); } ],
		[ 2, () => { record( 'read world', any().matrixWorld ); } ],
		[ 1, () => { record( 'read local', any().matrix ); } ],
		// --- topology
		[ 5, () => { const a = notRoot(), b = any(); if ( ! inSubtree( a, b ) ) b.add( a ); } ],
		[ 3, () => { const a = notRoot(), b = any(); if ( ! inSubtree( a, b ) ) b.attach( a ); } ],
		[ 2, () => { const a = notRoot(); a.removeFromParent(); } ], // detached: it and its subtree are not updated by the scene any more
		[ 2, () => { const a = notRoot(); if ( a.parent === null ) scene.add( a ); } ],
		[ 1, () => { const a = notRoot(); const p = a.parent; if ( p ) { p.remove( a ); p.add( a ); } } ],
		[ 1, () => { const a = notRoot(); if ( a.children.length > 0 && a.children.length < 4 ) { const kids = a.children.slice(); a.clear(); for ( const k of kids ) scene.add( k ); } } ],
		[ 2, () => { const o = make(); any().add( o ); nodes.push( o ); } ],
		[ 1, () => { const o = any().clone( false ); any().add( o ); nodes.push( o ); } ],
		[ 1, () => { const a = notRoot(), b = notRoot(); if ( a.constructor === b.constructor ) a.copy( b, false ); } ],
		// --- escape hatches
		[ 2, () => { any().pivot = new Vector3( rv(), rv(), rv() ); } ],
		[ 2, () => { any().pivot = null; } ],
		[ 1, () => { notRoot().matrix = rm(); } ],
		[ 1, () => { const a = notRoot(), b = any(); if ( a !== b ) { a.matrix = b.matrixWorld; a.matrixAutoUpdate = false; } } ], // what the helpers do
		[ 1, () => { notRoot().matrixWorld = new Matrix4(); } ],
		[ 1, () => { const o = notRoot(); o.updateMatrixWorld = function ( force ) { Object3D.prototype.updateMatrixWorld.call( this, force ); this.userData.calls = ( this.userData.calls || 0 ) + 1; }; } ],
		// --- nothing
		[ 6, () => {} ],
	];

	let total = 0;
	for ( const o of ops ) total += o[ 0 ];
	const debug = globalThis.__3RS_DIFF_DEBUG === true; // dump after every step and log which operations ran
	const check = globalThis.__3RS_DIFF_CHECK; // debugging hook: ( nodes, step, log ) after every step
	const log = [];
	const draw = () => { let x = r() * total; for ( const o of ops ) { x -= o[ 0 ]; if ( x < 0 ) { if ( debug || check ) log.push( o[ 1 ].toString().slice( 6, 110 ) ); return o[ 1 ]; } } return ops[ ops.length - 1 ][ 1 ]; };

	function snapshot( label ) {

		const out = new Float64Array( nodes.length * 34 );
		for ( let i = 0; i < nodes.length; i ++ ) {

			const o = nodes[ i ];
			out.set( o.matrix.elements, i * 34 );
			out.set( o.matrixWorld.elements, i * 34 + 16 );
			out[ i * 34 + 32 ] = ( o.matrixWorldNeedsUpdate ? 1 : 0 ) | ( o.matrixAutoUpdate ? 2 : 0 ) | ( o.matrixWorldAutoUpdate ? 4 : 0 );
			out[ i * 34 + 33 ] = o.isCamera ? o.matrixWorldInverse.elements[ 12 ] : ( o.userData.calls || 0 );

		}

		record( label, out );

	}

	scene.updateMatrixWorld();

	// the dump itself reads every matrix through the public getters, which the seam must treat as "may be written
	// from now on". Half of the run therefore dumps rarely, so that most nodes stay unexposed for long stretches.
	for ( let step = 0; step < STEPS; step ++ ) {

		const quietPhase = step < STEPS / 2 && ! debug;
		const n = r() < 0.15 ? 0 : 1 + int( 5 );
		for ( let k = 0; k < n; k ++ ) draw()();
		const u = r();
		if ( u < 0.7 ) scene.updateMatrixWorld();
		else if ( u < 0.8 ) scene.updateMatrixWorld( true );
		else if ( u < 0.85 ) scene.updateWorldMatrix( false, true );
		if ( debug ) { console.log( step, u.toFixed( 2 ), log.join( ' ;; ' ) ); log.length = 0; }
		if ( check ) { check( nodes, step, log, u ); log.length = 0; }
		if ( debug && globalThis.__3RS_DIFF_STOP && globalThis.__3RS_DIFF_STOP[ 0 ] === step ) {

			let o = nodes[ globalThis.__3RS_DIFF_STOP[ 1 ] ]; const chain = [];
			while ( o ) { chain.push( `#${nodes.indexOf( o )} ${o.type}${o.pivot ? ' pivot' : ''} auto${+ o.matrixAutoUpdate} wauto${+ o.matrixWorldAutoUpdate} needs${+ o.matrixWorldNeedsUpdate} flags=${slab.kF && o[ slab.kF ] !== undefined ? slab.FLAG_BYTES[ o[ slab.kF ] ] : '-'} foreign=${String( o[ slab.kForeign ] )} own=${Object.keys( o ).filter( k => k.startsWith( 'update' ) )} w12=${o.matrixWorld.elements[ 12 ]} l12=${o.matrix.elements[ 12 ]}` ); o = o.parent; }
			console.log( 'STOP\n  ' + chain.join( '\n  ' ) );

		}
		if ( ! quietPhase || step % 30 === 29 ) snapshot( 'step ' + step );
		else record( 'probe ' + step, [ any().getWorldPosition( tmpV ).x, any().getWorldPosition( tmpV ).y ] );

	}

	snapshot( 'final' );

}
