// GLSL ES 3.00, as WebGL is given it, to WGSL. One pass: every expression carries its type, since WGSL has neither overloads nor implicit anything.
//
//   translate( source, 'vertex' | 'fragment' ) -> plain JSON: { code, main, uniforms, textures, accesses, packed, inputs, outputs, builtins }, or throws an Error that says what it cannot do
//
// Text in, data out, no DOM and nothing of three: it can run in a worker and its result can be kept.
//
// Only what main() reaches is translated, each function when it is first called. What belongs to the host stays open in the text:
//   §name§        a uniform that is one value. §glsl_host§.x, given by the host: 1 if the picture's first row is its bottom, as in WebGL, else -1
//   §[§ n §]§     slot n of the buffer of vec4 in which arrays and structs of uniforms lie ( `packed`: where each begins )
//   tx3_lod( .. ) a texture access: the host writes that function ( `textures` ), it alone knows format and filter
// A function that takes a sampler is made once for each texture given to it: WGSL's texture types say more than GLSL's.

import { preprocess } from './Preprocessor.js';

/** Part of the key under which a result is kept: raise it with every change of what comes out. */
export const VERSION = 1;

const S = { float: 'f32', int: 'i32', uint: 'u32', bool: 'bool' }, LETTER = { float: '', int: 'i', uint: 'u', bool: 'b' }, VEC = {}, MAT = {}; // name -> { e: element, n: components }
for ( const e in S ) for ( const n of [ 2, 3, 4 ] ) VEC[ LETTER[ e ] + 'vec' + n ] = { e, n };
for ( const c of [ 2, 3, 4 ] ) { MAT[ 'mat' + c ] = { c, r: c }; for ( const r of [ 2, 3, 4 ] ) if ( r !== c ) MAT[ `mat${ c }x${ r }` ] = { c, r }; }
const SAMPLER = /^([iu]?)sampler(2D|3D|Cube|2DArray)(Shadow)?$/, QUALIFIER = new Set( [ 'const', 'in', 'out', 'inout', 'uniform', 'highp', 'mediump', 'lowp', 'flat', 'smooth', 'centroid', 'invariant', 'precise' ] );
const vec = ( e, n ) => n === 1 ? e : LETTER[ e ] + 'vec' + n, elem = t => S[ t ] ? t : VEC[ t ] ? VEC[ t ].e : MAT[ t ] ? 'float' : null, size = t => S[ t ] ? 1 : VEC[ t ] ? VEC[ t ].n : 0;
const LEVEL = { '||': 1, '^^': 2, '&&': 3, '|': 4, '^': 5, '&': 6, '==': 7, '!=': 7, '<': 8, '>': 8, '<=': 8, '>=': 8, '<<': 9, '>>': 9, '+': 10, '-': 10, '*': 11, '/': 11, '%': 11 };
const ASSIGN = new Set( [ '=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>=' ] );
const array = t => { const m = /^(.*)\[(\d*)\]$/.exec( t ); return m && { of: m[ 1 ], n: m[ 2 ] === '' ? - 1 : Number( m[ 2 ] ) }; };
const SWIZZLE = { r: 'x', g: 'y', b: 'z', a: 'w', s: 'x', t: 'y', p: 'z', q: 'w', x: 'x', y: 'y', z: 'z', w: 'w' };
const SAME = new Set( 'radians degrees sin cos tan asin acos sinh cosh tanh asinh acosh atanh exp log exp2 log2 sqrt abs sign floor trunc ceil fract'.split( ' ' ) );
const RENAME = { inversesqrt: 'inverseSqrt', dFdx: 'dpdx', fwidth: 'fwidth', round: 'round', roundEven: 'round' };
const COMPARE = { lessThan: '<', lessThanEqual: '<=', greaterThan: '>', greaterThanEqual: '>=', equal: '==', notEqual: '!=' };
const PACK = { packHalf2x16: [ 'uint', 'pack2x16float' ], unpackHalf2x16: [ 'vec2', 'unpack2x16float' ], packSnorm2x16: [ 'uint', 'pack2x16snorm' ], unpackSnorm2x16: [ 'vec2', 'unpack2x16snorm' ], packUnorm2x16: [ 'uint', 'pack2x16unorm' ], unpackUnorm2x16: [ 'vec2', 'unpack2x16unorm' ] };

const OLD = 'texture2D texture textureCube texture texture2DProj textureProj texture2DLod textureLod texture2DLodEXT textureLod texture2DProjLodEXT textureProjLod textureCubeLodEXT textureLod texture2DGradEXT textureGrad textureCubeGradEXT textureGrad gl_FragDepthEXT gl_FragDepth'.split( ' ' ), OLDS = Object.fromEntries( OLD.flatMap( ( n, i ) => i % 2 ? [] : [ [ n, OLD[ i + 1 ] ] ] ) ); // a raw shader may still be GLSL 1
const GLSL1 = { ...OLDS, attribute: 'in', varying: 'out' }, GLSL1F = { ...OLDS, varying: 'in' };

class Translator {

