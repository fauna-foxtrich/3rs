// What a WGSL text says, as far as the draw oracle needs it ( 3rs/WEBGPU-SEAM.md, "The draw oracle" ): where things lie ( structs, bindings ), which
// uniforms a shader reads, what an expression like `objects[ item ].world` is for instance i, and whether a shader for many objects is the
// shader for one with other places to read from. Everything is taken from the text that the device was given, never from a description of it.

const TOKEN = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|[A-Za-z_]\w*|0[xX][\da-fA-F]+[iu]?|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?[iufh]?|\S/g;
const IDENT = /^[A-Za-z_]/, SWIZZLE = /^(?:[xyzw]{1,4}|[rgba]{1,4})$/, SCALARS = [ 'f32', 'i32', 'u32' ];
export const tokens = code => code.match( TOKEN ).filter( t => ! t.startsWith( '//' ) && ! t.startsWith( '/*' ) );
const fail = m => { throw new Error( m ); };
const up = ( n, a ) => Math.ceil( n / a ) * a;

// index behind the bracket that closes the one at i
const PAIR = { '(': ')', '{': '}', '[': ']', '<': '>' };
const close = ( t, i ) => { const a = t[ i ], b = PAIR[ a ]; for ( let d = 0; i < t.length; i ++ ) { if ( t[ i ] === a ) d ++; else if ( t[ i ] === b && -- d === 0 ) return i + 1; } return fail( 'no ' + b ); };
const split = ( t, by = ',' ) => { const out = [ [] ]; let d = 0; for ( const x of t ) { if ( '([{<'.includes( x ) ) d ++; else if ( ')]}>'.includes( x ) ) d --; if ( x === by && d === 0 ) out.push( [] ); else out.at( - 1 ).push( x ); } return out.filter( x => x.length ); };

// ---- types

const typeOf = ( M, t ) => {

	const name = t[ 0 ], args = t[ 1 ] === '<' ? split( t.slice( 2, - 1 ) ) : []; let m;
	if ( M.aliases.has( name ) ) return typeOf( M, M.aliases.get( name ) );
	if ( SCALARS.includes( name ) ) return { k: 'scalar', t: name };
	if ( name === 'atomic' ) return typeOf( M, args[ 0 ] );
	if ( ( m = /^vec([234])([fiu]?)$/.exec( name ) ) ) { const of = m[ 2 ] ? m[ 2 ] + '32' : args[ 0 ]?.[ 0 ]; return SCALARS.includes( of ) ? { k: 'vec', n: + m[ 1 ], t: of } : { k: 'other', text: t.join( '' ) }; }
	if ( ( m = /^mat([234])x([234])(f?)$/.exec( name ) ) ) return m[ 3 ] || args[ 0 ]?.[ 0 ] === 'f32' ? { k: 'mat', c: + m[ 1 ], r: + m[ 2 ], t: 'f32' } : { k: 'other', text: t.join( '' ) };
	if ( name === 'array' && args.length ) { const n = args[ 1 ] === undefined ? null : parseInt( M.consts.get( args[ 1 ][ 0 ] ) ?? args[ 1 ][ 0 ] ); return Number.isNaN( n ) || args[ 1 ]?.length > 1 ? { k: 'other', text: t.join( '' ) } : { k: 'array', of: typeOf( M, args[ 0 ] ), n }; }
	if ( M.structs.has( name ) ) return { k: 'struct', name, members: M.structs.get( name ) };
	return { k: 'other', text: t.join( '' ) };

};

