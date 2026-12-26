// The only way out of the build containers: a CONNECT proxy that lets through the hosts named here, at no more than RATE bit/s
// over all connections together, and says what it refused.   node proxy.mjs ADDRESS PORT
import http from 'node:http';
import net from 'node:net';

const HOSTS = new Set( [ 'registry.npmjs.org', 'registry.yarnpkg.com', 'github.com', 'codeload.github.com', 'raw.githubusercontent.com', 'cdnjs.cloudflare.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com',
	'cdn.tailwindcss.com', 'storage.googleapis.com' ] );
const RATE = 9e6 / 8, [ address = '127.0.0.1', port = '8779' ] = process.argv.slice( 2 ); // bytes a second
let free = Date.now(), total = 0;

const server = http.createServer( ( req, res ) => { console.log( 'refused', req.method, req.url ); res.writeHead( 403 ); res.end(); } );
server.on( 'connect', ( req, client ) => {

	const [ host, p ] = req.url.split( ':' );
	client.on( 'error', () => {} );
	if ( ! HOSTS.has( host ) || p !== '443' ) { console.log( 'refused', req.url ); client.end( 'HTTP/1.1 403 Forbidden\r\n\r\n' ); return; }
	const far = net.connect( 443, host, () => client.write( 'HTTP/1.1 200 OK\r\n\r\n' ) );
	far.on( 'data', d => { // each block books its time on the one shared line; the socket rests until then

		total += d.length;
		free = Math.max( free, Date.now() ) + d.length / RATE * 1000;
		client.write( d );
		far.pause();
		setTimeout( () => far.resume(), free - Date.now() );

	} );
	client.on( 'data', d => far.write( d ) );
	for ( const [ a, b ] of [ [ far, client ], [ client, far ] ] ) { a.on( 'end', () => b.end() ); a.on( 'error', () => b.destroy() ); a.on( 'close', () => b.destroy() ); }

} );
server.listen( Number( port ), address, () => console.log( `proxy ${ address }:${ port }` ) );
process.on( 'SIGTERM', () => { console.log( `let through ${ ( total / 1e6 ).toFixed( 1 ) } MB` ); process.exit(); } );
