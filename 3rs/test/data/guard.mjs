// A module loader (node:module register) that builds canaries into geom.js's scratch allocator as it is loaded, for the tests
// only: nothing of this ships. A kernel function or the glue writing past the block it asked for, by one byte or by any
// amount that hits the next 16, is recorded in globalThis.__3RSguard.broken when the operation ends. Also counts the
// requests, and fails the one numbered `failAt` as an exhausted memory would. Serves geom and data, which share the allocator.
//   blocks  requests so far     broken  [ 'size' .. ]     n  requests of the running operation     failAt  0: never
const FROM = 'function talloc( size ) {';
const TO = `
const _g = globalThis.__3RSguard = { blocks: 0, broken: [], n: 0, failAt: 0, failed: 0 }, _held = [];
function talloc( asked ) {

	asked = Math.ceil( asked ); // an attribute whose count is no integer: the kernel will decline it
	_g.blocks ++;
	if ( ++ _g.n === _g.failAt ) { _g.failed ++; failed = true; return 0; }
	const p = talloc_( asked + 16 );
	if ( p !== 0 ) { U8.fill( 0xA5, p + asked, p + asked + 16 ); _held.push( [ p, asked ] ); }
	return p;

}
function _check( from ) {

	for ( const [ p, asked ] of _held.splice( from ) ) for ( let i = 0; i < 16; i ++ ) if ( slab.U8[ p + asked + i ] !== 0xA5 ) { _g.broken.push( asked + ' bytes, at +' + i + ' ' + ( new Error().stack.match( /data[A-Z]\\w+|geom[A-Z]\\w+/g ) || [] ).filter( x => x !== 'geomDone' )[ 0 ] ); break; }

}
function talloc_( size ) {`;

function once( source, from, to ) {

	if ( source.split( from ).length !== 2 ) throw new Error( 'guard.mjs: geom.js has changed: ' + from );
	return source.replace( from, () => to );

}

export async function load( url, context, next ) {

	const r = await next( url, context );
	if ( ! url.endsWith( '/src/wasm/geom.js' ) ) return r;
	let s = once( String( r.source ), FROM, TO );
	s = once( s, 'function open() {', 'function open() {\n\n	_g.n = 0;\n' );
	s = once( s, 'function end() {\n', 'function end() {\n\n	_check( 0 );\n' );
	s = once( s, 'function rewind( n ) {\n', 'function rewind( n ) {\n\n	_check( _mark );\n' );
	s = once( s, 'function mark() {\n', 'let _mark = 0;\nfunction mark() {\n\n	_mark = _held.length;\n' );
	return { ...r, source: s };

}
