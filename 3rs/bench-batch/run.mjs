// What do many ordinary meshes cost on stock three, on this tree without batches, and with them?
//   STOCK_TREE=… CHROME=… PUPPETEER_FROM=… node 3rs/bench-batch/run.mjs [--rounds 3] [--frames 120] [--scenes name,…] [--only stock,without,with] [--raw] [--profile]
// frame: mean time from one frame's "the queue is done" to the next's ( no vsync ), so the slower of JavaScript and GPU; js: app's writes and render(); app: the writes alone.
// Each way in a fresh browser, in turns. One more frame is drawn into a render target and compared with stock's, pixel by pixel.
import { createRequire } from 'node:module';
import path from 'node:path';
import { serve } from '../bench-survey/server.mjs';
const args = process.argv.slice( 2 ), opt = ( k, d ) => { const i = args.indexOf( '--' + k ); return i < 0 ? d : args[ i + 1 ]; };
const scenes = {
	sharedStill: { N: 10000 }, sharedMoving: { N: 10000, move: 'm' }, ownStill: { N: 10000, own: true }, ownMoving: { N: 10000, own: true, move: 'm' }, ownColours: { N: 10000, own: true, move: 'mc' },
	k1Still: { N: 1000 }, k1Moving: { N: 1000, move: 'm' }, k1Own: { N: 1000, own: true, move: 'mc' }, h1Still: { N: 100 }, h1Moving: { N: 100, move: 'm' }, h1Own: { N: 100, own: true, move: 'mc' }, d1Moving: { N: 10, move: 'm' },
	shadowStill: { N: 10000, shadow: true }, shadowMoving: { N: 10000, shadow: true, move: 'm' }, shadowOwn: { N: 10000, own: true, shadow: true, move: 'm' },
	t16: { N: 16, move: 'm' }, t32: { N: 32, move: 'm' }, t64: { N: 64, move: 'm' }, t64geos: { N: 64, geos: 16, move: 'm' }, h1geos: { N: 100, geos: 50, move: 'm' }, k1geos: { N: 1000, geos: 500, move: 'm' },
	geosStill: { N: 10000, geos: 100 }, geosMoving: { N: 10000, geos: 100, move: 'm' }, geosOwn: { N: 10000, geos: 100, own: true, move: 'm' },
	readStill: { N: 10000, read: true }, readMoving: { N: 10000, read: true, move: 'm' },
	lightsGeos: { N: 10000, lights: 256, own: true, geos: 1000, move: 'ml' },
	lightsStill: { N: 10000, lights: 256, own: true }, lightsMove: { N: 10000, lights: 256, own: true, move: 'l' }, lightsAll: { N: 10000, lights: 256, own: true, move: 'ml' }, lightsShared: { N: 10000, lights: 256, move: 'l' }
};
const ways = { stock: { tree: '/@stock/' }, without: { tree: '/@new/', off: [ 'batch' ] }, with: { tree: '/@new/', off: [] }, bundles: { tree: '/@new/', off: [ 'batch' ] }, batches: { tree: '/@new/', off: [ 'bundles' ] }, before: { tree: '/@new/', off: [ 'batch', 'bundles', 'lights' ] }, dark: { tree: '/@new/', off: [ 'lights' ] },
	each: { tree: '/@new/', off: [], few: 1 },
	ones: { tree: '/@new/', off: [ 'batch-order' ], few: 1 } }; // in stock's order, every object by the instanced shader: what differs then is the shader's arithmetic