	constructor( source, stage ) {

		this.k = preprocess( source, /^\s*#version 300/.test( source ) ? null : stage === 'vertex' ? GLSL1 : GLSL1F ); this.p = 0; this.stage = stage; this.n = 0;
		this.globals = new Map(); this.structs = new Map(); this.functions = new Map(); this.scopes = [ this.globals ];
		this.uniforms = new Map(); this.textures = new Map(); this.accesses = new Map(); this.packed = new Map(); this.slots = 0;
		this.helpers = new Map(); this.done = []; this.decls = []; this.init = []; this.out = this.init; this.builtins = new Set();

	}

	// -- reading

	fail( what ) { throw new Error( `${ what } at "${ this.k.slice( Math.max( 0, this.p - 6 ), this.p + 4 ).join( ' ' ) }"` ); }
	is( t ) { if ( this.k[ this.p ] === t ) { this.p ++; return true; } return false; }
	need( t ) { if ( this.k[ this.p ++ ] !== t ) { this.p --; this.fail( `${ t } expected` ); } }
	name() { const t = this.k[ this.p ++ ]; if ( t === undefined || ! /^[A-Za-z_]/.test( t ) ) this.fail( 'a name expected' ); return t; }
	isType( t ) { return S[ t ] !== undefined || VEC[ t ] !== undefined || MAT[ t ] !== undefined || t === 'void' || this.structs.has( t ) || SAMPLER.test( t ); }
	skip( open, close ) { let d = 1; while ( d > 0 ) { const t = this.k[ this.p ++ ]; if ( t === undefined ) this.fail( `no ${ close }` ); if ( t === open ) d ++; else if ( t === close ) d --; } }
	find( n ) { for ( let i = this.scopes.length - 1; i >= 0; i -- ) { const s = this.scopes[ i ].get( n ); if ( s !== undefined ) return s; } return undefined; }
	fresh( n = 't' ) { return n.replace( /_+$/, '' ).replace( /^_+/, 'u' ) + '_' + ( ++ this.n ); }

	// -- types

	type( t ) {

		if ( S[ t ] ) return S[ t ];
		if ( VEC[ t ] ) return `vec${ VEC[ t ].n }<${ S[ VEC[ t ].e ] }>`;
		if ( MAT[ t ] ) return `mat${ MAT[ t ].c }x${ MAT[ t ].r }<f32>`;
		const a = array( t ); if ( a ) return `array<${ this.type( a.of ) }, ${ a.n }>`;
		const s = this.structs.get( t ); if ( s === undefined ) this.fail( `type ${ t }` );
		if ( ! s.used ) { s.used = true; this.decls.push( `struct ${ s.wgsl } { ${ s.members.map( m => `${ m.n }_ : ${ this.type( m.t ) }` ).join( ', ' ) } };` ); }
		return s.wgsl;

	}

	dims( t ) { // [ 3 ][ 2 ] after a type or a name

		const d = []; while ( this.is( '[' ) ) { if ( this.is( ']' ) ) { d.push( '' ); continue; } const e = this.expression( false ); this.need( ']' ); if ( e.v === undefined ) this.fail( 'an array whose size is no constant' ); d.push( e.v ); }
		const a = array( t ); return a && d.length ? a.of + d.map( n => `[${ n }]` ).join( '' ) + t.slice( a.of.length ) : t + d.reverse().map( n => `[${ n }]` ).join( '' ); // inner first: vec3[ 2 ][ 3 ] is kept as of-then-size, last is outermost

	}

	qualifiers() { const q = {}; for ( ;; ) { const t = this.k[ this.p ]; if ( t === 'layout' ) { this.p ++; this.need( '(' ); while ( ! this.is( ')' ) ) { const n = this.k[ this.p ++ ]; if ( n === 'location' ) { this.need( '=' ); q.location = Number( this.k[ this.p ++ ] ); } } } else if ( QUALIFIER.has( t ) ) { q[ t ] = true; this.p ++; } else return q; } }

	structure() { // after 'struct'

		const n = this.name(), members = []; this.need( '{' );
		while ( ! this.is( '}' ) ) { this.qualifiers(); const t = this.dims( this.name() ); do { const m = this.name(); members.push( { n: m, t: this.dims( t ) } ); } while ( this.is( ',' ) ); this.need( ';' ); }
		this.structs.set( n, { members, wgsl: this.fresh( n ) } ); return n;

	}

	// -- the whole

	run() {

		while ( this.p < this.k.length ) this.external();
		const entry = this.functions.get( 'main' ); if ( entry === undefined ) this.fail( 'no main()' );
		this.out = this.init; const call = this.call( entry[ 0 ], [] );
		const all = [ ...this.globals.values() ], used = all.filter( g => g.used ), plain = g => ( { name: g.n, type: g.t, code: g.c, flat: g.flat === true, centroid: g.centroid === true, location: g.location } );
		for ( const g of used ) if ( g.io || g.priv ) this.decls.push( `var<private> ${ g.c } : ${ this.type( g.t ) };` );
		const one = ( t, at, path, into ) => { const a = array( t ), s = this.structs.get( t ); if ( a ) { const n = this.slotsOf( a.of ); if ( s || this.structs.has( a.of ) || array( a.of ) ) for ( let i = 0; i < a.n; i ++ ) one( a.of, at + i * n, [ ...path, i ], into ); else into.push( { path, type: a.of, count: a.n, at } ); } else if ( s ) for ( const m of s.members ) { one( m.t, at, [ ...path, m.n ], into ); at += this.slotsOf( m.t ); } else into.push( { path, type: t, count: 1, at } ); return into; };
		const main = this.fresh( 'glsl_main' );

		return { // plain data: it can be kept, or come from a worker
			version: VERSION, stage: this.stage, main, slots: this.slots,
			code: [ ...this.decls, ...this.helpers.values(), ...this.done, `fn ${ main }() {\n${ [ ...this.init, call.c + ';' ].join( '\n' ) }\n}` ].join( '\n' ),
			uniforms: [ ...this.uniforms ].map( ( [ name, type ] ) => ( { name, type } ) ),
			packed: [ ...this.packed ].map( ( [ name, { t, at } ] ) => ( { name, type: t, at, parts: one( t, at, [], [] ) } ) ), // parts: where each value of an array or struct lies, in slots of a vec4
			textures: [ ...this.textures ].map( ( [ name, { shape, shadow, e } ] ) => ( { name, shape, shadow, element: e } ) ),
			accesses: [ ...this.accesses.values() ], builtins: [ ...this.builtins ],
			inputs: used.filter( g => g.io === 'in' ).map( plain ), outputs: all.filter( g => g.io === 'out' && ( this.stage === 'fragment' || g.used ) ).map( plain )
		};

	}

	external() {

		if ( this.is( ';' ) ) return;
		if ( this.is( 'precision' ) ) { while ( ! this.is( ';' ) ) this.p ++; return; }
		const q = this.qualifiers(); if ( this.is( ';' ) ) return;
		if ( q.invariant && ! this.isType( this.k[ this.p ] ) ) { while ( ! this.is( ';' ) ) this.p ++; return; }
		const base = this.is( 'struct' ) ? this.structure() : this.name();
		if ( ! this.isType( base ) ) this.fail( q.uniform ? 'a block of uniforms' : `type ${ base }` );
		if ( this.is( ';' ) ) return;
		const t0 = this.dims( base );

		if ( this.k[ this.p + 1 ] === '(' ) { // a function: kept for when it is called

			const n = this.name(), f = { n, t: t0, params: [], made: new Map() }; this.p ++;
			if ( this.k[ this.p ] === 'void' && this.k[ this.p + 1 ] === ')' ) this.p ++;
			while ( ! this.is( ')' ) ) { const pq = this.qualifiers(); let t = this.dims( this.name() ); const pn = /^[A-Za-z_]/.test( this.k[ this.p ] ) ? this.name() : 'unnamed'; t = this.dims( t ); f.params.push( { n: pn, t, out: !! ( pq.out || pq.inout ), only: !! pq.out } ); this.is( ',' ); }
			let l = this.functions.get( n ); if ( l === undefined ) this.functions.set( n, l = [] );
			const old = l.find( g => g.params.length === f.params.length && g.params.every( ( a, i ) => a.t === f.params[ i ].t ) );
			if ( this.is( ';' ) ) { if ( ! old ) l.push( f ); return; }
			this.need( '{' ); f.body = this.p; this.skip( '{', '}' ); if ( old ) Object.assign( old, f, { made: old.made } ); else l.push( f ); return;

		}

		do {

			const n = this.name(), t = this.dims( t0 ), g = { n, t };
			if ( q.uniform ) { g.uniform = true; g.c = n; } else if ( q.in || q.out ) { g.io = q.in ? 'in' : 'out'; g.flat = q.flat === true; g.centroid = q.centroid === true; g.location = q.location; g.c = this.fresh( n ); } else {

				let e; if ( this.is( '=' ) ) { this.out = this.init; e = this.initializer( t ); g.t = e.t; }
				g.c = this.fresh( n );
				if ( q.const && e.k ) { g.k = true; g.v = e.v; g.late = `const ${ g.c } : ${ this.type( g.t ) } = ${ e.c };`; } else { g.priv = true; if ( e ) this.init.push( `${ g.c } = ${ e.c };` ); g.used = e !== undefined; g.fixed = q.const; }

			}

			this.globals.set( n, g );

		} while ( this.is( ',' ) );
		this.need( ';' );

	}

	// -- statements

	capture( f ) { const o = this.out; this.out = []; f(); const r = this.out; this.out = o; return r; }
	block( f ) { this.scopes.push( new Map() ); const r = this.capture( f ); this.scopes.pop(); return r; }
	put( head, lines, tail = '}' ) { this.out.push( head, ...lines, tail ); }

	statement() {

		const t = this.k[ this.p ];

		switch ( t ) {

			case ';': this.p ++; return;
			case '{': this.p ++; this.put( '{', this.block( () => { while ( ! this.is( '}' ) ) this.statement(); } ) ); return;
			case 'if': {

				this.p += 2; const c = this.expression(); this.need( ')' ); const a = this.block( () => this.statement() );
				if ( this.is( 'else' ) ) { const b = this.block( () => this.statement() ); this.out.push( `if ( ${ c.c } ) {`, ...a, '} else {', ...b, '}' ); } else this.put( `if ( ${ c.c } ) {`, a ); return;

			}

			case 'for': {

				this.p += 2; this.put( '{', this.block( () => {

					this.statement(); let body;
					const test = this.capture( () => { if ( this.k[ this.p ] !== ';' ) { const c = this.expression(); this.out.push( `if ( ! ( ${ c.c } ) ) { break; }` ); } } ); this.need( ';' );
					const step = this.capture( () => { if ( this.k[ this.p ] !== ')' ) this.expression( true, true ); } ); this.need( ')' );
					body = this.block( () => this.statement() );
					this.out.push( 'loop {', ...test, ...body ); if ( step.length ) this.put( 'continuing {', step ); this.out.push( '}' );

				} ) ); return;

			}

			case 'while': { this.p += 2; const test = this.capture( () => { const c = this.expression(); this.out.push( `if ( ! ( ${ c.c } ) ) { break; }` ); } ); this.need( ')' ); this.put( 'loop {', [ ...test, ...this.block( () => this.statement() ) ] ); return; }
			case 'do': { this.p ++; const body = this.block( () => this.statement() ); this.need( 'while' ); this.need( '(' ); const test = this.capture( () => { const c = this.expression(); this.out.push( `break if ! ( ${ c.c } );` ); } ); this.need( ')' ); this.need( ';' ); this.out.push( 'loop {', ...body, 'continuing {', ...test, '}', '}' ); return; }
			case 'switch': return this.choose();
			case 'return': { this.p ++; if ( this.is( ';' ) ) { this.out.push( 'return;' ); return; } const e = this.expression(); this.need( ';' ); this.out.push( `return ${ e.c };` ); return; }
			case 'break': case 'continue': case 'discard': this.p ++; this.need( ';' ); this.out.push( t + ';' ); return;
			case 'precision': while ( ! this.is( ';' ) ) this.p ++; return;

		}

		const start = this.p, q = this.qualifiers(), s = this.is( 'struct' ) ? this.structure() : this.k[ this.p ];
		if ( this.k[ this.p - 1 ] !== '}' || s === this.k[ this.p ] ) { if ( this.isType( s ) && this.k[ this.p + 1 ] !== '(' && ! this.find( s ) ) this.p ++; else { this.p = start; this.expression( true, true ); this.need( ';' ); return; } }
		if ( this.is( ';' ) ) return;
		if ( this.k[ this.p ] === '[' && this.k[ this.p + 1 ] === ']' && this.k[ this.p + 2 ] === '(' ) { this.p = start; this.expression( true, true ); this.need( ';' ); return; }
		const t0 = this.dims( s );

		do {

			const n = this.name(), l = { n, t: this.dims( t0 ), c: this.fresh( n ), local: true }; let e;
			if ( this.is( '=' ) ) { e = this.initializer( l.t ); l.t = e.t; }
			if ( q.const && e ) { l.fixed = true; l.k = e.k; l.v = e.v; this.out.push( `${ e.k ? 'const' : 'let' } ${ l.c } : ${ this.type( l.t ) } = ${ e.c };` ); } else this.out.push( `var ${ l.c } : ${ this.type( l.t ) }${ e ? ' = ' + e.c : '' };` );
			this.scopes[ this.scopes.length - 1 ].set( n, l );

		} while ( this.is( ',' ) );
		this.need( ';' );

	}

	choose() { // a case that runs into the next gets the next one's text too: WGSL has no falling through

		this.p += 2; const e = this.expression(), parts = []; this.need( ')' ); this.need( '{' ); let part;
		while ( ! this.is( '}' ) ) {

			if ( this.is( 'case' ) ) { const c = this.expression(); this.need( ':' ); if ( ! part || part.lines.length || part.end ) parts.push( part = { on: [], lines: [] } ); part.on.push( c.c ); } else if ( this.is( 'default' ) ) { this.need( ':' ); if ( ! part || part.lines.length || part.end ) parts.push( part = { on: [], lines: [] } ); part.on.push( 'default' ); } else {

				const last = this.k[ this.p ]; part.lines.push( ...this.capture( () => this.statement() ) ); if ( last === 'break' || last === 'return' || last === 'continue' || last === 'discard' ) part.end = true; else if ( last === '{' && /^(break|return.*|continue);$/.test( part.lines[ part.lines.length - 2 ] || '' ) ) part.end = true;

			}

		}

		if ( ! parts.some( c => c.on.includes( 'default' ) ) ) parts.push( { on: [ 'default' ], lines: [], end: true } );
		this.out.push( `switch ( ${ e.c } ) {` );
		parts.forEach( ( c, i ) => { const l = [ ...c.lines ]; for ( let j = i; parts[ j ].end !== true && j + 1 < parts.length; ) l.push( ...parts[ ++ j ].lines ); this.out.push( `case ${ c.on.join( ', ' ) }: {`, ...l, '}' ); } );
		this.out.push( '}' );

	}

	// -- expressions: { t type, c code, k a constant for WGSL, v its number, lv can be written: { root, sw } }

	make( t, c, k = false, v ) { return { t, c, k, v }; }
	initializer( t ) { if ( this.k[ this.p ] === '{' ) this.fail( 'a list in braces' ); const e = this.expression( false ), a = array( t ); if ( a && a.n < 0 ) return e; if ( e.t !== t ) this.fail( `${ e.t } given to ${ t }` ); return e; }

	expression( comma = true, drop = false ) { // drop: nobody reads the value

		let e = this.assignment( drop ); while ( comma && this.is( ',' ) ) e = this.assignment( drop );
		if ( drop && e.c !== '' && e.call ) this.out.push( e.t === 'void' ? e.c + ';' : `_ = ${ e.c };` );
		return e;

	}

	assignment( drop ) {

		const a = this.ternary( drop ), o = this.k[ this.p ]; if ( ! ASSIGN.has( o ) ) return a;
		this.p ++; const b = this.assignment( false ); this.assign( a, o === '=' ? b : this.binary( o.slice( 0, - 1 ), a, b ) );
		return drop ? this.make( a.t, '' ) : a;

	}

	assign( a, b ) {

		if ( a.lv === undefined ) this.fail( 'this cannot be written' );
		if ( a.t !== b.t ) this.fail( `${ b.t } given to ${ a.t }` );
		a.lv.root.written = true;
		if ( a.lv.sw === undefined ) { this.out.push( `${ a.c } = ${ b.c };` ); return; }
		const t = this.fresh(); this.out.push( `let ${ t } = ${ b.c };` ); [ ...a.lv.sw ].forEach( ( s, i ) => this.out.push( `${ a.lv.of }.${ s } = ${ t }.${ 'xyzw'[ i ] };` ) );

	}

	ternary( drop ) {

		const c = this.operation( 0, drop ); if ( ! this.is( '?' ) ) return c;
		let a, b; const x = this.capture( () => { a = this.expression(); } ); this.need( ':' ); const y = this.capture( () => { b = this.assignment( false ); } );
		if ( a.t !== b.t ) this.fail( `${ a.t } : ${ b.t }` );
		if ( x.length === 0 && y.length === 0 && ( S[ a.t ] || VEC[ a.t ] ) && ! a.call && ! b.call ) return this.make( a.t, `select( ${ b.c }, ${ a.c }, ${ c.c } )`, a.k && b.k && c.k );
		const t = this.fresh(); this.out.push( `var ${ t } : ${ this.type( a.t ) };`, `if ( ${ c.c } ) {`, ...x, `${ t } = ${ a.c };`, '} else {', ...y, `${ t } = ${ b.c };`, '}' );
		return this.make( a.t, t );

	}

	operation( low, drop ) {

		let a = this.unary( drop );
		for ( ;; ) {

			const o = this.k[ this.p ], l = LEVEL[ o ]; if ( l === undefined || l <= low ) return a; this.p ++;
			if ( o === '&&' || o === '||' ) { // what the right side does must not happen when the left decides

				let b; const x = this.capture( () => { b = this.operation( l ); } );
				if ( x.length === 0 ) { a = { ...this.make( 'bool', `( ${ a.c } ${ o } ${ b.c } )`, a.k && b.k ), call: a.call || b.call }; continue; }
				const t = this.fresh(); this.out.push( `var ${ t } = ${ a.c };`, `if ( ${ o === '&&' ? '' : '! ' }${ t } ) {`, ...x, `${ t } = ${ b.c };`, '}' ); a = this.make( 'bool', t ); continue;

			}

			a = this.binary( o, a, this.operation( l ) );

		}

	}

	binary( o, a, b ) {

		const k = a.k && b.k, call = a.call || b.call, r = ( t, c, v ) => { const e = this.make( t, c, k, v ); if ( call ) e.call = true; return e; }, A = a.t, B = b.t;
		if ( o === '^^' ) return r( 'bool', `( ${ a.c } != ${ b.c } )` );
		if ( o === '==' || o === '!=' ) {

			if ( A !== B ) this.fail( `${ A } ${ o } ${ B }` );
			if ( S[ A ] ) return r( 'bool', `( ${ a.c } ${ o } ${ b.c } )` );
			if ( VEC[ A ] ) return r( 'bool', o === '==' ? `all( ${ a.c } == ${ b.c } )` : `any( ${ a.c } != ${ b.c } )` );
			this.fail( `${ o } of ${ A }` );

		}

		if ( '<><=>='.includes( o ) && o !== '<<' && o !== '>>' && o !== '=' ) { if ( A !== B || ! S[ A ] ) this.fail( `${ A } ${ o } ${ B }` ); return r( 'bool', `( ${ a.c } ${ o } ${ b.c } )` ); }
		if ( elem( A ) === null || elem( B ) === null ) this.fail( `${ A } ${ o } ${ B }` );

		if ( o === '<<' || o === '>>' ) { const n = size( A ), s = vec( 'uint', n ); return r( A, `( ${ a.c } ${ o } ${ size( B ) === n && B === s ? b.c : `${ this.type( s ) }( ${ b.c } )` } )` ); }
		if ( elem( A ) !== elem( B ) ) this.fail( `${ A } ${ o } ${ B }` );

		if ( MAT[ A ] || MAT[ B ] ) {

			const m = MAT[ A ], n = MAT[ B ];
			if ( o === '*' ) { if ( S[ A ] ) return r( B, `( ${ a.c } * ${ b.c } )` ); if ( S[ B ] ) return r( A, `( ${ a.c } * ${ b.c } )` ); return r( m && n ? Object.keys( MAT ).find( k => MAT[ k ].c === n.c && MAT[ k ].r === m.r ) : m ? vec( 'float', m.r ) : vec( 'float', n.c ), `( ${ a.c } * ${ b.c } )` ); }
			if ( o === '/' && S[ B ] ) return r( A, `( ${ a.c } * ( 1.0f / ${ b.c } ) )` );
			if ( ( o === '+' || o === '-' ) && A === B ) return r( A, `( ${ a.c } ${ o } ${ b.c } )` );
			this.fail( `${ A } ${ o } ${ B }` );

		}

		const n = Math.max( size( A ), size( B ) ), t = vec( elem( A ), n ); if ( size( A ) !== size( B ) && Math.min( size( A ), size( B ) ) !== 1 ) this.fail( `${ A } ${ o } ${ B }` );
		const wide = '&|^'.includes( o ) ? e => e.t === t ? e.c : `${ this.type( t ) }( ${ e.c } )` : e => e.c;
		let v; if ( a.v !== undefined && b.v !== undefined && elem( A ) !== 'float' ) v = o === '+' ? a.v + b.v : o === '-' ? a.v - b.v : o === '*' ? a.v * b.v : o === '/' ? Math.trunc( a.v / b.v ) : o === '%' ? a.v % b.v : undefined;
		return r( t, `( ${ wide( a ) } ${ o } ${ wide( b ) } )`, v );

	}

	unary( drop ) {

		const o = this.k[ this.p ];
		if ( o === '++' || o === '--' ) { this.p ++; const a = this.unary(); this.assign( a, this.binary( o[ 0 ], a, this.one( a.t ) ) ); return drop ? this.make( a.t, '' ) : this.make( a.t, a.c ); }
		if ( o === '+' ) { this.p ++; return this.unary(); }
		if ( o === '-' || o === '!' || o === '~' ) { this.p ++; const a = this.unary(), e = this.make( a.t, MAT[ a.t ] ? `( -1.0f * ${ a.c } )` : `( ${ o } ${ a.c } )`, a.k, o === '-' && a.v !== undefined ? - a.v : undefined ); if ( a.call ) e.call = true; return e; }
		return this.postfix( this.primary(), drop );

	}

	one( t ) { const e = elem( t ); return this.make( e, e === 'float' ? '1.0f' : e === 'int' ? '1i' : '1u', true ); }

	postfix( a, drop ) {

		for ( ;; ) {

			if ( this.is( '.' ) ) a = this.member( a, this.name() );
			else if ( this.is( '[' ) ) { const i = this.expression(); this.need( ']' ); a = this.index( a, i ); } else if ( this.k[ this.p ] === '++' || this.k[ this.p ] === '--' ) {

				const o = this.k[ this.p ++ ][ 0 ]; let t; if ( ! drop ) { t = this.fresh(); this.out.push( `let ${ t } = ${ a.c };` ); }
				this.assign( a, this.binary( o, a, this.one( a.t ) ) ); return this.make( a.t, drop ? '' : t );

			} else return a;

		}

	}

	member( a, n ) {

		if ( n === 'length' && array( a.t ) && this.is( '(' ) ) { this.need( ')' ); const l = array( a.t ).n; return this.make( 'int', l + 'i', true, l ); }
		const s = this.structs.get( a.t );
		if ( s ) { let at = 0; for ( const m of s.members ) { if ( m.n === n ) return a.slot !== undefined ? this.packedAt( m.t, `${ a.slot } + ${ at }` ) : { ...this.make( m.t, `${ a.c }.${ n }_` ), call: a.call, lv: a.lv && { root: a.lv.root } }; at += this.slotsOf( m.t ); } this.fail( `no member ${ n }` ); }
		if ( S[ a.t ] && /^[xrs]+$/.test( n ) ) return n.length === 1 ? a : this.make( vec( a.t, n.length ), `${ this.type( vec( a.t, n.length ) ) }( ${ a.c } )` );
		if ( ! VEC[ a.t ] || n.length > 4 ) this.fail( `${ a.t } . ${ n }` );
		const w = [ ...n ].map( c => SWIZZLE[ c ] ); if ( w.some( c => c === undefined || 'xyzw'.indexOf( c ) >= VEC[ a.t ].n ) ) this.fail( `${ a.t } . ${ n }` );
		const sw = w.join( '' ), e = this.make( vec( VEC[ a.t ].e, w.length ), `${ a.c }.${ sw }`, a.k ); if ( a.call ) e.call = true;
		if ( a.lv ) { if ( a.lv.sw !== undefined ) { const inner = w.map( c => a.lv.sw[ 'xyzw'.indexOf( c ) ] ).join( '' ); e.lv = { root: a.lv.root, of: a.lv.of, sw: inner }; } else e.lv = { root: a.lv.root, of: a.c, sw: w.length === 1 ? undefined : sw }; }
		return e;

	}

	index( a, i ) {

		if ( a.texture ) { if ( i.v === undefined ) this.fail( 'a texture chosen at run time' ); return { ...a, t: array( a.t ).of, texture: `${ a.texture }[${ i.v }]` }; }
		const r = array( a.t ), t = r ? r.of : VEC[ a.t ] ? VEC[ a.t ].e : MAT[ a.t ] ? vec( 'float', MAT[ a.t ].r ) : this.fail( `${ a.t } [ ]` );
		if ( a.slot !== undefined ) return this.packedAt( t, i.v !== undefined ? `${ a.slot } + ${ i.v * this.slotsOf( t ) }` : `${ a.slot } + ${ i.c } * ${ this.slotsOf( t ) }` );
		if ( a.lv && a.lv.sw !== undefined ) { if ( i.v === undefined ) this.fail( 'an index into a swizzle' ); return this.member( a, 'xyzw'[ i.v ] ); }
		const e = this.make( t, `${ a.c }[ ${ i.c } ]`, a.k && i.k ); if ( a.lv ) e.lv = { root: a.lv.root }; if ( a.call ) e.call = true; return e;

	}

	primary() {

		const t = this.k[ this.p ++ ]; if ( t === undefined ) this.fail( 'the end' );
		if ( t === '(' ) { const e = this.expression(); this.need( ')' ); return e; }
		if ( /^[\d.]/.test( t ) ) return this.number( t );
		if ( t === 'true' || t === 'false' ) return this.make( 'bool', t, true );
		if ( this.isType( t ) && ! this.find( t ) ) { const a = this.dims( t ); this.need( '(' ); return this.construct( a, this.args() ); }
		if ( this.is( '(' ) ) return this.invoke( t );
		const s = this.find( t ); return s ? this.symbol( s ) : this.builtin( t );

	}

	number( t ) {

		if ( /^0[xX]|^\d+[uU]?$/.test( t ) ) { const u = /[uU]$/.test( t ), v = Number( u ? t.slice( 0, - 1 ) : /^0\d/.test( t ) ? '0o' + t : t ); return this.make( u ? 'uint' : 'int', u ? v + 'u' : v > 2147483647 ? `bitcast<i32>( ${ v }u )` : v + 'i', true, v ); }
		const v = Math.min( parseFloat( t ), 3.4028234e38 ), s = String( Math.fround( v ) === 0 ? 0 : v ); return this.make( 'float', s + ( /[.e]/.test( s ) ? 'f' : '.0f' ), true );

	}

	symbol( s ) {

		if ( s.late !== undefined && ! s.used ) this.decls.push( s.late );
		s.used = true;
		if ( s.texture ) return { t: s.t, c: '', texture: s.texture };
		if ( ! s.uniform ) { const e = this.make( s.t, s.ref ? `( *${ s.c } )` : s.c, s.k, s.v ); if ( ! s.fixed && ! s.k && s.io !== 'in' ) e.lv = { root: s }; e.symbol = s; return e; }
		const base = s.t.replace( /(\[\d+\])+$/, '' );
		if ( SAMPLER.test( base ) ) return { t: s.t, c: '', texture: s.n };
		if ( S[ s.t ] || VEC[ s.t ] || MAT[ s.t ] && MAT[ s.t ].c === MAT[ s.t ].r && MAT[ s.t ].c > 2 ) { if ( elem( s.t ) !== 'bool' ) { this.uniforms.set( s.n, s.t ); return this.make( s.t, `§${ s.n }§` ); } if ( s.t === 'bool' ) { this.uniforms.set( s.n, 'bool' ); return this.make( 'bool', `( §${ s.n }§ != 0u )` ); } }
		if ( ! this.packed.has( s.n ) ) { this.packed.set( s.n, { t: s.t, at: this.slots } ); this.slots += this.slotsOf( s.t ); }
		return this.packedAt( s.t, String( this.packed.get( s.n ).at ) );

	}

	slotsOf( t ) { const a = array( t ); return a ? a.n * this.slotsOf( a.of ) : MAT[ t ] ? MAT[ t ].c : this.structs.has( t ) ? this.structs.get( t ).members.reduce( ( n, m ) => n + this.slotsOf( m.t ), 0 ) : 1; }

	packedAt( t, slot ) {

		if ( /^[\d+ ]+$/.test( slot ) ) slot = String( slot.split( '+' ).reduce( ( n, s ) => n + Number( s ), 0 ) );
		const at = ( t, slot ) => this.packedAt( t, slot ).c, e = { t, slot, k: false }, m = MAT[ t ], load = `§[§ ${ slot } §]§`;
		if ( S[ t ] ) e.c = t === 'float' ? load + '.x' : t === 'bool' ? `( ${ load }.x != 0.0f )` : `${ S[ t ] }( ${ load }.x )`;
		else if ( VEC[ t ] ) { const v = load + '.' + 'xyzw'.slice( 0, VEC[ t ].n ); e.c = VEC[ t ].e === 'float' ? v : VEC[ t ].e === 'bool' ? `( ${ v } != vec${ VEC[ t ].n }<f32>( 0.0 ) )` : `${ this.type( t ) }( ${ v } )`; } else if ( m ) e.c = `${ this.type( t ) }( ${ Array.from( { length: m.c }, ( _, i ) => `§[§ ${ slot } + ${ i } §]§.${ 'xyzw'.slice( 0, m.r ) }` ).join( ', ' ) } )`;
		else Object.defineProperty( e, 'c', { enumerable: true, get: () => { const a = array( t ); if ( a ) return `${ this.type( t ) }( ${ Array.from( { length: a.n }, ( _, i ) => at( a.of, `${ slot } + ${ i * this.slotsOf( a.of ) }` ) ).join( ', ' ) } )`; let n = 0; return `${ this.type( t ) }( ${ this.structs.get( t ).members.map( m => { const c = at( m.t, `${ slot } + ${ n }` ); n += this.slotsOf( m.t ); return c; } ).join( ', ' ) } )`; } } ); // the whole of an array or struct: only when asked for
		return e;

	}

	builtin( n ) {

		const t = { gl_Position: 'vec4', gl_PointSize: 'float', gl_FragCoord: 'vec4', gl_FrontFacing: 'bool', gl_PointCoord: 'vec2', gl_FragDepth: 'float', gl_FragColor: 'vec4', gl_VertexID: 'int', gl_InstanceID: 'int' }[ n ]; if ( t === undefined ) this.fail( `${ n } is not known` );
		this.builtins.add( n ); const g = { n, t, c: n, used: true, priv: true, fixed: ! /Position|PointSize|FragDepth|FragColor/.test( n ) }; this.globals.set( n, g ); return this.symbol( g );

	}

	args() { const l = []; if ( this.is( ')' ) ) return l; do l.push( this.expression( false ) ); while ( this.is( ',' ) ); this.need( ')' ); return l; }

	// -- constructors

	construct( t, l ) {

		const k = l.every( e => e.k ), call = l.some( e => e.call ), r = ( c, v ) => { const e = this.make( t, c, k, v ); if ( call ) e.call = true; return e; }, a = array( t );
		if ( a ) { if ( a.n < 0 ) { a.n = l.length; t = `${ a.of }[${ a.n }]`; } if ( a.n !== l.length || l.some( e => e.t !== a.of ) ) this.fail( `${ t }( )` ); return r( `${ this.type( t ) }( ${ l.map( e => e.c ).join( ', ' ) } )` ); }
		if ( this.structs.has( t ) ) { const m = this.structs.get( t ).members; if ( m.length !== l.length || m.some( ( m, i ) => m.t !== l[ i ].t ) ) this.fail( `${ t }( )` ); return r( `${ this.type( t ) }( ${ l.map( e => e.c ).join( ', ' ) } )` ); }
		if ( l.length === 0 || l.some( e => elem( e.t ) === null ) ) this.fail( `${ t }( )` );

		if ( S[ t ] ) { const e = l[ 0 ]; if ( e.t === t ) return e; const c = S[ e.t ] ? e.c : MAT[ e.t ] ? `${ e.c }[ 0 ].x` : `${ e.c }.x`; return r( elem( e.t ) === t ? c : `${ S[ t ] }( ${ c } )`, t !== 'float' && t !== 'bool' ? e.v : undefined ); }

		if ( VEC[ t ] ) {

			const { e, n } = VEC[ t ], T = this.type( t );
			if ( l.length === 1 ) { const x = l[ 0 ]; if ( x.t === t ) return x; if ( S[ x.t ] ) return r( `${ T }( ${ x.t === e ? x.c : `${ S[ e ] }( ${ x.c } )` } )` ); if ( VEC[ x.t ] ) { if ( VEC[ x.t ].n < n ) this.fail( `${ t }( ${ x.t } )` ); const c = VEC[ x.t ].n > n ? `${ x.c }.${ 'xyzw'.slice( 0, n ) }` : x.c; return r( VEC[ x.t ].e === e ? c : `${ T }( ${ c } )` ); } }
			let have = 0; const parts = [];
			for ( const x of l ) { if ( MAT[ x.t ] ) this.fail( `${ t }( ${ x.t } )` ); if ( have >= n ) this.fail( `${ t }( ): too much` ); const s = size( x.t ), take = Math.min( s, n - have ), c = take < s ? `${ x.c }.${ 'xyzw'.slice( 0, take ) }` : x.c; parts.push( elem( x.t ) === e ? c : `${ this.type( vec( e, take ) ) }( ${ c } )` ); have += take; }
			if ( have < n ) this.fail( `${ t }( ): too little` ); return r( `${ T }( ${ parts.join( ', ' ) } )` );

		}

		const { c, r: rows } = MAT[ t ], T = this.type( t );
		if ( l.length === 1 ) {

			const x = l[ 0 ]; if ( x.t === t ) return x;
			const m = MAT[ x.t ]; if ( ! m && ! S[ x.t ] ) this.fail( `${ t }( ${ x.t } )` );
			const n = `g_${ t }_${ x.t }`, cell = ( i, j ) => m && i < m.c && j < m.r ? `m[ ${ i } ][ ${ j } ]` : i === j ? m ? '1.0' : 'm' : '0.0', f = m ? 'm' : S[ x.t ] && x.t !== 'float' ? null : 'm'; if ( f === null ) this.fail( `${ t }( ${ x.t } )` );
			this.helpers.set( n, `fn ${ n }( m : ${ this.type( x.t ) } ) -> ${ T } { return ${ T }( ${ Array.from( { length: c * rows }, ( _, i ) => cell( Math.floor( i / rows ), i % rows ) ).join( ', ' ) } ); }` );
			const e = this.make( t, `${ n }( ${ x.c } )` ); if ( call ) e.call = true; return e;

		}

		if ( l.length === c && l.every( e => e.t === vec( 'float', rows ) ) || l.length === c * rows && l.every( e => S[ e.t ] ) ) return r( `${ T }( ${ l.map( e => elem( e.t ) === 'float' ? e.c : `f32( ${ e.c } )` ).join( ', ' ) } )` );
		const cells = []; for ( const x of l ) { if ( S[ x.t ] ) cells.push( x.c ); else if ( VEC[ x.t ] && ! x.call ) for ( const s of 'xyzw'.slice( 0, size( x.t ) ) ) cells.push( `${ x.c }.${ s }` ); else this.fail( `${ t }( .. )` ); }
		if ( cells.length !== c * rows ) this.fail( `${ t }( .. )` ); return r( `${ T }( ${ cells.join( ', ' ) } )` );

	}

	// -- calls

	invoke( n ) {

		const own = this.functions.get( n ), l = this.args();
		if ( own ) { const f = own.find( f => f.params.length === l.length && f.params.every( ( p, i ) => p.t === l[ i ].t ) ); if ( f ) { const r = this.call( f, l ); return r; } }
		const e = this.intrinsic( n, l ); if ( e === null ) this.fail( own ? `no ${ n }( ${ l.map( e => e.t ).join( ', ' ) } )` : `function ${ n }( ${ l.map( e => e.t ).join( ', ' ) } )` );
		if ( l.some( e => e.call ) ) e.call = true; return e;

	}

	call( f, l ) {

		if ( f.body === undefined ) this.fail( `${ f.n } has no body` );
		const key = l.map( e => e.texture || '' ).join(), args = [], after = []; let made = f.made.get( key );
		if ( made === undefined ) f.made.set( key, made = this.compile( f, l ) );

		f.params.forEach( ( p, i ) => {

			const a = l[ i ]; if ( a.texture ) return;
			if ( ! p.out ) { args.push( a.c ); return; }
			if ( ! a.lv ) this.fail( `${ f.n }: this cannot be written` ); a.lv.root.written = true;
			const s = a.symbol;
			if ( s && s.ref ) args.push( s.c ); else if ( s && s.local ) args.push( '&' + s.c );
			else { const t = this.fresh(); this.out.push( `var ${ t } : ${ this.type( p.t ) }${ p.only ? '' : ' = ' + a.c };` ); args.push( '&' + t ); after.push( [ a, t ] ); } // a member, a swizzle, a global: by way of a copy

		} );

		const c = `${ made }( ${ args.join( ', ' ) } )`, e = this.make( f.t, c ); e.call = true;
		if ( after.length === 0 ) return e;
		let r = ''; if ( f.t === 'void' ) this.out.push( c + ';' ); else { r = this.fresh(); this.out.push( `let ${ r } = ${ c };` ); }
		for ( const [ a, t ] of after ) this.assign( a, this.make( a.t, t ) ); return this.make( f.t, r );

	}

	compile( f, l ) {

		const keep = [ this.p, this.out, this.scopes ], name = this.fresh( f.n + '_f' ), scope = new Map(), params = [], copies = [];
		f.params.forEach( ( p, i ) => {

			if ( l[ i ] && l[ i ].texture ) { scope.set( p.n, { t: p.t, texture: l[ i ].texture } ); return; }
			const s = { n: p.n, t: p.t, c: this.fresh( p.n ), local: true, ref: p.out }; scope.set( p.n, s );
			if ( p.out ) params.push( () => `${ s.c } : ptr<function, ${ this.type( p.t ) }>` ); else { params.push( () => `${ s.c }${ s.written ? 'p' : '' } : ${ this.type( p.t ) }` ); copies.push( () => s.written ? [ `var ${ s.c } = ${ s.c }p;` ] : [] ); }

		} );
		this.p = f.body; this.scopes = [ this.globals, scope ]; this.out = [];
		while ( ! this.is( '}' ) ) this.statement();
		const body = this.out; if ( f.t !== 'void' && ! /^return/.test( body[ body.length - 1 ] ) ) body.push( `return ${ this.type( f.t ) }();` );
		this.done.push( `fn ${ name }( ${ params.map( p => p() ).join( ', ' ) } )${ f.t === 'void' ? '' : ' -> ' + this.type( f.t ) } {\n${ [ ...copies.flatMap( c => c() ), ...body ].join( '\n' ) }\n}` );
		[ this.p, this.out, this.scopes ] = keep; return name;

	}

	intrinsic( n, l ) {

		const k = l.length > 0 && l.every( e => e.k ), a = l[ 0 ], b = l[ 1 ], c = l[ 2 ], r = ( t, c ) => this.make( t, c, k ), T = a && a.t, L = l.length;
		const as = ( e, t ) => e.t === t ? e.c : S[ e.t ] && e.t === elem( t ) ? `${ this.type( t ) }( ${ e.c } )` : this.fail( `${ n }( ${ l.map( e => e.t ).join( ', ' ) } )` );
		const help = ( name, text ) => { if ( ! this.helpers.has( name ) ) this.helpers.set( name, text( name, this.type( T ) ) ); return name; };
		if ( a === undefined ) return null;
		if ( a.texture !== undefined ) return this.sample( n, l );
		if ( L === 1 && SAME.has( n ) ) return r( T, `${ n }( ${ a.c } )` );
		if ( L === 1 && RENAME[ n ] ) return r( T, `${ RENAME[ n ] }( ${ a.c } )` );
		if ( COMPARE[ n ] && L === 2 ) return r( vec( 'bool', size( T ) ), `( ${ a.c } ${ COMPARE[ n ] } ${ b.c } )` );
		if ( PACK[ n ] ) return r( PACK[ n ][ 0 ], `${ PACK[ n ][ 1 ] }( ${ a.c } )` );

		switch ( n ) {

			case 'dFdy': return this.make( T, `( §glsl_host§.x * dpdy( ${ a.c } ) )` ); // which row is the bottom: the host's to say
			case 'atan': return L === 2 ? r( T, `atan2( ${ a.c }, ${ b.c } )` ) : r( T, `atan( ${ a.c } )` );
			case 'pow': return r( T, `pow( ${ a.c }, ${ b.c } )` );
			case 'min': case 'max': return r( T, `${ n }( ${ a.c }, ${ as( b, T ) } )` );
			case 'clamp': return r( T, `min( max( ${ a.c }, ${ as( b, T ) } ), ${ as( c, T ) } )` ); // WGSL's own refuses constants the wrong way round
			case 'mix': return elem( c.t ) === 'bool' ? r( T, `select( ${ a.c }, ${ b.c }, ${ c.c } )` ) : r( T, `mix( ${ a.c }, ${ b.c }, ${ c.c } )` );
			case 'step': return r( b.t, `step( ${ as( a, b.t ) }, ${ b.c } )` );
			case 'smoothstep': { const t = c.t, f = `g_smoothstep_${ t }`, W = this.type( t ); if ( ! this.helpers.has( f ) ) this.helpers.set( f, `fn ${ f }( a : ${ W }, b : ${ W }, x : ${ W } ) -> ${ W } { let t = saturate( ( x - a ) / ( b - a ) ); return t * t * ( 3.0 - 2.0 * t ); }` ); return this.make( t, `${ f }( ${ as( a, t ) }, ${ as( b, t ) }, ${ c.c } )` ); } // edges the wrong way round are common in apps, and an error in WGSL
			case 'mod': return this.make( T, `${ help( `g_mod_${ T }`, ( f, W ) => `fn ${ f }( x : ${ W }, y : ${ W } ) -> ${ W } { return x - y * floor( x / y ); }` ) }( ${ a.c }, ${ as( b, T ) } )` );
			case 'length': case 'distance': return r( 'float', `${ n }( ${ l.map( e => e.c ).join( ', ' ) } )` );
			case 'dot': return r( 'float', T === 'float' ? `( ${ a.c } * ${ b.c } )` : `dot( ${ a.c }, ${ b.c } )` );
			case 'normalize': return r( T, T === 'float' ? `sign( ${ a.c } )` : `normalize( ${ a.c } )` );
			case 'cross': return r( 'vec3', `cross( ${ a.c }, ${ b.c } )` );
			case 'reflect': case 'refract': case 'faceforward': if ( T === 'float' ) return null; return r( T, `${ n === 'faceforward' ? 'faceForward' : n }( ${ l.map( e => e.c ).join( ', ' ) } )` );
			case 'any': case 'all': return r( 'bool', `${ n }( ${ a.c } )` );
			case 'not': return r( T, `( ! ${ a.c } )` );
			case 'transpose': { const m = MAT[ T ]; return r( m.c === m.r ? T : `mat${ m.r }x${ m.c }`, `transpose( ${ a.c } )` ); }
			case 'determinant': return r( 'float', `determinant( ${ a.c } )` );
			case 'matrixCompMult': return this.make( T, `${ help( `g_comp_${ T }`, ( f, W ) => `fn ${ f }( a : ${ W }, b : ${ W } ) -> ${ W } { return ${ W }( ${ Array.from( { length: MAT[ T ].c }, ( _, i ) => `a[ ${ i } ] * b[ ${ i } ]` ).join( ', ' ) } ); }` ) }( ${ a.c }, ${ b.c } )` );
			case 'outerProduct': { const m = Object.keys( MAT ).find( k => MAT[ k ].c === size( b.t ) && MAT[ k ].r === size( T ) ), f = `g_outer_${ m }`; this.helpers.set( f, `fn ${ f }( a : ${ this.type( T ) }, b : ${ this.type( b.t ) } ) -> ${ this.type( m ) } { return ${ this.type( m ) }( ${ Array.from( { length: size( b.t ) }, ( _, i ) => `a * b[ ${ i } ]` ).join( ', ' ) } ); }` ); return this.make( m, `${ f }( ${ a.c }, ${ b.c } )` ); }
			case 'inverse': return this.make( T, `${ help( `g_inverse_${ T }`, ( f, W ) => inverse( f, W, MAT[ T ].c ) ) }( ${ a.c } )` );
			case 'isnan': case 'isinf': { const t = vec( 'bool', size( T ) ), f = `g_${ n }_${ T }`, u = this.type( vec( 'uint', size( T ) ) ); this.helpers.set( f, `fn ${ f }( x : ${ this.type( T ) } ) -> ${ this.type( t ) } { return ( bitcast<${ u }>( x ) & ${ u }( 0x7fffffffu ) ) ${ n === 'isnan' ? '>' : '==' } ${ u }( 0x7f800000u ); }` ); return this.make( t, `${ f }( ${ a.c } )` ); }
			case 'floatBitsToInt': case 'floatBitsToUint': case 'intBitsToFloat': case 'uintBitsToFloat': { const t = vec( n.endsWith( 'Float' ) ? 'float' : n.endsWith( 'Uint' ) ? 'uint' : 'int', size( T ) ); return r( t, `bitcast<${ this.type( t ) }>( ${ a.c } )` ); }
			case 'modf': { const t = this.fresh(), x = this.fresh(); this.out.push( `let ${ x } = ${ a.c };`, `let ${ t } = trunc( ${ x } );` ); this.assign( b, this.make( T, t ) ); return this.make( T, `( ${ x } - ${ t } )` ); }

		}

		return null;

	}

	sample( n, l ) {

		const a = l[ 0 ], m = SAMPLER.exec( a.t ); if ( m === null ) this.fail( `${ n }( ${ a.t } )` );
		const [ , letter, shape, shadow ] = m, E = letter === 'i' ? 'int' : letter === 'u' ? 'uint' : 'float', R = shadow ? 'float' : vec( E, 4 ), dims = shape === '2D' ? 2 : 3, lay = shape === '2DArray';
		const pc = e => { const t = this.fresh(); this.out.push( `let ${ t } = ${ e.c };` ); return this.make( e.t, t ); }; // read more than once
		let op, x = l.slice( 1 ), t = R;

		if ( n === 'textureSize' ) { op = 'size'; t = dims === 2 || shape === 'Cube' ? 'ivec2' : 'ivec3'; if ( x.length === 0 ) x = [ this.make( 'int', '0i', true ) ]; } else if ( n === 'texelFetch' ) op = 'fetch';
		else {

			if ( ! /^texture(Proj)?(Lod|Grad)?(Offset)?$/.test( n ) ) return null;
			if ( /Proj/.test( n ) ) { const c = pc( x[ 0 ] ), w = 'xyzw'[ size( c.t ) - 1 ]; if ( dims !== 2 ) return null; x[ 0 ] = shadow ? this.make( 'vec3', `( ${ c.c }.xyz / ${ c.c }.w )` ) : this.make( 'vec2', `( ${ c.c }.xy / ${ c.c }.${ w } )` ); }
			if ( shadow ) { const c = pc( x[ 0 ] ), s = 'xyz'.slice( 0, dims ); x.splice( 0, 1, this.make( vec( 'float', dims ), `${ c.c }.${ s }` ), this.make( 'float', `${ c.c }.${ 'xyzw'[ dims ] }` ) ); }
			op = ( shadow ? 'cmp' : '' ) + ( /Lod/.test( n ) ? 'lod' : /Grad/.test( n ) ? 'grad' : x.length > ( shadow ? 2 : 1 ) + ( /Offset/.test( n ) ? 1 : 0 ) ? 'bias' : 'plain' ) + ( /Offset/.test( n ) ? 'offset' : '' );

		}

		const key = a.texture + ' ' + op; let acc = this.accesses.get( key );
		if ( acc === undefined ) {

			if ( ! this.textures.has( a.texture ) ) this.textures.set( a.texture, { type: a.t, shape, shadow: !! shadow, e: E, i: this.textures.size } );
			this.accesses.set( key, acc = { texture: a.texture, op, name: `tx${ this.textures.get( a.texture ).i }_${ op }`, params: x.map( e => this.type( e.t ) ), result: this.type( t ), layered: lay, shape, shadow: !! shadow, e: E } );

		}

		const e = this.make( t, `${ acc.name }( ${ x.map( e => e.c ).join( ', ' ) } )` ); return e;

	}

}

function inverse( f, W, n ) {

	if ( n === 2 ) return `fn ${ f }( m : ${ W } ) -> ${ W } { return ( 1.0 / determinant( m ) ) * ${ W }( m[1][1], -m[0][1], -m[1][0], m[0][0] ); }`;
	if ( n === 3 ) return `fn ${ f }( m : ${ W } ) -> ${ W } { let a = cross( m[1], m[2] ); let b = cross( m[2], m[0] ); let c = cross( m[0], m[1] ); return ( 1.0 / dot( m[0], a ) ) * transpose( ${ W }( a, b, c ) ); }`;
	return `fn ${ f }( m : ${ W } ) -> ${ W } { let s0 = m[0][0] * m[1][1] - m[1][0] * m[0][1]; let s1 = m[0][0] * m[1][2] - m[1][0] * m[0][2]; let s2 = m[0][0] * m[1][3] - m[1][0] * m[0][3]; let s3 = m[0][1] * m[1][2] - m[1][1] * m[0][2]; let s4 = m[0][1] * m[1][3] - m[1][1] * m[0][3]; let s5 = m[0][2] * m[1][3] - m[1][2] * m[0][3];
let c5 = m[2][2] * m[3][3] - m[3][2] * m[2][3]; let c4 = m[2][1] * m[3][3] - m[3][1] * m[2][3]; let c3 = m[2][1] * m[3][2] - m[3][1] * m[2][2]; let c2 = m[2][0] * m[3][3] - m[3][0] * m[2][3]; let c1 = m[2][0] * m[3][2] - m[3][0] * m[2][2]; let c0 = m[2][0] * m[3][1] - m[3][0] * m[2][1];
return ( 1.0 / ( s0 * c5 - s1 * c4 + s2 * c3 + s3 * c2 - s4 * c1 + s5 * c0 ) ) * ${ W }( m[1][1] * c5 - m[1][2] * c4 + m[1][3] * c3, - m[0][1] * c5 + m[0][2] * c4 - m[0][3] * c3, m[3][1] * s5 - m[3][2] * s4 + m[3][3] * s3, - m[2][1] * s5 + m[2][2] * s4 - m[2][3] * s3, - m[1][0] * c5 + m[1][2] * c2 - m[1][3] * c1, m[0][0] * c5 - m[0][2] * c2 + m[0][3] * c1, - m[3][0] * s5 + m[3][2] * s2 - m[3][3] * s1, m[2][0] * s5 - m[2][2] * s2 + m[2][3] * s1,
m[1][0] * c4 - m[1][1] * c2 + m[1][3] * c0, - m[0][0] * c4 + m[0][1] * c2 - m[0][3] * c0, m[3][0] * s4 - m[3][1] * s2 + m[3][3] * s0, - m[2][0] * s4 + m[2][1] * s2 - m[2][3] * s0, - m[1][0] * c3 + m[1][1] * c1 - m[1][2] * c0, m[0][0] * c3 - m[0][1] * c1 + m[0][2] * c0, - m[3][0] * s3 + m[3][1] * s1 - m[3][2] * s0, m[2][0] * s3 - m[2][1] * s1 + m[2][2] * s0 ); }`;

}

export function translate( source, stage ) { return new Translator( source, stage ).run(); }
