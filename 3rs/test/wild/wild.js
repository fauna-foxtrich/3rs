// Runs in the page after 3rs/test/ecosystem/shim.js (fixed clock, seeded random, hand-cranked frames, GL recorder), before the app:
// what a whole app needs on top of that. Touches nothing of three's.
( () => {

	const E = globalThis.ECO;

	// ---- minutes of play are too many calls to keep: each frame becomes a count and a hash, but for the frames of `keep`
	const keep = globalThis.__WILD.keep;
	let h = 0, n = 0, calls = null;
	E.sums = [];
	const close = () => { E.sums.push( n + ':' + ( h >>> 0 ).toString( 36 ) ); h = 0x811c9dc5 | 0; n = 0; const f = E.sums.length; calls = keep && f >= keep[ 0 ] && f <= keep[ 1 ] ? [] : null; if ( calls !== null ) ( E.kept ||= {} )[ f ] = calls; };
	const sink = { push( s ) { n ++; for ( let i = 0; i < s.length; i ++ ) h = Math.imul( h ^ s.charCodeAt( i ), 16777619 ); if ( calls !== null ) calls.push( s ); } };
	E.frames = { length: 1, 0: sink, push: close };

	// ---- what comes from outside the frame loop arrives before the next frame, in the order it was asked for
	let pending = 0, turn = Promise.resolve();
	const wait = p => { pending ++; const before = turn, settled = Promise.resolve( p ).then( () => {}, () => {} ); turn = Promise.all( [ before, settled ] ).then( () => { pending --; } ); return before.then( () => p ); };
	const realTimeout = globalThis.__WILD.timeout, breathe = () => new Promise( r => realTimeout( r, 0 ) );
	const realFetch = globalThis.fetch;
	if ( realFetch ) globalThis.fetch = ( ...a ) => wait( realFetch( ...a ).then( async r => { const body = await r.clone().arrayBuffer(); const s = new Response( [ 101, 204, 205, 304 ].includes( r.status ) ? null : body, { status: r.status || 200, statusText: r.statusText, headers: r.headers } ); Object.defineProperty( s, 'url', { value: r.url } ); return s; } ) );
	for ( const k of [ 'createImageBitmap' ] ) { const f = globalThis[ k ]; if ( f ) globalThis[ k ] = ( ...a ) => wait( f( ...a ) ); }
	const decode = BaseAudioContext.prototype.decodeAudioData;
	BaseAudioContext.prototype.decodeAudioData = function ( b, ok, no ) { const p = wait( decode.call( this, b ) ); p.then( ok, no ); return p; };
	const held = ( target, start ) => { pending ++; let open = true; const done = () => { if ( open ) { open = false; realTimeout( () => { pending --; }, 0 ); } }; for ( const k of [ 'load', 'error', 'abort' ] ) target.addEventListener( k, done ); start(); };
	const send = XMLHttpRequest.prototype.send;
	XMLHttpRequest.prototype.send = function ( ...a ) { held( this, () => send.apply( this, a ) ); };
	const src = Object.getOwnPropertyDescriptor( HTMLImageElement.prototype, 'src' );
	Object.defineProperty( HTMLImageElement.prototype, 'src', { ...src, set( v ) { if ( ! v ) return src.set.call( this, v ); held( this, () => src.set.call( this, v ) ); } } );
	const RealWorker = globalThis.Worker;
	if ( globalThis.__WILD.workerReplies ) globalThis.Worker = class extends RealWorker { // one answer to each message but three's own loaders' first

		constructor( ...a ) { super( ...a ); this.addEventListener( 'message', () => realTimeout( () => { pending --; }, 0 ) ); this.addEventListener( 'error', e => { pending = 0; E.log( 'worker error', e.message ); } ); }
		postMessage( ...a ) { if ( ! ( a[ 0 ] && a[ 0 ].type === 'init' ) ) pending ++; super.postMessage( ...a ); }

	};
	E.idle = async () => { for ( let calm = 0, i = 0; calm < globalThis.__WILD.calm; i ++ ) { await breathe(); calm = pending <= 0 ? calm + 1 : 0; if ( i > 20000 ) { E.log( 'WILD', 'still waiting for ' + pending ); pending = 0; } } };
	E.pending = () => pending;
	E.play = async ( k = 1 ) => { for ( let i = 0; i < k; i ++ ) { await E.tick( 1 ); await E.idle(); } };

	// ---- input, on the element at that point as the browser would send it
	const held_ = new Set();
	const LETTER = { Space: ' ', Escape: 'Escape', Enter: 'Enter', Tab: 'Tab', ShiftLeft: 'Shift', ControlLeft: 'Control' }, codeOf = { Space: 32, Escape: 27, Enter: 13, Tab: 9, ShiftLeft: 16, ControlLeft: 17, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 };
	E.key = ( code, down ) => {

		const letter = /^(Key|Digit)(.)$/.exec( code ), key = letter ? letter[ 2 ].toLowerCase() : LETTER[ code ] || code, keyCode = letter ? letter[ 2 ].charCodeAt( 0 ) : codeOf[ code ] | 0;
		if ( down ) held_.add( code ); else held_.delete( code );
		( document.activeElement || document.body ).dispatchEvent( new KeyboardEvent( down ? 'keydown' : 'keyup', { code, key, keyCode, which: keyCode, bubbles: true, cancelable: true, composed: true, shiftKey: held_.has( 'ShiftLeft' ), ctrlKey: held_.has( 'ControlLeft' ) } ) );

	};
	let at = [ 0, 0 ], over = null, buttons = 0;
	const fire = ( el, type, o = {} ) => { const C = type.startsWith( 'pointer' ) ? PointerEvent : type === 'wheel' ? WheelEvent : MouseEvent; el.dispatchEvent( new C( type, { clientX: at[ 0 ], clientY: at[ 1 ], screenX: at[ 0 ], screenY: at[ 1 ], button: 0, buttons, pointerId: 1, pointerType: 'mouse', isPrimary: true, bubbles: ! /enter|leave/.test( type ), cancelable: true, composed: true, view: window, shiftKey: held_.has( 'ShiftLeft' ), ctrlKey: held_.has( 'ControlLeft' ), ...o } ) ); };
	const target = () => document.pointerLockElement || document.elementFromPoint( at[ 0 ], at[ 1 ] ) || document.body;
	E.move = ( x, y ) => {

		const o = { movementX: x - at[ 0 ], movementY: y - at[ 1 ], button: - 1 }; at = [ x, y ]; const el = target();
		if ( el !== over ) { if ( over ) for ( const k of [ 'pointerout', 'pointerleave', 'mouseout', 'mouseleave' ] ) fire( over, k ); over = el; for ( const k of [ 'pointerover', 'pointerenter', 'mouseover', 'mouseenter' ] ) fire( el, k ); }
		fire( el, 'pointermove', o ); fire( el, 'mousemove', { ...o, button: 0 } );

	};
	E.turn = ( dx, dy ) => { const el = target(); for ( const k of [ 'pointermove', 'mousemove' ] ) fire( el, k, { movementX: dx, movementY: dy } ); };
	E.button = ( down, button = 0 ) => { const el = target(), bit = [ 1, 4, 2 ][ button ]; buttons = down ? buttons | bit : buttons & ~ bit; fire( el, down ? 'pointerdown' : 'pointerup', { button } ); fire( el, down ? 'mousedown' : 'mouseup', { button } ); if ( ! down ) { if ( button === 0 ) fire( el, 'click', { button } ); else fire( el, button === 2 ? 'contextmenu' : 'auxclick', { button } ); } };
	E.wheel = deltaY => fire( target(), 'wheel', { deltaY } );

	// ---- pointer lock and the tab in the background, without a person or a window manager
	let lock = null;
	Object.defineProperty( document, 'pointerLockElement', { configurable: true, get: () => lock } );
	const changed = () => document.dispatchEvent( new Event( 'pointerlockchange' ) );
	Element.prototype.requestPointerLock = function () { lock = this; Promise.resolve().then( changed ); return Promise.resolve(); };
	Document.prototype.exitPointerLock = () => { if ( lock ) { lock = null; Promise.resolve().then( changed ); } };
	let hidden = false;
	Object.defineProperty( document, 'hidden', { configurable: true, get: () => hidden } );
	Object.defineProperty( document, 'visibilityState', { configurable: true, get: () => hidden ? 'hidden' : 'visible' } );
	document.hasFocus = () => ! hidden;
	E.hide = v => { hidden = v; document.dispatchEvent( new Event( 'visibilitychange', { bubbles: true } ) ); window.dispatchEvent( new Event( v ? 'blur' : 'focus' ) ); };
	globalThis.alert = m => E.log( 'alert', m ); globalThis.confirm = m => { E.log( 'confirm', m ); return true; }; globalThis.prompt = m => { E.log( 'prompt', m ); return null; };

} )();
