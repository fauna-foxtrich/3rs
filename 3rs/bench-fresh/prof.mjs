// node prof.mjs scene name=tree... : sampled self time by function during 400 frames ( ms per frame ), 3 pages each, medians
import { createRequire } from 'node:module'; import path from 'node:path';
import { serve } from './../bench-survey/server.mjs';
const [ sc, ...ts ] = process.argv.slice( 2 ), trees = ts.map( t => t.split( '=' ) );
const puppeteer = createRequire( path.join( process.env.PUPPETEER_FROM, 'package.json' ) )( 'puppeteer' );
const here = path.dirname( new URL( import.meta.url ).pathname ), mounts = { '/@bench/': here + '/', '/@survey/': path.resolve( here, '../bench-survey' ) + '/' };
for ( const [ n, d ] of trees ) mounts[ `/@t/${n}/` ] = path.resolve( d ) + '/';
const srv = await serve( mounts, 8792 ), acc = {}; const [ kind, n ] = sc.split( ':' );
for ( let r = 0; r < 3; r ++ ) for ( const [ name ] of trees ) {
	const b = await puppeteer.launch( { headless: 'new', args: [ '--no-sandbox', '--mute-audio', '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit' ], defaultViewport: { width: 1300, height: 740 } } );
	const p = await b.newPage(); await p.goto( 'http://127.0.0.1:8792/@bench/page.html' ); await p.waitForFunction( () => window.bench );
	const c = await p.createCDPSession(); await c.send( 'Profiler.enable' ); await c.send( 'Profiler.setSamplingInterval', { interval: 100 } );
	await p.evaluate( async o => { const { build } = await import( '/@survey/scenes.js' ), T = await import( o.prefix + 'src/Three.js' ); window.S = await build( T, o.kind, o.n, o ); window.go = async k => { for ( let i = 0; i < k; i ++ ) { await new Promise( requestAnimationFrame ); S.mutate && S.mutate( window.f = ( window.f || 0 ) + 1 ); S.render(); } }; await go( 150 ); }, { prefix: `/@t/${name}/`, kind, n: + n, tag: '' } );
	await c.send( 'Profiler.start' ); await p.evaluate( () => go( 400 ) ); const { profile } = await c.send( 'Profiler.stop' ); await b.close();
	const id = {}; profile.nodes.forEach( x => id[ x.id ] = x.callFrame ); const m = {};
	profile.samples.forEach( ( s, i ) => { const f = id[ s ], k = ( f.functionName || '(anon)' ) + ' ' + f.url.split( '/' ).pop(); m[ k ] = ( m[ k ] || 0 ) + profile.timeDeltas[ i ] / 400e3; } );
	( acc[ name ] ??= [] ).push( m );
}
const med = a => a.sort( ( x, y ) => x - y )[ a.length >> 1 ], names = trees.map( t => t[ 0 ] ), get = ( n, k ) => med( acc[ n ].map( m => m[ k ] || 0 ) );
const keys = [ ...new Set( names.flatMap( n => acc[ n ].flatMap( Object.keys ) ) ) ].filter( k => ! /^\((idle|program|root)/.test( k ) );
console.log( 'total', names.map( n => n + ' ' + med( acc[ n ].map( m => keys.reduce( ( a, k ) => a + ( m[ k ] || 0 ), 0 ) ) ).toFixed( 3 ) ).join( '  ' ) );
for ( const k of keys.sort( ( a, b ) => get( names[ 0 ], b ) - get( names[ 0 ], a ) ).slice( 0, 30 ) ) console.log( k.padEnd( 44 ), names.map( n => get( n, k ).toFixed( 3 ) ).join( '  ' ) );
srv.close(); process.exit( 0 );
