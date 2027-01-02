// What the render objects of three's own WebGPU examples ask for per object, turn by turn: which could the draw records answer for ( 3rs/WEBGPU-SEAM.md, node materials )?
//   node 3rs/test/webgpu-reads/nodes-census.mjs [--ms 6000] [--pages 2] [--out FILE] [--here] [name …]
// Stock three's build ( STOCK_TREE: a tree with build/ ) with a counter patched in on the way to the page; the examples are this tree's. Chrome's software adapter. GATE_PORT + 7.
// --here: this tree's src/ in the examples instead, and what the records answered for in each; exit 1 if a page reports an error that says so.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pristine } from '../../stock.mjs';

const args = process.argv.slice( 2 ), here = args.includes( '--here' ); if ( here ) args.splice( args.indexOf( '--here' ), 1 );
const opt = ( k, d ) => { const i = args.indexOf( '--' + k ); return i < 0 ? d : args.splice( i, 2 )[ 1 ]; };
const ms = + opt( 'ms', 6000 ), pages = + opt( 'pages', 2 ), out = opt( 'out', null ), root = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '../../..' ), port = + ( process.env.GATE_PORT || 8310 ) + 7;
const names = args.length ? args : fs.readdirSync( path.join( root, 'examples' ) ).filter( f => /^webgpu_.*\.html$/.test( f ) ).map( f => f.slice( 0, - 5 ) );
const must = ( t, a, b ) => { if ( ! t.includes( a ) ) throw new Error( 'three has changed: ' + a ); return t.replace( a, () => b ); };

const count = `( globalThis.__census ??= ( r, type ) => {
	const t = globalThis.__turns ??= {}, m = r.getMonitor();
	let key = m.__key ??= new Map(), o = r.object, k = key.get( o.type + o.isQuadMesh );
	if ( k === undefined ) {
		const s = r.getNodeBuilderState(), kinds = new Set(), who = n => ( n.__by === undefined ? '' : /three\\.(webgpu|core|tsl|nodes)/.test( n.__by ) ? '(three)' : '(user)' );
		let user = false, own = false, world = false;
		for ( const [ list, f ] of [ [ s.updateBeforeNodes, 'updateBeforeType' ], [ s.updateNodes, 'updateType' ], [ s.updateAfterNodes, 'updateAfterType' ] ] ) for ( const n of list ) {
			const w = n.type + ( n.scope ? '.' + n.scope : '' ) + ( n.property ? '.' + ( n.material === undefined ? 'of' : 'mat' ) : '' ) + who( n );
			if ( n[ f ] !== 'object' ) { if ( who( n ) === '(user)' ) kinds.add( n[ f ] + ':' + w ); continue; }
			if ( n.type === 'ModelNode' && n.scope === 'worldMatrix' ) world = true;
			if ( who( n ) === '(user)' || n.type === 'EventNode' ) user = true; else if ( n.__by !== undefined || n.type.endsWith( 'ReferenceNode' ) === false && n.type !== 'ModelNode' && n.type !== 'Object3DNode' && n.type !== 'UniformGroupNode' ) own = true;
			kinds.add( ( f === 'updateType' ? '' : f.slice( 0, - 4 ) + ':' ) + w );
		}
		const b = new Set(); let plain = 0;
		for ( const g of r.getBindings() ) for ( const x of g.bindings ) if ( ! ( x.groupNode && x.groupNode.shared ) ) { b.add( x.isSampledTexture || x.isSampler ? 'texture' : x.isNodeUniformsGroup ? 'block' : x.isStorageBuffer ? 'storage' : 'array' ); if ( x.isNodeUniformsGroup ) plain += x.uniforms.length; }
		k = [ m.hasNode ? 'node' : 'plain', o.isQuadMesh ? 'Quad' : o.isSkinnedMesh ? 'Skinned' : o.isInstancedMesh ? 'Instanced' : o.isBatchedMesh ? 'Batched' : o.type, r.material.isShadowPassMaterial ? 'shadow' : r.bundle ? 'bundle' : 'main', world ? 'world' : 'noworld', user ? 'loud' : own ? 'threecb' : 'quiet', [ ...b ].sort().join( '+' ) || 'none' ].join( ' ' );
		key.set( o.type + o.isQuadMesh, k );
		const all = globalThis.__kinds ??= {}; for ( const x of kinds ) if ( m.hasNode ) all[ x ] = ( all[ x ] || 0 ) + 1;
	}
	const e = t[ k ] ??= [ 0, 0 ]; e[ 0 ] ++; if ( type === 2 ) e[ 1 ] ++;
} )`;
let build = fs.readFileSync( path.join( pristine(), 'build/three.webgpu.js' ), 'utf8' );
build = must( build, 'const refreshType = this._nodes.needsRefresh( renderObject );\n\n\t\tif ( refreshType === RenderObjectRefreshType.FULL ) {\n\n\t\t\tthis._nodes.updateBefore', 'const refreshType = this._nodes.needsRefresh( renderObject ); try { ' + count + '( renderObject, refreshType ); } catch ( e ) { globalThis.__oops = String( e.stack ); }\n\n\t\tif ( refreshType === RenderObjectRefreshType.FULL ) {\n\n\t\t\tthis._nodes.updateBefore' );
let nodes = fs.readFileSync( path.join( pristine(), 'build/three.nodes.js' ), 'utf8' );
for ( const f of [ 'onFrameUpdate', 'onRenderUpdate', 'onObjectUpdate' ] ) nodes = must( nodes, `\t${f}( callback ) {\n`, `\t${f}( callback ) {\n this.__by = new Error().stack.split( '\\n' )[ 2 ];\n` );

