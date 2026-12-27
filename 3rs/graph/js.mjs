// The JavaScript half of the code graph. TypeScript's compiler ( in node_modules already ) reads three's plain JavaScript
// and its JSDoc types, so `this._nodes.updateForRender( x )` leads to NodeManager and not to the four methods of that name.
// Where it knows no type the answer is a list of candidates by name, marked `maybe`, never silence.
import ts from 'typescript';
import fs from 'node:fs';
import path from 'node:path';

const K = ts.SyntaxKind;
const HEAP = /^(MEM_|slab\.)?([UI](8|16|32)C?|F(32|64))$/; // 3rs's typed arrays over the wasm memory
const MUTATORS = new Set( 'set push pop shift unshift splice sort reverse fill copyWithin add delete clear'.split( ' ' ) ); // of built-in types
const BY_NAME = ' by name: a receiver of unknown type';
const isAccess = n => ts.isPropertyAccessExpression( n ) || ts.isElementAccessExpression( n );
const isFn = ts.isFunctionLike;
const isWrap = n => ts.isParenthesizedExpression( n ) || ts.isAsExpression( n ) || ts.isNonNullExpression( n );
const ASSIGN = n => ts.isBinaryExpression( n ) && n.operatorToken.kind >= K.FirstAssignment && n.operatorToken.kind <= K.LastAssignment;

export function jsFiles( dir ) {

	return fs.readdirSync( dir, { withFileTypes: true } ).flatMap( e => e.isDirectory() ? jsFiles( path.join( dir, e.name ) )
		: /\.m?js$/.test( e.name ) && ! /\.wasm\.(url\.)?js$/.test( e.name ) ? [ path.join( dir, e.name ) ] : [] );

}

/**
 * Gives the type checker what three's comments leave to the reader, in the text it reads and never on disk. No line moves.
 *  - `@param {RenderObject} renderObject` in a file that does not import RenderObject: a typedef at the end of the file. Nearest class of that name.
 *  - `Node<vec3>`: Node is not generic in the source, and TypeScript would drop the type whole.
 *  - `slab = fast( { ... } )`: fast returns what it was given.
 */
function typedText( files ) {

	const text = new Map( files.map( f => [ f, fs.readFileSync( f, 'utf8' ) ] ) ), home = new Map();
	for ( const [ f, s ] of text ) for ( const m of s.matchAll( /^(export )?(default )?class (\w+)/gm ) ) {

		const def = m[ 2 ] || new RegExp( `^export default ${ m[ 3 ] };`, 'm' ).test( s );
		if ( ! home.has( m[ 3 ] ) ) home.set( m[ 3 ], [] );
		home.get( m[ 3 ] ).push( { f, as: def ? 'default' : m[ 3 ] } );

	}

	for ( const [ f, s ] of text ) {

		const names = new Set();
		let t = s.replace( /\/\*\*[\s\S]*?\*\//g, c => {

			for ( const m of c.matchAll( /@\w+\s*\{(.*)\}/g ) ) for ( const n of m[ 1 ].matchAll( /\b[A-Z]\w+/g ) ) if ( home.has( n[ 0 ] ) ) names.add( n[ 0 ] );
			return c.replace( /\b(\w*Node)(<[\w|, ]*>)/g, ( _, n, g ) => home.has( n ) ? n + ' '.repeat( g.length ) : n + g );

		} ).replace( /^export const fast =/m, '/** @template T @param {T} o @returns {T} */ $&' );
		const near = g => { const a = path.relative( path.dirname( f ), g ).split( path.sep ); return a.filter( x => x === '..' ).length * 100 + a.length; };
		for ( const n of names ) if ( ! new RegExp( `^import[^'";]*\\b${ n }\\b|\\bclass ${ n }\\b|@typedef.*\\b${ n }\\b`, 'm' ).test( s ) ) {

			const h = home.get( n ).toSorted( ( a, b ) => near( a.f ) - near( b.f ) )[ 0 ];
			t += ` /** @typedef {import('${ h.f }').${ h.as }} ${ n } */`;

		}

		text.set( f, t );

	}

	return text;

}

