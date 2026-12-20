// Is a slab-backed Mesh in V8's fast-properties mode, and does worldOf deopt? (--allow-natives-syntax, --trace-deopt)
//   PORT=8458 node 3rs/bench/shadow/probe-ic.mjs
import puppeteer from 'puppeteer';
import path from 'path';
import { fileURLToPath } from 'url';
import { serve } from './server.mjs';
const here = path.dirname( fileURLToPath( import.meta.url ) );
const tree = path.resolve( here, '../../..' );
const port = Number( process.env.PORT || 8458 );
const server = await serve( { stock: tree, seam: tree, bench: here }, port );
const browser = await puppeteer.launch( { headless: true, dumpio: !! process.env.DUMPIO, args: [ '--js-flags=--allow-natives-syntax' + ( process.env.DEOPT ? ' --trace-deopt' : '' ) ], protocolTimeout: 0 } );
try {
	const page = await browser.newPage();
	page.on( 'console', m => console.log( 'page:', m.text() ) );
	await page.goto( `http://localhost:${port}/bench/page.html` );
	for ( const v of [ 'stock', 'seam' ] ) {
		await page.evaluate( `( async ( v ) => {
			globalThis.__3RS = { off: v === 'stock' ? true : [ 'cull', 'shadow', 'mv', 'anim', 'mixer', 'skeleton', 'skinning', 'geom', 'raycast', 'batched' ] };
			const T = await import( '/' + v + '/src/Three.js' );
			const scene = new T.Scene(), g = new T.BoxGeometry(), m = new T.MeshBasicMaterial();
			const ms = []; for ( let i = 0; i < 2000; i ++ ) { const x = new T.Mesh( g, m ); x.castShadow = true; scene.add( x ); ms.push( x ); }
			scene.updateMatrixWorld();
			const o = ms[ 7 ];
			const own = Reflect.ownKeys( o );
			console.log( v, 'fast properties:', %HasFastProperties( o ), 'own keys:', own.length, 'symbols:', own.filter( k => typeof k === 'symbol' ).length );
			const f = new T.Frustum(); let n = 0;
			for ( let r = 0; r < 200; r ++ ) for ( const x of ms ) { if ( x.intersectsFrustum( f ) ) n ++; x.modelViewMatrix.multiplyMatrices( x.matrixWorld, x.matrixWorld ); }
			console.log( v, 'after the loop: fast properties:', %HasFastProperties( o ), n );
		} )( '${v}' )` );
	}
} finally { await browser.close(); server.close(); }
