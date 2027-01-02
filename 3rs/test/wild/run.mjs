// Plays the apps fetch.mjs built, as shipped, on stock r188 and on 3rs, and compares the last two: every WebGL call of every frame, console and
// errors, what the app says of itself, pictures at the same moments.
//   WILD=DIR node 3rs/test/wild/run.mjs APP... [--variants own,stock,stock2,3rs ( or r10, r11 ... )] [--keep A-B: write the calls of those frames] [--headful] [--short 300: ends each session after so many frames]
// The page gets a browser profile of its own that lasts one run, and nothing but this server: Chrome sends every request here, as to a proxy, whatever
// its address; what is not the app's (or a file of another host fetched before) is refused and listed. stock2: a second run of stock, which must agree with the first.
// GATE_PORT (8770)
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { APPS, ours } from './apps.mjs';

const W = path.resolve( process.env.WILD ), here = import.meta.dirname, root = path.resolve( here, '../../..' ), need = createRequire( path.join( root, 'package.json' ) );
const puppeteer = need( 'puppeteer' ), { PNG } = need( 'pngjs' );
const argv = process.argv.slice( 2 ), opt = ( k, d ) => { const i = argv.indexOf( '--' + k ); return i < 0 ? d : argv.splice( i, 2 )[ 1 ]; };
const variants = opt( 'variants', 'own,stock,stock2,3rs' ).split( ',' ), keep = opt( 'keep' ), SHORT = Number( opt( 'short', Infinity ) ), PORT = Number( process.env.GATE_PORT || 8770 ), ORIGIN = `http://localhost:${ PORT }`;
const TYPES = { html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', json: 'application/json', wasm: 'application/wasm', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav', woff2: 'font/woff2' };
const OURS = [ 'seam', 'cull', 'render', 'submit', 'shadow', 'mv', 'anim', 'batched', 'raycast', 'pick', 'geom', 'data', 'solids', 'shape', 'parse' ];

const MODELS = path.join( import.meta.dirname, '../../../examples/models/gltf' ); // three's own examples' models, for a viewer

export function serve( app, dir, build, { port = PORT, origin = ORIGIN, isolate = false } = {} ) { // the app's files under origin, and the few it takes from elsewhere

	const CHROMES = /google\.com|googleapis\.com|gstatic\.com|update\.googleapis/, refused = { set: new Set(), add( l ) { if ( ! CHROMES.test( l ) ) this.set.add( l ); }, [ Symbol.iterator ]() { return this.set[ Symbol.iterator ](); } }, missing = new Set(), out = path.join( dir, 'out', build );
	const hosts = Object.entries( app.hosts || {} ), here = p => p.startsWith( 'three/' ) ? path.join( W, 'threes', build === 'own' ? 'stock' : build, p.slice( 6 ) ) : p.startsWith( 'models/' ) ? path.join( MODELS, p.slice( 7 ) ) : path.join( dir, p );
	const file = url => {

		if ( url.startsWith( origin ) ) url = url.slice( origin.length );
		if ( ! url.startsWith( '/' ) || url.includes( '..' ) ) return null;
		const rest = decodeURIComponent( url.split( '?' )[ 0 ] ), m = /^\/__(\d+)\/(.*)$/.exec( rest );
		if ( m && hosts[ m[ 1 ] ][ 1 ] === 'three@' ) return here( 'three/' + m[ 2 ].slice( m[ 2 ].indexOf( '/' ) + 1 ) ); // the rest of a version number first
		return m ? path.join( here( hosts[ m[ 1 ] ][ 1 ] ), m[ 2 ] ) : path.join( out, rest );

	};
	const server = http.createServer( ( req, res ) => {

		let p = file( req.url );
		if ( p === null ) { refused.add( req.method + ' ' + req.url ); res.writeHead( 403 ); return res.end(); }
		if ( fs.existsSync( p ) && fs.statSync( p ).isDirectory() ) p = path.join( p, 'index.html' );
		if ( ! fs.existsSync( p ) ) { missing.add( req.url ); res.writeHead( 404 ); return res.end(); }
		let body = fs.readFileSync( p );
		if ( app.workers && app.workers.test( path.basename( p ) ) ) body = SEED + body;
if ( hosts.length && /\.(html|m?js|css)$/.test( p ) ) { body = String( body ); hosts.forEach( ( [ from ], i ) => { body = body.replaceAll( from, `/__${ i }/` ); } ); } // what the app takes from other hosts lies here too
		res.writeHead( 200, { 'Content-Type': TYPES[ path.extname( p ).slice( 1 ) ] || 'application/octet-stream', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*', ...( isolate ? { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' } : {} ) } ); // isolated: a clock of 5 microseconds
		res.end( body );

	} );
	server.on( 'connect', ( req, s ) => { refused.add( 'CONNECT ' + req.url ); s.on( 'error', () => {} ); s.end( 'HTTP/1.1 403 Forbidden\r\n\r\n' ); } );
	server.on( 'upgrade', ( req, s ) => { refused.add( 'WS ' + req.url ); s.destroy(); } );
	return new Promise( r => server.listen( port, '127.0.0.1', () => r( { server, refused, missing } ) ) );

}

