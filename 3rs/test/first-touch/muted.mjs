// Objects taken out of the picking the way react-three-fiber apps do it, raycast={ () => null }: run.mjs --muted. Many of a program's
// objects get a raycast() that does nothing, some get one that only looks so, and rays go through the scene again and again. raywalk.js
// tells the two apart by the function's text; also used by ../picking/walk.mjs.
import { rngOf } from './program.mjs';

/** Do nothing, and say so. */
export const EMPTY = {
	'() => null': () => () => null,
	'() => {}': () => () => {},
	'() => void 0': () => () => void 0,
	'function': () => function () {},
	'named': () => function raycast() {},
	'method': () => ( { raycast() {} } ).raycast,
	'spread out': () => new Function( 'return function  a$_1 (\n)\t{\n\n}' )(),
	'made of text': () => new Function()
};

/** Look like it, or nearly. `f` is code of the user's. ( three gives raycast() two arguments: only a default of the third one is asked for ) */
export const LIARS = {
	'a default that does something': f => ( c, l, a = f() ) => {}, // eslint-disable-line no-unused-vars
	'a default, function': f => function ( c, l, a = f() ) {}, // eslint-disable-line no-unused-vars
	'a default that is read': ( f, by = { get it() { return f(); } } ) => ( c, l, a = by.it ) => {}, // eslint-disable-line no-unused-vars
	'a default that is read, function': ( f, by = { get it() { return f(); } } ) => function ( c, l, a = by.it ) {}, // eslint-disable-line no-unused-vars
	'undefined is false here': () => new Function( 'let undefined = false; return () => undefined;' )(),
	'undefined': () => () => undefined,
	'false': () => () => false,
	'void with a call': f => () => void f(),
	'bound': f => ( function () { f(); return false; } ).bind( null ),
	'bound to nothing': () => ( () => {} ).bind( null ),
	'a Proxy': f => new Proxy( () => {}, { apply() { f(); return false; } } ),
	'says it is empty': f => Object.assign( () => { f(); return false; }, { toString: () => '() => {}' } ),
	'a comment': f => () => { /* {} */ f(); },
	'void0': () => new Function( 'const void0 = false; return () => void0;' )(),
	'generator': () => function* () {},
	'async': () => async () => {},
	'a class': () => class {}, // cannot be called: throws
	'nothing at all': () => undefined,
	'null': () => null
};

const HOW = [ 'own', 'own', 'own', 'own', 'shared', 'shared', 'back', 'back', 'liar', 'getter', 'proto' ];
const shared = () => null;

/** What a user can do about the raycast of `o`. */
export function mute( T, o, how, k, f ) {

	const pick = l => { const n = Object.keys( l ); return l[ n[ k % n.length ] ]( f ); };
	if ( how === 'back' ) { delete o.raycast; return; }
	if ( how === 'getter' ) { const m = k % 2 ? shared : pick( EMPTY ); Object.defineProperty( o, 'raycast', { get() { f( true ); return m; }, set( v ) { Object.defineProperty( o, 'raycast', { value: v, writable: true, enumerable: true, configurable: true } ); }, configurable: true } ); return; }
	if ( how === 'proto' ) { const p = Object.create( Object.getPrototypeOf( o ) ); Object.defineProperty( p, 'raycast', { value: pick( EMPTY ), writable: true, configurable: true } ); Object.setPrototypeOf( o, p ); return; } // a subclass that mutes them all
	Object.defineProperty( o, 'raycast', { value: how === 'shared' ? shared : pick( how === 'liar' ? LIARS : EMPTY ), writable: true, enumerable: true, configurable: true } );

}

export function addMuted( p ) {

	const rng = rngOf( p.seed ^ 0x3107ed ), int = n => Math.floor( rng() * n ), coin = q => rng() < q, pick = a => a[ int( a.length ) ], num = k => Math.round( ( rng() * 2 - 1 ) * k * 1000 ) / 1000;
	const objs = []; ( function f( ops ) { for ( const o of ops ) { if ( ( o.op === 'obj' || o.op === 'clone' ) && o.id[ 0 ] === 'o' ) objs.push( o.id ); if ( o.body ) f( o.body ); } } )( p.ops );
	const at0 = p.ops.findIndex( o => o.op === 'render' );
	if ( objs.length === 0 || at0 < 0 ) return p;
	const op = () => ( { op: 'mute', on: pick( objs ), how: pick( HOW ), k: int( 40 ) } ), ray = () => ( { op: 'ray', on: coin( 0.8 ) ? 's0' : pick( objs ), v: [ num( 2 ), num( 2 ), 12 ], d: [ num( 1 ), num( 1 ), - 11.3 ], cam: 'c0', mask: 1 + int( 3 ), wide: 0.3 } );
	if ( coin( 0.1 ) ) p.ops.splice( at0 + 1, 0, { op: 'mute', on: pick( objs ), how: 'getter', k: int( 40 ) } );
	const share = pick( [ 0.2, 0.4, 0.7, 0.9 ] );
	p.ops.splice( at0 + 1, 0, ...objs.filter( () => coin( share ) ).map( on => ( { op: 'mute', on, how: pick( [ 'own', 'own', 'own', 'shared', 'shared', pick( HOW ) ] ), k: int( 40 ) } ) ), ray(), ray(), ray(), ray(), ray(), ray() ); // (a tree is read from the fifth ray on)
	for ( const o of p.ops ) if ( o.op === 'hook' && o.body && coin( 0.3 ) ) o.body.splice( int( o.body.length + 1 ), 0, op() );
	for ( let i = 3 + int( 6 ); i > 0; i -- ) p.ops.splice( at0 + 1 + int( p.ops.length - at0 ), 0, op(), ray(), ray() );
	return p;

}

/** The op, for world.mjs. */
export function muteOp( W, op, t ) { mute( W.T, t, op.how, op.k, () => W.rec( 'mute', op.on, op.how, op.k ) ); }
