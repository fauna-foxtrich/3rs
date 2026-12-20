// cull's phase split (__3RS.prof: msSync / msKernel / msJS / msArrange per render) for several trees, in one browser:
//   TREES='before=/path,after=.' PORT=n node 3rs/bench/cull/prof-ab.mjs [rounds] [n] [inside]
import puppeteer from 'puppeteer';
import path from 'path';
import { fileURLToPath } from 'url';
import { serve } from './server.mjs';
const here = path.dirname( fileURLToPath( import.meta.url ) );
const tree = path.resolve( here, '../../..' );
const port = Number( process.env.PORT || 8431 );
const rounds = Number( process.argv[ 2 ] || 5 ), n = Number( process.argv[ 3 ] || 50000 ), inside = Number( process.argv[ 4 ] || 0.1 ), churn = process.argv[ 5 ] === 'churn';
const specs = ( process.env.TREES || `before=/home/giblfiz/hearth/3rs-trunk,after=${tree}` ).split( ',' ).map( s => s.split( '=' ) );
const server = await serve( { ...Object.fromEntries( specs.map( ( [ k, v ] ) => [ k, path.resolve( tree, v ) ] ) ), bench: here }, port );
const browser = await puppeteer.launch( { headless: true, executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || '/usr/bin/google-chrome', args: [ '--js-flags=--expose-gc', '--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio' ], protocolTimeout: 0 } );
try {
	const pages = {};
	for ( const [ name ] of specs ) {
		const page = pages[ name ] = await browser.newPage();
		page.on( 'pageerror', e => console.log( name, 'pageerror', e.message ) );
		await page.goto( `http://localhost:${port}/bench/page.html?tree=${name}&cfg=` + encodeURIComponent( JSON.stringify( { prof: true } ) ) );
		await page.waitForFunction( 'globalThis.ready === true', { timeout: 60000 } );
	}
	const acc = {};
	for ( let r = 0; r < rounds; r ++ ) for ( const [ name ] of specs ) {
		await pages[ name ].evaluate( () => globalThis.gc() );
		const res = await pages[ name ].evaluate( ( n, inside, churn ) => {
			const { T, S } = globalThis;
			if ( ! globalThis.renderer ) { globalThis.renderer = S.makeRenderer( T, document.getElementById( 'c' ) ); globalThis.renderer.renderBufferDirect = () => {}; }
			const sc = S.speedScene( T, { n, inside } );
			const cs = globalThis.cullStats; const keys = [ 'msDerive', 'msPre', 'msSync', 'msKernel', 'msJS', 'msArrange', 'calls' ];
			const b = Object.fromEntries( keys.map( k => [ k, cs[ k ] ] ) );
			const renderer = globalThis.renderer, render = renderer.render, spare = new T.Object3D();
			if ( churn ) renderer.render = function ( s, c ) { s.add( spare ); s.remove( spare ); render.call( this, s, c ); };
			const t = S.timePhase( renderer, sc.scene, sc.camera, 40, 80 );
			renderer.render = render;
			const c = cs.calls - b.calls;
			if ( cs.msPre === undefined ) b.msPre = cs.msPre = 0; if ( cs.msDerive === undefined ) b.msDerive = cs.msDerive = 0;
			return { median: t.median, ...Object.fromEntries( keys.slice( 0, 6 ).map( k => [ k, ( cs[ k ] - b[ k ] ) / c ] ) ) };
		}, n, inside, churn );
		( acc[ name ] = acc[ name ] || [] ).push( res );
	}
	const med = a => a.slice().sort( ( x, y ) => x - y )[ a.length >> 1 ];
	for ( const [ name ] of specs ) console.log( name.padEnd( 8 ), [ 'median', 'msDerive', 'msPre', 'msSync', 'msKernel', 'msJS', 'msArrange' ].map( k => k + ' ' + med( acc[ name ].map( x => x[ k ] ) ).toFixed( 3 ) ).join( '  ' ) );
} finally { await browser.close(); server.close(); }