// size and alignment of a type in a buffer ( WGSL 14.4.1 ); of an array without a length the size of none
export const layout = T => {

	if ( T.layout ) return T.layout;
	const vec = n => ( { size: n * 4, align: n === 2 ? 8 : 16 } ); let L;
	if ( T.k === 'scalar' ) L = { size: 4, align: 4 };
	else if ( T.k === 'vec' ) L = vec( T.n );
	else if ( T.k === 'mat' ) { const c = vec( T.r ), stride = up( c.size, c.align ); L = { size: stride * T.c, align: c.align, stride }; }
	else if ( T.k === 'array' ) { const e = layout( T.of ), stride = up( e.size, e.align ); L = { size: stride * ( T.n ?? 0 ), align: e.align, stride }; }
	else if ( T.k === 'struct' ) { let at = 0, align = 1; const offsets = new Map(); for ( const m of T.members ) { const l = layout( m.type ), a = + ( m.at.align ?? l.align ); at = up( at, a ); offsets.set( m.name, at ); at += + ( m.at.size ?? l.size ); align = Math.max( align, a ); } L = { size: up( at, align ), align, offsets }; }
	else fail( 'no layout for ' + T.text );
	return T.layout = L;

};

// the 32 bit words of a value at byte `at`, without what lies between them
export const places = ( T, at, out = [] ) => {

	if ( T.k === 'scalar' ) out.push( at >>> 2 );
	else if ( T.k === 'vec' ) for ( let i = 0; i < T.n; i ++ ) out.push( ( at >>> 2 ) + i );
	else if ( T.k === 'mat' ) for ( let c = 0; c < T.c; c ++ ) for ( let r = 0; r < T.r; r ++ ) out.push( ( at + c * layout( T ).stride >>> 2 ) + r );
	else if ( T.k === 'array' ) for ( let i = 0; i < T.n; i ++ ) places( T.of, at + i * layout( T ).stride, out );
	else if ( T.k === 'struct' ) for ( const m of T.members ) places( m.type, at + layout( T ).offsets.get( m.name ), out );
	else fail( 'no layout for ' + T.text );
	return out;

};

export const show = T => T.k === 'scalar' ? T.t : T.k === 'vec' ? `vec${T.n}<${T.t}>` : T.k === 'mat' ? `mat${T.c}x${T.r}<f32>` : T.k === 'array' ? `array<${show( T.of )}${T.n === null ? '' : ',' + T.n}>` : T.k === 'struct' ? '{' + T.members.map( m => show( m.type ) ) + '}' : T.text;

// ---- a module

const attributes = ( t, i ) => { const at = {}; while ( t[ i ] === '@' ) { const k = t[ i + 1 ]; i += 2; at[ k ] = ''; if ( t[ i ] === '(' ) { const e = close( t, i ); at[ k ] = t.slice( i + 1, e - 1 ).join( '' ); i = e; } } return [ at, i ]; };
const field = t => { const [ at, i ] = attributes( t, 0 ); return { at, name: t[ i ], text: t.slice( i + 2 ), tokens: t }; }; // @a name : type

