// Organ `solids` while the shared memory grows: every builder and edge extractor started with the memory filled to the brim, so
// that its own allocation grows it (and, in the default growth mode, detaches every typed array over the old buffer), and user
// getters that grow it while a builder reads its input. A page of its own, as growth-stress.js is at its memory cap. Growth is
// forced on side B only; the outputs are compared with stock bit for bit.
import { coverage } from '../../../src/wasm/solids.js';

export const name = 'solids-growth';

const CAP = 512 * 1048576; // each growth is at least a quarter; the self-checks hold for the growths below this

export async function run( { THREE: T, record, side, slab: slabNs } ) {

	const S = slabNs.slab, forcing = side === 'B' && S.growable && S.growth === 'grow';
	const fails = [];
	let forced = 0;

	const geo = ( label, g ) => {

		for ( const n in g.attributes ) record( `${label} ${n}`, g.attributes[ n ].array );
		record( `${label} index`, g.index === null ? null : g.index.array );

	};

	const fill = () => { const room = S.buffer.byteLength - S.alloc( 0 ) - 8; if ( room > 0 ) S.alloc( room ); };

	// fn() with the memory full; it must have grown the memory and run in the kernel
	const brim = ( label, fn ) => {

		const force = forcing && S.buffer.byteLength < CAP;
		if ( force ) fill();
		const g = S.generation, h = coverage.handled, out = fn();
		if ( side === 'B' && coverage.handled === h ) fails.push( label + ': not in the kernel' );
		if ( force ) { forced ++; if ( S.generation === g ) fails.push( label + ': did not grow' ); }
		return out;

	};

	const points = n => Array.from( { length: n }, ( _, i ) => new T.Vector2( 1 + Math.sin( i ) * 0.5, i ) );

	// over 1 MB each, a size class larger than the block the one before gave back
	geo( 'lathe', brim( 'lathe', () => new T.LatheGeometry( points( 5 ), 9000 ) ) );
	const knot = brim( 'knot', () => new T.TorusKnotGeometry( 1, 0.3, 1500, 60 ) );
	geo( 'knot', knot );
	geo( 'wireframe', brim( 'wireframe', () => new T.WireframeGeometry( knot ) ) );
	geo( 'polyhedron', brim( 'polyhedron', () => new T.IcosahedronGeometry( 1, 150 ) ) );
	const curves = new T.CurvePath();
	for ( let i = 0; i < 4; i ++ ) curves.add( new T.QuadraticBezierCurve( new T.Vector2( i, 0 ), new T.Vector2( i + 0.5, 2 ), new T.Vector2( i + 1, 0 ) ) );
	if ( forcing ) fill();
	record( 'spaced', curves.getSpacedPoints( 3000 ).map( p => p.toArray() ) );

	// a getter that grows the memory (and builds a shape of its own) while the builder reads
	const grower = ( o, key ) => {

		let v = o[ key ], reads = 0;
		Object.defineProperty( o, key, { get() { if ( ++ reads === 1 ) { const g = S.generation; if ( forcing ) S.alloc( S.buffer.byteLength - S.alloc( 0 ) + 8 ); if ( forcing && S.generation === g ) fails.push( 'the getter did not grow' ); new T.TorusGeometry( 1, 0.2, 5, 9 ); } return v; }, set( x ) { v = x; } } );

	};

	const p = points( 6 ); grower( p[ 3 ], 'x' );
	geo( 'lathe, growing getter', new T.LatheGeometry( p, 24 ) );
	const line = new T.Path( points( 9 ) ); grower( line.curves[ 4 ].v2, 'y' );
	record( 'spaced, growing getter', line.getSpacedPoints( 300 ).map( q => q.toArray() ) );

	geo( 'edges after', new T.EdgesGeometry( new T.CylinderGeometry( 1, 1, 2, 24, 3 ), 20 ) );
	if ( side === 'B' && forcing === false ) fails.push( `growth was not forced (growth mode ${S.growth})` );
	if ( forcing && forced === 0 ) fails.push( 'no growth was forced' );
	record( 'self-checks', fails.join( ' | ' ) );

}
