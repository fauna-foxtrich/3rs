// node serve.mjs <root> <port>: minimal static file server for the bench pages (no caching)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve( process.argv[ 2 ] ), port = Number( process.argv[ 3 ] );
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm' };

export const server = http.createServer( ( req, res ) => {

	const file = path.join( root, decodeURIComponent( new URL( req.url, 'http://x' ).pathname ) );
	if ( ! file.startsWith( root ) ) { res.writeHead( 403 ); res.end(); return; }
	fs.readFile( file, ( err, data ) => {

		if ( err ) { res.writeHead( 404 ); res.end( 'not found' ); return; }
		res.writeHead( 200, { 'Content-Type': types[ path.extname( file ) ] || 'application/octet-stream', 'Cache-Control': 'no-store' } );
		res.end( data );

	} );

} ).listen( port, '127.0.0.1' );
