// Direct edits of `children` (and `parent`) for the first-touch programs: run.mjs --kids. A program from program.mjs gets
// ops that edit the arrays behind three's back, at random places: between frames, in hooks, in update methods, on scenes, groups
// and leaves, in one scene or between the two. The generator's own random numbers are not touched, so seed N without --kids
// stays what it was.
import { rngOf } from './program.mjs';
import { toRaw } from './own.mjs';

const some = ( ops, f ) => ops.some( o => f( o ) || o.body && some( o.body, f ) );
const HOW = [ 'empty', 'cut', 'new', 'filter', 'splice', 'splice', 'push', 'push', 'push', 'adopt', 'adopt', 'adopt', 'put', 'put', 'putadopt', 'flip', 'swap', 'swap', 'twice', 'copy', 'set', 'same', 'hold', 'held', 'held', 'parent', 'orphan', 'share', 'both', 'null' ];

export function addKids( p ) {

	const rng = rngOf( p.seed ^ 0x5eed1e55 ), int = n => Math.floor( rng() * n ), coin = q => rng() < q, pick = a => a[ int( a.length ) ];
	const objs = [], held = new Map();
	( function f( ops ) { for ( const o of ops ) { if ( o.op === 'obj' || o.op === 'clone' ) { objs.push( o.id ); if ( o.parent ) held.set( o.parent, ( held.get( o.parent ) || 0 ) + 1 ); } if ( o.body ) f( o.body ); } } )( p.ops );
	const parents = [ ...held.keys() ], scenes = [ 's0', 's0', 's1' ];
	// levels of a LOD put elsewhere are a known difference (B3, lod-level-elsewhere)
	const isLevel = id => some( p.ops, o => o.op === 'lod' && o.child === id || o.id === id && some( p.ops, q => q.id === o.parent && q.kind === 'lod' ) );
	const movable = objs.filter( id => id[ 0 ] === 'o' && ! isLevel( id ) );
	if ( movable.length === 0 ) return p;

	const op = () => ( { op: 'kids', on: coin( 0.35 ) ? pick( scenes ) : coin( 0.7 ) ? pick( parents ) : pick( movable ), how: pick( HOW ), child: pick( movable ), other: pick( movable ), k: int( 6 ), n: 1 + int( 3 ) } );
	const put = ( ops, at ) => { const o = op(); ops.splice( at, 0, o ); if ( o.how === 'null' && ops === p.ops ) { const r = ops.findIndex( ( q, i ) => i > at && q.op === 'render' ); if ( r >= 0 ) ops.splice( r + 1, 0, { op: 'kids', on: o.on, how: 'compact' } ); } };

	const first = p.ops.findIndex( o => o.op === 'render' );
	if ( first < 0 ) return p;
	// in the hooks the program has
	for ( const o of p.ops ) if ( o.op === 'hook' && o.body && coin( 0.4 ) ) put( o.body, int( o.body.length + 1 ) );
	// hooks of its own: an override that edits arrays, at its first call or a later one
	for ( let i = int( 3 ); i > 0; i -- ) p.ops.splice( first + int( p.ops.length - first - 1 ), 0, { op: 'hook', on: pick( movable ), point: pick( [ 'updateMatrixWorld', 'updateMatrixWorld', 'updateMatrixWorld', 'updateMatrix', 'onBeforeRender', 'onBeforeShadow' ] ), nth: 1 + int( 3 ), when: coin( 0.5 ) ? 'pre' : 'post', body: Array.from( { length: 1 + int( 2 ) }, op ) } );
	if ( coin( 0.3 ) ) p.ops.splice( first, 0, { op: 'hook', on: pick( [ 's0', 's0', 's1' ] ), point: 'onBeforeRender', nth: 1 + int( 3 ), when: 'pre', body: [ op() ] } );
	// between the frames, each followed by a render, so that nothing else has to happen for it to be seen
	for ( let i = 2 + int( 5 ); i > 0; i -- ) {

		const at = first + 1 + int( p.ops.length - first - 1 );
		put( p.ops, at );
		if ( coin( 0.5 ) ) p.ops.splice( at + 1, 0, { op: 'render', on: 's0', cam: 'c0' } );

	}

	return p;

}

