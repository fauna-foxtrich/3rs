// Submit organ differential (render seam S5): pristine three r187 (its own page) vs this tree with the organ on,
// on organ/mv's seeded scenes. Equal hashes = identical matrix uploads (as sliced), draw calls with arguments,
// front faces, every value a hook read mid-loop, and the dump of every object's two public matrices.
//   node 3rs/test/render/submit/run.mjs [--only flat:1000,hooks:5000] [--dump-last] [--nodecline]
// --dump-last: the dump only after the last frame (earlier frames then keep the mirrors' column path: nothing has
// handed the matrices out); --nodecline: the organ never declines a list (__3RS.submitDecline = false), so the
// hook-heavy scenes stay planned.   env: STOCK_TREE (default: the release 3rs/stock.mjs names), PORT (8564)
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pristine } from '../../../stock.mjs'; // the stock release compared against (3rs/UPSTREAM.md)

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
const { SCENES: F1 } = await import( path.join( here, 'scenes-f1.js' ) ); // release 4: held world matrices (F1), own accessors (F2)
const { SCENES: ARRAYS } = await import( path.join( here, 'scenes-arrays.js' ) ); // material arrays in the main pass
const SCENES = { ...MV, ...S6, ...S7, ...S7b, ...S7c, ...S8, ...S8b, ...S8c, ...F1, ...ARRAYS };
// Each scene's paths, as minimums of its counters (half of what it took at d72a52e, the S7c tree after trunk 378ab0e):
// a scene that stops taking a path it is there for fails, even when its stream stays identical (a test page that
// switches the organs off, as an unmarked shadowMap.render wrapper did after 3d55503, cannot pass silently). A scene
// with no entry fails too. With --only at another size, a counter with a minimum must still be above 0.
const EXPECT = {
	'flat:1000': { fast: 648, heads: 181 },
	'flat:10000': { fast: 6611, heads: 1697 },
	'flat:50000': { fast: 33323, heads: 8196 },
	'hier:10000': { fast: 5382, heads: 1405 },
	// sfast 0: the first walk of each render hands over at its first hooked caster (onBeforeShadow on 1 in
	// 53, i = 7 first); the hook is user code, the render's sync goes stale and the frame's other 7 walks (spot, 6 point
	// faces) decline (renderCurrent < 0). By design: a hook may move anything (1 in 211 do)
	'shadows:3000': { fast: 152, heads: 3 },
	// sfast small: the same hooks as shadows:3000 (one builder): a few casters before the first hooked one
	'vsm:1000': { fast: 388, heads: 9, sfast: 2 },
	'transmission:2000': { }, // no submit or shadow FAST draws at d72a52e (fast, heads, sfast all 0), reason not examined here
	'hooks:5000': { fast: 28, heads: 3 },
	'multicam:4000': { fast: 145, heads: 5 },
	'mixed:3000': { }, // no submit or shadow FAST draws at d72a52e (fast, heads, sfast all 0), reason not examined here
	'usercode:2000': { fast: 2835, heads: 46 },
	'userread:1000': { fast: 1428, heads: 25 },
	// sfast 0, fast 0: its user code (the scene's point), not examined further
	'shadowuser:2000': { heads: 12 },
	// release 4 (F1): held world matrices go FAST where found equal; 69 held draws at fix/held-matrix (hook-heavy: replans)
	'exposed:2000': { fast: 67, heads: 33, held: 34, restale: 616 },
	'hookbits:2000': { fast: 4990, heads: 11, sfast: 2664 },
	'shadowruns:3000': { fast: 7203, heads: 158, sfast: 3849, sgroups: 17 },
	'shadowvsm:1500': { fast: 3654, heads: 81, sfast: 1633, sgroups: 9 },
	'shadowpoint:1500': { fast: 3683, heads: 40, sfast: 7351 },
	'shadowclip:1500': { sfast: 3682 },
	'shadowunique:1200': { sfast: 3349 },
	'shadowgroups:800': { fast: 1, heads: 27, sgroups: 8905 },
	'shadowgroupedge:300': { heads: 1, sgroups: 3210, snested: 1 },
	'shadowbatched:600': { fast: 1495, heads: 8, sfast: 422, sbatched: 2 },
	'shadownested:400': { fast: 1612, heads: 48, sfast: 808, sgroups: 12, snested: 25 },
	'bindings:400': { fast: 1962, heads: 883, sfast: 2619 },
	'heads:700': { fast: 382, heads: 1774, sfast: 387 },
	'nested:600': { fast: 3563, heads: 1428 },
	// release 4, minimums at half of fix/held-matrix's counts (hlive: the one HEAD draw the scene is there for)
	'held:2000': { fast: 10167, heads: 981, held: 11149, hlive: 1, restale: 1773, sfast: 445 },
	'heldmoving:3000': { fast: 7492, held: 7500, sfast: 10415 },
	'ownaccessor:1500': { fast: 2985, heads: 14, sfast: 2248 },
	'arrays:600': { fast: 9450, heads: 1300, sfast: 1500, sgroups: 3400, snested: 2 },
	'arrays:300': { fast: 4710, heads: 790 },
	'arrays:40': { fast: 750, heads: 350, sfast: 400, sgroups: 300, snested: 2 }
};
const COUNTERS = [ 'fast', 'heads', 'held', 'hlive', 'restale', 'sfast', 'sgroups', 'sbatched', 'snested' ];
const STOCK = pristine( { full: true } ); // STOCK_TREE, else the release 3rs/stock.mjs names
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
			// ( what this tree's page throws and stock's does not is a difference; what stock's throws ends the run )
			res[ name ] = await page.evaluate( () => window.runDiff() ).catch( e => { if ( name === 'stock' ) throw e; return { threw: e.message.split( '\n' )[ 0 ] }; } );
			await page.close();

		}

		const a = res.stock, b = res.s5;
		if ( b.threw !== undefined ) { bad ++; console.log( `${ ( scene + ':' + n ).padEnd( 20 ) } DIFFERENT  threw ${ b.threw }` ); continue; }
		const ok = a.hash === b.hash && a.calls === b.calls && a.triangles === b.triangles && b.errors.length === a.errors.length;
		if ( ! ok ) bad ++;
		const want = EXPECT[ scene + ':' + n ] || ( Object.keys( EXPECT ).find( k => k.startsWith( scene + ':' ) ) ? Object.fromEntries( Object.entries( EXPECT[ Object.keys( EXPECT ).find( k => k.startsWith( scene + ':' ) ) ] ).map( ( [ c ] ) => [ c, 1 ] ) ) : null );
		if ( want === null ) { console.log( `${ scene }:${ n }: no expected counters (add the scene to EXPECT)` ); bad ++; }
		else for ( const c of COUNTERS ) if ( want[ c ] !== undefined && ! ( b[ c ] >= want[ c ] ) ) { console.log( `${ scene }:${ n }: BELOW ${ c } ${ b[ c ] } (expected at least ${ want[ c ] })` ); bad ++; }
		if ( b.fast === 0 ) noFast ++;
		let first = '';
		if ( ! ok ) { const i = a.perFrame.findIndex( ( h, k ) => h !== b.perFrame[ k ] ); first = ` first differing frame ${ i }`; }
		console.log( `${ ( scene + ':' + n ).padEnd( 20 ) } ${ ok ? 'IDENTICAL' : 'DIFFERENT' }  draws ${ a.draws } uploads ${ a.uploads }/${ b.uploads } hook reads ${ a.hookReads } values ${ a.values } (NaN ${ a.nan })  submit: ${ b.fast } FAST and ${ b.heads } HEAD draws over ${ b.planned } planned lists (${ b.held } of held world matrices, ${ b.hlive } found written in a HEAD's setProgram; ${ b.restale } found written at a recheck), shadow ${ b.sfast } FAST, ${ b.sgroups } groups, ${ b.sbatched } batched hooks, ${ b.snested } nested walks; bindings found ${ b.bfound } (${ b.bshadow } in the shadow pass) kept ${ b.bkept }${ first }  [${ a.hash } ${ b.hash }]` );

	}

} finally {

	await browser.close();
	server.close();

}

console.log( bad === 0 ? `ALL IDENTICAL (${ list.length - noFast } of ${ list.length } scenes had FAST draws; every counter at its minimum)` : `${ bad } DIFFERENT or BELOW` );
process.exit( bad === 0 ? 0 : 1 );
