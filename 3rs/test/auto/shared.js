// The app's objects belong to two renderers with the switch on. Whatever one of them writes there and leaves, the other reads, and the app sees.
// watch( renderer, roots ): takes all that can be reached from the scene and the camera before each render and after it, and before the next one ( what comes late ).
// .wrote: 'Class.key' -> how often, and an example. What WebGL writes in the same case is known to the app; cases.js reports the rest.

const plain = x => x !== null && typeof x === 'object' && ! ( x instanceof Node ) && ! ( x instanceof Promise ) && ! /^(GPU|WebGL[A-Z]?\w*(Buffer|Texture|Program|Context)$|ImageBitmap|VideoFrame|OffscreenCanvas|WeakMap|WeakSet|WeakRef|ArrayBuffer|SharedArrayBuffer)/.test( Object.prototype.toString.call( x ).slice( 8, - 1 ) );
const sum = a => { const b = new Uint8Array( a.buffer, a.byteOffset, a.byteLength ), step = Math.max( 1, b.length >> 14 ); let s = b.length; for ( let i = 0; i < b.length; i += step ) s = Math.imul( s, 31 ) + b[ i ] | 0; return s; };
const OURS = /\.(owed|taken|_listeners|backgroundNode)$|^(Array|Object|Uint32Array|Float32Array)\./; // what three or we keep with an object, and no app reads: who listens to it, what each side owes the other
const show = v => v === null || typeof v !== 'object' ? String( v ).slice( 0, 30 ) : v.constructor ? v.constructor.name + ( v.length !== undefined ? ` of ${ v.length }` : '' ) : 'object';

function take( roots, skip ) {

	const all = new Map(), todo = [ ...roots ];
	while ( todo.length > 0 ) {

		const x = todo.pop(); if ( ! plain( x ) || all.has( x ) || skip.has( x ) ) continue;
		if ( ArrayBuffer.isView( x ) ) { all.set( x, sum( x ) ); continue; }
		const now = new Map(); all.set( x, now );
		if ( x instanceof Map || x instanceof Set ) { now.set( 'size', x.size ); for ( const [ k, v ] of x.entries() ) todo.push( k, v ); continue; }
		for ( const k of Reflect.ownKeys( x ) ) { let v; try { v = x[ k ]; } catch { continue; } now.set( k, v ); todo.push( v ); }
		for ( const k of [ 'x', 'y', 'z', 'w', 'version', 'matrix', 'matrixWorld', 'visible' ] ) if ( k in x && ! now.has( k ) ) { const v = x[ k ]; now.set( k, v ); todo.push( v ); } // kept in the kernel's memory, behind an accessor

	}
	return all;

}

export function watch( renderer, roots ) {

	const wrote = {}, { render } = renderer, skip = new Set( [ renderer ] ); let last = null, inside = 0;
	const compare = ( a, b, when ) => {

		for ( const [ x, was ] of a ) {

			const now = b.get( x ); if ( now === undefined || now === was ) continue;
			const name = x.constructor ? x.constructor.name : 'object', note = ( k, v, w ) => { const e = wrote[ `${ name }.${ String( k ) }` ] ||= { n: 0, as: `${ show( v ) } -> ${ show( w ) }, ${ when }` }; e.n ++; };
			if ( typeof was === 'number' ) { note( '[]', was, now ); continue; }
			for ( const [ k, v ] of was ) if ( ! now.has( k ) ) note( k, v, 'gone' ); else if ( ! Object.is( v, now.get( k ) ) ) note( k, v, now.get( k ) );
			for ( const [ k, v ] of now ) if ( ! was.has( k ) ) note( k, 'none', v );

		}

	};
	renderer.render = function ( scene, camera ) {

		if ( inside > 0 ) return render.call( this, scene, camera );
		const before = take( [ scene, camera, ...roots() ], skip ); inside ++;
		try { return render.call( this, scene, camera ); } finally { inside --; last = take( [ scene, camera, ...roots() ], skip ); last.roots = [ scene, camera, ...roots() ]; compare( before, last, 'in render()' ); }

	};
	return { wrote, told: () => Object.keys( wrote ).filter( k => ! OURS.test( k ) ), late() { if ( last !== null ) compare( last, take( last.roots, skip ), 'later' ); last = null; } }; // late(): before the app goes on

}
