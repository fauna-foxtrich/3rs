// Rollup plugin of the release build (3rs/build/rollup.release.config.js): takes out of the glue what only tests, the gate and
// the benches use. The normal build does not load it, and src/ is not marked up for it: it works on the syntax tree.
//
//   counters   statements that add to a module's counter object (coverage, cullStats, ...). One that anything reads stays:
//              slab.crossings, for example, tells cull.js that user code ran.
//   switches   reads of globalThis.__3RS count as undefined, all but KEEP: `off` (the kill switch, 3rs/SEAM.md) and
//              `maxNodes` (an error message of ours tells people to set it)
//   names      the descriptions of our symbols, and with { mangle: true } the names of properties that occur in src/wasm alone:
//              in no other file of src/, no string, no wasm module, not in the DOM or the language
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import MagicString from 'magic-string';
import { parse } from 'acorn';

const KEEP = [ 'off', 'maxNodes', 'auto' ]; // auto: a spike ( src/renderers/auto )
const glue = id => /[\\/]src[\\/]wasm[\\/][^\\/]+\.js$/.test( id ) && ! /\.wasm(\.url)?\.js$/.test( id );
const ast = code => parse( code, { ecmaVersion: 'latest', sourceType: 'module' } );

function walk( n, f, up = [] ) {

	if ( Array.isArray( n ) ) { for ( const c of n ) walk( c, f, up ); return; }
	if ( n === null || typeof n !== 'object' ) return;
	const node = typeof n.type === 'string';
	if ( node && f( n, up ) === false ) return;
	const next = node ? [ n, ...up ] : up;
	for ( const k in n ) if ( k !== 'type' && n[ k ] !== null && typeof n[ k ] === 'object' ) walk( n[ k ], f, next );

}

const isNamed = ( n, object, property ) => n.type === 'MemberExpression' && n.computed === false && n.object.type === 'Identifier' && n.object.name === object && ( property === undefined || n.property.name === property );
const isConfig = n => isNamed( n, 'globalThis', '__3RS' ) || ( n.type === 'LogicalExpression' && isConfig( n.left ) ) ||
	( n.type === 'CallExpression' && n.callee.type === 'ArrowFunctionExpression' && isConfig( n.callee.body ) );

// free of effects as far as a counter's right side goes: only performance.now() is called
function plain( n ) {

	let ok = true;
	walk( n, m => { if ( /^(Assignment|Update|Await|Yield|New|TaggedTemplate)/.test( m.type ) || ( m.type === 'CallExpression' && ! isNamed( m.callee, 'performance', 'now' ) ) ) ok = false; } );
	return ok;

}

// the member expression a statement does nothing but add to, or null
function added( statement ) {

	const e = statement.type === 'ExpressionStatement' ? statement.expression : null;
	if ( e === null ) return null;
	const m = e.type === 'UpdateExpression' ? e.argument : e.type === 'AssignmentExpression' && e.operator === '+=' && plain( e.right ) ? e.left : null;
	return m !== null && m.type === 'MemberExpression' && m.computed === false && m.object.type === 'Identifier' ? m : null;

}