const modules = new Map();
export function parse( code ) {

	let M = modules.get( code ); if ( M !== undefined ) return M;
	const t = tokens( code ); M = { code, structs: new Map(), aliases: new Map(), consts: new Map(), globals: new Map(), fns: new Map(), items: [], declared: new Map(), members: new Set() };
	const declare = n => M.declared.set( n, ( M.declared.get( n ) ?? 0 ) + 1 );
	for ( let i = 0; i < t.length; ) {

		if ( t[ i ] === ';' ) { i ++; continue; }
		const [ at, j ] = attributes( t, i ), k = t[ j ]; let e;
		if ( k === 'struct' ) { e = close( t, j + 2 ); const members = split( t.slice( j + 3, e - 1 ) ).map( field ); M.structs.set( t[ j + 1 ], members ); declare( t[ j + 1 ] ); for ( const m of members ) M.members.add( m.name ); M.items.push( { kind: 'struct', name: t[ j + 1 ], members } ); }
		else if ( k === 'fn' ) { const p = close( t, j + 2 ), b = t.indexOf( '{', p ); e = close( t, b ); const f = { kind: 'fn', name: t[ j + 1 ], at, params: split( t.slice( j + 3, p - 1 ) ).map( field ), ret: t.slice( p, b ), body: t.slice( b, e ) }; declare( f.name ); for ( const q of f.params ) declare( q.name ); M.fns.set( f.name, f ); M.items.push( f ); }
		else {

			e = t.indexOf( ';', j ) + 1; if ( e === 0 ) fail( 'no ;' ); const s = t.slice( j, e - 1 );
			if ( k === 'alias' ) { M.aliases.set( s[ 1 ], s.slice( 3 ) ); declare( s[ 1 ] ); }
			else if ( k === 'const' || k === 'override' ) { const q = s.indexOf( '=' ); M.consts.set( s[ 1 ], s[ q + 1 ] ); declare( s[ 1 ] ); M.items.push( { kind: k, name: s[ 1 ], text: s } ); }
			else if ( k === 'var' ) { let p = 1, space = [ '' ]; if ( s[ 1 ] === '<' ) { p = close( s, 1 ); space = split( s.slice( 2, p - 1 ) ).map( x => x.join( '' ) ); } const q = s.indexOf( '=' ), g = { kind: 'var', name: s[ p ], space: space[ 0 ], access: space[ 1 ] ?? 'read', text: s.slice( p + 2, q < 0 ? undefined : q ), tokens: s, resource: at.binding !== undefined, group: + at.group, binding: + at.binding }; declare( g.name ); M.globals.set( g.name, g ); M.items.push( g ); }
			else M.items.push( { kind: 'directive', text: s } );

		}

		i = e;

	}

	for ( const ms of M.structs.values() ) for ( const m of ms ) Object.defineProperty( m, 'type', { configurable: true, get() { const type = typeOf( M, m.text ); Object.defineProperty( m, 'type', { value: type } ); return type; } } );
	for ( const g of M.globals.values() ) g.type = typeOf( M, g.text );
	for ( const f of M.fns.values() ) for ( let i = 0; i < f.body.length; i ++ ) if ( [ 'let', 'var', 'const' ].includes( f.body[ i ] ) ) declare( f.body[ f.body[ i + 1 ] === '<' ? close( f.body, i + 1 ) : i + 1 ] );
	modules.set( code, M );
	return M;

}

export const entry = ( M, stage, name ) => [ ...M.fns.values() ].find( f => f.at[ stage ] !== undefined && ( name === undefined || f.name === name ) ) ?? fail( 'no ' + stage + ' entry ' + ( name ?? '' ) );

// the resources a text names, and of uniform structs which members ( null: all of it )
export const used = M => {

	if ( M.used ) return M.used;
	const out = new Map();
	for ( const f of M.fns.values() ) for ( let i = 0; i < f.body.length; i ++ ) {

		const g = f.body[ i - 1 ] === '.' ? undefined : M.globals.get( f.body[ i ] ); if ( g === undefined || ! g.resource ) continue;
		if ( ! out.has( g ) ) out.set( g, new Set() );
		if ( g.type.k === 'struct' && f.body[ i + 1 ] === '.' ) out.get( g )?.add( f.body[ i + 2 ] ); else out.set( g, null );

	}

	return M.used = out;

};

export const asks = ( M, builtin ) => { const has = a => a.some( p => p.at.builtin === builtin ); return [ ...M.fns.values() ].some( f => has( f.params ) ) || [ ...M.structs.values() ].some( has ); };

// ---- expressions: what the many-object shader reads, worked out for one instance

