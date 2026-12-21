// Static server for the whole-frame bench. Mounts:
//   /@stock/  pristine three r187        /@trunk/  3rs trunk        /@bench/  this directory
// Module files under a mount's examples/jsm get their bare 'three' / 'three/addons/' imports rewritten to that
// mount's own src/, so one document can hold two independent module graphs (stock and trunk) with addons.
// COOP/COEP set so performance.now() has 5 us resolution.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html', '.json': 'application/json', '.wasm': 'application/wasm', '.glb': 'model/gltf-binary', '.bin': 'application/octet-stream', '.png': 'image/png', '.jpg': 'image/jpeg', '.hdr': 'application/octet-stream' };

export function serve( mounts, port ) {

	const srv = http.createServer( ( req, res ) => {

		const url = decodeURIComponent( req.url.split( '?' )[ 0 ] );
		const m = Object.keys( mounts ).find( p => url.startsWith( p ) );
		res.setHeader( 'Cross-Origin-Opener-Policy', 'same-origin' );
		res.setHeader( 'Cross-Origin-Embedder-Policy', 'require-corp' );
		res.setHeader( 'Cross-Origin-Resource-Policy', 'same-origin' );
		res.setHeader( 'Cache-Control', 'no-store' );
		if ( ! m ) { res.statusCode = 404; return res.end(); }
		const file = path.join( mounts[ m ], url.slice( m.length ) );
		fs.readFile( file, ( err, data ) => {

			if ( err ) { res.statusCode = 404; return res.end(); }
			const ext = path.extname( file );
			res.setHeader( 'Content-Type', TYPES[ ext ] || 'application/octet-stream' );
			if ( ext === '.js' && url.includes( '/examples/jsm/' ) ) {

				data = data.toString()
					.replace( /from\s*(['"])three\1/g, `from '${m}src/Three.js'` )
					.replace( /from\s*(['"])three\/addons\//g, `from $1${m}examples/jsm/` );

			}

			res.end( data );

		} );

	} );
	return new Promise( r => srv.listen( port, '127.0.0.1', () => r( srv ) ) );

}
