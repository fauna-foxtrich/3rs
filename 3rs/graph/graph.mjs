#!/usr/bin/env node
// The code graph of 3rs: who reads, writes, calls and imports what, from three's JavaScript into the Rust kernel.
// README.md says what it answers and what it cannot see. Built in memory from the working tree at each run: nothing is stored.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { jsGraph, jsFiles, importsOf } from './js.mjs';
import { rustGraph } from './rust.mjs';

const USAGE = `node 3rs/graph/graph.mjs COMMAND NAME [options]
  fields  [Class.]field     who reads and writes a field, here and (--stock) in stock three
  callers function          every call that leads or may lead to it          (--depth N: their callers too)
  touch   function          what it calls, reads, writes and hands to user code: the list to have before a port   (--depth N, default 1)
  kernel  export|rust fn    which JavaScript calls it, through what, and which Rust it reaches; no name: every export
  reach   function          the kernel exports a JavaScript function can lead to, with the path to each
  imports file              the modules an entry pulls in                    (--by: who imports it; --to FILE: by which path)
A function is Class.method, outer.inner, name, or file.js#name.
  --stock   the pristine release instead of this tree     --both   one after the other
  --also P  include a file or folder outside src (examples/jsm/...)     --in TEXT  only results whose path contains TEXT
  --depth N   --all  nothing shortened   --maybe  follow name-only matches too ( reach, callers )   --json   --root DIR`;

const here = fileURLToPath( new URL( '../..', import.meta.url ) );

export class Graph {

	constructor( root = here, also = [] ) { this.root = path.resolve( root ); this.also = also; }
	get js() { return this._js ??= jsGraph( this.root, this.also ); }
	get rust() { return this._rust ??= rustGraph( this.root ); }

	/** Real exports: name -> modules, read from the built wasm, not from the source. */
	get exports() {

		if ( this._exports ) return this._exports;
		const out = this._exports = new Map();
		for ( const dir of [ 'src/wasm', 'examples/jsm/wasm' ].map( d => path.join( this.root, d ) ).filter( fs.existsSync ) ) for ( const f of fs.readdirSync( dir ) ) {

			let bytes = null;
			if ( f.endsWith( '.wasm' ) ) bytes = fs.readFileSync( path.join( dir, f ) );
			else if ( f.endsWith( '.wasm.js' ) && ! fs.existsSync( path.join( dir, f.slice( 0, - 3 ) ) ) ) bytes = Buffer.from( fs.readFileSync( path.join( dir, f ), 'utf8' ).match( /_HEX = "([0-9a-f]+)"/ )?.[ 1 ] ?? '', 'hex' );
			if ( bytes?.length ) for ( const e of WebAssembly.Module.exports( new WebAssembly.Module( bytes ) ) ) if ( e.kind === 'function' ) out.set( e.name, [ ...( out.get( e.name ) ?? [] ), f.split( '.' )[ 0 ] ] );

		}

		return out;

	}

	at( node, more ) { const { js } = this, f = js.owner( node ); return { file: f.file, line: js.lineOf( node ), fn: f.qual, ...more, text: js.textOf( node ) }; }

	/** Where an expression gets a wasm instance's exports from, as a list of steps back to `.exports`; null: it was not shown to. */
	kernelSource( n, seen = new Set() ) {

		const { js } = this, { ts } = js;
		n = js.strip( n );
		if ( ! n || seen.has( n ) ) return null;
		seen.add( n );
		const step = ( e, note ) => { const r = this.kernelSource( e, seen ); return r && [ `${ note ?? js.short( e ) } (${ js.owner( e ).file.replace( 'src/wasm/', '' ) }:${ js.lineOf( e ) })`, ...r ]; };
		const first = ( list, note ) => { for ( const e of list ) { const r = step( e, note ); if ( r ) return r; } return null; };
		if ( ts.isPropertyAccessExpression( n ) && n.name.text === 'exports' ) return /WebAssembly\.Instance|\binst/.test( n.expression.getText() ) ? [] : null;
		if ( ts.isConditionalExpression( n ) ) return first( [ n.whenTrue, n.whenFalse ] );
		if ( ts.isBinaryExpression( n ) ) return js.ASSIGN( n ) ? this.kernelSource( n.right, seen ) : first( [ n.left, n.right ] );
		const returns = f => { const l = []; if ( f.body && ! ts.isBlock( f.body ) ) return [ f.body ]; ( function v( x ) { if ( ts.isReturnStatement( x ) && x.expression ) l.push( x.expression ); if ( ! ts.isFunctionLike( x ) || x === f ) ts.forEachChild( x, v ); } )( f ); return l; };
		if ( ts.isCallExpression( n ) ) return first( js.callee( n ).targets.flatMap( t => returns( t.fn.node ) ) );
		if ( ! ts.isIdentifier( n ) && ! js.isAccess( n ) ) return null;
		for ( const d of js.declsOf( js.symbolOf( n ) ) ) {

			let r = null;
			if ( ts.isGetAccessor( d ) ) r = first( returns( d ) );
			else if ( ts.isParameter( d ) ) { // of a function handed to slab.onKernel( k => ... ), or called with a kernel

				const f = d.parent, i = f.parameters.indexOf( d ), c = f.parent;
				if ( ts.isCallExpression( c ) && c.arguments.includes( f ) && /(^|\.)onKernel$/.test( c.expression.getText() ) ) return [ `argument of ${ js.short( c.expression ) } (${ js.owner( c ).file.replace( 'src/wasm/', '' ) }:${ js.lineOf( c ) })` ];
				if ( js.byNode.has( f ) ) r = first( this.callSites( js.byNode.get( f ).name ).filter( s => s.callee.targets.some( t => t.fn.node === f ) ).map( s => s.node.arguments[ i ] ).filter( Boolean ) );

			} else if ( ts.isVariableDeclaration( d ) && ts.isIdentifier( d.name ) ) {

				r = d.initializer ? step( d.initializer ) : null;
				if ( ! r ) r = first( js.refs( d ).map( x => x.parent ).filter( p => js.ASSIGN( p ) && js.strip( p.left ).kind === ts.SyntaxKind.Identifier && js.strip( p.left ).text === d.name.text ).map( p => p.right ) );

			} else if ( ts.isPropertyAssignment( d ) ) r = step( d.initializer );
			if ( r ) return r;

		}

		return null;

	}

