// Put in front of three's examples, after test/e2e/deterministic-injection.js: keeps the drawing buffer, counts what is loading, reads the picture.
window.said = [];
{
	const say = t => said.length < 20 && said.push( String( t ).slice( 0, 300 ) ), { warn, error } = console;
	console.warn = ( ...a ) => { say( 'warn ' + a.join( ' ' ) ); warn.apply( console, a ); }; console.error = ( ...a ) => { say( 'error ' + a.join( ' ' ) ); error.apply( console, a ); };
	addEventListener( 'error', e => say( 'THROWN ' + e.message ) ); addEventListener( 'unhandledrejection', e => say( 'THROWN ' + ( e.reason && e.reason.message || e.reason ) ) );
	const get = HTMLCanvasElement.prototype.getContext;
	HTMLCanvasElement.prototype.getContext = function ( type, o ) { return get.call( this, type, /^webgl/.test( type ) ? { ...o, preserveDrawingBuffer: true } : o ); };
	// the example's clock goes 50 ms a frame, and frames come when they are asked for
	let time = 0; const waiting = [], now = () => time;
	performance.now = Date.now = Date.prototype.getTime = now;
	window.requestAnimationFrame = f => waiting.push( f ); window.cancelAnimationFrame = id => { waiting[ id - 1 ] = () => {}; };
	window.__play = async n => { for ( let i = 0; i < n; i ++ ) { time += 50; const l = waiting.splice( 0 ); for ( const f of l ) f( time ); await new Promise( r => setTimeout( r, 0 ) ); } };
	let open = 0; window.__open = () => open;
	const fetch0 = window.fetch; window.fetch = ( ...a ) => { open ++; const done = () => setTimeout( () => { open --; }, 0 ); const p = fetch0( ...a ); p.then( r => r.clone().arrayBuffer().then( done, done ), done ); return p; };
	window.__shot = () => {

		const l = [ ...document.querySelectorAll( 'canvas' ) ].sort( ( a, b ) => b.width * b.height - a.width * a.height ), from = l[ 0 ];
		if ( ! from ) return { width: 0, height: 0, data: [] };
		const c = document.createElement( 'canvas' ), g = get.call( c, '2d', { willReadFrequently: true } ); c.width = from.width; c.height = from.height; g.drawImage( from, 0, 0 );
		return { width: c.width, height: c.height, data: g.getImageData( 0, 0, c.width, c.height ).data };

	};
}
