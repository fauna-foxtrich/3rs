// The WebGPU counterpart of the GL-stream comparison (prototype): the same scene on two trees with the recording stub, every call that
// reaches the device compared in order with its arguments, objects named by kind and order of creation, data by hash.
//   node compare.mjs stock=/path/r187 trunk=../.. --scenes zoo:300:moved=0.3,... --frames 6
import { createRequire } from 'node:module';
import path from 'node:path';
import { serve } from '../bench-survey/server.mjs';

const args = process.argv.slice( 2 ), opt = ( k, d ) => { const i = args.indexOf( '--' + k ); return i < 0 ? d : args[ i + 1 ]; };
const trees = args.slice( 0, 2 ).map( s => s.split( '=' ) ), here = path.dirname( new URL( import.meta.url ).pathname ), port = + ( process.env.BENCH_PORT || 8865 );
const puppeteer = createRequire( path.resolve( here, '../../package.json' ) )( 'puppeteer' );
const mounts = { '/@bench/': here + '/' }; for ( const [ id, dir ] of trees ) mounts[ `/@t/${id}/` ] = path.resolve( dir ) + '/';
const srv = await serve( mounts, port );
let bad = 0;

for ( const sc of opt( 'scenes', 'same:300,same:300:moved=1,unique:300:moved=0.3,zoo:300:moved=0.3,zoo:300:moved=0.3:shadow,same:300:bundle=dynamic:moved=0.3,zoo:300:moved=0.3:held,zoo:300:moved=0.3:held:shadow,zoo:300:moved=0.3:calls,same:300:moved=0.3:calls:held:shadow' ).split( ',' ) ) {

	const [ kind, n, ...o ] = sc.split( ':' ), opts = { moved: 0 }; for ( const p of o ) { const [ k, v ] = p.split( '=' ); opts[ k ] = v === undefined ? true : isNaN( v ) ? v : + v; }
	const got = [];
	for ( const [ id ] of trees ) {

		const browser = await puppeteer.launch( { headless: 'new', args: [ '--no-sandbox', '--mute-audio', '--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader' ], executablePath: process.env.CHROME || undefined, protocolTimeout: 300000 } );
		const page = await browser.newPage(); page.on( 'pageerror', e => { bad ++; console.log( 'pageerror', id, sc, String( e.message || e ).slice( 0, 200 ) ); } );
		page.on( 'console', m => { if ( m.type() === 'error' && ! m.text().includes( '404' ) ) console.log( 'console', id, sc, m.text().slice( 0, 200 ) ); } );
		await page.goto( `http://127.0.0.1:${port}/@bench/page.html` ); await page.waitForFunction( () => window.ready );
		await page.evaluate( o => window.setup( o ), { prefix: `/@t/${id}/`, kind, n: + n, opts, device: 'record', width: 320, height: 180 } );
		got.push( await page.evaluate( f => window.stream( f ), + opt( 'frames', 6 ) ) ); await browser.close();

	}

	const [ a, b ] = got, same = a.log.length === b.log.length && a.log.every( ( l, i ) => l === b.log[ i ] );
	console.log( sc, same ? 'IDENTICAL' : 'DIFFERENT', a.log.length, 'calls; writeBuffer', a.counts.writeBuffer, 'draws', ( a.counts.drawIndexed || 0 ) + ( a.counts.draw || 0 ) );
	if ( ! same ) { bad ++; let i = 0; while ( a.log[ i ] === b.log[ i ] ) i ++; const f = a.cut.findIndex( c => c > i ); console.log( `  first at call ${i}, frame ${f}\n  ${trees[ 0 ][ 0 ]}: ${String( a.log[ i ] ).slice( 0, 300 )}\n  ${trees[ 1 ][ 0 ]}: ${String( b.log[ i ] ).slice( 0, 300 )}` ); }

}

srv.close(); process.exit( bad ? 1 : 0 );