const puppeteer = createRequire( path.join( process.env.PUPPETEER_FROM || process.cwd(), 'package.json' ) )( 'puppeteer' ), here = import.meta.dirname, port = + ( process.env.BENCH_PORT || 8871 );
const srv = await serve( { '/@bench/': here + '/', '/@stock/': process.env.STOCK_TREE + '/', '/@new/': path.resolve( here, '../..' ) + '/' }, port ), rounds = + opt( 'rounds', 3 ), med = v => v.slice().sort( ( a, b ) => a - b )[ v.length >> 1 ];
for ( const name of opt( 'scenes', Object.keys( scenes ).join() ).split( ',' ) ) {

	const all = {}; let stock = null;
	for ( let round = 0; round < rounds; round ++ ) for ( const way of opt( 'only', 'stock,without,with' ).split( ',' ) ) {

		const b = await puppeteer.launch( { headless: 'new', executablePath: process.env.CHROME, args: [ '--mute-audio', '--no-sandbox', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-gpu-vsync', '--disable-frame-rate-limit' ] } );
		try {

			const p = await b.newPage(); p.on( 'pageerror', e => console.log( 'pageerror', String( e ).slice( 0, 300 ) ) ); await p.goto( `http://127.0.0.1:${port}/@bench/page.html` ); await p.waitForFunction( () => window.ready );
			const limits = await p.evaluate( o => window.setup( o ), { ...scenes[ name ], ...( opt( 'geos', null ) ? { geos: + opt( 'geos' ) } : {} ), ...ways[ way ], frames: + opt( 'frames', 120 ) } ); if ( args.includes( '--limits' ) ) console.log( JSON.stringify( limits ) );
			const cdp = args.includes( '--profile' ) ? await p.createCDPSession() : null;
			if ( cdp ) { await cdp.send( 'Profiler.enable' ); await cdp.send( 'Profiler.start' ); }
			const r = await p.evaluate( () => window.go() );
			if ( cdp ) {

				const { profile } = await cdp.send( 'Profiler.stop' ), self = new Map(), by = new Map( profile.nodes.map( n => [ n.id, n ] ) ); let sum = 0;
				profile.samples.forEach( ( id, i ) => { const c = by.get( id ).callFrame, k = ( c.functionName || '?' ) + ' ' + c.url.split( '/' ).at( - 1 ) + ':' + c.lineNumber, d = profile.timeDeltas[ i ]; if ( /^\((idle|program)/.test( k ) ) return; self.set( k, ( self.get( k ) ?? 0 ) + d ); sum += d; } );
				console.log( name, way, 'profile', ( sum / 1000 ).toFixed( 0 ), 'ms:', [ ...self ].sort( ( a, b ) => b[ 1 ] - a[ 1 ] ).slice( 0, 24 ).map( ( [ k, v ] ) => `${ ( v / sum * 100 ).toFixed( 1 ) }% ${k}` ).join( ', ' ) );

			}
			const px = Buffer.from( r.px, 'base64' ); let n = 0, most = 0;
			if ( way === 'stock' ) stock = px; else if ( stock !== null ) for ( let i = 0; i < px.length; i += 4 ) { const d = Math.max( ...[ 0, 1, 2, 3 ].map( c => Math.abs( px[ i + c ] - stock[ i + c ] ) ) ); if ( d ) n ++; most = Math.max( most, d ); }
			const a = all[ way ] ??= { frame: [], js: [], app: [] }; for ( const k in a ) if ( Array.isArray( a[ k ] ) ) a[ k ].push( r[ k ] ); a.differ = Math.max( a.differ ?? 0, n ); a.most = Math.max( a.most ?? 0, most ); a.draws = r.draws; a.batches = r.batches; a.plans = r.plans; a.lit = r.lit; a.bundles = r.bundles; if ( r.errors.length ) console.log( name, way, 'ERRORS', r.errors );

		} catch ( e ) { console.log( 'FAILED', name, way, String( e.message ).slice( 0, 300 ) ); } finally { await b.close(); }

	}
	for ( const way in all ) { const a = all[ way ], f = v => med( v ).toFixed( 2 ) + ( args.includes( '--raw' ) ? ' [' + v.map( x => x.toFixed( 2 ) ).join( ' ' ) + ']' : '' ); console.log( name.padEnd( 13 ), way.padEnd( 8 ), 'frame', f( a.frame ), ' js', f( a.js ), ' app', f( a.app ), way === 'stock' ? '' : ` pixels ${a.differ} by ${a.most}`, a.batches && way === 'with' ? JSON.stringify( a.batches ) + JSON.stringify( a.plans ) : '', args.includes( '--counts' ) && a.bundles ? JSON.stringify( a.bundles ) + JSON.stringify( a.lit ) : '' ); }

}
srv.close();