export function jsGraph( root, also = [] ) {

	const roots = [ 'src', 'examples/jsm/wasm', ...also ].map( p => path.resolve( root, p ) ).filter( p => fs.existsSync( p ) ).flatMap( p => fs.statSync( p ).isDirectory() ? jsFiles( p ) : [ p ] );
	const at = f => [ path.join( root, 'src', f ) ];
	const options = { allowJs: true, checkJs: true, noEmit: true, target: 99, module: 99, moduleResolution: 100, types: [], skipLibCheck: true, maxNodeModuleJsDepth: 0,
		paths: { 'three': at( 'Three.js' ), 'three/webgpu': at( 'Three.WebGPU.js' ), 'three/tsl': at( 'Three.TSL.js' ) } };
	const host = ts.createCompilerHost( options, true ), typed = typedText( roots ), read = host.readFile;
	host.readFile = f => typed.get( path.resolve( f ) ) ?? read( f );
	const program = ts.createProgram( roots, options, host );
	const ck = program.getTypeChecker(), rel = f => path.relative( root, f );
	const sources = program.getSourceFiles().filter( f => ! f.isDeclarationFile && ! /\.wasm\.(url\.)?js$/.test( f.fileName ) );

	// ---- functions -----------------------------------------------------------------------------

	const strip = n => { while ( n && isWrap( n ) ) n = n.expression; return n; };
	const up = n => { while ( isWrap( n.parent ) ) n = n.parent; return n; }; // the outermost parenthesis around n
	const lineOf = n => n.getSourceFile().getLineAndCharacterOfPosition( n.getStart() ).line + 1;
	const textOf = n => n.getSourceFile().text.split( '\n', lineOf( n ) ).at( - 1 ).trim();
	const short = n => n.getText().replace( /\s+/g, ' ' ).slice( 0, 80 );

	function nameOf( f ) {

		const pre = ts.isGetAccessor( f ) ? 'get ' : ts.isSetAccessor( f ) ? 'set ' : '';
		if ( ts.isConstructorDeclaration( f ) ) return 'constructor';
		const d = ts.isObjectLiteralExpression( f.parent ) ? f : up( f ).parent; // { matrixWorld: { get() {}, set( v ) {} } }: a property descriptor
		if ( d.parent && ts.isObjectLiteralExpression( d.parent ) && ts.isPropertyAssignment( d.parent.parent ) && /^[gs]et$/.test( d.name?.getText() ) ) return d.name.text + ' ' + d.parent.parent.name.getText();
		if ( f.name ) return pre + f.name.getText();
		const p = up( f ).parent;
		if ( ts.isCallExpression( p ) && p.arguments[ 0 ] === up( f ) && ts.isVariableDeclaration( up( p ).parent ) ) return up( p ).parent.name.getText(); // its argument is what it runs
		if ( ts.isVariableDeclaration( p ) || ts.isPropertyAssignment( p ) || ts.isPropertyDeclaration( p ) ) return p.name.getText();
		if ( ASSIGN( p ) && p.right === up( f ) ) return ( strip( p.left ).name ?? p.left ).getText();
		return null;

	}

	const fns = [], byNode = new Map(), byName = new Map(), classes = [];
	for ( const sf of sources ) {

		const file = rel( sf.fileName ), add = ( node, name, quals ) => {

			const f = { node, name: name.replace( /^[gs]et /, '' ), qual: [ ...quals, name ].join( '.' ), file, line: lineOf( node ) };
			fns.push( f ); byNode.set( node, f );
			if ( ! byName.has( f.name ) ) byName.set( f.name, [] );
			byName.get( f.name ).push( f );

		};

		add( sf, '<module>', [] );
		( function visit( n, quals ) {

			if ( ts.isClassLike( n ) ) { classes.push( n ); if ( n.name ) quals = [ ...quals, n.name.text ]; }
			else if ( isFn( n ) && n.body ) { const name = nameOf( n ); if ( name ) { add( n, name, quals ); if ( name !== 'constructor' ) quals = [ ...quals, name ]; } }
			ts.forEachChild( n, c => visit( c, quals ) );

		} )( sf, [] );

	}

	const accessors = Map.groupBy( fns.filter( f => /(^|\.)[gs]et \S+$/.test( f.qual ) ), f => f.name );
	const owner = n => { for ( n = n.parent; ! byNode.has( n ); ) n = n.parent; return byNode.get( n ); };
	/** `Class.method`, `outer.inner`, `name`, or `file.js#name`: every function that matches. */
	const find = spec => {

		const [ file, q ] = spec.includes( '#' ) ? spec.split( '#' ) : [ '', spec ], hit = fns.filter( f => f.file.endsWith( file ) && ( f.qual === q || f.qual.endsWith( '.' + q ) || f.qual.replace( /\b[gs]et /, '' ) === q ) );
		const exact = hit.filter( f => f.qual === q );
		return exact.length ? exact : hit;

	};

	// ---- symbols, classes ------------------------------------------------------------------------

	const unalias = s => s && s.flags & ts.SymbolFlags.Alias ? ck.getAliasedSymbol( s ) : s;
	const symbolOf = n => { n = strip( n ); return unalias( ck.getSymbolAtLocation( ts.isPropertyAccessExpression( n ) ? n.name : ts.isElementAccessExpression( n ) ? n.argumentExpression : n ) ); };
	const declsOf = s => ( s && s.declarations ) || [];
	const typeOf = n => ck.getTypeAtLocation( n );
	const isAny = t => ( t.flags & ( ts.TypeFlags.Any | ts.TypeFlags.Unknown ) ) !== 0;
	const isValue = t => ( t.flags & ( ts.TypeFlags.NumberLike | ts.TypeFlags.StringLike | ts.TypeFlags.BooleanLike | ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.ESSymbolLike ) ) !== 0 || ( t.isUnion() && t.types.every( isValue ) );

	const baseClass = c => { const h = c.heritageClauses?.find( x => x.token === K.ExtendsKeyword ); return h && declsOf( symbolOf( h.types[ 0 ].expression ) ).find( ts.isClassLike ); };
	let subs = null;
	function subclasses( c, out = new Set() ) {

		if ( subs === null ) { subs = new Map(); for ( const k of classes ) { const b = baseClass( k ); if ( b ) subs.set( b, [ ...( subs.get( b ) ?? [] ), k ] ); } }
		for ( const k of subs.get( c ) ?? [] ) if ( ! out.has( k ) ) { out.add( k ); subclasses( k, out ); }
		return out;

	}

	const classNamed = name => classes.filter( c => c.name?.text === name );
	const family = name => new Set( classNamed( name ).flatMap( c => { const l = [ c, ...subclasses( c ) ]; while ( ( c = baseClass( c ) ) ) l.push( c ); return l; } ).map( c => c.name?.text ) );

	// the class ( or function, for `return { a, b }` closures ) a property is declared on; null: unknown receiver
	function ownersOf( sym ) {

		return [ ...new Set( declsOf( sym ).map( d => {

			if ( d.getSourceFile().isDeclarationFile ) return '(built-in)';
			let n = d; while ( n && ! ts.isClassLike( n ) && ! ts.isSourceFile( n ) ) n = n.parent;
			let o = d; while ( o && ! ts.isObjectLiteralExpression( o ) && o !== n ) o = o.parent;
			return o !== n ? '{' + owner( d ).qual + '}' : n.name?.text ?? path.basename( n.getSourceFile().fileName );

		} ) ) ];

	}

	// ---- calls ---------------------------------------------------------------------------------

	const fnOf = ( n, seen = new Set() ) => { // the functions an expression can be, as far as it is written down in one place

		n = n && strip( n );
		if ( ! n || seen.has( n ) ) return [];
		seen.add( n );
		if ( isFn( n ) ) return n.body ? [ n ] : [];
		if ( ts.isConditionalExpression( n ) ) return [ ...fnOf( n.whenTrue, seen ), ...fnOf( n.whenFalse, seen ) ];
		if ( ASSIGN( n ) ) return fnOf( n.right, seen );
		if ( ts.isCallExpression( n ) && n.arguments[ 0 ] && isFn( strip( n.arguments[ 0 ] ) ) ) return [ strip( n.arguments[ 0 ] ) ]; // TSL: const f = Fn( ( [ x ] ) => ... )
		if ( ts.isCallExpression( n ) && ts.isPropertyAccessExpression( n.expression ) && n.expression.name.text === 'bind' ) return fnOf( n.expression.expression, seen );
		if ( ts.isIdentifier( n ) || isAccess( n ) ) return declsOf( symbolOf( n ) ).flatMap( d => fnOfDecl( d, seen ) );
		return [];

	};

	const fnOfDecl = ( d, seen = new Set() ) => {

		if ( isFn( d ) ) return d.body ? [ d ] : [];
		if ( ts.isShorthandPropertyAssignment( d ) ) return declsOf( unalias( ck.getShorthandAssignmentValueSymbol( d ) ) ).flatMap( x => fnOfDecl( x, seen ) );
		if ( ts.isVariableDeclaration( d ) || ts.isPropertyAssignment( d ) || ts.isPropertyDeclaration( d ) ) return fnOf( d.initializer, seen );
		if ( ASSIGN( d ) ) return fnOf( d.right, seen );
		return isAccess( d ) && ASSIGN( d.parent ) ? fnOf( d.parent.right, seen ) : [];

	};

	const overridesOf = m => {

		if ( ! ts.isClassLike( m.parent ) || ts.isConstructorDeclaration( m ) ) return [];
		return [ ...subclasses( m.parent ) ].flatMap( c => c.members.filter( x => isFn( x ) && x.kind === m.kind && x.body && x.name?.getText() === m.name.getText() ) );

	};

	/** What a call or `new` can run: { targets: [ { fn, how } ], builtin, unresolved, candidates }. how: typed | override */
	const resolved = new Map();
	function callee( call ) {

		if ( resolved.has( call ) ) return resolved.get( call );
		const e = strip( call.expression ), r = { name: isAccess( e ) ? keyOf( e ) : e.getText(), targets: [], builtin: false, unresolved: false, candidates: [] };
		resolved.set( call, r );
		const sym = e.kind === K.SuperKeyword ? null : symbolOf( e ), decls = declsOf( sym );
		let cls = decls.find( ts.isClassLike );
		if ( e.kind === K.SuperKeyword ) { let c = call; while ( ! ts.isClassLike( c ) ) c = c.parent; cls = baseClass( c ); r.builtin = ! cls; }
		if ( cls ) {

			while ( cls && ! cls.members.some( m => ts.isConstructorDeclaration( m ) && m.body ) ) cls = baseClass( cls );
			if ( cls ) r.targets.push( { fn: byNode.get( cls.members.find( m => ts.isConstructorDeclaration( m ) && m.body ) ), how: 'typed' } );
			else r.builtin = true; // no constructor of its own anywhere: nothing runs but field initialisers
			return r;

		}

		const nodes = [ ...new Set( decls.flatMap( d => fnOfDecl( d ) ) ) ];
		r.targets = nodes.filter( n => byNode.has( n ) ).map( n => ( { fn: byNode.get( n ), how: 'typed' } ) );
		if ( ! ( isAccess( e ) && e.expression.kind === K.SuperKeyword ) ) for ( const n of nodes ) for ( const o of overridesOf( n ) ) if ( ! r.targets.some( t => t.fn.node === o ) ) r.targets.push( { fn: byNode.get( o ), how: 'override' } );
		r.empty = nodes.length > 0 && nodes.every( n => n.body && ts.isBlock( n.body ) && n.body.statements.length === 0 );
		if ( r.targets.length ) return r;
		if ( decls.length && decls.every( d => d.getSourceFile().isDeclarationFile ) ) { r.builtin = true; return r; }
		if ( isFn( e ) || nodes.length ) return r; // called where it stands: its body is part of the caller's
		r.unresolved = true;
		if ( isAccess( e ) ) r.candidates = ( byName.get( r.name ) ?? [] ).filter( f => ts.isSourceFile( f.node ) === false );
		return r;

	}

	// ---- property accesses ---------------------------------------------------------------------

	// `a.b` -> b, `a[ 'b' ]` -> b, `a[ kSym ]` -> [kSym], `a[ i ]` -> [] ( an index ), `a[ key ]` -> null: the name is not in the source
	function keyOf( n ) {

		if ( ts.isPropertyAccessExpression( n ) ) return n.name.text;
		const a = strip( n.argumentExpression );
		if ( ts.isStringLiteralLike( a ) ) return a.text;
		if ( HEAP.test( n.expression.getText() ) || isNumber( a ) ) return '[]';
		const t = typeOf( a );
		if ( t.flags & ts.TypeFlags.ESSymbolLike ) return '[' + a.getText() + ']';
		if ( t.flags & ts.TypeFlags.NumberLike ) return '[]';
		const from = typeOf( n.expression );
		return ! isAny( from ) && ck.isArrayLikeType( from ) || /^(\w+Array|ArrayLike)\b/.test( ck.typeToString( from ) ) ? '[]' : null;

	}

	const isNumber = a => { // arithmetic, whatever the types: i + 1, p >>> 2

		a = strip( a );
		if ( ts.isBinaryExpression( a ) ) return a.operatorToken.kind === K.PlusToken ? isNumber( a.left ) || isNumber( a.right ) : [ K.MinusToken, K.AsteriskToken, K.SlashToken, K.PercentToken, K.BarToken, K.AmpersandToken, K.LessThanLessThanToken, K.GreaterThanGreaterThanToken, K.GreaterThanGreaterThanGreaterThanToken ].includes( a.operatorToken.kind );
		return ts.isNumericLiteral( a ) || ts.isPostfixUnaryExpression( a );

	};

	function assigned( n ) { // is n itself assigned to?  'write' | 'update' ( read too ) | null

		const x = up( n ), p = x.parent;
		if ( ASSIGN( p ) && p.left === x ) return p.operatorToken.kind === K.EqualsToken ? 'write' : 'update';
		if ( ( ts.isPrefixUnaryExpression( p ) || ts.isPostfixUnaryExpression( p ) ) && ( p.operator === K.PlusPlusToken || p.operator === K.MinusMinusToken ) ) return 'update';
		if ( ts.isDeleteExpression( p ) || ( ( ts.isForOfStatement( p ) || ts.isForInStatement( p ) ) && p.initializer === x ) ) return 'write';
		if ( ts.isArrayLiteralExpression( p ) || ts.isSpreadElement( p ) || ( ts.isPropertyAssignment( p ) && p.initializer === x ) ) { // [ a.b, a.c ] = ...

			let q = p; while ( ts.isArrayLiteralExpression( q ) || ts.isObjectLiteralExpression( q ) || ts.isPropertyAssignment( q ) || ts.isSpreadElement( q ) || isWrap( q ) ) q = q.parent;
			let c = p; while ( c.parent !== q ) c = c.parent;
			if ( ASSIGN( q ) && q.left === c ) return 'write';

		}

		return null;

	}

	const refCache = new Map();
	function refs( decl ) { // the uses of a local variable or parameter

		if ( refCache.has( decl ) ) return refCache.get( decl );
		const s = ck.getSymbolAtLocation( decl.name ), out = [], name = decl.name.text;
		let scope = decl; while ( ! ts.isSourceFile( scope ) && ! ( isFn( scope ) && scope !== decl ) ) scope = scope.parent;
		( function visit( n ) { if ( ts.isIdentifier( n ) && n.text === name && n !== decl.name && ck.getSymbolAtLocation( n ) === s && ! ( ts.isPropertyAccessExpression( n.parent ) && n.parent.name === n ) ) out.push( n ); ts.forEachChild( n, visit ); } )( scope );
		refCache.set( decl, out );
		return out;

	}

	/**
	 * What the code does with the object an expression gives ( not with the variable or field that holds it ):
	 * { kind: 'contents' | 'escapes', node, why }. contents: it is written into, here, through a local name, or by a function
	 * it is handed to or is the receiver of. escapes: it is stored, returned or handed to code that could not be found.
	 */
	function effects( n, depth = 0 ) {

		let x = up( n );
		const p = x.parent, out = [];
		if ( isAccess( p ) && p.expression === x ) {

			if ( assigned( p ) ) return [ { kind: 'contents', node: p, why: short( p ) } ];
			const q = up( p );
			if ( ts.isCallExpression( q.parent ) && q.parent.expression === q ) {

				const c = callee( q.parent ), m = c.name ?? '?';
				if ( c.builtin ) { if ( MUTATORS.has( m ) ) out.push( { kind: 'contents', node: p, why: '.' + m + '()' } ); return out; }
				if ( c.unresolved ) return named( c, p, '.' + m + '()', 'this' );
				const w = c.targets.map( t => mutates( t.fn.node ) );
				if ( w.some( x => x.has( 'this' ) ) ) out.push( { kind: 'contents', node: p, why: '.' + m + '()' } );
				else if ( w.some( x => x.has( 'maybe this' ) ) ) out.push( { kind: 'contents', node: p, why: '.' + m + '()' + BY_NAME } );
				return out;

			}

			return isValue( typeOf( p ) ) ? out : effects( p, depth ).map( e => ( { ...e, part: true } ) ); // of a part of it: matrixWorld.elements

		}

		if ( ( ts.isCallExpression( p ) || ts.isNewExpression( p ) ) && p.expression !== x ) {

			const c = callee( p ), i = p.arguments.indexOf( x );
			if ( c.builtin ) return /^(push|set|unshift|add)$/.test( c.name ) ? [ { kind: 'escapes', node: p, why: 'stored by .' + c.name + '()' } ] : out;
			if ( c.unresolved ) return named( c, p, 'passed to ' + short( p.expression ) + '()', i );
			for ( const t of c.targets ) { const w = mutates( t.fn.node ); if ( w.has( i ) ) return [ { kind: 'contents', node: p, why: 'by ' + t.fn.qual + '()' } ]; if ( w.has( 'maybe ' + i ) ) return [ { kind: 'contents', node: p, why: 'by ' + t.fn.qual + '()' + BY_NAME } ]; if ( w.has( 'kept ' + i ) ) out[ 0 ] = { kind: 'escapes', node: p, why: 'kept by ' + t.fn.qual + '()' }; }
			return out;

		}

		if ( ts.isConditionalExpression( p ) && p.condition !== x || ts.isBinaryExpression( p ) && [ K.BarBarToken, K.QuestionQuestionToken, K.AmpersandAmpersandToken ].includes( p.operatorToken.kind ) ) return effects( p, depth );
		if ( ts.isVariableDeclaration( p ) && p.initializer === x ) {

			if ( ! ts.isIdentifier( p.name ) ) return out;
			return depth > 3 ? [ { kind: 'escapes', node: p, why: 'alias chain too long' } ] : refs( p ).flatMap( r => effects( r, depth + 1 ) ).map( e => e.why.includes( 'alias' ) ? e : { ...e, why: e.why + ' via alias ' + p.name.text } );

		}

		if ( ASSIGN( p ) && p.right === x ) {

			const l = strip( p.left );
			if ( ts.isIdentifier( l ) ) { const d = declsOf( symbolOf( l ) )[ 0 ]; if ( d && ts.isVariableDeclaration( d ) && ts.isIdentifier( d.name ) && depth < 4 && owner( d ) === owner( p ) ) return refs( d ).filter( r => r !== l ).flatMap( r => effects( r, depth + 1 ) ).map( e => ( { ...e, why: e.why + ' via alias ' + l.text } ) ); }
			return ts.isObjectLiteralExpression( l ) ? out : [ { kind: 'escapes', node: p, why: 'stored in ' + short( l ) } ];

		}

		if ( ts.isReturnStatement( p ) || ( ts.isArrowFunction( p ) && p.body === x ) ) return [ { kind: 'escapes', node: p, why: 'returned' } ];
		if ( ts.isArrayLiteralExpression( p ) || ts.isPropertyAssignment( p ) || ts.isShorthandPropertyAssignment( p ) || ts.isSpreadElement( p ) ) return [ { kind: 'escapes', node: p, why: 'stored in a literal' } ];
		return out;

	}

	// a call whose receiver has no known type: what the methods of that name do with it, said to be by name
	function named( c, node, why, root ) {

		if ( c.candidates.length === 0 && ! ( root === 'this' && c.name in Array.prototype ) ) return [ { kind: 'escapes', node, why: why + ', not resolved' } ];
		if ( root !== 'this' && MUTATORS.has( c.name ) ) return [ { kind: 'escapes', node, why: why + ', which may keep it' } ];
		if ( ( root === 'this' && MUTATORS.has( c.name ) ) || c.candidates.some( f => mutates( f.node ).has( root ) ) ) return [ { kind: 'contents', node, why: why + BY_NAME } ];
		return c.candidates.some( f => mutates( f.node ).has( 'kept ' + root ) ) ? [ { kind: 'escapes', node, why: why + ', which may keep it' } ] : [];

	}

	/** Which of `this`, parameter 0, 1, ... a function writes into ( or keeps: 'kept 0' ), itself or through what it calls. */
	const mutation = new Map();
	function mutates( f ) {

		if ( mutation.has( f ) ) return mutation.get( f );
		const out = new Set();
		mutation.set( f, out );
		f.parameters.forEach( ( p, i ) => { if ( ts.isIdentifier( p.name ) ) for ( const r of refs( p ) ) for ( const e of effects( r ) ) out.add( e.kind !== 'contents' ? 'kept ' + i : e.why.includes( BY_NAME ) ? 'maybe ' + i : i ); } );
		if ( f.body ) ( function visit( n ) {

			if ( n.kind === K.ThisKeyword && ! out.has( 'this' ) ) for ( const e of effects( n ) ) if ( e.kind === 'contents' ) out.add( e.why.includes( BY_NAME ) ? 'maybe this' : 'this' );
			if ( ! ts.isFunctionExpression( n ) && ! ts.isFunctionDeclaration( n ) ) ts.forEachChild( n, visit );

		} )( f.body );
		return out;

	}

	/** One access as { name, owners, line, kind: read | write | update | call, getter, setter, effects } */
	function access( n, name = keyOf( n ) ) {

		const x = up( n ), sym = symbolOf( n ), isCall = ts.isCallExpression( x.parent ) && x.parent.expression === x, w = assigned( n ), decls = name === '[]' ? [] : declsOf( sym );
		const runs = f => { const set = /(^|\.)set \S+$/.test( f.qual ); return set ? w !== null : w !== 'write'; };
		const near = isCall || ! accessors.has( name ) ? [] : accessors.get( name ).filter( f => decls.some( d => byNode.get( d ) === f || ( ! ts.isAccessor( d ) && d.getSourceFile() === f.node.getSourceFile() ) ) ); // declared as one, or by a descriptor in the same file
		return { node: n, name, owners: decls.length && ! ( ts.isElementAccessExpression( n ) && name[ 0 ] === '[' ) ? ownersOf( sym ) : null, kind: isCall ? 'call' : w ?? 'read',
			type: ( t => ! sym || isAny( t ) ? null : isValue( t ) ? 'value' : 'object' )( w === 'write' && ASSIGN( x.parent ) ? typeOf( x.parent.right ) : typeOf( n ) ), accessor: near.filter( runs ),
			effects: isCall || w || isValue( typeOf( n ) ) ? [] : effects( n ) };

	}

	/** Every site of a field in the program. `strings`: the name as a string ( reference( 'x' ), defineProperty, hasOwn, Object.assign keys ). */
	let index = null; // name -> nodes, and the accesses whose key is not in the source
	function sites( field ) {

		if ( index === null ) {

			index = { names: new Map(), dynamic: [] };
			const put = ( name, n ) => { if ( ! index.names.has( name ) ) index.names.set( name, [] ); index.names.get( name ).push( n ); };
			const visit = n => {

				if ( ts.isPropertyAccessExpression( n ) ) put( n.name.text, n );
				else if ( ts.isElementAccessExpression( n ) && ! ts.isNumericLiteral( n.argumentExpression ) ) { const k = keyOf( n ); if ( k === null ) index.dynamic.push( n ); else put( k.replace( /^\[(.+)\]$/, '$1' ), n ); }
				else if ( ts.isBindingElement( n ) && ts.isObjectBindingPattern( n.parent ) ) put( ( n.propertyName ?? n.name ).getText(), n );
				else if ( ts.isStringLiteralLike( n ) && ! ts.isElementAccessExpression( n.parent ) && ! ts.isImportDeclaration( n.parent ) ) put( n.text, n );
				else if ( ts.isPropertyAssignment( n ) || ts.isShorthandPropertyAssignment( n ) || ts.isPropertyDeclaration( n ) ) put( n.name.getText().replace( /^\[ *(.+?) *\]$/, '$1' ), n );
				ts.forEachChild( n, visit );

			};

			sources.forEach( visit );

		}

		return { dynamic: index.dynamic.map( node => ( { node, kind: assigned( node ) ?? 'read' } ) ), out: ( index.names.get( field ) ?? [] ).map( n => {

			if ( isAccess( n ) ) return access( n, field );
			const s = { node: n, name: field, owners: null, kind: 'string', accessor: [], effects: [] };
			if ( ts.isStringLiteralLike( n ) ) return s;
			if ( ! ts.isBindingElement( n ) ) return { ...s, owners: ownersOf( ck.getSymbolAtLocation( n.name ) ), kind: assigned( n.parent ) ? 'read' : 'write' };
			const sym = typeOf( n.parent ).getProperty( field ) ?? ( n.parent.parent.initializer && typeOf( n.parent.parent.initializer ).getProperty( field ) );
			return { ...s, owners: sym ? ownersOf( sym ) : null, kind: 'read', effects: ts.isIdentifier( n.name ) && ! isValue( typeOf( n ) ) ? refs( n ).flatMap( r => effects( r, 1 ) ) : [] };

		} ) };

	}

	/** Everything in one function's own body ( nameless functions inside it included, marked `later` ). */
	const bodies = new Map();
	function body( f ) {

		if ( bodies.has( f ) ) return bodies.get( f );
		const r = { calls: [], fields: [], outer: [], dynamic: [], memory: [] };
		bodies.set( f, r );
		const inside = d => { for ( ; d; d = d.parent ) if ( d === f.node ) return true; return false; };
		( function visit( n, later ) {

			if ( n !== f.node && byNode.has( n ) ) return;
			if ( isFn( n ) && n !== f.node ) later = true;
			if ( ts.isCallExpression( n ) || ts.isNewExpression( n ) ) r.calls.push( { ...callee( n ), node: n, later } );
			if ( ts.isElementAccessExpression( n ) && HEAP.test( n.expression.getText() ) ) r.memory.push( { node: n, kind: assigned( n ) ?? 'read' } );
			if ( isAccess( n ) ) { const k = keyOf( n ); if ( k === null ) r.dynamic.push( { node: n, kind: assigned( n ) ?? 'read' } ); else if ( k !== '[]' ) r.fields.push( { ...access( n, k ), later } ); }
			else if ( ts.isBindingElement( n ) && ts.isObjectBindingPattern( n.parent ) ) r.fields.push( { node: n, name: ( n.propertyName ?? n.name ).getText(), owners: null, kind: 'read', accessor: [], effects: [], later } );
			else if ( ts.isIdentifier( n ) && ! ( ts.isPropertyAccessExpression( n.parent ) && n.parent.name === n ) ) {

				const d = declsOf( unalias( ck.getSymbolAtLocation( n ) ) )[ 0 ]; // state outside the function: closure and module variables
				if ( d && ( ts.isVariableDeclaration( d ) || ts.isParameter( d ) ) && ! d.getSourceFile().isDeclarationFile && ! inside( d ) && ! fnOfDecl( d ).length ) {

					const w = assigned( n ), e = w || ( ts.isCallExpression( n.parent ) && n.parent.expression === n ) ? [] : effects( n ), con = ts.getCombinedNodeFlags( d ) & ts.NodeFlags.Const;
					if ( ! ( con && isValue( typeOf( n ) ) ) ) r.outer.push( { node: n, name: n.text, kind: w ?? ( e.some( x => x.kind === 'contents' ) ? 'contents' : 'read' ), later } );

				}

			}

			ts.forEachChild( n, c => visit( c, later ) );

		} )( f.node, false );
		return r;

	}

	/** Assignments of anything to a method that a class defines ( node.update = callback ): the call may run that instead. */
	let puts = null;
	function replacements( fns ) {

		if ( puts === null ) { puts = new Map(); sources.forEach( function visit( n ) { if ( ASSIGN( n ) && ts.isPropertyAccessExpression( n.left ) ) puts.set( n.left.name.text, [ ...( puts.get( n.left.name.text ) ?? [] ), n.left ] ); ts.forEachChild( n, visit ); } ); }
		const methods = fns.filter( f => ts.isClassLike( f.node.parent ) && f.name !== 'constructor' ), fam = new Set( methods.flatMap( f => [ ...family( f.node.parent.name?.text ) ] ) );
		return methods.length ? ( puts.get( methods[ 0 ].name ) ?? [] ).filter( n => declsOf( symbolOf( n ) ).length === 0 || ownersOf( symbolOf( n ) ).some( o => fam.has( o ) ) ) : [];

	}

	return { replacements, ts, ck, accessors, root, rel, sources, fns, byName, byNode, find, owner, callee, access, sites, body, family, symbolOf, declsOf, strip, lineOf, textOf, short, isAccess, keyOf, ASSIGN, refs };

}

