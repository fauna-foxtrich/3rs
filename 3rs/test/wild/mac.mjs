// The same sessions on a Mac's GPU, timed: stock r188 against 3rs.
//   flock LOCK env WILD=DIR node 3rs/test/wild/mac.mjs APP [--order stock,3rs] [--host mac]
//   ... APP --profile: a CPU profile of each instead ( apart from the timing: it disturbs ), DIR/APP/profile-BUILD.json
//   ... APP --sum [--order r10,r11]: what all runs so far come to ( DIR/APP/times.json )
//   ... APP --sum --frames 125-415: of those frames only ( the last not included ); the split below by the profile's shares is still of the whole session
// Chrome runs there without a window, muted, with a profile that lasts one run; everything it asks for comes back here through ssh, where the server of
// run.mjs answers it or refuses it: nothing of the apps is copied. The clock of the page is that of run.mjs, so both builds do the same work in the same
// frame. --host here: this machine is the Mac ( timing.mjs --there ). GATE_PORT (8770)
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { APPS } from './apps.mjs';
import { session, CHROME } from './run.mjs';

const { TraceMap, originalPositionFor } = createRequire( path.join( import.meta.dirname, '../../../package.json' ) )( '@jridgewell/trace-mapping' );
const argv = process.argv.slice( 2 ), opt = ( k, d ) => { const i = argv.indexOf( '--' + k ); return i < 0 ? d : argv.splice( i, 2 )[ 1 ]; };
const order = opt( 'order', 'stock,3rs' ).split( ',' ), HOST = opt( 'host', 'mac' ), PORT = Number( process.env.GATE_PORT || 8770 ), CDP = PORT + 1000;
export const on = cmd => spawnSync( ...( HOST === 'here' ? [ 'sh', [ '-c', cmd ] ] : [ 'ssh', [ HOST, cmd ] ] ), { encoding: 'utf8' } ).stdout.trim();