const bits = x => new Uint32Array( new Float32Array( [ x ] ).buffer )[ 0 ];
const LEVEL = { '|': 1, '^': 2, '&': 3, '<<': 4, '>>': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6 };
export function expression( t ) {

	let i = 0;
	const op = () => ( t[ i ] === '<' || t[ i ] === '>' ) && t[ i + 1 ] === t[ i ] ? t[ i ] + t[ i ] : t[ i ];
	const args = end => { const a = []; while ( t[ i ] !== end ) { a.push( binary( 1 ) ); if ( t[ i ] === ',' ) i ++; else if ( t[ i ] !== end ) fail( 'cannot read ' + t.join( ' ' ) ); } i ++; return a; };
	const primary = () => {

		const x = t[ i ++ ]; let e;
		if ( x === undefined ) fail( 'cannot read ' + t.join( ' ' ) );
		if ( x === '(' ) { e = { op: 'paren', a: binary( 1 ) }; if ( t[ i ++ ] !== ')' ) fail( 'cannot read ' + t.join( ' ' ) ); }
		else if ( /^\d/.test( x ) ) { const float = /[.fh]|^\d+e/i.test( x ) && ! /^0x/i.test( x ); e = { op: 'number', float, v: float ? bits( parseFloat( x ) ) : parseInt( x ) }; }
		else if ( IDENT.test( x ) ) { let type = [ x ]; if ( t[ i ] === '<' ) { const c = close( t, i ); type = t.slice( i - 1, c ); i = c; } if ( t[ i ] === '(' ) { i ++; e = { op: 'call', type, args: args( ')' ) }; } else e = { op: 'name', name: x }; }
		else fail( 'cannot read ' + t.join( ' ' ) );
		for ( ;; ) if ( t[ i ] === '.' ) { e = { op: 'member', a: e, name: t[ i + 1 ] }; i += 2; } else if ( t[ i ] === '[' ) { i ++; const [ b, more ] = args( ']' ); if ( more ) fail( 'cannot read ' + t.join( ' ' ) ); e = { op: 'index', a: e, b }; } else return e;

	};

	const binary = level => { let a = primary(); for ( ;; ) { const o = op(), l = LEVEL[ o ]; if ( l === undefined || l < level ) return a; i += o.length; a = { op: 'binary', o, a, b: binary( l + 1 ) }; } };
	const e = binary( 1 ); if ( i !== t.length ) fail( 'cannot read ' + t.join( ' ' ) );
	return e;

}

// A value: { type, words } or, as long as it lies in a buffer, { type, from: binding, at }.
// env: { i: instance, resource( g ): { words, size ( bytes bound ) }, attribute( location ): words, names: Map of what stands for a name }
export const value = v => { if ( v.words === undefined ) { const w = places( v.type, v.at ); if ( v.type.n === null ) fail( 'an array without a length as a value' ); v.words = w.map( p => { if ( p * 4 + 4 > v.from.size ) fail( `reads byte ${p * 4} of a binding of ${v.from.size}` ); return v.from.words[ p ]; } ); } return v.words; };
const int = v => { if ( v.type.k !== 'scalar' || v.type.t === 'f32' ) fail( 'an index that is not an integer' ); const w = value( v )[ 0 ]; return v.type.t === 'i32' ? w | 0 : w; };
const F32 = { k: 'scalar', t: 'f32' }, U32 = { k: 'scalar', t: 'u32' }, LITERAL = { k: 'scalar', t: 'u32', literal: true };