const SEED = '( () => { let s = 777; Math.random = () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul( s ^ s >>> 15, 1 | s ); t = t + Math.imul( t ^ t >>> 7, 61 | t ) ^ t; return ( ( t ^ t >>> 14 ) >>> 0 ) / 4294967296; }; } )();\n';
export const CHROME = [ '--proxy-server=http://127.0.0.1:' + PORT, '--proxy-bypass-list=<-loopback>', '--mute-audio', '--no-first-run', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--autoplay-policy=no-user-gesture-required' ];

// each frame from the browser's own requestAnimationFrame, and of each: js, the page's JavaScript ( the app's callbacks and timers ); render, the part of it
// inside renderer.render(); done, from its start until the GPU has finished it ( a pixel read back: the display's own rate, which Chrome keeps to without a
// window too, does not enter ). three tells its developer tools of each renderer and scene made: so they are found without a change to app or three
const TIMED = `;Object.defineProperty( globalThis, 'crossOriginIsolated', { value: false } ); // the finer clock is all that is wanted of it: a library must not take its threads for that
( () => { const E = ECO, raf = __WILD.raf, idle = E.idle, get = HTMLCanvasElement.prototype.getContext, seen = new Set(), px = new Uint8Array( 4 ); E.js = []; E.done = []; E.render = []; E.calls = []; E.objects = [];
	let depth = 0, inside = 0, calls = 0; const scenes = new Set(), devtools = globalThis.__THREE_DEVTOOLS__ = new EventTarget();
	devtools.addEventListener( 'observe', ( { detail: o } ) => { if ( o.isScene ) return; if ( ! o.isWebGLRenderer ) return; const render = o.render;
		o.render = function wildRender( scene, camera ) { if ( depth ++ === 0 ) scenes.add( scene ); const t = depth === 1 ? E.realNow() : 0; try { return render.call( this, scene, camera ); } finally { if ( -- depth === 0 ) inside += E.realNow() - t; } }; } );
	for ( const k of [ 'drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'drawRangeElements' ] ) { const f = WebGL2RenderingContext.prototype[ k ]; WebGL2RenderingContext.prototype[ k ] = function ( a, b, c, d, e, g ) { calls ++; f.call( this, a, b, c, d, e, g ); }; }
	HTMLCanvasElement.prototype.getContext = function ( ...a ) { const c = get.apply( this, a ); if ( c instanceof WebGL2RenderingContext ) seen.add( c ); return c; };
	const finish = c => { if ( c.isContextLost() ) return; const b = c.getParameter( c.READ_FRAMEBUFFER_BINDING ); c.bindFramebuffer( c.READ_FRAMEBUFFER, null ); c.readPixels( 0, 0, 1, 1, c.RGBA, c.UNSIGNED_BYTE, px ); c.bindFramebuffer( c.READ_FRAMEBUFFER, b ); };
	let input = 0; for ( const k of [ 'move', 'turn', 'button', 'wheel', 'key' ] ) { const f = E[ k ]; E[ k ] = function guard( ...a ) { const t = E.realNow(); f( ...a ); input += E.realNow() - t; }; } // an app may pick, or even draw, right in its listener: that counts for the frame which follows
	E.play = async ( k = 1 ) => { for ( let i = 0; i < k; i ++ ) { await new Promise( raf ); const t = E.realNow(); E.tick( 1, false ); const e = E.realNow(); seen.forEach( finish ); E.done.push( E.realNow() - t + input ); E.js.push( e - t + input ); E.render.push( inside ); E.calls.push( calls );
		if ( E.js.length % 60 === 0 ) { let n = 0; for ( const s of scenes ) s.traverse( () => { n ++; } ); E.objects.push( n ); } inside = calls = input = 0; scenes.clear(); if ( E.pending() > 0 ) await idle(); } }; } )();`;

// a build named auto...: with the spike of src/renderers/auto switched on; which side drew, frame by frame, and why not WebGPU
// with CALM set, the random numbers are all but the same: a game takes the same course, whatever else draws some in between
const CALM = ';( () => { let n = 0; Math.random = () => 0.37 + 1e-9 * ( ++ n % 1e6 ); } )();';
const AUTO = `;( () => { const E = ECO, gates = [], tick = E.tick; globalThis.__3RS.auto = ${ JSON.stringify( { always: ! process.env.RULE, url: process.env.AUTO_URL } ) /* AUTO_URL: where three.auto.js is, for bundles without an address of their own */ }; E.sides = []; const seen = [ 0, 0 ];
	( globalThis.__THREE_DEVTOOLS__ ||= new EventTarget() ).addEventListener( 'observe', ( { detail: o } ) => { if ( o._auto ) { gates.push( o._auto ); o._auto.of = o; } } );
	let ticks = 0; const back = ${ Number( process.env.BACK || 0 ) }; // BACK=40: forty frames with the twin, forty by WebGL alone, and so on
	E.tick = async ( ...a ) => { if ( back > 0 ) { ticks ++; for ( const g of gates ) if ( g.twin && ! g.twin.clock ) g.twin.clock = { begin() {}, allows: () => ( ticks / back & 1 ) === 0, dispose() {} }; } if ( globalThis.__autoWatch ) for ( const g of gates ) __autoWatch( g.of ); const p = tick( ...a ); let gpu = 0, gl = 0; for ( const g of gates ) if ( g.twin ) { gpu += g.twin.count.gpu; gl += g.twin.count.gl; } E.sides.push( [ gpu - seen[ 0 ], gl - seen[ 1 ] ] ); seen[ 0 ] = gpu; seen[ 1 ] = gl; return p; };
	E.auto = () => gates.map( g => g.twin ? { ...g.twin.report(), check: globalThis.__autoCheck && __autoCheck() } : g.log ); } )();` + ( process.env.CHECK ? 'globalThis.__3RS.off = [ "bundles", "submit" ];\n' + fs.readFileSync( path.join( here, '../auto/check.js' ), 'utf8' ) + ( process.env.DROP ? '\nglobalThis.__autoDrop = ' + process.env.DROP : '' ) : '' ); // CHECK=1: each object drawn by exactly one side?

export async function session( name, app, variant, shots, launch = null, timed = false, watch = null ) { // launch( TMP ): another browser; timed: nothing recorded, nothing drawn less, every frame's time taken; watch( page ) before the play, and what it returns after

	const dir = path.join( W, name ), { server, refused, missing } = await serve( app, dir, variant.replace( /\d$/, '' ) === 'stock' ? 'stock' : variant, { isolate: timed } );
	const TMP = fs.mkdtempSync( path.join( os.tmpdir(), 'wild-' ) ), r = { shots: {}, notes: [] };
	const browser = launch ? await launch( puppeteer ) : await puppeteer.launch( { executablePath: '/opt/google/chrome/chrome', headless: argv.includes( '--headful' ) ? false : 'new', protocolTimeout: 0, userDataDir: path.join( TMP, 'profile' ), env: { PATH: '/usr/bin:/bin', HOME: TMP, TMPDIR: TMP }, args: [ '--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...CHROME ] } );
	try {

		const page = await browser.newPage(), [ width, height ] = app.size || [ 960, 600 ];
		await page.setViewport( { width, height } );
		const shim = fs.readFileSync( path.join( root, '3rs/test/ecosystem/shim.js' ), 'utf8' ).replaceAll( 'q.get( \'variant\' )', '\'default\'' ).replace( 'q.has( \'norec\' )', String( timed ) );
		await page.evaluateOnNewDocument( `if ( location.origin === '${ ORIGIN }' ) { globalThis.__WILD = { timeout: setTimeout.bind( globalThis ), calm: ${ app.calm || 2 }, workerReplies: ${ !! app.workerReplies }, skip: ${ !! app.sparse && ! timed }, raf: requestAnimationFrame.bind( globalThis ), keep: ${ keep ? JSON.stringify( keep.split( '-' ).map( Number ) ) : null } };\n` +
			( timed ? '' : `for ( const k of [ 'drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced' ] ) { const f = WebGL2RenderingContext.prototype[ k ]; WebGL2RenderingContext.prototype[ k ] = function ( ...a ) { if ( ! __WILD.skip || ${ app.sparse === 'screen' } && this.wildTarget ) f.apply( this, a ); }; }\n` +
			`{ const f = WebGL2RenderingContext.prototype.bindFramebuffer; WebGL2RenderingContext.prototype.bindFramebuffer = function ( t, b ) { if ( t !== this.READ_FRAMEBUFFER ) this.wildTarget = b; f.call( this, t, b ); }; }\n` ) +
			( timed ? '' : fs.readFileSync( path.join( root, '3rs/gate/pages/kernel-calls.js' ), 'utf8' ) ) + '\n' + shim + '\n' + fs.readFileSync( path.join( here, 'wild.js' ), 'utf8' ) + ( timed ? TIMED : '' ) + ( /^auto/.test( variant ) ? AUTO : '' ) + ( process.env.CALM ? CALM : '' ) + `
			addEventListener( 'DOMContentLoaded', () => { const s = document.createElement( 'style' ); s.textContent = '*, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important; }'; document.head.append( s ); } ); }` );
		page.on( 'pageerror', e => r.notes.push( 'pageerror ' + e.message ) );
		await page.goto( ORIGIN + ( app.path || '/' ), { waitUntil: 'load', timeout: 120000 } );
		const loaded = async () => { for ( let i = 0; i < 3; i ++ ) { await page.evaluate( () => ECO.idle() ); await new Promise( r => setTimeout( r, 400 ) ); } }; // the first frame finds the page as it stays without one
		await loaded();
		const call = ( f, ...a ) => page.evaluate( ( f, a ) => ECO[ f ]( ...a ), f, a );
		await call( 'idle' );
		let frame = 0;
		const take = () => page.evaluate( () => ( { sums: ECO.sums, out: ECO.out, stacks: ECO.stacks, draws: ECO.draws, kept: ECO.kept, live: ECO.live, ran: globalThis.__kernelCalls ? __kernelCalls.take() : {}, js: ECO.js, done: ECO.done, render: ECO.render, calls: ECO.calls, objects: ECO.objects, sides: ECO.sides, auto: ECO.auto && ECO.auto() } ) );
		let seen = null;
		const p = {
			page, variant, call, width, height,
			tick: async ( n = 1 ) => { for ( let i = n; i > 0; i -= 120 ) await call( 'play', Math.min( i, 120 ) ); frame += n; if ( frame >= SHORT ) throw SHORT; },
			key: async ( code, frames = 1 ) => { await call( 'key', code, true ); await p.tick( frames ); await call( 'key', code, false ); await p.tick( 1 ); },
			down: code => call( 'key', code, true ), up: code => call( 'key', code, false ),
			move: ( x, y ) => call( 'move', x, y ), turn: ( x, y ) => call( 'turn', x, y ), press: b => call( 'button', true, b ), release: b => call( 'button', false, b ), wheel: d => call( 'wheel', d ),
			click: async ( x, y, b = 0 ) => { await call( 'move', x, y ); await p.tick( 1 ); await call( 'button', true, b ); await p.tick( 1 ); await call( 'button', false, b ); await p.tick( 1 ); },
			on: async ( selector, nth = 0 ) => { const at = await page.evaluate( ( s, n ) => { const e = [ ...document.querySelectorAll( s ) ].filter( e => e.getClientRects().length > 0 )[ n ]; if ( ! e ) return null; e.scrollIntoView( { block: 'nearest' } ); const b = e.getBoundingClientRect(); return [ b.x + b.width / 2, b.y + b.height / 2 ]; }, selector, nth ); if ( at === null ) throw new Error( 'nothing to click: ' + selector ); await p.click( ...at ); },
			text: async label => { const at = await page.evaluate( l => { const e = [ ...document.querySelectorAll( 'button, a, li, label, div, span' ) ].filter( e => e.textContent.trim() === l && e.getClientRects().length > 0 ).pop(); if ( ! e ) return null; const b = e.getBoundingClientRect(); return [ b.x + b.width / 2, b.y + b.height / 2 ]; }, label ); if ( at === null ) throw new Error( 'nothing to click: ' + label ); await p.click( ...at ); },
			drag: async ( x0, y0, x1, y1, b = 0, steps = 10 ) => { await p.move( x0, y0 ); await p.press( b ); for ( let i = 1; i <= steps; i ++ ) { await p.move( x0 + ( x1 - x0 ) * i / steps, y0 + ( y1 - y0 ) * i / steps ); await p.tick( 1 ); } await p.release( b ); await p.tick( 1 ); },
			resize: async ( w, h ) => { await page.setViewport( { width: w, height: h } ); await new Promise( r => setTimeout( r, 300 ) ); await p.tick( 2 ); },
			hide: async ( frames = 30 ) => { await call( 'hide', true ); await p.tick( frames ); await call( 'hide', false ); await p.tick( 1 ); },
			ask: ( f, ...a ) => page.evaluate( f, ...a ),
			until: async ( f, step = 0 ) => { for ( let i = 0; ! await page.evaluate( f ); i ++ ) { if ( i > 3000 ) throw new Error( 'waited too long for ' + f ); if ( step ) await p.tick( step ); await new Promise( r => setTimeout( r, 100 ) ); } await call( 'idle' ); }, // in real time, the app's clock standing still ( or going step frames a look: then not for a recording )
			reloading: async f => { if ( seen ) await seen(); const old = await take(); for ( const [ k, v ] of Object.entries( old ) ) if ( Array.isArray( v ) ) r[ k ] = [ ...( r[ k ] || [] ), ...v ]; r.before = ( r.before || 0 ) + old.draws; await Promise.all( [ page.waitForNavigation( { waitUntil: 'load' } ), f().catch( () => {} ) ] ); await loaded(); seen = watch && await watch( page ); }, // the app loads its page anew: what was recorded is put by
			note: async ( what, f ) => r.notes.push( `${ frame } ${ what }: ${ JSON.stringify( await page.evaluate( f ) ) }` ),
			shot: async what => { if ( app.sparse && ! timed ) await page.evaluate( () => { __WILD.skip = false; } ); if ( app.redraw ) await page.evaluate( app.redraw ); if ( timed ) return p.tick( 1 ); if ( app.sparse ) { await p.tick( 1 ); await page.evaluate( () => { __WILD.skip = true; } ); } await new Promise( r => setTimeout( r, 150 ) ); const b = await page.screenshot( { type: 'png' } ); r.shots[ what ] = b; fs.writeFileSync( path.join( shots, `${ String( Object.keys( r.shots ).length ).padStart( 2, '0' ) }-${ what }.${ variant }.png` ), b ); r.notes.push( `${ frame } picture ${ what }` ); }
		};
		seen = watch && await watch( page );
		try { await app.play( p ); } catch ( e ) { if ( e !== SHORT ) r.notes.push( `${ frame } THE SESSION BROKE: ${ e.message }` ); if ( e !== SHORT ) await p.shot( 'broken' ).catch( () => {} ); }
		if ( seen ) await seen();
		for ( const [ k, v ] of Object.entries( await take() ) ) r[ k ] = Array.isArray( v ) && r[ k ] ? [ ...r[ k ], ...v ] : v;
		r.frames = frame; r.draws += r.before || 0;

	} finally { await browser.close(); server.closeAllConnections(); server.close(); fs.rmSync( TMP, { recursive: true, force: true, maxRetries: 5 } ); }
	r.refused = [ ...refused ]; r.missing = [ ...missing ];
	return r;

}

function compare( a, b, loose ) { // lines; none: the same

	const d = [], lines = ( what, x, y ) => { const i = x.findIndex( ( l, i ) => l !== y[ i ] ), at = i < 0 && y.length > x.length ? x.length : i; if ( at >= 0 ) d.push( `${ what }, line ${ at } (${ x.length } / ${ y.length }): ${ String( x[ at ] ).slice( 0, 300 ) }  /  ${ String( y[ at ] ).slice( 0, 300 ) }` ); };
	const off = a.sums.reduce( ( l, s, i ) => { if ( s !== b.sums[ i ] ) l.push( i ); return l; }, [] );
	if ( off.length || a.sums.length !== b.sums.length ) d.push( `WebGL calls: ${ off.length } of ${ a.sums.length } / ${ b.sums.length } frames differ, first frame ${ off[ 0 ] }: ${ a.sums[ off[ 0 ] ] } / ${ b.sums[ off[ 0 ] ] }` );
	lines( 'console and errors', loose ? a.out.toSorted() : a.out, loose ? b.out.toSorted() : b.out ); lines( 'notes', a.notes, b.notes ); lines( 'refused', a.refused.toSorted(), b.refused.toSorted() ); lines( 'missing', a.missing.toSorted(), b.missing.toSorted() );
	if ( JSON.stringify( a.live ) !== JSON.stringify( b.live ) ) d.push( `GL objects alive: ${ JSON.stringify( a.live ) } / ${ JSON.stringify( b.live ) }` );
	for ( const k of new Set( [ ...Object.keys( a.shots ), ...Object.keys( b.shots ) ] ) ) {

		if ( ! a.shots[ k ] || ! b.shots[ k ] ) { d.push( `picture ${ k }: only one side has it` ); continue; }
		if ( Buffer.compare( a.shots[ k ], b.shots[ k ] ) === 0 ) continue;
		const x = PNG.sync.read( Buffer.from( a.shots[ k ] ) ), y = PNG.sync.read( Buffer.from( b.shots[ k ] ) );
		let n = x.width !== y.width || x.height !== y.height ? NaN : 0; for ( let i = 0; i < x.data.length; i += 4 ) if ( x.data[ i ] !== y.data[ i ] || x.data[ i + 1 ] !== y.data[ i + 1 ] || x.data[ i + 2 ] !== y.data[ i + 2 ] ) n ++;
		if ( n !== 0 ) d.push( `picture ${ k }: ${ n } of ${ x.width * x.height } pixels differ` );

	}
	return d;

}

if ( process.argv[ 1 ] === import.meta.filename ) {

	let bad = 0;
	for ( const name of argv.filter( a => APPS[ a ] ) ) {

		const app = APPS[ name ], shots = path.join( W, name, 'shots' ), res = {};
		fs.rmSync( shots, { recursive: true, force: true } ); fs.mkdirSync( shots, { recursive: true } );
		for ( const v of variants ) {

			const t = Date.now(), r = res[ v ] = await session( name, app, v, shots ), ran = OURS.filter( k => r.ran[ k ] ).map( k => k + ' ' + r.ran[ k ] ).join( ', ' );
			fs.writeFileSync( path.join( shots, v + '.json' ), JSON.stringify( { ...r, shots: undefined }, null, '\t' ) );
			console.log( `${ name } ${ v }: ${ r.frames } frames, ${ r.sums.reduce( ( n, s ) => n + parseInt( s ), 0 ) } GL calls, ${ r.draws } draws, ${ Object.keys( r.shots ).length } pictures, ${ r.out.length } console lines (${ r.out.filter( l => /^(error|rejection|throw|console\.error)/.test( l ) ).length } errors), ${ Math.round( ( Date.now() - t ) / 1000 ) } s; kernels: ${ ran || 'none' }` );
			if ( r.refused.length ) console.log( '   refused: ' + r.refused.join( ', ' ).slice( 0, 400 ) ); if ( r.missing.length ) console.log( '   not found: ' + r.missing.join( ', ' ).slice( 0, 400 ) );
			for ( const l of [ ...r.out.filter( l => /^(error|rejection|throw|console\.error)/.test( l ) ).slice( 0, 4 ), ...r.notes.filter( l => /BROKE|pageerror/.test( l ) ) ] ) console.log( '   ' + l.slice( 0, 400 ) );
			if ( ours( v ) && ! ( r.ran.seam > 0 && r.ran.cull > 0 ) ) { console.log( '   THE KERNEL DID NOT RUN' ); bad ++; }

		}
		for ( const v of variants.filter( v => v === 'stock2' || ours( v ) ) ) if ( res.stock && res[ v ] ) {

			const d = compare( res.stock, res[ v ], app.loose );
			if ( d.length && ours( v ) && res.stock2 && compare( res.stock2, res[ v ], app.loose ).length === 0 ) { console.log( `${ name }: ${ v } same as stock2, the second run of stock, which is not the same as the first` ); continue; } // something loaded a frame earlier or later in one of them
			console.log( d.length ? `${ name }: ${ v } DIFFERS from stock\n` + d.map( l => '   ' + l ).join( '\n' ) : `${ name }: ${ v } same as stock` ); if ( d.length && ours( v ) ) bad ++;

		}

	}
	process.exit( bad ? 1 : 0 );

}