	/** Call sites by the name they are written with. */
	callSites( name ) {

		if ( ! this._calls ) {

			this._calls = new Map();
			const { js } = this, { ts } = js, m = this._calls;
			for ( const sf of js.sources ) ( function visit( n ) {

				if ( ts.isCallExpression( n ) || ts.isNewExpression( n ) ) {

					const e = js.strip( n.expression ), k = ts.isPropertyAccessExpression( e ) ? e.name.text : ts.isIdentifier( e ) ? e.text : e.kind === ts.SyntaxKind.SuperKeyword ? 'super' : ts.isElementAccessExpression( e ) ? js.keyOf( e ) ?? '' : '';
					if ( ! m.has( k ) ) m.set( k, [] );
					m.get( k ).push( n );

				}

				ts.forEachChild( n, visit );

			} )( sf );

		}

		return ( this._calls.get( name ) ?? [] ).map( node => ( { node, callee: this.js.callee( node ) } ) );

	}

	isExport( name ) { return this.exports.has( name ); }

	// ---- the questions ---------------------------------------------------------------------------

	fields( spec ) {

		const { js } = this, i = spec.lastIndexOf( '.' ), cls = i < 0 ? null : spec.slice( 0, i ), field = spec.slice( i + 1 );
		const fam = cls && js.family( cls ), { out, dynamic } = js.sites( field ), rows = [], other = {};
		if ( cls && fam.size === 0 ) throw new Error( `no class ${ cls }` );
		for ( const s of out ) {

			if ( cls && s.owners && ! s.owners.some( o => fam.has( o ) ) ) { const k = s.owners.join( '|' ); other[ k ] = ( other[ k ] ?? 0 ) + 1; continue; }
			const inside = s.effects.filter( e => e.kind === 'contents' ), away = s.effects.filter( e => e.kind === 'escapes' );
			const row = { owner: s.owners?.join( '|' ) ?? null, runs: s.accessor.map( f => f.qual ) };
			rows.push( this.at( s.node, { kind: s.kind, ...row } ) );
			for ( const [ kind, list ] of [ [ 'contents', inside ], [ 'escapes', away ] ] ) for ( const e of new Map( list.map( e => [ js.lineOf( e.node ) + e.why, e ] ) ).values() ) rows.push( this.at( e.node, { kind, ...row, runs: [], why: e.why, from: js.lineOf( s.node ) } ) );

		}

		// a number, string or flag wherever its type is known: a copy of it is no way to write it
		if ( out.some( s => s.type === 'value' ) && ! out.some( s => s.type === 'object' ) ) for ( let k = rows.length; k --; ) if ( rows[ k ].kind === 'escapes' ) rows.splice( k, 1 );
		const key = 'k' + field[ 0 ].toUpperCase() + field.slice( 1 ), keyed = js.sources.some( f => f.text.includes( `const ${ key } = ` ) ) ? key : null;
		const accessors = ( js.accessors.get( field ) ?? [] ).map( f => ( { file: f.file, line: f.line, fn: f.qual } ) );
		const snake = field.replace( /[A-Z]/g, c => '_' + c.toLowerCase() );
		return { field: spec, accessors, keyed, rows, otherClasses: other, dynamic: dynamic.map( d => this.at( d.node, { kind: d.kind } ) ), rust: [ ...new Set( [ snake, field ] ) ].flatMap( n => this.rust.fields( n ) ) };

	}

