// Fetches jobs from run.mjs one after the other, does each in iframes of its own, and posts what came out.
const at = document.getElementById( 'at' );
globalThis.process = { env: {} };

function frame( src ) { const f = document.createElement( 'iframe' ); f.src = src; document.body.append( f ); return f; }

const loaded = f => new Promise( r => f.addEventListener( 'load', () => r( f.contentWindow ), { once: true } ) );
const sleep = ms => new Promise( r => setTimeout( r, ms ) );

// a command-line test; its spawn() comes back here
function runNode( { file, argv = [], env = {}, out } ) {

	const id = 'j' + Math.random().toString( 36 ).slice( 2 );
	let f, stop;
	const p = new Promise( done => {

		stop = () => { delete window[ id ]; f.remove(); };
		window[ id ] = { file, argv, env, out, runNode, done: r => { setTimeout( () => { stop(); done( r ); }, 0 ); } };
		f = frame( 'node.html?' + id );

	} );
	p.stop = stop;
	return p;

}

// what the gate's scenarios use of a puppeteer page
function page() {

	let f = null; const first = [];
	const call = ( fn, args ) => f.contentWindow.eval( `(${ fn })(...${ JSON.stringify( args ) })` );
	return {
		async goto( url ) { if ( f !== null ) f.remove(); f = frame( url ); await loaded( f ); for ( const [ fn, args ] of first ) call( fn, args ); },
		evaluateOnNewDocument( fn, ...args ) { first.push( [ fn, args ] ); return Promise.resolve(); },
		async evaluate( fn, ...args ) { const r = await call( fn, args ); return r === undefined ? r : JSON.parse( JSON.stringify( r, ( k, v ) => typeof v === 'number' && ! Number.isFinite( v ) ? String( v ) : v ) ); },
		close() { if ( f !== null ) f.remove(); }
	};

}

const KINDS = {

	async node( j ) { let out = ''; const r = await runNode( { ...j, out: s => { out += s; } } ); return { ...r, out }; },

	async scenario( { file } ) { // 3rs/diff/*.scenario.mjs, as 3rs/gate/lib/diff.mjs does it

		const p = page();
		try { await p.goto( '/@gate/blank.html' ); const m = await import( file ), r = await m.run( p, { rust: '/@rust/', stock: '/@stock/', origin: location.origin } ); return { name: m.name, ...r, ran: await p.evaluate( () => window.__kernelCalls.take() ) }; } finally { p.close(); }

	},

	async open( { url, wait = 60000 } ) { // a page that sets window.result

		const f = frame( url ); await loaded( f );
		for ( let t = 0; f.contentWindow.result === undefined && t < wait; t += 50 ) await sleep( 50 );
		const r = JSON.parse( JSON.stringify( f.contentWindow.result ?? { error: 'no result; ' + ( f.contentWindow.said || [] ).join( '; ' ) } ) );
		f.remove(); return r;

	},

	// one of three's examples, drawn by each tree: the pictures compared pixel by pixel. stock twice: the control
	async example( { example: name, trees } ) {

		const shots = [];
		for ( const tree of trees ) {

			const f = frame( `/${ tree }/examples/${ name }.html?shot` ); await loaded( f );
			const w = f.contentWindow, said = w.said;
			let n = - 1, still = 0;
			for ( let t = 0; t < 300 && still < 12; t ++ ) { await sleep( 100 ); const now = w.performance.getEntriesByType( 'resource' ).length + 1000 * w.__open(); still = now === n && w.__open() === 0 ? still + 1 : 0; n = now; } // nothing more is loading
			await w.__play( 10 );
			shots.push( { ...w.__shot(), said: [ ...said ], ran: w.__kernelCalls.take() } );
			f.remove(); await sleep( 50 );

		}

		const differ = ( a, b ) => { if ( a.width !== b.width || a.height !== b.height ) return 'size'; let n = 0; for ( let i = 0; i < a.data.length; i += 4 ) if ( a.data[ i ] !== b.data[ i ] || a.data[ i + 1 ] !== b.data[ i + 1 ] || a.data[ i + 2 ] !== b.data[ i + 2 ] ) n ++; return n; };
		const s = shots[ 0 ], colours = new Set(); for ( let i = 0; i < s.data.length; i += 4 ) colours.add( s.data[ i ] << 16 | s.data[ i + 1 ] << 8 | s.data[ i + 2 ] );
		return { size: s.width + 'x' + s.height, colours: colours.size, different: shots.slice( 1 ).map( b => differ( s, b ) ), said: shots.map( x => x.said ), ran: shots.map( x => x.ran ) };

	}

};

window.runNode = window.__runNode = runNode;
for ( ;; ) {

	const job = await ( await fetch( '/@job?agent=' + encodeURIComponent( navigator.userAgent ) ) ).json();
	if ( job.done ) break;
	at.textContent = job.name;
	let r;
	try { r = await KINDS[ job.kind ]( job ); } catch ( e ) { r = { error: String( e ) + '\n' + String( e && e.stack ) }; }
	for ( const f of document.querySelectorAll( 'iframe' ) ) f.remove();
	await fetch( '/@done?id=' + job.id, { method: 'POST', body: JSON.stringify( r ) } );

}
at.textContent = 'done'; window.close();
setTimeout( () => fetch( '/@open' ), 400 ); // still here
