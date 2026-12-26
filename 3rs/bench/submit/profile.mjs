// Where a scene's frame goes: self time per function, ms a frame, from Chrome's CPU profiler. One tree, one scene.
//   node profile.mjs <tree> kind:n[:shadow] [--frames 300]       env: BENCH_CHROME, BENCH_PORT
import { createRequire } from 'node:module';
import path from 'node:path';
import { serve } from './server.mjs';
const [ , , tree, scene, , frames = 300 ] = process.argv, here = import.meta.dirname, port = + ( process.env.BENCH_PORT || 8561 );
const puppeteer = createRequire( path.join( path.resolve( tree ), 'package.json' ) )( 'puppeteer' );
const srv = await serve( { '/@t/': path.resolve( tree ) + '/', '/@bench/': here + '/' }, port ), [ kind, n, shadow ] = scene.split( ':' );
const browser = await puppeteer.launch( { headless: 'new', executablePath: process.env.BENCH_CHROME || ( process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/opt/google/chrome/chrome' ), args: [ '--mute-audio', '--window-size=1300,740' ], protocolTimeout: 600000 } );
try {

	const page = await browser.newPage();
	await page.goto( `http://127.0.0.1:${port}/@bench/bench.html` );
	await page.evaluate( async ( kind, n, shadow ) => {

		const T = await import( '/@t/src/Three.js' ), { build } = await import( '/@bench/scenes.js' ), s = await build( T, kind, n, { shadow } );
		let f = 0; window.go = async k => { while ( k -- ) { await new Promise( requestAnimationFrame ); if ( s.mutate ) s.mutate( f ++ ); s.renderer.render( s.scene, s.camera ); } };
		await window.go( 200 );

	}, kind, + n, shadow === 'shadow' );
	const cdp = await page.createCDPSession();
	await cdp.send( 'Profiler.enable' ); await cdp.send( 'Profiler.setSamplingInterval', { interval: 200 } ); await cdp.send( 'Profiler.start' );
	await page.evaluate( k => window.go( k ), + frames );
	const { profile } = await cdp.send( 'Profiler.stop' ), at = new Map( profile.nodes.map( n => [ n.id, n ] ) ), self = new Map();
	profile.samples.forEach( ( id, i ) => { const c = at.get( id ).callFrame, k = c.functionName + ' ' + c.url.split( '/' ).pop() + ':' + ( c.lineNumber + 1 ); self.set( k, ( self.get( k ) || 0 ) + profile.timeDeltas[ i ] / 1000 / frames ); } );
	let sum = 0;
	for ( const [ k, v ] of [ ...self ].sort( ( a, b ) => b[ 1 ] - a[ 1 ] ) ) if ( ! /^\((idle|program)\)/.test( k ) ) { sum += v; if ( v > 0.03 ) console.log( v.toFixed( 3 ), k ); }
	console.log( sum.toFixed( 3 ), 'all' );

} finally { await browser.close(); srv.close(); }
process.exit( 0 );