/** Modules by static and dynamic import from `entry`, without the type checker: Map file -> { from, line }. */
export function importsOf( root, file ) {

	const src = fs.readFileSync( path.join( root, file ), 'utf8' ), sf = ts.createSourceFile( file, src, 99, true ), out = [];
	const add = ( s, n, dynamic ) => {

		const bare = { 'three': 'src/Three.js', 'three/webgpu': 'src/Three.WebGPU.js', 'three/tsl': 'src/Three.TSL.js' }[ s ] ?? s.replace( /^three\/addons\//, 'examples/jsm/' );
		const to = /^\./.test( s ) ? path.join( path.dirname( file ), s ) : bare;
		out.push( { to, line: sf.getLineAndCharacterOfPosition( n.getStart() ).line + 1, dynamic, found: fs.existsSync( path.join( root, to ) ) } );

	};

	( function visit( n ) {

		if ( ( ts.isImportDeclaration( n ) || ts.isExportDeclaration( n ) ) && n.moduleSpecifier ) add( n.moduleSpecifier.text, n, false );
		else if ( ts.isCallExpression( n ) && n.expression.kind === K.ImportKeyword && n.arguments[ 0 ] && ts.isStringLiteralLike( n.arguments[ 0 ] ) ) add( n.arguments[ 0 ].text, n, true );
		if ( ! ts.isSourceFile( n ) && ! src.includes( 'import(' ) ) return;
		ts.forEachChild( n, visit );

	} )( sf );
	return out;

}
