// Whole frames ( queue done to queue done ) under many lights: stock, ours without the organ "lights", ours with it, in turns; then pixels against stock.
//   node 3rs/bench-lights/run.mjs --stock DIR --tree DIR [--counts 16,64] [--kinds lights,room,mid,wide,free,mixed] [--ways stock,off,on,auto] [--rounds 3] [--ms 1500] [--still] [--parts] [--gpu] [--profile] [--pace MS] [--linux]
import { createRequire } from 'node:module'; import path from 'node:path'; import { serve } from '../bench-survey/server.mjs';
const args = process.argv.slice( 2 ), opt = ( k, d ) => { const i = args.indexOf( '--' + k ); return i < 0 ? d : args[ i + 1 ]; }, here = import.meta.dirname;
const puppeteer = createRequire( path.join( process.env.PUPPETEER_FROM || path.resolve( here, '../..' ), 'package.json' ) )( 'puppeteer' ), port = + ( process.env.BENCH_PORT || 8898 );
const srv = await serve( { '/@here/': here + '/', '/@stock/': path.resolve( opt( 'stock' ) ) + '/', '/@new/': path.resolve( opt( 'tree', path.resolve( here, '../..' ) ) ) + '/' }, port );
const ways = opt( 'ways', 'stock,off,on' ).split( ',' ), rounds = + opt( 'rounds', 3 ), mid = v => v.sort( ( a, b ) => a - b )[ v.length >> 1 ], f2 = v => v === undefined ? '-' : v.toFixed( 2 );
for ( const kind of opt( 'kinds', 'lights' ).split( ',' ) ) for ( const l of opt( 'counts', '16,64,256' ).split( ',' ) ) {

	const all = {}, px = {}, profiles = {}; let errs = '';
	for ( let r = 0; r < rounds; r ++ ) for ( const way of ways ) {

		const b = await puppeteer.launch( { headless: 'new', protocolTimeout: 90000, defaultViewport: { width: 1920, height: 1080 }, executablePath: process.env.CHROME, args: [ '--mute-audio', '--no-sandbox', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit', ...( args.includes( '--linux' ) ? [ '--use-angle=vulkan', '--enable-features=Vulkan' ] : [] ) ] } );
		try {

			const p = await b.newPage(); await p.goto( `http://127.0.0.1:${port}/@here/page.html?tree=/@${way === 'stock' ? 'stock' : 'new'}/&l=${l}&way=${way}&kind=${kind}${args.includes( '--still' ) ? '&still' : ''}${args.includes( '--parts' ) ? '&parts' : ''}${args.includes( '--gpu' ) ? '&gpu' : ''}&pace=${opt( 'pace', 0 )}` );
			await p.waitForFunction( () => window.ready, { timeout: 60000 } ); const x = await p.evaluate( ( ms, px ) => window.go( ms, px ), + opt( 'ms', 1500 ), r === 0 );
			if ( args.includes( '--profile' ) && r === rounds - 1 ) { // self time by function, ms a frame

				const c = await p.createCDPSession(); await c.send( 'Profiler.enable' ); await c.send( 'Profiler.setSamplingInterval', { interval: 100 } ); await c.send( 'Profiler.start' );
				const y = await p.evaluate( ms => window.go( ms, false ), + opt( 'ms', 1500 ) ), { profile: P } = await c.send( 'Profiler.stop' ), self = {}, names = new Map( P.nodes.map( n => [ n.id, `${n.callFrame.functionName || '?'} ${path.basename( n.callFrame.url )}:${n.callFrame.lineNumber + 1}` ] ) );
				P.samples.forEach( ( id, i ) => { const k = names.get( id ); self[ k ] = ( self[ k ] ?? 0 ) + P.timeDeltas[ i ] / 1000 / ( y.n + 10 ); } );
				profiles[ way ] = `${y.n} frames, js ${f2( y.js )}: ` + Object.entries( self ).filter( ( [ k ] ) => ! /^\((idle|program)/.test( k ) ).sort( ( a, b ) => b[ 1 ] - a[ 1 ] ).slice( 0, 26 ).map( ( [ k, v ] ) => `${k} ${v.toFixed( 3 )}` ).join( ', ' );

			}
			if ( x.errs.length ) errs += ` ${way}: ${x.errs[ 0 ]}`; if ( x.px ) px[ way ] = Buffer.from( x.px, 'base64' ); if ( x.frame !== undefined ) ( all[ way ] ??= [] ).push( x );

		} catch ( e ) { errs += ` ${way}: ${String( e.message ).slice( 0, 100 )}`; } finally { await b.close(); }

	}

	const line = ways.map( w => all[ w ] ? `${w} ${f2( mid( all[ w ].map( x => x.frame ) ) )} (${f2( Math.min( ...all[ w ].map( x => x.frame ) ) )}-${f2( Math.max( ...all[ w ].map( x => x.frame ) ) )}) js ${f2( mid( all[ w ].map( x => x.js ) ) )}${args.includes( '--gpu' ) ? ` gpu ${f2( mid( all[ w ].map( x => x.gpu ) ) )}` : ''} first ${f2( mid( all[ w ].map( x => x.first ) ) )}` : w + ' -' ).join( ' | ' );
	let diff = ''; if ( px.stock && px.on ) { let n = 0, max = 0, big = 0, sum = 0; for ( let i = 0; i < px.on.length; i += 4 ) { let d = 0; for ( let j = 0; j < 3; j ++ ) { d = Math.max( d, Math.abs( px.on[ i + j ] - px.stock[ i + j ] ) ); sum += px.stock[ i + j ]; } if ( d ) n ++; if ( d > 1 ) big ++; max = Math.max( max, d ); } diff = `pixels ${n} differ by <= ${max} (${big} by more than 1), mean ${( sum / px.on.length * 4 / 3 ).toFixed( 0 )}`; }
	const s = all.on?.[ 0 ].stats; console.log( kind.padEnd( 6 ), args.includes( '--still' ) ? 'still' : 'moving', String( l ).padStart( 5 ), '|', line, '|', diff, s ? `everywhere ${s.everywhere} listed ${s.listed}` : '', errs );
	for ( const w in profiles ) console.log( '   profile', w.padEnd( 6 ), profiles[ w ] );
	if ( args.includes( '--parts' ) ) for ( const w of ways ) if ( all[ w ] ) console.log( '  ', w.padEnd( 6 ), Object.keys( all[ w ][ 0 ].parts ).map( k => `${k} ${mid( all[ w ].map( x => x.parts[ k ] ?? 0 ) ).toFixed( 2 )}` ).join( ', ' ) );

}
srv.close();
