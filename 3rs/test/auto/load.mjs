// Where the twin pays: scenes with many lights or many objects in an unchanged WebGLRenderer app: node 3rs/test/auto/load.mjs STOCK OURS [rounds] [what ...] [--noaa]
//   STOCK, OURS   folders with three.module.js ( stock's; ours, which runs without the switch, with it, and 'direct', as an app for WebGPURenderer: what there is to win )
// Whole frame: from the app's render() until WebGL has given back a pixel of it. CHROME, PUPPETEER_FROM as in run.mjs
import { createRequire } from 'node:module'; import path from 'node:path'; import http from 'node:http'; import fs from 'node:fs';
const argv = process.argv.slice( 2 ), noaa = argv.includes( '--noaa' ), [ stock, ours, rounds = 3, ...what ] = argv.filter( a => a !== '--noaa' ), PORT = Number( process.env.GATE_PORT || 8961 );
const puppeteer = createRequire( path.join( process.env.PUPPETEER_FROM || path.join( import.meta.dirname, '../../..' ), 'package.json' ) )( 'puppeteer' );
const AT = { stock, ours, t: import.meta.dirname }, TYPES = { '.js': 'text/javascript', '.html': 'text/html', '.wasm': 'application/wasm' };
const server = http.createServer( ( q, r ) => { const [ , k, ...f ] = decodeURIComponent( q.url.split( '?' )[ 0 ] ).split( '/' ), at = path.join( AT[ k ] || '/none', path.normalize( '/' + f.join( '/' ) ) ); fs.readFile( at, ( e, d ) => { r.statusCode = e ? 404 : 200; r.setHeader( 'Content-Type', TYPES[ path.extname( at ) ] || 'application/octet-stream' ); r.end( d ); } ); } ).listen( PORT, '127.0.0.1' );
const V = { stock: 'build=/stock', off: 'build=/ours', auto: 'build=/ours&auto', direct: 'build=/ours&direct' }, mid = a => a.toSorted( ( x, y ) => x - y )[ a.length >> 1 ];
const b = await puppeteer.launch( { headless: 'new', protocolTimeout: 60000, defaultViewport: { width: 1920, height: 1080 }, executablePath: process.env.CHROME || '/opt/google/chrome/chrome', args: [ '--mute-audio', '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit', ...( process.env.ARGS || '' ).split( ' ' ).filter( Boolean ) ] } );
try {

	for ( const w of what.length ? what : [ 'lights16', 'lights64', 'objects2000', 'objects10000' ] ) {

		const names = Object.keys( V ), all = Object.fromEntries( names.map( v => [ v, [] ] ) );
		for ( let round = 0; round < Number( rounds ); round ++ ) for ( let i = 0; i < names.length; i ++ ) {

			const v = names[ ( i + round ) % names.length ], p = await b.newPage(), notes = []; p.on( 'pageerror', e => notes.push( e.message ) ); p.on( 'console', m => { if ( /error|warn/.test( m.type() ) && ! /404/.test( m.text() ) ) notes.push( m.text() ); } );
			try { await p.goto( `http://127.0.0.1:${ PORT }/t/load.html?what=${ w }&${ V[ v ] }${ noaa ? '&noaa' : '' }` ); await p.waitForFunction( () => window.ready, { timeout: 30000 } ); all[ v ].push( await p.evaluate( () => window.go() ) ); } catch ( e ) { console.log( `   ${ w } ${ v }: ${ e.message.slice( 0, 200 ) }` ); }
			if ( round === 0 && notes.length ) console.log( `   ${ w } ${ v }: ${ [ ...new Set( notes ) ].slice( 0, 2 ).join( ' | ' ).slice( 0, 400 ) }` ); await p.close();

		}
		for ( const v of names ) if ( all[ v ].length ) {

			const r = all[ v ], x = all.stock[ 0 ] && Buffer.from( all.stock[ 0 ].px, 'base64' ), y = Buffer.from( r.at( - 1 ).px, 'base64' ), d = [ 0, 0, 0 ]; if ( x && y.length ) for ( let i = 0; i < x.length; i += 4 ) { const m = Math.max( Math.abs( x[ i ] - y[ i ] ), Math.abs( x[ i + 1 ] - y[ i + 1 ] ), Math.abs( x[ i + 2 ] - y[ i + 2 ] ) ); if ( m ) d[ 0 ] ++; if ( m > 16 ) d[ 1 ] ++; d[ 2 ] = Math.max( d[ 2 ], m ); }
			console.log( `${ w.padEnd( 13 ) } ${ v.padEnd( 5 ) } whole ${ mid( r.map( a => a.done ) ).toFixed( 2 ).padStart( 7 ) } ms ( ${ r.map( a => a.done.toFixed( 2 ) ).join( ', ' ) } ), JavaScript ${ mid( r.map( a => a.js ) ).toFixed( 2 ) }, first frame ${ mid( r.map( a => a.first ) ).toFixed( 0 ) }${ v === 'auto' ? `, WebGPU from ${ mid( r.map( a => a.over ) ).toFixed( 0 ) } ms on, ${ r.map( a => `${ a.byGPU } of ${ a.frames }` ).join( ', ' ) } frames` : '' }${ y.length ? `; pixels ${ d[ 0 ] }, ${ d[ 1 ] } by more than 16, at most ${ d[ 2 ] }` : '' }` );
			if ( v === 'auto' && ( r.at( - 1 ).byGPU === 0 || r.at( - 1 ).lights ) ) console.log( '   ' + JSON.stringify( [ r.at( - 1 ).lights, r.at( - 1 ).byGPU ? 0 : r.at( - 1 ).why ] ).slice( 0, 500 ) );

		}

	}

} finally { await b.close(); server.close(); }
