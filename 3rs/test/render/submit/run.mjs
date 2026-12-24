// Submit organ differential (render seam S5): pristine three r187 (its own page) vs this tree with the organ on,
// on organ/mv's seeded scenes. Equal hashes = identical matrix uploads (as sliced), draw calls with arguments,
// front faces, every value a hook read mid-loop, and the dump of every object's two public matrices.
//   node 3rs/test/render/submit/run.mjs [--only flat:1000,hooks:5000] [--dump-last] [--nodecline]
// --dump-last: the dump only after the last frame (earlier frames then keep the mirrors' column path: nothing has
// handed the matrices out); --nodecline: the organ never declines a list (__3RS.submitDecline = false), so the
// hook-heavy scenes stay planned.   env: STOCK_TREE (default /home/giblfiz/hearth/3rs-three-r187), PORT (8564)
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath( new URL( '.', import.meta.url ) );
const tree = path.resolve( here, '../../../..' );
const require = createRequire( path.join( tree, 'package.json' ) );
const puppeteer = require( 'puppeteer' );
const { SCENES: MV } = await import( path.join( tree, '3rs/test/mv/scenes.js' ) );
const { SCENES: S6 } = await import( path.join( here, 'scenes-s6.js' ) ); // render seam S6: hook bits
const { SCENES: S7 } = await import( path.join( here, 'scenes-s7.js' ) ); // render seam S7: shadow runs
const { SCENES: S7b } = await import( path.join( here, 'scenes-s7b.js' ) ); // render seam S7b: point lights, local clipping, unique materials
const { SCENES: S8 } = await import( path.join( here, 'scenes-s8.js' ) ); // render seam S8: binding records
const { SCENES: S8b } = await import( path.join( here, 'scenes-s8b.js' ) ); // render seam S8: HEAD draws
const { SCENES: S8c } = await import( path.join( here, 'scenes-s8c.js' ) ); // renders inside renders
const { SCENES: S7c } = await import( path.join( here, 'scenes-s7c.js' ) ); // render seam S7c: material-array groups, BatchedMesh's hook, nested renders
const SCENES = { ...MV, ...S6, ...S7, ...S7b, ...S7c, ...S8, ...S8b, ...S8c };
const STOCK = process.env.STOCK_TREE || '/home/giblfiz/hearth/3rs-three-r187';
const roots = { '/stock/': STOCK, '/s5/': tree, '/mvt/': path.join( tree, '3rs/test/mv' ), '/t/': here };
const args = process.argv.slice( 2 );
const opt = ( k, d ) => { const i = args.indexOf( '--' + k ); return i < 0 ? d : args[ i + 1 ]; };
const PORT = + ( process.env.PORT || 8564 );

const server = http.createServer( ( req, res ) => {

	const url = decodeURIComponent( req.url.split( '?' )[ 0 ] );
	const k = Object.keys( roots ).find( r => url.startsWith( r ) );
	const p = k ? path.join( roots[ k ], url.slice( k.length ) ) : null;
	if ( ! p || ! fs.existsSync( p ) || fs.statSync( p ).isDirectory() ) { res.writeHead( 404 ); return res.end(); }
	res.writeHead( 200, { 'Content-Type': p.endsWith( '.html' ) ? 'text/html' : 'application/javascript', 'Cache-Control': 'no-store' } );
	fs.createReadStream( p ).pipe( res );

} );
await new Promise( r => server.listen( PORT, '127.0.0.1', r ) );

const browser = await puppeteer.launch( { executablePath: process.env.SUBMIT_CHROME || '/opt/google/chrome/chrome', headless: 'new', args: [ '--no-sandbox' ], protocolTimeout: 0 } );
const extra = ( args.includes( '--dump-last' ) ? '&dump=last' : '' ) + ( args.includes( '--nodecline' ) ? '&nodecline=1' : '' );
const configs = [ [ 'stock', '/stock/src/Three.js' ], [ 's5', '/s5/src/Three.js' ] ];
const list = opt( 'only', null ) ? opt( 'only' ).split( ',' ).map( s => s.split( ':' ) ) : Object.entries( SCENES ).flatMap( ( [ k, ns ] ) => ns.map( n => [ k, n ] ) );
let bad = 0, noFast = 0;

try {

	for ( const [ scene, n ] of list ) {

		const res = {};
		for ( const [ name, lib ] of configs ) {

			const page = await browser.newPage();
			page.on( 'pageerror', e => console.error( 'PAGEERROR', scene, name, e.message ) );
			await page.goto( `http://127.0.0.1:${ PORT }/t/page.html?lib=${ lib }&scene=${ scene }&n=${ n }${ extra }`, { waitUntil: 'load' } );
			await page.waitForFunction( () => window.ready === true, { timeout: 120000 } );
			res[ name ] = await page.evaluate( () => window.runDiff() );
			await page.close();

		}

		const a = res.stock, b = res.s5;
		const ok = a.hash === b.hash && a.calls === b.calls && a.triangles === b.triangles && b.errors.length === a.errors.length;
		if ( ! ok ) bad ++;
		if ( b.fast === 0 ) noFast ++;
		let first = '';
		if ( ! ok ) { const i = a.perFrame.findIndex( ( h, k ) => h !== b.perFrame[ k ] ); first = ` first differing frame ${ i }`; }
		console.log( `${ ( scene + ':' + n ).padEnd( 20 ) } ${ ok ? 'IDENTICAL' : 'DIFFERENT' }  draws ${ a.draws } uploads ${ a.uploads }/${ b.uploads } hook reads ${ a.hookReads } values ${ a.values } (NaN ${ a.nan })  submit: ${ b.fast } FAST and ${ b.heads } HEAD draws over ${ b.planned } planned lists, shadow ${ b.sfast } FAST, ${ b.sgroups } groups, ${ b.sbatched } batched hooks, ${ b.snested } nested walks; bindings found ${ b.bfound } (${ b.bshadow } in the shadow pass) kept ${ b.bkept }${ first }  [${ a.hash } ${ b.hash }]` );

	}

} finally {

	await browser.close();
	server.close();

}

console.log( bad === 0 ? `ALL IDENTICAL (${ list.length - noFast } of ${ list.length } scenes had FAST draws)` : `${ bad } DIFFERENT` );
process.exit( bad === 0 ? 0 : 1 );
