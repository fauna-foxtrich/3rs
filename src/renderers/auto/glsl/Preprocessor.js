// GLSL's preprocessor: text in, tokens out. Between two directives no macro changes, so such a piece is tokenized and expanded at once, and pieces that are switched off are never looked at.

const TOKEN = /[A-Za-z_]\w*|(?:0[xX][\da-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)[uUfF]?|<<=|>>=|[-+*/%&|^=!<>]=|&&|\|\||\^\^|<<|>>|\+\+|--|[^\s]/g;
const tokenize = s => s.match( TOKEN ) || [], isName = t => /^[A-Za-z_]/.test( t );

/** @return {Array<string>} the tokens that are left. Throws where the text is not GLSL. */
export function preprocess( source, defines = null ) {

	const text = source.replace( /\\\r?\n/g, '' ).replace( /\/\*[^]*?\*\/|\/\/[^\n]*/g, c => c[ 1 ] === '*' ? ' ' : '' );
	const macros = new Map( [ [ 'GL_ES', { body: [ '1' ] } ], [ '__VERSION__', { body: [ '300' ] } ] ] ), out = [], stack = [];
	for ( const k in defines ) macros.set( k, { body: [ defines[ k ] ] } );
	let on = true, from = 0;

	const expand = ( tokens, into, hidden ) => {

		for ( let i = 0; i < tokens.length; i ++ ) {

			const t = tokens[ i ], m = macros.get( t );
			if ( m === undefined || hidden !== null && hidden.includes( t ) ) { into.push( t ); continue; }
			const inner = hidden === null ? [ t ] : [ ...hidden, t ];
			if ( m.args === undefined ) { expand( m.body, into, inner ); continue; }
			if ( tokens[ i + 1 ] !== '(' ) { into.push( t ); continue; }

			const args = [ [] ]; let depth = 1; i += 2;
			for ( ; i < tokens.length; i ++ ) {

				const a = tokens[ i ];
				if ( a === '(' ) depth ++; else if ( a === ')' && -- depth === 0 ) break;
				if ( a === ',' && depth === 1 ) args.push( [] ); else args[ args.length - 1 ].push( a );

			}

			if ( depth !== 0 ) throw new Error( `macro ${ t }: no closing bracket` );
			const full = args.map( a => { const r = []; expand( a, r, hidden ); return r; } ), body = [];
			for ( const b of m.body ) { const k = m.args.indexOf( b ); if ( k < 0 ) body.push( b ); else body.push( ...( full[ k ] || [] ) ); }
			expand( body, into, inner );

		}

	};

	const test = line => {

		const raw = tokenize( line ), t = [], e = [];
		for ( let i = 0; i < raw.length; i ++ ) if ( raw[ i ] === 'defined' ) { const b = raw[ i + 1 ] === '(', n = raw[ i + ( b ? 2 : 1 ) ]; t.push( macros.has( n ) ? '1' : '0' ); i += b ? 3 : 1; } else t.push( raw[ i ] );
		expand( t, e, null );
		let p = 0;
		const unary = () => { const k = e[ p ++ ]; if ( k === '!' ) return unary() ? 0 : 1; if ( k === '-' ) return - unary(); if ( k === '+' ) return unary(); if ( k === '~' ) return ~ unary(); if ( k === '(' ) { const v = binary( 0 ); p ++; return v; } return k === undefined || isName( k ) ? 0 : parseInt( k ); };
		const binary = low => { let a = unary(); for ( ;; ) { const o = e[ p ], l = LEVEL[ o ]; if ( l === undefined || l <= low ) return a; p ++; const b = binary( l ); a = Number( APPLY[ o ]( a, b ) ); } };
		return binary( 0 ) !== 0;

	};

	const directive = /^[ \t]*#[ \t]*(\w*)[ \t]*([^\n]*)$/gm;
	const flush = to => { if ( on && to > from ) expand( tokenize( text.slice( from, to ) ), out, null ); };

	for ( let d; ( d = directive.exec( text ) ) !== null; ) {

		const [ whole, what, rest ] = d; flush( d.index ); from = d.index + whole.length;

		if ( what === 'if' || what === 'ifdef' || what === 'ifndef' ) {

			const take = on && ( what === 'if' ? test( rest ) : macros.has( rest.trim().split( /\W/ )[ 0 ] ) === ( what === 'ifdef' ) );
			stack.push( { outer: on, done: take } ); on = take;

		} else if ( what === 'elif' || what === 'else' ) {

			const s = stack[ stack.length - 1 ]; if ( s === undefined ) throw new Error( '#' + what + ' without #if' );
			on = s.outer && ! s.done && ( what === 'else' || test( rest ) ); s.done = s.done || on;

		} else if ( what === 'endif' ) {

			if ( stack.length === 0 ) throw new Error( '#endif without #if' ); on = stack.pop().outer;

		} else if ( on && what === 'define' ) {

			const m = /^(\w+)(\(([^)]*)\))?([^]*)$/.exec( rest ); if ( m === null ) throw new Error( '#define ' + rest );
			macros.set( m[ 1 ], { args: m[ 2 ] === undefined ? undefined : m[ 3 ].split( ',' ).map( s => s.trim() ), body: tokenize( m[ 4 ] ) } );

		} else if ( on && what === 'undef' ) macros.delete( rest.trim() );
		else if ( on && what === 'error' ) throw new Error( '#error ' + rest );

	}

	if ( stack.length > 0 ) throw new Error( '#if without #endif' );
	flush( text.length );
	return out;

}

const LEVEL = { '||': 1, '&&': 2, '|': 3, '^': 4, '&': 5, '==': 6, '!=': 6, '<': 7, '>': 7, '<=': 7, '>=': 7, '<<': 8, '>>': 8, '+': 9, '-': 9, '*': 10, '/': 10, '%': 10 };
const APPLY = { '||': ( a, b ) => a || b ? 1 : 0, '&&': ( a, b ) => a && b ? 1 : 0, '|': ( a, b ) => a | b, '^': ( a, b ) => a ^ b, '&': ( a, b ) => a & b, '==': ( a, b ) => a === b, '!=': ( a, b ) => a !== b, '<': ( a, b ) => a < b, '>': ( a, b ) => a > b, '<=': ( a, b ) => a <= b, '>=': ( a, b ) => a >= b,
	'<<': ( a, b ) => a << b, '>>': ( a, b ) => a >> b, '+': ( a, b ) => a + b, '-': ( a, b ) => a - b, '*': ( a, b ) => a * b, '/': ( a, b ) => Math.trunc( a / b ), '%': ( a, b ) => a % b };