	callers( spec, depth = 1, maybe = false ) {

		const { js } = this, start = this.one( spec ), rows = [], seen = new Set( start );
		let level = start, other = 0;
		for ( let d = 1; d <= depth && level.length; d ++ ) {

			const next = new Set();
			for ( const f of level ) {

				const names = f.name === 'constructor' ? [ f.node.parent.name?.text, 'super', ...js.sources.length ? this.subNames( f.node.parent ) : [] ] : [ f.name ];
				for ( const { node, callee } of names.flatMap( n => this.callSites( n ) ) ) {

					const t = callee.targets.find( t => t.fn === f ), cand = callee.candidates.includes( f );
					if ( ! t && ! cand ) { if ( d === 1 ) other ++; continue; }
					const by = js.owner( node );
					rows.push( this.at( node, { depth: d, calls: f.qual, how: t ? t.how : 'maybe' } ) );
					if ( ( t || maybe ) && ! seen.has( by ) && ! js.ts.isSourceFile( by.node ) ) { seen.add( by ); next.add( by ); }

				}

				// the function as a value ( a callback, a wrapper, a property copied ): called by whoever holds it. Only names bound in scope are certain.
				if ( f.name !== 'constructor' && f.name !== '<module>' ) for ( const sf of js.sources ) if ( sf.text.includes( f.name ) ) js.ts.forEachChild( sf, function visit( n ) {

					if ( js.ts.isIdentifier( n ) && n.text === f.name && n !== f.node.name ) {

						let x = js.ts.isPropertyAccessExpression( n.parent ) && n.parent.name === n ? n.parent : n;
						while ( js.ts.isParenthesizedExpression( x.parent ) ) x = x.parent;
						const p = x.parent, left = js.ASSIGN( p ) && p.left === x, decl = p.name === x && ! js.isAccess( p ) && ! js.ts.isShorthandPropertyAssignment( p );
						if ( ! left && ! decl && ! js.isAccess( p ) && ! ( ( js.ts.isCallExpression( p ) || js.ts.isNewExpression( p ) ) && p.expression === x ) && ! js.ts.isImportSpecifier( p ) && ! js.ts.isExportSpecifier( p ) && js.declsOf( js.symbolOf( x ) ).some( q => q === f.node || ( q.initializer ?? q.parent?.right ) === f.node ) ) rows.push( this.at( x, { depth: d, calls: f.qual, how: 'value' } ) );

					}

					js.ts.forEachChild( n, c => visit.call( this, c ) );

				}.bind( this ) );

			}

			level = [ ...next ];

		}

		return { function: start.map( f => f.qual + ' ' + f.file + ':' + f.line ), rows, sameNameElsewhere: other };

	}

	subNames( cls ) { const { js } = this; return [ ...js.family( cls.name?.text ) ].filter( n => n !== cls.name?.text ); }

