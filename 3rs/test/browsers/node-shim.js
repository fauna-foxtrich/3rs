// As much of Node as the command-line tests under 3rs/test use, in a page. A path is a path on the test server: the tree under test
// is /@t, stock three /@stock. spawn() plays the script in an iframe of its own (host.js, runNode), so it has its own three.
const parts = p => p.split( '/' ).reduce( ( l, s ) => { if ( s === '..' ) l.pop(); else if ( s !== '' && s !== '.' ) l.push( s ); return l; }, [] );
export const resolve = ( ...a ) => '/' + parts( a.reduce( ( p, s ) => s.startsWith( '/' ) ? s : p + '/' + s, '' ) ).join( '/' );
export const join = ( ...a ) => resolve( ...a.map( ( s, i ) => i === 0 ? s : './' + s ) ), dirname = p => resolve( p, '..' ), sep = '/';
export const basename = ( p, x = '' ) => { const b = parts( p ).pop() || ''; return x !== '' && b.endsWith( x ) ? b.slice( 0, - x.length ) : b; };
export const extname = p => ( basename( p ).match( /\.\w+$/ ) || [ '' ] )[ 0 ];

export const fileURLToPath = u => resolve( new URL( u ).pathname ), pathToFileURL = p => new URL( resolve( p ), location.origin );

export const existsSync = () => true, readdirSync = () => [], tmpdir = () => '/tmp', userInfo = () => ( { uid: 0, username: 'page' } ), setPriority = () => {}, getPriority = () => 0;
export const register = () => {}, createRequire = () => { throw new Error( 'no require in a page' ); };
export class Worker { unref() {} }
const none = () => { throw new Error( 'not in a page' ); };
export { none as readFileSync, none as writeFileSync, none as mkdtempSync, none as mkdirSync, none as renameSync, none as rmSync, none as cpSync, none as execFileSync, none as spawnSync, none as fork, none as createHash };

export function spawn( node, argv, { env = {} } = {} ) {

	const on = {}, stream = f => ( { on: ( type, g ) => { if ( type === 'data' ) on[ f ] = g; } } ), files = argv.filter( a => ! a.startsWith( '--expose' ) );
	const p = { stdout: stream( 'out' ), stderr: stream( 'err' ), on: ( type, g ) => { on[ type ] = g; return p; }, kill() { play.stop(); if ( on.close ) on.close( null, 'SIGKILL' ); } };
	const play = globalThis.__runNode( { file: files[ 0 ], argv: files.slice( 1 ), env, out: s => on.out && on.out( s ) } );
	play.then( r => { if ( r.error && on.err ) on.err( r.error ); on.close( r.code, null ); } );
	return p;

}

export default { resolve, join, dirname, basename, extname, sep, relative: ( a, b ) => b.startsWith( a ) ? b.slice( a.length + 1 ) : b, existsSync, readdirSync, tmpdir, userInfo, setPriority, getPriority,
	readFileSync: none, writeFileSync: none, mkdtempSync: none, mkdirSync: none, renameSync: none, rmSync: none };