export function evaluate( e, env ) {

	const on = x => evaluate( x, env );
	if ( e.op === 'paren' ) return on( e.a );
	if ( e.op === 'number' ) return e.float ? { type: F32, words: [ e.v ] } : { type: LITERAL, words: [ e.v >>> 0 ] };
	if ( e.op === 'name' ) { const s = env.names.get( e.name ); if ( s === undefined ) fail( 'what is ' + e.name + '?' ); return s( env ); }
	if ( e.op === 'binary' ) { const a = on( e.a ), b = on( e.b ), x = int( a ), y = int( b ), type = a.type.literal ? b.type : a.type; if ( ( e.o === '/' || e.o === '%' ) && y === 0 ) fail( 'a division by 0' ); return { type, words: [ ( { '+': x + y, '-': x - y, '*': Math.imul( x, y ), '/': Math.trunc( x / y ), '%': x % y, '&': x & y, '|': x | y, '^': x ^ y, '<<': x << y, '>>': type.t === 'i32' ? x >> y : x >>> y } )[ e.o ] >>> 0 ] }; }
	if ( e.op === 'member' ) {

		const a = on( e.a ), T = a.type;
		if ( T.k === 'struct' ) { const m = T.members.find( m => m.name === e.name ) ?? fail( 'no member ' + e.name ); return { type: m.type, from: a.from, at: a.at + layout( T ).offsets.get( m.name ) }; }
		if ( T.k !== 'vec' || ! SWIZZLE.test( e.name ) ) fail( 'no ' + e.name + ' in ' + show( T ) );
		const w = value( a ), s = [ ...e.name ].map( c => 'xyzw'.includes( c ) ? 'xyzw'.indexOf( c ) : 'rgba'.indexOf( c ) ); if ( s.some( k => k >= T.n ) ) fail( 'no ' + e.name + ' in ' + show( T ) );
		return { type: s.length === 1 ? { k: 'scalar', t: T.t } : { k: 'vec', n: s.length, t: T.t }, words: s.map( k => w[ k ] ) };

	}

	if ( e.op === 'index' ) {

		const a = on( e.a ), k = int( on( e.b ) ), T = a.type;
		if ( T.k === 'array' ) { const { stride } = layout( T ), n = T.n ?? Math.floor( ( a.from.size - a.at ) / stride ); if ( k < 0 || k >= n ) fail( `reads element ${k} of ${n}` ); return { type: T.of, from: a.from, at: a.at + k * stride }; }
		const n = T.k === 'mat' ? T.c : T.k === 'vec' ? T.n : fail( 'no elements in ' + show( T ) ), r = T.k === 'mat' ? T.r : 1; if ( k < 0 || k >= n ) fail( `reads element ${k} of ${n}` );
		return { type: T.k === 'mat' ? { k: 'vec', n: T.r, t: 'f32' } : { k: 'scalar', t: T.t }, words: value( a ).slice( k * r, k * r + r ) };

	}

	const args = e.args.map( on ), name = e.type[ 0 ];
	if ( name === 'transpose' ) { const T = args[ 0 ].type; if ( T.k !== 'mat' ) fail( 'transpose of no matrix' ); const w = value( args[ 0 ] ); return { type: { k: 'mat', c: T.r, r: T.c, t: 'f32' }, words: Array.from( { length: w.length }, ( _, i ) => w[ ( i % T.c ) * T.r + Math.floor( i / T.c ) ] ) }; }
	let T = typeOf( env.module, e.type ); if ( T.k === 'other' ) { const m = /^vec([234])$|^mat([234])x([234])$/.exec( name ), t = args[ 0 ]?.type.t; T = m === null || t === undefined ? fail( `cannot work out ${name}()` ) : m[ 1 ] ? { k: 'vec', n: + m[ 1 ], t } : { k: 'mat', c: + m[ 2 ], r: + m[ 3 ], t }; }
	const n = T.k === 'scalar' ? 1 : T.k === 'vec' ? T.n : T.k === 'mat' ? T.c * T.r : fail( `cannot work out ${name}()` );
	if ( T.t === 'f32' ) args.forEach( ( a, i ) => { if ( a.type.literal ) args[ i ] = { type: F32, words: [ bits( a.words[ 0 ] ) ] }; } );
	const w = args.flatMap( value );
	if ( args.some( a => a.type.t === undefined || ( a.type.t === 'f32' ) !== ( T.t === 'f32' ) ) ) fail( `cannot work out ${name}(), it converts` );
	if ( T.k === 'vec' && args.length === 1 && w.length === 1 ) return { type: T, words: Array( n ).fill( w[ 0 ] ) };
	return w.length === n ? { type: T, words: w } : fail( `${name}() of ${w.length} numbers` );

}

// ---- is the shader for many the shader for one?

// the statements of an entry function that say `name = E;` or `let name = E;`
const assignment = ( f, name, member ) => {

	const b = f.body, found = []; let depth = 0;
	for ( let i = 0; i < b.length; i ++ ) {

		if ( b[ i ] === '{' ) depth ++; else if ( b[ i ] === '}' ) depth --;
		if ( b[ i ] !== name || ( member ? b[ i - 1 ] !== '.' : b[ i - 1 ] === '.' ) ) continue;
		let from = member ? i - 2 : i; if ( b[ from - 1 ] === 'let' ) from --;
		let to = i + 1; if ( b[ from ] === 'let' && b[ to ] === ':' ) to = b.indexOf( '=', to );
		const starts = [ ';', '{', '}' ].includes( b[ from - 1 ] );
		if ( b[ to ] === '=' && b[ to + 1 ] !== '=' && starts ) { const end = b.indexOf( ';', to ); found.push( { from, to: end + 1, e: b.slice( to + 1, end ), depth, at: i } ); } else if ( /^[-+*\/%&|^<>]$/.test( b[ to ] ) && b[ to + 1 ] === '=' || b[ i - 1 ] === '&' ) fail( name + ' is changed in place' );

	}

	if ( found.length !== 1 || found[ 0 ].depth !== 1 ) fail( `${name} is not set exactly once, at the top of ${f.name}()` );
	if ( b.slice( 0, found[ 0 ].from ).includes( 'return' ) ) fail( `${name} is set behind a return` );
	return found[ 0 ];

};