	one( spec ) {

		const hit = this.js.find( spec );
		if ( hit.length === 0 ) throw new Error( `no function ${ spec } ( Class.method, outer.inner, name, file.js#name )` + ( this.js.byName.get( spec.split( /[.#]/ ).at( - 1 ) ) ?? [] ).slice( 0, 8 ).map( f => '\n  did you mean ' + f.qual + '  ' + f.file + ':' + f.line ).join( '' ) );
		if ( hit.length > 1 && ! hit.every( f => f.qual === hit[ 0 ].qual && f.file === hit[ 0 ].file ) ) throw new Error( `${ spec } is ${ hit.length } functions, name one:` + hit.map( f => `\n  ${ f.qual }  ${ f.file }:${ f.line }   (${ path.basename( f.file ) }#${ f.qual })` ).join( '' ) );
		return hit;

	}

	/** Calls, accessors and exports out of one function. */
	out( f ) {

		const { js } = this, b = js.body( f ), rows = [];
		for ( const c of b.calls ) {

			const e = js.strip( c.node.expression ), base = { name: js.short( e ), later: c.later }, name = c.name;
			if ( this.isExport( name ) && js.isAccess( e ) && ! c.targets.length ) { const via = this.kernelSource( e.expression ); rows.push( this.at( c.node, { ...base, to: name, how: via ? 'kernel' : 'maybe-kernel', via, targets: [] } ) ); continue; }
			const hook = name && js.isAccess( e ) && ( /^on[A-Z]/.test( name ) || /^(customProgramCacheKey|dispatchEvent)$/.test( name ) || ( c.empty && c.targets.length === 1 ) );
			const how = hook ? 'user' : c.targets.length ? 'typed' : c.builtin ? 'builtin' : c.unresolved ? ( c.candidates.length ? 'maybe' : 'unresolved' ) : 'inline';
			// a call of a parameter or of a variable that no function is written to: a callback
			rows.push( this.at( c.node, { ...base, how, targets: c.targets.map( t => ( { fn: t.fn, how: t.how } ) ), candidates: c.candidates } ) );

		}

		for ( const a of b.fields ) for ( const g of a.accessor ) rows.push( this.at( a.node, { name: js.short( a.node ), how: 'accessor', later: a.later, targets: [ { fn: g, how: 'typed' } ], candidates: [] } ) );
		return rows;

	}

	touch( spec, depth = 1 ) {

		const { js } = this, start = this.one( spec ), seen = new Set( start ), parts = [];
		let level = start;
		for ( let d = 1; d <= depth && level.length; d ++ ) {

			const next = [];
			for ( const f of level ) {

				const b = js.body( f ), calls = this.out( f ).map( c => ( { ...c, replaced: ( c.how !== 'typed' || c.name.startsWith( 'super' ) ? [] : js.replacements( c.targets.map( t => t.fn ) ) ).map( n => ( { file: js.owner( n ).file, line: js.lineOf( n ), fn: js.owner( n ).qual, known: js.declsOf( js.symbolOf( n ) ).length > 0 } ) ) } ) ).map( c => c.replaced.some( x => x.known ) ? { ...c, how: 'user' } : c );
				const fields = b.fields.flatMap( a => {

					const row = { field: ( a.owners ? a.owners.join( '|' ) : '?' ) + '.' + a.name, expr: js.short( a.node ), later: a.later };
					if ( a.kind === 'call' ) return [];
					if ( row.field.startsWith( 'constants.js.' ) ) return [];
					// `this._nodes.update()` is in the list of calls; what stays here is a value written through a method: matrix.copy( m )
					const own = e => ! ( e.part && e.kind === 'escapes' ) && ( ! /^\.\w+\(\)$/.test( e.why ) || js.callee( e.node.parent ).builtin || js.callee( e.node.parent ).targets.some( t => t.fn.file.startsWith( 'src/math/' ) ) );
					return [ this.at( a.node, { ...row, kind: a.kind } ), ...a.effects.filter( own ).map( e => this.at( e.node, { ...row, kind: e.kind, why: e.why } ) ) ];

				} );
				parts.push( { depth: d, fn: f.qual, file: f.file, line: f.line, end: js.lineOf( f.node ) + f.node.getText().split( '\n' ).length - 1, calls: calls.map( flat ), fields, outer: b.outer.map( o => this.at( o.node, { name: o.name, kind: o.kind } ) ), memory: b.memory.map( o => this.at( o.node, { expr: js.short( o.node ), kind: o.kind } ) ), dynamic: b.dynamic.map( o => this.at( o.node, { expr: js.short( o.node ), kind: o.kind } ) ) } );
				for ( const c of calls ) for ( const t of c.targets ) if ( ! seen.has( t.fn ) ) { seen.add( t.fn ); next.push( t.fn ); }

			}

			level = next;

		}

		return { function: spec, depth, parts };

	}

	reach( spec, maybe = false, limit = Infinity ) {

		const start = this.one( spec ), from = new Map( start.map( f => [ f, null ] ) ), found = new Map();
		let level = start, functions = 0;
		const unresolved = new Map();
		for ( let d = 1; level.length && d <= limit; d ++ ) {

			const next = [];
			for ( const f of level ) for ( const c of ( functions ++, this.out( f ) ) ) {

				if ( c.how === 'kernel' || c.how === 'maybe-kernel' ) { if ( ! found.has( c.to ) ) { const p = [ { fn: c.fn, file: c.file, line: c.line } ]; for ( let g = f; from.get( g ); g = from.get( g ).f ) p.unshift( { fn: from.get( g ).f.qual, file: from.get( g ).file, line: from.get( g ).line, maybe: from.get( g ).maybe } ); found.set( c.to, { export: c.to, modules: this.exports.get( c.to ), depth: d, how: c.how, path: p } ); } continue; }
				if ( c.how === 'maybe' || c.how === 'unresolved' ) unresolved.set( c.file + ':' + c.line + c.name, { file: c.file, line: c.line, fn: c.fn, call: c.name, candidates: c.candidates.length } );
				for ( const t of [ ...c.targets, ...( maybe ? c.candidates.map( fn => ( { fn, how: 'maybe' } ) ) : [] ) ] ) if ( ! from.has( t.fn ) ) { from.set( t.fn, { f, file: c.file, line: c.line, maybe: t.how === 'maybe' } ); next.push( t.fn ); }

			}

			level = next;

		}

		return { function: spec, functions, exports: [ ...found.values() ], unresolved: [ ...unresolved.values() ] };

	}

	kernel( name, depth = 3 ) {

		const { rust } = this, defs = rust.fns.filter( f => f.exported );
		if ( ! name ) return { exports: [ ...this.exports ].map( ( [ n, modules ] ) => ( { name: n, modules, rust: defs.filter( f => f.name === n ).map( f => f.file + ':' + f.line ), js: this.jsCalls( n ).length } ) ), notBuilt: defs.filter( f => ! this.exports.has( f.name ) ).map( f => f.qual + ' ' + f.file + ':' + f.line ) };
		const all = rust.fns.filter( f => f.qual === name || f.qual.endsWith( '::' + name ) );
		if ( ! all.length && ! this.exports.has( name ) ) throw new Error( `no kernel export or Rust function ${ name }` );
		const tree = [], seen = new Set( all );
		let level = all;
		for ( let d = 1; d <= depth && level.length; d ++ ) {

			const next = [];
			for ( const f of level ) for ( const c of rust.calls( f ) ) for ( const t of c.targets ) {

				if ( tree.some( x => x.from === f.qual && x.to === t.qual ) ) continue;
				tree.push( { depth: d, from: f.qual, to: t.qual, file: f.file, line: c.line, defined: t.file + ':' + t.line, how: t.host ? 'host import' : c.maybe ? 'maybe' : 'call', text: c.text } );
				if ( ! seen.has( t ) && ! t.host ) { seen.add( t ); next.push( t ); }

			}

			level = next;

		}

		// upwards from an inner Rust function to the exports that lead to it
		const by = [], up = new Set( all );
		for ( let grew = true; grew; ) { grew = false; for ( const f of rust.fns ) if ( ! up.has( f ) && rust.calls( f ).some( c => c.targets.some( t => up.has( t ) ) ) ) { up.add( f ); grew = true; if ( f.exported ) by.push( f.name ); } }
		return { name, modules: this.exports.get( name ) ?? [], rust: all.map( f => ( { fn: f.qual, file: f.file, line: f.line, exported: f.exported } ) ), js: this.exports.has( name ) ? this.jsCalls( name ) : [], reachedFrom: by, tree };

	}

	jsCalls( name ) {

		const { js } = this, rows = js.sites( name ).out.map( s => {

			if ( ! js.isAccess( s.node ) ) return this.at( s.node, { how: 'maybe', kind: s.kind, via: null } );
			const via = s.owners && s.owners[ 0 ] !== '(built-in)' ? null : this.kernelSource( s.node.expression );
			return this.at( s.node, { how: s.owners ? 'other object' : via ? 'kernel' : 'maybe', kind: s.kind, receiver: js.short( s.node.expression ), via } );

		} );
		return rows;

	}

	imports( file, { by = false, to = null } = {} ) {

		file = path.relative( this.root, path.resolve( this.root, file ) );
		if ( ! fs.existsSync( path.join( this.root, file ) ) ) throw new Error( `no file ${ file } in ${ this.root }` );
		if ( by ) return { file, by: [ 'src', 'examples/jsm', ...this.also ].map( d => path.join( this.root, d ) ).filter( fs.existsSync ).flatMap( jsFiles ).map( f => path.relative( this.root, f ) ).filter( f => fs.readFileSync( path.join( this.root, f ), 'utf8' ).includes( file.startsWith( 'src/Three' ) ? 'three' : path.basename( file ) ) || file === 'src/Three.js' ).flatMap( f => importsOf( this.root, f ).filter( i => i.to === file ).map( i => ( { file: f, line: i.line, dynamic: i.dynamic } ) ) ) };
		const seen = new Map( [ [ file, null ] ] ), missing = [], queue = [ file ];
		for ( const f of queue ) for ( const i of importsOf( this.root, f ) ) {

			if ( ! i.found ) missing.push( { file: f, line: i.line, name: i.to } );
			else if ( ! seen.has( i.to ) ) { seen.set( i.to, { from: f, line: i.line, dynamic: i.dynamic } ); if ( /\.m?js$/.test( i.to ) ) queue.push( i.to ); }

		}

		const size = f => fs.statSync( path.join( this.root, f ) ).size;
		if ( to ) { to = [ ...seen.keys() ].find( f => f.endsWith( to ) ); const p = []; for ( let f = to; f; f = seen.get( f )?.from ) p.unshift( { file: f, line: seen.get( f )?.line } ); return { file, to: to ?? null, path: p }; }
		return { file, modules: [ ...seen ].map( ( [ f, w ] ) => ( { file: f, bytes: size( f ), from: w?.from, line: w?.line, dynamic: w?.dynamic } ) ), missing };

	}

}

const flat = c => ( { ...c, targets: c.targets.map( t => ( { fn: t.fn.qual, file: t.fn.file, line: t.fn.line, how: t.how } ) ), candidates: ( c.candidates ?? [] ).map( f => ( { fn: f.qual, file: f.file, line: f.line } ) ) } );

// ---- text ----------------------------------------------------------------------------------------

const cut = ( s, n ) => s.length > n ? s.slice( 0, n - 1 ) + '…' : s;
const row = r => `  ${ r.file }:${ r.line }  ${ r.fn }`;
const lines = l => [ ...new Set( l.map( x => x.line ) ) ].join( ',' );

const print = {

	fields( r, o ) {

		const p = [], show = ( title, kinds, note = () => '' ) => {

			const l = r.rows.filter( x => kinds.includes( x.kind ) );
			if ( l.length ) p.push( `${ title } (${ l.length })`, ...l.map( x => `${ row( x ) }  ${ x.kind === 'string' ? '' : `[${ x.owner ?? 'type unknown' }]` }${ note( x ) }${ x.runs?.length ? ' runs ' + x.runs.join( ', ' ) : '' }\n      ${ cut( x.text, 130 ) }` ) );

		};

		if ( r.accessors.length ) p.push( `ACCESSORS: reading or writing it runs code (${ r.accessors.length })`, ...r.accessors.map( row ) );
		if ( r.keyed ) p.push( `HERE its value is kept under the symbol ${ r.keyed }: ask for "fields ${ r.keyed }" too, and expect copies in wasm memory, which no field name shows` );
		show( 'WRITES: the field itself', [ 'write', 'update' ] );
		show( 'WRITES INTO its value', [ 'contents' ], x => ` ${ x.why }${ x.from !== x.line ? ', taken at line ' + x.from : '' }` );
		show( 'UNRESOLVED: its value goes where this tool does not follow; it may be written there', [ 'escapes' ], x => ' ' + x.why );
		show( 'NAMED IN A STRING: a reference, a descriptor or a key', [ 'string' ] );
		show( 'READS', [ 'read', 'update' ] );
		show( 'CALLED', [ 'call' ] );
		if ( r.rust.length ) p.push( `RUST FIELDS of that name, not shown to be the same (${ r.rust.length })`, ...r.rust.map( x => `${ row( x ) }  ${ x.kind }\n      ${ cut( x.text, 130 ) }` ) );
		if ( Object.keys( r.otherClasses ).length ) p.push( 'LEFT OUT, declared on another class: ' + Object.entries( r.otherClasses ).map( ( [ k, n ] ) => `${ k } ×${ n }` ).join( ', ' ) );
		const dyn = r.dynamic, files = Object.entries( Object.groupBy( dyn, d => d.file ) );
		if ( dyn.length ) p.push( `UNRESOLVED: ${ dyn.length } accesses object[ key ] whose key is not in the source could be any field` + ( o.all ? '' : ' (--all lists them)' ), ...( o.all ? dyn.map( x => `${ row( x ) }  ${ x.kind }\n      ${ cut( x.text, 130 ) }` ) : [ '  ' + files.sort( ( a, b ) => b[ 1 ].length - a[ 1 ].length ).slice( 0, 12 ).map( ( [ f, l ] ) => `${ path.basename( f ) } ×${ l.length }` ).join( ', ' ) + ( files.length > 12 ? `, ${ files.length - 12 } more files` : '' ) ] ) );
		return p;

	},

	callers: r => [ ...r.function, ...r.rows.map( x => '  '.repeat( x.depth - 1 ) + row( x ) + ` -> ${ x.calls }  [${ x.how }]\n${ '  '.repeat( x.depth ) }    ${ cut( x.text, 120 ) }` ), `${ r.rows.length } sites; ${ r.sameNameElsewhere } calls of the same name lead to other functions` ],

	touch( r, o ) {

		const p = [];
		for ( const f of r.parts ) {

			p.push( `${ f.depth > 1 ? '\n' : '' }== ${ f.fn }  ${ f.file }:${ f.line }-${ f.end }  (depth ${ f.depth })` );
			const group = ( title, list, key, note = () => '' ) => { const g = Map.groupBy( list, key ); if ( g.size ) p.push( title, ...[ ...g ].map( ( [ k, l ] ) => `  ${ k }  :${ lines( l ) }${ note( l[ 0 ] ) }${ l.every( x => x.later ) ? '  (in a nested function: may run later)' : '' }` ) ); };
			const cands = c => c.candidates.length ? ` any of ${ c.candidates.length }: ` + c.candidates.slice( 0, o.all ? undefined : 4 ).map( t => `${ t.fn } ${ path.basename( t.file ) }:${ t.line }` ).join( ', ' ) + ( ! o.all && c.candidates.length > 4 ? ', …' : '' ) : '';
			const tgt = c => ' -> ' + c.targets.slice( 0, o.all ? undefined : 6 ).map( t => `${ t.how === 'override' ? 'or ' : '' }${ t.fn } ${ t.file }:${ t.line }` ).join( ', ' ) + ( ! o.all && c.targets.length > 6 ? `, … ${ c.targets.length - 6 } more` : '' ) + ( c.replaced.length ? `; replaced at ${ c.replaced.slice( 0, o.all ? undefined : 4 ).map( r => `${ path.basename( r.file ) }:${ r.line }${ r.known ? '' : '?' }` ).join( ', ' ) }${ ! o.all && c.replaced.length > 4 ? ` and ${ c.replaced.length - 4 } more` : '' }` : '' );
			const calls = h => f.calls.filter( c => h.includes( c.how ) );
			group( 'USER CODE can run here: a hook, or a method that a callback can replace', calls( [ 'user' ] ), c => c.name + '()', c => c.targets.length ? tgt( c ) : cands( c ) );
			group( 'KERNEL', calls( [ 'kernel', 'maybe-kernel' ] ), c => c.to + ( c.via ? '' : '  (receiver not shown to be a kernel)' ) );
			group( 'CALLS', calls( [ 'typed' ] ), c => c.name + '()', tgt );
			group( 'ACCESSORS that run code', calls( [ 'accessor' ] ), c => c.name, tgt );
			group( 'UNRESOLVED CALLS', calls( [ 'maybe', 'unresolved' ] ), c => c.name + '()', c => { const std = [ [], '', () => 0, new Map() ].some( v => c.name.replace( /^.*\./, '' ) in Object( v ) ); return cands( c ) + ( std ? ' probably the built-in' : c.candidates.length ? '' : ' nothing of that name here: a callback, a value from outside or a browser object' ); } );
			group( 'WRITES', f.fields.filter( x => [ 'write', 'update' ].includes( x.kind ) ), x => `${ x.expr }  [${ x.field }]` );
			group( 'WRITES INTO', f.fields.filter( x => x.kind === 'contents' ), x => `${ x.expr }  [${ x.field }] ${ x.why }` );
			group( 'WRITES to variables outside the function', f.outer.filter( x => x.kind !== 'read' ), x => x.name + ( x.kind === 'contents' ? ' (into its value)' : '' ) );
			group( 'WASM MEMORY (what a slot holds is in the header of its glue module and in Rust)', f.memory, x => `${ x.expr } ${ x.kind }` );
			group( 'READS', f.fields.filter( x => [ 'read', 'update' ].includes( x.kind ) ), x => `${ x.expr }  [${ x.field }]` );
			group( 'READS of variables outside the function', f.outer.filter( x => x.kind === 'read' ), x => x.name );
			group( 'KEEPS OR HANDS OUT', f.fields.filter( x => x.kind === 'escapes' ), x => `${ x.expr } ${ x.why }` );
			group( 'UNRESOLVED object[ key ]', f.dynamic, x => `${ x.expr } ${ x.kind }` );
			const b = calls( [ 'builtin' ] );
			if ( b.length ) p.push( 'BUILT-IN  ' + [ ...new Set( b.map( c => c.name ) ) ].map( x => cut( x, 40 ) ).join( ', ' ) );

		}

		return p;

	},

	kernel( r, o ) {

		if ( r.exports ) return [ ...r.exports.map( e => `${ e.name }  [${ e.modules.join( ', ' ) }]  ${ e.rust.join( ', ' ) || 'no Rust source found' }  JS sites: ${ e.js }` ), ...( r.notBuilt.length ? [ 'In the source but in no built module: ' + r.notBuilt.join( ', ' ) ] : [] ) ];
		return [ `${ r.name }  ${ r.modules.length ? 'export of ' + r.modules.join( ', ' ) : 'not an export' }`, ...r.rust.map( f => `  ${ f.file }:${ f.line }  ${ f.fn }` ),
			...( r.modules.length ? [ `CALLED FROM JAVASCRIPT (${ r.js.length })`, ...r.js.map( x => `${ row( x ) }  [${ x.how }] ${ x.receiver ?? '' }${ x.via ? ' = ' + ( x.via.map( v => cut( v.replace( /(.{40}).*( \([\w.]+:\d+\))$/, '$1…$2' ), 80 ) ).join( ' <- ' ) || 'instance.exports' ) : '' }\n      ${ cut( x.text, 130 ) }` ) ] : [] ),
			...( r.reachedFrom.length ? [ 'REACHED IN RUST FROM EXPORTS  ' + r.reachedFrom.join( ', ' ) ] : [] ),
			`REACHES IN RUST (depth ${ o.depth ?? 3 })`, ...r.tree.map( x => `${ '  '.repeat( x.depth ) }${ x.file }:${ x.line }  ${ x.from } -> ${ x.to }${ x.how === 'call' ? '' : '  [' + x.how + ']' }  ${ x.defined }` ) ];

	},

	reach: ( r, o ) => [ `${ r.function } leads to ${ r.exports.length } kernel exports through ${ r.functions } functions`,
		...r.exports.map( e => `${ e.export }  [${ e.modules.join( ', ' ) }]${ e.how === 'kernel' ? '' : '  receiver not shown to be a kernel' }\n${ e.path.map( p => `    ${ p.fn }  ${ p.file }:${ p.line }${ p.maybe ? '  [maybe]' : '' }` ).join( '\n' ) }` ),
		`UNRESOLVED: ${ r.unresolved.length } calls on the way were not followed${ o.all ? '' : ' (--all lists them, --maybe follows them by name)' }`, ...( o.all ? r.unresolved.map( u => `  ${ u.file }:${ u.line }  ${ u.fn }  ${ u.call }()${ u.candidates ? `  ${ u.candidates } of that name` : '' }` ) : [] ) ],

	imports( r ) {

		if ( r.by ) return [ `${ r.file } is imported by ${ r.by.length }`, ...r.by.map( x => `  ${ x.file }:${ x.line }${ x.dynamic ? '  import()' : '' }` ) ];
		if ( r.path ) return r.path.length ? r.path.map( ( x, i ) => '  '.repeat( i ) + x.file + ( x.line ? `  (line ${ x.line } of the one above)` : '' ) ) : [ 'not pulled in' ];
		return [ `${ r.file } pulls in ${ r.modules.length - 1 } modules, ${ Math.round( r.modules.reduce( ( a, m ) => a + m.bytes, 0 ) / 1024 ) } KB of source (before tree-shaking)`, ...r.modules.slice( 1 ).map( m => `  ${ m.file }  ${ m.bytes }  <- ${ m.from }:${ m.line }${ m.dynamic ? '  import()' : '' }` ), ...r.missing.map( m => `  NOT FOUND ${ m.name }  ${ m.file }:${ m.line }` ) ];

	}

};

// The release's src, unpacked for this run and removed after it. Not pristine() of stock.mjs: its copy lives on in /tmp, where a
// cleaner can take the files nobody has read for a while, and a file that is gone would read as "nobody writes this field".
async function stockTree() {

	if ( process.env.STOCK_TREE ) return process.env.STOCK_TREE;
	const { STOCK_REF } = await import( '../stock.mjs' ), dir = fs.mkdtempSync( path.join( os.tmpdir(), '3rs-graph-stock-' ) );
	process.on( 'exit', () => fs.rmSync( dir, { recursive: true, force: true } ) );
	execFileSync( 'tar', [ 'x', '-C', dir ], { input: execFileSync( 'git', [ '-C', here, 'archive', STOCK_REF, 'src' ], { maxBuffer: 1 << 30 } ) } );
	return dir;

}

async function main( argv ) {

	const o = { also: [] }, names = [];
	for ( let i = 0; i < argv.length; i ++ ) {

		const a = argv[ i ];
		if ( ! a.startsWith( '--' ) ) names.push( a );
		else if ( [ '--depth', '--in', '--to', '--root', '--also' ].includes( a ) ) { const v = argv[ ++ i ]; if ( a === '--also' ) o.also.push( v ); else o[ a.slice( 2 ) ] = a === '--depth' ? Number( v ) : v; }
		else if ( [ '--stock', '--both', '--all', '--maybe', '--json', '--by' ].includes( a ) ) o[ a.slice( 2 ) ] = true;
		else throw new Error( `unknown option ${ a }\n${ USAGE }` );

	}

	const [ cmd, name ] = names, out = {};
	if ( ! ( cmd in print ) || ( ! name && cmd !== 'kernel' ) || ( o.depth !== undefined && ! ( o.depth >= 1 ) ) ) throw new Error( USAGE );
	const trees = [];
	if ( ! o.stock || o.both ) trees.push( [ '3rs', o.root ?? here ] );
	if ( o.stock || o.both ) trees.push( [ 'stock', await stockTree() ] );
	for ( const [ label, root ] of trees ) {

		const g = new Graph( root, o.also );
		let r = null;
		try {

			r = cmd === 'fields' ? g.fields( name ) : cmd === 'callers' ? g.callers( name, o.depth, o.maybe ) : cmd === 'touch' ? g.touch( name, o.depth ) : cmd === 'reach' ? g.reach( name, o.maybe, o.depth ) : cmd === 'kernel' ? g.kernel( name, o.depth ) : g.imports( name, o );

		} catch ( e ) { if ( trees.length === 1 ) throw e; r = { error: e.message }; }

		if ( o.in ) for ( const k of [ 'rows', 'dynamic', 'modules', 'by', 'js' ] ) if ( Array.isArray( r[ k ] ) && typeof r[ k ][ 0 ] === 'object' ) r[ k ] = r[ k ].filter( x => x.file.includes( o.in ) );
		if ( o.json ) out[ label ] = r;
		else console.log( [ ...( trees.length > 1 ? [ `### ${ label }  ${ root }` ] : [] ), ...( r.error ? [ r.error ] : print[ cmd ]( r, o ) ) ].join( '\n' ) );

	}

	if ( o.json ) console.log( JSON.stringify( trees.length > 1 ? out : Object.values( out )[ 0 ], null, 1 ) );

}

if ( process.argv[ 1 ] && fs.realpathSync( process.argv[ 1 ] ) === fileURLToPath( import.meta.url ) ) {

	process.stdout.on( 'error', () => process.exit( 0 ) ); // | head
	main( process.argv.slice( 2 ) ).catch( e => { console.error( e.message.startsWith( 'no ' ) || e.message.includes( '\n' ) ? e.message : e.stack ); process.exitCode = 2; } );

}
