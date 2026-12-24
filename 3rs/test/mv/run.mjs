// organ/mv differential: stock three r187 build vs this tree with the organ off vs this tree with it on.
//   node 3rs/test/mv/run.mjs [--only flat:1000,hooks:5000] [--chunk 128] [--log] [--dump-last] [--on-off submit]
// --dump-last: the per-render dump of every object's matrices only after the last frame (S4: earlier frames then run
// the mirrors' column path, not the copy into a Matrix4 user code holds)      (build first: npx rollup -c 3rs/bench/rollup.sync.config.js; the fetched form of rollup.config.js would compare stock with stock)
// For every scene the three pages must record the identical sequence (uploads of modelViewMatrix / normalMatrix,
// draw markers, hook observations, a dump of every object's two matrices after each render), compared by hash.
import puppeteer from 'puppeteer';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { SCENES } from './scenes.js';
import { pristine } from '../../stock.mjs'; // the stock release compared against (3rs/UPSTREAM.md)

const here = fileURLToPath( new URL( '.', import.meta.url ) );
const tree = path.resolve( here, '../../..' );
const STOCK = process.env.STOCK_BUILD || path.join( pristine( { full: true } ), 'build' ); // the release 3rs/stock.mjs names
const roots = { '/stock/': STOCK, '/mv/': process.env.MV_BUILD || path.join( tree, '3rs/bench/.out/mv' ), '/t/': here };
const args = process.argv.slice( 2 );
const opt = ( k, d ) => { const i = args.indexOf( '--' + k ); return i < 0 ? d : args[ i + 1 ]; };
const PORT = + ( process.env.PORT || 8305 );
const LOG = args.includes( '--log' );

const server = http.createServer( ( req, res ) => {

	const url = decodeURIComponent( req.url.split( '?' )[ 0 ] );
	const k = Object.keys( roots ).find( r => url.startsWith( r ) );
	const p = k ? path.join( roots[ k ], url.slice( k.length ) ) : null;
	if ( ! p || ! fs.existsSync( p ) || fs.statSync( p ).isDirectory() ) { res.writeHead( 404 ); return res.end(); }
	res.writeHead( 200, { 'Content-Type': p.endsWith( '.html' ) ? 'text/html' : 'application/javascript', 'Cache-Control': 'no-store' } );
	fs.createReadStream( p ).pipe( res );

} );
await new Promise( r => server.listen( PORT, r ) );

process.env.RS3_VK = process.env.RS3_VK || 'nvidia';
const browser = await puppeteer.launch( {
	executablePath: '/home/giblfiz/hearth/3rs-three-r187/3rs-bench/chrome-wrap.sh', headless: 'new',
	args: [ '--no-sandbox', '--enable-features=Vulkan', '--use-angle=vulkan', '--ignore-gpu-blocklist', '--disable-gpu-watchdog' ],
	protocolTimeout: 0, userDataDir: path.join( tree, '3rs/bench/.profile-diff' )
} );

const configs = [ [ 'stock', '/stock/three.module.js', '' ], [ 'off', '/mv/three.module.js', opt( 'off', 'mv' ) ], [ 'on', '/mv/three.module.js', opt( 'on-off', '' ) ] ];
// --on-off submit: the organ-on page with other organs switched off (mutate.mjs: organ/mv's own main-pass run code is
// reached only for lists the submit organ declines)
const list = opt( 'only', null ) ? opt( 'only' ).split( ',' ).map( s => s.split( ':' ) ) : Object.entries( SCENES ).flatMap( ( [ k, ns ] ) => ns.map( n => [ k, n ] ) );
const out = [];
let bad = 0;

