// Whole-frame bench, one build per page, every page in its own browser process, builds interleaved.
//   node run.mjs out.json --trees stock=../../three-r187,trunk=../../wt-trunk,inst=../.. --scenes static:10000,inst:10000 --pages 6
// A tree may carry an experiment tag after '@' ( trunk@scratchoff=path ): scenes.js reads it from opts.tag.
// Scenes come from ../bench-survey/scenes.js. Order: for each round, for each scene, every tree once (order rotated
// by round), so a drift of the machine falls on all trees alike. Results are appended per page (JSON lines). A page
// already in the file is skipped, so a run may be split into many short batches under the shared Mac lock:
// --budget S starts no new scene after S seconds; exit code 3 means pages are still missing, 0 that all are there.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execSync } from 'node:child_process';
import { serve } from '../bench-survey/server.mjs';

const args = process.argv.slice( 2 ), out = args[ 0 ];
const opt = ( k, d ) => { const i = args.indexOf( '--' + k ); return i < 0 ? d : args[ i + 1 ]; };
const trees = opt( 'trees' ).split( ',' ).map( s => { const i = s.indexOf( '=' ); const [ name, tag ] = s.slice( 0, i ).split( '@' ); return { id: s.slice( 0, i ), name, tag: tag || '', dir: path.resolve( s.slice( i + 1 ) ) + '/' }; } );
const scenes = opt( 'scenes' ).split( ',' );
const [ r0, r1 ] = opt( 'rounds', '0-' + ( opt( 'pages', 6 ) - 1 ) ).split( '-' ).map( Number );
const WARM = + opt( 'warm', 60 ), CPU = + opt( 'cpu', 120 ), IV = + opt( 'frames', 160 ), CAP = + opt( 'cap', 4000 );
const port = Number( process.env.BENCH_PORT || 8791 );
const require = createRequire( path.join( process.env.PUPPETEER_FROM || trees[ 0 ].dir, 'package.json' ) );
const puppeteer = require( 'puppeteer' );

const here = path.dirname( new URL( import.meta.url ).pathname );
const mounts = { '/@bench/': here + '/', '/@survey/': path.resolve( here, '../bench-survey' ) + '/' };
const ORGANS = { matrix: 'src/wasm/slab.js', cull: 'src/wasm/cull.js', submit: 'src/wasm/submit.js', shadow: 'src/wasm/shadow.js', anim: 'src/wasm/anim.js' };
for ( const t of trees ) t.organs = Object.fromEntries( Object.entries( ORGANS ).filter( ( [ , f ] ) => fs.existsSync( t.dir + f ) ) );
for ( const t of trees ) mounts[ '/@t/' + t.id + '/' ] = t.dir;
const srv = await serve( mounts, port );
const flags = [ '--hide-scrollbars', '--ignore-gpu-blocklist', '--disable-gpu-driver-bug-workarounds', '--disable-gpu-watchdog', '--no-sandbox',
	'--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--window-size=1300,740',
	'--js-flags=--expose-gc', '--mute-audio', ...( args.includes( '--paced' ) ? [] : [ '--disable-gpu-vsync', '--disable-frame-rate-limit' ] ) ]; // --paced: as on a screen; then only cpu says anything
const spotlight = () => { try { return + execSync( 'ps -Ao %cpu,command | awk \'/mdworker|\\/mds|mds_stores/{m+=$1} END{print m+0}\'' ).toString(); } catch ( e ) { return null; } };

const BUDGET = + opt( 'budget', Infinity ), started = Date.now();
const done = new Set( fs.existsSync( out ) ? fs.readFileSync( out, 'utf8' ).split( '\n' ).filter( l => l ).map( l => { const j = JSON.parse( l ); return `${j.scene} ${j.round} ${j.tree}`; } ) : [] );
let missing = 0;

// --more gltf:24,...: a scene kind that gets this many rounds, the others keep --pages
const more = Object.fromEntries( opt( 'more', '' ).split( ',' ).filter( s => s ).map( s => s.split( ':' ) ) ), roundsOf = sc => Math.max( r1 + 1, + ( more[ sc.split( ':' )[ 0 ] ] || 0 ) );
for ( let r = r0; r < Math.max( ...scenes.map( roundsOf ) ); r ++ ) for ( const sc of scenes.filter( s => r < roundsOf( s ) ) ) for ( let k = 0, late = Date.now() - started > BUDGET * 1000; k < trees.length; k ++ ) {

	const t = trees[ ( k + r ) % trees.length ];
	if ( done.has( `${sc} ${r} ${t.id}` ) ) continue;
	if ( late ) { missing ++; continue; }
	const [ kind, n, sh = '' ] = sc.split( ':' ), has = w => sh.split( '+' ).includes( w ); // e.g. unique:10000:shadow+sort
	// the camera of `mixed` moves with the frame number, and what is in view with it: a time cap would let a slower tree stop
	// at another view ( 62,501 draws against 54,995 in release2-mac.md ). So a big one gets fewer frames and no cap.
	const same = kind === 'mixed' && + n > 20000 ? { WARM: Math.min( WARM, 50 ), CPU: Math.min( CPU, 40 ), IV: Math.min( IV, 40 ), CAP: 1e9 } : {};
	const spot = spotlight(), load = os.loadavg()[ 0 ];
	const browser = await puppeteer.launch( { headless: 'new', args: flags, defaultViewport: { width: 1300, height: 740 }, protocolTimeout: 600000 } );
	try {

		const page = await browser.newPage();
		page.on( 'pageerror', e => console.log( 'pageerror', t.id, sc, String( e.message || e ).slice( 0, 300 ) ) );
		page.on( 'console', m => { if ( m.type() === 'error' ) console.log( 'console', t.id, sc, m.text().slice( 0, 300 ) ); } );
		await page.goto( `http://127.0.0.1:${port}/@bench/page.html` );
		await page.waitForFunction( () => window.bench, { timeout: 60000 } );
		const res = await page.evaluate( o => window.bench( o ), { prefix: '/@t/' + t.id + '/', tag: t.tag, organs: t.organs, kind, n: + n, shadow: has( 'shadow' ), read: has( 'read' ), readall: has( 'readall' ), sort: has( 'sort' ), own: has( 'own' ), mix: kind === 'mixers' ? sh : '', WARM, CPU, IV, CAP, SERIES: args.includes( '--series' ), ...same } );
		const row = { at: new Date().toISOString(), scene: sc, tree: t.id, round: r, order: k, spot, load, chrome: await browser.version(), host: os.hostname(), ...res };
		fs.appendFileSync( out, JSON.stringify( row ) + '\n' );
		console.log( row.at.slice( 11, 19 ), sc, r, t.id, 'cpu', row.cpu.toFixed( 3 ), 'frame', row.frame.toFixed( 3 ), 'build', row.buildMs.toFixed( 0 ), 'spot', spot, 'load', load.toFixed( 1 ) );

	} catch ( e ) { missing ++; console.log( 'FAILED', t.id, sc, r, String( e.message || e ).slice( 0, 300 ) ); } finally { await browser.close(); }

}

srv.close();
if ( missing > 0 ) console.log( `${missing} pages missing` );
process.exit( missing > 0 ? 3 : 0 );