// every counter object of the glue: `const x = { a: 0, b: 0 }` at the top of a module, with its importers' names for it
function counters( files ) {

	const all = new Map(); // 'file\nname' -> { read: Set of properties somebody reads }
	const local = new Map(); // file -> Map( local name -> entry )
	for ( const [ file, tree ] of files ) for ( const s of tree.body ) {

		const d = s.type === 'ExportNamedDeclaration' ? s.declaration : s;
		if ( glue( file ) && d && d.type === 'VariableDeclaration' && d.kind === 'const' ) for ( const v of d.declarations )
			if ( v.init && v.init.type === 'ObjectExpression' && v.init.properties.length > 0 && v.init.properties.every( p => p.type === 'Property' && p.value.type === 'Literal' && p.value.value === 0 ) ) all.set( file + '\n' + v.id.name, { read: new Set() } );

	}

	for ( const [ file, tree ] of files ) {

		const names = new Map(); local.set( file, names );
		for ( const [ k, e ] of all ) if ( k.startsWith( file + '\n' ) ) names.set( k.slice( file.length + 1 ), e );
		for ( const s of tree.body ) if ( s.type === 'ImportDeclaration' && s.source.value.startsWith( '.' ) ) for ( const i of s.specifiers ) if ( i.type === 'ImportSpecifier' ) {

			const e = all.get( path.resolve( path.dirname( file ), s.source.value ) + '\n' + i.imported.name );
			if ( e !== undefined ) names.set( i.local.name, e );

		}

		walk( tree, ( n, up ) => {

			if ( n.type !== 'MemberExpression' || n.object.type !== 'Identifier' || names.has( n.object.name ) === false ) return;
			const st = up.find( u => u.type === 'ExpressionStatement' );
			if ( st === undefined || added( st ) !== n ) names.get( n.object.name ).read.add( n.computed ? '*' : n.property.name );

		} );

	}

	return local;

}

function propertyMap( root, files ) {

	const mine = new Set(), others = new Set();
	for ( const [ file, tree ] of files ) walk( tree, n => {

		const to = glue( file ) ? mine : others;
		if ( n.type === 'MemberExpression' && n.computed === false ) to.add( n.property.name );
		else if ( /^(Property|MethodDefinition|PropertyDefinition)$/.test( n.type ) && n.computed === false ) to.add( n.key.name === undefined ? String( n.key.value ) : n.key.name );
		else if ( n.type === 'Literal' && typeof n.value === 'string' ) others.add( n.value );

	} );
	// the published configuration, and what is read off it, keeps its names
	for ( const k of [ '__3RS', ...KEEP ] ) others.add( k );
	for ( const f of fs.readdirSync( path.join( root, 'src/wasm' ) ) ) if ( f.endsWith( '.wasm' ) ) {

		const m = new WebAssembly.Module( fs.readFileSync( path.join( root, 'src/wasm', f ) ) );
		for ( const e of [ ...WebAssembly.Module.exports( m ), ...WebAssembly.Module.imports( m ) ] ) { others.add( e.name ); if ( e.module ) others.add( e.module ); }

	}

	// what 3rs/build.sh writes is not transformed: the names in it (KERNEL_MAP's) stay
	for ( const f of fs.readdirSync( path.join( root, 'src/wasm' ) ) ) if ( f.endsWith( '.wasm.url.js' ) ) for ( const m of fs.readFileSync( path.join( root, 'src/wasm', f ), 'utf8' ).matchAll( /[\w$]+/g ) ) others.add( m[ 0 ] );

	// the DOM's and the language's names, as terser knows them, and those of this very engine
	const terser = path.dirname( createRequire( path.join( root, 'package.json' ) ).resolve( 'terser/package.json' ) );
	for ( const m of fs.readFileSync( path.join( terser, 'tools/domprops.js' ), 'utf8' ).matchAll( /"([^"]+)"/g ) ) others.add( m[ 1 ] );
	for ( const k of Object.getOwnPropertyNames( globalThis ) ) { const o = globalThis[ k ]; for ( const x of [ o, o && o.prototype ] ) if ( x && /^(object|function)$/.test( typeof x ) ) for ( const p of Object.getOwnPropertyNames( x ) ) others.add( p ); }
	for ( const k of [ 'exports', 'instance', 'module', 'memory', 'env', 'initial', 'maximum', 'shared', 'value', 'done', 'get', 'set', 'writable', 'enumerable', 'configurable', 'then', 'toHex', 'fromHex' ] ) others.add( k );
	for ( const n of Object.getOwnPropertyNames( WebAssembly ) ) for ( const x of [ WebAssembly[ n ], WebAssembly[ n ].prototype ] ) if ( x ) for ( const p of Object.getOwnPropertyNames( x ) ) others.add( p );

	const map = new Map();
	let i = 0;
	for ( const n of [ ...mine ].sort() ) if ( others.has( n ) === false && n.length > 3 ) {

		let s; do s = '$' + ( i ++ ).toString( 36 ); while ( mine.has( s ) || others.has( s ) );
		map.set( n, s );

	}

	return map;

}