export async function chrome( puppeteer ) { // Chrome there, its debugging port here

	const flags = [ ...CHROME, '--headless=new', '--remote-debugging-port=' + CDP, '--remote-allow-origins=*', '--use-mock-keychain', '--password-store=basic', '--hide-scrollbars', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--window-size=1600,1000' ];
	let said = '', dir, pid;
	// only the process started here: its number, and only while its command line still names the folder made for it. People have a Chrome of their own open there
	const mine = `case "$(ps -ww -o command= -p ${ '$P' })" in *"$D"*)`, end = () => on( `P=${ pid } D=${ dir }; ${ mine } kill $P;; esac; for i in 1 2 3 4 5 6 7 8 9 10; do kill -0 $P 2>/dev/null || break; sleep 0.5; done; ${ mine } kill -9 $P;; esac; case "$D" in */3rs.noindex/wild/profile-??????) rm -rf "$D";; esac` );
	const known = () => { [ , dir, pid ] = /DIR (\S+) PID (\d+)/.exec( said ) || []; return pid !== undefined; }, stop = () => { if ( known() ) end(); process.exit( 1 ); };
	process.once( 'SIGTERM', stop ); // told to stop: no Chrome stays behind there
	const ssh = spawn( ...( cmd => HOST === 'here' ? [ 'sh', [ '-c', cmd ] ] : [ 'ssh', [ '-L', `${ CDP }:127.0.0.1:${ CDP }`, '-R', `${ PORT }:127.0.0.1:${ PORT }`, HOST, cmd ] ] )( `mkdir -p ~/3rs.noindex/wild && P=$(mktemp -d ~/3rs.noindex/wild/profile-XXXXXX) && echo "DIR $P PID $$" && exec "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --user-data-dir=$P ${ flags.map( f => `'${ f }'` ).join( ' ' ) } about:blank 2>&1` ) );
	ssh.stdout.on( 'data', d => { said += d; } ); ssh.stderr.on( 'data', d => { said += d; } );
	for ( let i = 0; ! /DevTools listening/.test( said ); i ++ ) { if ( i > 300 ) { if ( known() ) end(); throw new Error( 'no Chrome: ' + said ); } await new Promise( r => setTimeout( r, 100 ) ); }
	known();
	const browser = await puppeteer.connect( { browserURL: 'http://127.0.0.1:' + CDP, protocolTimeout: 0, defaultViewport: null } );
	browser.close = async () => { await browser.disconnect(); end(); ssh.kill(); process.off( 'SIGTERM', stop ); };
	return browser;

}

// ---- whose code a sample is in, by the source maps of the build
function whose( dir, build ) {

	const maps = new Map(), known = new Map();
	return ( { url, lineNumber, columnNumber, functionName } ) => { // [ three | lib | app | null: the browser's or the test's own, name ]

		const key = url + ':' + lineNumber + ':' + columnNumber + functionName; if ( known.has( key ) ) return known.get( key );
		let r = [ null, functionName ];
		if ( url.startsWith( 'wasm:' ) ) r = [ 'three', 'kernel ' + functionName ];
		else if ( url.startsWith( 'http' ) && lineNumber >= 0 ) {

			const file = path.join( dir, 'out', build, new URL( url ).pathname );
			if ( ! maps.has( file ) ) maps.set( file, fs.existsSync( file + '.map' ) ? new TraceMap( fs.readFileSync( file + '.map', 'utf8' ) ) : null );
			const map = maps.get( file ), at = map && originalPositionFor( map, { line: lineNumber + 1, column: columnNumber } );
			if ( ! at || ! at.source ) r = [ 'app', functionName + ' ' + path.basename( file ) ];
			else {

				const text = ( map.sourcesContent && map.sourcesContent[ map.sources.indexOf( at.source ) ] || '' ).split( '\n' )[ at.line - 1 ] || '';
				const name = /function\s*\*?\s*(\w+)/.exec( text )?.[ 1 ] || /^\s*(?:async |get |set |static )*(\w+)\s*\(/.exec( text )?.[ 1 ] || /(\w+)\s*[=:]\s*(?:function|\()/.exec( text )?.[ 1 ] || functionName || '?';
				r = [ /node_modules\/three\//.test( at.source ) ? 'three' : /node_modules\//.test( at.source ) ? 'lib' : 'app', `${ name } ${ at.source.replace( /^.*node_modules\//, '' ).replace( /^.*\/src\//, '' ) }:${ at.line }` ];

			}

		}
		known.set( key, r ); return r;

	};

}

const GL = /^(draw|uniform|tex|bind|buffer|use|enable|disable|vertex|active|clear|blend|depth|stencil|cull|color|viewport|scissor|get[A-Z]|copy|framebuffer|renderbuffer|read|blit|invalid|pixel|generate|front|poly|shader|compile|link|create|delete|attach|fence|client|sampl)/; // the browser's own functions under renderer.render()

function split( profiles, of ) { // microseconds by part, and by function within a part

	const all = { parts: { render: 0, gl: 0, three: 0, lib: 0, app: 0 }, functions: {}, gc: 0 };
	for ( const profile of [ profiles ].flat() ) add( profile, of, all );
	return all;

}

function add( { nodes, samples, timeDeltas }, of, all ) {

	const byId = new Map( nodes.map( n => [ n.id, n ] ) ), self = new Map();
	samples.forEach( ( id, i ) => self.set( id, ( self.get( id ) || 0 ) + timeDeltas[ i ] ) );
	const { parts, functions } = all;
	const walk = ( node, inside, part, name ) => {

		const f = node.callFrame, [ who, called ] = of( f ), t = self.get( node.id );
		if ( f.functionName === '(garbage collector)' ) all.gc += t || 0;
		if ( f.functionName === 'guard' ) inside = true; else if ( f.functionName === 'wildRender' ) part = 'render'; else if ( who !== null ) { if ( part !== 'render' ) part = who; name = called; }
		if ( inside && t ) { const gl = part === 'render' && f.url === '' && GL.test( f.functionName ); parts[ gl ? 'gl' : part ] += t; const k = part + ' ' + ( gl ? 'gl.' + f.functionName : name ); functions[ k ] = ( functions[ k ] || 0 ) + t; }
		for ( const c of node.children || [] ) walk( byId.get( c ), inside, part, name );

	};
	walk( nodes[ 0 ], false, 'app', 'timers' );

}

if ( process.argv[ 1 ] === import.meta.filename ) {

	const [ from, to ] = ( opt( 'frames', '0-1e9' ) ).split( '-' ).map( Number ), sum = argv.includes( '--sum' ), profile = argv.includes( '--profile' ), name = argv[ 0 ], app = APPS[ name ], dir = path.join( process.env.WILD, name );
	const file = path.join( dir, 'times.json' ), runs = fs.existsSync( file ) ? JSON.parse( fs.readFileSync( file ) ) : [], file3 = v => path.join( dir, `profile-${ v }.json` );
	if ( ! sum && on( 'osascript -e "output muted of (get volume settings)"' ) !== 'true' ) console.log( 'the Mac is not muted (this Chrome is)' );
	for ( const v of sum ? [] : order ) {

		for ( let i = 0; i < 12 && Number( on( "ps -Ao %cpu,command | awk '/mdworker|\\/mds|mds_stores/{m+=$1} END{print int(m)}'" ) ) > 20; i ++ ) await new Promise( r => setTimeout( r, 5000 ) ); // Spotlight at work
		const seen = [], t = Date.now(), r = await session( name, app, v, null, chrome, true, profile ? async page => {

			const c = await page.createCDPSession(); await c.send( 'Profiler.enable' ); await c.send( 'Profiler.setSamplingInterval', { interval: 200 } ); await c.send( 'Profiler.start' );
			return async () => { seen.push( ( await c.send( 'Profiler.stop' ) ).profile ); fs.writeFileSync( file3( v ), JSON.stringify( seen ) ); }; // one of each page: an app may load itself anew

		} : null ), few = a => a.map( x => + x.toFixed( 3 ) );
		console.log( `${ name } ${ v }${ profile ? ' profiled' : '' }: ${ r.js.length } frames, ${ ( ( Date.now() - t ) / 1000 ).toFixed( 0 ) } s, load ${ on( 'sysctl -n vm.loadavg' ) }${ r.notes.filter( n => /BROKE|pageerror/.test( n ) ).map( n => '\n   ' + n ).join( '' ) }` );
		if ( r.refused.length ) console.log( '   refused: ' + r.refused.join( ', ' ).slice( 0, 300 ) );
		if ( profile ) continue;
		runs.push( { v, js: few( r.js ), done: few( r.done ), render: few( r.render ), calls: r.calls, objects: r.objects } ); fs.writeFileSync( file, JSON.stringify( runs ) );

	}
	if ( ! sum ) process.exit();
	const [ A, B ] = order; // the two it compares

	const n = Math.min( ...runs.map( r => r.js.length ) ), sort = a => a.slice().sort( ( x, y ) => x - y ), at = ( a, q ) => a[ Math.floor( ( a.length - 1 ) * q ) ], mean = x => x.reduce( ( s, y ) => s + y, 0 ) / x.length, f = x => x.toFixed( 3 );
	const drawn = runs[ 0 ].calls.map( ( c, i ) => c > 0 ? i : - 1 ).filter( i => i >= from && i < Math.min( n, to ) ); // a frame that draws nothing is no frame ( an app that draws when something changed )
	const each = ( v, k ) => { const rs = runs.filter( r => r.v === v ); return drawn.map( i => mean( rs.map( r => r[ k ][ i ] ) ) ); }; // of each frame the mean of its runs
	console.log( `${ name }: ${ drawn.length } frames that draw, of ${ n }; ${ mean( drawn.map( i => runs[ 0 ].calls[ i ] ) ).toFixed( 0 ) } draw calls and ${ mean( runs[ 0 ].objects.filter( x => x > 0 ) ).toFixed( 0 ) } objects each; runs ${ runs.map( r => r.v ).join( ', ' ) }` );
	for ( const k of [ 'js', 'render', 'done' ] ) {

		const a = each( A, k ), b = each( B, k );
		console.log( `   ${ { js: 'page JavaScript', render: 'of it in render()', done: 'until the GPU is done' }[ k ] } ms, ${ A } / ${ B }: mean ${ f( mean( a ) ) } / ${ f( mean( b ) ) } (${ ( mean( b ) / mean( a ) ).toFixed( 2 ) }), median ${ f( at( sort( a ), 0.5 ) ) } / ${ f( at( sort( b ), 0.5 ) ) }, 95% ${ f( at( sort( a ), 0.95 ) ) } / ${ f( at( sort( b ), 0.95 ) ) }; each run ${ runs.map( r => f( mean( drawn.map( i => r[ k ][ i ] ) ) ) ).join( ', ' ) }` );

	}
	const parts = {};
	for ( const v of [ A, B ] ) {

		if ( ! fs.existsSync( file3( v ) ) ) continue;
		const s = parts[ v ] = split( JSON.parse( fs.readFileSync( file3( v ) ) ), whose( dir, v ) ), render = mean( each( v, 'render' ) ), rest = mean( each( v, 'js' ) ) - render, gl = render * s.parts.gl / ( s.parts.gl + s.parts.render ), out = s.parts.three + s.parts.lib + s.parts.app;
		console.log( `   ${ v }: render ${ f( render ) } ( WebGL itself ${ f( gl ) }, three ${ f( render - gl ) } ), rest of three ${ f( rest * s.parts.three / out ) }, app ${ f( rest * s.parts.app / out ) }, other libraries ${ f( rest * s.parts.lib / out ) } ms a frame   ( profile, ms in all: ${ Object.entries( s.parts ).map( ( [ k, t ] ) => k + ' ' + ( t / 1000 ).toFixed( 0 ) ).join( ', ' ) }, gc ${ ( s.gc / 1000 ).toFixed( 0 ) } )` );

	}
	if ( parts[ A ] && parts[ B ] ) for ( const part of [ 'render ', 'three ' ] ) for ( const v of [ A, B ] ) console.log( `   ${ v } ${ part }( ms of the session, itself ): ` + Object.entries( parts[ v ].functions ).filter( ( [ k ] ) => k.startsWith( part ) ).sort( ( a, b ) => b[ 1 ] - a[ 1 ] ).slice( 0, 14 ).map( ( [ k, t ] ) => k.slice( part.length ).replace( 'three/build/', '' ) + ' ' + ( t / 1000 ).toFixed( 0 ) ).join( '; ' ) );

}
