// What a single render() costs, stock r188 against 3rs: of nothing, of one full-screen quad, of small scenes, and in a composer's frame.
//   flock LOCK env WILD=DIR node 3rs/test/wild/quads.mjs [--pairs 2] [--profile 'empty,quad,100 meshes + 2'] [--here: this machine's Chrome, not the Mac's] [--builds stock,3rs]
//   [--short: without the composer's frames in a tight loop]
// Microseconds of the page's JavaScript a render() call; each pair two new pages, their order turned each time; kept in
// DIR/quads.json, and the table is of all pairs there. --profile: each function's share instead ( after "+": of the quads of a composer's frame alone ). GATE_PORT (8770)
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';

const argv = process.argv.slice( 2 ), opt = ( k, d ) => { const i = argv.indexOf( '--' + k ); return i < 0 ? d : argv.splice( i, 2 )[ 1 ]; };
const pairs = Number( opt( 'pairs', 2 ) ), profile = opt( 'profile' ), builds = opt( 'builds', 'stock,3rs' ).split( ',' ), only = argv.includes( '--short' ), here = argv.includes( '--here' ), PORT = Number( process.env.GATE_PORT || 8770 );
const root = path.resolve( import.meta.dirname, '../../..' ), puppeteer = createRequire( path.join( root, 'package.json' ) )( 'puppeteer' ), threes = path.join( process.env.WILD, 'threes' );
const server = http.createServer( ( req, res ) => {

	const p = new URL( req.url, 'http://x' ).pathname, file = p === '/' ? path.join( import.meta.dirname, 'quads.html' ) : path.join( threes, path.normalize( p ) );
	if ( ! fs.existsSync( file ) ) { res.writeHead( 404 ); return res.end(); }
	res.writeHead( 200, { 'Content-Type': { '.js': 'text/javascript', '.html': 'text/html', '.wasm': 'application/wasm' }[ path.extname( file ) ] || 'text/plain', 'Cache-Control': 'no-store', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' } );
	res.end( fs.readFileSync( file ) );

} ).listen( PORT, '127.0.0.1' );
const browser = here ? await puppeteer.launch( { executablePath: '/opt/google/chrome/chrome', args: [ '--no-sandbox', '--mute-audio', '--use-angle=swiftshader', '--enable-unsafe-swiftshader' ] } ) : await ( await import( './mac.mjs' ) ).chrome( puppeteer );
const f = x => x.toFixed( 1 ).padStart( 7 ), kept = path.join( process.env.WILD, `quads${ here ? '-here' : '' }${ only ? '-' + builds.join( '-' ) : '' }.json` ), all = fs.existsSync( kept ) ? JSON.parse( fs.readFileSync( kept ) ) : {};

async function visit( build, what ) {

	const page = await browser.newPage(); page.on( 'pageerror', e => console.log( build, e.message ) );
	try { await page.goto( `http://localhost:${ PORT }/?build=${ build }` ); await page.waitForFunction( 'window.ready', { timeout: 30000 } ); return await what( page ); } finally { await page.close(); }

}

function shares( { nodes, samples, timeDeltas }, renders, under ) { // microseconds a render(): each function itself, and with all it calls

	const byId = new Map( nodes.map( n => [ n.id, n ] ) ), self = new Map(), own = {}, whole = {};
	samples.forEach( ( id, i ) => self.set( id, ( self.get( id ) || 0 ) + timeDeltas[ i ] ) );
	const walk = ( n, above, on ) => {

		const c = n.callFrame; on ||= c.functionName === under; if ( ! on ) { for ( const id of n.children || [] ) walk( byId.get( id ), above, on ); return 0; }
		const k = c.url.startsWith( 'wasm' ) ? 'kernel ' + c.functionName : c.url ? c.functionName || '?' + c.lineNumber : 'browser: ' + c.functionName, t = self.get( n.id ) || 0, first = ! above.has( k ), next = first ? new Set( above ).add( k ) : above;
		let sum = t; for ( const id of n.children || [] ) sum += walk( byId.get( id ), next, on );
		own[ k ] = ( own[ k ] || 0 ) + t / renders; if ( first ) whole[ k ] = ( whole[ k ] || 0 ) + sum / renders; return sum;

	};
	walk( nodes[ 0 ], new Set(), under === null ); return { own, whole };

}

try {

	if ( profile ) for ( const k of profile.split( ',' ) ) {

		const r = {};
		for ( const b of [ ...builds, ...builds.toReversed() ] ) await visit( b, async page => {

			const c = await page.createCDPSession(), n = 4000, quads = Number( k.split( ' + ' )[ 1 ] || 0 ); await page.evaluate( k => again( k, 400 ), k );
			await c.send( 'Profiler.enable' ); await c.send( 'Profiler.setSamplingInterval', { interval: 100 } ); await c.send( 'Profiler.start' ); await page.evaluate( ( k, n ) => again( k, n ), k, n );
			( r[ b ] ||= [] ).push( shares( ( await c.send( 'Profiler.stop' ) ).profile, n * ( quads || 10 ), quads ? 'drawQuads' : null ) );

		} );
		for ( const part of [ 'whole', 'own' ] ) for ( const b of builds ) {

			const sum = {}; for ( const x of r[ b ] ) for ( const [ n, t ] of Object.entries( x[ part ] ) ) sum[ n ] = ( sum[ n ] || 0 ) + t / r[ b ].length;
			console.log( `${ k }, ${ b }, ${ part === 'own' ? 'the function itself' : 'with what it calls' }: ` + Object.entries( sum ).filter( ( [ n, t ] ) => t > 0.04 && ! /readPixels|program\)|\(idle|\(root|again|alone|composer|drawQuads/.test( n ) ).sort( ( x, y ) => y[ 1 ] - x[ 1 ] ).slice( 0, 60 ).map( ( [ n, t ] ) => `${ n } ${ t.toFixed( 2 ) }` ).join( '; ' ) );

		}

	} else {

		for ( let i = 0; i < pairs; i ++ ) for ( const b of i % 2 ? builds.toReversed() : builds ) await visit( b, async page => { ( all[ b ] ||= [] ).push( { ...await page.evaluate( () => alone() ), ...( only ? {} : await page.evaluate( () => composed() ) ), ...await page.evaluate( () => paced() ) } ); } );
		fs.writeFileSync( kept, JSON.stringify( all ) );
		const mid = a => a.toSorted( ( x, y ) => x - y )[ a.length >> 1 ];
		for ( const k of Object.keys( all[ builds[ 0 ] ].at( - 1 ) ) ) for ( const j of Array.isArray( all[ builds[ 0 ] ].at( - 1 )[ k ] ) ? [ 0, 1 ] : [ null ] ) {

			const v = builds.map( b => all[ b ].filter( r => k in r ).map( r => j === null ? r[ k ] : r[ k ][ j ] ) ); if ( v[ 0 ][ 0 ] === 0 ) continue;
			console.log( ( j === null ? k : k + ( j ? ' quads: each quad' : ' quads: the scene' ) ).padEnd( 42 ) + v.map( x => f( mid( x ) ) ).join( ' /' ) + '  ' + v.slice( 1 ).map( x => ( mid( x ) / mid( v[ 0 ] ) ).toFixed( 2 ) ).join( ' ' ) + '   pairs ' + v[ 0 ].map( ( x, i ) => v.slice( 1 ).map( y => ( y[ i ] / x ).toFixed( 2 ) ).join( ',' ) ).join( ' ' ) );

		}

	}

} finally { await browser.close(); server.closeAllConnections(); server.close(); }
