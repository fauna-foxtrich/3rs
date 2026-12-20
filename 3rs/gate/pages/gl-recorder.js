// Records every call made on every WebGL context created in this document: method name and arguments, in order.
// Two runs that produce the same record sent the GPU the same commands, so they draw the same pixels on any GPU.
// Plain script, no dependencies; loaded before any other script (a <script> tag or evaluateOnNewDocument).
( function () {

	if ( globalThis.__glTrace ) return;
	const TEXT_CAP = 60000; // calls per context whose full text is kept (all calls keep a hash and a method id)
	const names = [], nameId = new Map();
	const contexts = [];

	const fnv = ( h, bytes ) => { for ( let i = 0; i < bytes.length; i ++ ) { h ^= bytes[ i ]; h = Math.imul( h, 16777619 ); } return h >>> 0; };
	const fnvStr = ( h, s ) => { for ( let i = 0; i < s.length; i ++ ) { h ^= s.charCodeAt( i ); h = Math.imul( h, 16777619 ); } return h >>> 0; };

	function attach( gl, kind, attrs ) {

		const rec = { kind, attrs: JSON.stringify( attrs || null ), ids: [], hashes: [], texts: [], marks: [], objects: new WeakMap(), nextObject: 0 };
		contexts.push( rec );

		// GL objects (buffers, programs, textures, uniform locations...) are named by order of first appearance
		const objName = o => { let n = rec.objects.get( o ); if ( n === undefined ) { n = ( o.constructor && o.constructor.name || 'Object' ) + '#' + ( rec.nextObject ++ ); rec.objects.set( o, n ); } return n; };
		const ser = a => {

			if ( a === null || a === undefined ) return String( a );
			const t = typeof a;
			if ( t === 'number' ) return Object.is( a, - 0 ) ? '-0' : String( a );
			if ( t === 'boolean' ) return a ? 'T' : 'F';
			if ( t === 'string' ) return a.length > 64 ? 'str:' + a.length + ':' + fnvStr( 2166136261, a ).toString( 16 ) : JSON.stringify( a );
			if ( ArrayBuffer.isView( a ) ) return a.constructor.name + ':' + a.length + ':' + fnv( 2166136261, new Uint8Array( a.buffer, a.byteOffset, a.byteLength ) ).toString( 16 );
			if ( a instanceof ArrayBuffer || ( typeof SharedArrayBuffer !== 'undefined' && a instanceof SharedArrayBuffer ) ) return 'ArrayBuffer:' + a.byteLength + ':' + fnv( 2166136261, new Uint8Array( a ) ).toString( 16 );
			if ( Array.isArray( a ) ) return '[' + a.map( ser ).join( ',' ) + ']';
			if ( t === 'object' && 'width' in a && 'height' in a ) return ( a.constructor && a.constructor.name ) + ':' + ( a.videoWidth || a.naturalWidth || a.width ) + 'x' + ( a.videoHeight || a.naturalHeight || a.height ) + ( typeof a.src === 'string' ? ':' + a.src.split( '/' ).pop().slice( 0, 60 ) : '' );
			if ( t === 'object' ) return objName( a );
			return t;

		};

		const wrap = ( target, proto, prefix ) => {

			const seen = new Set();
			for ( let p = proto; p && p !== Object.prototype; p = Object.getPrototypeOf( p ) ) for ( const key of Object.getOwnPropertyNames( p ) ) {

				if ( seen.has( key ) || key === 'constructor' ) continue;
				seen.add( key );
				const d = Object.getOwnPropertyDescriptor( p, key );
				if ( ! d || typeof d.value !== 'function' ) continue;
				const fn = d.value, label = prefix + key;
				let id = nameId.get( label );
				if ( id === undefined ) { id = names.length; names.push( label ); nameId.set( label, id ); }
				target[ key ] = function () {

					// Asynchronous shader compilation makes three poll for completion, and how many polls it takes
					// depends on the clock. Hidden here, three compiles synchronously and the stream is deterministic.
					if ( key === 'getExtension' && arguments[ 0 ] === 'KHR_parallel_shader_compile' ) return null;
					let s = label + '(';
					for ( let i = 0; i < arguments.length; i ++ ) s += ( i ? ',' : '' ) + ser( arguments[ i ] );
					s += ')';
					rec.ids.push( id );
					rec.hashes.push( fnvStr( 2166136261, s ) );
					if ( rec.texts.length < TEXT_CAP ) rec.texts.push( s );
					const r = fn.apply( this, arguments );
					if ( key === 'getExtension' && r && typeof r === 'object' && ! r.__glTraced ) { try { wrap( r, Object.getPrototypeOf( r ), 'ext:' + arguments[ 0 ] + '.' ); Object.defineProperty( r, '__glTraced', { value: true } ); } catch ( e ) { /* frozen extension object */ } }
					return r;

				};

			}

		};

		wrap( gl, Object.getPrototypeOf( gl ), '' );
		return rec;

	}

	const known = new WeakMap();
	for ( const C of [ globalThis.HTMLCanvasElement, globalThis.OffscreenCanvas ] ) {

		if ( ! C ) continue;
		const getContext = C.prototype.getContext;
		C.prototype.getContext = function ( type, attrs ) {

			const gl = getContext.apply( this, arguments );
			if ( gl && /^(webgl|webgl2|experimental-webgl)$/.test( type ) && ! known.has( gl ) ) known.set( gl, attach( gl, type, attrs ) );
			return gl;

		};

	}

	const summary = rec => { let h = 2166136261; for ( let i = 0; i < rec.hashes.length; i ++ ) { h ^= rec.hashes[ i ]; h = Math.imul( h, 16777619 ) >>> 0; } return { kind: rec.kind, calls: rec.hashes.length, hash: h.toString( 16 ), marks: rec.marks.slice() }; };

	// first call at which two records differ, with the text of the calls around it; null when identical
	function firstDifference( a, b ) {

		const n = Math.min( a.hashes.length, b.hashes.length );
		let i = 0;
		while ( i < n && a.hashes[ i ] === b.hashes[ i ] ) i ++;
		if ( i === n && a.hashes.length === b.hashes.length ) return null;
		const frame = r => { let f = 0; while ( f < r.marks.length && r.marks[ f ] <= i ) f ++; return f; };
		const text = ( r, k ) => k >= r.hashes.length ? '(no call: stream ended)' : ( r.texts[ k ] !== undefined ? r.texts[ k ] : names[ r.ids[ k ] ] + '(…)' ).slice( 0, 300 );
		return { index: i, frame: frame( a ), a: text( a, i ), b: text( b, i ), before: [ i - 3, i - 2, i - 1 ].filter( k => k >= 0 ).map( k => text( a, k ) ), callsA: a.hashes.length, callsB: b.hashes.length };

	}

	globalThis.__glTrace = { contexts, names, summary, firstDifference, mark: rec => rec.marks.push( rec.hashes.length ),
		// one record for the whole document: every context, in creation order
		document: () => contexts.map( summary ) };

}() );
