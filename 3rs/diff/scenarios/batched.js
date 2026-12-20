// organ "batched": BatchedMesh draw lists (cull, sort, multi-draw), bounds and raycasts, InstancedMesh
// bounds and raycasts, the precision and edge cases, and the kernel memory growing in the middle of a
// frame loop. The cases are those of 3rs/bench/batched/diff.mjs (which also compares against a pristine
// r187 tree when given one); here each side runs them alone and records what they produce.
import { runAll, growthCase, setTap } from '../../bench/batched/diff.mjs';

export const name = 'batched';

export function run( { THREE, record, side, seed, slab } ) {

	setTap( ( label, v ) => {

		if ( Array.isArray( v ) && v.some( e => typeof e === 'string' ) ) { // an edge case records what was thrown

			record( label + ' (text)', v.filter( e => typeof e === 'string' ).join( ' | ' ) );
			v = v.map( e => typeof e === 'string' ? null : e );

		}

		record( label, v );

	} );

	try {

		const impls = [ { name: side, T: THREE, off: null } ];
		const log = () => {};
		runAll( impls, log, { sizes: [ 1000, 3000, 10000 ], seed: 1 + ( seed >>> 0 ) % 1000 } );
		const fails = growthCase( impls, log, { slab, wasm: side === 'B', frames: 24 } );
		record( 'growth self-checks', fails.join( ' | ' ) ); // the stock side has none: any text here is a mismatch

	} finally {

		setTap( null );

	}

}
