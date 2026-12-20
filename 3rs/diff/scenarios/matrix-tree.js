// Seeded random tree of 10k nodes with a mix of everything the interface allows: cameras (override
// updateMatrixWorld), pivots, manual matrices, flag toggles, reparenting, mid-tree calls, forced updates.
// Ported from the spike's exactness test.
export const name = 'matrix-tree';

export function snapshot( record, label, nodes ) {

	const out = new Float64Array( nodes.length * 33 );
	for ( let i = 0; i < nodes.length; i ++ ) {

		const o = nodes[ i ];
		out.set( o.matrix.elements, i * 33 );
		out.set( o.matrixWorld.elements, i * 33 + 16 );
		out[ i * 33 + 32 ] = ( o.matrixWorldNeedsUpdate ? 1 : 0 ) | ( o.matrixAutoUpdate ? 2 : 0 ) | ( o.matrixWorldAutoUpdate ? 4 : 0 );

	}

	record( label, out );

}

export function randomize( o, r ) {

	o.position.set( r() * 200 - 100, r() * 200 - 100, r() * 200 - 100 );
	o.rotation.set( r() * 7 - 3.5, r() * 7 - 3.5, r() * 7 - 3.5 );
	o.scale.set( 0.5 + r(), 0.5 + r(), r() < 0.05 ? - 1 - r() : 0.5 + r() );

}

export function run( { THREE, rng: r, record } ) {

	const { Object3D, PerspectiveCamera, Vector3 } = THREE;

	for ( const plain of [ true, false ] ) {

		const N = 10000;
		const nodes = [];
		const scene = new Object3D();
		nodes.push( scene );

		for ( let i = 1; i < N; i ++ ) {

			const o = ( ! plain && r() < 0.01 ) ? new PerspectiveCamera() : new Object3D();
			randomize( o, r );
			const pick = r();
			const parent = pick < 0.3 ? nodes[ i - 1 ] : nodes[ Math.floor( r() * i ) ];
			parent.add( o );
			if ( ! plain ) {

				const k = r();
				if ( k < 0.02 ) { o.matrixAutoUpdate = false; o.matrix.makeRotationY( r() ).setPosition( r(), r(), r() ); }
				else if ( k < 0.03 ) { o.matrixWorldAutoUpdate = false; o.matrixWorld.makeTranslation( r(), r(), r() ); }
				else if ( k < 0.04 ) { o.pivot = new Vector3( r(), r(), r() ); }

			}

			nodes.push( o );

		}

		scene.updateMatrixWorld();
		snapshot( record, `${plain ? 'plain' : 'mixed'} initial`, nodes );

		for ( let frame = 0; frame < 5; frame ++ ) {

			for ( let i = 0; i < N; i ++ ) {

				if ( r() < 0.1 ) {

					const o = nodes[ i ];
					randomize( o, r );
					if ( ! plain && ! o.matrixAutoUpdate && r() < 0.5 ) { o.matrix.makeRotationX( r() ); if ( r() < 0.5 ) o.matrixWorldNeedsUpdate = true; }
					if ( ! plain && ! o.matrixWorldAutoUpdate ) o.matrixWorld.makeTranslation( r(), r(), r() );

				}

			}

			if ( ! plain && frame === 2 ) { // reparent a batch, toggle flags

				for ( let j = 0; j < 200; j ++ ) {

					const a = nodes[ 1 + Math.floor( r() * ( N - 1 ) ) ], b = nodes[ Math.floor( r() * N ) ];
					let p = b, cyc = false; while ( p ) { if ( p === a ) { cyc = true; break; } p = p.parent; }
					if ( ! cyc ) b.add( a );

				}

				for ( let j = 0; j < 100; j ++ ) { const o = nodes[ Math.floor( r() * N ) ]; o.matrixAutoUpdate = ! o.matrixAutoUpdate; }

			}

			if ( ! plain && frame === 3 ) nodes[ 1 + Math.floor( r() * 50 ) ].updateMatrixWorld( true ); // mid-tree call
			scene.updateMatrixWorld( frame === 4 );
			snapshot( record, `${plain ? 'plain' : 'mixed'} frame ${frame}`, nodes );

		}

	}

}