// Compares two shaders. many, one: { vertex, fragment: module, vertexEntry, fragmentEntry }. reads: { vertex: { 'object.world': 'objects[ item ].world' }, fragment: … }.
// instanceAt: the locations of vertex attributes that step by instance. Returns { reads: [ { stage, name, member, type, get( env ) } ], rest: Map of
// resource of `many` -> the name `one` has for it, members: Map }, or throws what is wrong.
export function standsFor( many, one, reads, instanceAt ) {

	const all = [], rest = new Map(), memberOf = new Map(), cut = { vertex: new Set(), fragment: new Set() }, gone = { vertex: new Set(), fragment: new Set() }; // cut: statements `from`; gone: names that only carry the index
	const scope = {};

	const names = stage => scope[ stage ] ??= ( () => {

		const M = many[ stage ] ?? fail( 'no ' + stage + ' shader' ), f = entry( M, stage, many[ stage + 'Entry' ] ), S = entry( one[ stage ], stage, one[ stage + 'Entry' ] ), found = new Map();
		const carry = n => { gone[ stage ].add( n ); };
		const param = ( p, n ) => { // an input of the entry function

			if ( p.at.builtin === 'instance_index' ) { if ( stage !== 'vertex' || asks( one.vertex, 'instance_index' ) ) fail( 'the shader for one object asks for its instance_index too' ); carry( n ); return env => ( { type: U32, words: [ env.i ] } ); }
			if ( p.at.location === undefined ) fail( `${n} is no index` );
			if ( stage === 'vertex' ) { const type = typeOf( M, p.text ); if ( ! instanceAt.has( + p.at.location ) ) fail( `${n} does not step by instance` ); if ( S.params.some( q => q.at.location === p.at.location ) ) fail( `${n} is an attribute of the shader for one object too` ); carry( n ); return env => ( { type, words: env.attribute( + p.at.location, type ) } ); }
			if ( ! /^flat/.test( p.at.interpolate ?? '' ) ) fail( `${n} is interpolated` );
			const V = many.vertex, vf = entry( V, 'vertex', many.vertexEntry ), out = [ ...V.structs.values() ].flat().filter( m => m.at.location === p.at.location && /^flat/.test( m.at.interpolate ?? '' ) ); if ( out.length !== 1 ) fail( `${n}: the vertex shader has ${out.length} flat outputs at location ${p.at.location}` );
			carry( n ); gone.vertex.add( out[ 0 ].name ); const a = assignment( vf, out[ 0 ].name, true ); cut.vertex.add( a.from ); const get = compile( a.e, 'vertex' );
			return env => get( env );

		};

		return { get( n ) {

			if ( found.has( n ) ) return found.get( n );
			if ( ( M.declared.get( n ) ?? 0 ) > 1 ) fail( `${n} is declared more than once` );
			const g = M.globals.get( n ), p = f.params.find( p => p.name === n ); let s;
			if ( g?.resource ) { if ( g.space === 'storage' && g.access !== 'read' || ! [ 'storage', 'uniform' ].includes( g.space ) ) fail( `${n} can be written` ); s = env => ( { type: g.type, from: env.resource( g ), at: 0 } ); }
			else if ( p ) s = param( p, n );
			else if ( M.declared.has( n ) ) { // a variable or `let` that holds the index

				const a = assignment( f, n, false ), before = f.body.slice( 0, a.from ); if ( before.includes( n ) || ( g && before.some( ( x, i ) => M.fns.has( x ) && before[ i + 1 ] === '(' ) ) ) fail( `${n} is used before it is set` );
				if ( g ) for ( const o of M.fns.values() ) if ( o !== f && o.body.some( ( x, i ) => x === n && o.body[ i + 1 ] === '=' && o.body[ i + 2 ] !== '=' ) ) fail( `${n} is set in ${o.name}() too` );
				cut[ stage ].add( a.from ); gone[ stage ].add( n ); s = compile( a.e, stage );

			} else fail( 'what is ' + n + '?' );
			found.set( n, s ); return s;

		}, f };

	} )();

	// names are looked up now, all of them, so that what carries the index is known before the texts are compared
	const compile = ( t, stage ) => { const e = expression( t ), to = names( stage ), module = many[ stage ], seen = x => { if ( x.op === 'name' ) to.get( x.name ); for ( const y of [ x.a, x.b, ...( x.args ?? [] ) ] ) if ( y ) seen( y ); }; seen( e ); const get = env => evaluate( e, { ...env, module, names: to } ); get.e = e; get.local = tokens( t.join( ' ' ) ).some( n => to.f.params.some( p => p.name === n ) || ( many[ stage ].declared.has( n ) && ! many[ stage ].globals.has( n ) && ! many[ stage ].members.has( n ) ) ); return get; };

	const wanted = {};
	for ( const stage of [ 'vertex', 'fragment' ] ) wanted[ stage ] = Object.entries( reads[ stage ] ?? {} ).map( ( [ key, text ] ) => {

		const [ name, member ] = key.split( '.' ), g = one[ stage ]?.globals.get( name ), type = member === undefined ? g?.type : g?.type.members?.find( m => m.name === member )?.type;
		if ( ! g?.resource || type === undefined ) fail( `the shader for one object has no ${key}` );
		const t = tokens( text ), get = compile( t, stage ); if ( get.e.op === 'binary' ) fail( `${text} needs brackets` );
		all.push( { stage, name, member, type, get, text } );
		return { to: member === undefined ? [ '\u0001' + name ] : [ '\u0001' + name, '.', '\u0001' + member ], key, t, get };

	} ).sort( ( a, b ) => b.t.length - a.t.length );

	for ( const stage of [ 'vertex', 'fragment' ] ) {

		const B = many[ stage ], S = one[ stage ]; if ( ! B !== ! S ) fail( 'one of the two has no ' + stage + ' shader' ); if ( ! B ) continue;
		const f = entry( B, stage, many[ stage + 'Entry' ] ), { [ stage ]: lost } = gone;

		// this shader as the one for one object would be written
		const plain = g => {

			const out = [], b = g.body;
			next: for ( let i = 0; i < b.length; i ++ ) {

				if ( g === f && cut[ stage ].has( i ) ) { i = b.indexOf( ';', i ); continue; }
				if ( b[ i - 1 ] !== '.' ) for ( const w of wanted[ stage ] ) if ( w.t.every( ( x, k ) => b[ i + k ] === x ) ) { if ( g !== f && w.get.local ) fail( `${w.key} in ${g.name}(): its index is not known there` ); out.push( ...w.to ); i += w.t.length - 1; continue next; }
				out.push( b[ i ] );

			}

			return out;

		};

		const marked = g => { const out = g.body.slice(); for ( let i = 0; i < out.length; i ++ ) if ( out[ i - 1 ] !== '.' ) for ( const w of wanted[ stage ] ) { const [ n, , m ] = w.to.map( x => x.slice( 1 ) ); if ( out[ i ] === n && ( w.to.length === 1 || out[ i + 2 ] === m ) ) { out[ i ] = w.to[ 0 ]; if ( w.to.length > 1 ) out[ i + 2 ] = w.to[ 2 ]; } } return out; };

		const ofResources = M => { const s = new Set(), add = t => { for ( const x of t ) if ( M.structs.has( x ) && ! s.has( x ) ) { s.add( x ); M.structs.get( x ).forEach( m => add( m.text ) ); } }; for ( const g of M.globals.values() ) if ( g.resource ) add( g.text ); return s; };
		const stream = ( M, body, lost ) => { const skip = ofResources( M ), out = [], list = ( l, dot ) => l.filter( m => ! lost.has( m.name ) ).forEach( m => { const k = m.tokens.length - m.text.length - 2; out.push( ...m.tokens.slice( 0, k ), ...dot, ...m.tokens.slice( k ), ',' ); } ); // ( a member's name always stands behind a dot )
			 for ( const x of M.items ) { if ( ( x.kind === 'struct' && skip.has( x.name ) ) || x.resource || lost.has( x.name ) ) continue; out.push( '\u0000' + x.kind ); if ( x.kind === 'struct' ) { out.push( x.name ); list( x.members, '.' ); } else if ( x.kind === 'fn' ) { out.push( x.name, ...Object.entries( x.at ).flat() ); list( x.params, '' ); out.push( ...x.ret, ...body( x ) ); } else out.push( ...( x.tokens ?? x.text ) ); } return out; };
		const a = stream( B, plain, lost ), c = stream( S, marked, new Set() ), there = new Map(), back = new Map(), mThere = new Map(), mBack = new Map();
		const pair = ( x, y, m, n ) => ( m.get( x ) ?? y ) === y && ( n.get( y ) ?? x ) === x && ( m.set( x, y ), n.set( y, x ), true );
		for ( let i = 0; i < Math.max( a.length, c.length ); i ++ ) {

			const x = a[ i ], y = c[ i ]; let ok = x === y;
			if ( x !== undefined && IDENT.test( x ) && lost.has( x ) && ( a[ i - 1 ] !== '.' || B.members.has( x ) ) ) fail( `${x}, which carries the index, is used for something else: ${a.slice( Math.max( 0, i - 6 ), i + 6 ).join( ' ' )}` );
			if ( x !== undefined && y !== undefined && IDENT.test( x ) && IDENT.test( y ) ) {

				if ( a[ i - 1 ] === '.' ) { const p = B.members.has( x ) && ! SWIZZLE.test( x ), q = S.members.has( y ) && ! SWIZZLE.test( y ); ok = p === q && ( p ? pair( x, y, mThere, mBack ) : x === y ); }
				else { const p = B.declared.has( x ), q = S.declared.has( y ); ok = p === q && ( p ? pair( x, y, there, back ) : x === y ); }

			}

			if ( ! ok ) fail( `the ${stage} shader is another one: here  ${a.slice( Math.max( 0, i - 8 ), i + 8 ).join( ' ' )}  there  ${c.slice( Math.max( 0, i - 8 ), i + 8 ).join( ' ' )}`.replace( /[\u0000\u0001]/g, '' ) );

		}

		for ( const [ x, y ] of there ) { // what both still read from a binding of their own

			const g = B.globals.get( x ), h = S.globals.get( y ); if ( ! g?.resource && ! h?.resource ) continue;
			if ( ! g?.resource || ! h?.resource || g.space !== h.space || g.access !== h.access ) fail( `${x} is not bound as ${y} is` );
			if ( g.type.k === 'struct' && h.type.k === 'struct' ) { for ( const m of h.type.members ) { const b = mBack.get( m.name ); if ( b === undefined ) continue; const n = g.type.members.find( q => q.name === b ); if ( n && show( n.type ) !== show( m.type ) ) fail( `${x}.${b} is ${show( n.type )}, not ${show( m.type )}` ); } } else if ( show( g.type ) !== show( h.type ) ) fail( `${x} is ${show( g.type )}, not ${show( h.type )}` );
			const was = rest.get( y ), names = memberOf.get( y ) ?? new Map(); if ( was && ( was.group !== g.group || was.binding !== g.binding ) ) fail( `${x} is another binding in the two stages` );
			for ( const m of h.type.members ?? [] ) { const b = mBack.get( m.name ); if ( b === undefined ) continue; if ( ( names.get( m.name ) ?? b ) !== b ) fail( `${y}.${m.name} is another member in the two stages` ); names.set( m.name, b ); }
			rest.set( y, g ); memberOf.set( y, names );

		}

	}

	return { reads: all, rest, memberOf };

}