// is `b` below `a` ( or a itself ), by the arrays? three's own traverse: it does not count as reading them
// (two objects made to share one array are one place in the tree, or a push into it could close a circle)
const sharing = new WeakMap();
export function reaches( a, b ) { b = toRaw( b ); let r = false; const s = sharing.get( b ) || []; try { a.traverse( o => { o = toRaw( o ); if ( o === b || s.includes( o ) ) r = true; } ); } catch ( e ) { return true; } return r; }
function above( a, b ) { a = toRaw( a ); for ( let n = b; n; n = n.parent ) if ( toRaw( n ) === a ) return true; return false; }

/** The op, for world.mjs. Arrays are read only by the op that edits them: the read is part of what is tested. */
export function kids( W, op, t ) {

	const c = W.get( op.child ), d = W.get( op.other ), may = x => x && x.isObject3D && toRaw( x ) !== toRaw( t ) && ! x.isScene && ! reaches( x, t );
	const a = W.kidsHeld || ( W.kidsHeld = [] );

	switch ( op.how ) {

		case 'empty': t.children.length = 0; break;
		case 'cut': if ( t.children.length > op.k ) t.children.length = op.k; break;
		case 'new': t.children = []; break;
		case 'filter': t.children = t.children.filter( ( o, i ) => i % 2 === op.k % 2 ); break;
		case 'splice': t.children.splice( op.k, op.n ); break;
		case 'push': if ( may( c ) ) t.children.push( c ); break; // parent says otherwise
		case 'adopt': if ( may( c ) && ! above( c, t ) ) { c.parent = t; t.children.push( c ); } break;
		case 'put': if ( may( c ) && t.children.length > 0 ) t.children[ op.k % t.children.length ] = c; break;
		case 'putadopt': if ( may( c ) && ! above( c, t ) && t.children.length > 0 ) { t.children[ op.k % t.children.length ] = c; c.parent = t; } break;
		case 'flip': t.children.reverse(); break;
		case 'swap': { const l = t.children, i = op.k % l.length, j = l.length - 1; if ( j > 0 ) { const x = l[ i ]; l[ i ] = l[ j ]; l[ j ] = x; } break; }
		case 'twice': if ( t.children.length > 0 ) t.children.splice( op.n, 0, t.children[ op.k % t.children.length ] ); break;
		case 'copy': t.children = t.children.slice(); break;
		case 'set': t.children = [ c, d ].filter( may ); break;
		case 'same': { const l = t.children; if ( l.length > 0 ) l[ op.k % l.length ] = l[ op.k % l.length ]; break; }
		case 'hold': a.push( t.children ); break;
		case 'held': if ( a.length > 0 ) { const l = a[ op.k % a.length ]; if ( op.n === 1 ) l.pop(); else if ( op.n === 2 ) l.shift(); else l.reverse(); } break; // an array read long ago, perhaps no longer anybody's
		case 'parent': if ( c && toRaw( c ) !== toRaw( t ) && ! above( t, c ) ) t.parent = c; break;
		case 'orphan': t.parent = null; break;
		case 'share': if ( may( c ) && ! t.children.some( o => o && reaches( o, c ) ) ) { const s = [ toRaw( c ), toRaw( t ), ...sharing.get( toRaw( c ) ) || [], ...sharing.get( toRaw( t ) ) || [] ]; c.children = t.children; for ( const o of s ) sharing.set( o, s ); } break;
		case 'both': if ( may( c ) ) for ( const s of [ 's0', 's1' ] ) if ( ! reaches( c, W.get( s ) ) ) W.get( s ).children.push( c ); break; // (a cycle ends where the stack does)
		case 'null': t.children.splice( op.k, 0, op.n === 1 ? undefined : null ); break;
		case 'compact': t.children = t.children.filter( Boolean ); break;
		default: throw new Error( 'first-touch: kids ' + op.how );

	}

}
