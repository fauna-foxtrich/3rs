// Engines word their own TypeErrors differently, name the variable, and Firefox's wording changes when a function is compiled: only that there was
// one is compared (run.mjs serves the tests with e.message as __message( e )). What three.js itself throws is compared as it is.
globalThis.__message = e => {

	const m = String( e && e.message || e );
	if ( ! ( e instanceof TypeError ) ) return m;
	if ( /'get' on proxy|proxy must report the same value|Proxy handler's 'get' result/.test( m ) ) return '\'get\' on proxy';
	return /is not an object|can't access property|of (undefined|null)|is (undefined|null)|is not a function|is not iterable|is not a constructor/.test( m ) ? 'TypeError' : m;

};
