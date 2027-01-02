// Whole frames ( queue done to queue done ) of N objects: stock / ours without the render bundles / ours with them, in turns, and the pixels that differ from stock.
//   PUPPETEER_FROM=.. CHROME=.. node run.mjs --stock DIR [--tree DIR] [--n 10000,500] [--kinds shared,own,mixed,late] [--moves still,cam,turn,some,all] [--rounds 3] [--frames 120] [--ways stock,off,on] [--sort] [--shadow] [--nopix] [--profile] [--sw]
import { createRequire } from 'node:module'; import path from 'node:path'; import fs from 'node:fs';
import { serve } from '../../bench-survey/server.mjs';
const args = process.argv.slice( 2 ), opt = ( k, d ) => { const i = args.indexOf( '--' + k ); return i < 0 ? d : args[ i + 1 ]; }, has = k => args.includes( '--' + k );
const root = path.resolve( import.meta.dirname, '../../..' ), puppeteer = createRequire( path.join( process.env.PUPPETEER_FROM || root, 'package.json' ) )( 'puppeteer' ), port = + ( process.env.BENCH_PORT || 8893 );
const srv = await serve( { '/@bench/': import.meta.dirname + '/', '/@t/stock/': path.resolve( opt( 'stock' ) ) + '/', '/@t/new/': path.resolve( opt( 'tree', root ) ) + '/' }, port );
const flags = [ '--mute-audio', '--no-sandbox', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-gpu-vsync', '--disable-frame-rate-limit' ]; if ( has( 'sw' ) ) flags.push( '--use-webgpu-adapter=swiftshader' );
const ways = opt( 'ways', 'stock,off,on' ).split( ',' ), med = v => v.slice().sort( ( a, b ) => a - b )[ v.length >> 1 ], f2 = v => v.toFixed( 2 );
console.log( 'N     kind   move  | way    frame [rounds]  js  render | draws | pixels differing at each picture (largest step)' );

for ( const N of opt( 'n', '10000' ).split( ',' ) ) for ( const kind of opt( 'kinds', 'shared,own' ).split( ',' ) ) for ( const move of opt( 'moves', 'still,cam,some,all' ).split( ',' ) ) {

	const got = {}; let pics = null;

	for ( let round = 0; round < + opt( 'rounds', 3 ); round ++ ) for ( const way of ways ) {

		const b = await puppeteer.launch( { headless: 'new', executablePath: process.env.CHROME, args: flags, protocolTimeout: 120000 } );

		try {

			const p = await b.newPage(); p.on( 'pageerror', e => console.log( 'pageerror', way, String( e.stack ?? e ).slice( 0, 400 ) ) );
			p.on( 'console', m => { if ( has( 'log' ) || m.type() === 'error' ) console.log( way, m.text().slice( 0, 300 ) ); } );
			await p.goto( `http://127.0.0.1:${port}/@bench/page.html` ); await p.waitForFunction( () => window.ready );
			await p.evaluate( o => window.setup( o ), { tree: way === 'stock' ? 'stock' : 'new', kind, move, N: + N, sort: has( 'sort' ), shadow: has( 'shadow' ), off: way === 'on' ? [] : way === 'off' ? [ 'bundles' ] : way.split( '+' ) } );
			let cdp = null; if ( has( 'profile' ) ) { cdp = await p.createCDPSession(); await cdp.send( 'Profiler.enable' ); await cdp.send( 'Profiler.setSamplingInterval', { interval: 200 } ); await cdp.send( 'Profiler.start' ); }
			const r = await p.evaluate( n => window.go( n ), + opt( 'frames', 120 ) ), g = got[ way ] ??= { frame: [], js: [], render: [] };
			if ( cdp ) { const { profile } = await cdp.send( 'Profiler.stop' ), self = {}, dt = profile.timeDeltas, at = new Map( profile.nodes.map( n => [ n.id, n ] ) ); profile.samples.forEach( ( s, i ) => { const { functionName: n, url, lineNumber } = at.get( s ).callFrame, k = ( n || '(anon)' ) + ' ' + url.split( '/' ).pop() + ':' + lineNumber; self[ k ] = ( self[ k ] ?? 0 ) + dt[ i ] / 1000; } );
				const all = 60 + + opt( 'frames', 120 ); console.log( way, 'self ms per frame:\n  ' + Object.entries( self ).sort( ( x, y ) => y[ 1 ] - x[ 1 ] ).slice( 0, 45 ).map( ( [ k, v ] ) => ( v / all ).toFixed( 3 ) + ' ' + k ).join( '\n  ' ) ); }
			g.frame.push( r.frame ); g.js.push( r.js ); g.render.push( r.render ); g.draws = r.draws; g.tris = r.tris; if ( r.bundles ) g.bundles = r.bundles; if ( r.errors.length ) console.log( way, r.errors );

			if ( round === 0 && ! has( 'nopix' ) ) {

				const now = ( await p.evaluate( at => window.pictures( at ), [ 9, 20, 33 ] ) ).map( x => Buffer.from( x, 'base64' ) );
				if ( way === 'stock' ) pics = now;
				else if ( pics !== null ) g.pixels = now.map( ( a, k ) => { const s = pics[ k ]; let n = 0, max = 0; for ( let i = 0; i < a.length; i += 4 ) { const d = Math.max( Math.abs( a[ i ] - s[ i ] ), Math.abs( a[ i + 1 ] - s[ i + 1 ] ), Math.abs( a[ i + 2 ] - s[ i + 2 ] ) ); if ( d > 0 ) n ++; if ( d > max ) max = d; } return n + ( n ? ` (${max})` : '' ); } );
				if ( way === 'stock' ) g.blank = new Set( now[ 2 ].subarray( 0, 400000 ) ).size < 8;

			}

		} catch ( e ) { console.log( 'FAILED', way, String( e.message ).slice( 0, 300 ) ); } finally { await b.close(); }

	}

	for ( const way of ways ) { const g = got[ way ]; if ( ! g ) continue; console.log( String( N ).padEnd( 5 ), kind.padEnd( 6 ), move.padEnd( 5 ), '|', way.padEnd( 6 ), f2( med( g.frame ) ).padStart( 6 ), '[' + g.frame.map( f2 ).join( ' ' ) + ']', f2( med( g.js ) ), f2( med( g.render ) ), '|', g.draws, g.tris, '|', g.pixels ? g.pixels.join( ', ' ) : g.blank ? 'BLANK' : '', has( 'counts' ) && g.bundles ? JSON.stringify( g.bundles ) : '' );
		if ( opt( 'out' ) ) fs.appendFileSync( opt( 'out' ), JSON.stringify( { N: + N, kind, move, way, ...g } ) + '\n' ); }

}

srv.close();
