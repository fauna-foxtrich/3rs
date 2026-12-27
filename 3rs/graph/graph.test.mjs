// node --test 3rs/graph/graph.test.mjs   ( about 25 s; not part of the gate )
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Graph } from './graph.mjs';

const root = fileURLToPath( new URL( '../..', import.meta.url ) ), g = new Graph( root );
const line = ( file, n ) => fs.readFileSync( path.join( root, file ), 'utf8' ).split( '\n' )[ n - 1 ];
const fixture = files => {

	const dir = fs.mkdtempSync( path.join( os.tmpdir(), '3rs-graph-' ) );
	for ( const [ f, s ] of Object.entries( files ) ) { fs.mkdirSync( path.dirname( path.join( dir, f ) ), { recursive: true } ); fs.writeFileSync( path.join( dir, f ), s ); }
	return dir;

};

test( 'end to end: WebGLRenderer.render to the kernel, and on inside it', () => {

	const r = g.reach( 'WebGLRenderer.render' ), of = n => r.exports.find( e => e.export === n );
	assert.deepEqual( of( 'cull_run' ).path.map( p => p.fn ), [ 'WebGLRenderer.render', 'cullProject', 'cullTaken' ] );
	assert.equal( of( 'submit_plan' ).how, 'kernel' );
	assert.equal( of( 'submit_plan' ).path.at( - 1 ).fn, 'replay' );
	for ( const e of r.exports ) e.path.forEach( ( p, i ) => { // every hop is a line that names the next function ( or its class )

		const next = i + 1 < e.path.length ? e.path[ i + 1 ].fn.split( '.' ).filter( x => x !== 'constructor' ).at( - 1 ).replace( /^[gs]et /, '' ) : e.export;
		assert.ok( line( p.file, p.line ).includes( next ) || /super\(|kernel/.test( line( p.file, p.line ) ), `${ p.file }:${ p.line } does not name ${ next }` );

	} );
	const k = g.kernel( 'cull_run' );
	assert.deepEqual( k.js.map( x => [ x.file, x.fn, x.how ] ), [ [ 'src/wasm/cull.js', 'cullTaken', 'kernel' ] ] );
	assert.ok( k.tree.some( t => t.from === 'cull::cull_run' && t.to === 'cull::sort_rows' && t.how === 'call' ) );
	assert.ok( g.kernel( 'cull::sort_rows' ).reachedFrom.includes( 'cull_run' ) );

} );

test( 'the bridge is the built module: every export has a Rust source, and every receiver in src is shown to be a kernel', () => {

	const { exports } = g.kernel();
	assert.ok( exports.length > 80 );
	assert.deepEqual( exports.filter( e => e.rust.length === 0 ).map( e => e.name ), [] );
	for ( const e of exports ) for ( const x of g.jsCalls( e.name ) ) assert.notEqual( x.how, 'other object', `${ e.name } ${ x.file }:${ x.line }` );

} );

test( 'decoys in the tree: a method name four classes share, a field two families have', () => {

	const c = g.callers( 'NodeManager.updateForRender' );
	assert.equal( c.rows.length, 5 );
	assert.ok( c.rows.every( r => r.how === 'typed' && r.text.includes( '_nodes.' ) ) );
	assert.ok( c.sameNameElsewhere >= 6 );
	const v = g.fields( 'Object3D.visible' );
	assert.ok( v.otherClasses.Material > 0 );
	assert.ok( v.rows.some( r => r.fn === 'LOD.update' && r.kind === 'write' ) );
	const all = g.fields( 'visible' ).rows.filter( r => r.owner === 'Material' );
	assert.ok( all.length > 0 && ! v.rows.some( r => all.some( a => a.file === r.file && a.line === r.line && r.owner === 'Material' ) ) );

} );

test( 'decoys made for it: same names, other owners; aliases; what cannot be known is said', () => {

	const dir = fixture( {
		'src/wasm/glue.js': `let ex = null, sly = null;
export const slab = { onKernel( fn ) { fn( new WebAssembly.Instance( null ).exports ); } };
slab.onKernel( k => { ex = k; } );
export function real( p ) { ex.cull_run( p ); }
class Fake { cull_run() {} }
export function fake() { new Fake().cull_run(); }
export function unknown( o ) { o.cull_run(); }
`,
		'src/a.js': `export class M { constructor() { this.e = [ 1 ]; } copy( m ) { this.e[ 0 ] = m.e[ 0 ]; return this; } peek() { return this.e[ 0 ]; } }
export class A { constructor() { this.m = new M(); this.n = 0; } go() { this.m.copy( new M() ); } look() { return this.m.peek(); } }
export class B { constructor() { this.m = new M(); } go() {} }
export class A2 extends A { go() { const { m } = this; m.e[ 0 ] = 2; } }
/** @param {A} a */
export function alias( a ) { const e = a.m.e; let x; x = e; x[ 0 ] = 3; a.go(); }
/** @param {A} a */
export function keeps( a, box ) { box.kept = a.m; }
/** @param {A} a */
export function handed( a ) { fill( a.m ); }
function fill( m ) { m.e[ 0 ] = 9; }
export function other( b = new B() ) { b.m.copy( new M() ); b.go(); }
export function dyn( o, key ) { o[ key ] = 1; }
// a.m = 1 in a comment is no write
`,
	} );
	fs.copyFileSync( path.join( root, 'src/wasm/kernel.wasm' ), path.join( dir, 'src/wasm/kernel.wasm' ) );
	const f = new Graph( dir ), r = f.fields( 'A.m' ), of = k => r.rows.filter( x => x.kind === k ).map( x => x.fn );
	assert.deepEqual( f.jsCalls( 'cull_run' ).map( x => [ x.fn, x.how ] ), [ [ 'real', 'kernel' ], [ 'fake', 'other object' ], [ 'unknown', 'maybe' ] ] );
	assert.deepEqual( of( 'write' ), [ 'A.constructor' ] );
	assert.deepEqual( of( 'contents' ).sort(), [ 'A.go', 'A2.go', 'alias', 'handed' ] );
	assert.deepEqual( of( 'escapes' ), [ 'keeps' ] );
	assert.ok( of( 'read' ).includes( 'A.look' ) && ! of( 'read' ).includes( 'other' ) );
	assert.equal( r.otherClasses.B, 2 );
	assert.deepEqual( r.dynamic.map( d => [ d.fn, d.kind ] ), [ [ 'dyn', 'write' ] ] );
	assert.deepEqual( f.callers( 'A2.go' ).rows.map( x => [ x.fn, x.how ] ), [ [ 'alias', 'override' ] ] );
	assert.deepEqual( f.callers( 'B.go' ).rows.map( x => x.fn ), [ 'other' ] );
	fs.rmSync( dir, { recursive: true } );

} );

test( 'no site is dropped: as many as a plain text search finds outside comments', () => {

	const files = g.js.sources.map( s => s.fileName );
	for ( const name of [ 'matrixWorld', 'renderOrder', 'groupOrder', 'frustumCulled', 'updateNodes', 'onBeforeRender' ] ) {

		const r = g.js.sites( name ).out, seen = new Set( r.map( s => s.node.getSourceFile().fileName + ':' + g.js.lineOf( s.node.name ?? s.node ) ) );
		for ( const f of files ) fs.readFileSync( f, 'utf8' ).replace( /\/\*[\s\S]*?\*\//g, c => c.replace( /[^\n]/g, ' ' ) ).split( '\n' ).forEach( ( l, i ) => {

			if ( new RegExp( `\\.${ name }\\b` ).test( l.replace( /(^|\s)\/\/.*/, '' ).replace( /'[^']*'|"[^"]*"/g, '' ) ) ) assert.ok( seen.has( f + ':' + ( i + 1 ) ), `${ name } ${ f }:${ i + 1 }` );

		} );

	}

} );

test( 'touch: the list for a port', () => {

	const [ d ] = g.touch( 'Renderer._renderObjectDirect' ).parts, call = n => d.calls.find( c => c.name === n );
	assert.deepEqual( call( 'this.backend.draw' ).targets.map( t => t.fn ), [ 'Backend.draw', 'WebGLBackend.draw', 'WebGPUBackend.draw' ] );
	assert.deepEqual( call( 'this._nodes.updateForRender' ).targets.map( t => t.fn ), [ 'NodeManager.updateForRender' ] );
	assert.ok( [ 'RenderObject.drawRange', 'RenderObject.group', 'RenderObject.bundle' ].every( n => d.fields.some( f => f.field === n && f.kind === 'write' ) ) );
	const r = g.touch( 'Renderer.renderObject' ).parts[ 0 ];
	assert.ok( r.calls.some( c => c.how === 'user' && c.name.endsWith( 'onBeforeRender' ) ) );
	const u = g.touch( 'NodeFrame.updateNode' ).parts[ 0 ].calls.find( c => c.name === 'node.update' ); // Node.onUpdate( callback ) puts the callback in the method's place
	assert.ok( u.how === 'user' && u.targets.length > 10 && u.replaced.some( x => x.fn === 'Node.onUpdate' ) );

} );

test( 'imports', () => {

	const has = ( e, m ) => g.imports( e ).modules.some( x => x.file === m );
	assert.ok( has( 'src/Three.WebGPU.js', 'src/renderers/common/Renderer.js' ) );
	assert.ok( ! has( 'src/math/Vector3.js', 'src/core/Object3D.js' ) );
	assert.ok( g.imports( 'src/core/Object3D.js', { by: true } ).by.some( x => x.file === 'src/objects/Mesh.js' ) );
	assert.equal( g.imports( 'src/Three.js', { to: 'wasm/submit.js' } ).path[ 0 ].file, 'src/Three.js' );
	assert.deepEqual( g.imports( 'src/Three.WebGPU.js' ).missing, [] );

} );

test( 'stock: the whole release, in both its renderers', () => {

	const r = JSON.parse( execFileSync( process.execPath, [ path.join( root, '3rs/graph/graph.mjs' ), 'fields', 'updateNodes', '--stock', '--json' ], { maxBuffer: 1 << 28, env: { ...process.env, STOCK_TREE: '' } } ) );
	assert.ok( r.rows.some( x => x.fn === 'NodeManager.updateForRender' && x.kind === 'read' ) );
	assert.ok( r.rows.some( x => x.fn === 'NodeBuilder.buildUpdateNodes' && x.kind === 'contents' ) );

} );
