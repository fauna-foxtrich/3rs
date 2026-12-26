// The part of the kinds differential that runs in the page (diff-kinds.mjs; 3rs/diff/scenarios/cull-kinds.js).
// Returns, per frame, what a user could see of the render: the render lists with every item field, what reaches
// renderBufferDirect, the calls into user code (sort functions with their arguments, overridden methods), the spheres
// and visible flags left behind. base: ids below it (made before the run) come out as - 1, the others relative to it.
import { kindsScene, listsOf } from './scenes-kinds.js';

const num = v => typeof v === 'number' ? ( Number.isNaN( v ) ? 'NaN' : ( Object.is( v, - 0 ) ? '-0' : v ) ) : ( v === null ? 'null' : v );

// (with sortObjects false three leaves in z whatever its scratch vector last held, from any scene: not compared)
export function runKinds( T, renderer, cfg, base = null ) {

	const rel = ( v, k ) => base === null ? v : ( v < base[ k ] ? - 1 : v - base[ k ] );
	const s = kindsScene( T, cfg );
	const frames = [];
	let draws = [], sorts = [], errors = [];

	renderer.renderBufferDirect = ( camera, scene, geometry, material, object, group ) => { draws.push( rel( object.id, 0 ), material ? rel( material.id, 2 ) : - 9, group ? geometry.groups.indexOf( group ) : - 1 ); };
	renderer.sortObjects = cfg.sort !== false;
	const seen = ( a, b ) => { sorts.push( rel( a.id, 0 ), rel( b.id, 0 ), num( a.z ), num( b.z ) ); };
	renderer.setOpaqueSort( cfg.custom ? ( a, b ) => { seen( a, b ); return a.renderOrder - b.renderOrder || a.z - b.z; } : null );
	renderer.setTransparentSort( cfg.custom ? ( a, b ) => { seen( a, b ); return rel( b.id, 0 ) % 5 - rel( a.id, 0 ) % 5; } : null );

	for ( let f = 0; f < cfg.frames; f ++ ) {

		draws = []; sorts = []; s.log.length = 0; errors = [];
		try { renderer.render( s.scene, s.camera ); } catch ( e ) { errors.push( String( e.message ) ); }
		let read; try { read = listsOf( renderer, s.scene, [] ); } catch ( e ) { read = [ 'the lists could not be read: ' + e.message ]; } // a broken item ( a mutant's ) is a difference, not a crash of the test
		const lists = read.map( v => Array.isArray( v ) ? [ rel( v[ 0 ], 0 ), rel( v[ 1 ], 0 ), rel( v[ 2 ], 1 ), v[ 3 ] < 0 ? v[ 3 ] : rel( v[ 3 ], 2 ), v[ 4 ], num( v[ 5 ] ), num( v[ 6 ] ), cfg.sort === false ? 0 : num( v[ 7 ] ), v[ 8 ] ].join( ' ' ) : v );
		frames.push( { lists, draws, sorts, log: s.log.map( v => typeof v === 'number' ? rel( v, 0 ) : v ), state: s.state().map( num ), errors } );
		s.mutate( f );

	}

	return frames;

}
