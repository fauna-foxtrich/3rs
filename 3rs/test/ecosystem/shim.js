// Injected before anything else on the page: a fixed clock, seeded random, a hand-cranked requestAnimationFrame / setTimeout,
// captured console and errors, and a recorder on WebGL2RenderingContext.prototype. Touches nothing of three's.
( () => {

	const E = globalThis.ECO = { frames: [ [] ], out: [], live: {}, counts: {}, draws: 0 };
	const q = new URLSearchParams( location.search );
	E.variant = q.get( 'variant' );
	globalThis.__3RS = q.get( 'variant' ) === 'forced' ? { alwaysWasm: true, submitDecline: false, raycastMinTriangles: 1 } : q.get( 'variant' ) === 'off' ? { off: true } : q.get( 'variant' ).startsWith( 'fetched' ) ? { deferKernel: true } : {};

	// ---- random, clock, timers
	let seed = 12345;
	Math.random = () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul( seed ^ seed >>> 15, 1 | seed ); t = t + Math.imul( t ^ t >>> 7, 61 | t ) ^ t; return ( ( t ^ t >>> 14 ) >>> 0 ) / 4294967296; };
	crypto.getRandomValues = a => { for ( let i = 0; i < a.length; i ++ ) a[ i ] = Math.random() * 256; return a; };
	crypto.randomUUID = () => 'u-' + ( Math.random() * 1e9 | 0 );
	const T0 = 1700000000000; let now = 1000;
	const RealDate = Date;
	E.realNow = performance.now.bind( performance ); performance.now = () => now;
	Object.defineProperty( document.timeline || {}, 'currentTime', { get: () => now } );
	globalThis.Date = class extends RealDate { constructor( ...a ) { a.length ? super( ...a ) : super( T0 + now ); } static now() { return T0 + now; } };
	const realTimeout = globalThis.setTimeout.bind( globalThis );
	let raf = [], rafId = 1, timers = [], timerId = 1e6;
	globalThis.requestAnimationFrame = f => { raf.push( [ ++ rafId, f ] ); return rafId; };
	globalThis.cancelAnimationFrame = id => { raf = raf.filter( r => r[ 0 ] !== id ); };
	globalThis.setTimeout = ( f, ms = 0, ...a ) => { timers.push( { id: ++ timerId, at: now + Math.max( 0, + ms || 0 ), f: () => f( ...a ) } ); return timerId; };
	globalThis.setInterval = ( f, ms = 0, ...a ) => { const id = ++ timerId; const arm = at => timers.push( { id, at, f: () => { arm( at + Math.max( 1, ms ) ); f( ...a ); } } ); arm( now + ms ); return id; };
	globalThis.clearTimeout = globalThis.clearInterval = id => { timers = timers.filter( t => t.id !== id ); };
	const breathe = ( ms = 0 ) => new Promise( r => realTimeout( r, ms ) );
	const guard = f => { try { f(); } catch ( e ) { E.log( 'throw', String( e && e.message || e ) ); E.stacks.push( String( e && e.stack ) ); } };
	E.stacks = [];
	/** One frame: the clock moves 1/60 s, due timers and animation frames run, then real tasks (promises, message channels) settle. */
	E.tick = async ( n = 1, mark = true ) => {

		for ( let i = 0; i < n; i ++ ) {

			if ( mark ) E.frames.push( [] );
			now += 1000 / 60;
			for ( ;; ) { const due = timers.filter( t => t.at <= now ).sort( ( a, b ) => a.at - b.at || a.id - b.id )[ 0 ]; if ( ! due ) break; timers.splice( timers.indexOf( due ), 1 ); guard( due.f ); }
			const r = raf; raf = []; for ( const [ , f ] of r ) guard( () => f( now ) );
			await breathe( E.slow | 0 ); await breathe();

		}

	};
	E.settle = async ( done, max = 400 ) => { for ( let i = 0; i < max && ! done(); i ++ ) { await E.tick( 1, false ); await breathe( 5 ); } if ( ! done() ) E.log( 'SETTLE-TIMEOUT', '' ); };
	E.guard = guard;

	// ---- what the page says
	E.log = ( kind, s ) => E.out.push( kind + ': ' + s );
	const text = a => { try { return typeof a === 'string' ? a : a instanceof Error ? a.message : JSON.stringify( a ); } catch { return Object.prototype.toString.call( a ); } };
	for ( const k of [ 'log', 'warn', 'error', 'info', 'debug' ] ) { const o = console[ k ].bind( console ); console[ k ] = ( ...a ) => { E.log( 'console.' + k, a.map( text ).join( ' ' ).slice( 0, 600 ) ); if ( k === 'error' ) for ( const x of a ) if ( x instanceof Error ) E.stacks.push( x.stack ); o( ...a.map( text ) ); }; }
	addEventListener( 'error', e => { E.log( 'error', e.message ); E.stacks.push( String( e.error && e.error.stack ) ); } );
	addEventListener( 'unhandledrejection', e => { E.log( 'rejection', String( e.reason && e.reason.message || e.reason ) ); E.stacks.push( String( e.reason && e.reason.stack ) ); } );

	// ---- GL recorder
	const f64 = new Float64Array( 1 ), u32 = new Uint32Array( f64.buffer );
	const hash = v => { let h = 0x811c9dc5 | 0, g = 7; const n = v.length; for ( let i = 0; i < n; i ++ ) { f64[ 0 ] = v[ i ]; let a = u32[ 0 ], b = u32[ 1 ]; if ( v[ i ] !== v[ i ] ) { a = 0; b = 0x7ff80000; } h = Math.imul( h ^ a, 16777619 ); h = Math.imul( h ^ b, 16777619 ); g = Math.imul( ( g << 5 | g >>> 27 ) ^ a ^ b, 0x9E3779B1 ); } return ( h >>> 0 ).toString( 16 ) + ( g >>> 0 ).toString( 16 ); };
	E.hash = hash;
	const bytes = v => v instanceof ArrayBuffer ? new Uint8Array( v ) : v instanceof DataView ? new Uint8Array( v.buffer, v.byteOffset, v.byteLength ) : v;
	const arr = v => { v = bytes( v ); return v.length <= 16 ? '[' + Array.from( v ).join( ' ' ) + ']' : v.length * ( v.BYTES_PER_ELEMENT || 8 ) + 'B#' + hash( v ); };
	const ids = new WeakMap(), next = {}, locs = new WeakMap(), kinds = new WeakMap();
	const idOf = o => { const k = o.constructor.name.replace( 'WebGL', '' ); if ( k === 'UniformLocation' ) return '@' + locs.get( o ); let i = ids.get( o ); if ( i === undefined ) { i = k + ( next[ k ] = ( next[ k ] | 0 ) + 1 ); ids.set( o, i ); } return i; };
	const DATA = { bufferData: [ 1, 3 ], bufferSubData: [ 2, 3 ] }; // index of the data argument, of srcOffset (srcLength follows)
	const proto = WebGL2RenderingContext.prototype;
	const quiet = new Set( [ 'getError', 'isContextLost', 'getContextAttributes' ] );
	const strs = {};
	if ( q.has( 'nodraw' ) ) for ( const fn of [ 'drawElements', 'drawArrays', 'uniformMatrix4fv', 'uniformMatrix3fv' ] ) proto[ fn ] = () => {}; // time the main thread, not the software rasteriser
	if ( ! q.has( 'norec' ) ) for ( const fn of Object.getOwnPropertyNames( proto ) ) {

		const d = Object.getOwnPropertyDescriptor( proto, fn );
		if ( typeof d.value !== 'function' || fn === 'constructor' ) continue;
		const orig = d.value;
		const slot = DATA[ fn ] || ( /^uniform\d.*v$/.test( fn ) ? [ 1, 2 ] : /^uniformMatrix/.test( fn ) ? [ 2, 3 ] : null );
		proto[ fn ] = function ( ...a ) {

			let r, threw = null;
			let s = strs[ fn ] || ( strs[ fn ] = fn + '(' );
			let args = a;
			if ( slot !== null && args[ slot[ 1 ] ] !== undefined && typeof args[ slot[ 0 ] ] === 'object' ) { // the slice the call selects

				const v = bytes( a[ slot[ 0 ] ] ), o = a[ slot[ 1 ] ], n = a[ slot[ 1 ] + 1 ];
				args = a.slice( 0, slot[ 1 ] ); args[ slot[ 0 ] ] = v.subarray( o, n ? o + n : v.length );

			}
			if ( fn !== 'texImage2D' && fn !== 'readPixels' && ! quiet.has( fn ) ) for ( let i = 0; i < args.length; i ++ ) { const x = args[ i ]; s += ( i ? ',' : '' ) + ( x === null ? 'null' : typeof x !== 'object' ? typeof x === 'string' && x.length > 80 ? x.length + 'c#' + hash( Array.from( x, c => c.charCodeAt( 0 ) ) ) : String( x ) : ArrayBuffer.isView( x ) || x instanceof ArrayBuffer || Array.isArray( x ) ? arr( x ) : x.constructor.name.startsWith( 'WebGL' ) ? idOf( x ) : x.constructor.name + ( x.width || x.videoWidth || '' ) + 'x' + ( x.height || '' ) ); }
			else for ( let i = 0; i < args.length; i ++ ) { const x = args[ i ]; s += ( i ? ',' : '' ) + ( x && typeof x === 'object' ? ArrayBuffer.isView( x ) ? fn === 'readPixels' ? 'out' + x.byteLength : arr( x ) : x.constructor.name + ( x.width || '' ) + 'x' + ( x.height || '' ) : String( x ) ); }
			try { r = orig.apply( this, a ); } catch ( e ) { threw = e; s += ' THROWS ' + e.message; }
			if ( r !== null && typeof r === 'object' && r.constructor.name.startsWith( 'WebGL' ) ) {

				if ( fn === 'getUniformLocation' ) locs.set( r, a[ 1 ] );
				else { s += ')=' + idOf( r ); if ( fn.startsWith( 'create' ) || fn === 'fenceSync' ) { const k = fn; E.live[ k.replace( 'create', '' ) ] = ( E.live[ k.replace( 'create', '' ) ] | 0 ) + 1; kinds.set( r, k.replace( 'create', '' ) ); } }

			}
			if ( fn.startsWith( 'delete' ) && a[ 0 ] && kinds.has( a[ 0 ] ) ) { E.live[ kinds.get( a[ 0 ] ) ] --; kinds.delete( a[ 0 ] ); }
			if ( fn.startsWith( 'draw' ) && fn !== 'drawBuffers' ) E.draws ++;
			if ( ! quiet.has( fn ) ) E.frames[ E.frames.length - 1 ].push( s + ')' );
			if ( threw ) throw threw;
			return r;

		};

	}

} )();
