// Objects that override updateMatrixWorld and write world matrices themselves, as RectAreaLightHelper does: their own, or a
// child's, sometimes calling super first. The tree pass drives such an object from JS (a "barrier") and does not compute
// what is below it. The case that was wrong: a matrix read for the FIRST time inside the override joined the running pass's
// list of handed-out matrices, and the pass then copied the slab's stale world over what the override had just written.
// So when a matrix is first touched matters here: most are never read before the last frame, and which ones are is random.
export const name = 'matrix-override';

export async function run( { THREE: T, record, rng, int, pick } ) {

	const vec = o => o.set( rng() * 4 - 2, rng() * 4 - 2, rng() * 4 - 2 );

	function overriding( Base ) {

		return class extends Base {

			updateMatrixWorld( force ) {

				const m = this.mode;
				if ( m.superFirst ) super.updateMatrixWorld( force );
				if ( m.scale ) this.scale.set( 2, 3, 1 );
				if ( m.own ) this.matrixWorld.extractRotation( this.light.matrixWorld ).scale( this.scale ).copyPosition( this.light.matrixWorld );
				if ( m.local ) this.matrix.makeTranslation( 1, 2, 3 );
				if ( m.kid ) for ( const c of this.children ) c.matrixWorld.copy( this.matrixWorld );
				if ( m.superLast ) super.updateMatrixWorld( force );

			}

		};

	}

	const Kinds = [ overriding( T.Object3D ), overriding( T.Mesh ), overriding( T.Group ) ];
	const coin = () => rng() < 0.5;

	for ( let t = 0; t < 60; t ++ ) {

		const scene = new T.Scene(), all = [ scene ], light = new T.Object3D();
		vec( light.position ); light.rotation.set( rng(), rng(), rng() );
		if ( coin() ) scene.add( light ); // else it is never updated and stays identity, or comes last
		const n = 3 + int( 9 );

		for ( let i = 0; i < n; i ++ ) {

			const over = rng() < 0.4, o = over ? new ( pick( Kinds ) )() : new T.Object3D();
			if ( over ) { o.light = light; o.mode = { superFirst: rng() < 0.3, scale: coin(), own: rng() < 0.8, local: rng() < 0.2, kid: coin(), superLast: rng() < 0.15 }; }
			vec( o.position ); o.rotation.set( rng(), rng(), rng() );
			if ( rng() < 0.15 ) o.matrixAutoUpdate = false;
			if ( rng() < 0.15 ) o.matrixWorldAutoUpdate = false;
			pick( all ).add( o ); all.push( o );

		}

		if ( light.parent === null ) scene.add( light );
		all.push( light );
		if ( rng() < 0.3 ) pick( all ).matrixWorld;

		for ( let f = 0; f < 4; f ++ ) {

			if ( f > 0 ) { if ( coin() ) vec( pick( all ).position ); if ( rng() < 0.3 ) vec( light.position ); }
			if ( rng() < 0.85 ) scene.updateMatrixWorld( rng() < 0.2 ); else scene.updateWorldMatrix( false, true );
			const o = pick( all );
			if ( rng() < 0.4 ) record( `t${t} f${f} one`, o.matrixWorld );
			if ( rng() < 0.2 ) record( `t${t} f${f} point`, pick( all ).localToWorld( new T.Vector3( 1, 2, 3 ) ) );

		}

		for ( let i = 0; i < all.length; i ++ ) { record( `t${t} world ${i}`, all[ i ].matrixWorld ); record( `t${t} local ${i}`, all[ i ].matrix ); }

	}

}