export default function release( { mangle = false } = {} ) {

	const root = path.resolve( import.meta.dirname, '../..' );
	let local, rename;

	return {

		name: '3rs-release',

		buildStart() {

			if ( local !== undefined ) return;
			const files = new Map();
			for ( const f of fs.readdirSync( path.join( root, 'src' ), { recursive: true } ) ) if ( f.endsWith( '.js' ) && ! /\.wasm(\.url)?\.js$|\.glsl\.js$/.test( f ) ) files.set( path.join( root, 'src', f ), ast( fs.readFileSync( path.join( root, 'src', f ), 'utf8' ) ) );
			local = counters( files );
			rename = mangle ? propertyMap( root, files ) : new Map();

		},

		transform( code, id ) {

			const names = local.get( id );
			if ( names === undefined || ( glue( id ) === false && names.size === 0 && code.includes( '__3RS' ) === false ) ) return null;
			const s = new MagicString( code ), tree = ast( code );
			const config = []; // [ name, start, end ]: where a variable holds the configuration

			walk( tree, ( n, up ) => {

				if ( n.type === 'VariableDeclarator' && n.init !== null && n.id.type === 'Identifier' && isConfig( n.init ) ) { const b = up.find( u => u.type === 'BlockStatement' || u.type === 'Program' ); config.push( [ n.id.name, b.start, b.end ] ); }

			} );

			const isRead = n => isConfig( n ) || ( n.type === 'Identifier' && config.some( ( [ name, a, b ] ) => n.name === name && n.start >= a && n.end <= b ) );

			walk( tree, ( n, up ) => {

				const m = added( n );
				if ( m !== null && names.has( m.object.name ) && ! names.get( m.object.name ).read.has( '*' ) && ! names.get( m.object.name ).read.has( m.property.name ) ) { s.overwrite( n.start, n.end, ';' ); return false; }

				if ( n.type === 'ExpressionStatement' && n.expression.type === 'AssignmentExpression' && n.expression.left.type === 'MemberExpression' && isRead( n.expression.left.object ) ) { s.overwrite( n.start, n.end, ';' ); return false; } // cfg.cullStats = cullStats

				if ( n.type === 'MemberExpression' && isRead( n.object ) ) {

					if ( n.computed ) this.error( `${ id }: __3RS is read with a computed name` );
					if ( KEEP.includes( n.property.name ) === false ) { s.overwrite( n.start, n.end, 'undefined' ); return false; }

				}

				if ( n.type === 'CallExpression' && n.callee.type === 'Identifier' && n.callee.name === 'Symbol' && n.arguments.length === 1 && n.arguments[ 0 ].type === 'Literal' && /^3rs/.test( n.arguments[ 0 ].value ) ) s.remove( n.arguments[ 0 ].start, n.arguments[ 0 ].end );

				if ( glue( id ) ) {

					if ( n.type === 'MemberExpression' && n.computed === false && rename.has( n.property.name ) ) s.overwrite( n.property.start, n.property.end, rename.get( n.property.name ) );
					else if ( /^(Property|MethodDefinition|PropertyDefinition)$/.test( n.type ) && n.computed === false && n.key.type === 'Identifier' && rename.has( n.key.name ) ) {

						if ( n.shorthand ) s.appendLeft( n.start, rename.get( n.key.name ) + ': ' );
						else s.overwrite( n.key.start, n.key.end, rename.get( n.key.name ) );

					}

				}

			} );

			return { code: s.toString(), map: s.generateMap( { hires: true } ) };

		}

	};

}
