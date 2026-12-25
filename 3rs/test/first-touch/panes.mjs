// Glass and material arrays for the first-touch programs: run.mjs --panes, and one program in four of --mix. A third of the materials are transparent
// and DoubleSide (three draws such an object twice and asks for its program each time: src/wasm/programs.js), half of the meshes have an array of materials on
// geometries with groups (src/wasm/submit.js, shadow.js), and both change between frames and in hooks. The generator's own numbers are not touched.
import { rngOf } from './program.mjs';

export function addPanes( p ) {

	const rng = rngOf( p.seed ^ 0x61a55e5 ), int = n => Math.floor( rng() * n ), coin = q => rng() < q, pick = a => a[ int( a.length ) ];
	const geos = [], mats = [], meshes = [], first = p.ops.findIndex( o => o.op === 'render' );
	if ( first < 0 ) return p;
	const group = on => ( { op: 'group', on, a: coin( 0.05 ) ? 1.5 : 3 * int( 6 ), n: 3 * ( 1 + int( 8 ) ), m: int( 3 ) } );
	const list = () => coin( 0.4 ) ? [ pick( mats ) ] : Array.from( { length: 2 + int( 2 ) }, () => pick( mats ) );
	const start = p.ops.slice( 0, first ), out = [];
	for ( const o of start ) {

		if ( o.op === 'mat' && ! [ 'line', 'points', 'sprite' ].includes( o.type ) ) { mats.push( o.id ); if ( coin( 0.35 ) ) { o.transparent = true; o.side = 2; } }
		if ( o.op === 'obj' && [ 'mesh', 'instanced', 'skinned' ].includes( o.kind ) ) { meshes.push( o.id ); if ( mats.length > 0 && coin( 0.5 ) ) o.mat = coin( 0.3 ) ? [ o.mat[ 0 ], o.mat[ 0 ] ] : [ o.mat[ 0 ], ...list() ]; }
		out.push( o );
		if ( o.op === 'geo' ) { geos.push( o.id ); if ( coin( 0.6 ) ) { out.push( { op: 'group', on: o.id, a: 0, n: 0, m: 0 } ); for ( let i = 1 + int( 3 ); i > 0; i -- ) out.push( group( o.id ) ); } }

	}
	if ( mats.length === 0 || meshes.length === 0 ) return p;
	p.ops.splice( 0, first, ...out );
	const at0 = out.length;

	const op = () => {

		const w = int( 10 );
		if ( w < 4 ) return { op: 'grp', on: pick( geos ), how: pick( [ 'start', 'count', 'count', 'open', 'slot', 'pop', 'new' ] ), k: int( 4 ), n: coin( 0.05 ) ? 4.5 : 3 * int( 7 ) };
		if ( w < 5 ) return { op: 'setmat', on: pick( meshes ), mat: list() };
		if ( w < 6 ) return { op: 'matslot', on: pick( meshes ), mat: [ pick( mats ) ], k: int( 2 ) };
		return { op: 'matprop', on: pick( mats ), ...pick( [ { prop: 'side', v: int( 3 ) }, { prop: 'transparent', v: coin( 0.7 ) }, { prop: 'forceSinglePass', v: coin( 0.3 ) }, { prop: 'flatShading', v: coin( 0.5 ) }, { prop: 'fog', v: coin( 0.5 ) }, { prop: 'alphaTest', v: coin( 0.5 ) ? 0.5 : 0 }, { prop: 'visible', v: coin( 0.7 ) }, { prop: 'wireframe', v: coin( 0.3 ) }, { prop: 'dithering', v: coin( 0.5 ) } ] ), needs: coin( 0.4 ) };

	};
	for ( const o of p.ops ) if ( o.op === 'hook' && o.body && coin( 0.4 ) ) o.body.splice( int( o.body.length + 1 ), 0, op() );
	for ( let i = int( 3 ); i > 0; i -- ) p.ops.splice( at0 + int( p.ops.length - at0 ), 0, { op: 'hook', on: pick( meshes ), point: pick( [ 'onBeforeRender', 'onBeforeRender', 'onAfterRender', 'onBeforeShadow' ] ), nth: 1 + int( 3 ), when: 'pre', body: Array.from( { length: 1 + int( 2 ) }, op ) } );
	for ( let i = 3 + int( 5 ); i > 0; i -- ) {

		const at = at0 + 1 + int( p.ops.length - at0 );
		p.ops.splice( at, 0, op() );
		if ( coin( 0.6 ) ) p.ops.splice( at + 1, 0, { op: 'render', on: 's0', cam: 'c0' } );

	}

	// a render from inside the two functions three calls while it finds a material's program: at its first draw, or when it asks again
	for ( let i = coin( 0.5 ) ? 1 + int( 2 ) : 0; i > 0; i -- ) {

		const on = pick( mats ), early = coin( 0.6 ), at = early ? at0 : at0 + int( p.ops.length - at0 ), body = [ { op: 'render', on: 's0', cam: 'c0', rt: coin( 0.6 ) ? 1 : undefined } ];
		if ( coin( 0.3 ) ) body.splice( int( 2 ), 0, op() );
		p.ops.splice( at, 0, { op: 'hook', on, point: pick( [ 'onBeforeCompile', 'customProgramCacheKey', 'customProgramCacheKey' ] ), nth: early ? 1 : 1 + int( 3 ), when: coin() ? 'pre' : 'post', body } );
		if ( coin( 0.5 ) ) p.ops.splice( at + 2 + int( p.ops.length - at - 1 ), 0, { op: 'dispose', on } );

	}

	return p;

}

/** The op, for world.mjs: a group of a geometry changed in place. */
export function grp( W, op, t ) {

	const l = t.groups, g = l && l[ op.k % l.length ];
	if ( op.how === 'new' ) t.groups = l.map( g => ( { ...g } ) );
	else if ( g === undefined ) return;
	else if ( op.how === 'start' ) g.start = op.n; else if ( op.how === 'count' ) g.count = op.n; else if ( op.how === 'open' ) g.count = Infinity;
	else if ( op.how === 'slot' ) g.materialIndex = op.n / 3 | 0; else l.pop();

}
