// Counts the calls into every wasm module of the page, from outside: loaded before three, it wraps WebAssembly.Instance,
// so nothing in src/ takes part (a release build without counters is counted too, and a glue module cannot miscount).
//
// Why: stock JS stands behind every organ. When a kernel does not load, or an organ is switched off by accident, stock
// draws the scene and any comparison with stock is identical. A comparison therefore proves something about 3rs only
// if the kernel ran; whoever compares pictures or GL streams asks here and fails if it did not.
//
//   __kernelCalls.tag = 'rust'   calls from now on are filed under this name (a page may hold several builds)
//   __kernelCalls.take( tag )    { family: calls } since the last take; the family is the export's prefix ('cull_run' is
//                                in 'cull', see SEAM.md 8). {} if there were none
//   __kernelCalls.idle( ran, [ 'cull', ... ] )   the families of the list that are not in ran, as a sentence; '' if all are
// Works in a page (a plain script, or evaluateOnNewDocument) and in Node (import it before three).
( function () {

	const g = globalThis;
	if ( g.__kernelCalls !== undefined || typeof g.WebAssembly !== 'object' ) return;
	const Real = WebAssembly.Instance, filed = {};
	const calls = g.__kernelCalls = {
		tag: '', instances: 0, onFamily: null, // onFamily( family ): at its first call since the last take
		take( tag = '' ) { const r = filed[ tag ] || {}; delete filed[ tag ]; return r; },
		idle( ran, families ) { const l = families.filter( k => ! ( ran[ k ] > 0 ) ); return l.length === 0 ? '' : `THE KERNEL DID NOT RUN: no call to ${l.join( ', ' )}. Stock was compared with stock`; }
	};

	function count( family ) {

		const f = filed[ calls.tag ] || ( filed[ calls.tag ] = {} );
		f[ family ] = ( f[ family ] || 0 ) + 1;
		if ( f[ family ] === 1 && calls.onFamily !== null ) calls.onFamily( family );

	}

	function wrap( instance ) {

		calls.instances ++;
		const exports = {};
		for ( const name of Object.keys( instance.exports ) ) {

			const f = instance.exports[ name ], family = name.split( '_' )[ 0 ];
			exports[ name ] = typeof f !== 'function' ? f : ( ...args ) => { count( family ); return f( ...args ); };

		}

		return { exports: Object.freeze( exports ) };

	}

	WebAssembly.Instance = function Instance( module, imports ) { return wrap( new Real( module, imports ) ); };
	for ( const k of [ 'instantiate', 'instantiateStreaming' ] ) {

		const f = WebAssembly[ k ];
		if ( typeof f === 'function' ) WebAssembly[ k ] = async ( ...args ) => { const r = await f.apply( WebAssembly, args ); return r instanceof Real ? wrap( r ) : { module: r.module, instance: wrap( r.instance ) }; };

	}

} )();
