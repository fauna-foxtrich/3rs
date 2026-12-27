// The Rust half of the code graph: a tokenizer and a name resolver for 3rs/kernel/src, which has no dependencies, no
// trait objects and few generics. Not a Rust front end. Same-name functions it cannot tell apart are all returned, as `maybe`.
import fs from 'node:fs';
import path from 'node:path';

const KEYWORDS = new Set( 'if while for match return loop in as let mut ref move else fn unsafe where impl dyn break Some Ok Err None Box Fn FnMut FnOnce'.split( ' ' ) );

export function tokens( src ) {

	const out = [], re = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|b?r(#*)"[\s\S]*?"\1|b?"(?:\\[\s\S]|[^"\\])*"|b?'(?:\\.[^']*|[^'\\])'|'\w+|0[xb][\da-fA-F_]+\w*|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?\w*|\w+|::|->|=>|==|!=|<=|>=|&&|\|\||\.\.=?|(?:<<|>>|[-+*/%&|^])=|\s+|./gu;
	let line = 1;
	for ( const m of src.matchAll( re ) ) {

		if ( ! /^(\s|\/\/|\/\*)/.test( m[ 0 ] ) ) out.push( { t: m[ 0 ], line } );
		for ( const c of m[ 0 ] ) if ( c === '\n' ) line ++;

	}

	return out;

}

// index of the token that closes the bracket at i
function close( T, i ) {

	const o = T[ i ].t, c = { '{': '}', '(': ')', '[': ']' }[ o ];
	for ( let d = 0; i < T.length; i ++ ) if ( T[ i ].t === o ) d ++; else if ( T[ i ].t === c && -- d === 0 ) return i;
	return T.length - 1;

}

const walk = d => fs.readdirSync( d, { withFileTypes: true } ).flatMap( e => e.isDirectory() ? walk( path.join( d, e.name ) ) : e.name.endsWith( '.rs' ) ? [ path.join( d, e.name ) ] : [] );

export function rustGraph( root ) {

	const dir = path.join( root, '3rs/kernel/src' ), fns = [], uses = new Map(), files = new Map();
	if ( ! fs.existsSync( dir ) ) return { fns, calls: () => [], fields: () => [], files };

	for ( const abs of walk( dir ) ) {

		const file = path.relative( root, abs ), src = fs.readFileSync( abs, 'utf8' ), T = tokens( src );
		files.set( file, src.split( '\n' ) );
		const mod = path.relative( dir, abs ).replace( /\.rs$/, '' ).replace( /\/mod$/, '' ).split( '/' ).filter( x => x !== 'lib' );
		uses.set( file, { names: new Map(), globs: [] } );
		const scopes = []; // { end, kind, name }

		for ( let i = 0; i < T.length; i ++ ) {

			while ( scopes.length && i > scopes.at( - 1 ).end ) scopes.pop();
			const t = T[ i ].t;
			if ( ( t === 'mod' || t === 'trait' ) && T[ i + 2 ]?.t === '{' ) scopes.push( { end: close( T, i + 2 ), kind: t, name: T[ i + 1 ].t } );
			else if ( t === 'trait' ) { let j = i; while ( T[ j ].t !== '{' ) j ++; scopes.push( { end: close( T, j ), kind: t, name: T[ i + 1 ].t } ); }
			else if ( t === 'impl' && ( i === 0 || [ '}', ';', ']' ].includes( T[ i - 1 ].t ) ) ) {

				let j = i, name = '', depth = 0;
				for ( ; T[ j ].t !== '{'; j ++ ) {

					if ( T[ j ].t === '<' ) depth ++; else if ( T[ j ].t === '>' ) depth --;
					else if ( T[ j ].t === 'for' ) name = ''; else if ( depth === 0 && name === '' && j > i && /^[A-Z]|^[fiu]\d+$/.test( T[ j ].t ) ) name = T[ j ].t;

				}

				scopes.push( { end: close( T, j ), kind: 'impl', name } );

			} else if ( t === 'use' ) i = readUse( T, i + 1, [], uses.get( file ) );
			else if ( t === 'fn' && /^\w/.test( T[ i + 1 ].t ) ) {

				let j = i + 2;
				while ( T[ j ].t !== '{' && T[ j ].t !== ';' ) j = T[ j ].t === '(' || T[ j ].t === '[' ? close( T, j ) + 1 : j + 1;
				const own = scopes.filter( s => s.kind !== 'fn' ), type = own.filter( s => s.kind !== 'mod' ).at( - 1 )?.name;
				let a = i; while ( a > 0 && ! [ ';', '}', '{' ].includes( T[ a - 1 ].t ) ) a --;
				const before = T.slice( a, i ).map( x => x.t ).join( ' ' ); // attributes and `pub unsafe extern "C"`
				const f = { name: T[ i + 1 ].t, type, mod: [ ...mod, ...own.filter( s => s.kind === 'mod' ).map( s => s.name ) ], file, line: T[ i + 1 ].line,
					exported: /no_mangle/.test( before ), host: T[ j ].t === ';' && ! own.some( s => s.kind === 'trait' ), T: T[ j ].t === '{' ? T.slice( i + 2, close( T, j ) + 1 ) : [] };
				f.qual = [ ...f.mod, type, f.name ].filter( Boolean ).join( '::' );
				fns.push( f );
				if ( T[ j ].t === '{' ) scopes.push( { end: close( T, j ), kind: 'fn', name: f.name } );
				i = j;

			}

		}

	}

	const byName = Map.groupBy( fns, f => f.name );

	function resolve( f, name, qual, method ) {

		if ( method ) return ( byName.get( name ) ?? [] ).filter( g => g.type );
		const u = uses.get( f.file ), im = u.names.get( qual.length ? qual[ 0 ] : name );
		if ( im ) { if ( qual.length ) qual = [ ...im, ...qual.slice( 1 ) ]; else { qual = im.slice( 0, - 1 ); name = im.at( - 1 ); } }
		const pool = byName.get( name ) ?? [], last = qual.filter( q => ! [ 'crate', 'self', 'super' ].includes( q ) ).at( - 1 );
		if ( last === 'Self' ) return pool.filter( g => g.type === f.type );
		if ( last ) return pool.filter( g => g.type === last || ( ! g.type && g.mod.at( - 1 ) === last ) );
		const free = pool.filter( g => ! g.type ), same = free.filter( g => g.mod.join() === f.mod.join() );
		if ( qual.length ) { // crate::world, super::rec, self::f
			const at = qual[ 0 ] === 'crate' ? [] : qual[ 0 ] === 'self' ? f.mod : f.mod.slice( 0, - qual.length );
			return free.filter( g => g.mod.join() === at.join() );
		}
		if ( same.length ) return same;
		const globs = free.filter( g => u.globs.some( p => ( p.at( - 1 ) === 'super' ? f.mod.at( - 2 ) : p.at( - 1 ) ) === g.mod.at( - 1 ) ) );
		return globs; // a bare name that is neither here nor imported is a local one

	}

	/** Calls in f's body: { name, line, targets, maybe }. Calls to core / to closures of the function itself are left out. */
	function calls( f ) {

		const { T } = f, out = [], closures = new Set(), locals = new Set();
		for ( let i = 0; i < T.length; i ++ ) if ( T[ i ].t === 'let' && [ '|', '||', 'move' ].includes( T[ i + 3 ]?.t ) ) closures.add( T[ i + 1 ].t );
		for ( let i = 0; i < T.length; i ++ ) { // the names patterns bind: let ( a, b ) = , for x in, | a, b |, name: Type

			if ( [ 'let', 'for' ].includes( T[ i ].t ) ) for ( let j = i + 1; T[ j ] && ! [ '=', ';', 'in' ].includes( T[ j ].t ); j ++ ) locals.add( T[ j ].t );
			if ( T[ i ].t === '|' && [ '=', '(', ',' ].includes( T[ i - 1 ]?.t ) ) for ( let j = i + 1; T[ j ] && T[ j ].t !== '|'; j ++ ) locals.add( T[ j ].t );
			if ( T[ i + 1 ]?.t === ':' ) locals.add( T[ i ].t );

		}

		for ( let i = 0; i < T.length; i ++ ) {

			const { t, line } = T[ i ];
			if ( t === 'fn' || ! /^[A-Za-z_]\w*$/.test( t ) || KEYWORDS.has( t ) || T[ i - 1 ]?.t === 'fn' ) continue;
			let j = i + 1;
			if ( T[ j ]?.t === '::' && T[ j + 1 ]?.t === '<' ) { let d = 0; for ( j ++; j < T.length; j ++ ) if ( T[ j ].t === '<' ) d ++; else if ( T[ j ].t === '>' && -- d === 0 ) { j ++; break; } }
			const call = T[ j ]?.t === '(', method = T[ i - 1 ]?.t === '.', qual = [];
			for ( let k = i; T[ k - 1 ]?.t === '::' && /^\w/.test( T[ k - 2 ]?.t ); k -= 2 ) qual.unshift( T[ k - 2 ].t );
			if ( ! byName.has( t ) && ! uses.get( f.file ).names.has( t ) ) continue;
			if ( closures.has( t ) && ! qual.length && ! method ) continue;
			// a function named without being called ( a function pointer ): only where the name is not a local variable's
			if ( ! call && ( method || ! [ ',', '(' ].includes( T[ i - 1 ]?.t ) || ! [ ',', ')' ].includes( T[ i + 1 ]?.t ) || ( locals.has( t ) && ! qual.length ) ) ) continue;
			const targets = resolve( f, t, qual, method );
			if ( targets.length && ( call || targets.length === 1 ) ) out.push( { name: t, line, targets, maybe: targets.length > 1 || method, text: files.get( f.file )[ line - 1 ].trim() } );

		}

		return out;

	}

	/** `.name` in every body: { fn, line, kind }. */
	function fields( name ) {

		return fns.flatMap( f => f.T.flatMap( ( x, i ) => {

			if ( x.t !== name || f.T[ i - 1 ]?.t !== '.' || f.T[ i + 1 ]?.t === '(' ) return [];
			let j = i + 1;
			while ( f.T[ j ]?.t === '[' ) j = close( f.T, j ) + 1;
			const op = f.T[ j ]?.t;
			return [ { fn: f.qual, file: f.file, line: x.line, kind: op === '=' || /^(<<|>>|[-+*/%&|^])=$/.test( op ) ? 'write' : 'read', text: files.get( f.file )[ x.line - 1 ].trim() } ];

		} ) );

	}

	return { fns, byName, calls, fields, files };

}

// `use a::{b, c::d as e, f::*};` into names ( e -> [ a, c, d ] ) and globs ( [ a, f ] ); returns the index of its `;`
function readUse( T, i, prefix, out ) {

	let p = [ ...prefix ];
	for ( ; ; i ++ ) {

		const t = T[ i ].t;
		if ( t === '{' ) { i = readUse( T, i + 1, p, out ); p = []; }
		else if ( t === '*' ) { out.globs.push( p ); p = []; }
		else if ( t === 'as' ) { out.names.set( T[ ++ i ].t, p ); p = []; }
		else if ( t === ',' || t === ';' || t === '}' ) {

			if ( p.length > prefix.length ) out.names.set( p.at( - 1 ), p );
			if ( t !== ',' ) return i;
			p = [ ...prefix ];

		} else if ( t !== '::' ) p.push( t );

	}

}
