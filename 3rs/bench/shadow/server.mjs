// static server for the cull differential / speed pages: /<tree>/... maps to a three checkout
import http from 'http';
import path from 'path';
import { createReadStream, existsSync, statSync } from 'fs';

const types = { '.html': 'text/html', '.js': 'application/javascript', '.mjs': 'application/javascript', '.json': 'application/json' };

export function serve( trees, port ) {

	const server = http.createServer( ( req, res ) => {

		const pathname = decodeURIComponent( req.url.split( '?' )[ 0 ] );
		const m = /^\/([^/]+)\/(.*)$/.exec( pathname );
		const root = m && trees[ m[ 1 ] ];
		if ( ! root ) { res.writeHead( 404 ); res.end(); return; }
		const file = path.join( root, m[ 2 ] );
		if ( ! file.startsWith( root ) || ! existsSync( file ) || ! statSync( file ).isFile() ) { res.writeHead( 404 ); res.end(); return; }
		res.writeHead( 200, { 'Content-Type': types[ path.extname( file ) ] || 'application/octet-stream', 'Cache-Control': 'no-store', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' } ); // cross-origin isolated: performance.now() ticks at 5 us
		createReadStream( file ).pipe( res );

	} );

	return new Promise( r => server.listen( port, () => r( server ) ) );

}