const puppeteer = createRequire( path.join( root, 'package.json' ) )( 'puppeteer' ), all = {};
const types = { '.js': 'text/javascript', '.html': 'text/html', '.json': 'application/json', '.wasm': 'application/wasm', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg' };
const srv = http.createServer( ( req, res ) => { const f = path.join( root, path.normalize( decodeURIComponent( req.url.split( '?' )[ 0 ] ) ) ); fs.readFile( f, ( e, d ) => { if ( e ) { res.statusCode = 404; return res.end(); } res.setHeader( 'Content-Type', types[ path.extname( f ) ] || 'application/octet-stream' ); res.end( d ); } ); } );
await new Promise( r => srv.listen( port, '127.0.0.1', r ) );
const launch = () => puppeteer.launch( { headless: 'new', executablePath: process.env.CHROME || '/usr/bin/google-chrome', protocolTimeout: 60000, args: [ '--mute-audio', '--no-sandbox', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--disable-gpu-watchdog', '--use-webgpu-adapter=swiftshader' ] } );
const todo = [ ...names ];
await Promise.all( Array.from( { length: pages }, async () => {

	let browser = await launch(), n = 0;
	for ( let name; ( name = todo.shift() ) !== undefined; ) {

		if ( ++ n % 15 === 0 ) { await browser.close().catch( () => {} ); browser = await launch(); }
		let page = null;
		try {

			page = await browser.newPage(); await page.setViewport( { width: 320, height: 200 } ); await page.setRequestInterception( true );
			const said = []; page.on( 'pageerror', e => said.push( String( e.message ).slice( 0, 200 ) ) ); page.on( 'console', m => { if ( m.type() === 'error' ) said.push( m.text().slice( 0, 200 ) ); } );
			page.on( 'request', r => here ? ( /\/build\/three\.(webgpu|tsl)\.js$/.test( r.url() ) ? r.respond( { contentType: 'text/javascript', body: `export * from '/src/Three.${ r.url().endsWith( 'tsl.js' ) ? 'TSL' : 'WebGPU' }.js';` } ) : r.continue() ) : r.url().endsWith( '/build/three.nodes.js' ) ? r.respond( { contentType: 'text/javascript', body: nodes } ) : r.url().endsWith( '/build/three.webgpu.js' ) ? r.respond( { contentType: 'text/javascript', body: build } ) : r.continue() );
			await page.goto( `http://127.0.0.1:${port}/examples/${name}.html`, { waitUntil: 'domcontentloaded', timeout: 20000 } );
			await new Promise( r => setTimeout( r, ms ) );
			all[ name ] = await Promise.race( [ here ? page.evaluate( async said => ( { said, nodes: { ...( await import( '/src/wasm/recordNodes.js' ) ).nodeCoverage }, all: { ...( await import( '/src/wasm/record.js' ) ).coverage } } ), said ) : page.evaluate( () => ( { turns: globalThis.__turns, kinds: globalThis.__kinds, oops: globalThis.__oops } ) ), new Promise( ( _, no ) => setTimeout( no, 15000, new Error( 'does not answer' ) ) ) ] );

		} catch ( e ) { all[ name ] = { oops: String( e.message ) }; await browser.close().catch( () => {} ); browser = await launch(); page = null; }
		await page?.close().catch( () => {} );

	}

	await browser.close();

} ) );
srv.close?.();

if ( here ) {

	const sum = {}; let bad = 0;
	for ( const [ name, { nodes, all: a, said, oops } ] of Object.entries( all ).sort() ) {

		console.log( name.padEnd( 48 ), nodes ? Object.entries( nodes ).map( ( [ k, v ] ) => { sum[ k ] = ( sum[ k ] || 0 ) + v; return k + ' ' + v; } ).join( ' ' ) + ` | all: ${a.handled} of ${a.handled + a.declined}` : oops, said?.length ? '| ' + said[ 0 ] : '' );
		if ( said?.some( l => /TypeError|ReferenceError|RangeError|Unsupported/.test( l ) ) ) { bad ++; }

	}

	console.log( 'sum:', JSON.stringify( sum ), bad, 'pages with an error' );
	if ( out ) fs.writeFileSync( out, JSON.stringify( all ) );
	process.exit( bad ? 1 : 0 );

}

// an example counts once for each group: the share of its turns, so that one with a thousand meshes does not speak for all
const share = {}, kinds = {}, raw = {}; let seen = 0; const nothing = [];
for ( const [ name, { turns, kinds: k, oops } ] of Object.entries( all ) ) {

	if ( ! turns ) { nothing.push( name + ( oops ? ': ' + oops.slice( 0, 60 ) : '' ) ); continue; }
	seen ++; const sum = Object.values( turns ).reduce( ( s, e ) => s + e[ 0 ], 0 );
	for ( const [ key, e ] of Object.entries( turns ) ) { const x = share[ key ] ??= [ 0, 0 ]; x[ 0 ] += e[ 0 ] / sum; x[ 1 ] ++; raw[ key ] = ( raw[ key ] || 0 ) + e[ 0 ]; }
	for ( const key of Object.keys( k || {} ) ) kinds[ key ] = ( kinds[ key ] || 0 ) + 1;

}

const top = ( o, f ) => Object.entries( o ).sort( ( a, b ) => f( b[ 1 ] ) - f( a[ 1 ] ) );
console.log( `${seen} of ${names.length} examples drew. Turns by group: mean share of an example's turns, examples with it, turns` );
for ( const [ k, [ s, n ] ] of top( share, x => x[ 0 ] ) ) console.log( ( 100 * s / seen ).toFixed( 1 ).padStart( 5 ), String( n ).padStart( 4 ), String( raw[ k ] ).padStart( 8 ), k );
console.log( 'per-object updates of node materials, by examples:' ); for ( const [ k, n ] of top( kinds, x => x ) ) console.log( String( n ).padStart( 4 ), k );
console.log( 'nothing from:', nothing.join( ' | ' ) );
if ( out ) fs.writeFileSync( out, JSON.stringify( all ) );
process.exit( seen > 0 ? 0 : 1 );