try {

	for ( const [ scene, n ] of list ) {

		const res = {};
		for ( const [ name, lib, off ] of configs ) {

			const page = await browser.newPage();
			page.on( 'pageerror', e => console.error( 'PAGEERROR', scene, name, e.message ) );
			page.on( 'console', m => { if ( m.type() === 'error' && ! /404/.test( m.text() ) ) console.error( 'CONSOLE', scene, name, m.text() ); } );
			await page.goto( `http://localhost:${ PORT }/t/page.html?lib=${ lib }&off=${ off }&scene=${ scene }&n=${ n }&chunk=${ opt( 'chunk', '' ) }${ LOG ? '&log=1' : '' }${ args.includes( '--probe' ) ? '&probe=1' : '' }${ args.includes( '--dump-last' ) ? '&dump=last' : '' }`, { waitUntil: 'load' } );
			await page.waitForFunction( () => window.ready === true, { timeout: 120000 } );
			res[ name ] = await page.evaluate( () => window.runDiff() );
			if ( res[ name ].probe.length ) console.log( 'PROBE', name, res[ name ].probe.join( ' | ' ) );
			await page.close();

		}

		for ( const r of [ res.off, res.on ] ) r.stats = r.stats || { crossings: 0, resumes: 0, batched: 0 }; // a tree without the organ (MV_BUILD=trunk) has no mvStats
		const s = res.stock, same = k => res.off[ k ] === s[ k ] && res.on[ k ] === s[ k ];
		const ok = same( 'hash' ) && same( 'records' ) && same( 'values' ) && s.errors.length + res.off.errors.length + res.on.errors.length === 0;
		const rawOk = same( 'raw' );
		const expected = false;
		if ( ! ok && ! expected ) bad ++;
		const row = { scene, n: + n, frames: s.frames, draws: s.draws, uploads: s.uploads, hookReads: s.hookReads, values: s.values, nan: s.nan,
			identical: ok, rawBitsIdentical: rawOk, expectedToDiffer: expected, crossings: res.on.stats.crossings, shadowResumes: res.on.stats.resumes, batched: res.on.stats.batched, crossingsOff: res.off.stats.crossings,
			hashes: { stock: s.hash, off: res.off.hash, on: res.on.hash }, raw: { stock: s.raw, off: res.off.raw, on: res.on.raw }, gl: s.glRenderer };
		out.push( row );
		console.log( `${ ( scene + ':' + n ).padEnd( 20 ) } ${ ok ? 'IDENTICAL' : ( expected ? 'differs (expected)' : 'DIFFERENT' ) }${ ok && ! rawOk ? ` (NaN payload bits differ: stock ${ s.raw } off ${ res.off.raw } on ${ res.on.raw })` : '' }  draws ${ s.draws } uploads ${ s.uploads } hook reads ${ s.hookReads } values ${ s.values } (NaN ${ s.nan })  crossings ${ res.on.stats.crossings } (shadow resumes ${ res.on.stats.resumes }) for ${ res.on.stats.batched } objects  [${ s.hash } ${ res.off.hash } ${ res.on.hash }]` );

		if ( ( ! ok || ! rawOk ) && LOG ) {

			for ( const k of [ 'off', 'on' ] ) {

				const a = s.log, b = res[ k ].log;
				let i = 0; while ( i < a.length && i < b.length && a[ i ] === b[ i ] ) i ++;
				let nd = 0; const tags = {}; for ( let q = 0; q < a.length; q ++ ) if ( a[ q ] !== b[ q ] ) { if ( a[ q ].startsWith( '31:' ) && ! tags[ 31 ] ) console.log( 'MV ' + a[ q - 1 ] + '\nstock ' + a[ q ] + '\nmine ' + b[ q ] ); nd ++; const t = a[ q ].split( ':' )[ 0 ]; tags[ t ] = ( tags[ t ] || 0 ) + 1; }
				console.log( `  ${ nd } records differ in raw bits, stock vs ${ k }, by tag ${ JSON.stringify( tags ) }` );
				if ( i < a.length || i < b.length ) console.log( `  first difference stock vs ${ k } at record ${ i } of ${ a.length }/${ b.length }\n   stock ${ a[ i ] }\n   ${ k.padEnd( 5 ) } ${ b[ i ] }\n   prev  ${ a[ i - 1 ] }` );

			}

		}

	}

} finally {

	await browser.close();
	server.close();

}

fs.mkdirSync( path.join( tree, '3rs/reports' ), { recursive: true } );
if ( ! opt( 'only', null ) && ! LOG && ! process.env.MV_BUILD ) fs.writeFileSync( path.join( tree, '3rs/reports/mv-diff.json' ), JSON.stringify( out, null, 1 ) );
if ( ! process.env.MV_BUILD && out.every( r => r.crossings === 0 ) ) { bad ++; console.log( 'the organ made no kernel call in any scene' ); }
console.log( bad === 0 ? 'ALL IDENTICAL' : bad + ' scene(s) DIFFERENT' );
process.exit( bad === 0 ? 0 : 1 );
